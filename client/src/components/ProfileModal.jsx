import { useEffect, useState } from 'react';
import { X, Camera, RotateCcw, LogOut, KeyRound, Save, Cpu } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import ThemeSwitcher from './ThemeSwitcher';

export default function ProfileModal({ user, theme, onThemeChange, onUserUpdated, onLogout, onClose }) {
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const isElectron = Boolean(typeof window !== 'undefined' && window.yahxiDesktop?.isElectron);
  const [disableHwAccel, setDisableHwAccel] = useState(false);

  useEffect(() => {
    if (isElectron && window.yahxiDesktop?.getSettings) {
      window.yahxiDesktop.getSettings().then((s) => {
        setDisableHwAccel(Boolean(s?.disableHardwareAcceleration));
      }).catch(() => {});
    }
  }, [isElectron]);

  async function saveProfile(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const data = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: { displayName, theme },
      });
      onUserUpdated(data.user);
      setMsg('Profil güncellendi.');
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAvatarUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErr('');
    try {
      const form = new FormData();
      form.append('avatar', file);
      const data = await apiFetch('/api/auth/avatar', { method: 'POST', body: form });
      onUserUpdated(data.user);
      setMsg('Profil fotoğrafı güncellendi.');
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function resetDefaultAvatar() {
    setBusy(true);
    setErr('');
    try {
      const data = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: { avatarUrl: '/assets/default-avatar.jpg' },
      });
      onUserUpdated(data.user);
      setMsg('Varsayılan avatar geri yüklendi.');
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      await apiFetch('/api/auth/password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setMsg('Şifre başarıyla değiştirildi.');
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
          <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Hesap &amp; Profil</h2>
          <button type="button" className="btn btn-secondary btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 20 }}>
          <img
            src={resolveMediaUrl(user.avatarUrl)}
            alt={user.displayName}
            style={{ width: 76, height: 76, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--accent)' }}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{user.displayName}</div>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>@{user.username}</div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <label className="btn btn-secondary" style={{ minHeight: 34, padding: '0 10px', fontSize: '0.8rem', cursor: 'pointer' }}>
                <Camera size={14} /> Fotoğraf Yükle
                <input type="file" accept="image/*" hidden onChange={handleAvatarUpload} />
              </label>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 34, padding: '0 10px', fontSize: '0.8rem' }}
                onClick={resetDefaultAvatar}
              >
                <RotateCcw size={14} /> Varsayılan
              </button>
            </div>
          </div>
        </div>

        <form onSubmit={saveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 18 }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: 5 }}>
              Görünen Ad
            </label>
            <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>Tema Seçimi</span>
            <ThemeSwitcher theme={theme} onChange={onThemeChange} />
          </div>

          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Save size={16} /> Profili Kaydet
          </button>
        </form>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border-subtle)', margin: '14px 0' }} />

        <form onSubmit={changePassword} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: '0.86rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <KeyRound size={15} /> Şifre Değiştir
          </div>
          <input
            className="input"
            type="password"
            placeholder="Mevcut şifre"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
          <input
            className="input"
            type="password"
            placeholder="Yeni şifre (en az 4 karakter)"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <button type="submit" className="btn btn-secondary" disabled={busy}>
            Şifreyi Güncelle
          </button>
        </form>

        {msg && <p style={{ color: 'var(--success)', fontWeight: 600, fontSize: '0.86rem', marginBottom: 0 }}>{msg}</p>}
        {err && <p style={{ color: 'var(--danger)', fontWeight: 600, fontSize: '0.86rem', marginBottom: 0 }}>{err}</p>}

        {isElectron && (
          <>
            <hr style={{ border: 'none', borderTop: '1px solid var(--border-subtle)', margin: '14px 0' }} />
            <div
              style={{
                padding: 12,
                borderRadius: 14,
                background: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Cpu size={15} style={{ color: 'var(--accent)' }} />
                  Masaüstü Grafik Hızlandırma
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {disableHwAccel ? 'Kapalı (Yazılım modu)' : 'Açık (Varsayılan)'}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  window.yahxiDesktop?.setSettings?.({
                    disableHardwareAcceleration: !disableHwAccel,
                    relaunch: true,
                  })
                }
              >
                {disableHwAccel ? 'Aç & Yeniden Başlat' : 'Kapat & Yeniden Başlat'}
              </button>
            </div>
          </>
        )}

        <button
          type="button"
          className="btn btn-danger"
          style={{ width: '100%', marginTop: 18 }}
          onClick={onLogout}
        >
          <LogOut size={16} /> Çıkış Yap
        </button>
      </div>
    </div>
  );
}
