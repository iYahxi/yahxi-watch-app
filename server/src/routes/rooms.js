const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const { dbGet, dbAll, dbInsert, createUniqueRoomCode, sanitizeUser } = require('../db');
const { hashSecret, authMiddleware } = require('../auth');

const router = express.Router();

const UPLOADS_ROOT = process.env.YAHXI_UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
const CHAT_DIR = path.join(UPLOADS_ROOT, 'chat');
if (!fs.existsSync(CHAT_DIR)) {
  fs.mkdirSync(CHAT_DIR, { recursive: true });
}

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
]);

const chatUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, CHAT_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = /^[a-z0-9.]{1,10}$/.test(ext) ? ext : '';
      cb(null, `${uuidv4()}${safeExt}`);
    },
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mime = file.mimetype || '';
    if (mime.startsWith('image/') || ALLOWED_VIDEO_MIMES.has(mime)) {
      cb(null, true);
    } else {
      cb(new Error('Sadece görsel veya video (MP4/WebM/MOV/OGG) yükleyebilirsiniz.'));
    }
  },
});

function extractRoomCode(input) {
  const raw = String(input || '').trim();
  const match = raw.match(/\/room\/([a-zA-Z0-9_-]+)/i);
  const code = match ? match[1] : raw;
  return code.toUpperCase();
}

function formatRoomSummary(row, runtime) {
  const roomId = Number(row.id);
  const live = runtime?.roomState.get(roomId);
  const onlineCount = live ? live.participants.size : 0;
  const host = sanitizeUser({
    id: row.host_user_id ?? row.host_id,
    username: row.host_username,
    display_name: row.host_display_name,
    avatar_url: row.host_avatar_url,
    theme: row.host_theme,
    created_at: row.host_created_at,
  });

  return {
    id: roomId,
    code: row.code,
    title: row.title,
    description: row.description || '',
    hostId: Number(row.host_id),
    host,
    isPublic: Boolean(row.is_public),
    maxUsers: Number(row.max_users),
    requiresPasscode: Boolean(row.passcode_hash),
    allowGuestControls: Boolean(row.allow_guest_controls),
    activeMode: live?.mediaState?.mode || row.active_mode || 'screen',
    onlineCount,
    createdAt: row.created_at,
  };
}

router.get('/public', authMiddleware, async (req, res) => {
  try {
    const runtime = req.app.locals.runtime;
    const rows = await dbAll(
      `SELECT r.*, u.id AS host_user_id, u.username AS host_username, u.display_name AS host_display_name,
              u.avatar_url AS host_avatar_url, u.theme AS host_theme, u.created_at AS host_created_at
       FROM rooms r
       JOIN users u ON u.id = r.host_id
       WHERE r.is_public = 1
       ORDER BY r.id DESC
       LIMIT 40`
    );

    const now = Date.now();
    const rooms = rows
      .map((r) => formatRoomSummary(r, runtime))
      .filter((r) => {
        if (r.onlineCount > 0) return true;
        const raw = String(r.createdAt || '');
        const parsed = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
        return Number.isFinite(parsed) && now - parsed < 15000;
      })
      .sort((a, b) => b.onlineCount - a.onlineCount || b.id - a.id);

    return res.json({ rooms });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Odalar yüklenemedi.' });
  }
});

