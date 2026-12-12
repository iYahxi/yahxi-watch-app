import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Copy,
  Check,
  Users,
  MessageSquare,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  Volume2,
  Monitor,
  MonitorOff,
  Settings,
  UserPlus,
  SlidersHorizontal,
  AudioLines,
  Bell,
  BellOff,
  Smile,
} from 'lucide-react';
import { getServerBaseUrl } from '../lib/api';
import { WebRTCManager } from '../lib/webrtc';
import {
  isUiSoundsEnabled,
  setUiSoundsEnabled,
  playMicOn,
  playMicOff,
  playDeafenOn,
  playDeafenOff,
  playShareStart,
  playShareStop,
  playUserJoin,
  playUserLeave,
  playMessageIn,
} from '../lib/sounds';
import { requestNotificationPermission, notifyIncomingMessage } from '../lib/notifications';
import ThemeSwitcher from './ThemeSwitcher';
import StagePlayer from './StagePlayer';
import ChatPanel from './ChatPanel';
import ParticipantsPanel from './ParticipantsPanel';
import RoomSettingsModal from './RoomSettingsModal';
import ScreenPickerModal from './ScreenPickerModal';

const REACTION_BAR = ['🍿', '❤️', '😂', '🔥', '👏', '😮'];

export default function RoomView({
  user,
  socket,
  initialSnapshot,
  theme,
  onThemeChange,
  onOpenFriends,
  onLeaveRoom,
}) {
  const [room, setRoom] = useState(initialSnapshot.room);
  const [participants, setParticipants] = useState(initialSnapshot.participants || []);
  const [mediaState, setMediaState] = useState(initialSnapshot.mediaState);
  const [queue, setQueue] = useState(initialSnapshot.queue || []);
  const [messages, setMessages] = useState(initialSnapshot.messages || []);
  const [bannedUsers, setBannedUsers] = useState(initialSnapshot.bannedUsers || []);

  const [sidebarTab, setSidebarTab] = useState('chat');
  const [theaterMode, setTheaterMode] = useState(false);
  const [showRoomSettings, setShowRoomSettings] = useState(false);
  const [showScreenPicker, setShowScreenPicker] = useState(false);
  const [copiedType, setCopiedType] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // Audio & WebRTC state
  const [micOn, setMicOn] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [masterVolume, setMasterVolume] = useState(1);
  const [showMicConfig, setShowMicConfig] = useState(false);
  const [showReactionTray, setShowReactionTray] = useState(false);
  const [echoCancellation, setEchoCancellation] = useState(true);
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const [audioDevices, setAudioDevices] = useState([]);
  const [selectedMicId, setSelectedMicId] = useState('');

  const [localScreenStream, setLocalScreenStream] = useState(null);
  const [remoteScreen, setRemoteScreen] = useState(null);
  const [stats, setStats] = useState(null);
  const [screenPreset, setScreenPreset] = useState('source@unlimited');
  const [includeSystemAudio, setIncludeSystemAudio] = useState(true);
  const [contentHint, setContentHint] = useState('motion');

  const [speakingMap, setSpeakingMap] = useState({});
  const [duckingEnabled, setDuckingEnabled] = useState(() =>
    typeof window !== 'undefined' ? localStorage.getItem('yahxi_ducking') !== '0' : true
  );
  const [isDucking, setIsDucking] = useState(false);
  const [p2pState, setP2pState] = useState('idle');
  const [viewerQuality, setViewerQuality] = useState('source@unlimited');
  const [uiSounds, setUiSounds] = useState(() => isUiSoundsEnabled());
  const [unreadChat, setUnreadChat] = useState(0);
  const [peerVolumes, setPeerVolumes] = useState({});
  const [peerMuted, setPeerMuted] = useState({});
  const [typingUsers, setTypingUsers] = useState([]);
  const [reactions, setReactions] = useState([]);
  const [stageChatToasts, setStageChatToasts] = useState([]);

  const rtcRef = useRef(null);
  const participantsRef = useRef(participants);
  participantsRef.current = participants;
  const sidebarTabRef = useRef(sidebarTab);
  sidebarTabRef.current = sidebarTab;
  const theaterModeRef = useRef(theaterMode);
  theaterModeRef.current = theaterMode;

  const isHost = room.hostId === user.id;
  const me = participants.find((p) => p.userId === user.id);
  const canControl = Boolean(isHost || room.allowGuestControls || me?.canControl);
  const chatMuted = Boolean(me?.chatMuted);

  const inviteLink = useMemo(() => {
    const base = getServerBaseUrl() || window.location.origin;
    return `${base}/room/${room.code}`;
  }, [room.code]);

  function showBanner(text) {
    setToastMsg(text);
    setTimeout(() => setToastMsg((prev) => (prev === text ? '' : prev)), 3500);
  }

  // Initialize WebRTC Manager
  useEffect(() => {
    const rtc = new WebRTCManager({
      socket,
      myUserId: user.id,
      onRemoteScreen: (info) => {
        setRemoteScreen(info);
      },
      onSpeakingChange: (uid, isSpeaking) => {
        setSpeakingMap((prev) => {
          if (Boolean(prev[uid]) === Boolean(isSpeaking)) return prev;
          return { ...prev, [uid]: isSpeaking };
        });
      },
      onDuckingChange: (ducking) => setIsDucking(Boolean(ducking)),
      onConnectionStateChange: (state) => setP2pState(state),
      onStats: (s) => setStats(s),
      onScreenEnded: () => {
        setLocalScreenStream(null);
        socket.emit('room:state-update', { sharing: false });
      },
    });
    rtcRef.current = rtc;
    rtc.setDuckingEnabled(duckingEnabled);
    rtc.syncParticipants(participantsRef.current);
    requestNotificationPermission();

    return () => {
      rtc.destroy();
      rtcRef.current = null;
    };
  }, [socket, user.id]);

  useEffect(() => {
    rtcRef.current?.setDuckingEnabled(duckingEnabled);
    localStorage.setItem('yahxi_ducking', duckingEnabled ? '1' : '0');
  }, [duckingEnabled]);

  useEffect(() => {
    rtcRef.current?.syncParticipants(participants);
  }, [participants]);

  // Socket room listeners
  useEffect(() => {
    const onParticipants = ({ participants: list, hostId }) => {
      setParticipants(list);
      if (hostId) {
        setRoom((prev) => ({ ...prev, hostId }));
      }
    };
    const onRoomUpdated = ({ room: updated }) => setRoom(updated);
    const onMediaSync = ({ mediaState: next }) => setMediaState(next);
    const onQueue = ({ queue: q }) => setQueue(q);
    const onChatMsg = (msg) => {
      setMessages((prev) => [...prev.slice(-199), msg]);

      if (msg.type === 'system') {
        if (msg.mediaMime === 'system/join' || /odaya katıldı/i.test(msg.content || '')) {
          playUserJoin();
        } else if (
          msg.mediaMime === 'system/leave' ||
          /odadan ayrıldı|odadan çıkarıldı|odadan yasaklandı/i.test(msg.content || '')
        ) {
          playUserLeave();
        }
        return;
      }

      if (msg.userId !== user.id) {
        playMessageIn();
        if (sidebarTabRef.current !== 'chat' || theaterModeRef.current) {
          setUnreadChat((c) => c + 1);
        }
        const previewText =
          msg.type === 'image'
            ? '📷 Fotoğraf gönderdi'
            : msg.type === 'video'
            ? '🎬 Video gönderdi'
            : msg.content;
        const toastId = msg.id || `${Date.now()}-${Math.random()}`;
        setStageChatToasts((prev) => [
          ...prev.slice(-1),
          {
            id: toastId,
            displayName: msg.displayName || msg.username || 'Kullanıcı',
            avatarUrl: msg.avatarUrl,
            text: previewText,
          },
        ]);
        setTimeout(() => {
          setStageChatToasts((prev) => prev.filter((t) => t.id !== toastId));
        }, 2400);

        if (typeof document !== 'undefined' && (document.hidden || !document.hasFocus())) {
          notifyIncomingMessage({
            title: `${msg.displayName} • ${room.title}`,
            body: previewText,
          });
        }
      }
    };
    const onTyping = ({ userId: uid, displayName, isTyping }) => {
      setTypingUsers((prev) => {
        const filtered = prev.filter((u) => u.userId !== uid);
        return isTyping ? [...filtered, { userId: uid, displayName }] : filtered;
      });
    };
    const onReaction = (item) => {
      const enriched = { ...item, left: 15 + Math.random() * 70 };
      setReactions((prev) => [...prev.slice(-20), enriched]);
      setTimeout(() => {
        setReactions((prev) => prev.filter((r) => r.id !== item.id));
      }, 2500);
    };
    const onForceMuted = ({ by }) => {
      rtcRef.current?.disableMicrophone();
      setMicOn(false);
      showBanner(`${by} mikrofonunu susturdu.`);
    };
    const onBansUpdated = ({ bannedUsers: list }) => setBannedUsers(list || []);
    const onRemoved = ({ reason }) => {
      alert(reason || 'Odadan çıkarıldınız.');
      onLeaveRoom();
    };

    socket.on('room:participants', onParticipants);
    socket.on('room:updated', onRoomUpdated);
    socket.on('media:sync', onMediaSync);
    socket.on('media:queue', onQueue);
    socket.on('chat:message', onChatMsg);
    socket.on('chat:typing', onTyping);
    socket.on('chat:reaction', onReaction);
    socket.on('room:force-muted', onForceMuted);
    socket.on('room:bans-updated', onBansUpdated);
    socket.on('room:kicked', onRemoved);
    socket.on('room:banned', onRemoved);
    socket.on('room:replaced', onRemoved);

    return () => {
      socket.off('room:participants', onParticipants);
      socket.off('room:updated', onRoomUpdated);
      socket.off('media:sync', onMediaSync);
      socket.off('media:queue', onQueue);
      socket.off('chat:message', onChatMsg);
      socket.off('chat:typing', onTyping);
      socket.off('chat:reaction', onReaction);
      socket.off('room:force-muted', onForceMuted);
      socket.off('room:bans-updated', onBansUpdated);
      socket.off('room:kicked', onRemoved);
      socket.off('room:banned', onRemoved);
      socket.off('room:replaced', onRemoved);
    };
  }, [socket, onLeaveRoom]);

  async function refreshAudioDevices() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioDevices(devices.filter((d) => d.kind === 'audioinput'));
    } catch {}
  }

  async function toggleMic() {
    if (micOn) {
      rtcRef.current?.disableMicrophone();
      setMicOn(false);
      playMicOff();
      socket.emit('room:state-update', { micOn: false });
      return;
    }
    try {
      await rtcRef.current?.enableMicrophone({
        deviceId: selectedMicId,
        echoCancellation,
        noiseSuppression,
      });
      setMicOn(true);
      playMicOn();
      socket.emit('room:state-update', { micOn: true });
      refreshAudioDevices();
    } catch (err) {
      showBanner('Mikrofon açılamadı: ' + err.message);
    }
  }

  function toggleDeafen() {
    const next = !deafened;
    setDeafened(next);
    if (next) playDeafenOn();
    else playDeafenOff();
    rtcRef.current?.setDeafened(next);
    socket.emit('room:state-update', { deafened: next });
  }

  function handleMasterVolume(val) {
    setMasterVolume(val);
    rtcRef.current?.setMasterVolume(val);
  }

  const isElectron = Boolean(typeof window !== 'undefined' && window.yahxiDesktop?.isElectron);
  const supportsDisplayMedia = Boolean(
    (typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia) ||
      (typeof window !== 'undefined' && window.YahxiAndroid?.startScreenCapture)
  );

  async function beginScreenCapture(sourceId = null) {
    try {
      if (isElectron && window.yahxiDesktop?.selectScreenSource) {
        await window.yahxiDesktop.selectScreenSource({
          sourceId,
          includeAudio: includeSystemAudio,
        });
      }
      const stream = await rtcRef.current?.startScreenShare({
        preset: screenPreset,
        includeAudio: includeSystemAudio,
        contentHint,
      });
      setLocalScreenStream(stream);
      playShareStart();
      socket.emit('room:state-update', { sharing: true });
      socket.emit('media:set-mode', { mode: 'screen' });
    } catch (err) {
      if (err?.name !== 'AbortError' && err?.name !== 'NotAllowedError') {
        showBanner('Ekran paylaşılamadı: ' + err.message);
      }
    }
  }

  async function startScreenShare() {
    if (!supportsDisplayMedia) {
      showBanner('Android telefon ekranından yayın başlatma desteklenmiyor; PC yayınlarını buradan izleyebilirsin.');
      return;
    }
    if (isElectron && window.yahxiDesktop?.getScreenSources) {
      setShowScreenPicker(true);
      return;
    }
    await beginScreenCapture(null);
  }

  function stopScreenShare() {
    rtcRef.current?.stopScreenShare();
    setLocalScreenStream(null);
    playShareStop();
    socket.emit('room:state-update', { sharing: false });
  }

  async function startLocalMovieStream(videoEl) {
    try {
      const stream = await rtcRef.current?.startLocalVideoElementBroadcast(videoEl, {
        preset: screenPreset,
      });
      setLocalScreenStream(stream);
      socket.emit('room:state-update', { sharing: true });
    } catch (err) {
      showBanner('Film P2P akışı başlatılamadı: ' + err.message);
    }
  }

  function copyValue(text, kind) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedType(kind);
      setTimeout(() => setCopiedType(''), 1800);
    });
  }

  function handleLeave() {
    socket.emit('room:leave');
    onLeaveRoom();
  }

  return (
    <div className={`room-layout ${theaterMode ? 'theater-mode' : ''}`}>
      {/* Room Top Bar */}
      <header className="topbar" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button type="button" className="btn btn-secondary btn-icon" onClick={handleLeave} title="Odadan Çık">
            <ArrowLeft size={18} />
          </button>
          <img src="/assets/logo.jpg" alt="Yahxi" style={{ width: 32, height: 32, borderRadius: 9, objectFit: 'cover' }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: '0.98rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {room.title}
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {participants.length}/{room.maxUsers} Kişi • {room.isPublic ? 'Herkese Açık' : 'Özel Oda'}
              {room.description ? ` • ${room.description}` : ''}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => copyValue(room.code, 'code')}
            title="Davet Kodunu Kopyala"
          >
            {copiedType === 'code' ? <Check size={15} /> : <Copy size={15} />}
            <span>Kod: {room.code}</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => copyValue(inviteLink, 'link')}
            title="Davet Linkini Kopyala"
          >
            {copiedType === 'link' ? <Check size={15} /> : <Copy size={15} />}
            <span className="hide-mobile">Davet Linki</span>
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onOpenFriends}
          >
            <UserPlus size={15} />
            <span className="hide-mobile">Arkadaş Davet</span>
          </button>

          <ThemeSwitcher theme={theme} onChange={onThemeChange} compact />
        </div>
      </header>

      {toastMsg && (
        <div
          className="badge badge-accent"
          style={{
            position: 'fixed',
            top: 72,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 90,
            padding: '8px 16px',
            fontSize: '0.85rem',
          }}
        >
          {toastMsg}
        </div>
      )}

      {/* Room Main Grid */}
      <div className="room-body">
        <div className="stage-column">
          <StagePlayer
            mediaState={mediaState}
            queue={queue}
            canControl={canControl}
            socket={socket}
            localScreenStream={localScreenStream}
            remoteScreen={remoteScreen}
            stats={stats}
            screenPreset={screenPreset}
            onScreenPresetChange={setScreenPreset}
            includeSystemAudio={includeSystemAudio}
            onIncludeSystemAudioChange={setIncludeSystemAudio}
            contentHint={contentHint}
            onContentHintChange={setContentHint}
            onStartScreenShare={startScreenShare}
            onStopScreenShare={stopScreenShare}
            onStartLocalMovieStream={startLocalMovieStream}
            reactions={reactions}
            chatToasts={stageChatToasts}
            chatVisible={!theaterMode && sidebarTab === 'chat'}
            theaterMode={theaterMode}
            onToggleTheaterMode={() => setTheaterMode((v) => !v)}
            isDucking={duckingEnabled && isDucking}
            p2pState={p2pState}
            onRestartP2P={() => rtcRef.current?.restartAllPeers()}
            micOn={micOn}
            onToggleMic={toggleMic}
            deafened={deafened}
            onToggleDeafen={toggleDeafen}
            masterVolume={masterVolume}
            onMasterVolumeChange={handleMasterVolume}
            viewerQuality={viewerQuality}
            onViewerQualityChange={(q) => {
              setViewerQuality(q);
              if (remoteScreen?.userId) {
                rtcRef.current?.requestRemoteQuality(remoteScreen.userId, q);
              }
            }}
            onSharerQualityChange={(q) => rtcRef.current?.updateLocalScreenQuality(q)}
          />

          {/* Clean Single-Row Bottom Control Dock */}
          <div className="control-dock glass-panel" role="toolbar" aria-label="Oda Kontrolleri">
            <div className="dock-group" role="group" aria-label="Ses ve Mikrofon">
              <button
                type="button"
                className={`btn btn-sm ${micOn ? 'btn-primary' : 'btn-danger'}`}
                aria-pressed={micOn}
                onClick={toggleMic}
              >
                {micOn ? <Mic size={16} aria-hidden="true" /> : <MicOff size={16} aria-hidden="true" />}
                <span>{micOn ? 'Mikrofon' : 'Mik Kapalı'}</span>
              </button>

              <button
                type="button"
                className={`btn btn-icon ${deafened ? 'btn-danger' : 'btn-secondary'}`}
                style={{ width: 42, height: 42, minWidth: 42 }}
                aria-pressed={deafened}
                aria-label={deafened ? 'Kulaklık Sesini Aç' : 'Tüm Sesleri Sustur'}
                onClick={toggleDeafen}
                title={deafened ? 'Kulaklık Sesini Aç' : 'Tüm Sesleri Sustur'}
              >
                {deafened ? <HeadphoneOff size={17} aria-hidden="true" /> : <Headphones size={17} aria-hidden="true" />}
              </button>

              <div className="dock-volume">
                <Volume2 size={16} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} aria-hidden="true" />
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={deafened ? 0 : masterVolume}
                  onChange={(e) => handleMasterVolume(Number(e.target.value))}
                  aria-label="Ana Ses Seviyesi"
                  title={`Ana Ses: ${Math.round(masterVolume * 100)}%`}
                />
                <span className="dock-volume-pct">
                  {deafened ? '0%' : `${Math.round(masterVolume * 100)}%`}
                </span>
              </div>
            </div>

            <span className="toolbar-divider hide-mobile" role="separator" aria-orientation="vertical" />

            <div className="dock-group" role="group" aria-label="Tepki ve Ayarlar">
              <div className="reaction-popover-wrap">
                <button
                  type="button"
                  className={`btn btn-sm ${showReactionTray ? 'btn-primary' : 'btn-secondary'}`}
                  aria-expanded={showReactionTray}
                  onClick={() => setShowReactionTray((v) => !v)}
                  title="Tepki Gönder"
                >
                  <Smile size={16} aria-hidden="true" />
                  <span>Tepki</span>
                </button>

                {showReactionTray && (
                  <div className="reaction-popover glass-panel" role="group" aria-label="Tepki Seç">
                    {REACTION_BAR.map((em) => (
                      <button
                        key={em}
                        type="button"
                        className="reaction-item-btn"
                        onClick={() => {
                          socket.emit('chat:reaction', { emoji: em });
                          setShowReactionTray(false);
                        }}
                        title="Tepki Gönder"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`btn btn-sm ${showMicConfig ? 'btn-primary' : 'btn-secondary'}`}
                aria-expanded={showMicConfig}
                onClick={() => {
                  refreshAudioDevices();
                  setShowMicConfig((v) => !v);
                }}
                title="Ses ve Mikrofon Ayarları"
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>Ses Ayarları</span>
              </button>

              {isHost && (
                <button
                  type="button"
                  className="btn btn-secondary btn-icon"
                  style={{ width: 42, height: 42, minWidth: 42 }}
                  onClick={() => setShowRoomSettings(true)}
                  aria-label="Oda Yönetici Ayarları"
                  title="Oda Yönetici Ayarları"
                >
                  <Settings size={17} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Expandable Audio & Mic Settings Panel */}
          {showMicConfig && (
            <div className="glass-panel room-settings-tray">
              <button
                type="button"
                className={`btn btn-sm ${duckingEnabled ? 'btn-primary' : 'btn-secondary'}`}
                aria-pressed={duckingEnabled}
                onClick={() => setDuckingEnabled((v) => !v)}
                title="Biri konuşurken film/video sesini hafifçe azaltır, susunca eski haline döndürür"
              >
                <AudioLines size={15} aria-hidden="true" />
                <span>{duckingEnabled ? (isDucking ? 'Ses Kısıldı' : 'Konuşunca Kıs: Açık') : 'Konuşunca Kıs: Kapalı'}</span>
              </button>

              <button
                type="button"
                className={`btn btn-sm ${uiSounds ? 'btn-secondary' : 'btn-danger'}`}
                aria-pressed={uiSounds}
                onClick={() => {
                  const next = !uiSounds;
                  setUiSounds(next);
                  setUiSoundsEnabled(next);
                }}
                title={uiSounds ? 'Arayüz Sesleri Açık' : 'Arayüz Sesleri Kapalı'}
              >
                {uiSounds ? <Bell size={15} aria-hidden="true" /> : <BellOff size={15} aria-hidden="true" />}
                <span>{uiSounds ? 'Arayüz Sesleri: Açık' : 'Arayüz Sesleri: Kapalı'}</span>
              </button>

              <select
                className="input"
                style={{ width: 'auto', minWidth: 185, minHeight: 38, fontSize: '0.84rem' }}
                value={selectedMicId}
                onChange={(e) => setSelectedMicId(e.target.value)}
              >
                <option value="">Varsayılan Mikrofon</option>
                {audioDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Mikrofon (${d.deviceId.slice(0, 6)})`}
                  </option>
                ))}
              </select>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={echoCancellation}
                  onChange={(e) => setEchoCancellation(e.target.checked)}
                />
                Yankı Engelleme
              </label>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={noiseSuppression}
                  onChange={(e) => setNoiseSuppression(e.target.checked)}
                />
                Gürültü Azaltma
              </label>
            </div>
          )}
        </div>

        {/* Right Sidebar: Chat & Participants */}
        <aside className="room-sidebar glass-panel">
          <div className="sidebar-tabs">
            <button
              type="button"
              className={`sidebar-tab ${sidebarTab === 'chat' ? 'active' : ''}`}
              onClick={() => {
                setSidebarTab('chat');
                setUnreadChat(0);
              }}
            >
              <MessageSquare size={15} /> Sohbet
              {unreadChat > 0 && (
                <span className="badge badge-live" style={{ padding: '1px 7px', fontSize: '0.72rem' }}>
                  {unreadChat}
                </span>
              )}
            </button>
            <button
              type="button"
              className={`sidebar-tab ${sidebarTab === 'users' ? 'active' : ''}`}
              onClick={() => setSidebarTab('users')}
            >
              <Users size={15} /> Kişiler ({participants.length})
            </button>
          </div>

          {sidebarTab === 'chat' ? (
            <ChatPanel
              roomId={room.id}
              socket={socket}
              messages={messages}
              chatMuted={chatMuted}
              typingUsers={typingUsers}
            />
          ) : (
            <ParticipantsPanel
              participants={participants}
              myUserId={user.id}
              isHost={isHost}
              speakingMap={speakingMap}
              peerVolumes={peerVolumes}
              peerMuted={peerMuted}
              onPeerVolumeChange={(uid, vol) => {
                setPeerVolumes((prev) => ({ ...prev, [uid]: vol }));
                rtcRef.current?.setPeerVolume(uid, vol);
              }}
              onPeerMuteToggle={(uid) => {
                const next = !peerMuted[uid];
                setPeerMuted((prev) => ({ ...prev, [uid]: next }));
                rtcRef.current?.setPeerLocalMute(uid, next);
              }}
              socket={socket}
            />
          )}
        </aside>
      </div>

      {showRoomSettings && isHost && (
        <RoomSettingsModal
          room={room}
          bannedUsers={bannedUsers}
          socket={socket}
          onClose={() => setShowRoomSettings(false)}
        />
      )}

      {showScreenPicker && (
        <ScreenPickerModal
          screenPreset={screenPreset}
          onScreenPresetChange={setScreenPreset}
          includeSystemAudio={includeSystemAudio}
          onIncludeSystemAudioChange={setIncludeSystemAudio}
          contentHint={contentHint}
          onContentHintChange={setContentHint}
          onConfirm={async (sourceId) => {
            setShowScreenPicker(false);
            await beginScreenCapture(sourceId);
          }}
          onClose={() => setShowScreenPicker(false)}
        />
      )}
    </div>
  );
}
