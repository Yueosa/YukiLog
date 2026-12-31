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
const TILE_SIZE = 512;
const LANDMARK_CELL = 620;

/** 轻量确定性哈希：按世界区块 (gx, gy) 生成稳定地标（零数组分配）。 */
function hashCell(gx, gy, salt = 0) {
  let h = (Math.imul(gx, 374761393) + Math.imul(gy, 668265263) + Math.imul(salt, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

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

/** Layer 0 远景深空星云与繁星瓦片（512×512 透明底，0.14× 视差缓移）。 */
function buildStarNebulaTile(pal) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = TILE_SIZE;
  c.height = TILE_SIZE;
  const g = c.getContext('2d');
  if (!g) return null;

  // 柔和深空星云团（无锯齿，给整个庭院底层带来空间纵深）
  const nebulae = [
    [130, 120, 165, pal.ch.primary, 0.085],
    [390, 210, 190, pal.ch.secondary, 0.075],
    [250, 405, 175, pal.ch.accent, 0.08],
    [450, 440, 140, pal.ch.primary, 0.06],
  ];
  for (const [nx, ny, r, ch, a] of nebulae) {
    const grad = g.createRadialGradient(nx, ny, r * 0.08, nx, ny, r);
    grad.addColorStop(0, withAlpha(ch, a));
    grad.addColorStop(0.55, withAlpha(ch, a * 0.42));
    grad.addColorStop(1, withAlpha(ch, 0));
    g.fillStyle = grad;
    g.beginPath();
    g.arc(nx, ny, r, 0, TAU);
    g.fill();
  }

  // 远景繁星与十字微光星
  for (let i = 0; i < 48; i += 1) {
    const sx = hashCell(i, 11, 3) * TILE_SIZE;
    const sy = hashCell(i, 29, 7) * TILE_SIZE;
    const sr = 0.8 + hashCell(i, 47, 13) * 1.6;
    const ch = i % 5 === 0 ? pal.ch.secondary : i % 3 === 0 ? pal.ch.highlight : pal.ch.white;
    const alpha = 0.24 + hashCell(i, 61, 19) * 0.48;
    g.fillStyle = withAlpha(ch, alpha);
    g.beginPath();
    g.arc(sx, sy, sr, 0, TAU);
    g.fill();

    if (i % 9 === 0) {
      g.strokeStyle = withAlpha(ch, alpha * 0.6);
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(sx - 5.5, sy);
      g.lineTo(sx + 5.5, sy);
      g.moveTo(sx, sy - 5.5);
      g.lineTo(sx, sy + 5.5);
      g.stroke();
    }
  }
  return c;
}

/** Layer 1 中景浮岚与萤火星点瓦片（512×512 透明底，0.38× 视差飘动）。 */
function buildMistBokehTile(pal) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = TILE_SIZE;
  c.height = TILE_SIZE;
  const g = c.getContext('2d');
  if (!g) return null;

  // 斜向夜岚雾带
  g.save();
  g.rotate(-0.22);
  const wisps = [
    [60, 140, 210, 46, pal.ch.primary, 0.045],
    [240, 340, 240, 52, pal.ch.secondary, 0.04],
    [-40, 410, 190, 42, pal.ch.accent, 0.042],
  ];
  for (const [wx, wy, rx, ry, ch, a] of wisps) {
    const grad = g.createRadialGradient(wx, wy, 6, wx, wy, rx);
    grad.addColorStop(0, withAlpha(ch, a));
    grad.addColorStop(1, withAlpha(ch, 0));
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(wx, wy, rx, ry, 0, 0, TAU);
    g.fill();
  }
  g.restore();

  // 中景柔焦星萤光斑
  for (let i = 0; i < 16; i += 1) {
    const bx = hashCell(i, 71, 23) * TILE_SIZE;
    const by = hashCell(i, 89, 31) * TILE_SIZE;
    const br = 4 + hashCell(i, 103, 37) * 9;
    const ch = i % 2 === 0 ? pal.ch.secondary : pal.ch.primary;
    const grad = g.createRadialGradient(bx, by, 1, bx, by, br);
    grad.addColorStop(0, withAlpha(ch, 0.16));
    grad.addColorStop(1, withAlpha(ch, 0));
    g.fillStyle = grad;
    g.beginPath();
    g.arc(bx, by, br, 0, TAU);
    g.fill();
  }
  return c;
}

/** Layer 2 错落夜樱庭院石板纹理（512×512 半透石板，隐约透出底层星光与夜岚）。 */
function buildCourtyardTile(pal) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = TILE_SIZE;
  c.height = TILE_SIZE;
  const g = c.getContext('2d');
  if (!g) return null;

  const stoneDark = mixChannels(pal.ch.bgBottom, pal.ch.bgTop, 0.18);
  const stoneMid = mixChannels(pal.ch.bgBottom, pal.ch.bgTop, 0.34);
  const stoneTint = mixChannels(stoneMid, pal.ch.accent, 0.12);

  // 错缝砌筑 4×4 大块庭院石板（每块有微弱明暗层次与倒角高光，彻底告别死板方格纸）
  const rows = 4;
  const rowH = TILE_SIZE / rows;
  for (let r = 0; r < rows; r += 1) {
    const shift = (r % 2) * 64;
    const cols = 4;
    const colW = TILE_SIZE / cols;
    for (let k = -1; k <= cols; k += 1) {
      const x = k * colW + shift;
      const y = r * rowH;
      const toneRoll = hashCell(k + 8, r + 3, 5);
      const ch = toneRoll < 0.36 ? stoneDark : toneRoll < 0.74 ? stoneMid : stoneTint;
      const alpha = 0.44 + toneRoll * 0.16;

      g.fillStyle = withAlpha(ch, alpha);
      g.fillRect(x + 2.5, y + 2.5, colW - 5, rowH - 5);

      // 石板顶边微冷月光倒角
      g.strokeStyle = withAlpha(pal.ch.primary, 0.07);
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x + 3.5, y + 3.5);
      g.lineTo(x + colW - 3.5, y + 3.5);
      g.stroke();

      // 偶发细微古石刻纹
      if (toneRoll > 0.78) {
        g.strokeStyle = withAlpha(pal.ch.secondary, 0.055);
        g.strokeRect(x + 12, y + 12, colW - 24, rowH - 24);
      }
    }
  }

  // 主交汇点精雕星菱与细圆环
  const medallions = [
    [128, 128],
    [384, 384],
  ];
  for (const [cx, cy] of medallions) {
    g.strokeStyle = withAlpha(pal.ch.primary, 0.11);
    g.lineWidth = 1.1;
    g.beginPath();
    g.arc(cx, cy, 22, 0, TAU);
    g.stroke();
    g.fillStyle = withAlpha(pal.ch.primary, 0.13);
    g.beginPath();
    g.moveTo(cx, cy - 6);
    g.lineTo(cx + 6, cy);
    g.lineTo(cx, cy + 6);
    g.lineTo(cx - 6, cy);
    g.closePath();
    g.fill();
  }

  // 石缝间零星落樱与星尘
  for (let i = 0; i < 18; i += 1) {
    const px = hashCell(i, 17, 41) * TILE_SIZE;
    const py = hashCell(i, 37, 43) * TILE_SIZE;
    const rot = hashCell(i, 53, 47) * TAU;
    g.save();
    g.translate(px, py);
    g.rotate(rot);
    g.fillStyle = withAlpha(i % 3 === 0 ? pal.ch.highlight : pal.ch.secondary, 0.14);
    g.beginPath();
    g.ellipse(0, 0, 4.8, 2.2, 0, 0, TAU);
    g.fill();
    g.restore();
  }

  return c;
}

