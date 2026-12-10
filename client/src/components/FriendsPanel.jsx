import { useEffect, useState } from 'react';
import { Search, UserPlus, Check, X, UserMinus, Send, Tv } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';

export default function FriendsPanel({
  socket,
  currentRoomCode = '',
  onJoinRoomCode,
  onBadgeCount,
  onActionDone,
}) {
  const [data, setData] = useState({ friends: [], incoming: [], outgoing: [] });
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  async function loadFriends() {
    try {
      const res = await apiFetch('/api/friends');
      setData(res);
      onBadgeCount?.(res.incoming?.length || 0);
    } catch {}
  }

  useEffect(() => {
    loadFriends();
  }, []);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => loadFriends();
    socket.on('friend:request', refresh);
    socket.on('friend:updated', refresh);
    return () => {
      socket.off('friend:request', refresh);
      socket.off('friend:updated', refresh);
    };
  }, [socket]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiFetch(`/api/friends/search?q=${encodeURIComponent(trimmed)}`);
        setSearchResults(res.users || []);
      } catch {
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  async function sendRequest(targetUserId) {
    try {
      await apiFetch('/api/friends/request', { method: 'POST', body: { targetUserId } });
      setStatusMsg('Arkadaşlık isteği gönderildi!');
      const res = await apiFetch(`/api/friends/search?q=${encodeURIComponent(query.trim())}`);
      setSearchResults(res.users || []);
      loadFriends();
    } catch (err) {
      setStatusMsg(err.message);
    }
  }

  async function respond(requestId, action) {
    try {
      await apiFetch('/api/friends/respond', { method: 'POST', body: { requestId, action } });
      loadFriends();
    } catch {}
  }

  async function removeFriend(friendId) {
    try {
      await apiFetch(`/api/friends/${friendId}`, { method: 'DELETE' });
      loadFriends();
    } catch {}
  }

  function inviteToRoom(friendUserId, displayName) {
    if (!socket || !currentRoomCode) return;
    socket.emit('friend:invite', { friendUserId, roomCode: currentRoomCode }, (ack) => {
      if (ack?.ok) {
        setStatusMsg(`${displayName} odaya davet edildi!`);
      } else {
        setStatusMsg(ack?.error || 'Davet gönderilemedi.');
      }
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ position: 'relative' }}>
        <Search
          size={17}
          style={{
            position: 'absolute',
            left: 14,
            top: '50%',
            transform: 'translateY(-50%)',
            color: 'var(--text-muted)',
          }}
        />
        <input
          className="input"
          style={{ paddingLeft: 42 }}
          placeholder="Kullanıcı adı ara ve ekle..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {statusMsg && (
        <div className="badge badge-accent" style={{ padding: '10px 14px', borderRadius: 12, fontSize: '0.84rem' }}>
          {statusMsg}
        </div>
      )}

      {query.trim() && (
        <div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>
            ARAMA SONUÇLARI {searching ? '(Aranıyor...)' : ''}
          </div>
          {searchResults.length === 0 && !searching && (
            <div style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>Kullanıcı bulunamadı.</div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {searchResults.map(({ user, relation }) => (
              <div
                key={user.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 16,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <img
                  src={resolveMediaUrl(user.avatarUrl)}
                  alt={user.displayName}
                  className="avatar-ring"
                  style={{ width: 44, height: 44 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{user.displayName}</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>@{user.username}</div>
                </div>
                {relation === 'none' && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => sendRequest(user.id)}
                  >
                    <UserPlus size={15} /> Ekle
                  </button>
                )}
                {relation === 'outgoing' && <span className="badge">İstek Gönderildi</span>}
                {relation === 'incoming' && <span className="badge badge-accent">İstek Geldi</span>}
                {relation === 'friends' && <span className="badge">Arkadaş</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {data.incoming.length > 0 && (
        <div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--accent)', marginBottom: 8 }}>
            GELEN İSTEKLER ({data.incoming.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.incoming.map((item) => (
              <div
                key={item.friendshipId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: 12,
                  borderRadius: 16,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                <img
                  src={resolveMediaUrl(item.user.avatarUrl)}
                  alt={item.user.displayName}
                  className="avatar-ring"
                  style={{ width: 42, height: 42 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{item.user.displayName}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>@{item.user.username}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-icon"
                  style={{ width: 40, height: 40, minWidth: 40 }}
                  onClick={() => respond(item.friendshipId, 'accept')}
                  title="Kabul Et"
                >
                  <Check size={17} />
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-icon"
                  style={{ width: 40, height: 40, minWidth: 40 }}
                  onClick={() => respond(item.friendshipId, 'decline')}
                  title="Reddet"
                >
                  <X size={17} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>
          ARKADAŞ LİSTESİ ({data.friends.length})
        </div>
        {data.friends.length === 0 ? (
          <div
            style={{
              padding: 16,
              borderRadius: 16,
              background: 'var(--bg-card)',
              border: '1px dashed var(--border-subtle)',
              fontSize: '0.88rem',
              color: 'var(--text-secondary)',
              lineHeight: 1.45,
            }}
          >
            Henüz arkadaşın yok. Yukarıdan arkadaşının kullanıcı adını aratıp ekleyebilirsin.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {data.friends.map((item) => (
              <div
                key={item.friendshipId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: 12,
                  borderRadius: 16,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ position: 'relative', flexShrink: 0 }}>
                  <img
                    src={resolveMediaUrl(item.user.avatarUrl)}
                    alt={item.user.displayName}
                    className="avatar-ring"
                    style={{ width: 44, height: 44 }}
                  />
                  <span
                    style={{
                      position: 'absolute',
                      right: 0,
                      bottom: 0,
                      width: 12,
                      height: 12,
                      borderRadius: '50%',
                      border: '2px solid var(--bg-surface-solid)',
                      background: item.online ? 'var(--success)' : 'var(--text-muted)',
                    }}
                  />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: '0.94rem',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.user.displayName}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    {item.room
                      ? `Odada: ${item.room.title}`
                      : item.online
                      ? 'Çevrimiçi'
                      : 'Çevrimdışı'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {currentRoomCode && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => inviteToRoom(item.user.id, item.user.displayName)}
                      title="Odaya Davet Et"
                    >
                      <Send size={14} /> Davet
                    </button>
                  )}
                  {!currentRoomCode && item.room && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        onJoinRoomCode(item.room.code);
                        onActionDone?.();
                      }}
                    >
                      <Tv size={14} /> Katıl
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-icon"
                    style={{ width: 38, height: 38, minWidth: 38 }}
                    onClick={() => removeFriend(item.user.id)}
                    title="Arkadaşlıktan Çıkar"
                  >
                    <UserMinus size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
