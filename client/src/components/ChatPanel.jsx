import { useEffect, useRef, useState } from 'react';
import { Send, Image as ImageIcon, Smile, X } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';

const QUICK_EMOJIS = ['🍿', '😂', '❤️', '🔥', '😮', '👏', '🎬', '😭'];

export default function ChatPanel({ roomId, socket, messages, chatMuted, typingUsers }) {
  const [text, setText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState(null);
  const [error, setError] = useState('');

  const listRef = useRef(null);
  const typingTimerRef = useRef(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  function notifyTyping(isTyping) {
    socket?.emit('chat:typing', { isTyping });
  }

  function handleInputChange(e) {
    setText(e.target.value);
    notifyTyping(true);
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => notifyTyping(false), 1400);
  }

  function sendText(e) {
    e?.preventDefault();
    if (!text.trim() || chatMuted) return;
    setError('');
    socket.emit('chat:send', { type: 'text', content: text.trim() }, (ack) => {
      if (!ack?.ok) setError(ack?.error || 'Mesaj gönderilemedi.');
    });
    setText('');
    notifyTyping(false);
  }

  async function uploadAndSendFile(file) {
    if (!file || chatMuted) return;
    setUploading(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const uploaded = await apiFetch(`/api/rooms/${roomId}/upload`, {
        method: 'POST',
        body: form,
      });
      socket.emit(
        'chat:send',
        {
          type: uploaded.type,
          content: '',
          mediaUrl: uploaded.mediaUrl,
          mediaName: uploaded.mediaName,
          mediaMime: uploaded.mediaMime,
        },
        (ack) => {
          if (!ack?.ok) setError(ack?.error || 'Medya gönderilemedi.');
        }
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  function handlePaste(e) {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          uploadAndSendFile(file);
          return;
        }
      }
    }
  }

  function handleDrop(e) {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) uploadAndSendFile(file);
  }

  function parseSystemInfo(m) {
    let info = null;
    if (m.mediaName) {
      try {
        info = JSON.parse(m.mediaName);
      } catch {}
    }
    const isJoin =
      m.mediaMime === 'system/join' || /odaya katıldı/i.test(m.content || '');
    const isLeave =
      m.mediaMime === 'system/leave' ||
      /odadan ayrıldı|odadan çıkarıldı|odadan yasaklandı/i.test(m.content || '');
    return { info, isJoin, isLeave };
  }

  return (
    <div
      className="chat-panel"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <div className="chat-messages" ref={listRef}>
        {messages.map((m) => {
          if (m.type === 'system') {
            const { info, isJoin, isLeave } = parseSystemInfo(m);
            if (isJoin) {
              const name = info?.displayName || m.content.split(' ')[0];
              const uname = info?.username ? `@${info.username}` : '';
              return (
                <div key={m.id} className="chat-system-banner join">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '1.05rem', fontWeight: 800, lineHeight: 1.25 }}>
                      {name}{' '}
                      {uname && (
                        <span style={{ fontSize: '0.82rem', fontWeight: 600, opacity: 0.85 }}>
                          ({uname})
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 700, marginTop: 2 }}>
                      Odaya Katıldı! Selam Ver 👋
                    </div>
                  </div>
                  {!chatMuted && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{
                        background: 'rgba(34, 197, 94, 0.25)',
                        color: 'inherit',
                        border: '1px solid currentColor',
                      }}
                      onClick={() =>
                        socket.emit('chat:send', {
                          type: 'text',
                          content: `Selam ${name}! 👋`,
                        })
                      }
                    >
                      👋 Selam Ver
                    </button>
                  )}
                </div>
              );
            }

            if (isLeave) {
              const name = info?.displayName || m.content.split(' ')[0];
              const uname = info?.username ? `@${info.username}` : '';
              return (
                <div key={m.id} className="chat-system-banner leave">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '1.05rem', fontWeight: 800, lineHeight: 1.25 }}>
                      {name}{' '}
                      {uname && (
                        <span style={{ fontSize: '0.82rem', fontWeight: 600, opacity: 0.85 }}>
                          ({uname})
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 700, marginTop: 2 }}>
                      {m.content || 'Odadan Ayrıldı!'}
                    </div>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={m.id}
                style={{
                  textAlign: 'center',
                  fontSize: '0.84rem',
                  color: 'var(--text-muted)',
                  padding: '4px 10px',
                }}
              >
                {m.content}
              </div>
            );
          }

          return (
            <div key={m.id} className="chat-bubble">
              <img src={resolveMediaUrl(m.avatarUrl)} alt={m.displayName} className="chat-avatar" />
              <div className="chat-content">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <span style={{ fontWeight: 800, fontSize: '0.98rem', color: 'var(--accent)' }}>
                    {m.displayName}
                  </span>
                  <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    {new Date(m.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>

                {m.content && (
                  <div style={{ fontSize: '1rem', lineHeight: 1.48, wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>
                    {m.content}
                  </div>
                )}

                {m.type === 'image' && m.mediaUrl && (
                  <img
                    src={resolveMediaUrl(m.mediaUrl)}
                    alt={m.mediaName || 'Fotoğraf'}
                    className="chat-media-img"
                    onClick={() => setLightboxUrl(resolveMediaUrl(m.mediaUrl))}
                  />
                )}

                {m.type === 'video' && m.mediaUrl && (
                  <video
                    src={resolveMediaUrl(m.mediaUrl)}
                    controls
                    playsInline
                    preload="metadata"
                    className="chat-media-video"
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {typingUsers.length > 0 && (
        <div style={{ padding: '0 12px 4px', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          {typingUsers.map((u) => u.displayName).join(', ')} yazıyor...
        </div>
      )}

      {error && (
        <div style={{ padding: '4px 12px', fontSize: '0.78rem', color: 'var(--danger)', fontWeight: 600 }}>
          {error}
        </div>
      )}

      <form className="chat-composer" onSubmit={sendText}>
        {showEmoji && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '4px 2px' }}>
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setText((prev) => prev + em)}
                style={{ fontSize: '1.2rem', padding: '2px 5px', borderRadius: 8, background: 'var(--bg-card)' }}
              >
                {em}
              </button>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <label
            className="btn btn-secondary btn-icon"
            style={{ cursor: chatMuted || uploading ? 'not-allowed' : 'pointer', opacity: chatMuted ? 0.5 : 1 }}
            title="Fotoğraf veya Video Gönder"
          >
            <ImageIcon size={18} />
            <input
              type="file"
              accept="image/*,video/mp4,video/webm,video/quicktime,video/ogg"
              hidden
              disabled={chatMuted || uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadAndSendFile(file);
                e.target.value = '';
              }}
            />
          </label>

          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={() => setShowEmoji((v) => !v)}
            title="Emoji"
          >
            <Smile size={18} />
          </button>

          <input
            className="input"
            placeholder={
              chatMuted
                ? 'Sohbetiniz yönetici tarafından susturuldu'
                : uploading
                ? 'Medya yükleniyor...'
                : 'Mesaj yaz veya fotoğraf yapıştır...'
            }
            value={text}
            onChange={handleInputChange}
            onPaste={handlePaste}
            disabled={chatMuted}
          />

          <button type="submit" className="btn btn-primary btn-icon" disabled={chatMuted || !text.trim()}>
            <Send size={17} />
          </button>
        </div>
      </form>

      {lightboxUrl && (
        <div className="modal-backdrop" onClick={() => setLightboxUrl(null)}>
          <div style={{ position: 'relative', maxWidth: '92vw', maxHeight: '90dvh' }} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="btn btn-secondary btn-icon"
              onClick={() => setLightboxUrl(null)}
              style={{ position: 'absolute', top: 10, right: 10, zIndex: 2 }}
            >
              <X size={18} />
            </button>
            <img
              src={lightboxUrl}
              alt="Büyük Görsel"
              style={{ maxWidth: '92vw', maxHeight: '88dvh', borderRadius: 16, objectFit: 'contain' }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
