import {useEffect, useRef} from 'react';
import {create} from 'zustand';
import {useAppStore} from '@/store/app-store';
import {useNavigationStore} from '@/store/navigation-store';
import {useTouchUi} from '@/shared/hooks/useMediaQuery';

/**
 * The phone's Back button.
 *
 * Nothing here ever told the browser that anything had been opened, so there
 * was never anything to go back to: with an album or the player on screen, Back
 * sent the Android app to the background, and left the site in a browser.
 *
 * What is open is counted — menus, the queue, the player, an album, the pages
 * walked through — and the browser's history is kept exactly that deep. Back
 * then takes one entry off, and one thing closes. When nothing is left, Back
 * does what it always did.
 */

interface Layer {
  id: number;
  close: () => void;
}

interface LayerState {
  layers: Layer[];
  add: (layer: Layer) => void;
  remove: (id: number) => void;
}

/** Everything drawn over the page, in the order it was opened. */
const useLayerStore = create<LayerState>((set) => ({
  layers: [],
  add: (layer) => set((s) => ({layers: [...s.layers, layer]})),
  remove: (id) => set((s) => ({layers: s.layers.filter((layer) => layer.id !== id)})),
}));

let nextLayerId = 0;

/** Something Back should close, for as long as it is open. */
export function useBackLayer(open: boolean, close: () => void): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });

  useEffect(() => {
    if (!open) return;
    nextLayerId += 1;
    const id = nextLayerId;
    useLayerStore.getState().add({id, close: () => latest.current()});
    return () => useLayerStore.getState().remove(id);
  }, [open]);
}

/** One step back: the newest layer, then the detail windows, then the page. */
const stepBack = (): void => {
  const {layers} = useLayerStore.getState();
  if (layers.length > 0) {
    layers[layers.length - 1].close();
    return;
  }
  const details = useNavigationStore.getState();
  if (details.stack.length > 0) details.back();
  else useAppStore.getState().goBackPage();
};

const openCount = (): number =>
  useLayerStore.getState().layers.length +
  useNavigationStore.getState().stack.length +
  useAppStore.getState().pageHistory.length;

const historyDepth = (): number => Number(window.history.state?.elixiumDepth) || 0;

/** Long enough for a menu to close and what it opened to appear. */
const SETTLE_MS = 60;
/** A jump the browser never confirms must not leave this stuck waiting. */
const JUMP_TIMEOUT_MS = 600;

/**
 * Keeps the history as deep as the interface. Mounted once, in the shell.
 *
 * Touch only. On a computer the browser's own Back keeps its usual meaning, and
 * nothing is written to the history at all.
 */
export function useBackNavigation(): void {
  const touch = useTouchUi();

  useEffect(() => {
    let settle = 0;
    let jumping = 0;

    const sync = () => {
      if (jumping) return;
      const wanted = touch ? openCount() : 0;
      const current = historyDepth();
      for (let depth = current + 1; depth <= wanted; depth += 1) {
        window.history.pushState({elixiumDepth: depth}, '');
      }
      if (wanted < current) {
        // Closed from the screen rather than with Back: drop the spare entries,
        // or the next press would be spent on something already gone.
        jumping = window.setTimeout(() => {
          jumping = 0;
        }, JUMP_TIMEOUT_MS);
        window.history.go(wanted - current);
      }
    };

    const scheduleSync = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(sync, SETTLE_MS);
    };

    const onPopState = () => {
      if (jumping) {
        window.clearTimeout(jumping);
        jumping = 0;
      } else if (touch && historyDepth() < openCount()) {
        stepBack();
      }
      scheduleSync();
    };

    window.addEventListener('popstate', onPopState);
    const unsubscribe = [
      useLayerStore.subscribe(scheduleSync),
      useNavigationStore.subscribe(scheduleSync),
      useAppStore.subscribe((state, previous) => {
        if (state.pageHistory !== previous.pageHistory) scheduleSync();
      }),
    ];
    // A reload keeps the browser's place but closes everything that was open.
    scheduleSync();

    return () => {
      window.removeEventListener('popstate', onPopState);
      unsubscribe.forEach((stop) => stop());
      window.clearTimeout(settle);
      window.clearTimeout(jumping);
    };
  }, [touch]);
}
