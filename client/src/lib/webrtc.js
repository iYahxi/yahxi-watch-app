import { apiFetch } from './api';

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export const SCREEN_PRESETS = {
  unlimited: {
    label: 'Sınırsız (Orijinal / Kısıtlamasız)',
    width: 3840,
    height: 2160,
    frameRate: 240,
    maxBitrate: 14_000_000,
  },
  '4k60': {
    label: '4K • 60 FPS',
    width: 3840,
    height: 2160,
    frameRate: 60,
    maxBitrate: 18_000_000,
  },
  '1080p120': {
    label: '1080p • 120 FPS',
    width: 1920,
    height: 1080,
    frameRate: 120,
    maxBitrate: 12_000_000,
  },
  '1080p60': {
    label: '1080p • 60 FPS',
    width: 1920,
    height: 1080,
    frameRate: 60,
    maxBitrate: 8_000_000,
  },
  '720p60': {
    label: '720p • 60 FPS (Düşük Bant)',
    width: 1280,
    height: 720,
    frameRate: 60,
    maxBitrate: 4_000_000,
  },
  '480p30': {
    label: '480p • 30 FPS (Veri Tasarrufu)',
    width: 854,
    height: 480,
    frameRate: 30,
    maxBitrate: 1_800_000,
  },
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
    this.screenPreset = 'unlimited';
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
        this.audioCtx = new Ctx({ latencyHint: 'interactive' });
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

  _scheduleNegotiation(peerState) {
    if (peerState.negotiateTimer) clearTimeout(peerState.negotiateTimer);
    peerState.negotiateTimer = setTimeout(async () => {
      peerState.negotiateTimer = null;
      const { pc, remoteUserId } = peerState;
      if (peerState.makingOffer || pc.signalingState !== 'stable') return;
      try {
        peerState.makingOffer = true;
        this._sendStreamMetadata(remoteUserId);
        await pc.setLocalDescription();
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
      if (pc.iceConnectionState === 'failed') {
        pc.restartIce?.();
        this._scheduleNegotiation(peerState);
      }
    };

    pc.onconnectionstatechange = () => {
      this._emitConnectionSummary();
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
          this._sendStreamMetadata(rid);
          await pc.setLocalDescription();
          this.socket.emit('webrtc:signal', {
            toUserId: rid,
            data: { description: pc.localDescription },
          });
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
    const ctx = this._ensureAudioContext();

    if (ctx) {
      try {
        // Mute element output so Web Audio GainNode drives volume (0%..200% boost!)
        audioEl.muted = true;
        const source = ctx.createMediaStreamSource(stream);
        gainNode = ctx.createGain();
        analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analyser.connect(gainNode);
        gainNode.connect(ctx.destination);
      } catch {
        audioEl.muted = false;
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
        const clamped = Math.max(0, Math.min(2.5, target));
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

  async startScreenShare({ preset = 'unlimited', includeAudio = true, contentHint = 'motion' } = {}) {
    this.stopScreenShare();
    this.screenPreset = preset;
    this.contentHint = contentHint;
    const cfg = SCREEN_PRESETS[preset] || SCREEN_PRESETS.unlimited;

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: cfg.width },
        height: { ideal: cfg.height },
        frameRate: { ideal: cfg.frameRate },
      },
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

  async startLocalVideoElementBroadcast(videoEl, { preset = 'unlimited' } = {}) {
    this.stopScreenShare();
    this.screenPreset = preset;
    this.contentHint = 'motion';
    const cfg = SCREEN_PRESETS[preset] || SCREEN_PRESETS.unlimited;

    const captureFn = videoEl.captureStream || videoEl.mozCaptureStream;
    if (!captureFn) {
      throw new Error('Tarayıcınız doğrudan video akışı yakalamayı desteklemiyor.');
    }
    const stream = captureFn.call(videoEl);
    this._applyScreenTrackSettings(stream, cfg, 'motion', false);
    return stream;
  }

  _applyScreenTrackSettings(stream, cfg, contentHint, stopOnEnded = true) {
    this.localScreenStream = stream;
    const [videoTrack] = stream.getVideoTracks();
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
      this._addStreamToPeer(peer, stream, 'screen', cfg.maxBitrate);
    }
  }

  async updateLocalScreenQuality(preset) {
    this.screenPreset = preset;
    if (!this.localScreenStream) return;
    const cfg = SCREEN_PRESETS[preset] || SCREEN_PRESETS.unlimited;
    const [videoTrack] = this.localScreenStream.getVideoTracks();
    if (videoTrack) {
      try {
        await videoTrack.applyConstraints({
          width: { ideal: cfg.width },
          height: { ideal: cfg.height },
          frameRate: { ideal: cfg.frameRate },
        });
      } catch {}
    }

    for (const peer of this.peers.values()) {
      await this._applySenderPreset(peer, preset);
    }
  }

  requestRemoteQuality(sharerUserId, preset) {
    if (!sharerUserId) return;
    this.socket.emit('webrtc:quality-request', {
      toUserId: Number(sharerUserId),
      preset: preset || 'unlimited',
    });
  }

  async _handleQualityRequest({ fromUserId, preset }) {
    if (!this.localScreenStream) return;
    const peer = this.peers.get(Number(fromUserId));
    if (!peer) return;
    await this._applySenderPreset(peer, preset);
  }

  async _applySenderPreset(peerState, preset) {
    const cfg = SCREEN_PRESETS[preset] || SCREEN_PRESETS.unlimited;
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
        if (preset === 'unlimited') {
          params.encodings[0].scaleResolutionDownBy = 1;
          delete params.encodings[0].maxFramerate;
        } else {
          params.encodings[0].scaleResolutionDownBy = Math.max(1, nativeHeight / cfg.height);
          params.encodings[0].maxFramerate = cfg.frameRate;
        }
        await sender.setParameters(params);
      } catch {}
    }
  }

  stopScreenShare() {
    if (!this.localScreenStream) return;
    for (const peer of this.peers.values()) {
      for (const sender of peer.screenSenders) {
        try {
          peer.pc.removeTrack(sender);
        } catch {}
      }
      peer.screenSenders = [];
    }
    this.localScreenStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
    this.localScreenStream = null;
  }

  async _addStreamToPeer(peerState, stream, kind, maxBitrate = 25_000_000) {
    this._sendStreamMetadata(peerState.remoteUserId);
    const senders = kind === 'screen' ? peerState.screenSenders : peerState.voiceSenders;

    for (const track of stream.getTracks()) {
      const sender = peerState.pc.addTrack(track, stream);
      senders.push(sender);

      if (kind === 'screen' && track.kind === 'video') {
        try {
          const params = sender.getParameters();
          params.degradationPreference = 'maintain-framerate';
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = maxBitrate;
          params.encodings[0].networkPriority = 'high';
          await sender.setParameters(params);
        } catch {}
      }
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

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.currentRoundTripTime != null) {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }

          if (this.localScreenStream && report.type === 'outbound-rtp' && report.kind === 'video') {
            fps = report.framesPerSecond ? Math.round(report.framesPerSecond) : fps;
            width = report.frameWidth || width;
            height = report.frameHeight || height;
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
          bestStats = { fps, width, height, rttMs, mbps };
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
