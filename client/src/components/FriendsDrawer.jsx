import { useEffect, useState } from 'react';
import { X, Search, UserPlus, Check, UserMinus, Send, Tv } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';

export default function FriendsDrawer({
  open,
  onClose,
  socket,
  currentRoomCode,
  onJoinRoomCode,
  onBadgeCount,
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
    if (open) loadFriends();
  }, [open]);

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

  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel glass-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Arkadaşlar</h2>
          <button type="button" className="btn btn-secondary btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div style={{ position: 'relative', marginBottom: 12 }}>
          <Search
            size={16}
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
          />
          <input
            className="input"
            style={{ paddingLeft: 36 }}
            placeholder="Kullanıcı adı ara ve ekle..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {statusMsg && (
          <div className="badge badge-accent" style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 12 }}>
            {statusMsg}
          </div>
        )}

        {query.trim() && (
          <div style={{ marginBottom: 18 }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>
              ARAMA SONUÇLARI {searching ? '(Aranıyor...)' : ''}
            </div>
            {searchResults.length === 0 && !searching && (
              <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Kullanıcı bulunamadı.</div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {searchResults.map(({ user, relation }) => (
                <div
                  key={user.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: 10,
                    borderRadius: 14,
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <img src={resolveMediaUrl(user.avatarUrl)} alt={user.displayName} className="avatar-ring" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{user.displayName}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>@{user.username}</div>
                  </div>
                  {relation === 'none' && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ minHeight: 34, padding: '0 10px', fontSize: '0.8rem' }}
                      onClick={() => sendRequest(user.id)}
                    >
                      <UserPlus size={14} /> Ekle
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
          <div style={{ marginBottom: 18 }}>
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
                    padding: 10,
                    borderRadius: 14,
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  <img src={resolveMediaUrl(item.user.avatarUrl)} alt={item.user.displayName} className="avatar-ring" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{item.user.displayName}</div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>@{item.user.username}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-icon"
                    style={{ width: 34, height: 34, minWidth: 34 }}
                    onClick={() => respond(item.friendshipId, 'accept')}
                    title="Kabul Et"
                  >
                    <Check size={16} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-icon"
                    style={{ width: 34, height: 34, minWidth: 34 }}
                    onClick={() => respond(item.friendshipId, 'decline')}
                    title="Reddet"
                  >
                    <X size={16} />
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
            <div style={{ fontSize: '0.86rem', color: 'var(--text-muted)', padding: '12px 0' }}>
              Henüz arkadaşın yok. Yukarıdan kullanıcı adı aratarak ekleyebilirsin!
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {data.friends.map((item) => (
                <div
                  key={item.friendshipId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: 10,
                    borderRadius: 14,
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div style={{ position: 'relative' }}>
                    <img src={resolveMediaUrl(item.user.avatarUrl)} alt={item.user.displayName} className="avatar-ring" />
                    <span
                      style={{
                        position: 'absolute',
                        right: 0,
                        bottom: 0,
                        width: 11,
                        height: 11,
                        borderRadius: '50%',
                        border: '2px solid var(--bg-surface-solid)',
                        background: item.online ? 'var(--success)' : 'var(--text-muted)',
                      }}
                    />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.user.displayName}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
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
                        className="btn btn-primary"
                        style={{ minHeight: 32, padding: '0 10px', fontSize: '0.78rem' }}
                        onClick={() => inviteToRoom(item.user.id, item.user.displayName)}
                        title="Odaya Davet Et"
                      >
                        <Send size={13} /> Davet
                      </button>
                    )}
                    {!currentRoomCode && item.room && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ minHeight: 32, padding: '0 10px', fontSize: '0.78rem' }}
                        onClick={() => {
                          onJoinRoomCode(item.room.code);
                          onClose();
                        }}
                      >
                        <Tv size={13} /> Katıl
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-icon"
                      style={{ width: 32, height: 32, minWidth: 32 }}
                      onClick={() => removeFriend(item.user.id)}
                      title="Arkadaşlıktan Çıkar"
                    >
                      <UserMinus size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
