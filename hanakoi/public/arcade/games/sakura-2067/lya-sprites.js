/**
 * 《夜樱 2067》小恋（Lya）与白粉伙伴猫的真·二次元 Q 版精灵动画渲染器：
 * - 加载抠透并统一对齐脚底基准线的 4×2 小恋精灵图（`lya-2067.webp`：上排 4 帧流畅跑步循环，下排 站立/眨眼/害羞/打盹）
 * - 加载 3×1 白粉猫猫精灵图（`cat-2067.webp`：坐姿/欢快小跑/团睡）
 * - 叠加细腻的 Live2D 级呼吸微动、奔跑轻倾、脚步缓震、摸头软弹、连撸猫猫转圈卖萌与镜海柔和倒影
 * - 零逐帧 ctx.shadowBlur，稳定 60fps
 */

const TAU = Math.PI * 2;
const LYA_ATLAS_URL = '/static/public/arcade/art/lya-2067.webp';
const CAT_ATLAS_URL = '/static/public/arcade/art/cat-2067.webp';

// 4×2 精灵图网格尺寸（与预处理脚本严格锁定：每格 256×256，脚底基准 y=244）
const LYA_CELL = 256;
const LYA_FOOT_Y = 244;
// 3×1 猫猫精灵图网格尺寸（每格 192×192，脚底基准 y=178）
const CAT_CELL = 192;
const CAT_FOOT_Y = 178;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

