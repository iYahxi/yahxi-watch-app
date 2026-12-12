const { app, BrowserWindow, session, desktopCapturer, shell, ipcMain, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const SERVER_PORT = 3001;
let mainWindow = null;
let embeddedServer = null;
let pendingScreenSelection = null;

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'desktop-settings.json');
}

function loadDesktopSettings() {
  try {
    const p = getSettingsPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      return {
        disableHardwareAcceleration: Boolean(parsed?.disableHardwareAcceleration),
      };
    }
  } catch {}
  return { disableHardwareAcceleration: false };
}

function saveDesktopSettings(next) {
  const settings = {
    disableHardwareAcceleration: Boolean(next?.disableHardwareAcceleration),
  };
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch {}
  return settings;
}

const initialSettings = loadDesktopSettings();
if (initialSettings.disableHardwareAcceleration) {
  app.disableHardwareAcceleration();
}

function readCloudConfig() {
  try {
    const cfgPath = path.join(__dirname, 'cloud-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const url = String(parsed?.serverUrl || '').trim().replace(/\/+$/, '');
      if (url) return url;
    }
  } catch {}
  return '';
}

async function ensureBackendRunning() {
  const userData = app.getPath('userData');
  const serverEntry = path.join(__dirname, 'bundle', 'server', 'src', 'index.js');
  const clientDistDir = path.join(__dirname, 'bundle', 'client', 'dist');

  const { startServer } = require(serverEntry);
  try {
    const started = await startServer({
      port: SERVER_PORT,
      dataDir: path.join(userData, 'data'),
      uploadsDir: path.join(userData, 'uploads'),
      clientDistDir,
    });
    embeddedServer = started.server;
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      console.log(`Port ${SERVER_PORT} zaten kullanımda; mevcut sunucuya bağlanılıyor.`);
    } else {
      throw err;
    }
  }
}

function setupIpc() {
  ipcMain.handle('yahxi:get-settings', () => loadDesktopSettings());

  ipcMain.handle('yahxi:set-settings', (_event, payload = {}) => {
    const saved = saveDesktopSettings(payload);
    if (payload.relaunch) {
      app.relaunch();
      app.exit(0);
    }
    return saved;
  });

  ipcMain.handle('yahxi:get-screen-sources', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 360, height: 202 },
    });
    return sources
      .filter((s) => s.name && s.name.trim().length > 0)
      .map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnail: s.thumbnail.toDataURL(),
      }));
  });

  ipcMain.handle('yahxi:select-screen-source', (_event, opts = {}) => {
    pendingScreenSelection = {
      sourceId: opts.sourceId || null,
      includeAudio: opts.includeAudio !== false,
    };
    return { ok: true };
  });

  ipcMain.handle('yahxi:notify', (_event, payload = {}) => {
    try {
      if (Notification.isSupported()) {
        const notif = new Notification({
          title: String(payload.title || 'Yahxi Watch'),
          body: String(payload.body || ''),
          icon: path.join(__dirname, 'assets', 'icon.png'),
        });
        notif.on('click', () => {
          if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          }
        });
        notif.show();
      }
      if (mainWindow && !mainWindow.isFocused()) {
        mainWindow.flashFrame(true);
      }
    } catch {}
    return { ok: true };
  });
}

function setupMediaPermissions() {
  const allowedPermissions = new Set([
    'media',
    'display-capture',
    'fullscreen',
    'clipboard-read',
    'clipboard-sanitized-write',
  ]);

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.has(permission));
  });

  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return allowedPermissions.has(permission);
  });

  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const selection = pendingScreenSelection;
        pendingScreenSelection = null;

        const sources = await desktopCapturer.getSources({
          types: ['screen', 'window'],
        });
        const chosen =
          (selection?.sourceId && sources.find((s) => s.id === selection.sourceId)) ||
          sources.find((s) => s.id.startsWith('screen:')) ||
          sources[0];

        if (!chosen) {
          callback({});
          return;
        }

        const includeAudio = selection ? selection.includeAudio !== false : true;
        callback(includeAudio ? { video: chosen, audio: 'loopback' } : { video: chosen });
      } catch (err) {
        console.error('Display media error:', err);
        callback({});
      }
    },
    { useSystemPicker: false }
  );
}

function createWindow(targetUrl) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 420,
    minHeight: 600,
    autoHideMenuBar: true,
    backgroundColor: '#070b16',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.loadURL(targetUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  setupIpc();
  setupMediaPermissions();
  try {
    await session.defaultSession.clearCache();
  } catch {}
  const cloudUrl = readCloudConfig();
  if (!cloudUrl) {
    await ensureBackendRunning();
  }
  createWindow(cloudUrl || `http://127.0.0.1:${SERVER_PORT}`);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(cloudUrl || `http://127.0.0.1:${SERVER_PORT}`);
    }
  });
});

app.on('window-all-closed', () => {
  if (embeddedServer) {
    try {
      embeddedServer.close();
    } catch {}
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
