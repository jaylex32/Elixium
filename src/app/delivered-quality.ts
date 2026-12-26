import type {DeliveredQuality} from '../../shared/socket-events';
import {readAudioQuality, type AudioQuality} from '../lib/audio-quality';

/** Files opened at once; a library is often on a network share. */
const PARALLEL_READS = 8;

const LOSSLESS = 1000;

export const labelOf = (quality: AudioQuality): string =>
  quality.codec === 'flac'
    ? `FLAC · ${quality.bitDepth}/${Number((quality.sampleRate / 1000).toFixed(1))}`
    : `MP3 · ${quality.bitrate}k`;

/** Any FLAC ranks alike: a 16-bit one is the release's own limit, not a downgrade. */
const rankOf = (quality: AudioQuality): number => (quality.codec === 'flac' ? LOSSLESS : quality.bitrate);

/**
 * The least that satisfies a request, in the same terms.
 *
 * Reads the names the downloaders accept, and falls to the same default each of
 * them does, so "what was asked for" means here what it meant there.
 */
export const requestedRank = (service: string, quality: unknown): number => {
  const name = String(quality ?? '').toLowerCase();
  if (service === 'qobuz') return ['5', 'mp3', '320', '320kbps'].includes(name) ? 320 : LOSSLESS;
  if (['9', 'flac', 'lossless'].includes(name)) return LOSSLESS;
  if (['1', '128', '128kbps', 'mp3_128'].includes(name)) return 128;
  return 320;
};

/** The commonest label, and the first seen when two tie. */
const mostCommon = (labels: string[]): string => {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
};

/**
 * What a finished download turned out to be, read back from its files.
 *
 * Undefined when nothing could be read, so the interface keeps showing what was
 * asked for rather than something invented.
 */
export const describeDelivered = async (
  files: string[],
  service: string,
  quality: unknown,
): Promise<DeliveredQuality | undefined> => {
  const found: AudioQuality[] = [];
  const pending = [...new Set(files)];
  while (pending.length > 0) {
    const batch = await Promise.all(pending.splice(0, PARALLEL_READS).map(readAudioQuality));
    for (const entry of batch) if (entry) found.push(entry);
  }
  if (found.length === 0) return undefined;

  const wanted = requestedRank(service, quality);
  const lower = found.filter((entry) => rankOf(entry) < wanted);
  return {
    label: mostCommon(found.map(labelOf)),
    total: found.length,
    lower: lower.length,
    ...(lower.length > 0 ? {lowerLabel: mostCommon(lower.map(labelOf))} : {}),
  };
};
