/**
 * 《夜樱 1999 · 星夜尖塔》零外部音频 Web Audio 合成音效引擎：
 * - 出牌轻拂、剑刃斩击、护盾凝结、能力觉醒、哈基米铃铛、敌方受击、玩家受伤、
 *   篝火疗愈、星火锻牌、Boss 觉醒低鸣、战利品收牌与登顶大九和弦庆典。
 */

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

    const attack = Math.min(0.014, duration * 0.22);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  #harp(freq, { duration = 0.24, gain = 0.04, delay = 0, shimmer = true } = {}) {
    this.#tone({ type: 'triangle', freqStart: freq, duration, gain, delay });
    if (shimmer) {
      this.#tone({
        type: 'sine',
        freqStart: freq * 2,
        duration: duration * 0.65,
        gain: gain * 0.32,
        delay: delay + 0.006,
      });
    }
  }

  /** 出牌音效（按攻击 / 技能 / 能力区分质感） */
  playCard(cardType = 'attack') {
    if (!this.#canPlay('card', 40)) return;
    if (cardType === 'attack') {
      this.#tone({ type: 'triangle', freqStart: 420, freqEnd: 165, duration: 0.11, gain: 0.048 });
      this.#tone({ type: 'sine', freqStart: 880, freqEnd: 520, duration: 0.09, gain: 0.025, delay: 0.015 });
      return;
    }
    if (cardType === 'power') {
      this.#harp(523.25, { duration: 0.22, gain: 0.038, delay: 0 });
      this.#harp(783.99, { duration: 0.28, gain: 0.04, delay: 0.055 });
      this.#harp(1046.5, { duration: 0.36, gain: 0.036, delay: 0.11 });
      return;
    }
    // skill
    this.#harp(659.25, { duration: 0.16, gain: 0.034, delay: 0 });
    this.#harp(880.0, { duration: 0.18, gain: 0.028, delay: 0.04 });
  }

  /** 格挡凝结清脆晶鸣 */
  playBlock() {
    if (!this.#canPlay('block', 50)) return;
    this.#tone({ type: 'sine', freqStart: 587.33, freqEnd: 783.99, duration: 0.12, gain: 0.034 });
    this.#tone({ type: 'triangle', freqStart: 1174.66, duration: 0.14, gain: 0.018, delay: 0.02 });
  }

  /** 敌影受击 / 击杀 */
  playEnemyHit(killed = false) {
    if (!this.#canPlay('ehit', 36)) return;
    this.#tone({ type: 'sawtooth', freqStart: 220, freqEnd: 88, duration: 0.12, gain: 0.038 });
    if (killed) {
      this.#harp(659.25, { duration: 0.22, gain: 0.04, delay: 0.04 });
      this.#harp(987.77, { duration: 0.3, gain: 0.042, delay: 0.095 });
    }
  }

  /** 玩家受到伤害（若完全格挡则轻闷声） */
  playPlayerHit(unblockedDmg = 0) {
    if (!this.#canPlay('phit', 70)) return;
    if (unblockedDmg <= 0) {
      this.#tone({ type: 'triangle', freqStart: 320, freqEnd: 240, duration: 0.09, gain: 0.03 });
      return;
    }
    this.#tone({ type: 'sawtooth', freqStart: 165, freqEnd: 62, duration: 0.22, gain: 0.05 });
    this.#tone({ type: 'triangle', freqStart: 420, freqEnd: 180, duration: 0.15, gain: 0.028, delay: 0.02 });
  }

  /** 遗物触发清脆星铃 */
  playRelic() {
    if (!this.#canPlay('relic', 75)) return;
    this.#harp(880.0, { duration: 0.2, gain: 0.038, delay: 0 });
    this.#harp(1318.5, { duration: 0.28, gain: 0.034, delay: 0.055 });
  }

  /** 回合结束轻拨 */
  playEndTurn() {
    if (!this.#canPlay('endturn', 90)) return;
    this.#tone({ type: 'sine', freqStart: 440, freqEnd: 330, duration: 0.13, gain: 0.028 });
  }

  /** 新回合开始星铃 */
  playNewTurn() {
    if (!this.#canPlay('newturn', 120)) return;
    this.#harp(587.33, { duration: 0.18, gain: 0.032, delay: 0 });
    this.#harp(880.0, { duration: 0.24, gain: 0.03, delay: 0.065 });
  }

  /** 敌方护盾 / 蓄力强化 */
  playEnemyBuff() {
    if (!this.#canPlay('ebuff', 90)) return;
    this.#tone({ type: 'triangle', freqStart: 330, freqEnd: 493.88, duration: 0.18, gain: 0.034 });
    this.#tone({ type: 'sine', freqStart: 659.25, freqEnd: 783.99, duration: 0.2, gain: 0.022, delay: 0.05 });
  }

  /** 敌方施放诅咒 / 减益 */
  playEnemyDebuff() {
    if (!this.#canPlay('edebuff', 90)) return;
    this.#tone({ type: 'sawtooth', freqStart: 370, freqEnd: 207.65, duration: 0.24, gain: 0.028 });
    this.#tone({ type: 'triangle', freqStart: 277.18, freqEnd: 174.61, duration: 0.22, gain: 0.024, delay: 0.06 });
  }

  /** 篝火小憩柔暖和弦 */
  playHeal() {
    if (!this.#canPlay('heal', 120)) return;
    [523.25, 659.25, 783.99].forEach((f, idx) => {
      this.#harp(f, { duration: 0.3, gain: 0.036, delay: idx * 0.065 });
    });
  }

  /** 星火锻牌打铁星鸣 */
  playSmith() {
    if (!this.#canPlay('smith', 150)) return;
    this.#tone({ type: 'triangle', freqStart: 1046.5, freqEnd: 1567.98, duration: 0.18, gain: 0.044 });
    this.#harp(1318.5, { duration: 0.36, gain: 0.04, delay: 0.06 });
    this.#harp(2093.0, { duration: 0.42, gain: 0.026, delay: 0.12 });
  }

  /** Boss 半血觉醒低鸣警报 */
  playBossRoar() {
    if (!this.#canPlay('roar', 300)) return;
    this.#tone({ type: 'sawtooth', freqStart: 130, freqEnd: 65, duration: 0.45, gain: 0.055 });
    this.#tone({ type: 'triangle', freqStart: 196, freqEnd: 92, duration: 0.4, gain: 0.04, delay: 0.08 });
  }

  /** 互动摸头/撸猫轻音 */
  playPet() {
    if (!this.#canPlay('pet', 90)) return;
    this.#harp(783.99, { duration: 0.14, gain: 0.03 });
    this.#harp(1046.5, { duration: 0.18, gain: 0.026, delay: 0.055 });
  }

  /** 无效操作提示 */
  playBlocked() {
    if (!this.#canPlay('blocked', 110)) return;
    this.#tone({ type: 'sine', freqStart: 290, freqEnd: 230, duration: 0.09, gain: 0.024 });
  }

  /** 层数突破小胜利 */
  playFloorClear() {
    if (!this.#canPlay('clear', 200)) return;
    [587.33, 739.99, 880.0, 1174.66].forEach((f, idx) => {
      this.#harp(f, { duration: 0.28, gain: 0.038, delay: idx * 0.06 });
    });
  }

  /** 十层登顶庆典竖琴 */
  playVictory() {
    if (!this.#canPlay('victory', 400)) return;
    [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98].forEach((f, idx) => {
      this.#harp(f, {
        duration: idx >= 4 ? 0.72 : 0.36,
        gain: idx >= 4 ? 0.048 : 0.04,
        delay: idx * 0.085,
      });
    });
  }

  /** 攀登止步暮钟 */
  playGameOver() {
    if (!this.#canPlay('gameover', 400)) return;
    [493.88, 440.0, 392.0, 329.63].forEach((f, idx) => {
      this.#harp(f, {
        duration: idx === 3 ? 0.6 : 0.28,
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