export class SurvivorRenderer2077 {
  #palette = null;
  #starTile = null;
  #mistTile = null;
  #tileCanvas = null;

  constructor(hostEl = null) {
    ensureSurvivorAtlases();
    this.refreshPalette(hostEl);
  }

  refreshPalette(hostEl = null) {
    this.#palette = readArcadePalette(hostEl);
    this.#starTile = buildStarNebulaTile(this.#palette);
    this.#mistTile = buildMistBokehTile(this.#palette);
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

    // 1. 四层视差夜樱星空庭院背景（深空星云 + 浮岚萤火 + 半透石板 + 动态夜色氛围）
    this.#drawBackground(ctx, viewW, viewH, camX, camY, state, pal);

    // 世界坐标系变换
    ctx.save();
    ctx.translate(Math.round(halfW - camX), Math.round(halfH - camY));

    // 1.5 世界空间确定性庭院地标（石灯笼暖光 / 月映水镜池 / 星轨石刻 / 汀步落樱）
    this.#drawWorldLandmarks(ctx, camX, camY, halfW, halfH, state.time, pal);

    // 2. 夜樱祭坛法阵 & 脚下星火领域 / 极光圣域
    if (state.shrine) {
      this.#drawShrine(ctx, state.shrine, state.shrineTitle, state.time, pal);
    }
    if (state.emberField) {
      this.#drawEmberField(ctx, state.player, state.emberField, state.time, pal);
    }

    // 3. 蝙蝠墙预警通道 & Boss 冲锋预警线
    if (state.batWallWarnings?.length > 0) {
      this.#drawBatWallWarnings(ctx, state.batWallWarnings, state.time, pal);
    }
    for (const e of state.enemies) {
      if (e.telegraphTimer > 0) {
        this.#drawBossTelegraph(ctx, e, pal);
      }
    }

    // 4. 地面经验宝石 & 特殊掉落（磁铁/大福/炸弹/宝箱）
    this.#drawGems(ctx, state.gems, camX, camY, halfW, halfH, state.time, pal);
    this.#drawPickups(ctx, state.pickups, camX, camY, halfW, halfH, state.time, pal);

    // 5. 地面冲击波（爪印波 / 感电环 / 自爆波 / 樱吹雪清屏波）
    this.#drawShockwaves(ctx, state.shockwaves, pal);

    // 6. 敌群渲染（含分裂史莱姆 / 自爆预警红圈 / 蝙蝠墙）
    this.#drawEnemies(ctx, state.enemies, camX, camY, halfW, halfH, state.time, pal);

    // 7. 护身星环、己方弹幕、回旋月轮、落雷、粒子与冲刺残影（全部压在小恋身下，绝不遮挡主角！）
    if (state.starRingOrbs.length > 0) {
      this.#drawStarRing(ctx, state.player, state.starRingOrbs, state.starRingEvolved, state.time, pal);
    }
    this.#drawProjectiles(ctx, state.projectiles, pal);
    if (state.boomerangs?.length > 0) {
      this.#drawBoomerangs(ctx, state.boomerangs, pal);
    }
    this.#drawSlashes(ctx, state.slashes, pal);
    this.#drawBolts(ctx, state.bolts, pal);
    this.#drawParticles(ctx, state.particles);

    // 8. 哈基米伙伴 + 小恋残影 + 小恋本体（始终位于己方弹幕之上，一眼锁定位置）
    this.#drawDashGhosts(ctx, state.dashGhosts, state.time, pal);
    this.#drawCatSidekick(ctx, state.cat, state.time);
    this.#drawOverclockCats(ctx, state.overclockCats, state.time, pal);
    this.#drawLya(ctx, state.player, state.time, pal, state.furyActive);

    // 9. 敌方危险弹幕与伤害跳字（保持最上层清晰躲避）
    this.#drawEnemyBullets(ctx, state.enemyBullets, pal);
    this.#drawFloaters(ctx, state.floaters, pal);

    ctx.restore();

    // 11. 前景纵深飘落夜樱花瓣 + 血月/狂热风丝
    this.#drawAmbientPetals(ctx, state.petals, viewW, viewH, camX, camY, state, pal);

    // 12. 屏外金色宝箱 & 夜樱祭坛方向指示器
    this.#drawChestBeacons(ctx, state.pickups, camX, camY, viewW, viewH, state.time, pal, state.chestLabel);
    if (state.shrine) {
      this.#drawShrineBeacon(ctx, state.shrine, camX, camY, viewW, viewH, state.time, pal, state.shrineLabel);
    }

    // 13. 多 Boss 顶部堆叠血条（自动避开顶栏计时器、狂热胶囊与移动端两行武器栏）
    if (state.activeBosses?.length > 0) {
      this.#drawBossBars(ctx, viewW, state.activeBosses, pal, state.bossPrefix, state.bossEnragedTag);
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

  #tileParallax(ctx, tile, viewW, viewH, ox, oy) {
    if (!tile) return;
    const startX = -(((ox % TILE_SIZE) + TILE_SIZE) % TILE_SIZE);
    const startY = -(((oy % TILE_SIZE) + TILE_SIZE) % TILE_SIZE);
    for (let x = startX; x < viewW; x += TILE_SIZE) {
      for (let y = startY; y < viewH; y += TILE_SIZE) {
        ctx.drawImage(tile, Math.floor(x), Math.floor(y));
      }
    }
  }

  #drawBackground(ctx, viewW, viewH, camX, camY, state, pal) {
    const phase = Math.min(1, state.nightPhase || 0);
    const blood = Math.min(1, state.bloodMoon || 0);

    // Layer 0a: 深空底色（随对局进程从清冷星靛渐变到绯樱血月夜色）
    const deepBase = mixChannels(pal.ch.bgBottom, pal.ch.accent, phase * 0.14);
    const topCh = mixChannels(pal.ch.bgTop, pal.ch.secondaryStrong, blood * 0.24 + phase * 0.08);
    const bgGrad = ctx.createLinearGradient(0, 0, 0, viewH);
    bgGrad.addColorStop(0, `rgb(${topCh[0]}, ${topCh[1]}, ${topCh[2]})`);
    bgGrad.addColorStop(1, `rgb(${deepBase[0]}, ${deepBase[1]}, ${deepBase[2]})`);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, viewW, viewH);

