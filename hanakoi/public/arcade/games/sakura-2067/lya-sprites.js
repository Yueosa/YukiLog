/**
 * 《夜樱 2067》小恋（Lya）青春活力 Pose / 舞蹈循环 + 动态残影速度线瞬移渲染器 + 哈基米白粉猫：
 * - 多套可爱手绘循环动画：
 *   * `chika`（书记摇 4 帧循环）& `loli`（萝莉摇 4 帧循环）来自 `lya-dance-2067.webp`
 *   * `peace`（比耶 2 帧）/ `hips`（叉腰 2 帧）/ `cool`（耍帅 2 帧）/ `cheer`（欢呼 2 帧）来自 `lya-poses-2067.webp`（自动检测加载）
 *   * `idle`（站立自然眨眼）/ `shy`（摸头害羞）/ `sleepy`（打盹）来自 `lya-2067.webp`
 * - 移动时用「动态残影拖尾 + 速度线 + 落点果冻弹跳切新 Pose」替代僵硬跑步，节奏感拉满
 * - 零逐帧 ctx.shadowBlur，稳定 60fps
 */

const TAU = Math.PI * 2;
const LYA_BASE_URL = '/static/public/arcade/art/lya-2067.webp';
const LYA_DANCE_URL = '/static/public/arcade/art/lya-dance-2067.webp';
const LYA_POSES_URL = '/static/public/arcade/art/lya-poses-2067.webp';
const CAT_ATLAS_URL = '/static/public/arcade/art/cat-2067.webp';

const LYA_CELL = 256;
const LYA_FOOT_Y = 244;
const CAT_CELL = 192;
const CAT_FOOT_Y = 178;

/* @palette-exception: character pixel art */
const SPRITE_ART_PALETTE = Object.freeze({
  dashPink: 'rgba(255, 194, 224, 0.92)',
  dashIce: 'rgba(176, 224, 255, 0.92)',
  dashFade: 'rgba(255, 255, 255, 0)',
  lyaShadow: 'rgba(10, 15, 36, 0.34)',
  catShadow: 'rgba(10, 15, 36, 0.3)',
  emoteSleepy: '#C0DCFF',
  emoteShy: '#FFA4C4',
  emoteHeart: '#FFB4D2',
  catEmote: '#FFB2D0',
});

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

class Spring1D {
  constructor(value = 0, stiffness = 190, damping = 13) {
    this.value = value;
    this.target = value;
    this.vel = 0;
    this.stiffness = stiffness;
    this.damping = damping;
  }

  impulse(dv) {
    this.vel += dv;
  }

  step(dt) {
    const h = Math.min(dt, 0.045);
    const f = (this.target - this.value) * this.stiffness - this.vel * this.damping;
    this.vel += f * h;
    this.value += this.vel * h;
    return this.value;
  }
}

let imgBase = null;
let imgDance = null;
let imgPoses = null;
let imgCat = null;

function loadImage(url) {
  if (typeof Image === 'undefined') return null;
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  return img;
}

function ensureAtlases() {
  if (!imgBase) imgBase = loadImage(LYA_BASE_URL);
  if (!imgDance) imgDance = loadImage(LYA_DANCE_URL);
  if (!imgPoses) imgPoses = loadImage(LYA_POSES_URL);
  if (!imgCat) imgCat = loadImage(CAT_ATLAS_URL);
}

function isLoaded(img) {
  return Boolean(img?.complete && img.naturalWidth > 0);
}

// 姿势 / 舞蹈库定义
const POSE_DEFS = Object.freeze({
  chika: Object.freeze({ sheet: 'dance', row: 0, cols: [0, 1, 2, 3], fps: 4.8, bouncePx: 4.5, swayRad: 0.035 }),
  loli: Object.freeze({ sheet: 'dance', row: 1, cols: [0, 1, 2, 3], fps: 5.2, bouncePx: 5.0, swayRad: 0.042 }),
  peace: Object.freeze({ sheet: 'poses', row: 0, cols: [0, 1], fps: 2.8, bouncePx: 3.5, swayRad: 0.025 }),
  hips: Object.freeze({ sheet: 'poses', row: 0, cols: [2, 3], fps: 2.6, bouncePx: 3.2, swayRad: 0.03 }),
  cool: Object.freeze({ sheet: 'poses', row: 1, cols: [0, 1], fps: 2.8, bouncePx: 3.4, swayRad: 0.026 }),
  cheer: Object.freeze({ sheet: 'poses', row: 1, cols: [2, 3], fps: 3.8, bouncePx: 5.5, swayRad: 0.032 }),
  idle: Object.freeze({ sheet: 'base', row: 1, cols: [0], fps: 1, bouncePx: 0, swayRad: 0 }),
});

