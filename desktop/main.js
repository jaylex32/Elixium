'use strict';
/* eslint-disable @typescript-eslint/no-var-requires -- Electron's main process is CommonJS. */

/**
 * Electron shell for Elixium.
 *
 * The download engine is unchanged: this starts the existing server on
 * loopback and points a native window at it. Nothing about the CLI, the
 * packaged server binaries or the Android client is affected, which is the
 * whole reason for running it rather than reimplementing it — the services in
 * src/ are wired at module scope in elixium.ts, tangled with CLI argument
 * parsing, so importing them here would fight that.
 *
 * The server is a child process rather than in-process for the same reason,
 * plus one benefit: if it dies, the window survives and can restart it instead
 * of the whole app disappearing.
 */

const {app, BrowserWindow, Menu, shell, dialog, ipcMain} = require('electron');
const {spawn} = require('child_process');
const {createServer} = require('net');
const path = require('path');
const fs = require('fs');
const http = require('http');
const {engineLogTail} = require('./engine-log');
const {waitForCoreReady, terminateChild} = require('./readiness');
const {openDeezerLogin} = require('./deezer-login');

/**
 * Where the server's config, downloads and state live.
 *
 * Resolved lazily: app.getPath is unavailable until the app object exists, and
 * reading it at module scope crashes before any error handler is installed.
 */
let dataDir = '';

let serverProcess = null;
let serverPort = 0;
let mainWindow = null;
/** True once /health has answered, so a later exit is a crash and not a boot failure. */
let engineReady = false;

/** The most recent health payload, so a failure can name the stage it reached. */
let lastHealth = null;

/** How the engine died while starting, when it did. */
let engineExit = null;
/** Set during quit so the exit handler does not treat it as a crash. */
let quitting = false;

/**
 * Ask the OS for a free port.
 *
 * Binding to 127.0.0.1 rather than a fixed port avoids colliding with an
 * Elixium server the user may already run, and loopback-only binds do not
 * raise a Windows firewall prompt.
 */
const findFreePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const {port} = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** Is this exact port free right now? */
const isPortFree = (port) =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });

/**
 * Reuse the same port between launches.
 *
 * This is not a nicety. The window loads http://127.0.0.1:<port>, and every
 * browser storage API is scoped to the origin — which includes the port. A
 * fresh port each launch therefore means a fresh, empty localStorage each
 * launch, so the theme, the download history, recent searches and everything
 * else the interface remembers silently reset every time the app was reopened.
 * It looked like settings "not saving"; nothing was ever loaded to begin with.
 *
 * The port is remembered in app data and reused whenever it is still free,
 * falling back to a new one only if something else has taken it — which keeps
 * the origin stable in practice without hardcoding a port that could collide
 * with an Elixium server the user already runs.
 */
const resolveStablePort = async () => {
  const portFile = path.join(dataDir, 'port.json');

  try {
    const saved = Number(JSON.parse(fs.readFileSync(portFile, 'utf8')).port);
    if (Number.isInteger(saved) && saved > 1024 && saved < 65536 && (await isPortFree(saved))) {
      return saved;
    }
  } catch {
    // No remembered port yet, or it is unusable — fall through and pick one.
  }

  const port = await findFreePort();
  try {
    fs.writeFileSync(portFile, JSON.stringify({port}), 'utf8');
  } catch {
    // Not fatal: the app still runs, it just will not remember state next time.
  }
  return port;
};

/**
 * Locate the compiled server.
 *
 * Unpacked in a build (asar cannot be executed from), alongside the repo in
 * development.
 */
const resolveServerEntry = () => {
  const candidates = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'server', 'elixium.js'),
    path.join(process.resourcesPath || '', 'server', 'elixium.js'),
    path.join(__dirname, '..', 'dist', 'src', 'elixium.js'),
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || null;
};

/**
 * Poll /health until the engine reports core readiness.
 *
 * "Core ready" means the HTTP listener is bound and serving — deliberately not
 * "every provider has initialised". Optional providers warm up behind the open
 * port and report their own state through this same endpoint, so one that is
 * slow, unreachable or misconfigured degrades that provider instead of
 * preventing the app from opening. That distinction is what stopped this being
 * a recurring startup failure.
 *
 * Two minutes is a last-resort boundary against an engine that is genuinely
 * wedged, not the mechanism that handles a blocked provider. The first launch
 * on macOS is the slow one — Gatekeeper scans a freshly downloaded app before
 * its child process may run — so the boundary stays generous. Do not raise it
 * to "fix" a startup hang: that was tried in 1.3.4 and the failure came back.
 */
/** One /health request, resolved to {statusCode, body} or null if it did not answer. */
const probeHealth = (port) =>
  new Promise((resolve) => {
    const request = http.get({host: '127.0.0.1', port, path: '/api/v1/health', timeout: 2000}, (response) => {
      let body = '';
      response.setEncoding('utf8');
      // A health payload is small; the cap only guards against a wedged
      // process streaming into memory forever.
      response.on('data', (chunk) => {
        if (body.length < 64 * 1024) body += chunk;
      });
      response.on('error', () => resolve(null));
      response.on('end', () => resolve({statusCode: response.statusCode, body}));
    });
    request.on('error', () => resolve(null));
    request.on('timeout', () => {
      request.destroy();
      resolve(null);
    });
  });

