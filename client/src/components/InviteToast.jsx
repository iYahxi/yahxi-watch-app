import { Tv, X } from 'lucide-react';
import { resolveMediaUrl } from '../lib/api';

export default function InviteToast({ invite, onJoin, onDismiss }) {
  if (!invite) return null;

  return (
    <div className="invite-toast glass-panel">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <img
          src={resolveMediaUrl(invite.from?.avatarUrl)}
          alt={invite.from?.displayName}
          style={{ width: 42, height: 42, borderRadius: '50%', objectFit: 'cover' }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>
            {invite.from?.displayName} seni odaya davet etti!
          </div>
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.83rem', marginTop: 2 }}>
            {invite.room?.title} • Kod: <strong>{invite.room?.code}</strong>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ minHeight: 34, padding: '0 12px', fontSize: '0.82rem' }}
              onClick={() => onJoin(invite.room.code)}
            >
              <Tv size={14} /> Odaya Katıl
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 34, padding: '0 10px', fontSize: '0.82rem' }}
              onClick={onDismiss}
            >
              Kapat
            </button>
          </div>
        </div>
        <button type="button" onClick={onDismiss} style={{ color: 'var(--text-muted)' }}>
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
