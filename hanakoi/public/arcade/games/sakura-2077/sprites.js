/**
 * 《夜樱 2077》纯原生 Canvas 2D 精灵与特效渲染器（零逐帧 ctx.shadowBlur，稳定 60fps）：
 * - 完整复用小恋（lya-2067 跑步与待机 / lya-poses-2067 庆祝动作）与哈基米（cat-2067）原画图集；
 * - 离屏缓存无限星空夜樱庭院地砖纹理，平铺滚动零 GC；
 * - 统一消费 theme-tokens.js 设计色板，清晰区分 6 种武器/超武、敌群、宝石、宝箱与触控摇杆。
 */

import { mixChannels, readArcadePalette, withAlpha } from '../../theme-tokens.js';

const TAU = Math.PI * 2;
const LYA_BASE_URL = '/static/public/arcade/art/lya-2067.webp';
const LYA_POSES_URL = '/static/public/arcade/art/lya-poses-2067.webp';
const CAT_ATLAS_URL = '/static/public/arcade/art/cat-2067.webp';

const LYA_CELL = 256;
const LYA_FOOT_Y = 244;
const CAT_CELL = 192;
const CAT_FOOT_Y = 178;
const TILE_SIZE = 256;

/* @palette-exception: character pixel art */
const SPRITE_ART = Object.freeze({
  shadow: 'rgba(6, 10, 24, 0.42)',
  daifukuBody: '#FFE7F0',
  daifukuLeaf: '#6DC48A',
  daifukuAccent: '#F07DA4',
  slimeEye: '#FFF5D6',
  batEye: '#FF7096',
  chestWood: '#A8672B',
  chestTrim: '#FFE69C',
});

let imgBase = null;
let imgPoses = null;
let imgCat = null;

function loadImage(url) {
  if (typeof Image === 'undefined') return null;
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  return img;
}

export function ensureSurvivorAtlases() {
  if (!imgBase) imgBase = loadImage(LYA_BASE_URL);
  if (!imgPoses) imgPoses = loadImage(LYA_POSES_URL);
  if (!imgCat) imgCat = loadImage(CAT_ATLAS_URL);
}

function isLoaded(img) {
  return Boolean(img?.complete && img.naturalWidth > 0);
}

/** 构造离屏星空夜樱庭院地砖（256×256 无缝循环）。 */
function buildCourtyardTile(pal) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = TILE_SIZE;
  c.height = TILE_SIZE;
  const g = c.getContext('2d');
  if (!g) return null;

  const baseCh = mixChannels(pal.ch.bgBottom, pal.ch.bgTop, 0.22);
  g.fillStyle = `rgb(${baseCh[0]}, ${baseCh[1]}, ${baseCh[2]})`;
  g.fillRect(0, 0, TILE_SIZE, TILE_SIZE);

  // 柔和星靛石砖格线（64px 子格）
  g.strokeStyle = withAlpha(pal.ch.primary, 0.065);
  g.lineWidth = 1;
  for (let p = 0; p < TILE_SIZE; p += 64) {
    g.beginPath();
    g.moveTo(p + 0.5, 0);
    g.lineTo(p + 0.5, TILE_SIZE);
    g.moveTo(0, p + 0.5);
    g.lineTo(TILE_SIZE, p + 0.5);
    g.stroke();
  }

  // 主庭院石板交点菱形星纹
  g.fillStyle = withAlpha(pal.ch.primary, 0.12);
  const corners = [
    [0, 0], [128, 0], [0, 128], [128, 128],
    [64, 64], [192, 64], [64, 192], [192, 192],
  ];
  for (const [cx, cy] of corners) {
    g.beginPath();
    g.moveTo(cx, cy - 4);
    g.lineTo(cx + 4, cy);
    g.lineTo(cx, cy + 4);
    g.lineTo(cx - 4, cy);
    g.closePath();
    g.fill();
  }

  // 点缀静谧地面星尘与零星落樱
  const dots = [
    [34, 42, 1.3, pal.ch.primary, 0.18],
    [164, 28, 1.6, pal.ch.secondary, 0.16],
    [96, 152, 1.2, pal.ch.highlight, 0.18],
    [214, 118, 1.4, pal.ch.primary, 0.15],
    [48, 212, 1.5, pal.ch.secondary, 0.18],
    [186, 226, 1.2, pal.ch.highlight, 0.15],
    [122, 86, 1.1, pal.ch.white, 0.14],
  ];
  for (const [x, y, r, ch, a] of dots) {
    g.fillStyle = withAlpha(ch, a);
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  }

  // 几片轻落在庭院地砖上的樱花剪影
  g.save();
  g.fillStyle = withAlpha(pal.ch.secondary, 0.13);
  const petals = [
    [76, 36, 0.6],
    [206, 174, -0.8],
    [142, 232, 1.1],
  ];
  for (const [px, py, rot] of petals) {
    g.save();
    g.translate(px, py);
    g.rotate(rot);
    g.beginPath();
    g.ellipse(0, 0, 5.2, 2.5, 0, 0, TAU);
    g.fill();
    g.restore();
  }
  g.restore();

  return c;
}

export class SurvivorRenderer2077 {
  #palette = null;
  #tileCanvas = null;

  constructor(hostEl = null) {
    ensureSurvivorAtlases();
    this.refreshPalette(hostEl);
  }

  refreshPalette(hostEl = null) {
    this.#palette = readArcadePalette(hostEl);
    this.#tileCanvas = buildCourtyardTile(this.#palette);
  }