const waitForServer = (port, timeoutMs = 120_000) =>
  waitForCoreReady({
    timeoutMs,
    probe: () => probeHealth(port),
    getExit: () => engineExit,
    getTail: () => engineLogTail(dataDir),
  }).then(({lastHealth: health}) => {
    lastHealth = health;
  });

const startServer = async () => {
  const entry = resolveServerEntry();
  if (!entry) throw new Error('Could not find the Elixium engine inside this build.');

  serverPort = await resolveStablePort();

  /*
   * No --openssl-legacy-provider here, deliberately.
   *
   * Deezer streams are Blowfish-encrypted, and on Node 17+ that cipher lives
   * behind OpenSSL 3's legacy provider — which is why the standalone server
   * re-execs itself with the flag. Electron links BoringSSL instead, where
   * bf-cbc is simply available, so the flag is unnecessary; and Electron
   * rejects it outright as an unknown option, which is what made the engine
   * fail to start at all. Verified directly: bf-cbc constructs under Electron
   * and throws ERR_OSSL_EVP_UNSUPPORTED under plain Node 20.
   */
  serverProcess = spawn(
    process.execPath,
    [
      entry,
      '--web',
      '--port',
      String(serverPort),
      // Local-only: an app on someone's laptop has no business listening on
      // their network, and this is what keeps that true rather than assumed.
      '--host',
      '127.0.0.1',
      '--config-file',
      path.join(dataDir, 'elixium.config.json'),
    ],
    {
      cwd: dataDir,
      // ELECTRON_RUN_AS_NODE makes the Electron binary behave as plain Node,
      // so no separate Node install is required on the user's machine.
      env: {...process.env, ELECTRON_RUN_AS_NODE: '1'},
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  const logPath = path.join(dataDir, 'engine.log');
  const logStream = fs.createWriteStream(logPath, {flags: 'a'});
  serverProcess.stdout.pipe(logStream);
  serverProcess.stderr.pipe(logStream);

  serverProcess.on('exit', (code) => {
    serverProcess = null;
    /*
     * A failure to boot used to be invisible.
     *
     * When the engine died before the window existed, this returned straight
     * away — so the only thing anyone saw was the startup timeout two minutes
     * later, with the real reason sitting unread in engine.log.
     */
    if (!quitting && !engineReady) {
      engineExit = {code, tail: engineLogTail(dataDir)};
      return;
    }
    if (quitting || !mainWindow) return;
    // A crash after startup should say so rather than leaving a blank window.
    dialog
      .showMessageBox(mainWindow, {
        type: 'error',
        title: 'Elixium stopped',
        message: 'The Elixium engine stopped unexpectedly.',
        detail: `Exit code ${code}. Details were written to:\n${logPath}`,
        buttons: ['Quit'],
      })
      .then(() => app.quit());
  });

  await waitForServer(serverPort);
  engineReady = true;
};

/**
 * Native folder chooser and reveal, for the desktop build only.
 *
 * These are what make the desktop app a local program rather than a browser
 * pointed at a server: the dialog lists this machine's folders, which are the
 * folders this machine's engine writes to. The server build offers nothing
 * equivalent on purpose.
 */
const registerDesktopHandlers = () => {
  ipcMain.handle('elixium:pick-folder', async (_event, currentPath) => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: 'Choose a download folder',
      // defaultPath on a folder that no longer exists opens the dialog at an
      // arbitrary location, so it is only passed when it resolves.
      defaultPath: (() => {
        if (!currentPath) return dataDir;
        const resolved = path.isAbsolute(currentPath) ? currentPath : path.join(dataDir, currentPath);
        return fs.existsSync(resolved) ? resolved : dataDir;
      })(),
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Use this folder',
    });
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
  });

  ipcMain.handle('elixium:deezer-login', () => openDeezerLogin(mainWindow));

  ipcMain.handle('elixium:open-folder', async (_event, target) => {
    if (!target) return false;

    /*
     * Resolve relative paths against the engine's working directory.
     *
     * The defaults are relative — "./Music/Deezer" — and the engine runs with
     * its cwd in app data, so that is where downloads land. Handing the raw
     * string to the OS resolved it against whatever the shell's cwd happened
     * to be, which is why the default path simply would not open.
     */
    const resolved = path.isAbsolute(target) ? target : path.join(dataDir, target);

    try {
      // Downloads folders do not exist until the first download; opening a
      // missing path fails silently and reads as a dead button.
      fs.mkdirSync(resolved, {recursive: true});
    } catch {
      /* openPath reports the real problem below. */
    }
    const error = await shell.openPath(resolved);
    return !error;
  });
};

