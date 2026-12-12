const { dbGet, dbAll, dbRun, dbInsert, createUniqueRoomCode } = require('./db');
const { verifyToken, verifySecret, getUserById } = require('./auth');

function parseMediaState(row) {
  try {
    const parsed = JSON.parse(row.media_state_json || '{}');
    return {
      mode: row.active_mode || parsed.mode || 'screen',
      action: parsed.action || 'pause',
      currentTime: Number(parsed.currentTime || 0),
      playbackRate: Number(parsed.playbackRate || 1),
      videoId: parsed.videoId || '',
      videoUrl: parsed.videoUrl || '',
      title: parsed.title || '',
      updatedAt: Number(parsed.updatedAt || Date.now()),
    };
  } catch {
    return {
      mode: row.active_mode || 'screen',
      action: 'pause',
      currentTime: 0,
      playbackRate: 1,
      videoId: '',
      videoUrl: '',
      title: '',
      updatedAt: Date.now(),
    };
  }
}

function setupSocket(io) {
  /** @type {Map<number, Set<string>>} */
  const onlineUsers = new Map();
  /** @type {Map<number, { participants: Map<number, any>, mediaState: any, queue: any[], activeSharerId: number | null }>} */
  const roomState = new Map();
  /** @type {Map<string, number>} */
  const socketToRoom = new Map();
  /** @type {Map<number, NodeJS.Timeout>} */
  const emptyRoomTimers = new Map();

  function cancelEmptyRoomCleanup(roomId) {
    const id = Number(roomId);
    const existing = emptyRoomTimers.get(id);
    if (existing) {
      clearTimeout(existing);
      emptyRoomTimers.delete(id);
    }
  }

  function notifyPublicRoomsChanged() {
    io.emit('rooms:public-updated');
  }

  function scheduleEmptyRoomCleanup(roomId, delayMs = 30000) {
    const id = Number(roomId);
    if (!id) return;
    cancelEmptyRoomCleanup(id);
    const timer = setTimeout(async () => {
      emptyRoomTimers.delete(id);
      const state = roomState.get(id);
      if (state && state.participants.size > 0) return;
      roomState.delete(id);
      try {
        await dbRun('DELETE FROM rooms WHERE id = ?', [id]);
        notifyPublicRoomsChanged();
      } catch {}
    }, delayMs);
    timer.unref?.();
    emptyRoomTimers.set(id, timer);
  }

  async function purgeStaleEmptyRooms(minAgeMs = 60000) {
    try {
      const rows = await dbAll('SELECT id, created_at FROM rooms');
      const now = Date.now();
      for (const row of rows) {
        const id = Number(row.id);
        const state = roomState.get(id);
        if (state && state.participants.size > 0) continue;
        const raw = String(row.created_at || '');
        const parsed = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
        const ageMs = Number.isFinite(parsed) ? now - parsed : minAgeMs;
        if (ageMs >= minAgeMs) {
          roomState.delete(id);
          cancelEmptyRoomCleanup(id);
          await dbRun('DELETE FROM rooms WHERE id = ?', [id]);
        }
      }
    } catch {}
  }

  const startupPurge = setTimeout(() => purgeStaleEmptyRooms(60000), 5000);
  startupPurge.unref?.();
  const periodicPurge = setInterval(() => purgeStaleEmptyRooms(60000), 120000);
  periodicPurge.unref?.();

  function emitToUser(userId, event, payload) {
    const sockets = onlineUsers.get(Number(userId));
    if (!sockets) return;
    for (const sid of sockets) {
      io.to(sid).emit(event, payload);
    }
  }

  async function getFriendIds(userId) {
    const rows = await dbAll(
      `SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS friend_id
       FROM friendships
       WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`,
      [userId, userId, userId]
    );
    return rows.map((r) => Number(r.friend_id));
  }

  async function notifyFriendsPresence(userId) {
    try {
      const friends = await getFriendIds(userId);
      for (const fid of friends) {
        emitToUser(fid, 'friend:updated', {});
      }
    } catch {}
  }

  async function getUserPresence(targetUserId, viewerUserId = null) {
    const uid = Number(targetUserId);
    const online = (onlineUsers.get(uid)?.size || 0) > 0;
    let room = null;

    for (const [roomId, state] of roomState.entries()) {
      if (state.participants.has(uid)) {
        const row = await dbGet('SELECT id, code, title, is_public FROM rooms WHERE id = ?', [roomId]);
        if (row) {
          const viewerInSameRoom = viewerUserId ? state.participants.has(Number(viewerUserId)) : false;
          if (row.is_public || viewerInSameRoom) {
            room = { id: Number(row.id), code: row.code, title: row.title, isPublic: Boolean(row.is_public) };
          }
        }
        break;
      }
    }

    return { online, room };
  }

  function getOrCreateRoomRuntime(roomRow) {
    const roomId = Number(roomRow.id);
    let state = roomState.get(roomId);
    if (!state) {
      state = {
        participants: new Map(),
        mediaState: parseMediaState(roomRow),
        queue: [],
        activeSharerId: null,
      };
      roomState.set(roomId, state);
    }
    return state;
  }

  function serializeParticipants(state, hostId) {
    return Array.from(state.participants.values()).map((p) => ({
      ...p,
      isHost: p.userId === Number(hostId),
    }));
  }

  async function getBannedList(roomId) {
    const rows = await dbAll(
      `SELECT b.user_id, b.banned_at, u.username, u.display_name, u.avatar_url
       FROM room_bans b
       JOIN users u ON u.id = b.user_id
       WHERE b.room_id = ?
       ORDER BY b.banned_at DESC`,
      [roomId]
    );
    return rows.map((r) => ({
      userId: Number(r.user_id),
      username: r.username,
      displayName: r.display_name,
      avatarUrl: r.avatar_url || '/assets/default-avatar.jpg',
      bannedAt: r.banned_at,
    }));
  }

  function buildRoomMeta(roomRow) {
    return {
      id: Number(roomRow.id),
      code: roomRow.code,
      title: roomRow.title,
      description: roomRow.description || '',
      hostId: Number(roomRow.host_id),
      isPublic: Boolean(roomRow.is_public),
      maxUsers: Number(roomRow.max_users),
      requiresPasscode: Boolean(roomRow.passcode_hash),
      allowGuestControls: Boolean(roomRow.allow_guest_controls),
      activeMode: roomRow.active_mode || 'screen',
    };
  }

  async function persistMediaState(roomId, mediaState) {
    await dbRun('UPDATE rooms SET active_mode = ?, media_state_json = ? WHERE id = ?', [
      mediaState.mode || 'screen',
      JSON.stringify(mediaState),
      roomId,
    ]);
  }

  async function insertAndEmitSystemMessage(roomId, content, meta = {}) {
    const mediaMime = meta.mediaMime || null;
    const mediaName = meta.mediaName || null;
    const id = await dbInsert(
      "INSERT INTO messages (room_id, user_id, type, content, media_name, media_mime) VALUES (?, NULL, 'system', ?, ?, ?)",
      [roomId, content, mediaName, mediaMime]
    );
    const msg = {
      id,
      roomId,
      userId: null,
      username: 'Sistem',
      displayName: 'Sistem',
      avatarUrl: '/assets/logo.jpg',
      type: 'system',
      content,
      mediaUrl: null,
      mediaName,
      mediaMime,
      createdAt: new Date().toISOString(),
    };
    io.to(`room:${roomId}`).emit('chat:message', msg);
  }

  async function leaveCurrentRoom(socket, reasonText = null) {
    const roomId = socketToRoom.get(socket.id);
    if (!roomId) return;
    socketToRoom.delete(socket.id);
    socket.leave(`room:${roomId}`);

    const state = roomState.get(roomId);
    if (!state) return;

    const userId = socket.user.id;
    const existing = state.participants.get(userId);
    if (!existing || existing.socketId !== socket.id) return;

    state.participants.delete(userId);
    if (state.activeSharerId === userId) {
      state.activeSharerId = null;
      io.to(`room:${roomId}`).emit('room:sharer-changed', { activeSharerId: null });
    }

    const roomRow = await dbGet('SELECT * FROM rooms WHERE id = ?', [roomId]);
    if (roomRow && Number(roomRow.host_id) === userId && state.participants.size > 0) {
      const nextHost = Array.from(state.participants.values())[0];
      await dbRun('UPDATE rooms SET host_id = ? WHERE id = ?', [nextHost.userId, roomId]);
      roomRow.host_id = nextHost.userId;
      nextHost.canControl = true;
      await insertAndEmitSystemMessage(roomId, `${nextHost.displayName} yeni oda yöneticisi oldu.`);
      io.to(`room:${roomId}`).emit('room:updated', { room: buildRoomMeta(roomRow) });
    }

    if (roomRow) {
      io.to(`room:${roomId}`).emit('room:participants', {
        participants: serializeParticipants(state, roomRow.host_id),
        hostId: Number(roomRow.host_id),
      });
    }

    const leaveMeta = {
      mediaMime: 'system/leave',
      mediaName: JSON.stringify({
        displayName: socket.user.displayName,
        username: socket.user.username,
      }),
    };
    if (reasonText) {
      await insertAndEmitSystemMessage(roomId, reasonText, leaveMeta);
    } else {
      await insertAndEmitSystemMessage(
        roomId,
        `${socket.user.displayName} Odadan Ayrıldı!`,
        leaveMeta
      );
    }

    if (state.participants.size === 0) {
      roomState.delete(roomId);
      scheduleEmptyRoomCleanup(roomId, 30000);
    }

    notifyPublicRoomsChanged();
    await notifyFriendsPresence(userId);
  }

  async function syncUserProfile(user) {
    for (const [roomId, state] of roomState.entries()) {
      const p = state.participants.get(user.id);
      if (p) {
        p.displayName = user.displayName;
        p.avatarUrl = user.avatarUrl;
        const roomRow = await dbGet('SELECT host_id FROM rooms WHERE id = ?', [roomId]);
        io.to(`room:${roomId}`).emit('room:participants', {
          participants: serializeParticipants(state, roomRow?.host_id || 0),
          hostId: Number(roomRow?.host_id || 0),
        });
      }
    }
  }

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('Oturum belirteci eksik.'));
      const payload = verifyToken(token);
      const user = await getUserById(payload.sub);
      if (!user) return next(new Error('Kullanıcı bulunamadı.'));
      socket.user = user;
      next();
    } catch {
      next(new Error('Kimlik doğrulama başarısız.'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.user.id;
    if (!onlineUsers.has(userId)) {
      onlineUsers.set(userId, new Set());
    }
    onlineUsers.get(userId).add(socket.id);
    notifyFriendsPresence(userId);

    socket.on('room:join', async ({ code, passcode }, ack) => {
      try {
        const cleanCode = String(code || '').trim().toUpperCase();
        const roomRow = await dbGet('SELECT * FROM rooms WHERE LOWER(code) = LOWER(?)', [cleanCode]);
        if (!roomRow) {
          return ack?.({ ok: false, error: 'Oda bulunamadı.' });
        }

        const roomId = Number(roomRow.id);
        const banned = await dbGet('SELECT 1 AS ok FROM room_bans WHERE room_id = ? AND user_id = ?', [
          roomId,
          userId,
        ]);
        if (banned) {
          return ack?.({ ok: false, error: 'Bu odadan yasaklandınız.' });
        }

        const isHost = Number(roomRow.host_id) === userId;
        if (roomRow.passcode_hash && !isHost) {
          if (!verifySecret(String(passcode || ''), roomRow.passcode_hash, roomRow.passcode_salt)) {
            return ack?.({ ok: false, error: 'Oda şifresi hatalı.', code: 'BAD_PASSCODE' });
          }
        }

        const state = getOrCreateRoomRuntime(roomRow);
        const existingParticipant = state.participants.get(userId);

        if (!existingParticipant && state.participants.size >= Number(roomRow.max_users)) {
          return ack?.({ ok: false, error: 'Oda kapasitesi dolu.' });
        }

        await leaveCurrentRoom(socket);

        if (existingParticipant && existingParticipant.socketId !== socket.id) {
          const oldSocket = io.sockets.sockets.get(existingParticipant.socketId);
          if (oldSocket) {
            socketToRoom.delete(oldSocket.id);
            oldSocket.leave(`room:${roomId}`);
            oldSocket.emit('room:replaced', { reason: 'Başka bir sekmeden odaya katıldınız.' });
          }
        }

        const freshUser = (await getUserById(userId)) || socket.user;
        socket.user = freshUser;

        const participant = {
          userId,
          socketId: socket.id,
          username: freshUser.username,
          displayName: freshUser.displayName,
          avatarUrl: freshUser.avatarUrl,
          micOn: false,
          deafened: false,
          sharing: false,
          chatMuted: existingParticipant?.chatMuted || false,
          canControl: isHost || Boolean(roomRow.allow_guest_controls) || Boolean(existingParticipant?.canControl),
          isHost,
        };

        cancelEmptyRoomCleanup(roomId);
        state.participants.set(userId, participant);
        socketToRoom.set(socket.id, roomId);
        socket.join(`room:${roomId}`);
        notifyPublicRoomsChanged();

        const recentMessages = (
          await dbAll(
            `SELECT m.*, u.username, u.display_name, u.avatar_url
             FROM messages m
             LEFT JOIN users u ON u.id = m.user_id
             WHERE m.room_id = ?
             ORDER BY m.id DESC
             LIMIT 100`,
            [roomId]
          )
        )
          .reverse()
          .map((m) => ({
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

        const participantsList = serializeParticipants(state, roomRow.host_id);
        const bannedUsers = isHost ? await getBannedList(roomId) : [];

        ack?.({
          ok: true,
          room: buildRoomMeta(roomRow),
          participants: participantsList,
          mediaState: state.mediaState,
          queue: state.queue,
          activeSharerId: state.activeSharerId,
          messages: recentMessages,
          bannedUsers,
        });

        socket.to(`room:${roomId}`).emit('room:participants', {
          participants: participantsList,
          hostId: Number(roomRow.host_id),
        });
        await insertAndEmitSystemMessage(
          roomId,
          `${freshUser.displayName} Odaya Katıldı! Selam Ver!`,
          {
            mediaMime: 'system/join',
            mediaName: JSON.stringify({
              displayName: freshUser.displayName,
              username: freshUser.username,
            }),
          }
        );
        await notifyFriendsPresence(userId);
      } catch (err) {
        ack?.({ ok: false, error: err.message || 'Odaya katılınamadı.' });
      }
    });

    socket.on('room:leave', () => {
      leaveCurrentRoom(socket);
    });

    socket.on('room:state-update', async (payload = {}) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId) return;
      const state = roomState.get(roomId);
      const roomRow = await dbGet('SELECT host_id FROM rooms WHERE id = ?', [roomId]);
      if (!state || !roomRow) return;
      const p = state.participants.get(userId);
      if (!p) return;

      if (typeof payload.micOn === 'boolean') p.micOn = payload.micOn;
      if (typeof payload.deafened === 'boolean') p.deafened = payload.deafened;
      if (typeof payload.sharing === 'boolean') {
        p.sharing = payload.sharing;
        if (payload.sharing) {
          state.activeSharerId = userId;
          io.to(`room:${roomId}`).emit('room:sharer-changed', { activeSharerId: userId });
        } else if (state.activeSharerId === userId) {
          state.activeSharerId = null;
          io.to(`room:${roomId}`).emit('room:sharer-changed', { activeSharerId: null });
        }
      }

      io.to(`room:${roomId}`).emit('room:participants', {
        participants: serializeParticipants(state, roomRow.host_id),
        hostId: Number(roomRow.host_id),
      });
    });

    socket.on('webrtc:signal', ({ toUserId, data }) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId) return;
      const state = roomState.get(roomId);
      const target = state?.participants.get(Number(toUserId));
      if (!target) return;
      io.to(target.socketId).emit('webrtc:signal', {
        fromUserId: userId,
        data,
      });
    });

    socket.on('webrtc:stream-meta', ({ toUserId, streamId, kind }) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId) return;
      const state = roomState.get(roomId);
      if (!state) return;

      if (toUserId) {
        const target = state.participants.get(Number(toUserId));
        if (target) {
          io.to(target.socketId).emit('webrtc:stream-meta', {
            fromUserId: userId,
            streamId,
            kind,
          });
        }
      } else {
        socket.to(`room:${roomId}`).emit('webrtc:stream-meta', {
          fromUserId: userId,
          streamId,
          kind,
        });
      }
    });

    socket.on('webrtc:quality-request', ({ toUserId, preset }) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId) return;
      const state = roomState.get(roomId);
      const target = state?.participants.get(Number(toUserId));
      if (!target) return;
      io.to(target.socketId).emit('webrtc:quality-request', {
        fromUserId: userId,
        preset: String(preset || 'unlimited'),
      });
    });

    async function canUserControlMedia(roomId) {
      const state = roomState.get(roomId);
      const roomRow = await dbGet('SELECT host_id, allow_guest_controls FROM rooms WHERE id = ?', [roomId]);
      if (!state || !roomRow) return false;
      if (Number(roomRow.host_id) === userId) return true;
      const p = state.participants.get(userId);
      return Boolean(roomRow.allow_guest_controls || p?.canControl);
    }

    socket.on('media:set-mode', async ({ mode }) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId || !['screen', 'youtube', 'video'].includes(mode)) return;
      if (!(await canUserControlMedia(roomId))) return;
      const state = roomState.get(roomId);
      if (!state) return;
      state.mediaState = {
        ...state.mediaState,
        mode,
        updatedAt: Date.now(),
      };
      await persistMediaState(roomId, state.mediaState);
      io.to(`room:${roomId}`).emit('media:sync', {
        mediaState: state.mediaState,
        byUserId: userId,
      });
    });

    socket.on('media:sync', async (patch = {}) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId || !(await canUserControlMedia(roomId))) return;
      const state = roomState.get(roomId);
      if (!state) return;
      state.mediaState = {
        ...state.mediaState,
        mode: ['screen', 'youtube', 'video'].includes(patch.mode) ? patch.mode : state.mediaState.mode,
        action: ['play', 'pause', 'seek'].includes(patch.action) ? patch.action : state.mediaState.action,
        currentTime: Number.isFinite(Number(patch.currentTime))
          ? Number(patch.currentTime)
          : state.mediaState.currentTime,
        playbackRate: Number.isFinite(Number(patch.playbackRate))
          ? Number(patch.playbackRate)
          : state.mediaState.playbackRate,
        videoId: typeof patch.videoId === 'string' ? patch.videoId : state.mediaState.videoId,
        videoUrl: typeof patch.videoUrl === 'string' ? patch.videoUrl : state.mediaState.videoUrl,
        title: typeof patch.title === 'string' ? patch.title : state.mediaState.title,
        updatedAt: Date.now(),
      };
      await persistMediaState(roomId, state.mediaState);
      io.to(`room:${roomId}`).emit('media:sync', {
        mediaState: state.mediaState,
        byUserId: userId,
      });
    });

    socket.on('media:queue-add', async (item = {}) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId || !(await canUserControlMedia(roomId))) return;
      const state = roomState.get(roomId);
      if (!state) return;
      const entry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        mode: item.mode === 'video' ? 'video' : 'youtube',
        videoId: String(item.videoId || ''),
        videoUrl: String(item.videoUrl || ''),
        title: String(item.title || item.videoId || item.videoUrl || 'Video'),
        addedBy: socket.user.displayName,
      };
      state.queue.push(entry);
      io.to(`room:${roomId}`).emit('media:queue', { queue: state.queue });
    });

    socket.on('media:queue-remove', async ({ id }) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId || !(await canUserControlMedia(roomId))) return;
      const state = roomState.get(roomId);
      if (!state) return;
      state.queue = state.queue.filter((q) => q.id !== id);
      io.to(`room:${roomId}`).emit('media:queue', { queue: state.queue });
    });

    socket.on('media:queue-play', async ({ id }) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId || !(await canUserControlMedia(roomId))) return;
      const state = roomState.get(roomId);
      if (!state) return;
      const idx = state.queue.findIndex((q) => q.id === id);
      if (idx === -1) return;
      const [item] = state.queue.splice(idx, 1);
      state.mediaState = {
        ...state.mediaState,
        mode: item.mode,
        action: 'play',
        currentTime: 0,
        videoId: item.videoId,
        videoUrl: item.videoUrl,
        title: item.title,
        updatedAt: Date.now(),
      };
      await persistMediaState(roomId, state.mediaState);
      io.to(`room:${roomId}`).emit('media:queue', { queue: state.queue });
      io.to(`room:${roomId}`).emit('media:sync', {
        mediaState: state.mediaState,
        byUserId: userId,
      });
    });

    socket.on('chat:send', async (payload = {}, ack) => {
      try {
        const roomId = socketToRoom.get(socket.id);
        if (!roomId) return ack?.({ ok: false, error: 'Bir odada değilsiniz.' });
        const state = roomState.get(roomId);
        const p = state?.participants.get(userId);
        if (!p) return ack?.({ ok: false, error: 'Katılımcı bulunamadı.' });
        if (p.chatMuted) {
          return ack?.({ ok: false, error: 'Oda yöneticisi sohbetinizi susturdu.' });
        }

        const type = ['text', 'image', 'video'].includes(payload.type) ? payload.type : 'text';
        const content = String(payload.content || '').trim().slice(0, 2000);
        const mediaUrl = payload.mediaUrl ? String(payload.mediaUrl) : null;
        const mediaName = payload.mediaName ? String(payload.mediaName).slice(0, 200) : null;
        const mediaMime = payload.mediaMime ? String(payload.mediaMime).slice(0, 100) : null;

        if (type === 'text' && !content) {
          return ack?.({ ok: false, error: 'Boş mesaj gönderilemez.' });
        }
        if ((type === 'image' || type === 'video') && !mediaUrl) {
          return ack?.({ ok: false, error: 'Medya bağlantısı eksik.' });
        }

        const msgId = await dbInsert(
          `INSERT INTO messages (room_id, user_id, type, content, media_url, media_name, media_mime)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [roomId, userId, type, content, mediaUrl, mediaName, mediaMime]
        );

        const message = {
          id: msgId,
          roomId,
          userId,
          username: socket.user.username,
          displayName: socket.user.displayName,
          avatarUrl: socket.user.avatarUrl,
          type,
          content,
          mediaUrl,
          mediaName,
          mediaMime,
          createdAt: new Date().toISOString(),
        };

        io.to(`room:${roomId}`).emit('chat:message', message);
        ack?.({ ok: true, message });
      } catch (err) {
        ack?.({ ok: false, error: err.message || 'Mesaj gönderilemedi.' });
      }
    });

    socket.on('chat:typing', ({ isTyping }) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId) return;
      socket.to(`room:${roomId}`).emit('chat:typing', {
        userId,
        displayName: socket.user.displayName,
        isTyping: Boolean(isTyping),
      });
    });

    socket.on('chat:reaction', ({ emoji }) => {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId) return;
      const clean = String(emoji || '').slice(0, 8);
      if (!clean) return;
      io.to(`room:${roomId}`).emit('chat:reaction', {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        userId,
        displayName: socket.user.displayName,
        emoji: clean,
      });
    });

    socket.on('friend:invite', async ({ friendUserId, roomCode }, ack) => {
      try {
        const targetId = Number(friendUserId);
        const cleanCode = String(roomCode || '').trim().toUpperCase();

        const rel = await dbGet(
          `SELECT id FROM friendships
           WHERE status = 'accepted' AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))`,
          [userId, targetId, targetId, userId]
        );

        if (!rel) {
          return ack?.({ ok: false, error: 'Sadece arkadaşlarınıza davet gönderebilirsiniz.' });
        }

        const roomRow = await dbGet('SELECT id, code, title FROM rooms WHERE LOWER(code) = LOWER(?)', [
          cleanCode,
        ]);
        if (!roomRow) {
          return ack?.({ ok: false, error: 'Oda bulunamadı.' });
        }

        emitToUser(targetId, 'friend:room-invite', {
          from: socket.user,
          room: {
            id: Number(roomRow.id),
            code: roomRow.code,
            title: roomRow.title,
          },
          sentAt: Date.now(),
        });
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: err.message || 'Davet gönderilemedi.' });
      }
    });

    // ---- Host Moderation ----
    async function requireHost() {
      const roomId = socketToRoom.get(socket.id);
      if (!roomId) return null;
      const roomRow = await dbGet('SELECT * FROM rooms WHERE id = ?', [roomId]);
      if (!roomRow || Number(roomRow.host_id) !== userId) return null;
      const state = roomState.get(roomId);
      if (!state) return null;
      return { roomId, roomRow, state };
    }

    socket.on('mod:force-mute', async ({ targetUserId }) => {
      const ctx = await requireHost();
      if (!ctx) return;
      const target = ctx.state.participants.get(Number(targetUserId));
      if (!target) return;
      target.micOn = false;
      io.to(target.socketId).emit('room:force-muted', { by: socket.user.displayName });
      io.to(`room:${ctx.roomId}`).emit('room:participants', {
        participants: serializeParticipants(ctx.state, ctx.roomRow.host_id),
        hostId: Number(ctx.roomRow.host_id),
      });
    });

    socket.on('mod:chat-mute', async ({ targetUserId, muted }) => {
      const ctx = await requireHost();
      if (!ctx) return;
      const target = ctx.state.participants.get(Number(targetUserId));
      if (!target || target.userId === userId) return;
      target.chatMuted = Boolean(muted);
      io.to(`room:${ctx.roomId}`).emit('room:participants', {
        participants: serializeParticipants(ctx.state, ctx.roomRow.host_id),
        hostId: Number(ctx.roomRow.host_id),
      });
    });

    socket.on('mod:set-control', async ({ targetUserId, canControl }) => {
      const ctx = await requireHost();
      if (!ctx) return;
      const target = ctx.state.participants.get(Number(targetUserId));
      if (!target || target.userId === userId) return;
      target.canControl = Boolean(canControl);
      io.to(`room:${ctx.roomId}`).emit('room:participants', {
        participants: serializeParticipants(ctx.state, ctx.roomRow.host_id),
        hostId: Number(ctx.roomRow.host_id),
      });
    });

    socket.on('mod:kick', async ({ targetUserId }) => {
      const ctx = await requireHost();
      if (!ctx) return;
      const tid = Number(targetUserId);
      const target = ctx.state.participants.get(tid);
      if (!target || tid === userId) return;

      const targetSocket = io.sockets.sockets.get(target.socketId);
      if (targetSocket) {
        targetSocket.emit('room:kicked', { reason: 'Oda yöneticisi tarafından odadan çıkarıldınız.' });
        await leaveCurrentRoom(targetSocket, `${target.displayName} odadan çıkarıldı.`);
      }
    });

    socket.on('mod:ban', async ({ targetUserId }) => {
      const ctx = await requireHost();
      if (!ctx) return;
      const tid = Number(targetUserId);
      if (tid === userId) return;

      await dbRun(
        'INSERT INTO room_bans (room_id, user_id) VALUES (?, ?) ON CONFLICT (room_id, user_id) DO NOTHING',
        [ctx.roomId, tid]
      );
      const target = ctx.state.participants.get(tid);
      if (target) {
        const targetSocket = io.sockets.sockets.get(target.socketId);
        if (targetSocket) {
          targetSocket.emit('room:banned', { reason: 'Oda yöneticisi tarafından bu odadan yasaklandınız.' });
          await leaveCurrentRoom(targetSocket, `${target.displayName} odadan yasaklandı.`);
        }
      }
      socket.emit('room:bans-updated', { bannedUsers: await getBannedList(ctx.roomId) });
    });

    socket.on('mod:unban', async ({ targetUserId }) => {
      const ctx = await requireHost();
      if (!ctx) return;
      await dbRun('DELETE FROM room_bans WHERE room_id = ? AND user_id = ?', [
        ctx.roomId,
        Number(targetUserId),
      ]);
      socket.emit('room:bans-updated', { bannedUsers: await getBannedList(ctx.roomId) });
    });

    socket.on('mod:transfer-host', async ({ targetUserId }) => {
      const ctx = await requireHost();
      if (!ctx) return;
      const tid = Number(targetUserId);
      const target = ctx.state.participants.get(tid);
      if (!target || target.userId === userId) return;

      await dbRun('UPDATE rooms SET host_id = ? WHERE id = ?', [tid, ctx.roomId]);
      ctx.roomRow.host_id = tid;
      target.canControl = true;

      io.to(`room:${ctx.roomId}`).emit('room:updated', { room: buildRoomMeta(ctx.roomRow) });
      io.to(`room:${ctx.roomId}`).emit('room:participants', {
        participants: serializeParticipants(ctx.state, tid),
        hostId: tid,
      });
      io.to(target.socketId).emit('room:bans-updated', { bannedUsers: await getBannedList(ctx.roomId) });
      await insertAndEmitSystemMessage(ctx.roomId, `${target.displayName} yeni oda yöneticisi oldu.`);
    });

    socket.on('mod:update-room', async (patch = {}) => {
      const ctx = await requireHost();
      if (!ctx) return;

      const title =
        typeof patch.title === 'string' && patch.title.trim()
          ? patch.title.trim().slice(0, 60)
          : ctx.roomRow.title;
      const description =
        typeof patch.description === 'string'
          ? patch.description.trim().slice(0, 240)
          : ctx.roomRow.description || '';
      const isPublic = typeof patch.isPublic === 'boolean' ? (patch.isPublic ? 1 : 0) : ctx.roomRow.is_public;
      let maxUsers =
        typeof patch.maxUsers !== 'undefined' ? Number(patch.maxUsers) : Number(ctx.roomRow.max_users);
      if (!Number.isFinite(maxUsers) || maxUsers < 2) maxUsers = 2;
      if (maxUsers > 8) maxUsers = 8;
      const allowGuestControls =
        typeof patch.allowGuestControls === 'boolean'
          ? patch.allowGuestControls
            ? 1
            : 0
          : ctx.roomRow.allow_guest_controls;

      await dbRun(
        'UPDATE rooms SET title = ?, description = ?, is_public = ?, max_users = ?, allow_guest_controls = ? WHERE id = ?',
        [title, description, isPublic, maxUsers, allowGuestControls, ctx.roomId]
      );

      const updatedRow = await dbGet('SELECT * FROM rooms WHERE id = ?', [ctx.roomId]);
      if (typeof patch.allowGuestControls === 'boolean') {
        for (const p of ctx.state.participants.values()) {
          if (p.userId !== Number(updatedRow.host_id)) {
            p.canControl = Boolean(allowGuestControls);
          }
        }
      }

      io.to(`room:${ctx.roomId}`).emit('room:updated', { room: buildRoomMeta(updatedRow) });
      io.to(`room:${ctx.roomId}`).emit('room:participants', {
        participants: serializeParticipants(ctx.state, updatedRow.host_id),
        hostId: Number(updatedRow.host_id),
      });
      notifyPublicRoomsChanged();
    });

    socket.on('mod:regenerate-code', async () => {
      const ctx = await requireHost();
      if (!ctx) return;
      const newCode = await createUniqueRoomCode();
      await dbRun('UPDATE rooms SET code = ? WHERE id = ?', [newCode, ctx.roomId]);
      const updatedRow = await dbGet('SELECT * FROM rooms WHERE id = ?', [ctx.roomId]);
      io.to(`room:${ctx.roomId}`).emit('room:updated', { room: buildRoomMeta(updatedRow) });
      await insertAndEmitSystemMessage(ctx.roomId, `Oda davet kodu yenilendi: ${newCode}`);
    });

    socket.on('disconnect', async () => {
      await leaveCurrentRoom(socket);
      const sockets = onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          onlineUsers.delete(userId);
        }
      }
      await notifyFriendsPresence(userId);
    });
  });

  return {
    onlineUsers,
    roomState,
    emitToUser,
    getUserPresence,
    syncUserProfile,
    scheduleEmptyRoomCleanup,
    cancelEmptyRoomCleanup,
    purgeStaleEmptyRooms,
    notifyPublicRoomsChanged,
  };
}

module.exports = { setupSocket };
