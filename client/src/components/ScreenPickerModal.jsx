import { useEffect, useState } from 'react';
import { Monitor, AppWindow, RefreshCw, X, Play, Copy, Check, Cpu, AlertTriangle } from 'lucide-react';
import { SCREEN_PRESETS } from '../lib/webrtc';

export default function ScreenPickerModal({
  screenPreset,
  onScreenPresetChange,
  includeSystemAudio,
  onIncludeSystemAudioChange,
  contentHint,
  onContentHintChange,
  onConfirm,
  onClose,
}) {
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('screen'); // 'screen' | 'window'
  const [selectedId, setSelectedId] = useState('');
  const [showDrmHelp, setShowDrmHelp] = useState(false);
  const [disableHwAccel, setDisableHwAccel] = useState(false);
  const [copiedChrome, setCopiedChrome] = useState(false);

  async function loadSources() {
    setLoading(true);
    try {
      const list = await window.yahxiDesktop.getScreenSources();
      setSources(list || []);
      const firstMatch =
        list.find((s) => s.kind === tab) || list[0];
      if (firstMatch) setSelectedId(firstMatch.id);
    } catch {
      setSources([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSources();
    window.yahxiDesktop?.getSettings?.().then((s) => {
      setDisableHwAccel(Boolean(s?.disableHardwareAcceleration));
    }).catch(() => {});
  }, []);

  const filtered = sources.filter((s) => s.kind === tab);
  const activeSource = sources.find((s) => s.id === selectedId) || filtered[0] || sources[0];

  async function toggleDesktopHwAccel() {
    const next = !disableHwAccel;
    setDisableHwAccel(next);
    await window.yahxiDesktop?.setSettings?.({
      disableHardwareAcceleration: next,
      relaunch: true,
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card glass-panel"
        style={{ maxWidth: 760 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: '1.22rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Monitor size={20} style={{ color: 'var(--accent)' }} />
            Paylaşılacak Ekran veya Pencereyi Seç
          </h2>
          <button type="button" className="btn btn-secondary btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Tabs & Refresh */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
          <div className="option-cards-2" style={{ flex: 1, minWidth: 260 }}>
            <button
              type="button"
              className={`option-card ${tab === 'screen' ? 'active' : ''}`}
              onClick={() => {
                setTab('screen');
                const first = sources.find((s) => s.kind === 'screen');
                if (first) setSelectedId(first.id);
              }}
            >
              <Monitor size={18} style={{ color: 'var(--accent)' }} />
              <span>Ekranlar ({sources.filter((s) => s.kind === 'screen').length})</span>
            </button>
            <button
              type="button"
              className={`option-card ${tab === 'window' ? 'active' : ''}`}
              onClick={() => {
                setTab('window');
                const first = sources.find((s) => s.kind === 'window');
                if (first) setSelectedId(first.id);
              }}
            >
              <AppWindow size={18} style={{ color: 'var(--accent)' }} />
              <span>Pencereler ({sources.filter((s) => s.kind === 'window').length})</span>
            </button>
          </div>

          <button type="button" className="btn btn-secondary btn-sm" onClick={loadSources}>
            <RefreshCw size={14} /> Yenile
          </button>
        </div>

        {/* Source Thumbnail Grid */}
        {loading ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
            Ekran ve pencereler taranıyor...
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
            Bu kategoride açık kaynak bulunamadı.
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
              gap: 12,
              maxHeight: 300,
              overflowY: 'auto',
              padding: 2,
              marginBottom: 16,
            }}
          >
            {filtered.map((src) => {
              const isSelected = activeSource?.id === src.id;
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => setSelectedId(src.id)}
                  style={{
                    padding: 8,
                    borderRadius: 14,
                    background: isSelected ? 'var(--accent-glow)' : 'var(--bg-card)',
                    border: `2px solid ${isSelected ? 'var(--accent)' : 'var(--border-subtle)'}`,
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <img
                    src={src.thumbnail}
                    alt={src.name}
                    style={{
                      width: '100%',
                      aspectRatio: '16 / 9',
                      objectFit: 'cover',
                      borderRadius: 9,
                      background: '#050811',
                    }}
                  />
                  <div
                    style={{
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      width: '100%',
                    }}
                    title={src.name}
                  >
                    {src.name}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Quality & Audio Bar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            padding: 12,
            borderRadius: 16,
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            marginBottom: 12,
          }}
        >
          <select
            className="input"
            style={{ width: 'auto', minHeight: 40, padding: '6px 12px', flex: 1, minWidth: 180 }}
            value={screenPreset}
            onChange={(e) => onScreenPresetChange(e.target.value)}
          >
            {Object.entries(SCREEN_PRESETS).map(([key, cfg]) => (
              <option key={key} value={key}>
                {cfg.label}
              </option>
            ))}
          </select>

          <select
            className="input"
            style={{ width: 'auto', minHeight: 40, padding: '6px 12px' }}
            value={contentHint}
            onChange={(e) => onContentHintChange(e.target.value)}
          >
            <option value="motion">Film / Akıcı Video</option>
            <option value="detail">Keskin Ekran / Metin</option>
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: '0.88rem', fontWeight: 600, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeSystemAudio}
              onChange={(e) => onIncludeSystemAudioChange(e.target.checked)}
            />
            Sistem Sesi
          </label>
        </div>

        {/* Black Screen / DRM & Hardware Acceleration Help */}
        <div style={{ marginBottom: 16 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ width: '100%', justifyContent: 'space-between' }}
            onClick={() => setShowDrmHelp((v) => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <AlertTriangle size={15} style={{ color: 'var(--warning)' }} />
              Netflix / Film Siyah Ekran Çözümü &amp; Grafik Hızlandırma Ayarı
            </span>
            <span>{showDrmHelp ? 'Gizle' : 'Göster'}</span>
          </button>

          {showDrmHelp && (
            <div
              style={{
                marginTop: 10,
                padding: 14,
                borderRadius: 16,
                background: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                fontSize: '0.85rem',
                lineHeight: 1.5,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Cpu size={15} style={{ color: 'var(--accent)' }} />
                    Yahxi Watch Donanım Hızlandırma
                  </div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                    {disableHwAccel
                      ? 'Şu an kapalı (yazılım işleme aktif).'
                      : 'Şu an açık. Siyah ekran veya GPU çakışması yaşarsan kapatıp uygulamayı yeniden başlatabilirsin.'}
                  </div>
                </div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={toggleDesktopHwAccel}>
                  {disableHwAccel ? 'Hızlandırmayı Aç & Yeniden Başlat' : 'Kapat & Yeniden Başlat'}
                </button>
              </div>

              <hr style={{ border: 'none', borderTop: '1px solid var(--border-subtle)', margin: '2px 0' }} />

              <div>
                <strong>Netflix / Disney+ tarayıcıda siyah görünüyorsa:</strong> Tarayıcının (Chrome / Opera) grafik hızlandırmasını kapatman gerekir:
                <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <code style={{ padding: '4px 8px', borderRadius: 8, background: 'var(--bg-input)' }}>
                    chrome://settings/system
                  </code>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      navigator.clipboard?.writeText('chrome://settings/system');
                      setCopiedChrome(true);
                      setTimeout(() => setCopiedChrome(false), 1800);
                    }}
                  >
                    {copiedChrome ? <Check size={13} /> : <Copy size={13} />}
                    {copiedChrome ? 'Kopyalandı' : 'Adresi Kopyala'}
                  </button>
                </div>
                <div style={{ marginTop: 4, color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                  Chrome&apos;da bu adresi açıp <strong>&quot;Kullanılabilir olduğunda grafik hızlandırmayı kullan&quot;</strong> seçeneğini kapat ve Chrome&apos;u yeniden başlat.
                </div>
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={onClose}>
            İptal
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 2 }}
            disabled={!activeSource}
            onClick={() => activeSource && onConfirm(activeSource.id)}
          >
            <Play size={17} /> Seçili Kaynağı Paylaş
          </button>
        </div>
      </div>
    </div>
  );
}
