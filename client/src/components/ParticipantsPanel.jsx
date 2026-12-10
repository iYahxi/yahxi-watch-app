import { Crown, Mic, MicOff, Volume2, VolumeX, Shield, UserX, Ban, MessageSquareOff, Sliders } from 'lucide-react';
import { resolveMediaUrl } from '../lib/api';

export default function ParticipantsPanel({
  participants,
  myUserId,
  isHost,
  speakingMap,
  peerVolumes,
  peerMuted,
  onPeerVolumeChange,
  onPeerMuteToggle,
  socket,
}) {
  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      {participants.map((p) => {
        const isMe = p.userId === myUserId;
        const speaking = Boolean(speakingMap[p.userId]);
        const vol = peerVolumes[p.userId] ?? 1;
        const localMuted = Boolean(peerMuted[p.userId]);

        return (
          <div
            key={p.userId}
            style={{
              padding: 12,
              borderRadius: 16,
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <img
                src={resolveMediaUrl(p.avatarUrl)}
                alt={p.displayName}
                className={`avatar-ring ${speaking ? 'speaking' : ''}`}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                    {p.displayName} {isMe ? '(Sen)' : ''}
                  </span>
                  {p.isHost && (
                    <span className="badge badge-accent" style={{ padding: '2px 7px', fontSize: '0.7rem' }}>
                      <Crown size={11} /> Yönetici
                    </span>
                  )}
                  {p.sharing && (
                    <span className="badge badge-live" style={{ padding: '2px 7px', fontSize: '0.7rem' }}>
                      Yayında
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>@{p.username}</div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {p.micOn ? (
                  <Mic size={16} style={{ color: speaking ? 'var(--success)' : 'var(--text-primary)' }} />
                ) : (
                  <MicOff size={16} style={{ color: 'var(--danger)' }} />
                )}
              </div>
            </div>

            {!isMe && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  style={{ width: 32, height: 32, minWidth: 32 }}
                  onClick={() => onPeerMuteToggle(p.userId)}
                  title={localMuted ? 'Sesini Aç (Sadece Bende)' : 'Sesini Kapat (Sadece Bende)'}
                >
                  {localMuted || vol === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={localMuted ? 0 : vol}
                  onChange={(e) => onPeerVolumeChange(p.userId, Number(e.target.value))}
                  style={{ flex: 1 }}
                  title={`Ses Düzeyi: ${Math.round(vol * 100)}%`}
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', minWidth: 38, textAlign: 'right' }}>
                  {localMuted ? '0%' : `${Math.round(vol * 100)}%`}
                </span>
              </div>
            )}

            {isHost && !isMe && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
                {p.micOn && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ minHeight: 30, padding: '0 8px', fontSize: '0.74rem' }}
                    onClick={() => socket.emit('mod:force-mute', { targetUserId: p.userId })}
                  >
                    <MicOff size={12} /> Mik Sustur
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: 30, padding: '0 8px', fontSize: '0.74rem' }}
                  onClick={() => socket.emit('mod:chat-mute', { targetUserId: p.userId, muted: !p.chatMuted })}
                >
                  <MessageSquareOff size={12} /> {p.chatMuted ? 'Sohbet Aç' : 'Sohbet Sustur'}
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: 30, padding: '0 8px', fontSize: '0.74rem' }}
                  onClick={() => socket.emit('mod:set-control', { targetUserId: p.userId, canControl: !p.canControl })}
                >
                  <Sliders size={12} /> {p.canControl ? 'Kontrolü Al' : 'Kontrol Ver'}
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: 30, padding: '0 8px', fontSize: '0.74rem' }}
                  onClick={() => socket.emit('mod:transfer-host', { targetUserId: p.userId })}
                >
                  <Shield size={12} /> Yönetici Yap
                </button>

                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ minHeight: 30, padding: '0 8px', fontSize: '0.74rem' }}
                  onClick={() => socket.emit('mod:kick', { targetUserId: p.userId })}
                >
                  <UserX size={12} /> At
                </button>

                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ minHeight: 30, padding: '0 8px', fontSize: '0.74rem' }}
                  onClick={() => socket.emit('mod:ban', { targetUserId: p.userId })}
                >
                  <Ban size={12} /> Yasakla
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
