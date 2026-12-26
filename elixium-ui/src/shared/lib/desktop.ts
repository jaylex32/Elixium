/**
 * The desktop shell's bridge, when the interface is running inside it.
 *
 * The same build serves the web UI and the Electron window, so features that
 * only make sense locally are detected rather than assumed. A native folder
 * dialog is exactly that: in the desktop app the engine and the window are the
 * same machine, so the folders it offers are the folders downloads land in.
 * Over the network they would be the viewer's folders, which the engine cannot
 * write to — so the server build simply does not offer it.
 */
export interface DesktopBridge {
  isDesktop: true;
  pickFolder: (currentPath?: string) => Promise<string | null>;
  openFolder: (target: string) => Promise<boolean>;
  /** Absent from shells built before it existed. */
  deezerLogin?: () => Promise<string | null>;
}

declare global {
  interface Window {
    elixium?: DesktopBridge;
  }
}

export const desktop = (): DesktopBridge | undefined =>
  typeof window !== 'undefined' && window.elixium?.isDesktop ? window.elixium : undefined;

export const isDesktopApp = (): boolean => Boolean(desktop());

/**
 * A service's display name.
 *
 * Written as `service === 'deezer' ? 'Deezer' : 'Qobuz'` in half a dozen
 * places, which quietly labelled every YouTube Music artist, album and
 * playlist as "QOBUZ" the moment a third service existed — and the modals then
 * queried Qobuz for them and found nothing. One function, so adding a fourth
 * service cannot repeat it.
 */
export const serviceLabel = (service: string): string => {
  if (service === 'deezer') return 'Deezer';
  if (service === 'qobuz') return 'Qobuz';
  if (service === 'ytmusic') return 'YouTube Music';
  return service;
};
