/*
 * Reading what a file really is, and replacing one on the strength of it.
 *
 * A 320 that fell back to 128 keeps its name, so the file itself is the only
 * evidence — and since a file can now be replaced because of what is read here,
 * anything uncertain has to come back as unknown rather than as a guess.
 */

import test from 'ava';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {readAudioQuality} from '../src/lib/audio-quality';
import {isLowMp3, replaceWithBetter} from '../src/lib/better-copy';
import {describeDelivered} from '../src/app/delivered-quality';

const BITRATE_INDEX: Record<number, number> = {128: 9, 192: 11, 256: 13, 320: 14};

/** A run of valid MPEG-1 Layer III frames at 44.1 kHz. */
const mp3 = (kbps: number, {tag = 0, marker = '', frames = 6, fill = 0} = {}) => {
  const length = Math.floor((144000 * kbps) / 44100);
  const frame = Buffer.alloc(length, fill);
  frame.set([0xff, 0xfb, BITRATE_INDEX[kbps] << 4, 0x64]);
  const first = Buffer.from(frame);
  if (marker) first.write(marker, 36, 'latin1');
  const audio = Buffer.concat([first, ...Array.from({length: frames - 1}, () => frame)]);
  if (!tag) return audio;
  const id3 = Buffer.alloc(10 + tag, 0xff); // a cover full of bytes that look like frame syncs
  id3.write('ID3', 0, 'latin1');
  id3.set([3, 0, 0, (tag >> 21) & 0x7f, (tag >> 14) & 0x7f, (tag >> 7) & 0x7f, tag & 0x7f], 3);
  return Buffer.concat([id3, audio]);
};

const flac = (bits: number, rate: number) => {
  const b = Buffer.alloc(64);
  b.write('fLaC', 0, 'latin1');
  b.set([0x80, 0, 0, 34], 4);
  b.writeUInt32BE(((rate << 12) | (1 << 9) | ((bits - 1) << 4)) >>> 0, 18);
  return b;
};

const inTemp = (name: string, contents: Buffer) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'elixium-aq-')), name);
  fs.writeFileSync(file, contents);
  return file;
};

test('FLAC depth and rate, up to 24/192', async (t) => {
  for (const [bits, rate] of [
    [16, 44100],
    [24, 88200],
    [24, 192000],
  ]) {
    t.deepEqual(await readAudioQuality(inTemp('a.flac', flac(bits, rate))), {
      codec: 'flac',
      bitDepth: bits,
      sampleRate: rate,
    });
  }
});

test('MP3 bitrate is read past a large tag', async (t) => {
  for (const kbps of [128, 320]) {
    const quality = await readAudioQuality(inTemp('a.mp3', mp3(kbps, {tag: 60000, marker: 'Info'})));
    t.deepEqual(quality, {codec: 'mp3', bitrate: kbps, sampleRate: 44100});
  }
});

test('variable rate, junk, empty and missing files are unknown', async (t) => {
  t.is(await readAudioQuality(inTemp('v.mp3', mp3(128, {marker: 'Xing'}))), null);
  t.is(await readAudioQuality(inTemp('j.mp3', Buffer.alloc(5000, 0x41))), null);
  t.is(await readAudioQuality(inTemp('e.mp3', Buffer.alloc(0))), null);
  t.is(await readAudioQuality('/no/such/file.mp3'), null);
});

test('only a certain 128 counts as replaceable', async (t) => {
  t.true(await isLowMp3(inTemp('a.mp3', mp3(128))));
  t.false(await isLowMp3(inTemp('a.mp3', mp3(192))));
  t.false(await isLowMp3(inTemp('a.mp3', mp3(320))));
  t.false(await isLowMp3(inTemp('a.mp3', mp3(128, {marker: 'Xing'}))));
  t.false(await isLowMp3(inTemp('a.mp3', flac(16, 44100))));
});

test('a better copy takes the place of the old one and leaves nothing behind', async (t) => {
  const file = inTemp('a.mp3', mp3(128));
  await replaceWithBetter(file, mp3(320));
  t.like(await readAudioQuality(file), {bitrate: 320});
  t.deepEqual(fs.readdirSync(path.dirname(file)), ['a.mp3']);
});

test('a copy that is no better, or not audio, never touches the original', async (t) => {
  const original = mp3(128, {fill: 7});
  for (const contents of [mp3(128), Buffer.from('<html>not found</html>'), Buffer.alloc(0)]) {
    const file = inTemp('a.mp3', original);
    await t.throwsAsync(() => replaceWithBetter(file, contents));
    t.true(fs.readFileSync(file).equals(original));
    t.deepEqual(fs.readdirSync(path.dirname(file)), ['a.mp3']);
  }
});

test('a download says what arrived, and how much of it fell short', async (t) => {
  const hi = inTemp('1.flac', flac(24, 88200));
  const cd = inTemp('2.flac', flac(16, 44100));
  const m320 = inTemp('3.mp3', mp3(320));
  const m128 = inTemp('4.mp3', mp3(128));

  t.deepEqual(await describeDelivered([hi], 'deezer', 'FLAC'), {label: 'FLAC · 24/88.2', total: 1, lower: 0});
  t.deepEqual(await describeDelivered([cd, cd, m320], 'deezer', 'flac'), {
    label: 'FLAC · 16/44.1',
    total: 2,
    lower: 1,
    lowerLabel: 'MP3 · 320k',
  });
  t.like(await describeDelivered([m128], 'deezer', 'MP3_320'), {lower: 1, lowerLabel: 'MP3 · 128k'});
  t.like(await describeDelivered([m128], 'deezer', '128'), {lower: 0});
  // A CD-quality release on Qobuz is all there is of it, not a downgrade.
  t.like(await describeDelivered([cd], 'qobuz', '27'), {lower: 0, label: 'FLAC · 16/44.1'});
  t.is(await describeDelivered(['/gone.mp3'], 'deezer', 'FLAC'), undefined);
});
