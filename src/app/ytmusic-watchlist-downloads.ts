import type {YtMusicService} from './ytmusic-service';

/**
 * Downloads for watchlist items that belong to YouTube Music.
 *
 * The download queue knows Deezer and Qobuz and nothing else, so a watched
 * YouTube Music artist's new release or a watched YouTube Music playlist's new
 * tracks had nowhere to go — the dispatchers sorted every item into one of the
 * two lossless services, and a YouTube browse id meant nothing to either.
 *
 * This takes the same path a pasted YouTube Music link already takes: expand
 * the release into its tracks, then fetch each one with `downloadToLibrary`.
 * Metadata and progress events match `/api/ytmusic/download` field for field,
 * so a file downloaded from the watchlist is tagged and filed exactly like
 * one downloaded by hand, and appears in the queue the same way.
 */

interface Dependencies {
  ytmusic: YtMusicService;
  /** Broadcast a socket event to every connected client. */
  emit: (event: string, payload: Record<string, unknown>) => void;
}

/** One file to fetch. */
interface Row {
  videoId: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  playlist?: string;
  year: number | null;
  trackNumber: number | null;
  trackTotal: number | null;
  cover: string;
  musicVideoType?: string;
}

const VIDEO_ID = /^[\w-]{11}$/;

let sequence = 0;

export const createYtMusicWatchlistDownloader = ({ytmusic, emit}: Dependencies) => {
  /** The files an item stands for. */
  const expand = async (item: any): Promise<Row[]> => {
    const type = String(item?.type || '');

    if (type === 'ytmusic-playlist') {
      const tracks: any[] = Array.isArray(item?.tracks) ? item.tracks : [];
      const title = String(item?.title || 'Playlist');
      return tracks.map((track) => ({
        videoId: String(track?.videoId || track?.id || ''),
        title: String(track?.title || 'Unknown title'),
        artist: String(track?.artist || 'Unknown artist'),
        album: String(track?.album || ''),
        /*
         * A playlist has no album artist. Each track keeps its own, as the
         * interface's playlist download does — otherwise the saved layout files
         * the whole list under whoever happened to come first.
         */
        albumArtist: String(track?.artist || 'Unknown artist'),
        playlist: title,
        year: null,
        trackNumber: null,
        trackTotal: tracks.length > 1 ? tracks.length : null,
        cover: String(track?.cover || ''),
        musicVideoType: track?.musicVideoType ? String(track.musicVideoType) : undefined,
      }));
    }

    if (type === 'album') {
      const album = await ytmusic.album(String(item?.id || ''));
      if (!album) throw new Error(`"${item?.title || 'That release'}" could not be read from YouTube Music`);
      const tracks = Array.isArray(album.tracks) ? album.tracks : [];
      return tracks.map((track: any) => {
        const raw = track?.rawData ?? {};
        return {
          videoId: String(raw.videoId || track?.id || ''),
          title: String(track?.title || 'Unknown title'),
          artist: String(track?.artist || album.artist || 'Unknown artist'),
          album: String(track?.album || album.title || ''),
          albumArtist: String(album.artist || item?.artist || track?.artist || 'Unknown artist'),
          year: album.year ?? null,
          trackNumber: raw.trackNumber ? Number(raw.trackNumber) : null,
          trackTotal: tracks.length > 1 ? tracks.length : null,
          cover: String(raw.cover || album.cover || ''),
          musicVideoType: raw.musicVideoType ? String(raw.musicVideoType) : undefined,
        };
      });
    }

    if (type === 'track') {
      const raw = item?.rawData ?? {};
      return [
        {
          videoId: String(raw.videoId || item?.id || ''),
          title: String(item?.title || 'Unknown title'),
          artist: String(item?.artist || 'Unknown artist'),
          album: String(item?.album || ''),
          albumArtist: String(item?.artist || 'Unknown artist'),
          year: null,
          trackNumber: null,
          trackTotal: null,
          cover: String(raw.cover || ''),
          musicVideoType: raw.musicVideoType ? String(raw.musicVideoType) : undefined,
        },
      ];
    }

    return [];
  };

  /** Fetch one file, reporting progress the way every other download does. */
  const fetchRow = async (row: Row) => {
    sequence += 1;
    const itemId = `ytmusic-${row.videoId}-${Date.now()}-${sequence}`;
    const progress = (payload: Record<string, unknown>) => emit('downloadProgress', {itemId, ...payload});

    if (!VIDEO_ID.test(row.videoId)) {
      progress({itemStatus: 'error', currentTrack: row.title, message: 'Not a YouTube video id'});
      return;
    }

    try {
      progress({itemStatus: 'downloading', currentTrack: row.title, percentage: 0});

      const result = await ytmusic.downloadToLibrary(
        row.videoId,
        {
          title: row.title,
          artist: row.artist,
          album: row.album,
          albumArtist: row.albumArtist,
          playlist: row.playlist,
          year: row.year,
          trackNumber: row.trackNumber,
          trackTotal: row.trackTotal,
          coverUrl: row.cover,
          musicVideoType: row.musicVideoType,
          comment: `YouTube Music · https://music.youtube.com/watch?v=${row.videoId}`,
        },
        (received, total) => {
          if (total) progress({itemStatus: 'downloading', percentage: Math.round((received / total) * 100)});
        },
      );

      if (!result.tagged) console.log('ytmusic: saved without tags — ' + result.path);
      progress({itemStatus: 'completed', percentage: 100, folder: result.folder, files: [result.path]});
      emit('downloadComplete', {itemId, count: 1, files: [result.path]});
    } catch (error: any) {
      const message = error?.message || 'The download failed';
      progress({itemStatus: 'error', currentTrack: row.title, message});
      emit('directUrlDownloadError', {itemId, message});
    }
  };

  /**
   * Download every item, one file at a time.
   *
   * Sequential on purpose: this is what a scheduled scan runs unattended, and
   * YouTube answers a burst of parallel requests from one session by refusing
   * them. One release that cannot be read is reported and skipped, never
   * allowed to end the rest.
   */
  return async (items: any[]): Promise<void> => {
    for (const item of Array.isArray(items) ? items : []) {
      let rows: Row[] = [];
      try {
        rows = await expand(item);
      } catch (error: any) {
        sequence += 1;
        emit('downloadProgress', {
          itemId: `ytmusic-${String(item?.id || 'item')}-${Date.now()}-${sequence}`,
          itemStatus: 'error',
          currentTrack: String(item?.title || 'YouTube Music'),
          message: error?.message || 'That release could not be read',
        });
        continue;
      }
      for (const row of rows) {
        await fetchRow(row);
      }
    }
  };
};
