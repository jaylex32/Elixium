import {getSocket} from '@/shared/lib/socket';
import {useAppStore} from '@/store/app-store';

/**
 * The link the watchlist follows a playlist by.
 *
 * The server takes a URL rather than an id, because it also accepts Spotify and
 * Tidal links. This was written out as `service === 'deezer' ? deezer : qobuz`
 * in four places — Search, Charts, the playlist modal — so every YouTube Music
 * playlist became a Qobuz link with a YouTube id in it, and the server then
 * tried to sign in to Qobuz to read it. One function, so a service cannot be
 * missed in one place and handled in another.
 *
 * A YouTube Music playlist's browse id carries a `VL` that its link does not.
 */
export const watchPlaylistUrl = (id: string, service: string): string => {
  if (service === 'deezer') return `https://www.deezer.com/playlist/${id}`;
  if (service === 'ytmusic') return `https://music.youtube.com/playlist?list=${String(id).replace(/^VL/, '')}`;
  return `https://play.qobuz.com/playlist/${id}`;
};

/**
 * Ask the server to watch a playlist, saying which service is in use.
 *
 * A Spotify or Tidal playlist has no tracks of its own to download; it is
 * converted into a catalogue service. That was always Qobuz — even for someone
 * using Deezer with Qobuz switched off, who then got Qobuz's sign-in error for
 * a playlist that had nothing to do with Qobuz. The server converts into the
 * service named here instead.
 */
export const requestWatchPlaylist = (url: string | undefined): void => {
  if (!url) return;
  getSocket().emit('addWatchedPlaylist', {url, service: useAppStore.getState().service});
};
