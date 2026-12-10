import { X } from 'lucide-react';
import FriendsPanel from './FriendsPanel';

export default function FriendsDrawer({
  open,
  onClose,
  socket,
  currentRoomCode,
  onJoinRoomCode,
  onBadgeCount,
}) {
  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel glass-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Arkadaşlar</h2>
          <button type="button" className="btn btn-secondary btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <FriendsPanel
          socket={socket}
          currentRoomCode={currentRoomCode}
          onJoinRoomCode={onJoinRoomCode}
          onBadgeCount={onBadgeCount}
          onActionDone={onClose}
        />
      </div>
    </div>
  );
}
