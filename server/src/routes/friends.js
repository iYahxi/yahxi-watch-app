const express = require('express');
const { db, sanitizeUser } = require('../db');
const { authMiddleware } = require('../auth');

const router = express.Router();

function buildFriendLists(userId, runtime) {
  const rows = db
    .prepare(
      `SELECT f.id AS friendship_id, f.requester_id, f.addressee_id, f.status, f.created_at AS friendship_created_at,
              u.id AS user_id, u.username, u.display_name, u.avatar_url, u.theme, u.created_at
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
       WHERE f.requester_id = ? OR f.addressee_id = ?
       ORDER BY f.created_at DESC`
    )
    .all(userId, userId, userId);

  const friends = [];
  const incoming = [];
  const outgoing = [];

  for (const row of rows) {
    const peer = sanitizeUser({
      id: row.user_id,
      username: row.username,
      display_name: row.display_name,
      avatar_url: row.avatar_url,
      theme: row.theme,
      created_at: row.created_at,
    });
    const presence = runtime ? runtime.getUserPresence(peer.id, userId) : { online: false, room: null };
    const entry = {
      friendshipId: Number(row.friendship_id),
      user: peer,
      online: presence.online,
      room: presence.room,
      createdAt: row.friendship_created_at,
    };

    if (row.status === 'accepted') {
      friends.push(entry);
    } else if (Number(row.addressee_id) === userId) {
      incoming.push(entry);
    } else {
      outgoing.push(entry);
    }
  }

  return { friends, incoming, outgoing };
}

router.get('/', authMiddleware, (req, res) => {
  const runtime = req.app.locals.runtime;
  return res.json(buildFriendLists(req.user.id, runtime));
});

router.get('/search', authMiddleware, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ users: [] });

  const pattern = `%${q}%`;
  const rows = db
    .prepare(
      `SELECT id, username, display_name, avatar_url, theme, created_at
       FROM users
       WHERE id != ? AND (username LIKE ? COLLATE NOCASE OR display_name LIKE ? COLLATE NOCASE)
       ORDER BY username ASC
       LIMIT 20`
    )
    .all(req.user.id, pattern, pattern);

  const relStmt = db.prepare(
    `SELECT id, requester_id, addressee_id, status
     FROM friendships
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`
  );

  const users = rows.map((row) => {
    const user = sanitizeUser(row);
    const rel = relStmt.get(req.user.id, user.id, user.id, req.user.id);
    let relation = 'none';
    if (rel) {
      if (rel.status === 'accepted') relation = 'friends';
      else if (Number(rel.requester_id) === req.user.id) relation = 'outgoing';
      else relation = 'incoming';
    }
    return {
      user,
      relation,
      friendshipId: rel ? Number(rel.id) : null,
    };
  });

  return res.json({ users });
});

router.post('/request', authMiddleware, (req, res) => {
  const runtime = req.app.locals.runtime;
  const targetUserId = req.body?.targetUserId ? Number(req.body.targetUserId) : null;
  const username = String(req.body?.username || '').trim();

  let target = null;
  if (targetUserId) {
    target = db
      .prepare('SELECT id, username, display_name, avatar_url, theme, created_at FROM users WHERE id = ?')
      .get(targetUserId);
  } else if (username) {
    target = db
      .prepare('SELECT id, username, display_name, avatar_url, theme, created_at FROM users WHERE username = ?')
      .get(username);
  }

  if (!target) {
    return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
  }
  const targetId = Number(target.id);
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'Kendinizi arkadaş olarak ekleyemezsiniz.' });
  }

  const existing = db
    .prepare(
      `SELECT id, requester_id, addressee_id, status
       FROM friendships
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`
    )
    .get(req.user.id, targetId, targetId, req.user.id);

  if (existing) {
    if (existing.status === 'accepted') {
      return res.status(409).json({ error: 'Zaten arkadaşsınız.' });
    }
    if (Number(existing.requester_id) === targetId) {
      db.prepare("UPDATE friendships SET status = 'accepted' WHERE id = ?").run(Number(existing.id));
      runtime?.emitToUser(req.user.id, 'friend:updated', {});
      runtime?.emitToUser(targetId, 'friend:updated', {});
      return res.json({ status: 'accepted', friendshipId: Number(existing.id) });
    }
    return res.status(409).json({ error: 'Zaten bekleyen bir istek var.' });
  }

  const result = db
    .prepare("INSERT INTO friendships (requester_id, addressee_id, status) VALUES (?, ?, 'pending')")
    .run(req.user.id, targetId);

  const friendshipId = Number(result.lastInsertRowid);
  runtime?.emitToUser(targetId, 'friend:request', {
    friendshipId,
    from: req.user,
  });
  runtime?.emitToUser(req.user.id, 'friend:updated', {});

  return res.status(201).json({ status: 'pending', friendshipId });
});

router.post('/respond', authMiddleware, (req, res) => {
  const runtime = req.app.locals.runtime;
  const requestId = Number(req.body?.requestId);
  const action = req.body?.action;

  if (!requestId || !['accept', 'decline'].includes(action)) {
    return res.status(400).json({ error: 'Geçersiz istek.' });
  }

  const row = db
    .prepare('SELECT id, requester_id, addressee_id, status FROM friendships WHERE id = ?')
    .get(requestId);

  if (!row || Number(row.addressee_id) !== req.user.id) {
    return res.status(404).json({ error: 'Arkadaşlık isteği bulunamadı.' });
  }

  if (action === 'accept') {
    db.prepare("UPDATE friendships SET status = 'accepted' WHERE id = ?").run(requestId);
  } else {
    db.prepare('DELETE FROM friendships WHERE id = ?').run(requestId);
  }

  runtime?.emitToUser(Number(row.requester_id), 'friend:updated', {});
  runtime?.emitToUser(req.user.id, 'friend:updated', {});
  return res.json({ ok: true, action });
});

router.delete('/:friendId', authMiddleware, (req, res) => {
  const runtime = req.app.locals.runtime;
  const friendId = Number(req.params.friendId);

  const row = db
    .prepare(
      `SELECT id, requester_id, addressee_id
       FROM friendships
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`
    )
    .get(req.user.id, friendId, friendId, req.user.id);

  if (!row) {
    return res.status(404).json({ error: 'Arkadaşlık kaydı bulunamadı.' });
  }

  db.prepare('DELETE FROM friendships WHERE id = ?').run(Number(row.id));
  runtime?.emitToUser(req.user.id, 'friend:updated', {});
  runtime?.emitToUser(friendId, 'friend:updated', {});
  return res.json({ ok: true });
});

module.exports = router;
