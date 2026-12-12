import { apiFetch } from './api';

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
    Boolean(typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.())
  );
}

export const RESOLUTION_OPTIONS = {
  source: { label: 'Orijinal', width: null, height: null },
  '4k': { label: '4K (2160p)', width: 3840, height: 2160 },
  '2k': { label: '2K (1440p)', width: 2560, height: 1440 },
  '1080p': { label: '1080p', width: 1920, height: 1080 },
  '720p': { label: '720p', width: 1280, height: 720 },
  '480p': { label: '480p', width: 854, height: 480 },
};

export const FPS_OPTIONS = {
  unlimited: { label: 'Sınırsız FPS', fps: null, maxFps: 144 },
  '120': { label: '120 FPS', fps: 120, maxFps: 120 },
  '60': { label: '60 FPS', fps: 60, maxFps: 60 },
  '30': { label: '30 FPS', fps: 30, maxFps: 30 },
};

const LEGACY_PRESET_MAP = {
  unlimited: 'source@unlimited',
  '4k60': '4k@60',
  '1080p120': '1080p@120',
  '1080p60': '1080p@60',
  '720p60': '720p@60',
  '480p30': '480p@30',
};

export function parseQualityKey(quality) {
  if (quality && typeof quality === 'object') {
    const resolution = RESOLUTION_OPTIONS[quality.resolution] ? quality.resolution : 'source';
    const fps = FPS_OPTIONS[String(quality.fps)] ? String(quality.fps) : 'unlimited';
    return { resolution, fps };
  }
  const normalized = LEGACY_PRESET_MAP[String(quality || '')] || String(quality || 'source@unlimited');
  const [rawRes, rawFps] = normalized.split('@');
  const resolution = RESOLUTION_OPTIONS[rawRes] ? rawRes : 'source';
  const fps = FPS_OPTIONS[rawFps] ? rawFps : 'unlimited';
  return { resolution, fps };
}

export function formatQualityKey(resolution, fps) {
  const safeRes = RESOLUTION_OPTIONS[resolution] ? resolution : 'source';
  const safeFps = FPS_OPTIONS[String(fps)] ? String(fps) : 'unlimited';
  return `${safeRes}@${safeFps}`;
}

export function resolveQualityConfig(quality) {
  const { resolution, fps } = parseQualityKey(quality);
  const resCfg = RESOLUTION_OPTIONS[resolution];
  const fpsCfg = FPS_OPTIONS[fps];

  const baseBitrateByRes = {
    source: 12_000_000,
    '4k': 16_000_000,
    '2k': 12_500_000,
    '1080p': 8_000_000,
    '720p': 4_200_000,
    '480p': 2_000_000,
  };
  const fpsScale = fps === '30' ? 0.65 : fps === '120' ? 1.35 : 1;
  const maxBitrate = Math.round((baseBitrateByRes[resolution] || 12_000_000) * fpsScale);

  return {
    key: `${resolution}@${fps}`,
    resolution,
    fpsKey: fps,
    width: resCfg.width,
    height: resCfg.height,
    frameRate: fpsCfg.fps,
    maxFrameRate: fpsCfg.maxFps,
    maxBitrate,
    label: `${resCfg.label} • ${fpsCfg.label}`,
  };
}

export const SCREEN_PRESETS = {
  'source@unlimited': resolveQualityConfig('source@unlimited'),
  '4k@60': resolveQualityConfig('4k@60'),
  '2k@60': resolveQualityConfig('2k@60'),
  '2k@30': resolveQualityConfig('2k@30'),
  '1080p@120': resolveQualityConfig('1080p@120'),
  '1080p@60': resolveQualityConfig('1080p@60'),
  '1080p@30': resolveQualityConfig('1080p@30'),
  '720p@60': resolveQualityConfig('720p@60'),
  '720p@30': resolveQualityConfig('720p@30'),
  '480p@30': resolveQualityConfig('480p@30'),
};