router.post('/', authMiddleware, async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim() || `${req.user.displayName} Odası`;
    const description = String(req.body?.description || '').trim().slice(0, 240);
    const isPublic = req.body?.isPublic === false ? 0 : 1;
    let maxUsers = Number(req.body?.maxUsers ?? 2);
    if (!Number.isFinite(maxUsers) || maxUsers < 2) maxUsers = 2;
    if (maxUsers > 8) maxUsers = 8;

    const passcode = String(req.body?.passcode || '').trim();
    const allowGuestControls = req.body?.allowGuestControls === false ? 0 : 1;
    const initialMode = ['screen', 'youtube', 'video'].includes(req.body?.initialMode)
      ? req.body.initialMode
      : 'screen';

    if (title.length > 60) {
      return res.status(400).json({ error: 'Oda adı en fazla 60 karakter olabilir.' });
    }

    const code = await createUniqueRoomCode();
    let passcodeHash = null;
    let passcodeSalt = null;
    if (passcode) {
      const hashed = hashSecret(passcode);
      passcodeHash = hashed.hash;
      passcodeSalt = hashed.salt;
    }

    const initialMedia = JSON.stringify({
      mode: initialMode,
      action: 'pause',
      currentTime: 0,
      playbackRate: 1,
      videoId: '',
      videoUrl: '',
      title: '',
      updatedAt: Date.now(),
    });

    const roomId = await dbInsert(
      `INSERT INTO rooms (code, title, description, host_id, is_public, max_users, passcode_hash, passcode_salt, allow_guest_controls, active_mode, media_state_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        code,
        title,
        description,
        req.user.id,
        isPublic,
        maxUsers,
        passcodeHash,
        passcodeSalt,
        allowGuestControls,
        initialMode,
        initialMedia,
      ]
    );

    const createdRow = await dbGet(
      `SELECT r.*, u.id AS host_user_id, u.username AS host_username, u.display_name AS host_display_name,
              u.avatar_url AS host_avatar_url, u.theme AS host_theme, u.created_at AS host_created_at
       FROM rooms r
       JOIN users u ON u.id = r.host_id
       WHERE r.id = ?`,
      [roomId]
    );

    const room = formatRoomSummary(createdRow, req.app.locals.runtime);
    req.app.locals.runtime?.scheduleEmptyRoomCleanup?.(roomId, 60000);
    if (isPublic) {
      req.app.locals.runtime?.notifyPublicRoomsChanged?.();
    }
    const origin = `${req.protocol}://${req.get('host')}`;
    return res.status(201).json({
      room,
      inviteLink: `${origin}/room/${room.code}`,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Oda oluşturulamadı.' });
  }
});

router.get('/code/:code', authMiddleware, async (req, res) => {
  try {
    const code = extractRoomCode(req.params.code);
    if (!code) {
      return res.status(400).json({ error: 'Geçersiz oda kodu.' });
    }

    const row = await dbGet(
      `SELECT r.*, u.id AS host_user_id, u.username AS host_username, u.display_name AS host_display_name,
              u.avatar_url AS host_avatar_url, u.theme AS host_theme, u.created_at AS host_created_at
       FROM rooms r
       JOIN users u ON u.id = r.host_id
       WHERE LOWER(r.code) = LOWER(?)`,
      [code]
    );

    if (!row) {
      return res.status(404).json({ error: 'Bu koda sahip bir oda bulunamadı.' });
    }

    const banned = await dbGet('SELECT 1 AS ok FROM room_bans WHERE room_id = ? AND user_id = ?', [
      Number(row.id),
      req.user.id,
    ]);

    const summary = formatRoomSummary(row, req.app.locals.runtime);
    return res.json({
      room: summary,
      isBanned: Boolean(banned),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Oda sorgulanamadı.' });
  }
});

router.get('/:roomId/messages', authMiddleware, async (req, res) => {
  try {
    const roomId = Number(req.params.roomId);
    const rows = (
      await dbAll(
        `SELECT m.*, u.username, u.display_name, u.avatar_url
         FROM messages m
         LEFT JOIN users u ON u.id = m.user_id
         WHERE m.room_id = ?
         ORDER BY m.id DESC
         LIMIT 100`,
        [roomId]
      )
    ).reverse();

    const messages = rows.map((m) => ({
      id: Number(m.id),
      roomId: Number(m.room_id),
      userId: m.user_id ? Number(m.user_id) : null,
      username: m.username || 'Sistem',
      displayName: m.display_name || 'Sistem',
      avatarUrl: m.avatar_url || '/assets/default-avatar.jpg',
      type: m.type,
      content: m.content,
      mediaUrl: m.media_url,
      mediaName: m.media_name,
      mediaMime: m.media_mime,
      createdAt: m.created_at,
    }));

    return res.json({ messages });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Mesajlar yüklenemedi.' });
  }
});

router.post('/:roomId/upload', authMiddleware, chatUpload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Dosya seçilmedi.' });
  }
  const mime = req.file.mimetype || '';
  const type = mime.startsWith('video/') ? 'video' : 'image';
  return res.status(201).json({
    type,
    mediaUrl: `/uploads/chat/${req.file.filename}`,
    mediaName: req.file.originalname || req.file.filename,
    mediaMime: mime,
  });
});

module.exports = router;
