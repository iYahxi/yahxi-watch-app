const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = process.env.YAHXI_DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const isPostgres = Boolean(process.env.DATABASE_URL);
let pgPool = null;
let sqliteDb = null;
let initialized = false;

function toPgSql(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

async function initDb() {
  if (initialized) return;

  if (isPostgres) {
    const { Pool } = require('pg');
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
    });

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        avatar_url TEXT NOT NULL DEFAULT '/assets/default-avatar.jpg',
        theme TEXT NOT NULL DEFAULT 'dark',
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));

      CREATE TABLE IF NOT EXISTS friendships (
        id SERIAL PRIMARY KEY,
        requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK(status IN ('pending', 'accepted')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(requester_id, addressee_id)
      );
      CREATE INDEX IF NOT EXISTS idx_friendships_users ON friendships(requester_id, addressee_id);

      CREATE TABLE IF NOT EXISTS rooms (
        id SERIAL PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        host_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        is_public INTEGER NOT NULL DEFAULT 1,
        max_users INTEGER NOT NULL DEFAULT 2,
        passcode_hash TEXT,
        passcode_salt TEXT,
        allow_guest_controls INTEGER NOT NULL DEFAULT 1,
        active_mode TEXT NOT NULL DEFAULT 'screen',
        media_state_json TEXT NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_code_lower ON rooms (LOWER(code));

      CREATE TABLE IF NOT EXISTS room_bans (
        room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        banned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (room_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY,
        room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        type TEXT NOT NULL CHECK(type IN ('text', 'image', 'video', 'system')),
        content TEXT NOT NULL DEFAULT '',
        media_url TEXT,
        media_name TEXT,
        media_mime TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_messages_room_id ON messages(room_id, id DESC);
    `);
    await pgPool.query(`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';`);
  } else {
    const { DatabaseSync } = require('node:sqlite');
    const DB_PATH = path.join(DATA_DIR, 'yahxi.db');
    sqliteDb = new DatabaseSync(DB_PATH);
    sqliteDb.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        avatar_url TEXT NOT NULL DEFAULT '/assets/default-avatar.jpg',
        theme TEXT NOT NULL DEFAULT 'dark',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS friendships (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK(status IN ('pending', 'accepted')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(requester_id, addressee_id)
      );

      CREATE TABLE IF NOT EXISTS rooms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE COLLATE NOCASE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        host_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        is_public INTEGER NOT NULL DEFAULT 1,
        max_users INTEGER NOT NULL DEFAULT 2,
        passcode_hash TEXT,
        passcode_salt TEXT,
        allow_guest_controls INTEGER NOT NULL DEFAULT 1,
        active_mode TEXT NOT NULL DEFAULT 'screen',
        media_state_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS room_bans (
        room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        banned_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (room_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        type TEXT NOT NULL CHECK(type IN ('text', 'image', 'video', 'system')),
        content TEXT NOT NULL DEFAULT '',
        media_url TEXT,
        media_name TEXT,
        media_mime TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_messages_room_id ON messages(room_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_friendships_users ON friendships(requester_id, addressee_id);
    `);
    const cols = sqliteDb.prepare('PRAGMA table_info(rooms)').all();
    if (!cols.some((c) => c.name === 'description')) {
      sqliteDb.exec("ALTER TABLE rooms ADD COLUMN description TEXT NOT NULL DEFAULT ''");
    }
  }

  initialized = true;
}

async function dbGet(sql, params = []) {
  if (isPostgres) {
    const res = await pgPool.query(toPgSql(sql), params);
    return res.rows[0] || null;
  }
  return sqliteDb.prepare(sql).get(...params) || null;
}

async function dbAll(sql, params = []) {
  if (isPostgres) {
    const res = await pgPool.query(toPgSql(sql), params);
    return res.rows;
  }
  return sqliteDb.prepare(sql).all(...params);
}

async function dbRun(sql, params = []) {
  if (isPostgres) {
    return pgPool.query(toPgSql(sql), params);
  }
  return sqliteDb.prepare(sql).run(...params);
}

async function dbInsert(sql, params = []) {
  if (isPostgres) {
    const withReturning = /RETURNING\s+id/i.test(sql) ? sql : `${sql.trim().replace(/;$/, '')} RETURNING id`;
    const res = await pgPool.query(toPgSql(withReturning), params);
    return Number(res.rows[0]?.id);
  }
  const res = sqliteDb.prepare(sql).run(...params);
  return Number(res.lastInsertRowid);
}

function generateInviteCode(length = 7) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < length; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

async function createUniqueRoomCode() {
  for (let i = 0; i < 20; i++) {
    const candidate = generateInviteCode(7);
    const exists = await dbGet('SELECT id FROM rooms WHERE LOWER(code) = LOWER(?)', [candidate]);
    if (!exists) return candidate;
  }
  return generateInviteCode(9);
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url || '/assets/default-avatar.jpg',
    theme: row.theme || 'dark',
    createdAt: row.created_at,
  };
}

module.exports = {
  isPostgres,
  DATA_DIR,
  initDb,
  dbGet,
  dbAll,
  dbRun,
  dbInsert,
  createUniqueRoomCode,
  sanitizeUser,
};
