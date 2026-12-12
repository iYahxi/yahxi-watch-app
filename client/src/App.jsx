import { useCallback, useEffect, useState } from 'react';
import { apiFetch, getToken, setToken } from './lib/api';
import { connectSocket, disconnectSocket } from './lib/socket';
import SplashScreen from './components/SplashScreen';
import AuthScreen from './components/AuthScreen';
import Lobby from './components/Lobby';
import RoomView from './components/RoomView';
import FriendsDrawer from './components/FriendsDrawer';
import ProfileModal from './components/ProfileModal';
import InviteToast from './components/InviteToast';

function getRoomCodeFromUrl() {
  const match = window.location.pathname.match(/^\/room\/([a-zA-Z0-9_-]+)/i);
  return match ? match[1].toUpperCase() : '';
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [socket, setSocket] = useState(null);
  const [theme, setTheme] = useState(() => localStorage.getItem('yahxi_theme') || 'dark');

  const [pendingRoomCode, setPendingRoomCode] = useState(() => getRoomCodeFromUrl());
  const [activeSnapshot, setActiveSnapshot] = useState(null);
  const [passcodeModal, setPasscodeModal] = useState(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [joinError, setJoinError] = useState('');

  const [friendsOpen, setFriendsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [friendBadgeCount, setFriendBadgeCount] = useState(0);
  const [incomingInvite, setIncomingInvite] = useState(null);

  // Sync theme attribute to <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('yahxi_theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#080c18' : theme === 'pink' ? '#fff0f6' : '#f4f6fb');
    }
  }, [theme]);

  const handleThemeChange = useCallback(
    async (nextTheme) => {
      setTheme(nextTheme);
      if (getToken()) {
        try {
          await apiFetch('/api/auth/profile', {
            method: 'PATCH',
            body: { theme: nextTheme },
          });
        } catch {}
      }
    },
    []
  );

  // Check existing JWT on mount
  useEffect(() => {
    const token = getToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    apiFetch('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        if (res.user?.theme) setTheme(res.user.theme);
      })
      .catch(() => {
        setToken('');
      })
      .finally(() => {
        setCheckingAuth(false);
      });
  }, []);

  // Connect Socket.IO when logged in
  useEffect(() => {
    if (!user) {
      disconnectSocket();
      setSocket(null);
      return;
    }
    const s = connectSocket();
    setSocket(s);

    const onRoomInvite = (invite) => {
      setIncomingInvite(invite);
    };
    s?.on('friend:room-invite', onRoomInvite);

    return () => {
      s?.off('friend:room-invite', onRoomInvite);
    };
  }, [user]);

  const joinRoomByCode = useCallback(
    (code, passcode = '') => {
      const s = socket || connectSocket();
      if (!s) return;
      const cleanCode = String(code || '').trim().toUpperCase();
      if (!cleanCode) return;

      s.emit('room:join', { code: cleanCode, passcode }, (ack) => {
        if (ack?.ok) {
          setActiveSnapshot(ack);
          setPendingRoomCode('');
          setPasscodeModal(null);
          setJoinError('');
          window.history.replaceState(null, '', `/room/${ack.room.code}`);
        } else if (ack?.code === 'BAD_PASSCODE') {
          setPasscodeModal(cleanCode);
          setJoinError(passcode ? 'Oda şifresi hatalı.' : '');
        } else {
          setJoinError(ack?.error || 'Odaya girilemedi.');
          alert(ack?.error || 'Odaya girilemedi.');
        }
      });
    },
    [socket]
  );

  // Auto-join deep-linked room after auth + socket connection
  useEffect(() => {
    if (user && socket && pendingRoomCode && !activeSnapshot) {
      joinRoomByCode(pendingRoomCode, '');
    }
  }, [user, socket, pendingRoomCode, activeSnapshot, joinRoomByCode]);

  function handleLogout() {
    setToken('');
    disconnectSocket();
    setSocket(null);
    setActiveSnapshot(null);
    setProfileOpen(false);
    setFriendsOpen(false);
    setUser(null);
    window.history.replaceState(null, '', '/');
  }

  function handleLeaveRoom() {
    setActiveSnapshot(null);
    window.history.replaceState(null, '', '/');
  }

  return (
    <>
      {showSplash && <SplashScreen onDone={() => setShowSplash(false)} />}

      {checkingAuth ? (
        <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <span>Yükleniyor...</span>
        </div>
      ) : !user ? (
        <div key="screen-auth" className="screen-transition">
          <AuthScreen
            theme={theme}
            onThemeChange={handleThemeChange}
            pendingRoomCode={pendingRoomCode}
            onAuthenticated={(u) => {
              setUser(u);
              if (u?.theme) setTheme(u.theme);
            }}
          />
        </div>
      ) : activeSnapshot && socket ? (
        <div key={`screen-room-${activeSnapshot.room.code}`} className="screen-transition">
          <RoomView
            user={user}
            socket={socket}
            initialSnapshot={activeSnapshot}
            theme={theme}
            onThemeChange={handleThemeChange}
            onOpenFriends={() => setFriendsOpen(true)}
            onLeaveRoom={handleLeaveRoom}
          />
        </div>
      ) : (
        <div key="screen-lobby" className="screen-transition">
          <Lobby
            user={user}
            socket={socket}
            theme={theme}
            onThemeChange={handleThemeChange}
            onOpenFriends={() => setFriendsOpen(true)}
            friendBadgeCount={friendBadgeCount}
            onBadgeCount={setFriendBadgeCount}
            onOpenProfile={() => setProfileOpen(true)}
            onLogout={handleLogout}
            onJoinRoom={joinRoomByCode}
          />
        </div>
      )}

      {user && (
        <FriendsDrawer
          open={friendsOpen}
          onClose={() => setFriendsOpen(false)}
          socket={socket}
          currentRoomCode={activeSnapshot?.room?.code || ''}
          onJoinRoomCode={(code) => joinRoomByCode(code, '')}
          onBadgeCount={setFriendBadgeCount}
        />
      )}

      {user && profileOpen && (
        <ProfileModal
          user={user}
          theme={theme}
          onThemeChange={handleThemeChange}
          onUserUpdated={(u) => setUser(u)}
          onLogout={handleLogout}
          onClose={() => setProfileOpen(false)}
        />
      )}

      <InviteToast
        invite={incomingInvite}
        onJoin={(code) => {
          setIncomingInvite(null);
          joinRoomByCode(code, '');
        }}
        onDismiss={() => setIncomingInvite(null)}
      />

      {passcodeModal && (
        <div className="modal-backdrop" onClick={() => setPasscodeModal(null)}>
          <div className="modal-card glass-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 8px' }}>Oda Şifresi Gerekli ({passcodeModal})</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                joinRoomByCode(passcodeModal, passcodeInput);
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <input
                className="input"
                type="password"
                placeholder="Şifreyi girin..."
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                autoFocus
                required
              />
              {joinError && <div style={{ color: 'var(--danger)', fontSize: '0.84rem' }}>{joinError}</div>}
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setPasscodeModal(null)}>
                  İptal
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                  Katıl
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
