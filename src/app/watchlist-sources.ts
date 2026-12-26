/**
 * Reading a watched Deezer playlist when the signed-in reader cannot.
 *
 * The watchlist reads Deezer playlists the way a playlist download does, through
 * the signed-in gateway — the only reader that sees private playlists. But that
 * reader needs a live session, and an expired ARL fails it with "Require user
 * auth", which turned every scan of a perfectly public playlist into an error.
 * Deezer's public API serves public playlists to anyone, so a scan falls back
 * to it rather than failing.
 *
 * Its track objects are Deezer's public shape (`id`, `title`, `artist.name`,
 * `album.cover_*`), which the watchlist's track adapter reads alongside the
 * gateway's (`SNG_ID`, `SNG_TITLE`, `ART_NAME`, `ALB_PICTURE`). Either way the
 * id is the Deezer track id, which is all the downloader asks for.
 */

type GetJson = (url: string) => Promise<any>;

/** More than any real playlist, few enough that a bad `next` cannot loop forever. */
const MAX_TRACKS = 5000;

export const fetchDeezerPlaylistPublic = async (
  playlistId: string,
  getJson: GetJson,
): Promise<{info: any; tracks: any[]}> => {
  const id = encodeURIComponent(String(playlistId));
  const info = await getJson(`https://api.deezer.com/playlist/${id}`);
  if (!info || info.error) {
    const reason = info?.error?.message || 'not found';
    throw new Error(`Deezer could not read that playlist (${reason}). A private playlist needs a valid ARL.`);
  }

  const tracks: any[] = [];
  let next: string | null = `https://api.deezer.com/playlist/${id}/tracks?limit=100&index=0`;
  while (next && tracks.length < MAX_TRACKS) {
    const page: any = await getJson(next);
    if (!page || page.error || !Array.isArray(page.data)) break;
    tracks.push(...page.data);
    next = typeof page.next === 'string' && page.data.length > 0 ? page.next : null;
  }

  const {tracks: _inline, ...meta} = info;
  return {info: meta, tracks};
};