  get palette() {
    return this.#palette;
  }

  /** 渲染整个战场一帧。 */
  render(ctx, viewW, viewH, state) {
    const pal = this.#palette || readArcadePalette();
    const camX = state.camX;
    const camY = state.camY;
    const halfW = viewW * 0.5;
    const halfH = viewH * 0.5;

    ctx.save();
    // 屏幕微震
    if (state.shakeTime > 0 && state.shakeAmp > 0.2) {
      const sx = (Math.random() * 2 - 1) * state.shakeAmp;
      const sy = (Math.random() * 2 - 1) * state.shakeAmp;
      ctx.translate(sx, sy);
    }

    // 1. 无限星空庭院背景
    this.#drawBackground(ctx, viewW, viewH, camX, camY, pal);

    // 世界坐标系变换
    ctx.save();
    ctx.translate(Math.round(halfW - camX), Math.round(halfH - camY));

    // 2. 脚下星火领域 / 极光圣域（最底层地面光环）
    if (state.emberField) {
      this.#drawEmberField(ctx, state.player, state.emberField, state.time, pal);
    }

    // 3. Boss 冲锋预警线
    for (const e of state.enemies) {
      if (e.telegraphTimer > 0) {
        this.#drawBossTelegraph(ctx, e, pal);
      }
    }

    // 4. 地面经验宝石 & 特殊掉落（磁铁/大福/炸弹/宝箱）
    this.#drawGems(ctx, state.gems, camX, camY, halfW, halfH, state.time, pal);
    this.#drawPickups(ctx, state.pickups, camX, camY, halfW, halfH, state.time, pal);

    // 5. 地面冲击波（爪印波 / 感电环 / 樱吹雪清屏波）
    this.#drawShockwaves(ctx, state.shockwaves, pal);

    // 6. 敌群渲染
    this.#drawEnemies(ctx, state.enemies, camX, camY, halfW, halfH, state.time, pal);

    // 7. 哈基米伙伴 + 小恋残影 + 小恋本体 + 脚下迷你血条
    this.#drawDashGhosts(ctx, state.dashGhosts, state.time, pal);
    this.#drawCatSidekick(ctx, state.cat, state.time);
    this.#drawOverclockCats(ctx, state.overclockCats, state.time, pal);
    this.#drawLya(ctx, state.player, state.time, pal);

    // 8. 护身星环 / 永夜星轮
    if (state.starRingOrbs.length > 0) {
      this.#drawStarRing(ctx, state.player, state.starRingOrbs, state.starRingEvolved, state.time, pal);
    }

    // 9. 飞刃、月华斩弧、落雷星柱与敌方暗影弹幕
    this.#drawProjectiles(ctx, state.projectiles, pal);
    this.#drawEnemyBullets(ctx, state.enemyBullets, pal);
    this.#drawSlashes(ctx, state.slashes, pal);
    this.#drawBolts(ctx, state.bolts, pal);

    // 10. 粒子火花与伤害跳字
    this.#drawParticles(ctx, state.particles);
    this.#drawFloaters(ctx, state.floaters, pal);

    ctx.restore();

    // 11. 屏幕前景飘落夜樱花瓣
    this.#drawAmbientPetals(ctx, state.petals, viewW, viewH, pal);

    // 12. 屏外金色宝箱方向指示器
    this.#drawChestBeacons(ctx, state.pickups, camX, camY, viewW, viewH, state.time, pal, state.chestLabel);

    // 13. Boss 顶部血条（画在画布上方留出 XP 条空间）
    if (state.activeBoss) {
      this.#drawBossBar(ctx, viewW, state.activeBoss, pal, state.bossPrefix);
    }

    // 14. 移动端/鼠标拖拽虚拟摇杆反馈
    if (state.joystick?.active) {
      this.#drawVirtualJoystick(ctx, state.joystick, pal);
    }

    // 15. 全屏樱花闪光（清屏炸弹 / 升级）
    if (state.screenFlash > 0.01) {
      ctx.fillStyle = withAlpha(
        state.screenFlashKind === 'hurt' ? pal.ch.danger : pal.ch.secondary,
        Math.min(0.32, state.screenFlash * 0.32),
      );
      ctx.fillRect(0, 0, viewW, viewH);
    }

    ctx.restore();
  }

  #drawBackground(ctx, viewW, viewH, camX, camY, pal) {
    if (this.#tileCanvas) {
      const offX = -(((camX % TILE_SIZE) + TILE_SIZE) % TILE_SIZE);
      const offY = -(((camY % TILE_SIZE) + TILE_SIZE) % TILE_SIZE);
      for (let x = offX; x < viewW; x += TILE_SIZE) {
        for (let y = offY; y < viewH; y += TILE_SIZE) {
          ctx.drawImage(this.#tileCanvas, Math.floor(x), Math.floor(y));
        }
      }
    } else {
      ctx.fillStyle = pal.bgBottom;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    // 四角微暗渐晕聚焦主角与战况
    const vignette = ctx.createRadialGradient(
      viewW * 0.5,
      viewH * 0.5,
      Math.min(viewW, viewH) * 0.28,
      viewW * 0.5,
      viewH * 0.5,
      Math.hypot(viewW, viewH) * 0.62,
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, withAlpha(pal.ch.bgBottom, 0.52));
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, viewW, viewH);
  }

