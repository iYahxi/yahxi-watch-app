import { useEffect, useState } from 'react';
import { LogIn, UserPlus, Tv, Server } from 'lucide-react';
import { apiFetch, setToken, getServerBaseUrl, isServedFromRemoteHost } from '../lib/api';
import ThemeSwitcher from './ThemeSwitcher';

export default function AuthScreen({ theme, onThemeChange, onAuthenticated, pendingRoomCode }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const hasBakedServer = Boolean(import.meta.env.VITE_SERVER_URL) || isServedFromRemoteHost();
  const isNative = typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.());
  const [serverUrl, setServerUrl] = useState(() => getServerBaseUrl());
  const [showServerBox, setShowServerBox] = useState(() =>
    !hasBakedServer && typeof window !== 'undefined' ? Boolean(window.Capacitor?.isNativePlatform?.()) : false
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= 960);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 960);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const cleanedServer = serverUrl.trim().replace(/\/+$/, '');
      if (!hasBakedServer && isNative && !cleanedServer) {
        throw new Error('APK üzerinden bağlanmak için PC sunucu adresini girmelisiniz (örn: http://192.168.1.42:3001).');
      }
      if (!hasBakedServer && cleanedServer) {
        localStorage.setItem('yahxi_server_url', cleanedServer);
      } else if (!hasBakedServer) {
        localStorage.removeItem('yahxi_server_url');
      }

      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        mode === 'register'
          ? { username: username.trim(), password, displayName: displayName.trim() || username.trim() }
          : { username: username.trim(), password };

      const data = await apiFetch(endpoint, { method: 'POST', body });
      setToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-hero">
        <img
          src={isMobile ? '/assets/splash-mobile.jpg' : '/assets/splash-desktop.jpg'}
          alt="Yahxi Watch"
          className="auth-hero-img"
        />
        <div className="auth-hero-scrim" />
        <div className="auth-hero-content">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <img
              src="/assets/logo.jpg"
              alt="Yahxi Watch Logo"
              style={{ width: 52, height: 52, borderRadius: 14, objectFit: 'cover' }}
            />
            <span className="badge badge-accent">Sınırsız FPS &amp; Çözünürlük</span>
          </div>
          <h1>Birlikte İzle, Anında Paylaş.</h1>
          <p>
            Arkadaşlarınla düşük gecikmeli P2P ekran paylaşımı yap, YouTube veya kendi filmlerini
            senkronize izle, sesli konuş ve sohbet et. Masaüstü ve mobil tam uyumlu.
          </p>
        </div>
      </div>

      <div className="auth-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <div className="brand">
            <img src="/assets/logo.jpg" alt="Yahxi" />
            <span>Yahxi Watch</span>
          </div>
          <ThemeSwitcher theme={theme} onChange={onThemeChange} />
        </div>

        <div className="auth-card glass-panel">
          {pendingRoomCode && (
            <div
              className="badge badge-accent"
              style={{ width: '100%', justifyContent: 'center', padding: '8px 12px', marginBottom: 14, borderRadius: 12 }}
            >
              <Tv size={15} />
              <span>Giriş sonrası oda açılacak: {pendingRoomCode}</span>
            </div>
          )}

          <div className="sidebar-tabs" style={{ marginBottom: 18, borderBottom: 'none', padding: 4, background: 'var(--bg-input)', borderRadius: 14 }}>
            <button
              type="button"
              className={`sidebar-tab ${mode === 'login' ? 'active' : ''}`}
              onClick={() => { setMode('login'); setError(''); }}
            >
              <LogIn size={16} />
              Giriş Yap
            </button>
            <button
              type="button"
              className={`sidebar-tab ${mode === 'register' ? 'active' : ''}`}
              onClick={() => { setMode('register'); setError(''); }}
            >
              <UserPlus size={16} />
              Kayıt Ol
            </button>
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                Kullanıcı Adı
              </label>
              <input
                className="input"
                placeholder="örn: mertcan"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </div>

            {mode === 'register' && (
              <div>
                <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                  Görünen Ad
                </label>
                <input
                  className="input"
                  placeholder="Arkadaşlarının göreceği isim"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                Şifre
              </label>
              <input
                className="input"
                type="password"
                placeholder="En az 4 karakter"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                required
              />
            </div>

            {error && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: 'var(--danger-bg)',
                  color: 'var(--danger)',
                  fontSize: '0.86rem',
                  fontWeight: 600,
                }}
              >
                {error}
              </div>
            )}

            <button type="submit" className="btn btn-primary" disabled={loading} style={{ width: '100%' }}>
              {loading
                ? 'İşleniyor...'
                : mode === 'register'
                ? 'Hesap Oluştur ve Başla'
                : 'Oturum Aç'}
            </button>
          </form>

          {!hasBakedServer && (
            <div style={{ marginTop: 16, textAlign: 'center' }}>
              <button
                type="button"
                onClick={() => setShowServerBox((v) => !v)}
                style={{
                  fontSize: '0.78rem',
                  color: 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Server size={13} />
                Sunucu Adresi Ayarı (Mobil / APK için)
              </button>
              {showServerBox && (
                <div style={{ marginTop: 10, textAlign: 'left' }}>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginBottom: 6 }}>
                    {isNative
                      ? "PC'deki Yahxi Watch uygulamasında görünen Ağ (Mobil) adresini girin (örn: http://192.168.1.42:3001)."
                      : 'Mobil APK veya farklı bir sunucuya bağlanmak için adres girin:'}
                  </div>
                  <input
                    className="input"
                    placeholder="http://192.168.1.42:3001"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
