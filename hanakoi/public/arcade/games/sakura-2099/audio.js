/**
 * 《夜樱 2099》零外部资源 Web Audio 轻柔合成音效引擎（含五声音阶连杀升调与三阶蓄热音高）。
 */

const KILL_SCALE = Object.freeze([523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66]);

export class SynthAudio2099 {
  #ctx = null;
  #muted = false;
  #lastPlay = new Map();
  #killStreak = 0;
  #lastKillTs = 0;

  get muted() {
    return this.#muted;
  }

  setMuted(next) {
    this.#muted = Boolean(next);
  }

  unlock() {
    if (this.#muted || typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.#ctx) {
      this.#ctx = new AudioCtx();
    }
    if (this.#ctx.state === 'suspended') {
      void this.#ctx.resume().catch(() => {});
    }
  }

  #canPlay(key, minGapMs) {
    if (this.#muted) return false;
    const now = performance.now();
    const prev = this.#lastPlay.get(key) || 0;
    if (now - prev < minGapMs) return false;
    this.#lastPlay.set(key, now);
    return true;
  }

  #tone({ type = 'sine', freqStart, freqEnd, duration = 0.08, gain = 0.05, delay = 0 }) {
    if (this.#muted) return;
    this.unlock();
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
    }

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + Math.min(0.014, duration * 0.25));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playShot(weaponId, tier = 1) {
    switch (weaponId) {
      case 'bow':
        if (!this.#canPlay('bow', 75)) return;
        this.#tone({ type: 'triangle', freqStart: 760, freqEnd: 330, duration: 0.065, gain: 0.036 });
        break;
      case 'laser': {
        if (!this.#canPlay('laser', 190)) return;
        const baseFreq = tier >= 3 ? 640 : tier === 2 ? 520 : 420;
        this.#tone({ type: 'sine', freqStart: baseFreq, freqEnd: baseFreq * 1.12, duration: 0.11, gain: 0.018 });
        break;
      }
      case 'wave':
        if (!this.#canPlay('wave', 120)) return;
        this.#tone({ type: 'sine', freqStart: 250, freqEnd: 102, duration: 0.16, gain: 0.048 });
        break;
      case 'fireball':
        if (!this.#canPlay('fireball', 110)) return;
        this.#tone({ type: 'sawtooth', freqStart: 220, freqEnd: 88, duration: 0.12, gain: 0.028 });
        break;
      case 'arc':
        if (!this.#canPlay('arc', 90)) return;
        this.#tone({ type: 'square', freqStart: 880, freqEnd: 410, duration: 0.055, gain: 0.022 });
        break;
      case 'blade':
        if (!this.#canPlay('blade', 95)) return;
        this.#tone({ type: 'triangle', freqStart: 480, freqEnd: 790, duration: 0.08, gain: 0.032 });
        break;
      default:
        break;
    }
  }

  playExplosion() {
    if (!this.#canPlay('boom', 85)) return;
    this.#tone({ type: 'triangle', freqStart: 155, freqEnd: 48, duration: 0.16, gain: 0.052 });
  }

  playKill(isBoss = false) {
    if (!this.#canPlay(isBoss ? 'bossKill' : 'kill', isBoss ? 200 : 65)) return;
    if (isBoss) {
      this.#tone({ type: 'triangle', freqStart: 523, freqEnd: 659, duration: 0.16, gain: 0.06, delay: 0 });
      this.#tone({ type: 'triangle', freqStart: 659, freqEnd: 784, duration: 0.18, gain: 0.06, delay: 0.1 });
      this.#tone({ type: 'sine', freqStart: 784, freqEnd: 1046, duration: 0.28, gain: 0.065, delay: 0.2 });
      return;
    }
    const now = performance.now();
    if (now - this.#lastKillTs < 1400) {
      this.#killStreak = Math.min(KILL_SCALE.length - 1, this.#killStreak + 1);
    } else {
      this.#killStreak = 0;
    }
    this.#lastKillTs = now;
    const freq = KILL_SCALE[this.#killStreak];
    this.#tone({ type: 'sine', freqStart: freq, freqEnd: freq * 1.18, duration: 0.065, gain: 0.026 });
  }

  playHitShield(heavy = false) {
    if (!this.#canPlay('shield', 180)) return;
    this.#tone({
      type: 'sawtooth',
      freqStart: heavy ? 115 : 155,
      freqEnd: heavy ? 46 : 72,
      duration: heavy ? 0.22 : 0.14,
      gain: heavy ? 0.055 : 0.04,
    });
  }

  playOverdrive() {
    if (!this.#canPlay('overdrive', 500)) return;
    this.#tone({ type: 'sine', freqStart: 440, freqEnd: 660, duration: 0.18, gain: 0.05, delay: 0 });
    this.#tone({ type: 'triangle', freqStart: 660, freqEnd: 990, duration: 0.28, gain: 0.055, delay: 0.09 });
  }

  playOverdriveReady() {
    if (!this.#canPlay('odReady', 600)) return;
    this.#tone({ type: 'sine', freqStart: 587, freqEnd: 880, duration: 0.11, gain: 0.04, delay: 0 });
    this.#tone({ type: 'sine', freqStart: 880, freqEnd: 1175, duration: 0.16, gain: 0.042, delay: 0.08 });
  }

  playWarning() {
    if (!this.#canPlay('warn', 320)) return;
    this.#tone({ type: 'triangle', freqStart: 920, freqEnd: 680, duration: 0.075, gain: 0.032, delay: 0 });
    this.#tone({ type: 'triangle', freqStart: 920, freqEnd: 680, duration: 0.075, gain: 0.028, delay: 0.09 });
  }

  playUnstoppable() {
    if (!this.#canPlay('unstop', 240)) return;
    this.#tone({ type: 'square', freqStart: 320, freqEnd: 480, duration: 0.07, gain: 0.024 });
  }

  playDraft() {
    if (!this.#canPlay('draft', 220)) return;
    this.#tone({ type: 'sine', freqStart: 587, freqEnd: 587, duration: 0.11, gain: 0.045, delay: 0 });
    this.#tone({ type: 'sine', freqStart: 880, freqEnd: 880, duration: 0.18, gain: 0.05, delay: 0.08 });
  }

  playMeteor() {
    if (!this.#canPlay('meteor', 120)) return;
    this.#tone({ type: 'sine', freqStart: 784, freqEnd: 1175, duration: 0.14, gain: 0.05 });
  }

  destroy() {
    if (this.#ctx && typeof this.#ctx.close === 'function') {
      void this.#ctx.close().catch(() => {});
    }
    this.#ctx = null;
  }
}
