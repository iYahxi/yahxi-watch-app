import { useState } from 'react';
import { X, RefreshCw, Save, ShieldCheck } from 'lucide-react';

export default function RoomSettingsModal({ room, bannedUsers, socket, onClose }) {
  const [title, setTitle] = useState(room.title);
  const [description, setDescription] = useState(room.description || '');
  const [isPublic, setIsPublic] = useState(room.isPublic);
  const [maxUsers, setMaxUsers] = useState(room.maxUsers);
  const [allowGuestControls, setAllowGuestControls] = useState(room.allowGuestControls);

  function saveSettings(e) {
    e.preventDefault();
    socket.emit('mod:update-room', {
      title: title.trim() || room.title,
      description: description.trim().slice(0, 240),
      isPublic,
      maxUsers: Number(maxUsers),
      allowGuestControls,
    });
    onClose();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} style={{ color: 'var(--accent)' }} /> Oda Yönetici Ayarları
          </h2>
          <button type="button" className="btn btn-secondary btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={saveSettings} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
              Oda Adı
            </label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
              Oda Açıklaması
            </label>
            <textarea
              className="input"
              rows={2}
              maxLength={240}
              placeholder="Örn: Bu akşam Matrix izliyoruz..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              style={{ resize: 'vertical', minHeight: 72 }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                Görünürlük
              </label>
              <select
                className="input"
                value={isPublic ? 'public' : 'private'}
                onChange={(e) => setIsPublic(e.target.value === 'public')}
              >
                <option value="public">Herkese Açık</option>
                <option value="private">Özel (Kod/Link)</option>
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                Kişi Limiti
              </label>
              <select className="input" value={maxUsers} onChange={(e) => setMaxUsers(Number(e.target.value))}>
                {[2, 3, 4, 6, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} Kişi
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.88rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={allowGuestControls}
              onChange={(e) => setAllowGuestControls(e.target.checked)}
            />
            <span>Tüm misafirler medya/ekran kontrol edebilsin</span>
          </label>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderRadius: 14, background: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
            <div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Mevcut Davet Kodu</div>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', letterSpacing: 1 }}>{room.code}</div>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 34, fontSize: '0.82rem' }}
              onClick={() => socket.emit('mod:regenerate-code')}
            >
              <RefreshCw size={14} /> Kodu Yenile
            </button>
          </div>

          {bannedUsers.length > 0 && (
            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>
                YASAKLI KULLANICILAR
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {bannedUsers.map((b) => (
                  <div
                    key={b.userId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '8px 10px',
                      borderRadius: 12,
                      background: 'var(--bg-card)',
                    }}
                  >
                    <span style={{ fontSize: '0.86rem' }}>
                      {b.displayName} (@{b.username})
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ minHeight: 30, padding: '0 10px', fontSize: '0.76rem' }}
                      onClick={() => socket.emit('mod:unban', { targetUserId: b.userId })}
                    >
                      Yasağı Kaldır
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button type="submit" className="btn btn-primary">
            <Save size={16} /> Ayarları Kaydet
          </button>
        </form>
      </div>
    </div>
  );
}
