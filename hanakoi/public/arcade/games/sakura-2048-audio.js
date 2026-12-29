/**
 * 《夜樱 2048》零依赖 Web Audio 合成音效引擎：
 * - 轻风琉璃滑动音（带柔和低通滤波与轻盈空气质感）
 * - 日本五声音阶（阳音阶 / C-D-E-G-A）随合并数值与连绽递增升调，单步多消 25ms 错峰琶音
 * - 边缘撞击与死墙回弹轻闷琉璃碰撞音
 * - 首次里程碑星辉和弦、单步撤回倒影音、切换棋盘清脆铃音与终局夜樱收束音
 */

const PENTATONIC_HZ = Object.freeze([
  261.63, // C4
  293.66, // D4
  329.63, // E4
  392.0,  // G4
  440.0,  // A4
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0,  // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
  1760.0,  // A6
  2093.0,  // C7
]);

const MAX_ARPEGGIO_NOTES = 8;
const ARPEGGIO_STEP_SEC = 0.025;
const IDLE_SUSPEND_MS = 1800;

export class SynthAudio2048 {
  #ctx = null;
  #muted = false;
  #powerSave = false;
  #lastPlay = new Map();
  #noiseBuffer = null;
  #idleSuspendTimer = 0;

  #onVisibility = () => {
    if (document.hidden) this.#suspendNow();
  };

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.#onVisibility);
    }
  }

  get muted() {
    return this.#muted;
  }

  get powerSave() {
    return this.#powerSave;
  }

  setMuted(next) {
    this.#muted = Boolean(next);
    if (this.#muted) this.#suspendNow();
  }

  setPowerSave(next) {
    this.#powerSave = Boolean(next);
    if (this.#powerSave) this.#suspendNow();
  }

  toggleMuted() {
    this.#muted = !this.#muted;
    if (this.#muted) this.#suspendNow();
    else if (!this.#powerSave) this.unlock();
    return this.#muted;
  }

  #suspendNow() {
    clearTimeout(this.#idleSuspendTimer);
    this.#idleSuspendTimer = 0;
    if (this.#ctx && this.#ctx.state === 'running' && typeof this.#ctx.suspend === 'function') {
      void this.#ctx.suspend().catch(() => {});
    }
  }

  #scheduleIdleSuspend(tailMs = 0) {
    clearTimeout(this.#idleSuspendTimer);
    const delay = Math.max(IDLE_SUSPEND_MS, Math.round(tailMs) + IDLE_SUSPEND_MS);
    this.#idleSuspendTimer = setTimeout(() => {
      this.#idleSuspendTimer = 0;
      this.#suspendNow();
    }, delay);
  }

  unlock() {
    if (this.#muted || this.#powerSave || typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.#ctx) {
      this.#ctx = new AudioCtx();
    }
    if (this.#ctx.state === 'suspended') {
      void this.#ctx.resume().catch(() => {});
    }
    this.#scheduleIdleSuspend(0);
  }

  #canPlay(key, minGapMs) {
    if (this.#muted || this.#powerSave) return false;
    const now = performance.now();
    const prev = this.#lastPlay.get(key) || 0;
    if (now - prev < minGapMs) return false;
    this.#lastPlay.set(key, now);
    return true;
  }

  #ensureNoiseBuffer(ctx) {
    if (this.#noiseBuffer && this.#noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.#noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 0.09);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      // 轻柔窗函数包络，避免生硬爆音
      const env = Math.sin((i / len) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    this.#noiseBuffer = buf;
    return buf;
  }

  #tone({
    type = 'sine',
    freqStart,
    freqEnd = freqStart,
    duration = 0.14,
    gain = 0.04,
    attack = 0.009,
    delay = 0,
  }) {
    if (this.#muted || this.#powerSave) return;
    this.unlock();
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime + Math.max(0, delay);
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(28, freqStart), now);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(28, freqEnd), now + duration);
    }

    const atk = Math.min(attack, duration * 0.35);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + atk);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.025);
    this.#scheduleIdleSuspend((delay + duration) * 1000);
  }

  /** 轻风琉璃滑动音。 */
  playSlide(movedCount = 1) {
    if (!this.#canPlay('slide', 48)) return;
    this.unlock();
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running') return;

    const weight = Math.min(1.35, 0.75 + movedCount * 0.08);
    // 柔风滤波噪声层
    const src = ctx.createBufferSource();
    src.buffer = this.#ensureNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(640, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(1120, ctx.currentTime + 0.07);
    filter.Q.setValueAtTime(2.2, ctx.currentTime);

    const amp = ctx.createGain();
    const now = ctx.currentTime;
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(0.016 * weight, now + 0.018);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.09);

    // 极轻晶格滑声底音
    this.#tone({
      type: 'sine',
      freqStart: 240,
      freqEnd: 330,
      duration: 0.068,
      gain: 0.015 * weight,
      attack: 0.01,
    });
  }

  /** 边缘撞击 / 死墙轻闷回弹音。 */
  playEdgeBump(intensity = 1, isBlocked = false, delaySec = 0) {
    if (!this.#canPlay(isBlocked ? 'blocked' : 'edge', 65)) return;
    const clamped = Math.max(0.6, Math.min(1.4, intensity));
    if (isBlocked) {
      // 死墙双段轻闷回弹
      this.#tone({
        type: 'sine',
        freqStart: 122,
        freqEnd: 54,
        duration: 0.095,
        gain: 0.044 * clamped,
        attack: 0.005,
        delay: delaySec,
      });
      this.#tone({
        type: 'triangle',
        freqStart: 196,
        freqEnd: 92,
        duration: 0.06,
        gain: 0.018 * clamped,
        attack: 0.004,
        delay: delaySec + 0.028,
      });
      return;
    }

    // 滑块撞壁轻闷底鼓 + 极轻琉璃泛音
    this.#tone({
      type: 'sine',
      freqStart: 148,
      freqEnd: 64,
      duration: 0.088,
      gain: 0.036 * clamped,
      attack: 0.005,
      delay: delaySec,
    });
    this.#tone({
      type: 'triangle',
      freqStart: 420,
      freqEnd: 290,
      duration: 0.055,
      gain: 0.011 * clamped,
      attack: 0.004,
      delay: delaySec,
    });
  }

  /**
   * 合并五声音阶琶音：
   * - 按合并后数值从低到高排序，单步多消严格 25ms 错峰逐音绽放；
   * - 随连绽次数（comboStreak）整体轻盈升调，高阶方块叠加八度晶铃泛音。
   */
  playMerges(mergedValues, comboStreak = 1, baseDelaySec = 0.035, { compact = false } = {}) {
    if (!Array.isArray(mergedValues) || !mergedValues.length) return;
    if (!this.#canPlay('merge', compact ? 55 : 40)) return;

    const maxNotes = compact ? 4 : MAX_ARPEGGIO_NOTES;
    const sorted = [...mergedValues].sort((a, b) => a - b).slice(0, maxNotes);
    const comboLift = Math.min(4, Math.max(0, comboStreak - 1));

    sorted.forEach((val, idx) => {
      const power = Math.max(2, Math.round(Math.log2(Math.max(4, val))));
      const scaleIdx = Math.min(
        PENTATONIC_HZ.length - 1,
        Math.max(0, power - 1 + Math.floor(comboLift * 0.75) + Math.min(3, idx)),
      );
      const freq = PENTATONIC_HZ[scaleIdx];
      const delay = baseDelaySec + idx * ARPEGGIO_STEP_SEC;
      const isBig = val >= 256;
      const dur = isBig ? 0.26 : val >= 64 ? 0.2 : 0.15;
      const gain = isBig ? 0.052 : val >= 64 ? 0.044 : 0.036;

      // 主音：通透琉璃钟（sine）
      this.#tone({
        type: 'sine',
        freqStart: freq,
        freqEnd: freq * 1.008,
        duration: dur,
        gain,
        attack: 0.006,
        delay,
      });

      if (compact) return;

      // 泛音：高八度清亮风铃（triangle，桌面端保留完整和声层）
      this.#tone({
        type: 'triangle',
        freqStart: freq * 2,
        freqEnd: freq * 2.01,
        duration: dur * 0.55,
        gain: gain * 0.28,
        attack: 0.004,
        delay,
      });

      // 256+ 高阶合流：追加五度暖金共鸣
      if (isBig) {
        this.#tone({
          type: 'sine',
          freqStart: freq * 1.5,
          freqEnd: freq * 1.505,
          duration: dur * 1.15,
          gain: 0.026,
          attack: 0.012,
          delay: delay + 0.018,
        });
      }
    });
  }

  /** 首次解锁高阶里程碑（128 / 256 / 512 / 1024 / 2048 / 4096+）星辉五声和弦。 */
  playMilestone(tileValue) {
    if (!this.#canPlay('milestone', 280)) return;
    const baseOffset = tileValue >= 2048 ? 7 : tileValue >= 512 ? 6 : 5;
    const chordOffsets = [0, 2, 3, 5, 7];
    chordOffsets.forEach((step, idx) => {
      const freq = PENTATONIC_HZ[Math.min(PENTATONIC_HZ.length - 1, baseOffset + step)];
      this.#tone({
        type: idx % 2 === 0 ? 'sine' : 'triangle',
        freqStart: freq,
        freqEnd: freq * 1.005,
        duration: 0.36 + idx * 0.04,
        gain: idx === chordOffsets.length - 1 ? 0.048 : 0.036,
        attack: 0.01,
        delay: 0.06 + idx * 0.052,
      });
    });
  }

  /** 单步撤回轻盈回溯铃音。 */
  playUndo() {
    if (!this.#canPlay('undo', 90)) return;
    this.#tone({ type: 'sine', freqStart: 587.33, freqEnd: 440, duration: 0.12, gain: 0.032 });
    this.#tone({ type: 'triangle', freqStart: 440, freqEnd: 329.63, duration: 0.11, gain: 0.018, delay: 0.04 });
  }

  /** 切换 4×4 / 8×8 棋盘清脆拨弦音。 */
  playSwitchMode() {
    if (!this.#canPlay('switch', 90)) return;
    this.#tone({ type: 'sine', freqStart: 440, freqEnd: 523.25, duration: 0.09, gain: 0.028 });
    this.#tone({ type: 'sine', freqStart: 659.25, freqEnd: 783.99, duration: 0.12, gain: 0.024, delay: 0.045 });
  }

  /** 棋盘终局柔和落幕五声下行。 */
  playGameOver() {
    if (!this.#canPlay('gameover', 350)) return;
    const notes = [659.25, 587.33, 523.25, 392.0];
    notes.forEach((freq, idx) => {
      this.#tone({
        type: 'sine',
        freqStart: freq,
        freqEnd: freq * 0.99,
        duration: 0.28 + idx * 0.05,
        gain: 0.034,
        attack: 0.015,
        delay: idx * 0.095,
      });
    });
  }

  destroy() {
    clearTimeout(this.#idleSuspendTimer);
    this.#idleSuspendTimer = 0;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.#onVisibility);
    }
    if (this.#ctx && typeof this.#ctx.close === 'function') {
      void this.#ctx.close().catch(() => {});
    }
    this.#ctx = null;
    this.#noiseBuffer = null;
    this.#lastPlay.clear();
  }
}
