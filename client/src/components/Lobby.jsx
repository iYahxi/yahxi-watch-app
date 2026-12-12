import { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Users,
  Lock,
  Globe,
  ArrowRight,
  RefreshCw,
  Tv,
  Monitor,
  Youtube,
  Film,
  Copy,
  Check,
  Smartphone,
  Home,
  User,
  Sparkles,
  ShieldCheck,
  LogOut,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import ThemeSwitcher from './ThemeSwitcher';
import FriendsPanel from './FriendsPanel';

export default function Lobby({
  user,
  socket,
  theme,
  onThemeChange,
  onOpenFriends,
  friendBadgeCount,
  onBadgeCount,
  onOpenProfile,
  onLogout,
  onJoinRoom,
}) {
  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'create' | 'friends'
  const [publicRooms, setPublicRooms] = useState([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');
  const joinInputRef = useRef(null);

  // Room Studio state
  const [title, setTitle] = useState(`${user.displayName} Sinema Odası`);
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [maxUsers, setMaxUsers] = useState(2);
  const [passcode, setPasscode] = useState('');
  const [allowGuestControls, setAllowGuestControls] = useState(true);
  const [initialMode, setInitialMode] = useState('screen');
  const [creating, setCreating] = useState(false);

  const [passcodePromptRoom, setPasscodePromptRoom] = useState(null);
  const [roomPassInput, setRoomPassInput] = useState('');
  const [lanUrls, setLanUrls] = useState([]);
  const [copiedLan, setCopiedLan] = useState(false);

  const isCloudMode =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'https:' || Boolean(import.meta.env.VITE_SERVER_URL));

  async function fetchPublicRooms(silent = false) {
    if (!silent) setLoadingRooms(true);
    try {
      const res = await apiFetch('/api/rooms/public');
      setPublicRooms(res.rooms || []);
    } catch {
    } finally {
      if (!silent) setLoadingRooms(false);
    }
  }

  useEffect(() => {
    fetchPublicRooms(false);
    if (!isCloudMode) {
      apiFetch('/api/health')
        .then((res) => setLanUrls(res.lanUrls || []))
        .catch(() => {});
    }
    const timer = setInterval(() => fetchPublicRooms(true), 10000);
    return () => clearInterval(timer);
  }, [isCloudMode]);

  useEffect(() => {
    if (!socket) return undefined;
    const onPublicUpdated = () => fetchPublicRooms(true);
    socket.on('rooms:public-updated', onPublicUpdated);
    return () => socket.off('rooms:public-updated', onPublicUpdated);
  }, [socket]);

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
    e?.preventDefault();
    setCreating(true);
    setJoinError('');
    try {
      const res = await apiFetch('/api/rooms', {
        method: 'POST',
        body: {
          title: title.trim() || `${user.displayName} Odası`,
          description: description.trim().slice(0, 240),
          isPublic,
          maxUsers: Number(maxUsers),
          passcode: passcode.trim(),
          allowGuestControls,
          initialMode,
        },
      });
      onJoinRoom(res.room.code, passcode.trim());
    } catch (err) {
      setJoinError(err.message);
    } finally {
      setCreating(false);
    }
  }

  function modeMeta(mode) {
    if (mode === 'youtube') return { text: 'YouTube', Icon: Youtube };
    if (mode === 'video') return { text: 'Film / Video', Icon: Film };
    return { text: 'Ekran Paylaşımı', Icon: Monitor };
  }

  return (
    <div className="desktop-shell">
      {/* Desktop Left Navigation Rail */}
      <aside className="left-rail">
        <div className="brand" style={{ padding: '4px 6px 10px' }}>
          <img src="/assets/logo.jpg" alt="Yahxi Watch" style={{ width: 44, height: 44, borderRadius: 13 }} />
          <div>
            <div style={{ fontSize: '1.12rem', fontWeight: 800 }}>Yahxi Watch</div>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontWeight: 600 }}>Birlikte İzle</div>
          </div>
        </div>

        <nav className="rail-nav">
          <button
            type="button"
            className={`rail-nav-btn ${activeTab === 'home' ? 'active' : ''}`}
            onClick={() => setActiveTab('home')}
          >
            <Home size={19} /> Ana Sayfa
          </button>
          <button
            type="button"
            className={`rail-nav-btn ${activeTab === 'create' ? 'active' : ''}`}
            onClick={() => setActiveTab('create')}
          >
            <Plus size={19} /> Oda Oluştur
          </button>
          <button
            type="button"
            className={`rail-nav-btn ${activeTab === 'friends' ? 'active' : ''}`}
            onClick={() => {
              if (window.innerWidth >= 1280) {
                onOpenFriends();
              } else {
                setActiveTab('friends');
              }
            }}
          >
            <Users size={19} />
            <span style={{ flex: 1 }}>Arkadaşlar</span>
            {friendBadgeCount > 0 && (
              <span className="badge badge-live" style={{ padding: '2px 8px' }}>
                {friendBadgeCount}
              </span>
            )}
          </button>
        </nav>

        <div className="rail-footer">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)' }}>TEMA</span>
            <ThemeSwitcher theme={theme} onChange={onThemeChange} />
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="rail-profile-btn" style={{ flex: 1 }} onClick={onOpenProfile}>
              <img
                src={resolveMediaUrl(user.avatarUrl)}
                alt={user.displayName}
                style={{ width: 42, height: 42, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--accent)' }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.94rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user.displayName}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>@{user.username}</div>
              </div>
            </button>
            <button
              type="button"
              className="btn btn-danger btn-icon"
              onClick={onLogout}
              title="Çıkış Yap / Hesap Değiştir"
              style={{ height: 'auto', minHeight: 48 }}
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="mobile-topbar">
        <div className="brand">
          <img src="/assets/logo.jpg" alt="Yahxi Watch" />
          <span>Yahxi Watch</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ThemeSwitcher theme={theme} onChange={onThemeChange} compact />
          <button type="button" className="btn btn-secondary btn-icon" onClick={onOpenProfile} title="Profil">
            <img
              src={resolveMediaUrl(user.avatarUrl)}
              alt={user.displayName}
              style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }}
            />
          </button>
          <button type="button" className="btn btn-danger btn-icon" onClick={onLogout} title="Çıkış Yap">
            <LogOut size={17} />
          </button>
        </div>
      </header>

      {/* Main Scrollable Canvas */}
      <main className="main-canvas">
        <div key={activeTab} className="tab-panel-anim" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
        {activeTab === 'home' && (
          <>
            {/* Clean Cinema Hero Banner */}
            <section className="hero-banner">
              <img src="/assets/splash-desktop.jpg" alt="Yahxi Cinema" className="hero-banner-bg" />
              <div className="hero-banner-scrim" />
              <div className="hero-banner-content">
                <h1 style={{ margin: 0, fontSize: 'clamp(1.55rem, 2.8vw, 2.2rem)', lineHeight: 1.15 }}>
                  Hoş geldin, {user.displayName}!
                </h1>
                <p style={{ margin: 0, color: 'rgba(255,255,255,0.84)', fontSize: '0.98rem', lineHeight: 1.5, maxWidth: 520 }}>
                  Ekranını paylaş, YouTube veya film aç, arkadaşlarınla birlikte izle.
                </p>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 4 }}>
                  <button type="button" className="btn btn-primary btn-lg" onClick={() => setActiveTab('create')}>
                    <Plus size={20} /> Yeni Oda Oluştur
                  </button>
                </div>
              </div>
            </section>

            {/* Clean Single-Row Join Room Bar (Desktop & Mobile) */}
            <section className="glass-panel lobby-join-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: '0.96rem' }}>
                <Tv size={18} style={{ color: 'var(--accent)' }} />
                <span>Odaya Katıl</span>
              </div>
              <form onSubmit={handleJoinSubmit} className="lobby-join-form">
                <input
                  ref={joinInputRef}
                  className="input"
                  style={{ flex: '1 1 220px', minWidth: 0 }}
                  placeholder="Davet kodu (ör. YHX4K9P) veya link yapıştır..."
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                />
                <button type="submit" className="btn btn-primary" style={{ minHeight: 46, padding: '0 22px' }}>
                  Katıl <ArrowRight size={17} />
                </button>
              </form>
              {joinError && <div style={{ color: 'var(--danger)', fontSize: '0.86rem', fontWeight: 600 }}>{joinError}</div>}
            </section>

            {!isCloudMode && lanUrls.length > 0 && (
              <section
                className="glass-panel"
                style={{
                  borderRadius: 18,
                  padding: '12px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.9rem' }}>
                  <Smartphone size={18} style={{ color: 'var(--accent)' }} />
                  <span>
                    Yerel Ağ (Mobil) Adresi: <strong>{lanUrls[0]}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(lanUrls[0]);
                    setCopiedLan(true);
                    setTimeout(() => setCopiedLan(false), 1800);
                  }}
                >
                  {copiedLan ? <Check size={14} /> : <Copy size={14} />}
                  {copiedLan ? 'Kopyalandı' : 'Kopyala'}
                </button>
              </section>
            )}

            {/* Public Rooms Grid */}
            <section>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: '1.18rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Globe size={19} style={{ color: 'var(--accent)' }} />
                  Herkese Açık Odalar
                </h2>
                <button type="button" className="btn btn-secondary btn-sm" onClick={fetchPublicRooms}>
                  <RefreshCw size={15} /> Yenile
                </button>
              </div>

              {loadingRooms ? (
                <div style={{ color: 'var(--text-muted)', padding: 24 }}>Odalar yükleniyor...</div>
              ) : publicRooms.length === 0 ? (
                <div
                  className="glass-panel"
                  style={{
                    borderRadius: 22,
                    padding: 32,
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 14,
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>Şu an herkese açık oda yok</div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
                    İlk odayı sen açıp arkadaşlarını davet koduyla çağırabilirsin!
                  </div>
                  <button type="button" className="btn btn-primary" onClick={() => setActiveTab('create')}>
                    <Plus size={18} /> Oda Oluştur
                  </button>
                </div>
              ) : (
                <div className="rooms-grid">
                  {publicRooms.map((room) => {
                    const { text, Icon } = modeMeta(room.activeMode);
                    return (
                      <div key={room.id} className="glass-panel room-card">
                        <div className="room-card-banner">
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 800,
                                fontSize: '1.08rem',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {room.title}
                            </div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                              Kod: <strong>{room.code}</strong>
                            </div>
                          </div>
                          <span className={`badge ${room.onlineCount > 0 ? 'badge-live' : ''}`} style={{ fontSize: '0.82rem', padding: '6px 12px' }}>
                            {room.onlineCount}/{room.maxUsers} Kişi
                          </span>
                        </div>

                        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {room.description && (
                            <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                              {room.description}
                            </div>
                          )}
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <img
                                src={resolveMediaUrl(room.host?.avatarUrl)}
                                alt={room.host?.displayName}
                                style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }}
                              />
                              <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                                {room.host?.displayName}
                              </span>
                            </div>

                            <div style={{ display: 'flex', gap: 6 }}>
                              <span className="badge">
                                <Icon size={13} /> {text}
                              </span>
                              {room.requiresPasscode && (
                                <span className="badge">
                                  <Lock size={13} /> Şifreli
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
                            Odaya Gir <ArrowRight size={17} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {activeTab === 'create' && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div>
              <h1 style={{ margin: '0 0 6px', fontSize: '1.6rem' }}>Yeni İzleme Odası Oluştur</h1>
              <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                Odanı özelleştir, kaç kişi katılacağını seç ve davet kodu veya linkiyle arkadaşlarını çağır.
              </p>
            </div>

            <div className="create-studio-grid">
              <form
                onSubmit={handleCreateRoom}
                className="glass-panel"
                style={{ borderRadius: 24, padding: 24, display: 'flex', flexDirection: 'column', gap: 18 }}
              >
                <div>
                  <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 700, marginBottom: 8 }}>
                    Oda Adı
                  </label>
                  <input
                    className="input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Örn: Hafta Sonu Film Gecesi"
                    required
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 700, marginBottom: 8 }}>
                    Oda Açıklaması (İsteğe bağlı)
                  </label>
                  <textarea
                    className="input"
                    rows={2}
                    maxLength={240}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Örn: Bu akşam Matrix izliyoruz, mikrofonlar açık!"
                    style={{ resize: 'vertical', minHeight: 74 }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 700, marginBottom: 8 }}>
                    Görünürlük
                  </label>
                  <div className="option-cards-2">
                    <button
                      type="button"
                      className={`option-card ${isPublic ? 'active' : ''}`}
                      onClick={() => setIsPublic(true)}
                    >
                      <Globe size={20} style={{ color: 'var(--accent)' }} />
                      <div>
                        <div>Herkese Açık</div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 500 }}>
                          Lobi listesinde görünür
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      className={`option-card ${!isPublic ? 'active' : ''}`}
                      onClick={() => setIsPublic(false)}
                    >
                      <Lock size={20} style={{ color: 'var(--accent)' }} />
                      <div>
                        <div>Özel Oda</div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 500 }}>
                          Sadece kod veya linkle
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 700, marginBottom: 8 }}>
                    Başlangıç Modu
                  </label>
                  <div className="option-cards-3">
                    {[
                      { id: 'screen', label: 'Ekran Paylaşımı', Icon: Monitor },
                      { id: 'youtube', label: 'YouTube', Icon: Youtube },
                      { id: 'video', label: 'Film / Video', Icon: Film },
                    ].map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        className={`option-card ${initialMode === id ? 'active' : ''}`}
                        onClick={() => setInitialMode(id)}
                      >
                        <Icon size={18} style={{ color: 'var(--accent)' }} />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 700, marginBottom: 8 }}>
                    Kişi Kapasitesi
                  </label>
                  <div className="capacity-pills">
                    {[2, 3, 4, 6, 8].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`capacity-pill ${maxUsers === n ? 'active' : ''}`}
                        onClick={() => setMaxUsers(n)}
                      >
                        {n} Kişi
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.88rem', fontWeight: 700, marginBottom: 8 }}>
                    Oda Şifresi (İsteğe bağlı)
                  </label>
                  <input
                    className="input"
                    type="password"
                    placeholder="Boş bırakırsan şifresiz açılır"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                  />
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.92rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={allowGuestControls}
                    onChange={(e) => setAllowGuestControls(e.target.checked)}
                  />
                  <span>Misafirler de video ve ekran paylaşımını kontrol edebilsin</span>
                </label>

                {joinError && (
                  <div style={{ color: 'var(--danger)', fontSize: '0.88rem', fontWeight: 600 }}>{joinError}</div>
                )}

                <button type="submit" className="btn btn-primary btn-lg" disabled={creating} style={{ width: '100%' }}>
                  <Plus size={20} /> {creating ? 'Oda Başlatılıyor...' : 'Odayı Başlat ve Gir'}
                </button>
              </form>

              {/* Live Room Preview Card */}
              <div className="glass-panel" style={{ borderRadius: 24, padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--accent)', letterSpacing: 0.8 }}>
                  CANLI ODA ÖNİZLEMESİ
                </div>
                <div className="room-card" style={{ border: '1px solid var(--border-subtle)', background: 'var(--bg-card)' }}>
                  <div className="room-card-banner">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: '1.08rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {title || `${user.displayName} Odası`}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                        {isPublic ? 'Herkese Açık Oda' : 'Özel Kodlu Oda'}
                      </div>
                      {description && (
                        <div style={{ fontSize: '0.84rem', color: 'var(--text-primary)', marginTop: 6 }}>
                          {description}
                        </div>
                      )}
                    </div>
                    <span className="badge badge-accent">1/{maxUsers} Kişi</span>
                  </div>
                  <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <img
                        src={resolveMediaUrl(user.avatarUrl)}
                        alt={user.displayName}
                        style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }}
                      />
                      <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>{user.displayName} (Yönetici)</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge">{modeMeta(initialMode).text}</span>
                      {passcode && (
                        <span className="badge">
                          <Lock size={12} /> Şifreli
                        </span>
                      )}
                      <span className="badge">
                        <ShieldCheck size={12} /> {allowGuestControls ? 'Ortak Kontrol' : 'Sadece Yönetici'}
                      </span>
                    </div>
                  </div>
                </div>
                <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Oda açıldığında sana özel <strong>Davet Kodu</strong> ve doğrudan tıklanabilir <strong>Davet Linki</strong> otomatik oluşturulur.
                </div>
              </div>
            </div>
          </section>
        )}

        {activeTab === 'friends' && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Arkadaşlar &amp; İstekler</h1>
            <div className="glass-panel" style={{ borderRadius: 22, padding: 18 }}>
              <FriendsPanel
                socket={socket}
                onJoinRoomCode={(code) => onJoinRoom(code, '')}
                onBadgeCount={onBadgeCount}
              />
            </div>
          </section>
        )}
        </div>
      </main>

      {/* Desktop Right Friends Rail */}
      <aside className="right-rail">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={18} style={{ color: 'var(--accent)' }} /> Arkadaşlar
          </h2>
          {friendBadgeCount > 0 && <span className="badge badge-live">{friendBadgeCount} İstek</span>}
        </div>
        <FriendsPanel
          socket={socket}
          onJoinRoomCode={(code) => onJoinRoom(code, '')}
          onBadgeCount={onBadgeCount}
        />
      </aside>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Alt Menü">
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'home' ? 'active' : ''}`}
          onClick={() => setActiveTab('home')}
        >
          <Home size={20} />
          <span>Ana Sayfa</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'create' ? 'active' : ''}`}
          onClick={() => setActiveTab('create')}
        >
          <Plus size={20} />
          <span>Oda Aç</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'friends' ? 'active' : ''}`}
          onClick={() => setActiveTab('friends')}
        >
          <Users size={20} />
          <span>Arkadaşlar</span>
          {friendBadgeCount > 0 && (
            <span
              style={{
                position: 'absolute',
                top: 4,
                right: 18,
                minWidth: 18,
                height: 18,
                padding: '0 5px',
                borderRadius: 999,
                background: 'var(--danger)',
                color: '#fff',
                fontSize: '0.7rem',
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
        <button type="button" className="mobile-nav-btn" onClick={onOpenProfile}>
          <User size={20} />
          <span>Profil</span>
        </button>
      </nav>

      {passcodePromptRoom && (
        <div className="modal-backdrop" onClick={() => setPasscodePromptRoom(null)}>
          <div className="modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 8px' }}>{passcodePromptRoom.title}</h3>
            <p style={{ margin: '0 0 14px', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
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
