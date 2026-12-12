import { useEffect, useRef, useState } from 'react';
import {
  Monitor,
  MonitorOff,
  Youtube,
  Film,
  Maximize2,
  Minimize2,
  RotateCw,
  PictureInPicture2,
  ListPlus,
  Play,
  Trash2,
  RefreshCw,
  Upload,
  PanelRightClose,
  PanelRightOpen,
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  Volume2,
  Volume1,
  Scaling,
  SlidersHorizontal,
} from 'lucide-react';
import {
  RESOLUTION_OPTIONS,
  FPS_OPTIONS,
  parseQualityKey,
  formatQualityKey,
} from '../lib/webrtc';
import { resolveMediaUrl } from '../lib/api';

export function extractYouTubeId(input) {
  const raw = String(input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    const vParam = parsed.searchParams.get('v');
    if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
    const host = parsed.hostname.replace(/^www\.|^m\./i, '').toLowerCase();
    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0];
      if (seg && /^[a-zA-Z0-9_-]{11}$/.test(seg)) return seg;
    }
    if (host.endsWith('youtube.com')) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (['embed', 'shorts', 'live', 'v'].includes(parts[0]) && /^[a-zA-Z0-9_-]{11}$/.test(parts[1] || '')) {
        return parts[1];
      }
    }
  } catch {}
  const match = raw.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/
  );
  return match ? match[1] : '';
}

