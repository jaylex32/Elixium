import {existsSync, renameSync, unlinkSync, writeFileSync} from 'fs';
import {readAudioQuality} from './audio-quality';

/**
 * Whether a file is certainly a 128 (or lower) MP3.
 *
 * The one lower tier that hides behind the same filename as the one above it.
 * Anything that cannot be read with certainty is not low: a file is only ever
 * replaced on proof.
 */
export const isLowMp3 = async (file: string): Promise<boolean> => {
  const quality = await readAudioQuality(file);
  return quality?.codec === 'mp3' && quality.bitrate <= 128;
};

/**
 * Put a better copy where a worse one is, without a moment where there is none.
 *
 * Written beside it first and only then renamed over it, so a full disk, a
 * crash or a file held open by a player leaves the original exactly as it was.
 * The new copy is read back too: being asked for as 320 is not proof that it is.
 */
export const replaceWithBetter = async (savePath: string, contents: Buffer): Promise<void> => {
  const incoming = `${savePath}.elixium-new`;
  try {
    writeFileSync(incoming, contents);
    const quality = await readAudioQuality(incoming);
    if (quality?.codec !== 'mp3' || quality.bitrate <= 128) {
      throw new Error('The new copy was no better than the one already saved');
    }
    renameSync(incoming, savePath);
  } catch (error) {
    if (existsSync(incoming)) unlinkSync(incoming);
    throw error;
  }
};