export class LyaSpriteActor2067 {
  #time = 0;
  #idleTime = 0;
  #facing = 1;

  // 当前活力 Pose / 舞蹈状态
  #poseName = 'chika';
  #posePhase = 0;
  #mood = 'happy'; // happy | shy | sleepy
  #moodTimer = 0;
  #blinkCooldown = 2.8;
  #blinkTimer = 0;
  #doubleBlinkPending = false;
  #emoteKind = '';
  #emoteTimer = 0;

  // 动态弹性与落点弹跳
  #patSquish = new Spring1D(0, 220, 12);
  #landPop = new Spring1D(0, 260, 14);
  #celebrateHop = new Spring1D(0, 190, 11);

  // 猫猫独立物理与连撸彩蛋
  #catBounce = new Spring1D(0, 195, 11);
  #catSpin = new Spring1D(0, 130, 10);
  #catEmoteTimer = 0;
  #catEmoteText = '♡';
  #catPetCombo = 0;
  #catPetComboTimer = 0;

  constructor() {
    ensureAtlases();
  }

  get mood() {
    return this.#mood;
  }

  get poseName() {
    return this.#poseName;
  }

  setFacing(dir) {
    this.#facing = dir < 0 ? -1 : 1;
  }

  /** 获取当前已成功加载的可用活力 Pose / 舞蹈池。 */
  #availablePoses() {
    const list = [];
    if (isLoaded(imgDance)) list.push('chika', 'loli');
    if (isLoaded(imgPoses)) list.push('peace', 'hips', 'cool', 'cheer');
    if (list.length === 0) list.push('idle');
    return list;
  }

  /** 冲刺落地瞬间切到一套全新的青春活力 Pose / 舞蹈并触发果冻定格弹跳！ */
  switchToNextPose() {
    this.#idleTime = 0;
    if (this.#mood === 'sleepy') {
      this.#mood = 'happy';
      this.#emoteKind = '';
    }
    const pool = this.#availablePoses();
    const candidates = pool.length > 1 ? pool.filter((p) => p !== this.#poseName) : pool;
    this.#poseName = candidates[Math.floor(Math.random() * candidates.length)];
    this.#posePhase = 0;
    this.#landPop.value = 1;
    this.#landPop.impulse(-2.2);
  }

  wakeUp() {
    this.#idleTime = 0;
    if (this.#mood === 'sleepy') {
      this.#mood = 'happy';
      this.#moodTimer = 0;
      this.#emoteKind = '';
    }
  }

  setMood(mood, duration = 0) {
    if (mood === 'shy' || mood === 'sleepy' || mood === 'happy') {
      this.#mood = mood;
      this.#moodTimer = duration;
    }
    if (mood === 'shy') {
      this.#emoteKind = 'shy';
      this.#emoteTimer = Math.max(duration, 2.2);
    } else if (mood === 'sleepy') {
      this.#emoteKind = 'sleepy';
      this.#emoteTimer = 0;
    } else if (duration > 0) {
      this.#emoteKind = 'heart';
      this.#emoteTimer = duration;
    }
  }

  triggerLyaPet() {
    this.#idleTime = 0;
    this.#patSquish.value = 1;
    this.#patSquish.impulse(1.8);
    this.setMood('shy', 2.8);
  }

  triggerCelebrate(expr = 'happy') {
    this.#idleTime = 0;
    this.#celebrateHop.impulse(3.2);
    this.#catBounce.impulse(3.8);
    if (expr !== 'shy' && isLoaded(imgPoses)) {
      this.#poseName = 'cheer';
      this.#posePhase = 0;
    }
    this.setMood(expr === 'shy' ? 'shy' : 'happy', 3.0);
  }

  triggerCatPet() {
    this.#idleTime = 0;
    this.#catPetComboTimer = 3.2;
    this.#catPetCombo += 1;
    this.#catBounce.impulse(this.#catPetCombo >= 3 ? 6.0 : 4.2);
    this.#catEmoteTimer = 1.7;

    if (this.#catPetCombo >= 3) {
      this.#catPetCombo = 0;
      this.#catSpin.value = TAU;
      this.#catEmoteText = '喵♡';
      return { superPet: true };
    }
    this.#catEmoteText = Math.random() < 0.45 ? '喵~' : '♡';
    return { superPet: false };
  }

  update(dt, { isDashing = false, autoActive = false } = {}) {
    const h = Math.min(Math.max(dt, 0.001), 0.05);
    this.#time += h;

    if (isDashing) {
      this.#idleTime = 0;
      if (this.#mood === 'sleepy') {
        this.#mood = 'happy';
        this.#emoteKind = '';
      }
    } else if (autoActive) {
      this.#idleTime = 0;
    } else {
      this.#idleTime += h;
    }

    if (this.#moodTimer > 0) {
      this.#moodTimer -= h;
      if (this.#moodTimer <= 0) {
        this.#moodTimer = 0;
        this.#mood = 'happy';
      }
    }
    if (this.#emoteTimer > 0) {
      this.#emoteTimer -= h;
      if (this.#emoteTimer <= 0 && this.#mood !== 'sleepy') {
        this.#emoteKind = '';
      }
    }

    // 静置 14 秒后进入温柔打盹态（留足时间欣赏小恋跳书记摇 / 萝莉摇！）
    if (this.#idleTime > 14 && this.#mood !== 'sleepy' && this.#moodTimer <= 0) {
      this.setMood('sleepy', 0);
    }

    // 推进当前 Pose / 舞蹈循环帧
    const def = POSE_DEFS[this.#poseName] || POSE_DEFS.idle;
    this.#posePhase = (this.#posePhase + h * def.fps) % def.cols.length;

    // 仅在纯 idle 帧时触发眨眼
    if (this.#poseName === 'idle' && this.#mood === 'happy') {
      if (this.#blinkTimer > 0) {
        this.#blinkTimer -= h;
        if (this.#blinkTimer <= 0) {
          this.#blinkTimer = 0;
          if (this.#doubleBlinkPending) {
            this.#doubleBlinkPending = false;
            this.#blinkCooldown = 0.14;
          } else {
            this.#blinkCooldown = 2.6 + Math.random() * 3.4;
          }
        }
      } else {
        this.#blinkCooldown -= h;
        if (this.#blinkCooldown <= 0) {
          this.#blinkTimer = 0.135;
          this.#doubleBlinkPending = Math.random() < 0.24;
        }
      }
    } else {
      this.#blinkTimer = 0;
    }

    this.#patSquish.target = 0;
    this.#landPop.target = 0;
    this.#celebrateHop.target = 0;
    this.#catBounce.target = 0;
    this.#catSpin.target = 0;

    this.#patSquish.step(h);
    this.#landPop.step(h);
    this.#celebrateHop.step(h);
    this.#catBounce.step(h);
    this.#catSpin.step(h);

    if (this.#celebrateHop.value < 0) {
      this.#celebrateHop.value = 0;
      this.#celebrateHop.vel = 0;
    }
    if (this.#catBounce.value < 0) {
      this.#catBounce.value = 0;
      this.#catBounce.vel = 0;
    }
    if (this.#catEmoteTimer > 0) {
      this.#catEmoteTimer = Math.max(0, this.#catEmoteTimer - h);
    }
    if (this.#catPetComboTimer > 0) {
      this.#catPetComboTimer -= h;
      if (this.#catPetComboTimer <= 0) this.#catPetCombo = 0;
    }
  }

  getLyaHitBounds(x, y, drawSize) {
    return {
      left: x - drawSize * 0.35,
      right: x + drawSize * 0.35,
      top: y - drawSize * 0.92,
      bottom: y + 6,
    };
  }

  getCatHitBounds(x, y, drawSize) {
    return {
      left: x - drawSize * 0.44,
      right: x + drawSize * 0.44,
      top: y - drawSize * 0.85,
      bottom: y + 8,
    };
  }

  #resolveFrame() {
    if (this.#mood === 'shy' && isLoaded(imgBase)) {
      return { img: imgBase, col: 2, row: 1, bouncePx: 0, swayRad: 0 };
    }
    if (this.#mood === 'sleepy' && isLoaded(imgBase)) {
      return { img: imgBase, col: 3, row: 1, bouncePx: 0, swayRad: 0 };
    }

    const def = POSE_DEFS[this.#poseName] || POSE_DEFS.idle;
    let img = imgBase;
    if (def.sheet === 'dance' && isLoaded(imgDance)) {
      img = imgDance;
    } else if (def.sheet === 'poses' && isLoaded(imgPoses)) {
      img = imgPoses;
    } else if (isLoaded(imgDance)) {
      const fb = POSE_DEFS.chika;
      return {
        img: imgDance,
        col: fb.cols[Math.floor(this.#posePhase) % fb.cols.length],
        row: fb.row,
        bouncePx: fb.bouncePx,
        swayRad: fb.swayRad,
      };
    } else if (isLoaded(imgBase)) {
      return {
        img: imgBase,
        col: this.#blinkTimer > 0 ? 1 : 0,
        row: 1,
        bouncePx: 0,
        swayRad: 0,
      };
    }

    const col = def.cols[Math.floor(this.#posePhase) % def.cols.length];
    return { img, col, row: def.row, bouncePx: def.bouncePx, swayRad: def.swayRad };
  }

  /**
   * 渲染小恋本体（支持动态残影拖尾 + 速度线冲刺感 + 落点定格青春活力 Pose / 舞蹈循环）。
   * dash: { active, dir, progress, trailXs: number[] }
   */
  drawLya(ctx, x, y, drawSize, { alpha = 1, isReflection = false, dash = null } = {}) {
    const frame = this.#resolveFrame();
    if (!isLoaded(frame.img) || alpha <= 0.01) return;

    const sx = frame.col * LYA_CELL;
    const sy = frame.row * LYA_CELL;
    const footFrac = LYA_FOOT_Y / LYA_CELL;

    // 1. 冲刺瞬移残影（多段透明残影拖尾 + 横向速度线！）
    if (!isReflection && dash?.active && Array.isArray(dash.trailXs)) {
      const stretch = 1 + Math.sin(dash.progress * Math.PI) * 0.24;
      const squash = 1 / Math.sqrt(stretch);

      // 速度线层（在残影和本体后方闪过）
      ctx.save();
      const lineAlpha = Math.sin(dash.progress * Math.PI) * 0.72;
      ctx.globalAlpha = lineAlpha;
      ctx.lineCap = 'round';
      for (let i = 0; i < 6; i += 1) {
        const ly = y - drawSize * (0.16 + i * 0.13);
        const len = drawSize * (0.55 + ((i * 37) % 5) * 0.14);
        const lx = x - dash.dir * (drawSize * 0.12 + (i % 3) * 16);
        const grad = ctx.createLinearGradient(lx, ly, lx - dash.dir * len, ly);
        grad.addColorStop(0, i % 2 === 0 ? SPRITE_ART_PALETTE.dashPink : SPRITE_ART_PALETTE.dashIce);
        grad.addColorStop(1, SPRITE_ART_PALETTE.dashFade);
        ctx.strokeStyle = grad;
        ctx.lineWidth = i % 2 === 0 ? 2.4 : 1.6;
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx - dash.dir * len, ly);
        ctx.stroke();
      }
      ctx.restore();

      // 半透残影队列（渐淡模糊拖影）
      for (let i = 0; i < dash.trailXs.length; i += 1) {
        const tx = dash.trailXs[i];
        const ratio = (i + 1) / (dash.trailXs.length + 1);
        ctx.save();
        ctx.globalAlpha = alpha * ratio * 0.34;
        ctx.translate(tx, y - 3);
        ctx.scale(stretch, squash);
        ctx.drawImage(
          frame.img,
          sx,
          sy,
          LYA_CELL,
          LYA_CELL,
          -drawSize * 0.5,
          -drawSize * footFrac,
          drawSize,
          drawSize,
        );
        ctx.restore();
      }
    }

    // 2. 本体舞动/定格微动
    const beat = Math.sin(this.#posePhase * Math.PI);
    const beatBounce = frame.bouncePx > 0 && !dash?.active ? Math.abs(beat) * frame.bouncePx : 0;
    const swayRot = frame.swayRad > 0 && !dash?.active ? Math.sin(this.#posePhase * Math.PI * 0.5) * frame.swayRad : 0;
    const breathe = Math.sin(this.#time * (this.#mood === 'sleepy' ? 1.4 : 2.2));
    const pat = clamp(this.#patSquish.value, 0, 1.2);
    const pop = clamp(this.#landPop.value, -0.6, 1.2);
    const hopOffset = this.#celebrateHop.value * 10;

    let scaleY = clamp(1 + breathe * 0.015 - pat * 0.08 - pop * 0.075, 0.84, 1.08);
    let scaleX = 1 / Math.sqrt(scaleY);
    let bodyAlpha = alpha;

    if (dash?.active) {
      const peak = Math.sin(dash.progress * Math.PI);
      scaleX *= 1 + peak * 0.22;
      scaleY *= 1 - peak * 0.09;
      bodyAlpha *= 1 - peak * 0.16;
    }

    ctx.save();
    ctx.globalAlpha *= bodyAlpha;

    if (!isReflection) {
      ctx.fillStyle = SPRITE_ART_PALETTE.lyaShadow;
      ctx.beginPath();
      ctx.ellipse(x, y + 2, drawSize * 0.22 * scaleX, drawSize * 0.045, 0, 0, TAU);
      ctx.fill();
    }

    const anchorY = isReflection ? y + (beatBounce + hopOffset) * 0.35 : y - beatBounce - hopOffset;
    ctx.translate(x, anchorY);
    if (isReflection) {
      ctx.scale(scaleX, -scaleY * 0.52);
    } else {
      ctx.rotate(swayRot + (dash?.active ? dash.dir * 0.06 : 0));
      ctx.scale(scaleX, scaleY);
    }

    ctx.drawImage(
      frame.img,
      sx,
      sy,
      LYA_CELL,
      LYA_CELL,
      -drawSize * 0.5,
      -drawSize * footFrac,
      drawSize,
      drawSize,
    );
    ctx.restore();

    if (!isReflection && (this.#mood === 'sleepy' || this.#emoteKind)) {
      this.#drawLyaEmote(ctx, x, anchorY - drawSize * 0.86);
    }
  }

  #drawLyaEmote(ctx, x, y) {
    ctx.save();
    ctx.font = '700 13px "JetBrains Mono", "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (this.#mood === 'sleepy') {
      const drift = (this.#time * 11) % 18;
      ctx.globalAlpha = clamp(1 - drift / 20, 0.15, 0.9);
      ctx.fillStyle = SPRITE_ART_PALETTE.emoteSleepy;
      ctx.fillText('z', x + 28, y - drift);
      ctx.font = '700 10px "JetBrains Mono", sans-serif';
      ctx.fillText('Z', x + 37, y - drift * 0.7 - 8);
    } else if (this.#emoteKind === 'shy') {
      ctx.fillStyle = SPRITE_ART_PALETTE.emoteShy;
      ctx.fillText('//', x - 34, y + 10 + Math.sin(this.#time * 5) * 2);
    } else if (this.#emoteKind === 'heart') {
      ctx.fillStyle = SPRITE_ART_PALETTE.emoteHeart;
      ctx.fillText('♡', x + 30, y + 6 + Math.sin(this.#time * 4.5) * 3);
    }
    ctx.restore();
  }

  drawCat(ctx, x, y, drawSize, { facing = 1, isMoving = false, sleepy = false, alpha = 1, isReflection = false } = {}) {
    if (!isLoaded(imgCat) || alpha <= 0.01) return;

    const frameCol = sleepy ? 2 : isMoving ? 1 : 0;
    const sx = frameCol * CAT_CELL;
    const breathe = Math.sin(this.#time * 2.4 + 0.9);
    const bounce = this.#catBounce.value * 11;
    const trotBob = isMoving ? Math.abs(Math.sin(this.#time * 12)) * 4.5 : 0;
    const scaleY = 1 + breathe * 0.018;
    const scaleX = 1 / Math.sqrt(scaleY);
    const flipX = facing < 0 ? -1 : 1;

    ctx.save();
    ctx.globalAlpha *= alpha;

    if (!isReflection) {
      ctx.fillStyle = SPRITE_ART_PALETTE.catShadow;
      ctx.beginPath();
      ctx.ellipse(x, y + 2, drawSize * 0.28, drawSize * 0.06, 0, 0, TAU);
      ctx.fill();
    }

    const footFrac = CAT_FOOT_Y / CAT_CELL;
    const anchorY = isReflection ? y + (bounce + trotBob) * 0.35 : y - bounce - trotBob;
    ctx.translate(x, anchorY);
    if (isReflection) {
      ctx.scale(flipX * scaleX, -scaleY * 0.48);
    } else {
      if (Math.abs(this.#catSpin.value) > 0.02) {
        ctx.translate(0, -drawSize * 0.4);
        ctx.rotate(this.#catSpin.value);
        ctx.translate(0, drawSize * 0.4);
      }
      ctx.scale(flipX * scaleX, scaleY);
    }

    ctx.drawImage(
      imgCat,
      sx,
      0,
      CAT_CELL,
      CAT_CELL,
      -drawSize * 0.5,
      -drawSize * footFrac,
      drawSize,
      drawSize,
    );
    ctx.restore();

    if (!isReflection && this.#catEmoteTimer > 0) {
      const prog = 1 - this.#catEmoteTimer / 1.7;
      ctx.save();
      ctx.globalAlpha = clamp(1 - prog, 0, 1);
      ctx.fillStyle = SPRITE_ART_PALETTE.catEmote;
      ctx.font = '700 12px "Inter", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.#catEmoteText, x, anchorY - drawSize * 0.8 - prog * 14);
      ctx.restore();
    }
  }
}