export default function StagePlayer({
  mediaState,
  queue,
  canControl,
  socket,
  localScreenStream,
  remoteScreen,
  stats,
  screenPreset,
  onScreenPresetChange,
  includeSystemAudio,
  onIncludeSystemAudioChange,
  contentHint,
  onContentHintChange,
  onStartScreenShare,
  onStopScreenShare,
  onStartLocalMovieStream,
  reactions,
  chatToasts = [],
  chatVisible = true,
  theaterMode,
  onToggleTheaterMode,
  isDucking = false,
  p2pState = 'idle',
  onRestartP2P,
  micOn = false,
  onToggleMic,
  deafened = false,
  onToggleDeafen,
  masterVolume = 1,
  onMasterVolumeChange,
  viewerQuality = 'source@unlimited',
  onViewerQualityChange,
  onSharerQualityChange,
}) {
  const stageContainerRef = useRef(null);
  const screenVideoRef = useRef(null);
  const directVideoRef = useRef(null);
  const ytHostRef = useRef(null);
  const ytPlayerRef = useRef(null);
  const isApplyingRemoteRef = useRef(false);
  const lastVideoIdRef = useRef('');
  const baseYtVolRef = useRef(100);
  const ytDuckedRef = useRef(false);
  const baseVideoVolRef = useRef(1);
  const videoDuckedRef = useRef(false);
  const hudHideTimerRef = useRef(null);
  const enteredNativeFsRef = useRef(false);

  const [ytInput, setYtInput] = useState('');
  const [videoUrlInput, setVideoUrlInput] = useState('');
  const [localMovieUrl, setLocalMovieUrl] = useState('');
  const [showQueue, setShowQueue] = useState(false);
  const [showStreamOptions, setShowStreamOptions] = useState(false);
  const [needsPlayTap, setNeedsPlayTap] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(false);
  const [videoFit, setVideoFit] = useState('contain'); // 'contain' | 'cover'
  const [forceRotateLandscape, setForceRotateLandscape] = useState(false);
  const [manualPortrait, setManualPortrait] = useState(false);
  const rotateCheckTimerRef = useRef(null);

  const activeScreenStream = localScreenStream || remoteScreen?.stream || null;
  const hasActiveVideo = Boolean(
    (mediaState.mode === 'screen' && activeScreenStream) ||
      (mediaState.mode === 'youtube' && mediaState.videoId) ||
      (mediaState.mode === 'video' && (localMovieUrl || remoteScreen?.stream || mediaState.videoUrl))
  );
  const showTelemetryHud =
    (Boolean(stats) || mediaState.mode === 'screen') && (hudVisible || p2pState === 'failed');
  const showCornerControls = !isFullscreen && (!hasActiveVideo || hudVisible);
  const isLocalStream = Boolean(localScreenStream);
  const supportsDisplayMedia = Boolean(
    (typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia) ||
      (typeof window !== 'undefined' && window.YahxiAndroid?.startScreenCapture)
  );

  // Attach WebRTC stream to screen video element (audio handled via WebRTCManager GainNode)
  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el) return;
    if (el.srcObject !== activeScreenStream) {
      el.srcObject = activeScreenStream || null;
    }
    if (activeScreenStream) {
      el.muted = true;
      setNeedsPlayTap(false);
      el.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          setNeedsPlayTap(true);
        }
      });
    } else {
      setNeedsPlayTap(false);
    }
  }, [activeScreenStream, mediaState.mode, localMovieUrl]);

  // Subtle instant-return audio ducking for YouTube & Direct/Local Video
  useEffect(() => {
    const yt = ytPlayerRef.current;
    if (yt && typeof yt.setVolume === 'function') {
      try {
        if (isDucking && !ytDuckedRef.current) {
          const cur = typeof yt.getVolume === 'function' ? yt.getVolume() : 100;
          baseYtVolRef.current = Number.isFinite(cur) ? cur : 100;
          ytDuckedRef.current = true;
          yt.setVolume(Math.max(5, Math.round(baseYtVolRef.current * 0.72)));
        } else if (!isDucking && ytDuckedRef.current) {
          yt.setVolume(baseYtVolRef.current);
          ytDuckedRef.current = false;
        }
      } catch {}
    }

    const dv = directVideoRef.current;
    if (dv) {
      if (isDucking && !videoDuckedRef.current) {
        baseVideoVolRef.current = dv.volume ?? 1;
        videoDuckedRef.current = true;
        dv.volume = Math.max(0.05, Number((baseVideoVolRef.current * 0.72).toFixed(3)));
      } else if (!isDucking && videoDuckedRef.current) {
        dv.volume = baseVideoVolRef.current;
        videoDuckedRef.current = false;
      }
    }
  }, [isDucking]);

  // Initialize / control YouTube IFrame Player with stable React host wrapper
  useEffect(() => {
    let cancelled = false;
    let pollTimer = null;

    if (mediaState.mode !== 'youtube') {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {}
        ytPlayerRef.current = null;
        lastVideoIdRef.current = '';
      }
      if (ytHostRef.current) {
        ytHostRef.current.innerHTML = '';
      }
      return;
    }

    const videoId = mediaState.videoId || '';
    if (!videoId) return;

    function createOrUpdatePlayer() {
      if (cancelled || !window.YT || !window.YT.Player || !ytHostRef.current) return;

      if (!ytPlayerRef.current) {
        ytHostRef.current.innerHTML = '';
        const slot = document.createElement('div');
        slot.style.width = '100%';
        slot.style.height = '100%';
        ytHostRef.current.appendChild(slot);

        lastVideoIdRef.current = videoId;
        ytPlayerRef.current = new window.YT.Player(slot, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: mediaState.action === 'play' ? 1 : 0,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              const iframe = e.target.getIframe?.();
              if (iframe) {
                iframe.setAttribute(
                  'allow',
                  'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen'
                );
                iframe.setAttribute('allowfullscreen', 'true');
              }
              applyRemoteYtState(e.target, mediaState);
            },
            onStateChange: (e) => {
              if (isApplyingRemoteRef.current || !canControl) return;
              const player = e.target;
              const state = e.data;
              if (state === window.YT.PlayerState.PLAYING) {
                socket.emit('media:sync', {
                  mode: 'youtube',
                  action: 'play',
                  currentTime: player.getCurrentTime(),
                  playbackRate: player.getPlaybackRate?.() || 1,
                  videoId: lastVideoIdRef.current,
                });
              } else if (state === window.YT.PlayerState.PAUSED) {
                socket.emit('media:sync', {
                  mode: 'youtube',
                  action: 'pause',
                  currentTime: player.getCurrentTime(),
                  playbackRate: player.getPlaybackRate?.() || 1,
                  videoId: lastVideoIdRef.current,
                });
              }
            },
          },
        });
      } else {
        applyRemoteYtState(ytPlayerRef.current, mediaState);
      }
    }

    if (window.YT?.Player) {
      createOrUpdatePlayer();
    } else {
      if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
      const prevReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prevReady?.();
        createOrUpdatePlayer();
      };
      pollTimer = setInterval(() => {
        if (window.YT?.Player) {
          clearInterval(pollTimer);
          createOrUpdatePlayer();
        }
      }, 250);
    }

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [mediaState.mode, mediaState.videoId, mediaState.action, mediaState.currentTime, mediaState.updatedAt]);

  useEffect(() => {
    return () => {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {}
        ytPlayerRef.current = null;
      }
    };
  }, []);

  function applyRemoteYtState(player, state) {
    if (!player || typeof player.getCurrentTime !== 'function') return;
    isApplyingRemoteRef.current = true;
    try {
      if (state.videoId && state.videoId !== lastVideoIdRef.current) {
        lastVideoIdRef.current = state.videoId;
        player.loadVideoById(state.videoId, state.currentTime || 0);
      } else {
        const elapsed =
          state.action === 'play' && state.updatedAt
            ? Math.max(0, (Date.now() - state.updatedAt) / 1000)
            : 0;
        const targetTime = (state.currentTime || 0) + elapsed;
        const drift = Math.abs((player.getCurrentTime() || 0) - targetTime);
        if (drift > 1.4) {
          player.seekTo(targetTime, true);
        }
        if (state.action === 'play') {
          player.playVideo();
        } else if (state.action === 'pause') {
          player.pauseVideo();
        }
      }
    } catch {
    } finally {
      setTimeout(() => {
        isApplyingRemoteRef.current = false;
      }, 450);
    }
  }

  // Sync Direct MP4/WebM Video
  useEffect(() => {
    if (mediaState.mode !== 'video' || localMovieUrl) return;
    const el = directVideoRef.current;
    if (!el || !mediaState.videoUrl) return;

    isApplyingRemoteRef.current = true;
    const elapsed =
      mediaState.action === 'play' && mediaState.updatedAt
        ? Math.max(0, (Date.now() - mediaState.updatedAt) / 1000)
        : 0;
    const targetTime = (mediaState.currentTime || 0) + elapsed;

    if (Math.abs((el.currentTime || 0) - targetTime) > 1.2) {
      try {
        el.currentTime = targetTime;
      } catch {}
    }
    if (mediaState.action === 'play') {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
    const timer = setTimeout(() => {
      isApplyingRemoteRef.current = false;
    }, 350);
    return () => clearTimeout(timer);
  }, [mediaState, localMovieUrl]);

  function handlePlayYouTube(e) {
    e.preventDefault();
    const id = extractYouTubeId(ytInput);
    if (!id || !canControl) return;
    socket.emit('media:sync', {
      mode: 'youtube',
      action: 'play',
      currentTime: 0,
      videoId: id,
      title: ytInput.trim(),
    });
    setYtInput('');
  }

  function handleQueueYouTube() {
    const id = extractYouTubeId(ytInput);
    if (!id || !canControl) return;
    socket.emit('media:queue-add', {
      mode: 'youtube',
      videoId: id,
      title: `YouTube (${id})`,
    });
    setYtInput('');
    setShowQueue(true);
  }

  function handlePlayDirectUrl(e) {
    e.preventDefault();
    if (!videoUrlInput.trim() || !canControl) return;
    setLocalMovieUrl('');
    socket.emit('media:sync', {
      mode: 'video',
      action: 'play',
      currentTime: 0,
      videoUrl: videoUrlInput.trim(),
    });
  }

  async function handleLocalMoviePick(e) {
    const file = e.target.files?.[0];
    if (!file || !canControl) return;
    const url = URL.createObjectURL(file);
    setLocalMovieUrl(url);
    socket.emit('media:set-mode', { mode: 'video' });
    setTimeout(() => {
      const el = directVideoRef.current;
      if (el) {
        el.play()
          .then(() => onStartLocalMovieStream?.(el))
          .catch(() => {});
      }
    }, 150);
    e.target.value = '';
  }

  function isPortraitMobileViewport() {
    if (typeof window === 'undefined') return false;
    return (
      window.innerHeight > window.innerWidth &&
      Math.min(window.innerWidth, window.innerHeight) <= 768
    );
  }

  function isNarrowMobileViewport() {
    if (typeof window === 'undefined') return false;
    return Math.min(window.innerWidth, window.innerHeight) <= 768;
  }

  function unlockOrientation() {
    clearTimeout(rotateCheckTimerRef.current);
    setForceRotateLandscape(false);
    setManualPortrait(false);
    try {
      window.YahxiAndroid?.setOrientation?.('auto');
    } catch {}
    try {
      window.screen?.orientation?.unlock?.();
    } catch {}
  }

  function lockLandscapeOrientation() {
    setManualPortrait(false);
    const hasNativeBridge = Boolean(window.YahxiAndroid?.setOrientation);
    try {
      window.YahxiAndroid?.setOrientation?.('landscape');
    } catch {}
    try {
      window.screen?.orientation?.lock?.('landscape')?.catch?.(() => {});
    } catch {}

    if (isPortraitMobileViewport()) {
      if (!hasNativeBridge) {
        setForceRotateLandscape(true);
      }
      clearTimeout(rotateCheckTimerRef.current);
      rotateCheckTimerRef.current = setTimeout(() => {
        if (isPortraitMobileViewport()) {
          setForceRotateLandscape(true);
        } else {
          setForceRotateLandscape(false);
        }
      }, 280);
    } else {
      setForceRotateLandscape(false);
    }
  }

  useEffect(() => {
    const onFsChange = () => {
      const nativeFs = Boolean(document.fullscreenElement);
      if (nativeFs) {
        enteredNativeFsRef.current = true;
        setIsFullscreen(true);
        lockLandscapeOrientation();
      } else if (enteredNativeFsRef.current) {
        enteredNativeFsRef.current = false;
        setPseudoFullscreen(false);
        setIsFullscreen(false);
        setHudVisible(false);
        clearTimeout(hudHideTimerRef.current);
        unlockOrientation();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    document.body.style.overflow = isFullscreen ? 'hidden' : '';
    if (!isFullscreen) {
      return () => {
        document.body.style.overflow = '';
      };
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        enteredNativeFsRef.current = false;
        setPseudoFullscreen(false);
        setIsFullscreen(false);
        setHudVisible(false);
        clearTimeout(hudHideTimerRef.current);
        if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }
        unlockOrientation();
      }
    };
    const onResizeOrOrient = () => {
      if (window.innerWidth > window.innerHeight) {
        setForceRotateLandscape(false);
      } else if (!manualPortrait && isPortraitMobileViewport()) {
        setForceRotateLandscape(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResizeOrOrient);
    window.addEventListener('orientationchange', onResizeOrOrient);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResizeOrOrient);
      window.removeEventListener('orientationchange', onResizeOrOrient);
    };
  }, [isFullscreen, manualPortrait]);

  function showHudTemporarily() {
    setHudVisible(true);
    clearTimeout(hudHideTimerRef.current);
    hudHideTimerRef.current = setTimeout(() => {
      setHudVisible(false);
    }, 4500);
  }

  function handleStageTap(e) {
    if (!isFullscreen && !hasActiveVideo && !theaterMode) return;
    if (
      e.target.closest('.fs-hud-bar') ||
      e.target.closest('.fs-hud-toggle-pill') ||
      e.target.closest('.stage-corner-controls') ||
      e.target.closest('.stage-hud') ||
      e.target.closest('button, select, input, label')
    ) {
      showHudTemporarily();
      return;
    }
    if (hudVisible) {
      clearTimeout(hudHideTimerRef.current);
      setHudVisible(false);
    } else {
      showHudTemporarily();
    }
  }

  function toggleFullscreen() {
    const el = stageContainerRef.current;
    if (!el) return;

    if (isFullscreen || document.fullscreenElement || pseudoFullscreen) {
      enteredNativeFsRef.current = false;
      setPseudoFullscreen(false);
      setIsFullscreen(false);
      setHudVisible(false);
      clearTimeout(hudHideTimerRef.current);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      unlockOrientation();
      return;
    }

    setPseudoFullscreen(true);
    setIsFullscreen(true);
    showHudTemporarily();
    lockLandscapeOrientation();

    enteredNativeFsRef.current = false;
    if (el.requestFullscreen) {
      Promise.resolve(el.requestFullscreen())
        .then(() => {
          if (document.fullscreenElement) {
            enteredNativeFsRef.current = true;
            try {
              window.screen?.orientation?.lock?.('landscape')?.catch?.(() => {});
            } catch {}
          }
        })
        .catch(() => {});
    }
  }

  function handleToggleManualRotate() {
    if (forceRotateLandscape) {
      setManualPortrait(true);
      setForceRotateLandscape(false);
      try {
        window.YahxiAndroid?.setOrientation?.('portrait');
      } catch {}
    } else {
      setManualPortrait(false);
      lockLandscapeOrientation();
    }
  }

  function togglePip() {
    const video = screenVideoRef.current || directVideoRef.current;
    if (!video) return;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else {
      video.requestPictureInPicture?.().catch(() => {});
    }
  }

  const activeQualityKey = localScreenStream || !remoteScreen ? screenPreset : viewerQuality;
  const activeQuality = parseQualityKey(activeQualityKey);

  function handleQualityPartChange(part, value) {
    const nextRes = part === 'resolution' ? value : activeQuality.resolution;
    const nextFps = part === 'fps' ? value : activeQuality.fps;
    const nextKey = formatQualityKey(nextRes, nextFps);
    if (localScreenStream) {
      onScreenPresetChange(nextKey);
      onSharerQualityChange?.(nextKey);
    } else if (remoteScreen) {
      onViewerQualityChange?.(nextKey);
    } else {
      onScreenPresetChange(nextKey);
    }
  }

  return (
    <div className="stage-column">
      {/* Unified Stage Header Bar */}
      <div className="glass-panel stage-topbar">
        <div className="segmented-bar" role="tablist" aria-label="İzleme Modu">
          {[
            { id: 'screen', label: 'Ekran', fullLabel: 'Ekran Paylaşımı', Icon: Monitor },
            { id: 'youtube', label: 'YouTube', fullLabel: 'YouTube', Icon: Youtube },
            { id: 'video', label: 'Film', fullLabel: 'Film / Video', Icon: Film },
          ].map(({ id, label, fullLabel, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mediaState.mode === id}
              disabled={!canControl && mediaState.mode !== id}
              className={`segmented-btn ${mediaState.mode === id ? 'active' : ''}`}
              onClick={() => canControl && socket.emit('media:set-mode', { mode: id })}
            >
              <Icon size={16} aria-hidden="true" />
              <span className="hide-mobile">{fullLabel}</span>
              <span className="show-mobile-inline">{label}</span>
            </button>
          ))}
        </div>

        <div className="stage-topbar-actions">
          {mediaState.mode === 'screen' && (
            <>
              {localScreenStream ? (
                <button type="button" className="btn btn-danger btn-sm" onClick={onStopScreenShare}>
                  <MonitorOff size={16} /> <span>Durdur</span>
                </button>
              ) : supportsDisplayMedia ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!canControl}
                  onClick={onStartScreenShare}
                >
                  <Monitor size={16} /> <span>Ekran Paylaş</span>
                </button>
              ) : null}

              <button
                type="button"
                className={`btn btn-sm ${showStreamOptions ? 'btn-primary' : 'btn-secondary'}`}
                aria-expanded={showStreamOptions}
                onClick={() => setShowStreamOptions((v) => !v)}
                title="Yayın ve Kalite Ayarları"
              >
                <SlidersHorizontal size={15} />
                <span className="hide-mobile">Kalite</span>
              </button>
            </>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-icon hide-mobile"
            style={{ width: 40, height: 40, minWidth: 40 }}
            onClick={onToggleTheaterMode}
            title={theaterMode ? 'Paneli Göster' : 'Odak (Sinema) Modu'}
            aria-label={theaterMode ? 'Paneli Göster' : 'Odak Modu'}
          >
            {theaterMode ? <PanelRightOpen size={17} /> : <PanelRightClose size={17} />}
          </button>
        </div>
      </div>

      {/* Expandable Screen Quality & Options Drawer */}
      {mediaState.mode === 'screen' && showStreamOptions && (
        <div className="glass-panel room-settings-tray">
          <select
            className="input"
            style={{ width: 'auto', minHeight: 40, padding: '6px 12px', fontSize: '0.86rem' }}
            value={activeQuality.resolution}
            onChange={(e) => handleQualityPartChange('resolution', e.target.value)}
            aria-label="Çözünürlük Seçimi"
            title="Çözünürlük Seçimi"
          >
            {Object.entries(RESOLUTION_OPTIONS).map(([key, cfg]) => (
              <option key={key} value={key}>
                Çözünürlük: {cfg.label}
              </option>
            ))}
          </select>

          <select
            className="input"
            style={{ width: 'auto', minHeight: 40, padding: '6px 12px', fontSize: '0.86rem' }}
            value={activeQuality.fps}
            onChange={(e) => handleQualityPartChange('fps', e.target.value)}
            aria-label="FPS Seçimi"
            title="Kare Hızı (FPS) Sabitleme"
          >
            {Object.entries(FPS_OPTIONS).map(([key, cfg]) => (
              <option key={key} value={key}>
                FPS: {cfg.label}
              </option>
            ))}
          </select>

          <select
            className="input"
            style={{ width: 'auto', minHeight: 40, padding: '6px 12px', fontSize: '0.86rem' }}
            value={contentHint}
            onChange={(e) => onContentHintChange(e.target.value)}
            disabled={Boolean(localScreenStream)}
          >
            <option value="motion">Mod: Film / Akıcı Video</option>
            <option value="detail">Mod: Keskin Ekran / Metin</option>
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: '0.88rem', fontWeight: 600, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeSystemAudio}
              onChange={(e) => onIncludeSystemAudioChange(e.target.checked)}
              disabled={Boolean(localScreenStream)}
            />
            Sistem Sesi
          </label>
        </div>
      )}

      {mediaState.mode === 'youtube' && (
        <div className="glass-panel" style={{ borderRadius: 18, padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <form onSubmit={handlePlayYouTube} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 140, minHeight: 44 }}
              placeholder={canControl ? 'YouTube linki veya video ID yapıştır...' : 'Yönetici kontrolü bekleniyor...'}
              value={ytInput}
              onChange={(e) => setYtInput(e.target.value)}
              disabled={!canControl}
            />
            <button type="submit" className="btn btn-primary" style={{ minHeight: 44 }} disabled={!canControl}>
              <Play size={16} /> Aç
            </button>
            <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} disabled={!canControl} onClick={handleQueueYouTube}>
              <ListPlus size={16} /> Sıraya Ekle
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 44 }}
              onClick={() => ytPlayerRef.current && applyRemoteYtState(ytPlayerRef.current, mediaState)}
            >
              <RefreshCw size={16} /> Senkronize
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 44 }}
              onClick={() => setShowQueue((v) => !v)}
            >
              Sıra ({queue.length})
            </button>
          </form>

          {showQueue && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
              {queue.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>İzleme sırası boş.</div>
              ) : (
                queue.map((item) => (
                  <div
                    key={item.id}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', borderRadius: 10, background: 'var(--bg-card)' }}
                  >
                    <span style={{ fontSize: '0.82rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.title} • <small style={{ color: 'var(--text-muted)' }}>{item.addedBy}</small>
                    </span>
                    {canControl && (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ minHeight: 28, padding: '0 8px', fontSize: '0.75rem' }}
                          onClick={() => socket.emit('media:queue-play', { id: item.id })}
                        >
                          Oynat
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-icon"
                          style={{ width: 28, height: 28, minWidth: 28 }}
                          onClick={() => socket.emit('media:queue-remove', { id: item.id })}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {mediaState.mode === 'video' && (
        <div className="glass-panel" style={{ borderRadius: 18, padding: '10px 14px', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <form onSubmit={handlePlayDirectUrl} style={{ display: 'flex', gap: 8, flex: '1 1 260px', minWidth: 0, width: '100%' }}>
            <input
              className="input"
              style={{ flex: '1 1 0%', minWidth: 0, minHeight: 44 }}
              placeholder="Doğrudan MP4/WebM linki yapıştır..."
              value={videoUrlInput}
              onChange={(e) => setVideoUrlInput(e.target.value)}
              disabled={!canControl}
            />
            <button type="submit" className="btn btn-primary" style={{ minHeight: 44 }} disabled={!canControl}>
              <Play size={16} /> Oynat
            </button>
          </form>

          <label className="btn btn-secondary" style={{ minHeight: 44, cursor: canControl ? 'pointer' : 'not-allowed', opacity: canControl ? 1 : 0.5, whiteSpace: 'normal', textAlign: 'center' }}>
            <Upload size={16} /> Cihazdan Film Seç (P2P Yayınla)
            <input type="file" accept="video/*" hidden disabled={!canControl} onChange={handleLocalMoviePick} />
          </label>
        </div>
      )}

      {/* Main Theater Viewport */}
      <div
        className={`stage-viewport ${pseudoFullscreen ? 'pseudo-fullscreen' : ''} ${
          isFullscreen && forceRotateLandscape ? 'fs-rotate-landscape' : ''
        }`}
        ref={stageContainerRef}
        onClick={handleStageTap}
      >
        {/* Live Telemetry & P2P HUD (hidden while watching; shown on video tap or P2P error) */}
        {showTelemetryHud && (
          <div className="stage-hud" style={{ pointerEvents: 'auto' }}>
            {mediaState.mode === 'screen' && p2pState !== 'idle' && (
              <span className="badge">
                P2P: {p2pState === 'connected' ? 'Bağlı' : p2pState === 'failed' ? 'Koptu' : 'Bağlanıyor'}
              </span>
            )}
            {mediaState.mode === 'screen' && p2pState === 'failed' && onRestartP2P && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ minHeight: 26, padding: '0 10px', fontSize: '0.75rem' }}
                onClick={onRestartP2P}
              >
                <RefreshCw size={12} /> Yenile
              </button>
            )}
            {stats?.width && stats?.height && (
              <span className="badge">
                {stats.width}×{stats.height}
              </span>
            )}
            {stats?.fps != null && <span className="badge">{stats.fps} FPS</span>}
            {stats?.rttMs != null && <span className="badge">{stats.rttMs} ms gecikme</span>}
            {stats?.mbps != null && <span className="badge">{stats.mbps} Mbps</span>}
            {stats?.codec && <span className="badge">{stats.codec}</span>}
            {stats?.limitation === 'cpu' && (
              <span className="badge" style={{ background: 'rgba(239,68,68,0.85)' }}>CPU Sınırı</span>
            )}
            {stats?.limitation === 'bandwidth' && (
              <span className="badge" style={{ background: 'rgba(245,158,11,0.85)' }}>Ağ Sınırı</span>
            )}
          </div>
        )}

        {/* Screen / P2P Movie Stream */}
        {mediaState.mode === 'screen' && (
          activeScreenStream ? (
            <>
              <video
                ref={screenVideoRef}
                className={`stage-video ${videoFit === 'cover' ? 'fit-cover' : ''}`}
                autoPlay
                playsInline
                muted
              />
              {needsPlayTap && (
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  style={{ position: 'absolute', zIndex: 10 }}
                  onClick={() => {
                    screenVideoRef.current?.play().then(() => setNeedsPlayTap(false)).catch(() => {});
                  }}
                >
                  <Play size={20} /> Yayını Başlat
                </button>
              )}
            </>
          ) : (
            <div className="stage-empty">
              <img src="/assets/splash-desktop.jpg" alt="" className="stage-empty-bg" />
              <div className="stage-empty-card">
                <Monitor size={50} style={{ color: 'var(--accent)' }} />
                <div style={{ fontWeight: 800, fontSize: '1.2rem' }}>Ekran Paylaşımı Hazır</div>
                <div style={{ fontSize: '0.92rem', opacity: 0.85, lineHeight: 1.5 }}>
                  {supportsDisplayMedia
                    ? 'Sınırsız FPS & çözünürlükle ekranını, pencereyi ve sistem sesini arkadaşlarınla paylaş.'
                    : "Telefon ekranından yayın başlatma Android WebView kısıtlaması nedeniyle desteklenmiyor. PC'den açılan ekran paylaşımını buradan tam kalite izleyebilir veya YouTube sekmesine geçebilirsin."}
                </div>
                {canControl && supportsDisplayMedia && (
                  <button type="button" className="btn btn-primary btn-lg" onClick={onStartScreenShare}>
                    <Monitor size={20} /> Ekran Paylaşımını Başlat
                  </button>
                )}
              </div>
            </div>
          )
        )}

        {/* YouTube Player */}
        {mediaState.mode === 'youtube' && (
          mediaState.videoId ? (
            <div ref={ytHostRef} className="yt-host" />
          ) : (
            <div className="stage-empty">
              <img src="/assets/splash-desktop.jpg" alt="" className="stage-empty-bg" />
              <div className="stage-empty-card">
                <Youtube size={52} style={{ color: '#ef4444' }} />
                <div style={{ fontWeight: 800, fontSize: '1.2rem' }}>Birlikte YouTube İzle</div>
                <div style={{ fontSize: '0.92rem', opacity: 0.85, lineHeight: 1.5 }}>
                  Yukarıdaki kutuya YouTube linkini yapıştır — oynatma, durdurma ve sarma herkeste aynı anda senkronize olur.
                </div>
              </div>
            </div>
          )
        )}

        {/* Direct Video / Local P2P Movie */}
        {mediaState.mode === 'video' && (
          localMovieUrl ? (
            <video
              ref={directVideoRef}
              src={localMovieUrl}
              controls
              playsInline
              className={`stage-video ${videoFit === 'cover' ? 'fit-cover' : ''}`}
            />
          ) : remoteScreen?.stream ? (
            <video
              ref={screenVideoRef}
              className={`stage-video ${videoFit === 'cover' ? 'fit-cover' : ''}`}
              autoPlay
              playsInline
              muted
            />
          ) : mediaState.videoUrl ? (
            <video
              ref={directVideoRef}
              src={mediaState.videoUrl}
              controls={canControl}
              playsInline
              className={`stage-video ${videoFit === 'cover' ? 'fit-cover' : ''}`}
              onPlay={(e) => {
                if (!isApplyingRemoteRef.current && canControl) {
                  socket.emit('media:sync', {
                    mode: 'video',
                    action: 'play',
                    currentTime: e.currentTarget.currentTime,
                    videoUrl: mediaState.videoUrl,
                  });
                }
              }}
              onPause={(e) => {
                if (!isApplyingRemoteRef.current && canControl) {
                  socket.emit('media:sync', {
                    mode: 'video',
                    action: 'pause',
                    currentTime: e.currentTarget.currentTime,
                    videoUrl: mediaState.videoUrl,
                  });
                }
              }}
              onSeeked={(e) => {
                if (!isApplyingRemoteRef.current && canControl) {
                  socket.emit('media:sync', {
                    mode: 'video',
                    action: e.currentTarget.paused ? 'pause' : 'play',
                    currentTime: e.currentTarget.currentTime,
                    videoUrl: mediaState.videoUrl,
                  });
                }
              }}
            />
          ) : (
            <div className="stage-empty">
              <img src="/assets/splash-desktop.jpg" alt="" className="stage-empty-bg" />
              <div className="stage-empty-card">
                <Film size={50} style={{ color: 'var(--accent)' }} />
                <div style={{ fontWeight: 800, fontSize: '1.2rem' }}>Film / Video Oynatıcı</div>
                <div style={{ fontSize: '0.92rem', opacity: 0.85, lineHeight: 1.5 }}>
                  Bilgisayarındaki filmi yüklemeden doğrudan P2P yayınla veya yukarıdan MP4/WebM linki aç.
                </div>
                {canControl && (
                  <label className="btn btn-primary btn-lg" style={{ cursor: 'pointer' }}>
                    <Upload size={20} /> Bilgisayardan Film Seç
                    <input type="file" accept="video/*" hidden onChange={handleLocalMoviePick} />
                  </label>
                )}
              </div>
            </div>
          )
        )}

        {/* Minimalist 2s Floating Chat Toast Overlay (Focus / Fullscreen / Mobile) */}
        {chatToasts.length > 0 && (isFullscreen || theaterMode || !chatVisible || isNarrowMobileViewport()) && (
          <div className="stage-chat-toasts" aria-live="polite">
            {chatToasts.map((t) => (
              <div key={t.id} className="stage-chat-toast">
                <img
                  src={resolveMediaUrl(t.avatarUrl)}
                  alt={t.displayName}
                  className="stage-chat-toast-avatar"
                />
                <div className="stage-chat-toast-body">
                  <span className="stage-chat-toast-name">{t.displayName}</span>
                  <span className="stage-chat-toast-text">{t.text}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Floating Cinema Reactions */}
        <div className="reactions-layer">
          {reactions.map((r) => (
            <div key={r.id} className="floating-reaction" style={{ left: `${r.left}%` }}>
              {r.emoji}
            </div>
          ))}
        </div>

        {/* On-video corner controls: Fullscreen + PiP (hidden while watching until tapped) */}
        {showCornerControls && (
          <div className="stage-corner-controls">
            {mediaState.mode !== 'youtube' && (
              <button
                type="button"
                className="stage-corner-btn icon-only"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePip();
                }}
                title="Pencere İçinde Pencere (PiP)"
              >
                <PictureInPicture2 size={17} />
              </button>
            )}
            <button
              type="button"
              className="stage-corner-btn"
              onClick={(e) => {
                e.stopPropagation();
                toggleFullscreen();
              }}
              title="Tam Ekran"
            >
              <Maximize2 size={17} />
              <span>Tam Ekran</span>
            </button>
          </div>
        )}

        {/* Transparent top tap-zone for YouTube iframe so tapping top edge opens HUD */}
        {mediaState.mode === 'youtube' && (isFullscreen || hasActiveVideo) && !hudVisible && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              showHudTemporarily();
            }}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: 40,
              zIndex: 14,
              cursor: 'pointer',
            }}
            title="Kontrolleri göster"
          />
        )}

        {/* Fullscreen Tap-to-Show Interactive Controls Overlay (100% hidden until video tapped) */}
        {isFullscreen && hudVisible && (
          <>
            <button
              type="button"
              className="fs-hud-toggle-pill"
              onClick={(e) => {
                e.stopPropagation();
                clearTimeout(hudHideTimerRef.current);
                setHudVisible(false);
              }}
            >
              <SlidersHorizontal size={15} />
              <span>Gizle</span>
            </button>

            <div
              className="fs-hud-bar"
              onClick={(e) => {
                e.stopPropagation();
                showHudTemporarily();
              }}
            >
                <div className="fs-hud-group">
                  <button
                    type="button"
                    className={`btn btn-sm ${micOn ? 'btn-primary' : 'btn-danger'}`}
                    onClick={onToggleMic}
                    title={micOn ? 'Mikrofonu Kapat' : 'Mikrofonu Aç'}
                  >
                    {micOn ? <Mic size={16} /> : <MicOff size={16} />}
                    <span>{micOn ? 'Mik Açık' : 'Mik Kapalı'}</span>
                  </button>

                  <button
                    type="button"
                    className={`btn btn-sm ${deafened ? 'btn-danger' : 'btn-secondary'}`}
                    onClick={onToggleDeafen}
                    title={deafened ? 'Kulaklık Sesini Aç' : 'Tüm Sesleri Kapat'}
                  >
                    {deafened ? <HeadphoneOff size={16} /> : <Headphones size={16} />}
                    <span>{deafened ? 'Ses Kapalı' : 'Kulaklık'}</span>
                  </button>
                </div>

                <div className="fs-hud-group">
                  <button
                    type="button"
                    className="btn btn-secondary btn-icon"
                    style={{ width: 38, height: 38, minWidth: 38 }}
                    onClick={() => onMasterVolumeChange?.(Math.max(0, Number((masterVolume - 0.15).toFixed(2))))}
                    title="Sesi Kıs"
                  >
                    <Volume1 size={16} />
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={deafened ? 0 : masterVolume}
                    onChange={(e) => onMasterVolumeChange?.(Number(e.target.value))}
                    style={{ width: 88, minWidth: 68 }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-icon"
                    style={{ width: 38, height: 38, minWidth: 38 }}
                    onClick={() => onMasterVolumeChange?.(Math.min(2, Number((masterVolume + 0.15).toFixed(2))))}
                    title="Sesi Aç"
                  >
                    <Volume2 size={16} />
                  </button>
                  <span style={{ fontSize: '0.78rem', color: '#e2e8f0', minWidth: 36, fontWeight: 700 }}>
                    {deafened ? '0%' : `${Math.round(masterVolume * 100)}%`}
                  </span>
                </div>

                <div className="fs-hud-group">
                  <select
                    className="input"
                    style={{ width: 'auto', minHeight: 38, padding: '4px 10px', fontSize: '0.82rem', background: 'rgba(15,23,42,0.9)', color: '#fff' }}
                    value={activeQuality.resolution}
                    onChange={(e) => handleQualityPartChange('resolution', e.target.value)}
                    aria-label="Tam Ekran Çözünürlük"
                    title="Çözünürlük"
                  >
                    {Object.entries(RESOLUTION_OPTIONS).map(([key, cfg]) => (
                      <option key={key} value={key}>
                        {cfg.label}
                      </option>
                    ))}
                  </select>

                  <select
                    className="input"
                    style={{ width: 'auto', minHeight: 38, padding: '4px 10px', fontSize: '0.82rem', background: 'rgba(15,23,42,0.9)', color: '#fff' }}
                    value={activeQuality.fps}
                    onChange={(e) => handleQualityPartChange('fps', e.target.value)}
                    aria-label="Tam Ekran FPS"
                    title="FPS Sabitle"
                  >
                    {Object.entries(FPS_OPTIONS).map(([key, cfg]) => (
                      <option key={key} value={key}>
                        {cfg.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setVideoFit((f) => (f === 'contain' ? 'cover' : 'contain'))}
                    title="Ekran Boyutu (Sığdır / Tam Doldur)"
                  >
                    <Scaling size={15} />
                    <span>{videoFit === 'contain' ? 'Sığdır' : 'Tam Doldur'}</span>
                  </button>

                  {isNarrowMobileViewport() && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleToggleManualRotate}
                      title="Yatay / Dikey Döndür"
                    >
                      <RotateCw size={15} />
                      <span>{forceRotateLandscape ? 'Dikey' : 'Yatay'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={toggleFullscreen}
                    title="Tam Ekrandan Çık"
                  >
                    <Minimize2 size={15} />
                    <span>Çık</span>
                  </button>
                </div>
              </div>
          </>
        )}
      </div>
    </div>
  );
}
