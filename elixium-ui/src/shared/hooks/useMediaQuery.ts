import {useSyncExternalStore} from 'react';

interface QuerySource {
  subscribe: (onChange: () => void) => () => void;
  getSnapshot: () => boolean;
}

/*
 * One listener per query, however many components ask.
 *
 * Track rows and cards read a media query each, so a page of a hundred would
 * otherwise hold a hundred listeners — and, since the subscribe function was
 * rebuilt on every render, drop and re-add all of them each time.
 */
const sources = new Map<string, QuerySource>();

const sourceFor = (query: string): QuerySource => {
  const known = sources.get(query);
  if (known) return known;

  const list = window.matchMedia(query);
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const source: QuerySource = {
    subscribe: (onChange) => {
      if (listeners.size === 0) list.addEventListener('change', notify);
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
        if (listeners.size === 0) list.removeEventListener('change', notify);
      };
    },
    getSnapshot: () => list.matches,
  };
  sources.set(query, source);
  return source;
};

const UNAVAILABLE: QuerySource = {subscribe: () => () => undefined, getSnapshot: () => false};

/**
 * Subscribe to a CSS media query.
 *
 * useSyncExternalStore rather than useEffect + useState: it reads the match
 * during render, so the first paint is already correct. The effect-based
 * version renders the desktop tree once and then corrects itself, which on a
 * phone shows a full-width sidebar for a frame.
 */
export function useMediaQuery(query: string): boolean {
  const {subscribe, getSnapshot} =
    typeof window === 'undefined' || !window.matchMedia ? UNAVAILABLE : sourceFor(query);

  // Server snapshot: assume desktop so static output keeps the full layout.
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/**
 * Breakpoints mirror the layout-metric media query in index.css. Both must
 * change together — the CSS controls sizing, this controls which components
 * mount, and a mismatch produces a sidebar with zero width or a bottom nav
 * overlapping a rail.
 */
export const useIsMobile = (): boolean => useMediaQuery('(max-width: 1023px)');
export const useIsCompact = (): boolean => useMediaQuery('(max-width: 639px)');

/**
 * Whether this is being used with a finger rather than a mouse.
 *
 * The phone and tablet layout, which is what the Android app and a mobile
 * browser show, plus any larger screen whose only pointer is touch. In it,
 * artist and album names under a title are plain text and the ways to open them
 * live in the three-dot menu: as links they were small, they were everywhere,
 * and they sat exactly where a thumb lands. A computer keeps the links.
 */
export const useTouchUi = (): boolean =>
  useMediaQuery('(max-width: 1023px), (hover: none) and (pointer: coarse)');

export const usePrefersReducedMotion = (): boolean => useMediaQuery('(prefers-reduced-motion: reduce)');
