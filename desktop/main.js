const { app, BrowserWindow, session, desktopCapturer, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const SERVER_PORT = 3001;
let mainWindow = null;
let embeddedServer = null;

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
        const sources = await desktopCapturer.getSources({
          types: ['screen', 'window'],
        });
        const primary = sources.find((s) => s.id.startsWith('screen:')) || sources[0];
        if (!primary) {
          callback({});
          return;
        }
        callback({ video: primary, audio: 'loopback' });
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
  setupMediaPermissions();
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
