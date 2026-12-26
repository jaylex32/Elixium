import {open, type FileHandle} from 'fs/promises';

/**
 * What a saved file really is, read from the file.
 *
 * The quality a download was started at is a request. Deezer refuses a tier for
 * reasons that have nothing to do with the track, and the downloader steps down
 * rather than give up — so a FLAC can arrive as a 320, and a 320 as a 128, the
 * second with the same name and extension and nothing anywhere saying so. Hi-res
 * is the same in the other direction: Deezer sends 24-bit where it has it and
 * never mentions it.
 *
 * The file is the only thing that knows, so the file is what gets asked.
 */
export type AudioQuality =
  | {codec: 'flac'; bitDepth: number; sampleRate: number}
  | {codec: 'mp3'; bitrate: number; sampleRate: number};

/** Enough for FLAC's STREAMINFO, and for the first MP3 frames after a tag. */
const WINDOW = 4096;

/** MPEG-1 Layer III, by header index. The only kind either service sends. */
const MP3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_SAMPLE_RATES = [44100, 48000, 32000];

const synchsafe = (b: Buffer, at: number): number =>
  ((b[at] & 0x7f) << 21) | ((b[at + 1] & 0x7f) << 14) | ((b[at + 2] & 0x7f) << 7) | (b[at + 3] & 0x7f);

interface Mp3Frame {
  bitrate: number;
  sampleRate: number;
  length: number;
}

const mp3FrameAt = (b: Buffer, at: number): Mp3Frame | null => {
  if (at + 4 > b.length || b[at] !== 0xff) return null;
  // Sync, MPEG-1, Layer III; the last bit only says whether a CRC follows.
  if ((b[at + 1] & 0xfe) !== 0xfa) return null;
  const bitrate = MP3_BITRATES[b[at + 2] >> 4];
  const sampleRate = MP3_SAMPLE_RATES[(b[at + 2] >> 2) & 3];
  if (!bitrate || !sampleRate) return null;
  return {bitrate, sampleRate, length: Math.floor((144000 * bitrate) / sampleRate) + ((b[at + 2] >> 1) & 1)};
};

const readMp3 = (b: Buffer): AudioQuality | null => {
  for (let at = 0; at + 4 <= b.length; at += 1) {
    const frame = mp3FrameAt(b, at);
    if (!frame) continue;
    /* Two bytes that look like a header turn up in ordinary data. A real frame
       is followed by another one exactly where its length says. */
    const next = mp3FrameAt(b, at + frame.length);
    if (!next || next.sampleRate !== frame.sampleRate) continue;
    /* A variable-rate file has no one bitrate, and its first frame is not a
       guess at it. Unknown is the honest answer. */
    const head = b.toString('latin1', at, at + Math.min(frame.length, 200));
    if (head.includes('Xing') || head.includes('VBRI')) return null;
    return {codec: 'mp3', bitrate: frame.bitrate, sampleRate: frame.sampleRate};
  }
  return null;
};

const readFlac = (b: Buffer): AudioQuality | null => {
  if (b.length < 26) return null;
  const packed = b.readUInt32BE(18);
  const sampleRate = packed >>> 12;
  const bitDepth = ((packed >>> 4) & 0x1f) + 1;
  return sampleRate > 0 ? {codec: 'flac', bitDepth, sampleRate} : null;
};

/** Null for anything that cannot be read with certainty, never a guess. */
export const readAudioQuality = async (file: string): Promise<AudioQuality | null> => {
  let handle: FileHandle | undefined;
  try {
    const opened = await open(file, 'r');
    handle = opened;
    const read = async (position: number) => {
      const buffer = Buffer.alloc(WINDOW);
      const {bytesRead} = await opened.read(buffer, 0, WINDOW, position);
      return buffer.subarray(0, bytesRead);
    };

    const start = await read(0);
    if (start.toString('latin1', 0, 4) === 'fLaC') return readFlac(start);
    // The tag holds the cover, so the audio starts well past the first window.
    if (start.toString('latin1', 0, 3) === 'ID3') return readMp3(await read(10 + synchsafe(start, 6)));
    return readMp3(start);
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
};
