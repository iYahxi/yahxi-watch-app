const express = require('express');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const cors = require('cors');
const { Server } = require('socket.io');

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

async function startServer(options = {}) {
  if (options.dataDir) process.env.YAHXI_DATA_DIR = options.dataDir;
  if (options.uploadsDir) process.env.YAHXI_UPLOADS_DIR = options.uploadsDir;
  if (options.clientDistDir) process.env.YAHXI_CLIENT_DIST = options.clientDistDir;

  const { initDb, isPostgres } = require('./db');
  await initDb();

  const authRoutes = require('./routes/auth');
  const friendsRoutes = require('./routes/friends');
  const roomsRoutes = require('./routes/rooms');
  const { setupSocket } = require('./socket');

  const app = express();
  app.set('trust proxy', 1);
  const server = http.createServer(app);

  const io = new Server(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    },
    maxHttpBufferSize: 10e6,
  });

  const runtime = setupSocket(io);
  app.locals.runtime = runtime;

  app.use(cors({ origin: '*' }));
  app.use(express.json({ limit: '10mb' }));

  const UPLOADS_DIR = process.env.YAHXI_UPLOADS_DIR || path.join(__dirname, '..', 'uploads');
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  app.use('/uploads', express.static(UPLOADS_DIR));

  const PORT = Number(options.port || process.env.PORT || 3001);

  app.get('/api/health', (_req, res) => {
    const lanUrls = getLanAddresses().map((ip) => `http://${ip}:${PORT}`);
    res.json({
      ok: true,
      name: 'Yahxi Watch Server',
      port: PORT,
      storage: isPostgres ? 'postgres' : 'sqlite',
      lanUrls,
    });
  });

  app.get('/api/ice-servers', (_req, res) => {
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ];
    if (process.env.TURN_URL) {
      const turn = { urls: process.env.TURN_URL };
      if (process.env.TURN_USER) turn.username = process.env.TURN_USER;
      if (process.env.TURN_PASS) turn.credential = process.env.TURN_PASS;
      iceServers.push(turn);
    }
    res.json({ iceServers });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/friends', friendsRoutes);
  app.use('/api/rooms', roomsRoutes);

  app.use((err, _req, res, _next) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'İstek hatası.' });
    }
    return res.status(500).json({ error: 'Sunucu hatası.' });
  });

  const CLIENT_DIST =
    process.env.YAHXI_CLIENT_DIST || path.join(__dirname, '..', '..', 'client', 'dist');
  if (fs.existsSync(CLIENT_DIST)) {
    app.use(
      express.static(CLIENT_DIST, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/uploads') ||
        req.path.startsWith('/socket.io')
      ) {
        return next();
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      return res.sendFile(path.join(CLIENT_DIST, 'index.html'));
    });
  }

  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(PORT, '0.0.0.0', () => {
      server.removeListener('error', onError);
      const lanUrls = getLanAddresses().map((ip) => `http://${ip}:${PORT}`);
      console.log(`\n🍿 Yahxi Watch Server çalışıyor! (${isPostgres ? 'PostgreSQL' : 'SQLite'})`);
      console.log(`   Yerel (PC):    http://localhost:${PORT}`);
      for (const url of lanUrls) {
        console.log(`   Ağ (Mobil):    ${url}`);
      }
      console.log('');
      resolve({ server, port: PORT, lanUrls });
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Sunucu başlatılamadı:', err);
    process.exit(1);
  });
}

module.exports = { startServer, getLanAddresses };
