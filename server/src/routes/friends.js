const express = require('express');
const { dbGet, dbAll, dbRun, dbInsert, sanitizeUser } = require('../db');
const { authMiddleware } = require('../auth');

const router = express.Router();

async function buildFriendLists(userId, runtime) {
  const rows = await dbAll(
    `SELECT f.id AS friendship_id, f.requester_id, f.addressee_id, f.status, f.created_at AS friendship_created_at,
            u.id AS user_id, u.username, u.display_name, u.avatar_url, u.theme, u.created_at
     FROM friendships f
     JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
     WHERE f.requester_id = ? OR f.addressee_id = ?
     ORDER BY f.created_at DESC`,
    [userId, userId, userId]
  );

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
    const presence = runtime
      ? await runtime.getUserPresence(peer.id, userId)
      : { online: false, room: null };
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

router.get('/', authMiddleware, async (req, res) => {
  try {
    const runtime = req.app.locals.runtime;
    return res.json(await buildFriendLists(req.user.id, runtime));
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Arkadaşlar yüklenemedi.' });
  }
});

router.get('/search', authMiddleware, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ users: [] });

    const pattern = `%${q}%`;
    const rows = await dbAll(
      `SELECT id, username, display_name, avatar_url, theme, created_at
       FROM users
       WHERE id != ? AND (LOWER(username) LIKE LOWER(?) OR LOWER(display_name) LIKE LOWER(?))
       ORDER BY username ASC
       LIMIT 20`,
      [req.user.id, pattern, pattern]
    );

    const users = [];
    for (const row of rows) {
      const user = sanitizeUser(row);
      const rel = await dbGet(
        `SELECT id, requester_id, addressee_id, status
         FROM friendships
         WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
        [req.user.id, user.id, user.id, req.user.id]
      );
      let relation = 'none';
      if (rel) {
        if (rel.status === 'accepted') relation = 'friends';
        else if (Number(rel.requester_id) === req.user.id) relation = 'outgoing';
        else relation = 'incoming';
      }
      users.push({
        user,
        relation,
        friendshipId: rel ? Number(rel.id) : null,
      });
    }

    return res.json({ users });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Arama başarısız.' });
  }
});

router.post('/request', authMiddleware, async (req, res) => {
  try {
    const runtime = req.app.locals.runtime;
    const targetUserId = req.body?.targetUserId ? Number(req.body.targetUserId) : null;
    const username = String(req.body?.username || '').trim();

    let target = null;
    if (targetUserId) {
      target = await dbGet(
        'SELECT id, username, display_name, avatar_url, theme, created_at FROM users WHERE id = ?',
        [targetUserId]
      );
    } else if (username) {
      target = await dbGet(
        'SELECT id, username, display_name, avatar_url, theme, created_at FROM users WHERE LOWER(username) = LOWER(?)',
        [username]
      );
    }

    if (!target) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    }
    const targetId = Number(target.id);
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'Kendinizi arkadaş olarak ekleyemezsiniz.' });
    }

    const existing = await dbGet(
      `SELECT id, requester_id, addressee_id, status
       FROM friendships
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
      [req.user.id, targetId, targetId, req.user.id]
    );

    if (existing) {
      if (existing.status === 'accepted') {
        return res.status(409).json({ error: 'Zaten arkadaşsınız.' });
      }
      if (Number(existing.requester_id) === targetId) {
        await dbRun("UPDATE friendships SET status = 'accepted' WHERE id = ?", [Number(existing.id)]);
        runtime?.emitToUser(req.user.id, 'friend:updated', {});
        runtime?.emitToUser(targetId, 'friend:updated', {});
        return res.json({ status: 'accepted', friendshipId: Number(existing.id) });
      }
      return res.status(409).json({ error: 'Zaten bekleyen bir istek var.' });
    }

    const friendshipId = await dbInsert(
      "INSERT INTO friendships (requester_id, addressee_id, status) VALUES (?, ?, 'pending')",
      [req.user.id, targetId]
    );

    runtime?.emitToUser(targetId, 'friend:request', {
      friendshipId,
      from: req.user,
    });
    runtime?.emitToUser(req.user.id, 'friend:updated', {});

    return res.status(201).json({ status: 'pending', friendshipId });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'İstek gönderilemedi.' });
  }
});

router.post('/respond', authMiddleware, async (req, res) => {
  try {
    const runtime = req.app.locals.runtime;
    const requestId = Number(req.body?.requestId);
    const action = req.body?.action;

    if (!requestId || !['accept', 'decline'].includes(action)) {
      return res.status(400).json({ error: 'Geçersiz istek.' });
    }

    const row = await dbGet('SELECT id, requester_id, addressee_id, status FROM friendships WHERE id = ?', [
      requestId,
    ]);

    if (!row || Number(row.addressee_id) !== req.user.id) {
      return res.status(404).json({ error: 'Arkadaşlık isteği bulunamadı.' });
    }

    if (action === 'accept') {
      await dbRun("UPDATE friendships SET status = 'accepted' WHERE id = ?", [requestId]);
    } else {
      await dbRun('DELETE FROM friendships WHERE id = ?', [requestId]);
    }

    runtime?.emitToUser(Number(row.requester_id), 'friend:updated', {});
    runtime?.emitToUser(req.user.id, 'friend:updated', {});
    return res.json({ ok: true, action });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'İşlem başarısız.' });
  }
});

router.delete('/:friendId', authMiddleware, async (req, res) => {
  try {
    const runtime = req.app.locals.runtime;
    const friendId = Number(req.params.friendId);

    const row = await dbGet(
      `SELECT id, requester_id, addressee_id
       FROM friendships
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
      [req.user.id, friendId, friendId, req.user.id]
    );

    if (!row) {
      return res.status(404).json({ error: 'Arkadaşlık kaydı bulunamadı.' });
    }

    await dbRun('DELETE FROM friendships WHERE id = ?', [Number(row.id)]);
    runtime?.emitToUser(req.user.id, 'friend:updated', {});
    runtime?.emitToUser(friendId, 'friend:updated', {});
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Arkadaş silinemedi.' });
  }
});

module.exports = router;
