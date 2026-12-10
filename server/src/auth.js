const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const { DATA_DIR, dbGet, sanitizeUser } = require('./db');

const SECRET_FILE = path.join(DATA_DIR, '.jwt-secret');

function loadJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (fs.existsSync(SECRET_FILE)) {
    const existing = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (existing) return existing;
  }
  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(SECRET_FILE, generated, 'utf8');
  return generated;
}

const JWT_SECRET = loadJwtSecret();

function hashSecret(plain, existingSalt = null) {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return { hash: derived, salt };
}

function verifySecret(plain, hash, salt) {
  if (!plain || !hash || !salt) return false;
  const derived = crypto.scryptSync(String(plain), salt, 64);
  const stored = Buffer.from(hash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function signToken(user) {
  return jwt.sign(
    {
      sub: Number(user.id),
      username: user.username,
    },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

async function getUserById(id) {
  const row = await dbGet(
    'SELECT id, username, display_name, avatar_url, theme, created_at FROM users WHERE id = ?',
    [Number(id)]
  );
  return sanitizeUser(row);
}

async function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    return res.status(401).json({ error: 'Oturum açmanız gerekiyor.' });
  }
  try {
    const payload = verifyToken(token);
    const user = await getUserById(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'Kullanıcı bulunamadı.' });
    }
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Geçersiz veya süresi dolmuş oturum.' });
  }
}

module.exports = {
  hashSecret,
  verifySecret,
  signToken,
  verifyToken,
  getUserById,
  authMiddleware,
};
