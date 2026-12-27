/**
 * 《夜樱 1999》零外部音频 Web Audio 竖琴 / 星铃合成音效引擎。
 * - 翻格轻叩、Lv.1–5 五声音阶星灵收服、晋升上行琶音、星盾碎裂警戒、星印清脆敲击、通关庆贺和弦。
 */

const CAPTURE_PENTATONIC = Object.freeze([0, 523.25, 587.33, 659.25, 783.99, 880.0]);
const MARK_SCALE = Object.freeze([392.0, 659.25, 739.99, 830.61, 932.33, 1046.5]);

export class SynthAudio1999 {
  #ctx = null;
  #muted = false;
  #lastPlay = new Map();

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

  #tone({ type = 'sine', freqStart, freqEnd, duration = 0.14, gain = 0.045, delay = 0 }) {
    if (this.#muted) return;
    this.unlock();
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freqStart), now);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }

    const attack = Math.min(0.014, duration * 0.2);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.025);
  }

  /** 竖琴 + 泛音星铃复合音色 */
  #harpNote(freq, { duration = 0.24, gain = 0.042, delay = 0, shimmer = true } = {}) {
    this.#tone({ type: 'triangle', freqStart: freq, duration, gain, delay });
    if (shimmer) {
      this.#tone({
        type: 'sine',
        freqStart: freq * 2,
        duration: duration * 0.68,
        gain: gain * 0.34,
        delay: delay + 0.005,
      });
    }
  }

  /** 翻格轻叩（大面积 0 区级联展开时附加星雾清音） */
  playReveal(cascadeCount = 1) {
    if (!this.#canPlay('reveal', 32)) return;
    this.#tone({ type: 'sine', freqStart: 540, freqEnd: 620, duration: 0.065, gain: 0.028 });
    if (cascadeCount >= 4) {
      this.#harpNote(659.25, { duration: 0.18, gain: 0.024, delay: 0.035 });
      this.#harpNote(987.77, { duration: 0.22, gain: 0.022, delay: 0.08 });
    }
  }

  /** 快捷连开清脆竖琴拨弦 */
  playChord() {
    if (!this.#canPlay('chord', 60)) return;
    this.#harpNote(587.33, { duration: 0.14, gain: 0.03, delay: 0 });
    this.#harpNote(880.0, { duration: 0.2, gain: 0.028, delay: 0.045 });
  }

  /** 收服星灵：按 Lv.1–5 五声音阶渐高鸣响，高阶附加八度星铃 */
  playCapture(spiritLevel, streak = 1) {
    if (!this.#canPlay('capture', 45)) return;
    const lv = Math.max(1, Math.min(5, Number(spiritLevel) || 1));
    const base = CAPTURE_PENTATONIC[lv];
    const streakLift = 1 + Math.min(8, Math.max(0, streak - 1)) * 0.012;
    const freq = base * streakLift;

    this.#harpNote(freq, { duration: 0.24 + lv * 0.03, gain: 0.046 });
    this.#tone({
      type: 'sine',
      freqStart: freq * 1.5,
      freqEnd: freq * 1.52,
      duration: 0.18,
      gain: 0.024,
      delay: 0.045,
    });
    if (lv >= 4) {
      this.#harpNote(freq * 2, { duration: 0.34, gain: 0.028, delay: 0.085 });
    }
  }

  /** 星阶晋升：璀璨上行竖琴星辉琶音 */
  playLevelUp(level = 2) {
    if (!this.#canPlay('levelup', 220)) return;
    const shift = level >= 5 ? 1.12 : level >= 4 ? 1.06 : 1;
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    notes.forEach((f, idx) => {
      this.#harpNote(f * shift, {
        duration: idx === notes.length - 1 ? 0.52 : 0.26,
        gain: idx === notes.length - 1 ? 0.052 : 0.04,
        delay: idx * 0.068,
      });
    });
  }

  /** 误触高阶星灵：星盾碎裂低沉预警 + 冰晶崩裂泛音 */
  playShieldBreak(damage = 1) {
    if (!this.#canPlay('hurt', 140)) return;
    const heavy = damage >= 2;
    this.#tone({
      type: 'sawtooth',
      freqStart: heavy ? 155 : 195,
      freqEnd: heavy ? 58 : 82,
      duration: heavy ? 0.28 : 0.2,
      gain: heavy ? 0.052 : 0.04,
    });
    this.#tone({
      type: 'triangle',
      freqStart: 920,
      freqEnd: 310,
      duration: 0.16,
      gain: 0.034,
      delay: 0.02,
    });
    this.#tone({
      type: 'sine',
      freqStart: 640,
      freqEnd: 240,
      duration: 0.18,
      gain: 0.026,
      delay: 0.06,
    });
  }

  /** 右键/快捷键落星印清脆敲击（0 清除为柔落音） */
  playMark(markLevel = 0) {
    if (!this.#canPlay('mark', 24)) return;
    const lv = Math.max(0, Math.min(5, Number(markLevel) || 0));
    if (lv === 0) {
      this.#tone({ type: 'sine', freqStart: 460, freqEnd: 330, duration: 0.075, gain: 0.026 });
      return;
    }
    const freq = MARK_SCALE[lv];
    this.#tone({ type: 'triangle', freqStart: freq, freqEnd: freq * 1.04, duration: 0.08, gain: 0.03 });
    this.#tone({ type: 'sine', freqStart: freq * 2, duration: 0.07, gain: 0.015, delay: 0.012 });
  }

  /** 保护性轻触提示音（点到高阶标印或尚未达标的现形星灵） */
  playBlocked() {
    if (!this.#canPlay('blocked', 120)) return;
    this.#tone({ type: 'sine', freqStart: 310, freqEnd: 260, duration: 0.09, gain: 0.024 });
  }

  /** 全图收服通关：星穹大九和弦庆典竖琴 */
  playVictory() {
    if (!this.#canPlay('victory', 400)) return;
    const arpeggio = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
    arpeggio.forEach((freq, idx) => {
      this.#harpNote(freq, {
        duration: idx >= 4 ? 0.72 : 0.36,
        gain: idx >= 4 ? 0.048 : 0.04,
        delay: idx * 0.085,
      });
    });
  }

  /** 星盾归零：夜航缓降暮钟 */
  playGameOver() {
    if (!this.#canPlay('gameover', 400)) return;
    const notes = [493.88, 440.0, 392.0, 329.63];
    notes.forEach((freq, idx) => {
      this.#harpNote(freq, {
        duration: idx === notes.length - 1 ? 0.6 : 0.28,
        gain: 0.036,
        delay: idx * 0.13,
        shimmer: false,
      });
    });
  }

  destroy() {
    if (this.#ctx && typeof this.#ctx.close === 'function') {
      void this.#ctx.close().catch(() => {});
    }
    this.#ctx = null;
  }
}
