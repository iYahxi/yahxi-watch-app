import { useEffect, useState } from 'react';
import { Plus, Users, Lock, Globe, ArrowRight, RefreshCw, Tv, Monitor, Youtube, Film, Copy, Check, Smartphone } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import ThemeSwitcher from './ThemeSwitcher';

export default function Lobby({
  user,
  theme,
  onThemeChange,
  onOpenFriends,
  friendBadgeCount,
  onOpenProfile,
  onJoinRoom,
}) {
  const [publicRooms, setPublicRooms] = useState([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');

  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState(`${user.displayName} Sinema Odası`);
  const [isPublic, setIsPublic] = useState(true);
  const [maxUsers, setMaxUsers] = useState(2);
  const [passcode, setPasscode] = useState('');
  const [allowGuestControls, setAllowGuestControls] = useState(true);
  const [creating, setCreating] = useState(false);

  const [passcodePromptRoom, setPasscodePromptRoom] = useState(null);
  const [roomPassInput, setRoomPassInput] = useState('');
  const [lanUrls, setLanUrls] = useState([]);
  const [copiedLan, setCopiedLan] = useState(false);

  async function fetchPublicRooms() {
    setLoadingRooms(true);
    try {
      const res = await apiFetch('/api/rooms/public');
      setPublicRooms(res.rooms || []);
    } catch {
    } finally {
      setLoadingRooms(false);
    }
  }

  const isCloudMode =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'https:' || Boolean(import.meta.env.VITE_SERVER_URL));

  useEffect(() => {
    fetchPublicRooms();
    if (!isCloudMode) {
      apiFetch('/api/health')
        .then((res) => setLanUrls(res.lanUrls || []))
        .catch(() => {});
    }
    const timer = setInterval(fetchPublicRooms, 12000);
    return () => clearInterval(timer);
  }, [isCloudMode]);

  async function handleJoinSubmit(e) {
    e.preventDefault();
    setJoinError('');
    const raw = joinInput.trim();
    if (!raw) return;

    try {
      const res = await apiFetch(`/api/rooms/code/${encodeURIComponent(raw)}`);
      if (res.isBanned) {
        setJoinError('Bu odadan yasaklandınız.');
        return;
      }
      if (res.room.requiresPasscode && res.room.hostId !== user.id) {
        setPasscodePromptRoom(res.room);
        setRoomPassInput('');
      } else {
        onJoinRoom(res.room.code, '');
      }
    } catch (err) {
      setJoinError(err.message);
    }
  }

  function handleRoomCardClick(room) {
    if (room.requiresPasscode && room.hostId !== user.id) {
      setPasscodePromptRoom(room);
      setRoomPassInput('');
    } else {
      onJoinRoom(room.code, '');
    }
  }

  async function handleCreateRoom(e) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiFetch('/api/rooms', {
        method: 'POST',
        body: {
          title: title.trim() || `${user.displayName} Odası`,
          isPublic,
          maxUsers: Number(maxUsers),
          passcode: passcode.trim(),
          allowGuestControls,
        },
      });
      setShowCreate(false);
      onJoinRoom(res.room.code, passcode.trim());
    } catch (err) {
      setJoinError(err.message);
    } finally {
      setCreating(false);
    }
  }

  function modeLabel(mode) {
    if (mode === 'youtube') return { text: 'YouTube', Icon: Youtube };
    if (mode === 'video') return { text: 'Film / Video', Icon: Film };
    return { text: 'Ekran Paylaşımı', Icon: Monitor };
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="/assets/logo.jpg" alt="Yahxi Watch" />
          <span>Yahxi Watch</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ThemeSwitcher theme={theme} onChange={onThemeChange} compact={window.innerWidth < 600} />

          <button type="button" className="btn btn-secondary" onClick={onOpenFriends} style={{ position: 'relative' }}>
            <Users size={16} />
            <span className="hide-mobile">Arkadaşlar</span>
            {friendBadgeCount > 0 && (
              <span
                style={{
                  minWidth: 20,
                  height: 20,
                  padding: '0 6px',
                  borderRadius: 999,
                  background: 'var(--danger)',
                  color: '#fff',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {friendBadgeCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={onOpenProfile}
            style={{ padding: '4px 10px 4px 6px' }}
          >
            <img
              src={resolveMediaUrl(user.avatarUrl)}
              alt={user.displayName}
              style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }}
            />
            <span className="hide-mobile">{user.displayName}</span>
          </button>
        </div>
      </header>

      <main className="lobby-main">
        <section className="lobby-hero-grid">
          <div className="glass-panel" style={{ borderRadius: 24, padding: 24, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 18 }}>
            <div>
              <span className="badge badge-accent" style={{ marginBottom: 10 }}>
                Sınırsız FPS • Sıfır Gereksiz Gecikme
              </span>
              <h1 style={{ margin: '0 0 8px', fontSize: 'clamp(1.35rem, 2.5vw, 1.95rem)' }}>
                Hoş geldin, {user.displayName}
              </h1>
              <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Arkadaşınla 2 kişilik özel sinema odası aç veya herkese açık odalara katıl.
                Masaüstü ekranını paylaş, YouTube aç veya birlikte video izle.
              </p>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}>
                <Plus size={18} /> Yeni Oda Oluştur
              </button>
              <button type="button" className="btn btn-secondary" onClick={onOpenFriends}>
                <Users size={16} /> Arkadaşlarını Davet Et
              </button>
            </div>

            {!isCloudMode && lanUrls.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                  padding: '10px 12px',
                  borderRadius: 14,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem' }}>
                  <Smartphone size={15} style={{ color: 'var(--accent)' }} />
                  <span>
                    Mobil APK Bağlantı Adresi: <strong>{lanUrls[0]}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: 30, padding: '0 10px', fontSize: '0.76rem' }}
                  onClick={() => {
                    navigator.clipboard?.writeText(lanUrls[0]);
                    setCopiedLan(true);
                    setTimeout(() => setCopiedLan(false), 1800);
                  }}
                >
                  {copiedLan ? <Check size={13} /> : <Copy size={13} />}
                  {copiedLan ? 'Kopyalandı' : 'Kopyala'}
                </button>
              </div>
            )}
          </div>

          <div className="glass-panel" style={{ borderRadius: 24, padding: 24, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 12 }}>
            <div style={{ fontWeight: 700, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Tv size={18} style={{ color: 'var(--accent)' }} />
              Kod veya Davet Linki ile Katıl
            </div>
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
              Sana gönderilen oda kodunu (ör. <strong>YHX4K9P</strong>) veya tam davet linkini yapıştır.
            </p>
            <form onSubmit={handleJoinSubmit} style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                placeholder="Oda kodu veya link yapıştır..."
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                Katıl <ArrowRight size={16} />
              </button>
            </form>
            {joinError && (
              <div style={{ color: 'var(--danger)', fontSize: '0.84rem', fontWeight: 600 }}>{joinError}</div>
            )}
          </div>
        </section>

        <section>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h2 style={{ margin: 0, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={18} style={{ color: 'var(--accent)' }} />
              Herkese Açık Odalar
            </h2>
            <button type="button" className="btn btn-secondary" onClick={fetchPublicRooms} style={{ minHeight: 34, padding: '0 12px', fontSize: '0.82rem' }}>
              <RefreshCw size={14} /> Yenile
            </button>
          </div>

          {loadingRooms ? (
            <div style={{ color: 'var(--text-muted)', padding: 24 }}>Odalar yükleniyor...</div>
          ) : publicRooms.length === 0 ? (
            <div className="glass-panel" style={{ borderRadius: 20, padding: 28, textAlign: 'center', color: 'var(--text-secondary)' }}>
              Henüz herkese açık oda yok. İlk odayı yukarıdan sen oluştur!
            </div>
          ) : (
            <div className="rooms-grid">
              {publicRooms.map((room) => {
                const { text, Icon } = modeLabel(room.activeMode);
                return (
                  <div
                    key={room.id}
                    className="glass-panel"
                    style={{ borderRadius: 20, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: '1.02rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {room.title}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 2 }}>
                          Kod: <strong>{room.code}</strong>
                        </div>
                      </div>
                      <span className={`badge ${room.onlineCount > 0 ? 'badge-live' : ''}`}>
                        {room.onlineCount}/{room.maxUsers}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <img
                          src={resolveMediaUrl(room.host?.avatarUrl)}
                          alt={room.host?.displayName}
                          style={{ width: 26, height: 26, borderRadius: '50%', objectFit: 'cover' }}
                        />
                        <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                          {room.host?.displayName}
                        </span>
                      </div>

                      <div style={{ display: 'flex', gap: 6 }}>
                        <span className="badge">
                          <Icon size={12} /> {text}
                        </span>
                        {room.requiresPasscode && (
                          <span className="badge">
                            <Lock size={12} /> Şifreli
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: '100%' }}
                      onClick={() => handleRoomCardClick(room)}
                    >
                      Odaya Gir <ArrowRight size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ margin: '0 0 16px', fontSize: '1.2rem' }}>Yeni İzleme Odası Oluştur</h2>
            <form onSubmit={handleCreateRoom} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                  Oda Adı
                </label>
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                  Görünürlük
                </label>
                <div className="sidebar-tabs" style={{ background: 'var(--bg-input)', borderRadius: 14, borderBottom: 'none' }}>
                  <button
                    type="button"
                    className={`sidebar-tab ${isPublic ? 'active' : ''}`}
                    onClick={() => setIsPublic(true)}
                  >
                    <Globe size={15} /> Herkese Açık
                  </button>
                  <button
                    type="button"
                    className={`sidebar-tab ${!isPublic ? 'active' : ''}`}
                    onClick={() => setIsPublic(false)}
                  >
                    <Lock size={15} /> Sadece Kod/Link
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                    Kişi Limiti
                  </label>
                  <select className="input" value={maxUsers} onChange={(e) => setMaxUsers(Number(e.target.value))}>
                    {[2, 3, 4, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        {n} Kişi {n === 2 ? '(Önerilen)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                    Oda Şifresi (İsteğe bağlı)
                  </label>
                  <input
                    className="input"
                    type="password"
                    placeholder="Boş = şifresiz"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                  />
                </div>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.88rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={allowGuestControls}
                  onChange={(e) => setAllowGuestControls(e.target.checked)}
                />
                <span>Misafirler de video/ekran kontrol edebilsin</span>
              </label>

              <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setShowCreate(false)}>
                  Vazgeç
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={creating}>
                  {creating ? 'Oluşturuluyor...' : 'Odayı Başlat'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {passcodePromptRoom && (
        <div className="modal-backdrop" onClick={() => setPasscodePromptRoom(null)}>
          <div className="modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 8px' }}>{passcodePromptRoom.title}</h3>
            <p style={{ margin: '0 0 14px', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
              Bu odaya girmek için oda şifresini girin.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const code = passcodePromptRoom.code;
                setPasscodePromptRoom(null);
                onJoinRoom(code, roomPassInput);
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <input
                className="input"
                type="password"
                placeholder="Oda şifresi..."
                value={roomPassInput}
                onChange={(e) => setRoomPassInput(e.target.value)}
                autoFocus
                required
              />
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setPasscodePromptRoom(null)}>
                  İptal
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                  Giriş Yap
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
