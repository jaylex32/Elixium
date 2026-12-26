'use strict';
/* eslint-disable @typescript-eslint/no-var-requires -- Electron's main process is CommonJS. */

const {BrowserWindow, session} = require('electron');

/**
 * Signing in to Deezer, on Deezer's own page.
 *
 * What Elixium needs is the ARL, a cookie Deezer sets once somebody is signed
 * in, and until now that meant digging it out of a browser's developer tools.
 * This opens the real login page in a window of its own and picks the cookie up
 * when it appears.
 *
 * The password is typed into Deezer's page and goes to Deezer. Elixium does not
 * see it, ask for it or store it — and could not use it anyway, since Deezer's
 * security check stands in front of any login that does not come from a page.
 *
 * The window shares nothing with the app: no preload, no Node, and a session of
 * its own that is emptied before and after, so nobody else's login is found
 * there and none is left behind.
 */

const LOGIN_URL = 'https://www.deezer.com/login';
const HOME_URL = 'https://www.deezer.com/';
const GATEWAY = 'https://www.deezer.com/ajax/gw-light.php';
const PARTITION = 'deezer-login';
const POLL_MS = 1200;

const isArl = (value) => typeof value === 'string' && /^[0-9a-zA-Z]{192}$/.test(value);

/** One call to the gateway the website itself uses, with this window's cookies. */
const gateway = async (store, method, token) => {
  const url = `${GATEWAY}?method=${method}&input=3&api_version=1.0&api_token=${encodeURIComponent(token)}`;
  const response = await store.fetch(url, {credentials: 'include'});
  return (await response.json())?.results;
};

/**
 * The ARL, once there is one.
 *
 * The cookie is enough when it is there. It is not always: getting past the
 * security check can sign somebody in without it being set. Deezer hands it to
 * a signed-in caller that asks, so that is the second way.
 */
const findArl = async (store) => {
  const [cookie] = await store.cookies.get({url: HOME_URL, name: 'arl'});
  if (isArl(cookie?.value)) return cookie.value;

  const user = await gateway(store, 'deezer.getUserData', '');
  if (!(Number(user?.USER?.USER_ID) > 0)) return null;
  const arl = await gateway(store, 'user.getArl', user.checkForm ?? '');
  return isArl(arl) ? arl : null;
};

let current = null;

/** Resolves to the ARL, or null when the window is closed without signing in. */
const openDeezerLogin = (parent) => {
  // A second press brings back the window already open instead of stacking one.
  if (current) {
    current.window.focus();
    return current.result;
  }

  const store = session.fromPartition(PARTITION);
  /* Some sign-in pages turn away anything that is not plainly a browser, and
     this is one: the names added to the end are all that says otherwise. */
  store.setUserAgent(store.getUserAgent().replace(/\s(?:elixium[^\s/]*|Electron)\/\S+/gi, ''));

  const webPreferences = {partition: PARTITION, nodeIntegration: false, contextIsolation: true, sandbox: true};
  const window = new BrowserWindow({
    width: 480,
    height: 780,
    parent: parent ?? undefined,
    title: 'Log in to Deezer',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences,
  });

  // "Continue with…" opens a window of its own, which has to share the session.
  window.webContents.setWindowOpenHandler(({url}) =>
    url.startsWith('https://')
      ? {action: 'allow', overrideBrowserWindowOptions: {autoHideMenuBar: true, webPreferences}}
      : {action: 'deny'},
  );

  const result = new Promise((resolve) => {
    let arl = null;
    let checking = false;

    const check = async () => {
      if (checking || arl) return;
      checking = true;
      try {
        arl = await findArl(store);
        if (arl && !window.isDestroyed()) window.close();
      } catch {
        // Offline for a moment, or a page that is still changing over.
      } finally {
        checking = false;
      }
    };
    const timer = setInterval(check, POLL_MS);

    window.once('closed', () => {
      clearInterval(timer);
      current = null;
      store.clearStorageData().catch(() => undefined);
      resolve(arl);
    });
  });

  current = {window, result};
  store
    .clearStorageData()
    .catch(() => undefined)
    .then(() => (window.isDestroyed() ? undefined : window.loadURL(LOGIN_URL)))
    // A failed load leaves Chromium's own error page, which says what is wrong.
    .catch(() => undefined);
  return result;
};

module.exports = {openDeezerLogin, isArl};
