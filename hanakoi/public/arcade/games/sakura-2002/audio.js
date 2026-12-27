/**
 * 《夜樱 2002》零外部资源 Web Audio 水晶机械键轴 & 星流激光合成器：
 * - 正确击键：滤波短促水晶轴滴答 + 随连击渐升的柔和五声音阶激光鸣响；
 * - 误键：柔和低闷顿音；
 * - 单词击破：按星舰阶位分级的水晶碎裂闪烁和弦；
 * - EMP 清屏波：低频蓄能下潜 + 极光星振上扬扫频；
 * - 护盾受损 / Boss 登场 / Tab 取消锁定；静音仅由界面按钮控制，绝不占用打字键位。
 */

const PENTATONIC = Object.freeze([
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0, // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
]);

export class SynthAudio2002 {
  #ctx = null;
  #noiseBuffer = null;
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
      this.#buildNoiseBuffer();
    }
    if (this.#ctx.state === 'suspended') {
      void this.#ctx.resume().catch(() => {});
    }
  }

  #buildNoiseBuffer() {
    const ctx = this.#ctx;
    if (!ctx) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * 0.04));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    this.#noiseBuffer = buf;
  }

  #canPlay(key, minGapMs) {
    if (this.#muted) return false;
    const now = performance.now();
    const prev = this.#lastPlay.get(key) || 0;
    if (now - prev < minGapMs) return false;
    this.#lastPlay.set(key, now);
    return true;
  }

  #tone({
    type = 'sine',
    freqStart,
    freqEnd = freqStart,
    duration = 0.08,
    gain = 0.04,
    delay = 0,
    filterHz = 0,
  }) {
    if (this.#muted) return;
    this.unlock();
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(30, freqStart), now);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
    }

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + Math.min(0.012, duration * 0.22));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    if (filterHz > 0) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterHz, now);
      osc.connect(filter);
      filter.connect(amp);
    } else {
      osc.connect(amp);
    }
    amp.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.025);
  }

  #keyClick(freqCenter = 3200, gain = 0.032) {
    if (this.#muted) return;
    this.unlock();
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running' || !this.#noiseBuffer) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.#noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freqCenter, now);
    filter.Q.setValueAtTime(2.6, now);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, now);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(ctx.destination);

    src.start(now);
    src.stop(now + 0.028);
  }

  /** 正确击键：清脆水晶机械轴滴答 + 五声音阶柔和星流激光 */
  playKeyHit(combo = 1, isComet = false) {
    if (!this.#canPlay('keyHit', 22)) return;
    const step = combo <= 12
      ? Math.min(PENTATONIC.length - 1, Math.floor((Math.max(1, combo) - 1) / 2))
      : 4 + (combo % 4);
    const note = PENTATONIC[step] * (isComet ? 1.12 : 1);

    // 1. 水晶机械键轴物理轻脆滴答
    this.#keyClick(3100 + step * 140, 0.028);

    // 2. 五声音阶柔和水晶鸣响
    this.#tone({
      type: 'triangle',
      freqStart: note,
      freqEnd: note * 1.06,
      duration: 0.072,
      gain: 0.032,
    });

    // 3. 轻柔激光束扫频
    this.#tone({
      type: 'sine',
      freqStart: note * 1.48,
      freqEnd: note * 0.72,
      duration: 0.052,
      gain: 0.016,
    });
  }

  /** 误键：柔和低闷顿音 */
  playKeyMiss() {
    if (!this.#canPlay('keyMiss', 55)) return;
    this.#tone({
      type: 'triangle',
      freqStart: 152,
      freqEnd: 78,
      duration: 0.095,
      gain: 0.044,
      filterHz: 460,
    });
  }

  /** Tab 解除当前锁定 */
  playUnlock() {
    if (!this.#canPlay('unlock', 70)) return;
    this.#keyClick(2100, 0.02);
    this.#tone({
      type: 'sine',
      freqStart: 420,
      freqEnd: 310,
      duration: 0.055,
      gain: 0.02,
    });
  }

  /** 单词击破：水晶星舰碎裂闪烁和弦 */
  playWordBreak(kind = 'scout') {
    const gap = kind === 'bossKill' ? 180 : 48;
    if (!this.#canPlay(`break-${kind}`, gap)) return;

    if (kind === 'bossKill') {
      this.#tone({ type: 'triangle', freqStart: 196, freqEnd: 98, duration: 0.34, gain: 0.06, delay: 0 });
      this.#tone({ type: 'triangle', freqStart: 523.25, freqEnd: 659.25, duration: 0.2, gain: 0.05, delay: 0.02 });
      this.#tone({ type: 'sine', freqStart: 659.25, freqEnd: 783.99, duration: 0.24, gain: 0.05, delay: 0.1 });
      this.#tone({ type: 'sine', freqStart: 783.99, freqEnd: 1046.5, duration: 0.32, gain: 0.055, delay: 0.18 });
      this.#tone({ type: 'triangle', freqStart: 1046.5, freqEnd: 1318.51, duration: 0.36, gain: 0.045, delay: 0.26 });
      return;
    }

    if (kind === 'bossSegment') {
      this.#tone({ type: 'triangle', freqStart: 392, freqEnd: 587.33, duration: 0.14, gain: 0.048, delay: 0 });
      this.#tone({ type: 'sine', freqStart: 783.99, freqEnd: 1046.5, duration: 0.19, gain: 0.045, delay: 0.06 });
      return;
    }

    if (kind === 'comet') {
      this.#tone({ type: 'sine', freqStart: 783.99, freqEnd: 783.99, duration: 0.11, gain: 0.04, delay: 0 });
      this.#tone({ type: 'sine', freqStart: 987.77, freqEnd: 987.77, duration: 0.13, gain: 0.042, delay: 0.055 });
      this.#tone({ type: 'triangle', freqStart: 1174.66, freqEnd: 1567.98, duration: 0.24, gain: 0.048, delay: 0.11 });
      return;
    }

    if (kind === 'carrier') {
      this.#tone({ type: 'triangle', freqStart: 440, freqEnd: 293.66, duration: 0.15, gain: 0.045, delay: 0 });
      this.#tone({ type: 'sine', freqStart: 659.25, freqEnd: 987.77, duration: 0.18, gain: 0.04, delay: 0.05 });
      this.#tone({ type: 'sine', freqStart: 880, freqEnd: 1174.66, duration: 0.16, gain: 0.032, delay: 0.1 });
      return;
    }

    // scout / cruiser 水晶脆裂双音
    const root = kind === 'cruiser' ? 659.25 : 587.33;
    this.#tone({ type: 'sine', freqStart: root, freqEnd: root * 1.25, duration: 0.1, gain: 0.036, delay: 0 });
    this.#tone({ type: 'triangle', freqStart: root * 1.5, freqEnd: root * 1.78, duration: 0.13, gain: 0.032, delay: 0.042 });
  }

  /** EMP 清屏波：宏大低频蓄能 + 极光星振扫频 */
  playEmp() {
    if (!this.#canPlay('emp', 450)) return;
    this.#tone({ type: 'sine', freqStart: 128, freqEnd: 46, duration: 0.48, gain: 0.075, delay: 0 });
    this.#tone({ type: 'triangle', freqStart: 261.63, freqEnd: 523.25, duration: 0.34, gain: 0.048, delay: 0.04 });
    this.#tone({ type: 'sine', freqStart: 523.25, freqEnd: 1046.5, duration: 0.42, gain: 0.045, delay: 0.1 });
    this.#tone({ type: 'sine', freqStart: 783.99, freqEnd: 1567.98, duration: 0.48, gain: 0.038, delay: 0.16 });
  }

  /** 护盾受损 */
  playShieldHit(heavy = false) {
    if (!this.#canPlay('shield', 180)) return;
    this.#tone({
      type: 'sawtooth',
      freqStart: heavy ? 124 : 165,
      freqEnd: heavy ? 46 : 68,
      duration: heavy ? 0.28 : 0.18,
      gain: heavy ? 0.058 : 0.044,
      filterHz: 620,
    });
    this.#tone({
      type: 'triangle',
      freqStart: 220,
      freqEnd: 110,
      duration: 0.16,
      gain: 0.032,
      delay: 0.03,
    });
  }

  /** Boss 跃迁登场 */
  playBossWarn() {
    if (!this.#canPlay('bossWarn', 600)) return;
    this.#tone({ type: 'triangle', freqStart: 220, freqEnd: 329.63, duration: 0.24, gain: 0.052, delay: 0, filterHz: 1100 });
    this.#tone({ type: 'triangle', freqStart: 261.63, freqEnd: 392.0, duration: 0.32, gain: 0.056, delay: 0.24, filterHz: 1200 });
    this.#tone({ type: 'sine', freqStart: 523.25, freqEnd: 493.88, duration: 0.38, gain: 0.04, delay: 0.48 });
  }

  destroy() {
    if (this.#ctx && typeof this.#ctx.close === 'function') {
      void this.#ctx.close().catch(() => {});
    }
    this.#ctx = null;
    this.#noiseBuffer = null;
  }
}
