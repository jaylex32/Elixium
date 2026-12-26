import {ListPlus, ListEnd, Download, Play, Link2, Disc3, User} from 'lucide-react';
import {toast} from 'sonner';
import {copyText} from '@/shared/lib/utils';
import {usePlayerStore} from '@/store/player-store';
import {useNavigationStore} from '@/store/navigation-store';
import {useTouchUi} from '@/shared/hooks/useMediaQuery';
import {buildServiceUrl} from '@/shared/lib/events';
import {hasRelationItems, type Relations} from '@/shared/lib/relations';
import type {Track} from '@/types';
import {DownloadQualityItems} from '@/shared/components/DownloadQuality';
import {
  MenuItem,
  MenuSeparator,
  OverflowMenu,
  RelationMenuItems,
} from '@/shared/components/OverflowMenu';

interface TrackActionsProps {
  track: Track;
  /**
   * Where this track sits in the catalogue.
   *
   * Supplied by rows that have the raw payload; without it the menu simply
   * omits the two jump entries rather than offering links that go nowhere.
   */
  relations?: Relations;
  /** Given a quality, download at that instead of the configured default. */
  onDownload?: (quality?: string) => void;
  onPlay?: () => void;
  className?: string;
  /** The artist whose page this row is on, who needs no way back to it. */
  excludeArtist?: string;
}

/**
 * Per-track overflow menu.
 *
 * The player store has supported playNext and addToQueue since the queue panel
 * landed, but nothing in the UI ever called them — so a user could only ever
 * replace the queue by playing something, never build one up. A menu keeps
 * these available without adding a third and fourth icon to every row.
 */
export function TrackActions({track, relations, onDownload, onPlay, className, excludeArtist}: TrackActionsProps) {
  const touch = useTouchUi();
  const playNext = usePlayerStore((s) => s.playNext);
  const addToQueue = usePlayerStore((s) => s.addToQueue);
  const queueLength = usePlayerStore((s) => s.queue.length);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openArtist = useNavigationStore((s) => s.openArtist);

  const copyLink = async () => {
    try {
      /*
       * A YouTube Music track has no Deezer or Qobuz address to copy — it is
       * only resolved onto one at download time, and that match is not what
       * someone pasting a link means to share.
       */
      const url =
        track.service === 'ytmusic'
          ? `https://music.youtube.com/watch?v=${track.id}`
          : buildServiceUrl(track.id, 'track', track.service);
      const ok = await copyText(url);
      if (ok) toast.success('Link copied', {description: url, duration: 2200});
      else toast.error('Could not copy the link');
    } catch (error) {
      // buildServiceUrl refuses ids that belong to another service rather than
      // producing a URL that resolves to nothing.
      toast.error('No link for this item', {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };

  return (
    <OverflowMenu
      label={`More actions for ${track.title}`}
      className={className}
      iconSize={touch ? 18 : 15}
    >
      {onPlay && (
        <MenuItem onSelect={onPlay}>
          <Play size={14} />
          Play now
        </MenuItem>
      )}

      <MenuItem
        onSelect={() => {
          playNext(track);
          toast.success('Playing next', {description: track.title, duration: 1800});
        }}
      >
        <ListPlus size={14} />
        Play next
      </MenuItem>

      <MenuItem
        onSelect={() => {
          addToQueue(track);
          toast.success('Added to queue', {
            description: `${track.title} · position ${queueLength + 1}`,
            duration: 1800,
          });
        }}
      >
        <ListEnd size={14} />
        Add to queue
      </MenuItem>

      {/* On touch the names under the title are not links, so this is where
          every one of them has to be reachable, featured artists included. */}
      {touch && hasRelationItems({relations, excludeArtist}) && (
        <>
          <MenuSeparator />
          <RelationMenuItems
            relations={relations}
            service={track.service}
            fallback={track}
            excludeArtist={excludeArtist}
          />
        </>
      )}

      {!touch && (relations?.albumId || relations?.artistId) && (
        <>
          <MenuSeparator />
          {relations?.albumId && (
            <MenuItem
              onSelect={() =>
                openAlbum({
                  id: relations.albumId as string,
                  title: relations.albumTitle ?? track.album ?? 'Album',
                  artist: relations.artistName ?? track.artist,
                  cover: relations.albumCover ?? track.cover,
                  type: 'album',
                  service: track.service,
                })
              }
            >
              <Disc3 size={14} />
              Go to album
            </MenuItem>
          )}
          {relations?.artistId && (
            <MenuItem
              onSelect={() =>
                openArtist({
                  id: relations.artistId as string,
                  name: relations.artistName ?? track.artist,
                  picture: relations.artistPicture,
                  service: track.service,
                })
              }
            >
              <User size={14} />
              Go to artist
            </MenuItem>
          )}
        </>
      )}

      <MenuSeparator />
      <MenuItem onSelect={copyLink}>
        <Link2 size={14} />
        Copy link
      </MenuItem>

      {onDownload && (
        <MenuItem onSelect={() => onDownload()}>
          <Download size={14} />
          Download
        </MenuItem>
      )}

      {/* The qualities sit under the plain Download rather than behind a
          submenu: the list is three or four lines, and a submenu would add
          a hover step to reach them. */}
      {onDownload && (
        <>
          <MenuSeparator />
          <DownloadQualityItems service={track.service} onPick={(quality) => onDownload(quality)} />
        </>
      )}
    </OverflowMenu>
  );
}
