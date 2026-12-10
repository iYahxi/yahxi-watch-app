let sharedCtx = null;

function getAudioCtx() {
  if (typeof window === 'undefined') return null;
  if (!sharedCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) sharedCtx = new Ctx();
  }
  if (sharedCtx?.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function isUiSoundsEnabled() {
  if (typeof window === 'undefined') return true;
  return localStorage.getItem('yahxi_ui_sounds') !== '0';
}

export function setUiSoundsEnabled(enabled) {
  if (typeof window === 'undefined') return;
  localStorage.setItem('yahxi_ui_sounds', enabled ? '1' : '0');
}

function playSequence(notes, volume = 0.08) {
  if (!isUiSoundsEnabled()) return;
  const ctx = getAudioCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  notes.forEach(({ freq, delay = 0, duration = 0.09, type = 'sine' }) => {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + delay);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.exponentialRampToValueAtTime(volume, now + delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + duration + 0.02);
    } catch {}
  });
}

export function playMicOn() {
  playSequence([
    { freq: 480, delay: 0, duration: 0.07 },
    { freq: 660, delay: 0.055, duration: 0.09 },
  ]);
}

export function playMicOff() {
  playSequence([
    { freq: 520, delay: 0, duration: 0.07 },
    { freq: 340, delay: 0.055, duration: 0.1 },
  ]);
}

export function playDeafenOn() {
  playSequence([
    { freq: 420, delay: 0, duration: 0.08, type: 'triangle' },
    { freq: 290, delay: 0.06, duration: 0.11, type: 'triangle' },
  ]);
}

export function playDeafenOff() {
  playSequence([
    { freq: 350, delay: 0, duration: 0.07, type: 'triangle' },
    { freq: 540, delay: 0.06, duration: 0.1, type: 'triangle' },
  ]);
}

export function playShareStart() {
  playSequence([
    { freq: 440, delay: 0, duration: 0.08 },
    { freq: 554, delay: 0.06, duration: 0.08 },
    { freq: 659, delay: 0.12, duration: 0.13 },
  ]);
}

export function playShareStop() {
  playSequence([
    { freq: 620, delay: 0, duration: 0.08 },
    { freq: 420, delay: 0.06, duration: 0.12 },
  ]);
}

export function playUserJoin() {
  playSequence([
    { freq: 523.25, delay: 0, duration: 0.09 },
    { freq: 659.25, delay: 0.07, duration: 0.09 },
    { freq: 783.99, delay: 0.14, duration: 0.14 },
  ]);
}

export function playUserLeave() {
  playSequence([
    { freq: 587.33, delay: 0, duration: 0.09 },
    { freq: 392.0, delay: 0.08, duration: 0.15 },
  ]);
}

export function playMessageIn() {
  playSequence([{ freq: 880, delay: 0, duration: 0.08 }], 0.06);
}
