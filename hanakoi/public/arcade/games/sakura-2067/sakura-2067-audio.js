/**
 * 《夜樱 2067》极简治愈系 Web Audio 合成器：
 * - 柔和机械键帽低音 + 五声音阶八音盒单音（踩 6 上行暖音 / 踩 7 下行冰蓝音 / 空白轻铃）
 * - 摸小恋轻竖琴声、撸猫猫可爱小喵声、程序停机（HALT）与里程碑星辉和弦、编辑砖块玻璃敲击音
 */

const PENTATONIC_SCALE = Object.freeze([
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
]);

export class SynthAudio2067 {
  #ctx = null;
  #muted = false;
  #lastPlay = new Map();
  #melodyIdx = 4;

  get muted() {
    return this.#muted;
  }

  setMuted(next) {
    this.#muted = Boolean(next);
  }

  toggleMuted() {
    this.#muted = !this.#muted;
    if (!this.#muted) this.unlock();
    return this.#muted;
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

  #tone({
    type = 'sine',
    freqStart,
    freqEnd = freqStart,
    duration = 0.18,
    gain = 0.032,
    attack = 0.008,
    delay = 0,
  }) {
    if (this.#muted) return;
    this.unlock();
    const ctx = this.#ctx;
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime + Math.max(0, delay);
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freqStart), now);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }

    const atk = Math.min(attack, duration * 0.35);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + atk);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  /** 按空格或自动走一步：轻木键帽敲击 + 五声音阶八音盒单音。 */
  playStep(symbol, { isAuto = false, fast = false } = {}) {
    if (!this.#canPlay('step', fast ? 85 : 55)) return;

    this.#tone({
      type: 'triangle',
      freqStart: symbol === '6' ? 175 : symbol === '7' ? 152 : 162,
      freqEnd: 74,
      duration: 0.052,
      gain: fast ? 0.012 : isAuto ? 0.017 : 0.026,
      attack: 0.003,
    });

    if (symbol === '6') {
      this.#melodyIdx = this.#melodyIdx >= PENTATONIC_SCALE.length - 1 ? 5 : this.#melodyIdx + 1;
    } else if (symbol === '7') {
      this.#melodyIdx = this.#melodyIdx <= 1 ? 6 : this.#melodyIdx - 1;
    } else {
      this.#melodyIdx = (this.#melodyIdx + 2) % PENTATONIC_SCALE.length;
    }

    const baseHz = PENTATONIC_SCALE[this.#melodyIdx];
    const volume = fast ? 0.016 : isAuto ? 0.024 : 0.032;

    this.#tone({
      type: 'sine',
      freqStart: baseHz,
      duration: fast ? 0.14 : 0.24,
      gain: volume,
      attack: 0.006,
      delay: 0.007,
    });
    this.#tone({
      type: 'sine',
      freqStart: baseHz * 2,
      duration: fast ? 0.09 : 0.14,
      gain: volume * 0.2,
      attack: 0.005,
      delay: 0.01,
    });
  }

  /** 摸摸小恋时的轻柔竖琴双音。 */
  playPet() {
    if (!this.#canPlay('pet', 140)) return;
    this.#tone({ type: 'sine', freqStart: 659.25, freqEnd: 783.99, duration: 0.14, gain: 0.028, attack: 0.006 });
    this.#tone({ type: 'sine', freqStart: 1046.5, duration: 0.2, gain: 0.024, attack: 0.008, delay: 0.055 });
  }

  /** 撸猫猫时的可爱小喵颤音（连撸触发更高亮双音）。 */
  playCatMeow(superPet = false) {
    if (!this.#canPlay('cat', 140)) return;
    this.#tone({
      type: 'triangle',
      freqStart: superPet ? 740 : 620,
      freqEnd: superPet ? 1120 : 880,
      duration: 0.11,
      gain: 0.025,
      attack: 0.012,
    });
    this.#tone({
      type: 'sine',
      freqStart: superPet ? 1120 : 880,
      freqEnd: superPet ? 860 : 690,
      duration: 0.14,
      gain: 0.022,
      attack: 0.008,
      delay: 0.09,
    });
  }

  /** 编辑地图点击砖块时的清脆玻璃点按音。 */
  playTileEdit() {
    if (!this.#canPlay('edit', 50)) return;
    this.#tone({ type: 'sine', freqStart: 587.33, freqEnd: 783.99, duration: 0.09, gain: 0.024, attack: 0.004 });
  }

  /** 停机（HALT）或步数里程碑时的治愈星辉和弦。 */
  playMilestone() {
    if (!this.#canPlay('milestone', 350)) return;
    const chord = [523.25, 659.25, 783.99, 987.77, 1174.66];
    chord.forEach((hz, idx) => {
      this.#tone({
        type: 'sine',
        freqStart: hz,
        duration: 0.56,
        gain: 0.024,
        attack: 0.014,
        delay: idx * 0.045,
      });
    });
  }

  playToggle(active = true) {
    if (!this.#canPlay('toggle', 60)) return;
    this.#tone({
      type: 'sine',
      freqStart: active ? 523.25 : 440,
      freqEnd: active ? 659.25 : 349.23,
      duration: 0.11,
      gain: 0.024,
      attack: 0.005,
    });
  }
}