    // Layer 0b: 0.14× 远景星云繁星（走动时呈现真实深空视差）
    this.#tileParallax(ctx, this.#starTile, viewW, viewH, camX * 0.14 + state.time * 2.2, camY * 0.14);

    // Layer 1: 0.38× 中景浮岚与萤火星点
    this.#tileParallax(ctx, this.#mistTile, viewW, viewH, camX * 0.38 - state.time * 6, camY * 0.38 + state.time * 2);

    // Layer 2: 1.0× 半透夜樱庭院石板（石缝微透底层星海）
    this.#tileParallax(ctx, this.#tileCanvas, viewW, viewH, camX, camY);

    // 四角动态渐晕（血月狂潮 / Boss 在场 / 祭坛狂热时渲染鲜明氛围边缘）
    const hasBoss = Boolean(state.activeBosses?.length > 0);
    const edgeCh = blood > 0.05 || hasBoss
      ? mixChannels(pal.ch.bgBottom, pal.ch.danger, 0.32 * Math.max(blood, hasBoss ? 0.65 : 0))
      : state.furyActive
        ? mixChannels(pal.ch.bgBottom, pal.ch.warn, 0.24)
        : pal.ch.bgBottom;
    const vignette = ctx.createRadialGradient(
      viewW * 0.5,
      viewH * 0.5,
      Math.min(viewW, viewH) * 0.26,
      viewW * 0.5,
      viewH * 0.5,
      Math.hypot(viewW, viewH) * 0.64,
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, withAlpha(edgeCh, 0.56));
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, viewW, viewH);
  }

  /** 世界空间确定性庭院地标：石灯笼暖光池 / 月映水镜池 / 星轨石刻 / 汀步落樱，跑图时有真实景深与地标感。 */
  #drawWorldLandmarks(ctx, camX, camY, halfW, halfH, time, pal) {
    const pad = 160;
    const minGx = Math.floor((camX - halfW - pad) / LANDMARK_CELL);
    const maxGx = Math.floor((camX + halfW + pad) / LANDMARK_CELL);
    const minGy = Math.floor((camY - halfH - pad) / LANDMARK_CELL);
    const maxGy = Math.floor((camY + halfH + pad) / LANDMARK_CELL);

    for (let gx = minGx; gx <= maxGx; gx += 1) {
      for (let gy = minGy; gy <= maxGy; gy += 1) {
        // 出生点正中心保持清爽开阔
        if (gx === 0 && gy === 0) continue;
        const ox = (0.2 + hashCell(gx, gy, 1) * 0.6) * LANDMARK_CELL;
        const oy = (0.2 + hashCell(gx, gy, 2) * 0.6) * LANDMARK_CELL;
        const x = gx * LANDMARK_CELL + ox;
        const y = gy * LANDMARK_CELL + oy;
        const kind = Math.floor(hashCell(gx, gy, 3) * 4);

        if (kind === 0) {
          // 1. 夜庭石灯笼 + 微微摇曳的暖金灯影
          const flicker = 0.94 + Math.sin(time * 4.2 + gx * 1.7 + gy) * 0.06;
          const glowR = 88 * flicker;
          const grad = ctx.createRadialGradient(x, y, 6, x, y, glowR);
          grad.addColorStop(0, withAlpha(pal.ch.highlight, 0.24));
          grad.addColorStop(0.5, withAlpha(pal.ch.warn, 0.11));
          grad.addColorStop(1, withAlpha(pal.ch.warn, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(x, y, glowR, 0, TAU);
          ctx.fill();

          // 石灯笼俯视底座与顶盖
          ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.55);
          ctx.beginPath();
          ctx.ellipse(x + 3, y + 6, 17, 11, 0, 0, TAU);
          ctx.fill();
          ctx.fillStyle = withAlpha(pal.ch.ink, 0.72);
          ctx.strokeStyle = withAlpha(pal.ch.primary, 0.32);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.roundRect(x - 11, y - 11, 22, 22, 5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = withAlpha(pal.ch.highlight, 0.85 * flicker);
          ctx.beginPath();
          ctx.arc(x, y, 4.5, 0, TAU);
          ctx.fill();
        } else if (kind === 1) {
          // 2. 月映夜樱水镜池（深蓝水盘 + 涟漪 + 倒影月牙 + 浮樱）
          const rx = 68;
          const ry = 46;
          ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.56);
          ctx.beginPath();
          ctx.ellipse(x, y, rx + 5, ry + 5, 0.12, 0, TAU);
          ctx.fill();

          const waterGrad = ctx.createRadialGradient(x - 12, y - 8, 8, x, y, rx);
          waterGrad.addColorStop(0, withAlpha(pal.ch.primary, 0.24));
          waterGrad.addColorStop(0.7, withAlpha(pal.ch.bgTop, 0.62));
          waterGrad.addColorStop(1, withAlpha(pal.ch.bgBottom, 0.76));
          ctx.fillStyle = waterGrad;
          ctx.beginPath();
          ctx.ellipse(x, y, rx, ry, 0.12, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = withAlpha(pal.ch.primary, 0.24);
          ctx.lineWidth = 1.5;
          ctx.stroke();

          // 水中微光月影与扩散涟漪
          const ripple = ((time * 0.32 + hashCell(gx, gy, 9)) % 1);
          ctx.strokeStyle = withAlpha(pal.ch.white, (1 - ripple) * 0.22);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(x + 6, y - 4, 10 + ripple * 34, 6 + ripple * 22, 0.12, 0, TAU);
          ctx.stroke();

          ctx.fillStyle = withAlpha(pal.ch.highlight, 0.26);
          ctx.beginPath();
          ctx.arc(x - 16, y - 6, 11, 0, TAU);
          ctx.fill();
          ctx.fillStyle = withAlpha(pal.ch.bgTop, 0.7);
          ctx.beginPath();
          ctx.arc(x - 11, y - 9, 9.5, 0, TAU);
          ctx.fill();

          for (let p = 0; p < 4; p += 1) {
            const pa = p * 1.6 + time * 0.22;
            ctx.fillStyle = withAlpha(pal.ch.secondary, 0.42);
            ctx.beginPath();
            ctx.ellipse(x + Math.cos(pa) * 32, y + Math.sin(pa) * 18, 4.5, 2.2, pa, 0, TAU);
            ctx.fill();
          }
        } else if (kind === 2) {
          // 3. 古庭星轨罗盘石刻
          const r = 64;
          ctx.save();
          ctx.translate(x, y);
          ctx.strokeStyle = withAlpha(pal.ch.primary, 0.16);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, TAU);
          ctx.stroke();
          ctx.setLineDash([7, 9]);
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.68, 0, TAU);
          ctx.stroke();
          ctx.setLineDash([]);
          for (let k = 0; k < 4; k += 1) {
            const a = (k * Math.PI) / 2;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * (r * 0.28), Math.sin(a) * (r * 0.28));
            ctx.lineTo(Math.cos(a) * (r * 0.92), Math.sin(a) * (r * 0.92));
            ctx.stroke();
          }
          ctx.fillStyle = withAlpha(pal.ch.secondary, 0.18);
          ctx.beginPath();
          ctx.arc(0, 0, 7, 0, TAU);
          ctx.fill();
          ctx.restore();
        } else {
          // 4. 曲线汀步石径 + 绯樱落瓣簇
          for (let s = 0; s < 5; s += 1) {
            const sx = x + (s - 2) * 34;
            const sy = y + Math.sin(s * 1.1 + gx) * 20;
            ctx.fillStyle = withAlpha(pal.ch.primary, 0.12);
            ctx.strokeStyle = withAlpha(pal.ch.white, 0.1);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.ellipse(sx, sy, 15, 11, s * 0.2, 0, TAU);
            ctx.fill();
            ctx.stroke();
          }
          for (let p = 0; p < 9; p += 1) {
            const pa = hashCell(gx + p, gy, 15) * TAU;
            const pr = 18 + hashCell(gx, gy + p, 16) * 58;
            ctx.save();
            ctx.translate(x + Math.cos(pa) * pr, y + Math.sin(pa) * pr);
            ctx.rotate(pa);
            ctx.fillStyle = withAlpha(pal.ch.secondary, 0.24);
            ctx.beginPath();
            ctx.ellipse(0, 0, 5.2, 2.5, 0, 0, TAU);
            ctx.fill();
            ctx.restore();
          }
        }
      }
    }
  }

  /** 夜樱祭坛守阵目标法阵（圈内坚守 3.4 秒触发伏击与高额赐福）。 */
  #drawShrine(ctx, s, title, time, pal) {
    const ch = s.kind === 'fury'
      ? pal.ch.highlight
      : s.kind === 'blessing'
        ? pal.ch.primary
        : pal.ch.secondary;
    const pulse = 1 + Math.sin(time * (s.inside ? 7.5 : 3.5)) * 0.035;
    const r = s.radius * pulse;

    // 祭坛底光晕
    const grad = ctx.createRadialGradient(s.x, s.y, r * 0.15, s.x, s.y, r * 1.15);
    grad.addColorStop(0, withAlpha(ch, s.inside ? 0.26 : 0.14));
    grad.addColorStop(0.75, withAlpha(ch, s.inside ? 0.16 : 0.08));
    grad.addColorStop(1, withAlpha(ch, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r * 1.15, 0, TAU);
    ctx.fill();

    // 外围旋转虚线阵环
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(time * (s.inside ? 1.1 : 0.4));
    ctx.strokeStyle = withAlpha(ch, s.inside ? 0.85 : 0.52);
    ctx.lineWidth = s.inside ? 2.6 : 1.8;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();
    ctx.restore();

    // 坚守进度弧（0% -> 100% 亮金填充）
    if (s.progress > 0.005) {
      ctx.save();
      ctx.strokeStyle = withAlpha(pal.ch.highlight, 0.95);
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(s.x, s.y, r - 4, -Math.PI * 0.5, -Math.PI * 0.5 + TAU * s.progress);
      ctx.stroke();
      ctx.restore();
    }

    // 中心小鸟居浮印
    const floatY = s.y - 4 + Math.sin(time * 4) * 3;
    ctx.save();
    ctx.strokeStyle = `rgb(${ch[0]}, ${ch[1]}, ${ch[2]})`;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(s.x - 16, floatY - 10);
    ctx.lineTo(s.x + 16, floatY - 10);
    ctx.moveTo(s.x - 12, floatY - 4);
    ctx.lineTo(s.x + 12, floatY - 4);
    ctx.moveTo(s.x - 8, floatY - 10);
    ctx.lineTo(s.x - 9, floatY + 12);
    ctx.moveTo(s.x + 8, floatY - 10);
    ctx.lineTo(s.x + 9, floatY + 12);
    ctx.stroke();

    // 赐福标签 + 进度百分比
    const pct = Math.round(s.progress * 100);
    const label = s.inside || pct > 0 ? `${title} ${pct}%` : title;
    ctx.font = `700 11.5px ${pal.fontSans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.78);
    ctx.beginPath();
    ctx.roundRect(s.x - 42, s.y + 20, 84, 19, 9);
    ctx.fill();
    ctx.fillStyle = `rgb(${ch[0]}, ${ch[1]}, ${ch[2]})`;
    ctx.fillText(label, s.x, s.y + 29.5);
    ctx.restore();
  }

  /** 高速夜翼蝠穿屏墙 0.92s 预警通道。 */
  #drawBatWallWarnings(ctx, warnings, time, pal) {
    for (let i = 0; i < warnings.length; i += 1) {
      const w = warnings[i];
      const flash = 0.45 + Math.abs(Math.sin(time * 16)) * 0.45;
      ctx.save();
      ctx.fillStyle = withAlpha(pal.ch.danger, 0.08 * flash);
      ctx.strokeStyle = withAlpha(pal.ch.secondary, 0.58 * flash);
      ctx.lineWidth = 2;
      ctx.setLineDash([14, 10]);
      if (w.horizontal) {
        const left = w.cx - w.halfW;
        const width = w.halfW * 2;
        const top = w.cy - w.bandHalf;
        const height = w.bandHalf * 2;
        ctx.fillRect(left, top, width, height);
        ctx.strokeRect(left, top, width, height);
      } else {
        const left = w.cx - w.bandHalf;
        const width = w.bandHalf * 2;
        const top = w.cy - w.halfH;
        const height = w.halfH * 2;
        ctx.fillRect(left, top, width, height);
        ctx.strokeRect(left, top, width, height);
      }
      ctx.restore();
    }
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
            : w.tone === 'danger'
              ? pal.ch.danger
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

      // 星蚀自爆怪原地锁定预警红圈（先画在怪物脚下，一目了然逼走位）
      if (e.kind === 'bomber' && e.arming) {
        const prog = 1 - Math.max(0, e.armTimer / Math.max(0.01, e.armDur));
        ctx.save();
        ctx.fillStyle = withAlpha(pal.ch.danger, 0.12 + prog * 0.2);
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.blastR, 0, TAU);
        ctx.fill();
        ctx.fillStyle = withAlpha(pal.ch.danger, 0.16 + prog * 0.24);
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.blastR * prog, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = withAlpha(pal.ch.danger, 0.72 + prog * 0.28);
        ctx.lineWidth = 2.2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.blastR, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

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

      if (e.kind === 'slime' || e.kind === 'mini_slime') {
        const isMini = e.kind === 'mini_slime';
        const bodyCh = hit
          ? pal.ch.white
          : e.isElite
            ? pal.ch.warn
            : isMini
              ? mixChannels(pal.ch.primary, pal.ch.accent, 0.42)
              : mixChannels(pal.ch.accent, pal.ch.bgTop, 0.35);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        ctx.beginPath();
        ctx.arc(0, 2, r, Math.PI, 0, false);
        ctx.quadraticCurveTo(r, r * 0.85, 0, r * 0.82);
        ctx.quadraticCurveTo(-r, r * 0.85, -r, 2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = withAlpha(isMini ? pal.ch.highlight : pal.ch.primary, 0.56);
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // 萌系星光眼
        ctx.fillStyle = SPRITE_ART.slimeEye;
        ctx.beginPath();
        ctx.arc(r * 0.25, 0, Math.max(1.8, r * 0.14), 0, TAU);
        ctx.arc(-r * 0.18, 0, Math.max(1.8, r * 0.14), 0, TAU);
        ctx.fill();
      } else if (e.kind === 'splitter') {
        // 分裂史莱姆：半透青紫果冻体 + 双核心闪动（直观预告死后一分二）
        const bodyCh = hit ? pal.ch.white : mixChannels(pal.ch.primary, pal.ch.secondaryStrong, 0.48);
        ctx.fillStyle = withAlpha(bodyCh, 0.86);
        ctx.beginPath();
        ctx.arc(0, 1, r, Math.PI, 0, false);
        ctx.quadraticCurveTo(r * 1.08, r * 0.86, 0, r * 0.84);
        ctx.quadraticCurveTo(-r * 1.08, r * 0.86, -r, 1);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.highlight;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // 双胞胎亮核
        const sep = r * 0.34 + Math.sin(time * 9 + e.phase) * 1.6;
        ctx.fillStyle = pal.primary;
        ctx.beginPath();
        ctx.arc(-sep, 1, r * 0.26, 0, TAU);
        ctx.arc(sep, 1, r * 0.26, 0, TAU);
        ctx.fill();
        ctx.fillStyle = pal.white;
        ctx.beginPath();
        ctx.arc(-sep, 0, r * 0.11, 0, TAU);
        ctx.arc(sep, 0, r * 0.11, 0, TAU);
        ctx.fill();
      } else if (e.kind === 'bomber') {
        // 星蚀自爆怪：暗红尖刺星核，锁定引爆时高频膨胀闪烁
        const pulse = e.arming ? 1 + Math.sin(time * 28) * 0.16 : 1 + Math.sin(time * 7 + e.phase) * 0.06;
        const bodyCh = hit || (e.arming && Math.floor(time * 18) % 2 === 0)
          ? pal.ch.highlight
          : mixChannels(pal.ch.danger, pal.ch.bgTop, 0.22);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        ctx.beginPath();
        for (let k = 0; k < 12; k += 1) {
          const a = (k * Math.PI) / 6 + time * (e.arming ? 3.2 : 0.9);
          const rad = (k % 2 === 0 ? r * 1.15 : r * 0.68) * pulse;
          const px = Math.cos(a) * rad;
          const py = Math.sin(a) * rad;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.highlight;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = pal.bgBottom;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.32, 0, TAU);
        ctx.fill();
        ctx.fillStyle = pal.danger;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.18, 0, TAU);
        ctx.fill();
      } else if (e.kind === 'bat' || e.kind === 'wall_bat') {
        const isWall = e.kind === 'wall_bat';
        const flap = Math.sin(time * (isWall ? 22 : 16) + e.phase) * r * 0.48;
        const bodyCh = hit
          ? pal.ch.white
          : isWall
            ? mixChannels(pal.ch.danger, pal.ch.secondaryStrong, 0.5)
            : mixChannels(pal.ch.secondaryStrong, pal.ch.accent, 0.48);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.4);
        ctx.quadraticCurveTo(r * 0.8, -r * 0.9 - flap, r * 1.25, -flap * 0.4);
        ctx.quadraticCurveTo(r * 0.65, r * 0.5, 0, r * 0.45);
        ctx.quadraticCurveTo(-r * 0.65, r * 0.5, -r * 1.25, -flap * 0.4);
        ctx.quadraticCurveTo(-r * 0.8, -r * 0.9 - flap, 0, -r * 0.4);
        ctx.closePath();
        ctx.fill();
        if (isWall) {
          ctx.strokeStyle = withAlpha(pal.ch.highlight, 0.72);
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }

        ctx.fillStyle = isWall ? pal.highlight : SPRITE_ART.batEye;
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
    const drawSize = 86;
    const footFrac = LYA_FOOT_Y / LYA_CELL;
    for (let i = 0; i < ghosts.length; i += 1) {
      const g = ghosts[i];
      const alpha = Math.max(0, g.life / g.maxLife) * 0.46;
      if (alpha <= 0.01) continue;

      // 粉色冲刺残影光环
      ctx.fillStyle = withAlpha(pal.ch.secondary, alpha * 0.42);
      ctx.beginPath();
      ctx.arc(g.x, g.y - drawSize * 0.36, 24, 0, TAU);
      ctx.fill();

      if (isLoaded(imgBase)) {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(g.x, g.y + 23);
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

  #drawLya(ctx, player, time, pal, furyActive = false) {
    const drawSize = 88;
    const footFrac = LYA_FOOT_Y / LYA_CELL;
    const footY = player.y + 24;

    // 柔和主角聚光底光（满屏弹幕下 0.1 秒锁定小恋位置，零 shadowBlur 高帧率）
    const aura = ctx.createRadialGradient(player.x, player.y + 4, 6, player.x, player.y + 4, 48);
    aura.addColorStop(0, withAlpha(pal.ch.highlight, 0.24));
    aura.addColorStop(0.55, withAlpha(pal.ch.secondary, 0.14));
    aura.addColorStop(1, withAlpha(pal.ch.secondary, 0));
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(player.x, player.y + 4, 48, 0, TAU);
    ctx.fill();

    // 脚下影子 + 清晰细光定位底环
    ctx.fillStyle = SPRITE_ART.shadow;
    ctx.beginPath();
    ctx.ellipse(player.x, footY, 22, 7.5, 0, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = withAlpha(pal.ch.highlight, 0.62);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(player.x, footY, 24, 9, 0, 0, TAU);
    ctx.stroke();

    // 祭坛绯樱狂热护体光环
    if (furyActive) {
      const pulse = 1 + Math.sin(time * 9) * 0.08;
      ctx.save();
      ctx.strokeStyle = withAlpha(pal.ch.highlight, 0.78);
      ctx.lineWidth = 2.6;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(player.x, player.y + 2, 42 * pulse, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // 樱闪冲刺护体光环
    if (player.dashTimer > 0) {
      ctx.strokeStyle = withAlpha(pal.ch.secondary, 0.9);
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(player.x, player.y, 38, 0, TAU);
      ctx.stroke();
    }

    const frame = this.#resolveLyaFrame(player, time);
    const blinkHide = player.invulnTimer > 0 && player.dashTimer <= 0 && Math.floor(time * 22) % 2 === 0;
    const runPhase = player.runAnimPhase || 0;
    const bob = player.dashTimer > 0
      ? 2.4
      : player.moving
        ? Math.abs(Math.sin(runPhase * Math.PI * 0.5)) * 1.6
        : Math.sin(time * 2.4) * 1.0;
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
      ctx.fillStyle = pal.secondary;
      ctx.beginPath();
      ctx.arc(0, -28, 18, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 脚下高可读迷你生命条（外带浅框）
    const bw = 50;
    const bx = player.x - bw * 0.5;
    const by = footY + 9;
    const hpRatio = Math.max(0, Math.min(1, player.hp / Math.max(1, player.maxHp)));
    ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.88);
    ctx.fillRect(bx - 1.5, by - 1.5, bw + 3, 8);
    ctx.strokeStyle = withAlpha(pal.ch.white, 0.36);
    ctx.lineWidth = 1;
    ctx.strokeRect(bx - 1.5, by - 1.5, bw + 3, 8);
    ctx.fillStyle = hpRatio < 0.32 ? pal.danger : hpRatio < 0.6 ? pal.warn : pal.secondary;
    ctx.fillRect(bx, by, bw * hpRatio, 5);
  }

  #drawCatSidekick(ctx, cat, time) {
    if (!cat) return;
    const drawSize = 52;
    const footFrac = CAT_FOOT_Y / CAT_CELL;
    const footY = cat.y + 15;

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

  /** 回旋月轮 / 【朔月断空】旋转月牙镰 + 柔光轨带。 */
  #drawBoomerangs(ctx, boomerangs, pal) {
    for (let i = 0; i < boomerangs.length; i += 1) {
      const b = boomerangs[i];
      const evolved = b.evolved;
      const bodyCh = evolved ? pal.ch.secondaryStrong : pal.ch.highlight;
      const rimCh = evolved ? pal.ch.highlight : pal.ch.primary;

      // 飞行光轨拖尾
      if (b.trail && b.trail.length > 1) {
        ctx.save();
        ctx.lineCap = 'round';
        for (let k = 1; k < b.trail.length; k += 1) {
          const frac = k / b.trail.length;
          ctx.strokeStyle = withAlpha(bodyCh, frac * (evolved ? 0.42 : 0.3));
          ctx.lineWidth = b.radius * 0.55 * frac;
          ctx.beginPath();
          ctx.moveTo(b.trail[k - 1].x, b.trail[k - 1].y);
          ctx.lineTo(b.trail[k].x, b.trail[k].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.spin);

      // 悬停锯切或回程暴击时的外圈旋光
      if (b.phase === 'hover' || b.phase === 'return') {
        ctx.strokeStyle = withAlpha(rimCh, b.phase === 'hover' ? 0.55 : 0.4);
        ctx.lineWidth = evolved ? 4 : 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, b.radius * 1.06, 0, TAU);
        ctx.stroke();
      }

      // 双弯月回旋镰本体（对称双刃，旋转时视觉辨识度极强）
      for (const flip of [0, Math.PI]) {
        ctx.save();
        ctx.rotate(flip);
        ctx.fillStyle = `rgb(${bodyCh[0]}, ${bodyCh[1]}, ${bodyCh[2]})`;
        ctx.beginPath();
        ctx.arc(0, 0, b.radius, -1.05, 1.05, false);
        ctx.arc(-b.radius * 0.32, 0, b.radius * 0.78, 0.92, -0.92, true);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = withAlpha(pal.ch.white, 0.9);
        ctx.lineWidth = evolved ? 2.4 : 1.7;
        ctx.beginPath();
        ctx.arc(0, 0, b.radius * 0.96, -0.95, 0.95, false);
        ctx.stroke();
        ctx.restore();
      }

      // 中心星芒核
      ctx.fillStyle = pal.white;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(3.5, b.radius * 0.18), 0, TAU);
      ctx.fill();
      ctx.restore();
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

  #drawAmbientPetals(ctx, petals, viewW, viewH, camX, camY, state, pal) {
    const pxShift = camX * 0.18;
    const pyShift = camY * 0.18;
    const w = viewW + 40;
    const h = viewH + 40;
    ctx.save();
    for (let i = 0; i < petals.length; i += 1) {
      const p = petals[i];
      const depth = i % 3 === 0 ? 1.35 : 0.85;
      const sx = ((((p.x - pxShift * depth) % w) + w) % w) - 20;
      const sy = ((((p.y - pyShift * depth) % h) + h) % h) - 20;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(p.rot);
      ctx.fillStyle = withAlpha(
        state.bloodMoon > 0.3 && i % 4 === 0 ? pal.ch.danger : pal.ch.secondary,
        p.alpha * (depth > 1 ? 1.1 : 0.85),
      );
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size * depth, p.size * 0.46 * depth, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // 血月狂潮或狂热态时增添斜向夜风丝增强动势
    if (state.bloodMoon > 0.25 || state.furyActive) {
      const streakAlpha = state.furyActive ? 0.16 : state.bloodMoon * 0.14;
      const streakCh = state.furyActive ? pal.ch.highlight : pal.ch.secondary;
      ctx.strokeStyle = withAlpha(streakCh, streakAlpha);
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 8; i += 1) {
        const rx = (((state.time * 420 + i * 213) % (viewW + 180)) - 90);
        const ry = ((i * 117 + state.time * 65) % viewH);
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 72, ry + 18);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 屏外夜樱祭坛方向标（与金色宝箱区分，粉蓝菱形箭头引导玩家主动奔赴目标）。 */
  #drawShrineBeacon(ctx, shrine, camX, camY, viewW, viewH, time, pal, label) {
    const halfW = viewW * 0.5;
    const halfH = viewH * 0.5;
    const dx = shrine.x - camX;
    const dy = shrine.y - camY;
    if (Math.abs(dx) < halfW - 36 && Math.abs(dy) < halfH - 36) return;

    const margin = 42;
    const angle = Math.atan2(dy, dx);
    const scale = Math.min(
      (halfW - margin) / Math.max(1, Math.abs(Math.cos(angle))),
      (halfH - margin - 26) / Math.max(1, Math.abs(Math.sin(angle))),
    );
    const bx = halfW + Math.cos(angle) * scale;
    const by = halfH + Math.sin(angle) * scale;
    const pulse = 1 + Math.sin(time * 6.2) * 0.1;
    const ch = shrine.kind === 'fury' ? pal.ch.highlight : shrine.kind === 'blessing' ? pal.ch.primary : pal.ch.secondary;

    ctx.save();
    ctx.translate(bx, by);
    ctx.fillStyle = withAlpha(ch, 0.92);
    ctx.beginPath();
    ctx.arc(0, 0, 16 * pulse, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = pal.white;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.save();
    ctx.rotate(angle);
    ctx.fillStyle = pal.white;
    ctx.beginPath();
    ctx.moveTo(22, 0);
    ctx.lineTo(14, -5);
    ctx.lineTo(14, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = pal.bgBottom;
    ctx.font = `700 10px ${pal.fontSans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label || '祭坛', 0, 0.5);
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

  /** 多 Boss 堆叠血条：彻底避开顶部时钟胶囊与狂热标签，同屏多个首领各自清晰可读。 */
  #drawBossBars(ctx, viewW, bosses, pal, prefix, enragedTag = '') {
    const bw = Math.min(400, Math.max(210, viewW - 44));
    const bx = (viewW - bw) * 0.5;
    const baseTop = viewW <= 560 ? 88 : 84;
    const rowH = 34;
    const gap = 8;
    const visibleCount = Math.min(bosses.length, 4);

    ctx.save();
    for (let i = 0; i < visibleCount; i += 1) {
      const boss = bosses[i];
      const boxTop = baseTop + i * (rowH + gap);
      const barY = boxTop + 20;
      const ratio = Math.max(0, Math.min(1, boss.hp / Math.max(1, boss.maxHp)));
      const isLord = boss.kind === 'boss_lord';

      ctx.fillStyle = withAlpha(pal.ch.bgBottom, 0.86);
      ctx.beginPath();
      ctx.roundRect(bx - 8, boxTop, bw + 16, rowH, 10);
      ctx.fill();
      ctx.strokeStyle = withAlpha(isLord ? pal.ch.danger : pal.ch.secondary, boss.enraged ? 0.88 : 0.58);
      ctx.lineWidth = boss.enraged ? 1.8 : 1.3;
      ctx.stroke();

      const tag = boss.enraged && enragedTag ? ` · ${enragedTag}` : '';
      ctx.font = `700 11.5px ${pal.fontSans}`;
      ctx.fillStyle = isLord ? pal.highlight : pal.secondary;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${prefix} · ${boss.name}${tag}`, bx + 2, boxTop + 10.5);

      ctx.font = `700 10.5px ${pal.fontMono}`;
      ctx.fillStyle = pal.inkInverse;
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.ceil(boss.hp)} / ${Math.ceil(boss.maxHp)}`, bx + bw - 2, boxTop + 10.5);

      ctx.fillStyle = withAlpha(pal.ch.white, 0.14);
      ctx.beginPath();
      ctx.roundRect(bx, barY, bw, 7.5, 4);
      ctx.fill();

      const grad = ctx.createLinearGradient(bx, barY, bx + bw, barY);
      if (isLord) {
        grad.addColorStop(0, pal.danger);
        grad.addColorStop(1, boss.enraged ? pal.highlight : pal.secondaryStrong);
      } else {
        grad.addColorStop(0, pal.accent);
        grad.addColorStop(1, pal.secondary);
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(bx, barY, Math.max(4, bw * ratio), 7.5, 4);
      ctx.fill();
    }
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