class Spring1D {
  constructor(value = 0, stiffness = 170, damping = 13) {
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

let sharedLyaImg = null;
let sharedCatImg = null;

function ensureAtlases() {
  if (!sharedLyaImg && typeof Image !== 'undefined') {
    sharedLyaImg = new Image();
    sharedLyaImg.decoding = 'async';
    sharedLyaImg.src = LYA_ATLAS_URL;
  }
  if (!sharedCatImg && typeof Image !== 'undefined') {
    sharedCatImg = new Image();
    sharedCatImg.decoding = 'async';
    sharedCatImg.src = CAT_ATLAS_URL;
  }
}

export class LyaSpriteActor2067 {
  #time = 0;
  #idleTime = 0;
  #facing = 1; // 1 右, -1 左
  #runPhase = 0;
  #isRunning = false;

  // 表情与自然眨眼
  #mood = 'happy'; // happy | shy | sleepy
  #moodTimer = 0;
  #blinkCooldown = 2.8;
  #blinkTimer = 0;
  #doubleBlinkPending = false;
  #emoteKind = '';
  #emoteTimer = 0;

  // 柔和 Live2D 弹性微动（呼吸 / 奔跑轻倾 / 摸头 Q 弹 / 停机欢呼）
  #patSquish = new Spring1D(0, 210, 12);
  #celebrateHop = new Spring1D(0, 180, 11);
  #lean = new Spring1D(0, 110, 12);

  // 猫猫独立状态与撸猫交互
  #catBounce = new Spring1D(0, 190, 11);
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

  get ready() {
    return Boolean(sharedLyaImg?.complete && sharedLyaImg.naturalWidth > 0);
  }

  setFacing(dir) {
    this.#facing = dir < 0 ? -1 : 1;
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

  wakeUp() {
    this.#idleTime = 0;
    if (this.#mood === 'sleepy') {
      this.#mood = 'happy';
      this.#moodTimer = 0;
      this.#emoteKind = '';
    }
  }

  /** 点击摸摸小恋：切换害羞手绘姿势 + 软弹揉头反馈！ */
  triggerLyaPet() {
    this.#idleTime = 0;
    this.#patSquish.value = 1;
    this.#patSquish.impulse(1.8);
    this.setMood('shy', 2.8);
  }

  /** 程序停机（HALT）或里程碑欢呼！ */
  triggerCelebrate(expr = 'happy') {
    this.#idleTime = 0;
    this.#celebrateHop.impulse(3.2);
    this.#catBounce.impulse(3.8);
    this.setMood(expr === 'shy' ? 'shy' : 'happy', 3.0);
  }

  /** 点击撸哈基米白粉猫：独立轻跳 + 连撸 3 次触发转圈卖萌彩蛋！ */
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

  update(dt, { isRunning = false, runSpeedTilesPerSec = 0, dir = 1, autoActive = false } = {}) {
    const h = Math.min(Math.max(dt, 0.001), 0.05);
    this.#time += h;
    this.#isRunning = isRunning;

    if (isRunning) {
      this.#idleTime = 0;
      this.setFacing(dir);
      // 跑步帧率跟随实际跑速（标准步速约 10 帧/秒，4x 快进时轻快小碎步）
      const fps = clamp(7.5 + runSpeedTilesPerSec * 0.9, 8.5, 16);
      this.#runPhase = (this.#runPhase + h * fps) % 4;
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

    // 静置 11 秒后与猫猫一起进入打盹态
    if (this.#idleTime > 11 && this.#mood !== 'sleepy' && this.#moodTimer <= 0) {
      this.setMood('sleepy', 0);
    }

    // 自然随机眨眼（仅站立开心态切至 Row 1 Col 1 闭眼笑脸帧！）
    if (!isRunning && this.#mood === 'happy') {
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

    this.#lean.target = isRunning ? dir * 0.048 : 0;
    this.#patSquish.target = 0;
    this.#celebrateHop.target = 0;
    this.#catBounce.target = 0;
    this.#catSpin.target = 0;

    this.#lean.step(h);
    this.#patSquish.step(h);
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

  /** 获取小恋可点击区域（居中于站立点，方便摸摸头）。 */
  getLyaHitBounds(x, y, drawSize) {
    return {
      left: x - drawSize * 0.34,
      right: x + drawSize * 0.34,
      top: y - drawSize * 0.92,
      bottom: y + 6,
    };
  }

  /** 获取猫猫可点击区域（方便随时撸哈基米）。 */
  getCatHitBounds(x, y, drawSize) {
    return {
      left: x - drawSize * 0.44,
      right: x + drawSize * 0.44,
      top: y - drawSize * 0.85,
      bottom: y + 8,
    };
  }

  #pickLyaFrame() {
    if (this.#isRunning) {
      return { col: Math.floor(this.#runPhase) % 4, row: 0 };
    }
    if (this.#mood === 'shy') return { col: 2, row: 1 };
    if (this.#mood === 'sleepy') return { col: 3, row: 1 };
    if (this.#blinkTimer > 0) return { col: 1, row: 1 };
    return { col: 0, row: 1 };
  }

  /** 渲染小恋手绘精灵；(x, y) 为双脚站立的地面基准点。 */
  drawLya(ctx, x, y, drawSize, { alpha = 1, isReflection = false } = {}) {
    if (!sharedLyaImg?.complete || !sharedLyaImg.naturalWidth || alpha <= 0.01) return;

    const { col, row } = this.#pickLyaFrame();
    const sx = col * LYA_CELL;
    const sy = row * LYA_CELL;

    const breathe = Math.sin(this.#time * (this.#mood === 'sleepy' ? 1.4 : 2.1));
    const pat = clamp(this.#patSquish.value, 0, 1.2);
    const hopOffset = this.#celebrateHop.value * 10;
    // 跑步时仅保留极柔和的 3.5px 脚步轻弹，绝不乱跳出画面！
    const stepBob = this.#isRunning ? Math.abs(Math.sin(this.#runPhase * Math.PI * 0.5)) * 4.2 : 0;

    const scaleY = clamp(1 + breathe * 0.014 - pat * 0.075, 0.88, 1.06);
    const scaleX = 1 / Math.sqrt(scaleY);
    // 跑步帧默认朝右，向左跑时水平镜像；站立正面帧轻微随朝向保持灵动
    const flipX = this.#isRunning ? this.#facing : 1;

    ctx.save();
    ctx.globalAlpha *= alpha;

    if (!isReflection) {
      // 柔和脚底影
      ctx.fillStyle = 'rgba(10, 15, 36, 0.34)';
      ctx.beginPath();
      ctx.ellipse(x, y + 2, drawSize * 0.22, drawSize * 0.045, 0, 0, TAU);
      ctx.fill();
    }

    const footFrac = LYA_FOOT_Y / LYA_CELL;
    const anchorY = isReflection ? y + (stepBob + hopOffset) * 0.35 : y - stepBob - hopOffset;
    ctx.translate(x, anchorY);
    if (isReflection) {
      ctx.scale(flipX * scaleX, -scaleY * 0.52);
    } else {
      ctx.rotate(this.#lean.value);
      ctx.scale(flipX * scaleX, scaleY);
    }

    ctx.drawImage(
      sharedLyaImg,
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

    // 极轻盈的小表情星符（害羞 //、打盹 zZ、开心 ♡）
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
      ctx.fillStyle = '#C0DCFF';
      ctx.fillText('z', x + 28, y - drift);
      ctx.font = '700 10px "JetBrains Mono", sans-serif';
      ctx.fillText('Z', x + 37, y - drift * 0.7 - 8);
    } else if (this.#emoteKind === 'shy') {
      const floatY = Math.sin(this.#time * 5) * 2;
      ctx.fillStyle = '#FFA4C4';
      ctx.fillText('//', x - 34, y + 10 + floatY);
    } else if (this.#emoteKind === 'heart') {
      const floatY = Math.sin(this.#time * 4.5) * 3;
      ctx.fillStyle = '#FFB4D2';
      ctx.fillText('♡', x + 30, y + 6 + floatY);
    }
    ctx.restore();
  }

  /** 渲染白粉伙伴猫精灵；(x, y) 为猫爪落地基准点。 */
  drawCat(ctx, x, y, drawSize, { facing = 1, isRunning = false, sleepy = false, alpha = 1, isReflection = false } = {}) {
    if (!sharedCatImg?.complete || !sharedCatImg.naturalWidth || alpha <= 0.01) return;

    const frameCol = sleepy ? 2 : isRunning ? 1 : 0;
    const sx = frameCol * CAT_CELL;
    const breathe = Math.sin(this.#time * 2.4 + 0.9);
    const bounce = this.#catBounce.value * 11;
    const trotBob = isRunning ? Math.abs(Math.sin(this.#time * 12)) * 4.5 : 0;
    const scaleY = 1 + breathe * 0.018;
    const scaleX = 1 / Math.sqrt(scaleY);
    const flipX = facing < 0 ? -1 : 1;

    ctx.save();
    ctx.globalAlpha *= alpha;

    if (!isReflection) {
      ctx.fillStyle = 'rgba(10, 15, 36, 0.3)';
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
      sharedCatImg,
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
      ctx.fillStyle = '#FFB2D0';
      ctx.font = '700 12px "Inter", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.#catEmoteText, x, anchorY - drawSize * 0.8 - prog * 14);
      ctx.restore();
    }
  }
}