  #drawEmberField(ctx, player, field, time, pal) {
    const r = field.radius;
    const isEvo = field.evolved;
    const primaryCh = isEvo ? pal.ch.primary : pal.ch.warn;
    const secondaryCh = isEvo ? pal.ch.secondary : pal.ch.highlight;
    const pulse = 1 + Math.sin(time * (isEvo ? 5.2 : 3.4)) * 0.035;
    const drawR = r * pulse;

    const grad = ctx.createRadialGradient(player.x, player.y, drawR * 0.12, player.x, player.y, drawR);
    grad.addColorStop(0, withAlpha(primaryCh, isEvo ? 0.16 : 0.10));
    grad.addColorStop(0.68, withAlpha(secondaryCh, isEvo ? 0.14 : 0.11));
    grad.addColorStop(1, withAlpha(primaryCh, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(player.x, player.y, drawR, 0, TAU);
    ctx.fill();

    // 旋转虚线法阵环
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate(time * (isEvo ? 0.72 : 0.42));
    ctx.strokeStyle = withAlpha(secondaryCh, isEvo ? 0.52 : 0.36);
    ctx.lineWidth = isEvo ? 2.4 : 1.6;
    ctx.setLineDash(isEvo ? [18, 10] : [12, 12]);
    ctx.beginPath();
    ctx.arc(0, 0, drawR * 0.96, 0, TAU);
    ctx.stroke();
    if (isEvo) {
      ctx.rotate(-time * 1.3);
      ctx.strokeStyle = withAlpha(pal.ch.primary, 0.38);
      ctx.setLineDash([8, 14]);
      ctx.beginPath();
      ctx.arc(0, 0, drawR * 0.64, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  #drawBossTelegraph(ctx, e, pal) {
    const progress = 1 - Math.max(0, e.telegraphTimer / 0.7);
    const len = 360;
    const ex = e.x + Math.cos(e.chargeAngle) * len;
    const ey = e.y + Math.sin(e.chargeAngle) * len;
    ctx.save();
    ctx.strokeStyle = withAlpha(pal.ch.danger, 0.25 + progress * 0.45);
    ctx.lineWidth = 22 * (1 - progress * 0.35);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(e.x, e.y);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    ctx.strokeStyle = withAlpha(pal.ch.highlight, 0.75);
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.moveTo(e.x, e.y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.restore();
  }

  #drawGems(ctx, gems, camX, camY, halfW, halfH, time, pal) {
    const pad = 40;
    const tierColors = [
      pal.ch.primary,
      mixChannels(pal.ch.primary, pal.ch.success, 0.48),
      mixChannels(pal.ch.accent, pal.ch.secondary, 0.55),
      pal.ch.highlight,
    ];
    for (let i = 0; i < gems.length; i += 1) {
      const g = gems[i];
      if (Math.abs(g.x - camX) > halfW + pad || Math.abs(g.y - camY) > halfH + pad) continue;
      const ch = tierColors[g.tier] || pal.ch.primary;
      const sz = g.tier === 3 ? 8.5 : g.tier === 2 ? 7 : g.tier === 1 ? 5.8 : 4.8;
      const bob = Math.sin(time * 4.5 + g.phase) * 1.6;
      const y = g.y + bob;

      // 柔和外圈光晕
      ctx.fillStyle = withAlpha(ch, g.tier >= 2 ? 0.26 : 0.16);
      ctx.beginPath();
      ctx.arc(g.x, y, sz * 1.65, 0, TAU);
      ctx.fill();

      // 切面菱形宝石
      ctx.fillStyle = `rgb(${ch[0]}, ${ch[1]}, ${ch[2]})`;
      ctx.beginPath();
      ctx.moveTo(g.x, y - sz);
      ctx.lineTo(g.x + sz * 0.72, y);
      ctx.lineTo(g.x, y + sz);
      ctx.lineTo(g.x - sz * 0.72, y);
      ctx.closePath();
      ctx.fill();

      // 亮白切面反光
      ctx.fillStyle = withAlpha(pal.ch.white, 0.72);
      ctx.beginPath();
      ctx.moveTo(g.x, y - sz * 0.78);
      ctx.lineTo(g.x + sz * 0.3, y - sz * 0.1);
      ctx.lineTo(g.x, y - sz * 0.15);
      ctx.closePath();
      ctx.fill();
    }
  }

  #drawPickups(ctx, pickups, camX, camY, halfW, halfH, time, pal) {
    const pad = 64;
    for (let i = 0; i < pickups.length; i += 1) {
      const p = pickups[i];
      if (Math.abs(p.x - camX) > halfW + pad || Math.abs(p.y - camY) > halfH + pad) continue;
      const bob = Math.sin(time * 4.2 + i) * 3.2;
      const y = p.y + bob;

      if (p.kind === 'chest') {
        const pulse = 1 + Math.sin(time * 6) * 0.12;
        ctx.fillStyle = withAlpha(pal.ch.highlight, 0.24);
        ctx.beginPath();
        ctx.arc(p.x, y, 26 * pulse, 0, TAU);
        ctx.fill();

        ctx.strokeStyle = withAlpha(pal.ch.warn, 0.65);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, y, 21 * pulse, 0, TAU);
        ctx.stroke();

        // 宝箱主体
        ctx.fillStyle = SPRITE_ART.chestWood;
        ctx.fillRect(p.x - 13, y - 9, 26, 18);
        ctx.strokeStyle = SPRITE_ART.chestTrim;
        ctx.lineWidth = 2.4;
        ctx.strokeRect(p.x - 13, y - 9, 26, 18);
        ctx.beginPath();
        ctx.moveTo(p.x - 13, y - 1);
        ctx.lineTo(p.x + 13, y - 1);
        ctx.stroke();
        ctx.fillStyle = pal.highlight;
        ctx.fillRect(p.x - 3, y - 4, 6, 7);
      } else if (p.kind === 'magnet') {
        ctx.fillStyle = withAlpha(pal.ch.primary, 0.24);
        ctx.beginPath();
        ctx.arc(p.x, y, 18, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = pal.primary;
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(p.x, y - 1, 8, Math.PI, 0, false);
        ctx.lineTo(p.x + 8, y + 7);
        ctx.moveTo(p.x - 8, y - 1);
        ctx.lineTo(p.x - 8, y + 7);
        ctx.stroke();
        ctx.fillStyle = pal.secondary;
        ctx.fillRect(p.x - 10, y + 4, 4, 4);
        ctx.fillRect(p.x + 6, y + 4, 4, 4);
      } else if (p.kind === 'daifuku') {
        ctx.fillStyle = withAlpha(pal.ch.secondary, 0.24);
        ctx.beginPath();
        ctx.arc(p.x, y, 17, 0, TAU);
        ctx.fill();
        ctx.fillStyle = SPRITE_ART.daifukuBody;
        ctx.beginPath();
        ctx.ellipse(p.x, y + 2, 11, 8, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = SPRITE_ART.daifukuLeaf;
        ctx.beginPath();
        ctx.ellipse(p.x + 5, y - 5, 5, 2.5, -0.5, 0, TAU);
        ctx.fill();
        ctx.fillStyle = SPRITE_ART.daifukuAccent;
        ctx.beginPath();
        ctx.arc(p.x, y - 2, 3, 0, TAU);
        ctx.fill();
      } else if (p.kind === 'sakura_bomb') {
        const pulse = 1 + Math.sin(time * 7) * 0.1;
        ctx.fillStyle = withAlpha(pal.ch.secondaryStrong, 0.26);
        ctx.beginPath();
        ctx.arc(p.x, y, 20 * pulse, 0, TAU);
        ctx.fill();
        ctx.fillStyle = pal.secondary;
        for (let k = 0; k < 5; k += 1) {
          const a = time * 1.8 + (k * TAU) / 5;
          ctx.beginPath();
          ctx.ellipse(p.x + Math.cos(a) * 6, y + Math.sin(a) * 6, 5.5, 3.2, a, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = pal.highlight;
        ctx.beginPath();
        ctx.arc(p.x, y, 3.5, 0, TAU);
        ctx.fill();
      }
    }
  }

  #drawShockwaves(ctx, waves, pal) {
    for (let i = 0; i < waves.length; i += 1) {
      const w = waves[i];
      const prog = 1 - Math.max(0, w.life / w.maxLife);
      const r = w.r0 + (w.r1 - w.r0) * (1 - (1 - prog) * (1 - prog));
      const alpha = (1 - prog) * (w.alpha ?? 0.72);
      const ch = w.tone === 'primary'
        ? pal.ch.primary
        : w.tone === 'accent'
          ? pal.ch.accent
          : w.tone === 'warn'
            ? pal.ch.highlight
            : pal.ch.secondary;

      ctx.save();
      ctx.strokeStyle = withAlpha(ch, alpha);
      ctx.lineWidth = Math.max(1.5, (w.lineWidth || 5) * (1 - prog * 0.65));
      ctx.beginPath();
      ctx.arc(w.x, w.y, r, 0, TAU);
      ctx.stroke();

      if (w.paw) {
        // 哈基米粉色爪印核心印记
        ctx.fillStyle = withAlpha(pal.ch.secondary, alpha * 0.55);
        const s = Math.min(22, r * 0.28);
        ctx.beginPath();
        ctx.ellipse(w.x, w.y + s * 0.25, s * 0.62, s * 0.46, 0, 0, TAU);
        ctx.fill();
        const toes = [
          [-0.58, -0.35],
          [-0.2, -0.58],
          [0.2, -0.58],
          [0.58, -0.35],
        ];
        for (const [tx, ty] of toes) {
          ctx.beginPath();
          ctx.arc(w.x + tx * s, w.y + ty * s, s * 0.2, 0, TAU);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  #drawEnemies(ctx, enemies, camX, camY, halfW, halfH, time, pal) {
    const pad = 78;
    for (let i = 0; i < enemies.length; i += 1) {
      const e = enemies[i];
      if (Math.abs(e.x - camX) > halfW + pad || Math.abs(e.y - camY) > halfH + pad) continue;
      const r = e.radius;
      const hit = e.hitFlash > 0;
      const wobble = Math.sin(time * 7 + e.phase) * 0.08;

      // 脚下影子
      ctx.fillStyle = SPRITE_ART.shadow;
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + r * 0.78, r * 0.78, r * 0.26, 0, 0, TAU);
      ctx.fill();

      // 精英怪或 Boss 旋转光环
      if (e.isBoss || e.isElite) {
        const ringCh = e.isBoss ? pal.ch.danger : pal.ch.highlight;
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.rotate(time * (e.isBoss ? 1.4 : 1.9));
        ctx.strokeStyle = withAlpha(ringCh, e.isBoss ? 0.66 : 0.56);
        ctx.lineWidth = e.isBoss ? 3 : 2.2;
        ctx.setLineDash(e.isBoss ? [16, 10] : [9, 7]);
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.28, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(e.x, e.y);
      const sx = 1 + wobble;
      const sy = 1 - wobble;
      ctx.scale(e.vx < -8 ? -sx : sx, sy);

      if (e.kind === 'slime') {
        const bodyCh = hit ? pal.ch.white : e.isElite ? pal.ch.warn : mixChannels(pal.ch.accent, pal.ch.bgTop, 0.35);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        ctx.beginPath();
        ctx.arc(0, 2, r, Math.PI, 0, false);
        ctx.quadraticCurveTo(r, r * 0.85, 0, r * 0.82);
        ctx.quadraticCurveTo(-r, r * 0.85, -r, 2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = withAlpha(pal.ch.primary, 0.52);
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // 萌系星光眼
        ctx.fillStyle = SPRITE_ART.slimeEye;
        ctx.beginPath();
        ctx.arc(r * 0.25, 0, Math.max(2, r * 0.14), 0, TAU);
        ctx.arc(-r * 0.18, 0, Math.max(2, r * 0.14), 0, TAU);
        ctx.fill();
      } else if (e.kind === 'bat') {
        const flap = Math.sin(time * 16 + e.phase) * r * 0.48;
        const bodyCh = hit ? pal.ch.white : mixChannels(pal.ch.secondaryStrong, pal.ch.accent, 0.48);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.4);
        ctx.quadraticCurveTo(r * 0.8, -r * 0.9 - flap, r * 1.25, -flap * 0.4);
        ctx.quadraticCurveTo(r * 0.65, r * 0.5, 0, r * 0.45);
        ctx.quadraticCurveTo(-r * 0.65, r * 0.5, -r * 1.25, -flap * 0.4);
        ctx.quadraticCurveTo(-r * 0.8, -r * 0.9 - flap, 0, -r * 0.4);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = SPRITE_ART.batEye;
        ctx.beginPath();
        ctx.arc(r * 0.22, -1, 2.2, 0, TAU);
        ctx.arc(-r * 0.22, -1, 2.2, 0, TAU);
        ctx.fill();
      } else if (e.kind === 'armored') {
        const bodyCh = hit ? pal.ch.white : mixChannels(pal.ch.ink, pal.ch.primary, 0.28);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        ctx.beginPath();
        for (let k = 0; k < 6; k += 1) {
          const a = (k * TAU) / 6 - Math.PI / 6;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = e.isElite ? pal.highlight : pal.primary;
        ctx.lineWidth = 2.4;
        ctx.stroke();

        // 护甲横目缝
        ctx.fillStyle = pal.highlight;
        ctx.fillRect(-r * 0.42, -3, r * 0.84, 4.5);
      } else if (e.kind === 'shooter') {
        const bodyCh = hit ? pal.ch.white : mixChannels(pal.ch.accent, pal.ch.danger, 0.35);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        ctx.beginPath();
        ctx.moveTo(0, -r * 1.12);
        ctx.lineTo(r * 0.92, 0);
        ctx.lineTo(0, r * 1.02);
        ctx.lineTo(-r * 0.92, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.secondary;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = pal.highlight;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28, 0, TAU);
        ctx.fill();
      } else {
        // Boss: 星渊猎手 / 永夜魔王
        const isLord = e.kind === 'boss_lord';
        const bodyCh = hit
          ? pal.ch.white
          : isLord
            ? mixChannels(pal.ch.danger, pal.ch.bgBottom, 0.32)
            : mixChannels(pal.ch.accent, pal.ch.secondaryStrong, 0.45);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        const spikes = isLord ? 8 : 6;
        ctx.beginPath();
        for (let k = 0; k < spikes * 2; k += 1) {
          const a = (k * Math.PI) / spikes + time * (isLord ? 0.45 : -0.55);
          const rad = k % 2 === 0 ? r * 1.1 : r * 0.72;
          const px = Math.cos(a) * rad;
          const py = Math.sin(a) * rad;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = isLord ? pal.highlight : pal.secondary;
        ctx.lineWidth = 2.8;
        ctx.stroke();

        // 核心魔眼
        ctx.fillStyle = isLord ? pal.secondary : pal.highlight;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.36, 0, TAU);
        ctx.fill();
        ctx.fillStyle = pal.bgBottom;
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 0.12, r * 0.26, 0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();

      // 精英怪小血条（Boss 用顶部大血条）
      if (e.isElite && !e.isBoss) {
        const bw = Math.max(34, r * 1.9);
        const bx = e.x - bw * 0.5;
        const by = e.y - r - 10;
        const ratio = Math.max(0, Math.min(1, e.hp / Math.max(1, e.maxHp)));
        ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.76);
        ctx.fillRect(bx, by, bw, 4.5);
        ctx.fillStyle = pal.highlight;
        ctx.fillRect(bx, by, bw * ratio, 4.5);
      }
    }
  }

  #resolveLyaFrame(player, time) {
    if (player.hurtTimer > 0.22 && isLoaded(imgBase)) {
      return { img: imgBase, col: 2, row: 1 };
    }
    if (player.dashTimer > 0 && isLoaded(imgBase)) {
      return { img: imgBase, col: 0, row: 0 };
    }
    if (player.moving && isLoaded(imgBase)) {
      const col = Math.floor(player.runAnimPhase || 0) % 4;
      return { img: imgBase, col, row: 0 };
    }
    if (player.celebrateTimer > 0 && isLoaded(imgPoses)) {
      const col = Math.floor(time * 3.5) % 2;
      return { img: imgPoses, col, row: 0 };
    }
    if (isLoaded(imgBase)) {
      const blink = Math.floor(time * 0.45) !== Math.floor((time + 0.12) * 0.45);
      return { img: imgBase, col: blink ? 1 : 0, row: 1 };
    }
    return null;
  }

  #drawDashGhosts(ctx, ghosts, _time, pal) {
    const drawSize = 68;
    const footFrac = LYA_FOOT_Y / LYA_CELL;
    for (let i = 0; i < ghosts.length; i += 1) {
      const g = ghosts[i];
      const alpha = Math.max(0, g.life / g.maxLife) * 0.46;
      if (alpha <= 0.01) continue;

      // 粉色冲刺残影光环
      ctx.fillStyle = withAlpha(pal.ch.secondary, alpha * 0.42);
      ctx.beginPath();
      ctx.arc(g.x, g.y - drawSize * 0.36, 20, 0, TAU);
      ctx.fill();

      if (isLoaded(imgBase)) {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(g.x, g.y + 19);
        ctx.rotate(g.facing * 0.12);
        ctx.scale(g.facing < 0 ? -1.08 : 1.08, 0.94);
        ctx.drawImage(
          imgBase,
          0,
          0,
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
  }

  #drawLya(ctx, player, time, pal) {
    const drawSize = 70;
    const footFrac = LYA_FOOT_Y / LYA_CELL;
    const footY = player.y + 20;

    // 脚下影子
    ctx.fillStyle = SPRITE_ART.shadow;
    ctx.beginPath();
    ctx.ellipse(player.x, footY, 18, 6, 0, 0, TAU);
    ctx.fill();

    // 樱闪冲刺护体光环
    if (player.dashTimer > 0) {
      ctx.strokeStyle = withAlpha(pal.ch.secondary, 0.85);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(player.x, player.y, 32, 0, TAU);
      ctx.stroke();
    }

    const frame = this.#resolveLyaFrame(player, time);
    const blinkHide = player.invulnTimer > 0 && player.dashTimer <= 0 && Math.floor(time * 22) % 2 === 0;
    const runPhase = player.runAnimPhase || 0;
    const bob = player.dashTimer > 0
      ? 2.2
      : player.moving
        ? Math.abs(Math.sin(runPhase * Math.PI * 0.5)) * 1.4
        : Math.sin(time * 2.4) * 0.9;
    const tilt = player.dashTimer > 0
      ? player.facing * 0.13
      : player.moving
        ? (player.vx / 360) * 0.05
        : 0;

    ctx.save();
    if (blinkHide) ctx.globalAlpha = 0.42;
    ctx.translate(player.x, footY - bob);
    ctx.rotate(tilt);
    const stretch = player.dashTimer > 0 ? 1.12 : 1;
    ctx.scale((player.facing < 0 ? -1 : 1) * stretch, 1 / Math.sqrt(stretch));

    if (frame) {
      ctx.drawImage(
        frame.img,
        frame.col * LYA_CELL,
        frame.row * LYA_CELL,
        LYA_CELL,
        LYA_CELL,
        -drawSize * 0.5,
        -drawSize * footFrac,
        drawSize,
        drawSize,
      );
    } else {
      // 图集加载前的简洁兜底剪影
      ctx.fillStyle = pal.secondary;
      ctx.beginPath();
      ctx.arc(0, -24, 16, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 脚下高可读迷你生命条
    const bw = 42;
    const bx = player.x - bw * 0.5;
    const by = footY + 7;
    const hpRatio = Math.max(0, Math.min(1, player.hp / Math.max(1, player.maxHp)));
    ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.8);
    ctx.fillRect(bx - 1, by - 1, bw + 2, 7);
    ctx.fillStyle = hpRatio < 0.32 ? pal.danger : hpRatio < 0.6 ? pal.warn : pal.secondary;
    ctx.fillRect(bx, by, bw * hpRatio, 5);
  }

  #drawCatSidekick(ctx, cat, time) {
    if (!cat) return;
    const drawSize = 44;
    const footFrac = CAT_FOOT_Y / CAT_CELL;
    const footY = cat.y + 13;

    ctx.fillStyle = SPRITE_ART.shadow;
    ctx.beginPath();
    ctx.ellipse(cat.x, footY, 12, 4, 0, 0, TAU);
    ctx.fill();

    const pouncing = cat.state === 'pounce' || cat.state === 'return';
    const bob = pouncing ? Math.abs(Math.sin(time * 16)) * 4.2 : cat.moving ? Math.abs(Math.sin(time * 11)) * 2.4 : 0;

    ctx.save();
    ctx.translate(cat.x, footY - bob);
    const scale = pouncing ? 1.12 : 1;
    ctx.scale((cat.facing < 0 ? -1 : 1) * scale, scale);
    if (isLoaded(imgCat)) {
      const col = pouncing || cat.moving ? 1 : 0;
      ctx.drawImage(
        imgCat,
        col * CAT_CELL,
        0,
        CAT_CELL,
        CAT_CELL,
        -drawSize * 0.5,
        -drawSize * footFrac,
        drawSize,
        drawSize,
      );
    }
    ctx.restore();
  }

  #drawOverclockCats(ctx, clones, time, pal) {
    if (!clones || clones.length === 0) return;
    const drawSize = 46;
    const footFrac = CAT_FOOT_Y / CAT_CELL;
    for (let i = 0; i < clones.length; i += 1) {
      const c = clones[i];
      const striking = c.pounceCd <= 0 && Boolean(c.target);
      // 粉色猫猫冲刺残影尾迹
      ctx.fillStyle = withAlpha(pal.ch.secondary, striking ? 0.34 : 0.16);
      ctx.beginPath();
      ctx.arc(c.x, c.y, striking ? 19 : 14, 0, TAU);
      ctx.fill();

      ctx.save();
      ctx.globalAlpha = striking ? 0.88 : 0.6;
      const hop = striking ? Math.abs(Math.sin(time * 18 + i)) * 4.5 : Math.abs(Math.sin(time * 9 + i)) * 2;
      ctx.translate(c.x, c.y + 14 - hop);
      const scale = striking ? 1.08 : 0.96;
      ctx.scale(c.facing < 0 ? -scale : scale, scale);
      if (isLoaded(imgCat)) {
        ctx.drawImage(
          imgCat,
          CAT_CELL,
          0,
          CAT_CELL,
          CAT_CELL,
          -drawSize * 0.5,
          -drawSize * footFrac,
          drawSize,
          drawSize,
        );
      }
      ctx.restore();
    }
  }

  #drawStarRing(ctx, player, orbs, evolved, time, pal) {
    // 淡淡的星轨圆环辅助线
    const radii = new Set(orbs.map((o) => Math.round(o.orbitR)));
    for (const r of radii) {
      ctx.strokeStyle = withAlpha(evolved ? pal.ch.secondary : pal.ch.primary, evolved ? 0.24 : 0.14);
      ctx.lineWidth = evolved ? 2 : 1.2;
      ctx.beginPath();
      ctx.arc(player.x, player.y, r, 0, TAU);
      ctx.stroke();
    }

    for (let i = 0; i < orbs.length; i += 1) {
      const o = orbs[i];
      const ch = evolved ? (o.outer ? pal.ch.secondary : pal.ch.highlight) : pal.ch.primary;
      ctx.save();
      ctx.translate(o.x, o.y);
      ctx.rotate(time * (o.outer ? -6.5 : 5.5) + i);

      // 柔和星光晕
      ctx.fillStyle = withAlpha(ch, 0.26);
      ctx.beginPath();
      ctx.arc(0, 0, o.orbR * 1.45, 0, TAU);
      ctx.fill();

      // 四角星轮
      ctx.fillStyle = `rgb(${ch[0]}, ${ch[1]}, ${ch[2]})`;
      ctx.beginPath();
      for (let k = 0; k < 8; k += 1) {
        const a = (k * Math.PI) / 4;
        const rad = k % 2 === 0 ? o.orbR : o.orbR * 0.42;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = pal.white;
      ctx.beginPath();
      ctx.arc(0, 0, o.orbR * 0.28, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  #drawProjectiles(ctx, projectiles, pal) {
    for (let i = 0; i < projectiles.length; i += 1) {
      const p = projectiles[i];
      const evolved = p.evolved;
      const ch = evolved ? pal.ch.highlight : pal.ch.secondary;
      const coreCh = evolved ? pal.ch.secondaryStrong : pal.ch.white;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);

      // 柔和拖尾
      ctx.strokeStyle = withAlpha(pal.ch.secondary, evolved ? 0.56 : 0.42);
      ctx.lineWidth = evolved ? 5 : 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-p.radius * 2.1, 0);
      ctx.lineTo(p.radius * 0.6, 0);
      ctx.stroke();

      // 樱瓣飞刃本体
      ctx.fillStyle = `rgb(${ch[0]}, ${ch[1]}, ${ch[2]})`;
      ctx.beginPath();
      ctx.moveTo(p.radius * 1.45, 0);
      ctx.quadraticCurveTo(0, -p.radius * 0.72, -p.radius * 0.9, 0);
      ctx.quadraticCurveTo(0, p.radius * 0.72, p.radius * 1.45, 0);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = `rgb(${coreCh[0]}, ${coreCh[1]}, ${coreCh[2]})`;
      ctx.beginPath();
      ctx.ellipse(p.radius * 0.2, 0, p.radius * 0.46, p.radius * 0.2, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  #drawEnemyBullets(ctx, bullets, pal) {
    for (let i = 0; i < bullets.length; i += 1) {
      const b = bullets[i];
      ctx.fillStyle = withAlpha(pal.ch.danger, 0.34);
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius * 1.8, 0, TAU);
      ctx.fill();

      ctx.fillStyle = pal.danger;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, TAU);
      ctx.fill();

      ctx.fillStyle = pal.highlight;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius * 0.45, 0, TAU);
      ctx.fill();
    }
  }

  #drawSlashes(ctx, slashes, pal) {
    for (let i = 0; i < slashes.length; i += 1) {
      const s = slashes[i];
      const prog = 1 - Math.max(0, s.life / s.maxLife);
      const alpha = (1 - prog) * 0.88;
      const ch = s.evolved ? pal.ch.secondaryStrong : pal.ch.highlight;
      const rimCh = s.evolved ? pal.ch.highlight : pal.ch.primary;

      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);

      const r = s.range * (0.72 + prog * 0.28);
      const halfArc = s.arc * 0.5;

      // 宽幅月弧光带
      ctx.strokeStyle = withAlpha(ch, alpha * 0.42);
      ctx.lineWidth = s.evolved ? 34 : 24;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.84, -halfArc, halfArc);
      ctx.stroke();

      ctx.strokeStyle = withAlpha(rimCh, alpha);
      ctx.lineWidth = s.evolved ? 10 : 6.5;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.94, -halfArc * 0.92, halfArc * 0.92);
      ctx.stroke();

      ctx.strokeStyle = withAlpha(pal.ch.white, alpha * 0.95);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.96, -halfArc * 0.72, halfArc * 0.72);
      ctx.stroke();
      ctx.restore();
    }
  }

  #drawBolts(ctx, bolts, pal) {
    for (let i = 0; i < bolts.length; i += 1) {
      const b = bolts[i];
      const alpha = Math.max(0, b.life / b.maxLife);
      const ch = b.evolved ? pal.ch.highlight : pal.ch.primary;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = withAlpha(pal.ch.accent, alpha * 0.55);
      ctx.lineWidth = b.evolved ? 11 : 8;
      ctx.beginPath();
      for (let k = 0; k < b.points.length; k += 1) {
        const pt = b.points[k];
        if (k === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();

      ctx.strokeStyle = withAlpha(ch, alpha);
      ctx.lineWidth = b.evolved ? 4.2 : 3;
      ctx.stroke();

      ctx.strokeStyle = withAlpha(pal.ch.white, alpha);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }
  }

  #drawParticles(ctx, particles) {
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + alpha * 0.6), 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  #drawFloaters(ctx, floaters, pal) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < floaters.length; i += 1) {
      const f = floaters[i];
      const alpha = Math.max(0, Math.min(1, (f.life / f.maxLife) * 1.4));
      ctx.globalAlpha = alpha;
      ctx.font = f.big
        ? `800 16px ${pal.fontMono}`
        : `700 12.5px ${pal.fontMono}`;
      ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.8);
      ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  #drawAmbientPetals(ctx, petals, viewW, viewH, pal) {
    ctx.save();
    for (let i = 0; i < petals.length; i += 1) {
      const p = petals[i];
      ctx.save();
      ctx.translate(p.x % (viewW + 40), p.y % (viewH + 40));
      ctx.rotate(p.rot);
      ctx.fillStyle = withAlpha(pal.ch.secondary, p.alpha);
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.46, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  #drawChestBeacons(ctx, pickups, camX, camY, viewW, viewH, time, pal, label) {
    const halfW = viewW * 0.5;
    const halfH = viewH * 0.5;
    const margin = 38;
    for (let i = 0; i < pickups.length; i += 1) {
      const p = pickups[i];
      if (p.kind !== 'chest') continue;
      const dx = p.x - camX;
      const dy = p.y - camY;
      if (Math.abs(dx) < halfW - 24 && Math.abs(dy) < halfH - 24) continue;

      const angle = Math.atan2(dy, dx);
      const scale = Math.min(
        (halfW - margin) / Math.max(1, Math.abs(Math.cos(angle))),
        (halfH - margin - 26) / Math.max(1, Math.abs(Math.sin(angle))),
      );
      const bx = halfW + Math.cos(angle) * scale;
      const by = halfH + Math.sin(angle) * scale;
      const pulse = 1 + Math.sin(time * 7) * 0.1;

      ctx.save();
      ctx.translate(bx, by);
      ctx.fillStyle = withAlpha(pal.ch.warn, 0.9);
      ctx.beginPath();
      ctx.arc(0, 0, 15 * pulse, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = pal.highlight;
      ctx.lineWidth = 2;
      ctx.stroke();

      // 方向箭头
      ctx.save();
      ctx.rotate(angle);
      ctx.fillStyle = pal.highlight;
      ctx.beginPath();
      ctx.moveTo(21, 0);
      ctx.lineTo(13, -5);
      ctx.lineTo(13, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = pal.bgBottom;
      ctx.font = `700 10px ${pal.fontSans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label || '★', 0, 0.5);
      ctx.restore();
    }
  }

  #drawBossBar(ctx, viewW, boss, pal, prefix) {
    const bw = Math.min(420, Math.max(200, viewW - 44));
    const bx = (viewW - bw) * 0.5;
    const by = 54;
    const ratio = Math.max(0, Math.min(1, boss.hp / Math.max(1, boss.maxHp)));

    ctx.save();
    ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.84);
    ctx.beginPath();
    ctx.roundRect(bx - 6, by - 22, bw + 12, 36, 10);
    ctx.fill();
    ctx.strokeStyle = withAlpha(pal.ch.danger, 0.55);
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.font = `700 12px ${pal.fontSans}`;
    ctx.fillStyle = pal.highlight;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${prefix} · ${boss.name}`, bx + 2, by - 10);

    ctx.font = `700 11px ${pal.fontMono}`;
    ctx.fillStyle = pal.inkInverse;
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.ceil(boss.hp)} / ${Math.ceil(boss.maxHp)}`, bx + bw - 2, by - 10);

    ctx.fillStyle = withAlpha(pal.ch.white, 0.14);
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, 8, 4);
    ctx.fill();

    const grad = ctx.createLinearGradient(bx, by, bx + bw, by);
    grad.addColorStop(0, pal.danger);
    grad.addColorStop(1, pal.secondaryStrong);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(bx, by, Math.max(4, bw * ratio), 8, 4);
    ctx.fill();
    ctx.restore();
  }

  #drawVirtualJoystick(ctx, joy, pal) {
    ctx.save();
    ctx.fillStyle = withAlpha(pal.ch.bgTop, 0.36);
    ctx.strokeStyle = withAlpha(pal.ch.secondary, 0.55);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(joy.originX, joy.originY, joy.maxR, 0, TAU);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = withAlpha(pal.ch.secondary, 0.72);
    ctx.beginPath();
    ctx.arc(joy.knobX, joy.knobY, 20, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = withAlpha(pal.ch.white, 0.78);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}
