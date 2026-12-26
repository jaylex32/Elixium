/*
 * Reading a watched Deezer playlist through the public API.
 *
 * This is the fallback for when the signed-in reader fails — an expired ARL
 * made every scan of a public playlist fail with "Require user auth". It has to
 * follow Deezer's pagination to the end, stop on a bad page rather than loop,
 * and say what went wrong when the playlist itself cannot be read.
 */

import test from 'ava';
import {fetchDeezerPlaylistPublic} from '../src/app/watchlist-sources';

const track = (id: number) => ({id, title: `Track ${id}`, artist: {name: 'A'}, album: {title: 'B'}});

/** A fake API: `pages` tracks per page, `total` tracks overall. */
const fakeApi = (total: number, perPage = 100) => {
  const asked: string[] = [];
  const getJson = async (url: string) => {
    asked.push(url);
    if (!url.includes('/tracks')) return {id: 1, title: 'Hits', creator: {name: 'Editor'}, tracks: {data: [track(0)]}};
    const index = Number(new URL(url).searchParams.get('index') || 0);
    const data = Array.from({length: Math.max(0, Math.min(perPage, total - index))}, (_, i) => track(index + i));
    const nextIndex = index + perPage;
    return {
      data,
      ...(nextIndex < total
        ? {next: `https://api.deezer.com/playlist/1/tracks?limit=${perPage}&index=${nextIndex}`}
        : {}),
    };
  };
  return {getJson, asked};
};

test('every page is read, in order', async (t) => {
  const {getJson} = fakeApi(250);
  const {info, tracks} = await fetchDeezerPlaylistPublic('1', getJson);
  t.is(tracks.length, 250);
  t.deepEqual(
    tracks.slice(98, 102).map((x) => x.id),
    [98, 99, 100, 101],
  );
  t.is(info.title, 'Hits');
});

test('the inline first page is not returned as part of the playlist info', async (t) => {
  const {getJson} = fakeApi(3);
  const {info} = await fetchDeezerPlaylistPublic('1', getJson);
  t.is((info as any).tracks, undefined);
});

test('a playlist Deezer refuses is reported, not returned empty', async (t) => {
  const getJson = async () => ({error: {type: 'DataException', message: 'no data', code: 800}});
  const error = await t.throwsAsync(() => fetchDeezerPlaylistPublic('999', getJson));
  t.regex(error?.message ?? '', /could not read that playlist \(no data\)/);
});

test('a page that keeps pointing at itself does not loop forever', async (t) => {
  let calls = 0;
  const getJson = async (url: string) => {
    calls += 1;
    if (!url.includes('/tracks')) return {title: 'Loop'};
    return {data: [track(calls)], next: url};
  };
  const {tracks} = await fetchDeezerPlaylistPublic('1', getJson);
  t.true(tracks.length <= 5000);
  t.true(calls < 6000);
});

test('a broken page ends the read with what came before it', async (t) => {
  let page = 0;
  const getJson = async (url: string) => {
    if (!url.includes('/tracks')) return {title: 'Partial'};
    page += 1;
    return page === 1 ? {data: [track(1), track(2)], next: 'https://api.deezer.com/next'} : {error: {message: 'quota'}};
  };
  const {tracks} = await fetchDeezerPlaylistPublic('1', getJson);
  t.deepEqual(
    tracks.map((x) => x.id),
    [1, 2],
  );
});
