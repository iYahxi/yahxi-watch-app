const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const { isPostgres, dbGet, dbRun, dbInsert, sanitizeUser } = require('../db');
const { hashSecret, verifySecret, signToken, getUserById, authMiddleware } = require('../auth');

const router = express.Router();

const UPLOADS_ROOT = process.env.YAHXI_UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
const AVATAR_DIR = path.join(UPLOADS_ROOT, 'avatars');
if (!fs.existsSync(AVATAR_DIR)) {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
}

const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, AVATAR_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
      const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext) ? ext : '.jpg';
      cb(null, `${uuidv4()}${safeExt}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Sadece görsel dosyaları yüklenebilir.'));
    }
  },
});

const ALLOWED_THEMES = new Set(['dark', 'light', 'pink']);

router.post('/register', async (req, res) => {
  try {
    const rawUsername = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || rawUsername).trim() || rawUsername;

    if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(rawUsername)) {
      return res.status(400).json({
        error: 'Kullanıcı adı 3-24 karakter olmalı; harf, rakam, _, ., - içerebilir.',
      });
    }
    if (password.length < 4 || password.length > 128) {
      return res.status(400).json({ error: 'Şifre en az 4 karakter olmalıdır.' });
    }
    if (displayName.length > 40) {
      return res.status(400).json({ error: 'Görünen ad en fazla 40 karakter olabilir.' });
    }

    const existing = await dbGet('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [rawUsername]);
    if (existing) {
      return res.status(409).json({ error: 'Bu kullanıcı adı zaten alınmış.' });
    }

    const { hash, salt } = hashSecret(password);
    const newId = await dbInsert(
      `INSERT INTO users (username, display_name, password_hash, password_salt, avatar_url, theme)
       VALUES (?, ?, ?, ?, '/assets/default-avatar.jpg', 'dark')`,
      [rawUsername, displayName, hash, salt]
    );

    const user = await getUserById(newId);
    const token = signToken(user);
    return res.status(201).json({ token, user });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Kayıt başarısız.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');

    if (!username || !password) {
      return res.status(400).json({ error: 'Kullanıcı adı ve şifre gereklidir.' });
    }

    const row = await dbGet(
      'SELECT id, username, display_name, password_hash, password_salt, avatar_url, theme, created_at FROM users WHERE LOWER(username) = LOWER(?)',
      [username]
    );

    if (!row || !verifySecret(password, row.password_hash, row.password_salt)) {
      return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
    }

    const user = sanitizeUser(row);
    const token = signToken(user);
    return res.json({ token, user });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Giriş başarısız.' });
  }
});

router.get('/me', authMiddleware, (req, res) => {
  return res.json({ user: req.user });
});

router.patch('/profile', authMiddleware, async (req, res) => {
  try {
    const updates = [];
    const params = [];

    if (typeof req.body?.displayName === 'string') {
      const displayName = req.body.displayName.trim();
      if (displayName.length < 1 || displayName.length > 40) {
        return res.status(400).json({ error: 'Görünen ad 1-40 karakter olmalıdır.' });
      }
      updates.push('display_name = ?');
      params.push(displayName);
    }

    if (typeof req.body?.theme === 'string') {
      if (!ALLOWED_THEMES.has(req.body.theme)) {
        return res.status(400).json({ error: 'Geçersiz tema seçimi.' });
      }
      updates.push('theme = ?');
      params.push(req.body.theme);
    }

    if (req.body?.avatarUrl === '/assets/default-avatar.jpg') {
      updates.push('avatar_url = ?');
      params.push('/assets/default-avatar.jpg');
    }

    if (updates.length > 0) {
      params.push(req.user.id);
      await dbRun(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
    }

    const updated = await getUserById(req.user.id);
    req.app.locals.runtime?.syncUserProfile?.(updated);
    return res.json({ user: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Profil güncellenemedi.' });
  }
});

router.post('/avatar', authMiddleware, avatarUpload.single('avatar'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Görsel dosyası seçilmedi.' });
    }

    let avatarUrl = `/uploads/avatars/${req.file.filename}`;
    if (isPostgres && req.file.size <= 2 * 1024 * 1024) {
      const buf = fs.readFileSync(req.file.path);
      avatarUrl = `data:${req.file.mimetype || 'image/jpeg'};base64,${buf.toString('base64')}`;
      try {
        fs.unlinkSync(req.file.path);
      } catch {}
    }

    await dbRun('UPDATE users SET avatar_url = ? WHERE id = ?', [avatarUrl, req.user.id]);
    const updated = await getUserById(req.user.id);
    req.app.locals.runtime?.syncUserProfile?.(updated);
    return res.json({ user: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Avatar yüklenemedi.' });
  }
});

router.post('/password', authMiddleware, async (req, res) => {
  try {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (newPassword.length < 4 || newPassword.length > 128) {
      return res.status(400).json({ error: 'Yeni şifre en az 4 karakter olmalıdır.' });
    }

    const row = await dbGet('SELECT password_hash, password_salt FROM users WHERE id = ?', [
      req.user.id,
    ]);

    if (!row || !verifySecret(currentPassword, row.password_hash, row.password_salt)) {
      return res.status(400).json({ error: 'Mevcut şifre yanlış.' });
    }

    const { hash, salt } = hashSecret(newPassword);
    await dbRun('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?', [
      hash,
      salt,
      req.user.id,
    ]);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Şifre değiştirilemedi.' });
  }
});

module.exports = router;