const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 380,
    minHeight: 560,
    backgroundColor: '#0f1116',
    show: false,
    title: 'Elixium',
    /*
     * Windows takes the window icon from the executable and macOS from the
     * bundle, but Linux takes it from here — and so does `npm start` on every
     * platform, which is otherwise the bare Electron logo.
     */
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      // The page is our own UI over loopback, but there is no reason to grant
      // it Node access it does not use.
      nodeIntegration: false,
      contextIsolation: true,
      // The only channel between page and shell; see preload.js.
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Anything not served by the app itself belongs in the user's browser, not
  // in a frameless Electron window they cannot navigate out of.
  mainWindow.webContents.setWindowOpenHandler(({url}) => {
    shell.openExternal(url);
    return {action: 'deny'};
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}`)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.loadURL(`http://127.0.0.1:${serverPort}`);
};

/**
 * Where downloads actually land, read fresh from the config each time.
 *
 * A hardcoded folder would be wrong the moment someone changes the path in
 * Settings, and relative paths in the config resolve against the engine's
 * working directory — which is the app data folder, not wherever Electron was
 * launched from.
 */
const resolveDownloadDir = (service) => {
  let configured = '';
  try {
    const raw = fs.readFileSync(path.join(dataDir, 'elixium.config.json'), 'utf8');
    configured = String(JSON.parse(raw)?.paths?.[service] || '');
  } catch {
    // No config yet, or unreadable — fall back to the engine's own default.
  }

  const fallback = path.join('Music', service === 'qobuz' ? 'Qobuz' : 'Deezer');
  const target = configured || fallback;
  return path.isAbsolute(target) ? target : path.join(dataDir, target);
};

/**
 * Open a folder, creating it first.
 *
 * shell.openPath on a path that does not exist fails silently, which reads as
 * a dead menu item. Downloads folders do not exist until the first download.
 */
const openFolder = async (target) => {
  try {
    fs.mkdirSync(target, {recursive: true});
  } catch {
    // If it cannot be created, openPath will report the problem below.
  }
  const error = await shell.openPath(target);
  if (error && mainWindow) {
    dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Could not open folder',
      message: 'Elixium could not open that folder.',
      detail: `${target}\n\n${error}`,
      buttons: ['OK'],
    });
  }
};

const buildMenu = () => {
  const template = [
    ...(process.platform === 'darwin' ? [{role: 'appMenu'}] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Qobuz downloads',
          click: () => openFolder(resolveDownloadDir('qobuz')),
        },
        {
          label: 'Open Deezer downloads',
          click: () => openFolder(resolveDownloadDir('deezer')),
        },
        {
          label: 'Open app data folder',
          click: () => openFolder(dataDir),
        },
        {
          label: 'Open settings file',
          click: () => shell.openPath(path.join(dataDir, 'elixium.config.json')),
        },
        {type: 'separator'},
        {role: process.platform === 'darwin' ? 'close' : 'quit'},
      ],
    },
    {role: 'editMenu'},
    {
      label: 'View',
      submenu: [
        {role: 'reload'},
        {role: 'toggleDevTools'},
        {type: 'separator'},
        {role: 'resetZoom'},
        {role: 'zoomIn'},
        {role: 'zoomOut'},
        {type: 'separator'},
        {role: 'togglefullscreen'},
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Open engine log',
          click: () => shell.openPath(path.join(dataDir, 'engine.log')),
        },
        {
          label: 'Open in browser',
          click: () => shell.openExternal(`http://127.0.0.1:${serverPort}`),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

// A second launch should focus the existing window rather than start a second
// engine against the same config and download folder.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    dataDir = app.getPath('userData');
    fs.mkdirSync(dataDir, {recursive: true});
    try {
      await startServer();
      registerDesktopHandlers();
      buildMenu();
      createWindow();
    } catch (error) {
      /*
       * Show the reason, and offer the log rather than describing where it is.
       *
       * showErrorBox takes a bare string and gives the reader nothing to act
       * on. Anyone whose app will not open needs the engine's own words and a
       * way to send them on, which is the difference between a report that can
       * be fixed and "it does not work".
       */
      const detail = String(error && error.message ? error.message : error);
      const choice = await dialog.showMessageBox({
        type: 'error',
        title: 'Elixium could not start',
        message: 'Elixium could not start',
        detail,
        buttons: ['Open the log folder', 'Quit'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (choice.response === 0) {
        // Reveal rather than open: the log is appended to while the reader is
        // looking at it, and the folder holds the config beside it.
        shell.openPath(dataDir);
      }
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && serverPort) createWindow();
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/*
 * Kill the engine on the way out.
 *
 * Without this the child survives the window closing and keeps holding its
 * port and the download queue — the classic orphaned-process bug where the app
 * "won't start again" because a previous copy is still running.
 */
const stopServer = () => {
  quitting = true;
  if (!serverProcess) return;
  const child = serverProcess;
  serverProcess = null;
  terminateChild(child, {platform: process.platform, spawn});
};

app.on('before-quit', stopServer);
process.on('exit', stopServer);
