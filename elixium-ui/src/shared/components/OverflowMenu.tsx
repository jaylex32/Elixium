import {useRef, useState} from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {MoreVertical, Disc3, User} from 'lucide-react';
import {cn} from '@/shared/lib/utils';
import {useNavigationStore} from '@/store/navigation-store';
import {reachableArtists, type Relations} from '@/shared/lib/relations';
import {useBackLayer} from '@/shared/hooks/useBackNavigation';
import type {Service} from '@/types';

/** Taller rows below the desktop breakpoint, where a finger picks them. */
const menuItemClass =
  'flex cursor-pointer select-none items-center gap-2.5 rounded-xs px-2.5 py-2 text-sm text-text-secondary outline-none max-lg:py-3 ' +
  'data-[highlighted]:bg-surface-bg data-[highlighted]:text-text-primary data-[disabled]:pointer-events-none data-[disabled]:opacity-40';

export const MenuItem = ({className, ...props}: DropdownMenu.DropdownMenuItemProps) => (
  <DropdownMenu.Item className={cn(menuItemClass, className)} {...props} />
);

export const MenuSeparator = () => <DropdownMenu.Separator className="my-1 h-px bg-border" />;

/** Mounted with an open menu, so a closed one — there is one per row — costs nothing. */
export function MenuBackLayer({onClose}: {onClose: () => void}) {
  useBackLayer(true, onClose);
  return null;
}

interface OverflowMenuProps {
  /** Read out by a screen reader; the button itself is only three dots. */
  label: string;
  className?: string;
  iconSize?: number;
  children: React.ReactNode;
}

/**
 * The three-dot menu.
 *
 * One component for every one of them, because opening a menu by touch needs
 * care that is easy to get wrong in one place and right in another. Radix opens
 * on pointer *down*, which is right for a mouse and wrong for a finger: a
 * scroll that happens to start on the dots opened the menu before it could turn
 * into a scroll. A touch therefore waits for the click, which the browser only
 * sends when the finger lifted without scrolling. The mouse and keyboard paths
 * are Radix's own, untouched.
 */
export function OverflowMenu({label, className, iconSize = 15, children}: OverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const opensOnClick = useRef(false);

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      {open && <MenuBackLayer onClose={() => setOpen(false)} />}
      <DropdownMenu.Trigger
        aria-label={label}
        onPointerDown={(event) => {
          opensOnClick.current = event.pointerType !== 'mouse';
          // Radix skips its own handler once the event is prevented; the click
          // and the scroll both still happen.
          if (opensOnClick.current) event.preventDefault();
        }}
        onClick={(event) => {
          // These sit inside rows and cards that play or open on click.
          event.stopPropagation();
          if (!opensOnClick.current) return;
          opensOnClick.current = false;
          setOpen((value) => !value);
        }}
        className={cn(
          'flex h-10 w-10 shrink-0 items-center justify-center rounded-sm text-text-muted transition-colors',
          'hover:bg-surface-bg hover:text-text-primary data-[state=open]:bg-surface-bg data-[state=open]:text-text-primary',
          'lg:h-7 lg:w-7',
          className,
        )}
      >
        <MoreVertical size={iconSize} />
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          // A portal still bubbles through React to the row that rendered it.
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
          className="z-modal max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[190px] max-w-[min(20rem,calc(100vw-1rem))] overflow-y-auto rounded-sm border border-border bg-card-bg p-1 shadow-lg animate-fade-in"
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

interface RelationItemsProps {
  relations: Relations | undefined;
  service: Service;
  /** Used where the payload carries an id but not the name to go with it. */
  fallback?: {artist?: string; album?: string; cover?: string};
  /** Leave the album out where the menu already sits inside it. */
  hideAlbum?: boolean;
  /** An artist whose page this already is. */
  excludeArtist?: string;
  /** Ran before navigating, for a view that has to close first. */
  onNavigate?: () => void;
}

/**
 * "Go to album" and "Go to artist", as menu entries.
 *
 * On a touch screen these replace the links under a title. Every credited
 * artist is listed rather than only the first: each name was its own link, and
 * moving them here must not make a featured guest unreachable.
 */
export function RelationMenuItems({
  relations,
  service,
  fallback,
  hideAlbum,
  excludeArtist,
  onNavigate,
}: RelationItemsProps) {
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openArtist = useNavigationStore((s) => s.openArtist);
  const artists = reachableArtists(relations, excludeArtist);
  const albumId = hideAlbum ? undefined : relations?.albumId;

  return (
    <>
      {albumId && (
        <MenuItem
          onSelect={() => {
            onNavigate?.();
            openAlbum({
              id: albumId,
              title: relations?.albumTitle ?? fallback?.album ?? 'Album',
              artist: relations?.artistName ?? fallback?.artist ?? '',
              cover: relations?.albumCover ?? fallback?.cover,
              type: 'album',
              service,
            });
          }}
        >
          <Disc3 size={14} className="shrink-0" />
          Go to album
        </MenuItem>
      )}
      {artists.map((credit) => {
        const name = credit.name || fallback?.artist || 'Artist';
        return (
          <MenuItem
            key={credit.id}
            onSelect={() => {
              onNavigate?.();
              openArtist({
                id: credit.id,
                name,
                // The one picture a payload carries is the headline artist's.
                picture: credit.id === relations?.artistId ? relations?.artistPicture : undefined,
                service,
              });
            }}
          >
            <User size={14} className="shrink-0" />
            <span className="truncate">{artists.length > 1 ? `Go to ${name}` : 'Go to artist'}</span>
          </MenuItem>
        );
      })}
    </>
  );
}
