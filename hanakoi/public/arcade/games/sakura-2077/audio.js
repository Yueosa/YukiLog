/**
 * 《夜樱 2077》零外部资源 Web Audio 合成音效引擎：
 * - 拾取经验宝石时播放限频递增五声音阶叮咚音效，连吸 50 颗也不爆音；
 * - 涵盖飞刃、星环、哈基米喵扑、落雷、月华斩、星火、樱闪、升级号角、超武开箱与清屏炸弹。
 */

const GEM_PENTATONIC = Object.freeze([
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.00, // A5
  1046.50, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
]);

export class SynthAudio2077 {
  #ctx = null;
  #master = null;
  #muted = false;
  #lastPlay = new Map();
  #gemStep = 0;
  #lastGemTs = 0;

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
      this.#master = this.#ctx.createGain();
      this.#master.gain.value = 0.72;
      this.#master.connect(this.#ctx.destination);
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

  #tone({ type = 'sine', freqStart, freqEnd = null, duration = 0.08, gain = 0.04, delay = 0 }) {
    if (this.#muted) return;
    this.unlock();
    const ctx = this.#ctx;
    const out = this.#master;
    if (!ctx || !out || ctx.state !== 'running') return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freqStart), now);
    if (freqEnd && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + Math.min(0.012, duration * 0.25));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(out);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** 经验宝石递增五声音阶叮咚（46ms 限频防爆音，连吸顺滑如竖琴）。 */
  playGem(tier = 0) {
    if (!this.#canPlay('gem', 46)) return;
    const now = performance.now();
    if (now - this.#lastGemTs < 560) {
      this.#gemStep = Math.min(GEM_PENTATONIC.length - 1, this.#gemStep + 1);
    } else {
      this.#gemStep = Math.min(tier, 3);
    }
    this.#lastGemTs = now;
    const freq = GEM_PENTATONIC[this.#gemStep];
    this.#tone({
      type: tier >= 2 ? 'triangle' : 'sine',
      freqStart: freq,
      freqEnd: freq * 1.04,
      duration: tier >= 2 ? 0.12 : 0.075,
      gain: tier >= 2 ? 0.042 : 0.028,
    });
  }

  playWeapon(weaponId, evolved = false) {
    switch (weaponId) {
      case 'sakura_blade':
        if (!this.#canPlay('blade', evolved ? 110 : 120)) return;
        this.#tone({
          type: 'triangle',
          freqStart: evolved ? 980 : 820,
          freqEnd: evolved ? 440 : 390,
          duration: 0.06,
          gain: 0.024,
        });
        break;
      case 'star_ring':
        if (!this.#canPlay('ring', 260)) return;
        this.#tone({ type: 'sine', freqStart: 660, freqEnd: 880, duration: 0.09, gain: 0.018 });
        break;
      case 'hakimi_pounce':
        if (!this.#canPlay('cat', evolved ? 150 : 210)) return;
        // 灵动可爱的猫猫「喵呜~」双滑音
        this.#tone({ type: 'triangle', freqStart: 640, freqEnd: 1020, duration: 0.075, gain: 0.036, delay: 0 });
        this.#tone({ type: 'sine', freqStart: 980, freqEnd: 740, duration: 0.09, gain: 0.028, delay: 0.055 });
        break;
      case 'sky_bolt':
        if (!this.#canPlay('bolt', 130)) return;
        this.#tone({ type: 'sawtooth', freqStart: 1120, freqEnd: 240, duration: 0.075, gain: 0.022, delay: 0 });
        this.#tone({ type: 'triangle', freqStart: 190, freqEnd: 62, duration: 0.14, gain: 0.04, delay: 0.02 });
        break;
      case 'moon_slash':
        if (!this.#canPlay('slash', 120)) return;
        // 回旋月轮呼啸破风双音
        this.#tone({
          type: 'triangle',
          freqStart: evolved ? 540 : 460,
          freqEnd: evolved ? 220 : 190,
          duration: 0.11,
          gain: evolved ? 0.044 : 0.034,
          delay: 0,
        });
        this.#tone({
          type: 'sine',
          freqStart: evolved ? 340 : 280,
          freqEnd: evolved ? 660 : 540,
          duration: 0.12,
          gain: evolved ? 0.026 : 0.02,
          delay: 0.06,
        });
        break;
      case 'ember_field':
        if (!this.#canPlay('ember', 320)) return;
        this.#tone({ type: 'sine', freqStart: 220, freqEnd: 290, duration: 0.09, gain: 0.014 });
        break;
      default:
        break;
    }
  }

  playHit() {
    if (!this.#canPlay('hit', 55)) return;
    this.#tone({ type: 'triangle', freqStart: 310, freqEnd: 190, duration: 0.035, gain: 0.014 });
  }

  playDash() {
    if (!this.#canPlay('dash', 150)) return;
    this.#tone({ type: 'sine', freqStart: 540, freqEnd: 1220, duration: 0.12, gain: 0.044, delay: 0 });
    this.#tone({ type: 'triangle', freqStart: 880, freqEnd: 380, duration: 0.14, gain: 0.03, delay: 0.04 });
  }

  playHurt() {
    if (!this.#canPlay('hurt', 220)) return;
    this.#tone({ type: 'sawtooth', freqStart: 180, freqEnd: 64, duration: 0.16, gain: 0.05 });
  }

  playLevelUp() {
    if (!this.#canPlay('lvl', 260)) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      this.#tone({
        type: idx === 3 ? 'triangle' : 'sine',
        freqStart: f,
        freqEnd: f * 1.01,
        duration: idx === 3 ? 0.28 : 0.12,
        gain: idx === 3 ? 0.055 : 0.042,
        delay: idx * 0.065,
      });
    });
  }

  playChest(isEvolution = false) {
    if (!this.#canPlay('chest', 320)) return;
    const notes = isEvolution
      ? [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98]
      : [440, 554.37, 659.25, 880];
    notes.forEach((f, idx) => {
      this.#tone({
        type: idx % 2 === 0 ? 'triangle' : 'sine',
        freqStart: f,
        freqEnd: f * 1.015,
        duration: idx === notes.length - 1 ? 0.36 : 0.14,
        gain: isEvolution ? 0.052 : 0.044,
        delay: idx * 0.06,
      });
    });
  }

  playPickup(kind) {
    if (!this.#canPlay(`pick_${kind}`, 160)) return;
    if (kind === 'magnet') {
      this.#tone({ type: 'sine', freqStart: 392, freqEnd: 1174.66, duration: 0.28, gain: 0.05 });
    } else if (kind === 'daifuku') {
      this.#tone({ type: 'sine', freqStart: 587.33, freqEnd: 880, duration: 0.14, gain: 0.045, delay: 0 });
      this.#tone({ type: 'sine', freqStart: 880, freqEnd: 1174.66, duration: 0.18, gain: 0.045, delay: 0.08 });
    } else if (kind === 'sakura_bomb') {
      this.#tone({ type: 'triangle', freqStart: 220, freqEnd: 54, duration: 0.36, gain: 0.075, delay: 0 });
      this.#tone({ type: 'sine', freqStart: 1046.5, freqEnd: 523.25, duration: 0.38, gain: 0.05, delay: 0.06 });
    }
  }

  playBossSpawn() {
    if (!this.#canPlay('bossSpawn', 600)) return;
    this.#tone({ type: 'sawtooth', freqStart: 146.83, freqEnd: 130.81, duration: 0.24, gain: 0.045, delay: 0 });
    this.#tone({ type: 'sawtooth', freqStart: 130.81, freqEnd: 98.0, duration: 0.38, gain: 0.052, delay: 0.22 });
  }

  playBossKill() {
    if (!this.#canPlay('bossKill', 400)) return;
    const notes = [392, 523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      this.#tone({
        type: 'triangle',
        freqStart: f,
        freqEnd: f * 1.02,
        duration: idx === notes.length - 1 ? 0.42 : 0.16,
        gain: 0.056,
        delay: idx * 0.075,
      });
    });
  }

  playShrinePulse() {
    if (!this.#canPlay('shrinePulse', 320)) return;
    this.#tone({ type: 'sine', freqStart: 440, freqEnd: 659.25, duration: 0.22, gain: 0.04 });
    this.#tone({ type: 'triangle', freqStart: 329.63, freqEnd: 440, duration: 0.24, gain: 0.03, delay: 0.05 });
  }

  playShrineComplete() {
    if (!this.#canPlay('shrineDone', 360)) return;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((f, idx) => {
      this.#tone({
        type: idx % 2 === 0 ? 'triangle' : 'sine',
        freqStart: f,
        freqEnd: f * 1.015,
        duration: idx === notes.length - 1 ? 0.34 : 0.13,
        gain: 0.048,
        delay: idx * 0.055,
      });
    });
  }

  playBomberWarn() {
    if (!this.#canPlay('bomberWarn', 260)) return;
    this.#tone({ type: 'square', freqStart: 580, freqEnd: 880, duration: 0.07, gain: 0.022 });
  }

  playBomberExplode() {
    if (!this.#canPlay('bomberBoom', 160)) return;
    this.#tone({ type: 'sawtooth', freqStart: 165, freqEnd: 46, duration: 0.24, gain: 0.062 });
    this.#tone({ type: 'triangle', freqStart: 320, freqEnd: 78, duration: 0.18, gain: 0.042, delay: 0.02 });
  }

  playBatWall() {
    if (!this.#canPlay('batWall', 500)) return;
    this.#tone({ type: 'sawtooth', freqStart: 780, freqEnd: 310, duration: 0.22, gain: 0.035 });
    this.#tone({ type: 'triangle', freqStart: 520, freqEnd: 240, duration: 0.26, gain: 0.03, delay: 0.09 });
  }

  destroy() {
    if (this.#ctx && typeof this.#ctx.close === 'function') {
      void this.#ctx.close().catch(() => {});
    }
    this.#ctx = null;
    this.#master = null;
  }
}