export class WebRTCManager {
  constructor({
    socket,
    myUserId,
    onRemoteScreen,
    onSpeakingChange,
    onDuckingChange,
    onConnectionStateChange,
    onStats,
    onScreenEnded,
  }) {
    this.socket = socket;
    this.myUserId = Number(myUserId);
    this.onRemoteScreen = onRemoteScreen;
    this.onSpeakingChange = onSpeakingChange;
    this.onDuckingChange = onDuckingChange;
    this.onConnectionStateChange = onConnectionStateChange;
    this.onStats = onStats;
    this.onScreenEnded = onScreenEnded;

    this.peers = new Map();
    this.iceServers = DEFAULT_ICE_SERVERS;
    this.remoteStreamKinds = new Map(); // streamId -> 'voice' | 'screen'
    this.localVoiceStream = null;
    this.localScreenStream = null;
    this.localScreenRawStream = null;
    this.localScreenAudioNodes = null;
    this.nativeScreenCleanup = null;
    this.screenPreset = 'source@unlimited';
    this.contentHint = 'motion';
    this.masterVolume = 1;
    this.deafened = false;

    this.duckingEnabled = true;
    this.duckRatio = 0.72;
    this.isDucking = false;
    this.mySpeaking = false;
    this.remoteSpeakingMap = new Map();
    this.duckReleaseTimer = null;

    this.audioCtx = null;
    this.voiceAnalyser = null;
    this.statsTimer = null;
    this.speakingTimer = null;
    this.prevBytesSent = new Map();
    this.prevBytesRecv = new Map();

    this._onSignal = this._handleSignal.bind(this);
    this._onStreamMeta = this._handleStreamMeta.bind(this);
    this._onQualityRequest = this._handleQualityRequest.bind(this);
    this._onUserGestureUnlock = this._unlockAudioPlayback.bind(this);
    this.socket.on('webrtc:signal', this._onSignal);
    this.socket.on('webrtc:stream-meta', this._onStreamMeta);
    this.socket.on('webrtc:quality-request', this._onQualityRequest);

    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this._onUserGestureUnlock, { passive: true });
      window.addEventListener('touchstart', this._onUserGestureUnlock, { passive: true });
      window.addEventListener('click', this._onUserGestureUnlock, { passive: true });
    }

    this.speakingTimer = setInterval(() => this._pollSpeakingLevels(), 80);
    this.statsTimer = setInterval(() => this._pollStats(), 1000);
    this._iceReady = this.loadIceServers();
  }

  _unlockAudioPlayback() {
    if (this.audioCtx?.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    for (const peer of this.peers.values()) {
      for (const entry of peer.audioGains.values()) {
        if (entry.audioEl && entry.audioEl.paused) {
          entry.audioEl.play().catch(() => {});
        }
      }
    }
  }

  async loadIceServers() {
    try {
      const res = await apiFetch('/api/ice-servers');
      if (Array.isArray(res?.iceServers) && res.iceServers.length > 0) {
        this.iceServers = res.iceServers;
      }
    } catch {}
  }

  _ensureAudioContext() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        this.audioCtx = new Ctx({ latencyHint: isMobileDevice() ? 'playback' : 'interactive' });
      }
    }
    if (this.audioCtx?.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  async syncParticipants(participants) {
    await this._iceReady;
    const activeIds = new Set(participants.map((p) => Number(p.userId)));

    for (const remoteId of this.peers.keys()) {
      if (!activeIds.has(remoteId)) {
        this._closePeer(remoteId);
      }
    }

    for (const p of participants) {
      const rid = Number(p.userId);
      if (rid === this.myUserId) continue;
      if (!this.peers.has(rid)) {
        this._createPeer(rid);
      }
    }
  }

  _emitConnectionSummary() {
    if (!this.onConnectionStateChange) return;
    const states = Array.from(this.peers.values()).map((p) => p.pc.connectionState || p.pc.iceConnectionState);
    if (states.length === 0) {
      this.onConnectionStateChange('idle');
    } else if (states.some((s) => s === 'connected')) {
      this.onConnectionStateChange('connected');
    } else if (states.some((s) => s === 'failed' || s === 'disconnected')) {
      this.onConnectionStateChange('failed');
    } else {
      this.onConnectionStateChange('connecting');
    }
  }

  _preferHardwareVideoCodecs(pc) {
    try {
      const capabilities =
        RTCRtpSender.getCapabilities?.('video') || RTCRtpReceiver.getCapabilities?.('video');
      const codecs = capabilities?.codecs;
      if (!codecs || codecs.length === 0 || !pc.getTransceivers) return;

      const auxMimes = new Set(['video/rtx', 'video/red', 'video/ulpfec', 'video/flexfec-03']);
      const primary = [];
      const auxiliary = [];
      for (const c of codecs) {
        const mime = (c.mimeType || '').toLowerCase();
        if (auxMimes.has(mime)) auxiliary.push(c);
        else primary.push(c);
      }

      const rank = (c) => {
        const mime = (c.mimeType || '').toLowerCase();
        const fmtp = (c.sdpFmtpLine || '').toLowerCase();
        if (mime === 'video/h264' && fmtp.includes('packetization-mode=1')) return 0;
        if (mime === 'video/h264') return 1;
        if (mime === 'video/vp8') return 2;
        if (mime === 'video/vp9') return 3;
        return 4;
      };

      primary.sort((a, b) => rank(a) - rank(b));
      const ordered = [...primary, ...auxiliary];

      for (const transceiver of pc.getTransceivers()) {
        const kind = transceiver.sender?.track?.kind || transceiver.receiver?.track?.kind;
        if (kind === 'video' && transceiver.setCodecPreferences) {
          try {
            transceiver.setCodecPreferences(ordered);
          } catch {}
        }
      }
    } catch {}
  }

  _tuneVideoSdp(sdp, maxBitrateBps) {
    if (!sdp) return sdp;
    const maxKbps = Math.max(1500, Math.round((maxBitrateBps || 12_000_000) / 1000));
    const startKbps = Math.min(2500, Math.round(maxKbps * 0.4));
    const minKbps = Math.min(1200, Math.round(maxKbps * 0.2));

    const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
    const lines = sdp.split(/\r?\n/);

    // Collect primary video codec payload types (h264/vp8/vp9/av1)
    const videoPts = new Set();
    let inVideoScan = false;
    for (const line of lines) {
      if (line.startsWith('m=')) {
        inVideoScan = line.startsWith('m=video ');
        continue;
      }
      if (!inVideoScan) continue;
      const m = /^a=rtpmap:(\d+)\s+(H264|VP8|VP9|AV1)\//i.exec(line);
      if (m) videoPts.add(m[1]);
    }

    const out = [];
    let inVideo = false;
    let addedBandwidth = false;

    for (const line of lines) {
      if (line.startsWith('m=')) {
        inVideo = line.startsWith('m=video ');
        addedBandwidth = false;
        out.push(line);
        continue;
      }

      if (inVideo) {
        if (line.startsWith('b=AS:') || line.startsWith('b=TIAS:')) {
          continue;
        }
        if (line.startsWith('c=IN ') && !addedBandwidth) {
          out.push(line);
          out.push(`b=AS:${maxKbps}`);
          addedBandwidth = true;
          continue;
        }
        const fmtpMatch = /^a=fmtp:(\d+)\s+(.+)$/.exec(line);
        if (
          fmtpMatch &&
          videoPts.has(fmtpMatch[1]) &&
          !line.includes('x-google-start-bitrate')
        ) {
          out.push(
            `${line};x-google-min-bitrate=${minKbps};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`
          );
          continue;
        }
      }

      out.push(line);
    }

    return out.join(eol);
  }

  _tuneAudioSdp(sdp) {
    if (!sdp) return sdp;
    const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
    const lines = sdp.split(/\r?\n/);
    const opusPts = new Set();
    let inAudio = false;
    for (const line of lines) {
      if (line.startsWith('m=')) {
        inAudio = line.startsWith('m=audio ');
        continue;
      }
      if (!inAudio) continue;
      const m = /^a=rtpmap:(\d+)\s+opus\//i.exec(line);
      if (m) opusPts.add(m[1]);
    }
    if (opusPts.size === 0) return sdp;

    return lines
      .map((line) => {
        const fm = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
        if (!fm || !opusPts.has(fm[1])) return line;
        const params = new Map();
        for (const part of fm[2].split(';')) {
          const [k, v] = part.split('=');
          if (k && k.trim()) params.set(k.trim(), (v || '').trim());
        }
        params.set('useinbandfec', '1');
        params.set('stereo', '1');
        params.set('sprop-stereo', '1');
        params.set('maxaveragebitrate', '128000');
        params.delete('usedtx');
        const joined = Array.from(params.entries())
          .map(([k, v]) => (v ? `${k}=${v}` : k))
          .join(';');
        return `a=fmtp:${fm[1]} ${joined}`;
      })
      .join(eol);
  }

  _scheduleNegotiation(peerState) {
    if (peerState.negotiateTimer) clearTimeout(peerState.negotiateTimer);
    peerState.negotiateTimer = setTimeout(async () => {
      peerState.negotiateTimer = null;
      const { pc, remoteUserId } = peerState;
      if (peerState.makingOffer || pc.signalingState !== 'stable') return;
      try {
        peerState.makingOffer = true;
        this._preferHardwareVideoCodecs(pc);
        this._sendStreamMetadata(remoteUserId);
        const cfg = resolveQualityConfig(peerState.requestedPreset || this.screenPreset);
        try {
          const offer = await pc.createOffer();
          const tunedSdp = this._tuneAudioSdp(this._tuneVideoSdp(offer.sdp, cfg.maxBitrate));
          await pc.setLocalDescription({ type: offer.type, sdp: tunedSdp });
        } catch {
          await pc.setLocalDescription();
        }
        this.socket.emit('webrtc:signal', {
          toUserId: remoteUserId,
          data: { description: pc.localDescription },
        });
      } catch (err) {
        console.warn('Negotiation error:', err);
      } finally {
        peerState.makingOffer = false;
      }
    }, 50);
  }

  restartAllPeers() {
    for (const peer of this.peers.values()) {
      try {
        peer.pc.restartIce?.();
        this._scheduleNegotiation(peer);
      } catch {}
    }
  }

  _createPeer(remoteUserId) {
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4,
    });

    const peerState = {
      remoteUserId,
      pc,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      negotiateTimer: null,
      voiceSenders: [],
      screenSenders: [],
      audioGains: new Map(), // streamId -> { gainNode, analyser, audioEl, kind }
      userVolume: 1,
      localMuted: false,
      requestedPreset: null,
      remoteScreenStream: null,
      remoteScreenAudioStream: null,
    };

    this.peers.set(remoteUserId, peerState);

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        this.socket.emit('webrtc:signal', {
          toUserId: remoteUserId,
          data: { candidate },
        });
      }
    };

    pc.onnegotiationneeded = () => {
      this._scheduleNegotiation(peerState);
    };

    pc.ontrack = (event) => {
      const stream = event.streams?.[0] || new MediaStream([event.track]);
      const kindMeta = this.remoteStreamKinds.get(stream.id);
      const isScreen =
        kindMeta === 'screen' ||
        event.track.kind === 'video' ||
        peerState.remoteScreenStream?.id === stream.id;

      if (isScreen) {
        if (event.track.kind === 'video') {
          peerState.remoteScreenStream = stream;
          event.track.onended = () => {
            if (peerState.remoteScreenStream?.id === stream.id) {
              peerState.remoteScreenStream = null;
              this.onRemoteScreen?.(null);
            }
          };
          this.onRemoteScreen?.({
            userId: remoteUserId,
            stream,
          });
        } else if (event.track.kind === 'audio') {
          this._attachRemoteAudio(peerState, stream, 'screen');
        }
      } else if (event.track.kind === 'audio') {
        this._attachRemoteAudio(peerState, stream, 'voice');
      }
    };

    pc.oniceconnectionstatechange = () => {
      this._emitConnectionSummary();
      if (pc.iceConnectionState === 'connected' && this.localScreenStream) {
        this._applySenderPreset(peerState, peerState.requestedPreset || this.screenPreset);
      } else if (pc.iceConnectionState === 'failed') {
        pc.restartIce?.();
        this._scheduleNegotiation(peerState);
      }
    };

    pc.onconnectionstatechange = () => {
      this._emitConnectionSummary();
      if (pc.connectionState === 'connected' && this.localScreenStream) {
        this._applySenderPreset(peerState, peerState.requestedPreset || this.screenPreset);
      }
    };

    // Attach existing local tracks if any
    if (this.localVoiceStream) {
      this._addStreamToPeer(peerState, this.localVoiceStream, 'voice');
    }
    if (this.localScreenStream) {
      this._addStreamToPeer(peerState, this.localScreenStream, 'screen');
    }

    this._emitConnectionSummary();
    return peerState;
  }

  _sendStreamMetadata(toUserId = null) {
    if (this.localVoiceStream) {
      this.socket.emit('webrtc:stream-meta', {
        toUserId,
        streamId: this.localVoiceStream.id,
        kind: 'voice',
      });
    }
    if (this.localScreenStream) {
      this.socket.emit('webrtc:stream-meta', {
        toUserId,
        streamId: this.localScreenStream.id,
        kind: 'screen',
      });
    }
  }

  _handleStreamMeta({ fromUserId, streamId, kind }) {
    if (!streamId || !kind) return;
    this.remoteStreamKinds.set(streamId, kind);

    // If track arrived before meta, reclassify screen audio/video cleanly
    const peer = this.peers.get(Number(fromUserId));
    if (peer && kind === 'screen') {
      const gainInfo = peer.audioGains.get(streamId);
      if (gainInfo) gainInfo.kind = 'screen';
    }
  }

  async _handleSignal({ fromUserId, data }) {
    await this._iceReady;
    const rid = Number(fromUserId);
    let peer = this.peers.get(rid);
    if (!peer) {
      peer = this._createPeer(rid);
    }

    const { pc } = peer;
    const isPolite = this.myUserId < rid;

    try {
      if (data.description) {
        const readyForOffer =
          !peer.makingOffer &&
          (pc.signalingState === 'stable' || peer.isSettingRemoteAnswerPending);
        const offerCollision = data.description.type === 'offer' && !readyForOffer;
        peer.ignoreOffer = !isPolite && offerCollision;
        if (peer.ignoreOffer) return;

        peer.isSettingRemoteAnswerPending = data.description.type === 'answer';
        await pc.setRemoteDescription(data.description);
        peer.isSettingRemoteAnswerPending = false;

        if (data.description.type === 'offer') {
          this._preferHardwareVideoCodecs(pc);
          this._sendStreamMetadata(rid);
          const cfg = resolveQualityConfig(peer.requestedPreset || this.screenPreset);
          try {
            const answer = await pc.createAnswer();
            const tunedSdp = this._tuneAudioSdp(this._tuneVideoSdp(answer.sdp, cfg.maxBitrate));
            await pc.setLocalDescription({ type: answer.type, sdp: tunedSdp });
          } catch {
            await pc.setLocalDescription();
          }
          this.socket.emit('webrtc:signal', {
            toUserId: rid,
            data: { description: pc.localDescription },
          });
        }

        if (this.localScreenStream) {
          this._applySenderPreset(peer, peer.requestedPreset || this.screenPreset);
        }
      } else if (data.candidate) {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          if (!peer.ignoreOffer) throw err;
        }
      }
    } catch (err) {
      console.warn('WebRTC signal error:', err);
    }
  }

  _attachRemoteAudio(peerState, stream, kind) {
    if (peerState.audioGains.has(stream.id)) return;

    const audioEl = new Audio();
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.srcObject = stream;

    let gainNode = null;
    let analyser = null;
    // Mobile (Android WebView/Chrome): Web Audio output of remote WebRTC streams
    // causes choppy/crackling sound. Play directly via the <audio> element instead
    // and only use Web Audio for voice-activity analysis (silent sink).
    const mobile = isMobileDevice();
    const useWebAudioOutput = !mobile;
    const needsAnalyser = kind === 'voice';

    if (useWebAudioOutput || needsAnalyser) {
      const ctx = this._ensureAudioContext();
      if (ctx) {
        try {
          const source = ctx.createMediaStreamSource(stream);
          analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          if (useWebAudioOutput) {
            // Desktop: GainNode drives volume (0%..200% boost)
            audioEl.muted = true;
            gainNode = ctx.createGain();
            analyser.connect(gainNode);
            gainNode.connect(ctx.destination);
          } else {
            const silentSink = ctx.createGain();
            silentSink.gain.value = 0;
            analyser.connect(silentSink);
            silentSink.connect(ctx.destination);
          }
        } catch {
          gainNode = null;
          audioEl.muted = false;
        }
      }
    }

    const entry = {
      stream,
      kind,
      audioEl,
      gainNode,
      analyser,
      dataArray: analyser ? new Uint8Array(analyser.frequencyBinCount) : null,
    };
    peerState.audioGains.set(stream.id, entry);
    this._applyPeerGain(peerState);
    audioEl.play().catch(() => {});
  }

  _applyPeerGain(peerState) {
    const baseEffective = this.deafened || peerState.localMuted ? 0 : peerState.userVolume * this.masterVolume;
    const duckFactor = this.duckingEnabled && this.isDucking ? this.duckRatio : 1;

    for (const entry of peerState.audioGains.values()) {
      const target = entry.kind === 'screen' ? baseEffective * duckFactor : baseEffective;
      if (entry.gainNode) {
        const boosted = entry.kind === 'screen' ? target * 1.2 : target;
        const clamped = Math.max(0, Math.min(2.8, boosted));
        if (this.audioCtx) {
          entry.gainNode.gain.setTargetAtTime(clamped, this.audioCtx.currentTime, 0.035);
        } else {
          entry.gainNode.gain.value = clamped;
        }
      } else {
        entry.audioEl.volume = Math.max(0, Math.min(1, target));
        entry.audioEl.muted = target === 0;
      }
    }
  }

  _applyAllPeerGains() {
    for (const peer of this.peers.values()) {
      this._applyPeerGain(peer);
    }
  }

  setDuckingEnabled(enabled) {
    this.duckingEnabled = Boolean(enabled);
    if (!this.duckingEnabled && this.isDucking) {
      clearTimeout(this.duckReleaseTimer);
      this.duckReleaseTimer = null;
      this.isDucking = false;
      this._applyAllPeerGains();
      this.onDuckingChange?.(false);
    } else {
      this._updateDuckingState();
    }
  }

  _updateDuckingState() {
    const anyoneSpeaking =
      this.mySpeaking || Array.from(this.remoteSpeakingMap.values()).some(Boolean);

    if (this.duckingEnabled && anyoneSpeaking) {
      if (this.duckReleaseTimer) {
        clearTimeout(this.duckReleaseTimer);
        this.duckReleaseTimer = null;
      }
      if (!this.isDucking) {
        this.isDucking = true;
        this._applyAllPeerGains();
        this.onDuckingChange?.(true);
      }
    } else if (this.isDucking && !this.duckReleaseTimer) {
      this.duckReleaseTimer = setTimeout(() => {
        this.duckReleaseTimer = null;
        this.isDucking = false;
        this._applyAllPeerGains();
        this.onDuckingChange?.(false);
      }, 150);
    }
  }

  setMasterVolume(vol) {
    this.masterVolume = Math.max(0, Math.min(2, Number(vol)));
    for (const peer of this.peers.values()) {
      this._applyPeerGain(peer);
    }
  }

  setDeafened(deafened) {
    this.deafened = Boolean(deafened);
    for (const peer of this.peers.values()) {
      this._applyPeerGain(peer);
    }
  }

  setPeerVolume(remoteUserId, volume) {
    const peer = this.peers.get(Number(remoteUserId));
    if (!peer) return;
    peer.userVolume = Math.max(0, Math.min(2, Number(volume)));
    this._applyPeerGain(peer);
  }

  setPeerLocalMute(remoteUserId, muted) {
    const peer = this.peers.get(Number(remoteUserId));
    if (!peer) return;
    peer.localMuted = Boolean(muted);
    this._applyPeerGain(peer);
  }

  async enableMicrophone({ deviceId = '', echoCancellation = true, noiseSuppression = true } = {}) {
    this.disableMicrophone();

    const audioConstraints = {
      echoCancellation,
      noiseSuppression,
      autoGainControl: true,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    };

    const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
    this.localVoiceStream = stream;

    const ctx = this._ensureAudioContext();
    if (ctx) {
      try {
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        this.voiceAnalyser = {
          analyser,
          dataArray: new Uint8Array(analyser.frequencyBinCount),
        };
      } catch {
        this.voiceAnalyser = null;
      }
    }

    for (const peer of this.peers.values()) {
      this._addStreamToPeer(peer, stream, 'voice');
    }
    return stream;
  }

  disableMicrophone() {
    if (!this.localVoiceStream) return;
    for (const peer of this.peers.values()) {
      for (const sender of peer.voiceSenders) {
        try {
          peer.pc.removeTrack(sender);
        } catch {}
      }
      peer.voiceSenders = [];
    }
    this.localVoiceStream.getTracks().forEach((t) => t.stop());
    this.localVoiceStream = null;
    this.voiceAnalyser = null;
    this.mySpeaking = false;
    this.onSpeakingChange?.(this.myUserId, false);
    this._updateDuckingState();
  }

  _buildVideoConstraints(cfg) {
    const fpsConstraint = cfg?.frameRate
      ? { ideal: cfg.frameRate, max: cfg.frameRate }
      : { ideal: 60, max: cfg?.maxFrameRate || 144 };

    if (!cfg || (!cfg.width && !cfg.height)) {
      return { frameRate: fpsConstraint };
    }
    return {
      width: { ideal: cfg.width, max: cfg.width },
      height: { ideal: cfg.height, max: cfg.height },
      frameRate: fpsConstraint,
    };
  }

  async startScreenShare({ preset = 'source@unlimited', includeAudio = true, contentHint = 'motion' } = {}) {
    this.stopScreenShare();
    const cfg = resolveQualityConfig(preset);
    this.screenPreset = cfg.key;
    this.contentHint = contentHint;

    if (
      typeof window !== 'undefined' &&
      !navigator.mediaDevices?.getDisplayMedia &&
      window.YahxiAndroid?.startScreenCapture
    ) {
      return this._startAndroidNativeScreenShare(cfg, contentHint);
    }

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: this._buildVideoConstraints(cfg),
      audio: includeAudio
        ? {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 2,
            sampleRate: 48000,
          }
        : false,
    });

    this._applyScreenTrackSettings(stream, cfg, contentHint);
    return stream;
  }

  async _startAndroidNativeScreenShare(cfg, contentHint) {
    const maxDim = Math.max(480, Math.min(1280, cfg.height || 720));
    const targetFps = Math.max(15, Math.min(30, cfg.frameRate || 24));

    const res = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          delete window.__yahxiNativeScreenResult;
          reject(new Error('Ekran paylaşımı izni zaman aşımına uğradı.'));
        }
      }, 30000);

      window.__yahxiNativeScreenResult = (payload) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        delete window.__yahxiNativeScreenResult;
        if (payload?.ok && payload.url) resolve(payload);
        else reject(new Error(payload?.error || 'Telefon ekran paylaşımı başlatılamadı.'));
      };

      try {
        window.YahxiAndroid.startScreenCapture(maxDim, targetFps);
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          delete window.__yahxiNativeScreenResult;
          reject(err);
        }
      }
    });

    const canvas = document.createElement('canvas');
    canvas.width = res.width || 720;
    canvas.height = res.height || 1280;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = res.url;

    let stopped = false;
    let usePolling = false;
    let pollingBusy = false;

    const fallbackTimer = setTimeout(() => {
      if (!stopped && img.naturalWidth === 0 && res.frameUrl) {
        usePolling = true;
      }
    }, 1200);

    const drawTimer = setInterval(() => {
      if (stopped) return;
      if (usePolling) {
        if (pollingBusy) return;
        pollingBusy = true;
        const frameImg = new Image();
        frameImg.crossOrigin = 'anonymous';
        frameImg.onload = () => {
          pollingBusy = false;
          if (stopped) return;
          if (frameImg.naturalWidth > 0 && frameImg.naturalHeight > 0) {
            if (canvas.width !== frameImg.naturalWidth || canvas.height !== frameImg.naturalHeight) {
              canvas.width = frameImg.naturalWidth;
              canvas.height = frameImg.naturalHeight;
            }
            ctx.drawImage(frameImg, 0, 0, canvas.width, canvas.height);
          }
        };
        frameImg.onerror = () => {
          pollingBusy = false;
        };
        frameImg.src = `${res.frameUrl}?t=${Date.now()}`;
      } else if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
        }
        try {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        } catch {}
      }
    }, Math.max(33, Math.round(1000 / targetFps)));

    this.nativeScreenCleanup = () => {
      stopped = true;
      clearTimeout(fallbackTimer);
      clearInterval(drawTimer);
      img.src = '';
      delete window.__yahxiNativeScreenEnded;
      try {
        window.YahxiAndroid?.stopScreenCapture?.();
      } catch {}
    };

    window.__yahxiNativeScreenEnded = () => {
      this.stopScreenShare();
      this.onScreenEnded?.();
    };

    const stream = canvas.captureStream(targetFps);
    this._applyScreenTrackSettings(stream, cfg, contentHint);
    return stream;
  }

  async startLocalVideoElementBroadcast(videoEl, { preset = 'source@unlimited' } = {}) {
    this.stopScreenShare();
    const cfg = resolveQualityConfig(preset);
    this.screenPreset = cfg.key;
    this.contentHint = 'motion';

    const captureFn = videoEl.captureStream || videoEl.mozCaptureStream;
    if (!captureFn) {
      throw new Error('Tarayıcınız doğrudan video akışı yakalamayı desteklemiyor.');
    }
    const stream = captureFn.call(videoEl);
    this._applyScreenTrackSettings(stream, cfg, 'motion', false);
    return stream;
  }

  _buildBoostedScreenStream(rawStream) {
    const audioTracks = rawStream.getAudioTracks();
    if (audioTracks.length === 0 || isMobileDevice()) {
      return rawStream;
    }
    try {
      const ctx = this._ensureAudioContext();
      if (!ctx) return rawStream;
      const source = ctx.createMediaStreamSource(new MediaStream(audioTracks));
      const gain = ctx.createGain();
      gain.gain.value = 1.65;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -4;
      limiter.knee.value = 6;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;
      const dest = ctx.createMediaStreamDestination();
      source.connect(gain);
      gain.connect(limiter);
      limiter.connect(dest);
      this.localScreenAudioNodes = { source, gain, limiter, dest };
      return new MediaStream([...rawStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    } catch {
      return rawStream;
    }
  }

  _applyScreenTrackSettings(stream, cfg, contentHint, stopOnEnded = true) {
    this.localScreenRawStream = stream;
    const outboundStream = this._buildBoostedScreenStream(stream);
    this.localScreenStream = outboundStream;
    const [videoTrack] = outboundStream.getVideoTracks();
    if (videoTrack) {
      if ('contentHint' in videoTrack) {
        videoTrack.contentHint = contentHint;
      }
      if (stopOnEnded) {
        videoTrack.onended = () => {
          this.stopScreenShare();
          this.onScreenEnded?.();
        };
      }
    }

    for (const peer of this.peers.values()) {
      this._addStreamToPeer(peer, outboundStream, 'screen', cfg.maxBitrate);
    }
  }

  async updateLocalScreenQuality(preset) {
    const cfg = resolveQualityConfig(preset);
    this.screenPreset = cfg.key;
    if (!this.localScreenStream) return;
    const [videoTrack] = this.localScreenStream.getVideoTracks();
    if (videoTrack) {
      try {
        await videoTrack.applyConstraints(this._buildVideoConstraints(cfg));
      } catch {}
    }

    for (const peer of this.peers.values()) {
      await this._applySenderPreset(peer, cfg.key);
    }
  }

  requestRemoteQuality(sharerUserId, preset) {
    if (!sharerUserId) return;
    const cfg = resolveQualityConfig(preset);
    this.socket.emit('webrtc:quality-request', {
      toUserId: Number(sharerUserId),
      preset: cfg.key,
    });
  }

  async _handleQualityRequest({ fromUserId, preset }) {
    if (!this.localScreenStream) return;
    const peer = this.peers.get(Number(fromUserId));
    if (!peer) return;
    await this._applySenderPreset(peer, preset);
  }

  async _applySenderPreset(peerState, preset) {
    const cfg = resolveQualityConfig(preset || this.screenPreset);
    peerState.requestedPreset = cfg.key;
    const videoTrack = this.localScreenStream?.getVideoTracks()?.[0];
    const nativeHeight = videoTrack?.getSettings?.()?.height || 1080;

    for (const sender of peerState.screenSenders) {
      if (sender.track?.kind !== 'video') continue;
      try {
        const params = sender.getParameters();
        params.degradationPreference = 'maintain-framerate';
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = cfg.maxBitrate;
        params.encodings[0].priority = 'high';
        params.encodings[0].networkPriority = 'high';
        params.encodings[0].scaleResolutionDownBy = cfg.height
          ? Math.max(1, nativeHeight / cfg.height)
          : 1;
        if (cfg.frameRate) {
          params.encodings[0].maxFramerate = cfg.frameRate;
        } else {
          delete params.encodings[0].maxFramerate;
        }
        await sender.setParameters(params);
      } catch {}
    }
  }

  stopScreenShare() {
    if (this.nativeScreenCleanup) {
      try {
        this.nativeScreenCleanup();
      } catch {}
      this.nativeScreenCleanup = null;
    }
    if (!this.localScreenStream && !this.localScreenRawStream) return;
    for (const peer of this.peers.values()) {
      peer.requestedPreset = null;
      for (const sender of peer.screenSenders) {
        try {
          peer.pc.removeTrack(sender);
        } catch {}
      }
      peer.screenSenders = [];
    }
    if (this.localScreenAudioNodes) {
      try {
        this.localScreenAudioNodes.source.disconnect();
        this.localScreenAudioNodes.gain.disconnect();
        this.localScreenAudioNodes.limiter.disconnect();
      } catch {}
      this.localScreenAudioNodes = null;
    }
    this.localScreenStream?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
    this.localScreenRawStream?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
    this.localScreenStream = null;
    this.localScreenRawStream = null;
  }

  async _addStreamToPeer(peerState, stream, kind, maxBitrate = 12_000_000) {
    this._sendStreamMetadata(peerState.remoteUserId);
    const senders = kind === 'screen' ? peerState.screenSenders : peerState.voiceSenders;

    for (const track of stream.getTracks()) {
      const sender = peerState.pc.addTrack(track, stream);
      senders.push(sender);

      if (track.kind === 'audio') {
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].priority = 'high';
          params.encodings[0].networkPriority = 'high';
          if (kind === 'screen') params.encodings[0].maxBitrate = 160_000;
          await sender.setParameters(params);
        } catch {}
      }
    }

    if (kind === 'screen') {
      this._preferHardwareVideoCodecs(peerState.pc);
      await this._applySenderPreset(peerState, peerState.requestedPreset || this.screenPreset);
    }
  }

  _pollSpeakingLevels() {
    if (this.voiceAnalyser) {
      const { analyser, dataArray } = this.voiceAnalyser;
      analyser.getByteFrequencyData(dataArray);
      let sum = 0;
      for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
      const avg = sum / dataArray.length;
      const speaking = avg > 14;
      this.mySpeaking = speaking;
      this.onSpeakingChange?.(this.myUserId, speaking);
    } else {
      this.mySpeaking = false;
    }

    for (const peer of this.peers.values()) {
      let speaking = false;
      for (const entry of peer.audioGains.values()) {
        if (entry.kind === 'voice' && entry.analyser && entry.dataArray) {
          entry.analyser.getByteFrequencyData(entry.dataArray);
          let sum = 0;
          for (let i = 0; i < entry.dataArray.length; i++) sum += entry.dataArray[i];
          if (sum / entry.dataArray.length > 14) {
            speaking = true;
            break;
          }
        }
      }
      this.remoteSpeakingMap.set(peer.remoteUserId, speaking);
      this.onSpeakingChange?.(peer.remoteUserId, speaking);
    }

    this._updateDuckingState();
  }

  async _pollStats() {
    let bestStats = null;

    for (const peer of this.peers.values()) {
      try {
        const stats = await peer.pc.getStats();
        let rttMs = null;
        let fps = null;
        let width = null;
        let height = null;
        let mbps = null;
        let codec = null;
        let limitation = null;
        const codecsMap = new Map();

        stats.forEach((report) => {
          if (report.type === 'codec' && report.mimeType) {
            codecsMap.set(report.id, report.mimeType.replace(/^video\//i, '').toUpperCase());
          }
        });

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.currentRoundTripTime != null) {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }

          if (this.localScreenStream && report.type === 'outbound-rtp' && report.kind === 'video') {
            fps = report.framesPerSecond ? Math.round(report.framesPerSecond) : fps;
            width = report.frameWidth || width;
            height = report.frameHeight || height;
            codec = (report.codecId && codecsMap.get(report.codecId)) || codec;
            if (report.qualityLimitationReason && report.qualityLimitationReason !== 'none') {
              limitation = report.qualityLimitationReason;
            }
            const prev = this.prevBytesSent.get(peer.remoteUserId);
            if (prev && report.bytesSent != null) {
              const dt = (report.timestamp - prev.ts) / 1000;
              if (dt > 0) {
                mbps = Number((((report.bytesSent - prev.bytes) * 8) / (dt * 1_000_000)).toFixed(1));
              }
            }
            this.prevBytesSent.set(peer.remoteUserId, { bytes: report.bytesSent || 0, ts: report.timestamp });
          }

          if (!this.localScreenStream && report.type === 'inbound-rtp' && report.kind === 'video') {
            fps = report.framesPerSecond ? Math.round(report.framesPerSecond) : fps;
            width = report.frameWidth || width;
            height = report.frameHeight || height;
            codec = (report.codecId && codecsMap.get(report.codecId)) || codec;
            const prev = this.prevBytesRecv.get(peer.remoteUserId);
            if (prev && report.bytesReceived != null) {
              const dt = (report.timestamp - prev.ts) / 1000;
              if (dt > 0) {
                mbps = Number((((report.bytesReceived - prev.bytes) * 8) / (dt * 1_000_000)).toFixed(1));
              }
            }
            this.prevBytesRecv.set(peer.remoteUserId, { bytes: report.bytesReceived || 0, ts: report.timestamp });
          }
        });

        if (fps || width || rttMs != null || mbps != null) {
          bestStats = { fps, width, height, rttMs, mbps, codec, limitation };
          break;
        }
      } catch {}
    }

    this.onStats?.(bestStats);
  }

  _closePeer(remoteUserId) {
    const peer = this.peers.get(remoteUserId);
    if (!peer) return;
    if (peer.negotiateTimer) clearTimeout(peer.negotiateTimer);
    for (const entry of peer.audioGains.values()) {
      entry.audioEl.srcObject = null;
    }
    peer.audioGains.clear();
    try {
      peer.pc.close();
    } catch {}
    this.peers.delete(remoteUserId);
    this.remoteSpeakingMap.delete(remoteUserId);
    this._updateDuckingState();
    this._emitConnectionSummary();
    if (peer.remoteScreenStream) {
      this.onRemoteScreen?.(null);
    }
  }

  destroy() {
    clearInterval(this.speakingTimer);
    clearInterval(this.statsTimer);
    clearTimeout(this.duckReleaseTimer);
    this.socket.off('webrtc:signal', this._onSignal);
    this.socket.off('webrtc:stream-meta', this._onStreamMeta);
    this.socket.off('webrtc:quality-request', this._onQualityRequest);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this._onUserGestureUnlock);
      window.removeEventListener('touchstart', this._onUserGestureUnlock);
      window.removeEventListener('click', this._onUserGestureUnlock);
    }
    this.disableMicrophone();
    this.stopScreenShare();
    for (const id of Array.from(this.peers.keys())) {
      this._closePeer(id);
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
