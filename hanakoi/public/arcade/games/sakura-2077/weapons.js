/**
 * 《夜樱 2077》纯数据叶子模块：6 种武器 + 6 种被动 + 6 种超武进化 + 升级抽卡与宝箱进化规则。
 * - 仅依赖 ../../copy/arcade-2077.js，严格零环状依赖（供 engine.js、sakura-2077.js 与 saves.js 共同消费）。
 */

import { ARCADE_2077_COPY } from '../../copy/arcade-2077.js';

export const MAX_WEAPON_SLOTS = 6;
export const MAX_PASSIVE_SLOTS = 6;
export const MAX_BASE_LEVEL = 5;
export const EVOLVED_LEVEL = 6;

export const STARTER_WEAPON_IDS = Object.freeze(['sakura_blade', 'star_ring', 'hakimi_pounce']);

export const WEAPONS_2077 = Object.freeze([
  Object.freeze({
    id: 'sakura_blade',
    evoId: 'crimson_storm',
    partnerPassive: 'feather',
    glyph: '✿',
    evoGlyph: '❀',
    tone: 'secondary',
    starter: true,
    levels: Object.freeze([
      Object.freeze({ count: 1, dmg: 22, cd: 0.92, pierce: 2, speed: 520, radius: 11 }),
      Object.freeze({ count: 2, dmg: 27, cd: 0.85, pierce: 2, speed: 540, radius: 11 }),
      Object.freeze({ count: 3, dmg: 33, cd: 0.78, pierce: 3, speed: 560, radius: 12 }),
      Object.freeze({ count: 4, dmg: 40, cd: 0.72, pierce: 3, speed: 580, radius: 12 }),
      Object.freeze({ count: 5, dmg: 48, cd: 0.66, pierce: 4, speed: 600, radius: 13 }),
      // Lv.6 超武【绯樱风暴】：360° 螺旋穿透樱刃雨（克制频率避免遮屏清场无脑挂机）
      Object.freeze({ count: 9, dmg: 52, cd: 0.62, pierce: 5, speed: 620, radius: 14, spiral: true }),
    ]),
  }),
  Object.freeze({
    id: 'star_ring',
    evoId: 'eternal_wheel',
    partnerPassive: 'prism',
    glyph: '✦',
    evoGlyph: '❂',
    tone: 'primary',
    starter: true,
    levels: Object.freeze([
      Object.freeze({ count: 2, dmg: 19, orbitR: 74, orbR: 13, speed: 2.8, activeDur: 3.6, cd: 1.7, kb: 155 }),
      Object.freeze({ count: 3, dmg: 24, orbitR: 82, orbR: 14, speed: 3.1, activeDur: 4.1, cd: 1.4, kb: 170 }),
      Object.freeze({ count: 4, dmg: 30, orbitR: 90, orbR: 15, speed: 3.4, activeDur: 4.5, cd: 1.1, kb: 185 }),
      Object.freeze({ count: 5, dmg: 37, orbitR: 98, orbR: 16, speed: 3.7, activeDur: 5.0, cd: 0.75, kb: 200 }),
      Object.freeze({ count: 6, dmg: 45, orbitR: 106, orbR: 17, speed: 4.1, activeDur: 5.6, cd: 0.45, kb: 215 }),
      // Lv.6 超武【永夜星轮】：永续双层巨型星环（无冷却空窗）
      Object.freeze({ count: 5, outerCount: 6, dmg: 48, orbitR: 92, outerR: 148, orbR: 18, speed: 4.7, activeDur: 99, cd: 0, kb: 225, permanent: true }),
    ]),
  }),
  Object.freeze({
    id: 'hakimi_pounce',
    evoId: 'overclock_hakimi',
    partnerPassive: 'catnip',
    glyph: '🐾',
    evoGlyph: '⚡',
    tone: 'secondary',
    starter: true,
    levels: Object.freeze([
      Object.freeze({ bounces: 1, dmg: 26, blastR: 50, cd: 2.35, speed: 560, clones: 1 }),
      Object.freeze({ bounces: 2, dmg: 32, blastR: 55, cd: 2.15, speed: 600, clones: 1 }),
      Object.freeze({ bounces: 3, dmg: 39, blastR: 60, cd: 1.95, speed: 640, clones: 1 }),
      Object.freeze({ bounces: 4, dmg: 47, blastR: 66, cd: 1.75, speed: 680, clones: 1 }),
      Object.freeze({ bounces: 5, dmg: 56, blastR: 72, cd: 1.55, speed: 730, clones: 1 }),
      // Lv.6 超武【超频哈基米】：3 只残影猫猫轮番折返突袭（每只独立扑击冷却，克制不超模）
      Object.freeze({ bounces: 6, dmg: 64, blastR: 80, cd: 0.95, speed: 760, clones: 3, overclock: true }),
    ]),
  }),
  Object.freeze({
    id: 'sky_bolt',
    evoId: 'star_thunder_prison',
    partnerPassive: 'core',
    glyph: '⚡',
    evoGlyph: '🌩',
    tone: 'accent',
    starter: false,
    levels: Object.freeze([
      Object.freeze({ strikes: 2, dmg: 44, radius: 52, chains: 1, cd: 2.3 }),
      Object.freeze({ strikes: 3, dmg: 55, radius: 58, chains: 2, cd: 2.1 }),
      Object.freeze({ strikes: 4, dmg: 68, radius: 66, chains: 2, cd: 1.9 }),
      Object.freeze({ strikes: 5, dmg: 82, radius: 74, chains: 3, cd: 1.7 }),
      Object.freeze({ strikes: 6, dmg: 98, radius: 82, chains: 4, cd: 1.5 }),
      // Lv.6 超武【星穹雷狱】：高频多重落雷 + 感电爆炸环
      Object.freeze({ strikes: 6, dmg: 96, radius: 92, chains: 4, cd: 1.08, shockRing: true }),
    ]),
  }),
  Object.freeze({
    id: 'moon_slash',
    evoId: 'new_moon_cleave',
    partnerPassive: 'whetstone',
    glyph: '☽',
    evoGlyph: '☾',
    tone: 'warn',
    starter: false,
    levels: Object.freeze([
      Object.freeze({ count: 1, dmg: 26, radius: 21, throwDist: 230, speed: 460, hoverDur: 0.30, cd: 1.72, kb: 88, heal: 0 }),
      Object.freeze({ count: 1, dmg: 34, radius: 24, throwDist: 255, speed: 490, hoverDur: 0.34, cd: 1.62, kb: 96, heal: 0 }),
      Object.freeze({ count: 2, dmg: 41, radius: 26, throwDist: 280, speed: 520, hoverDur: 0.38, cd: 1.54, kb: 104, heal: 0 }),
      Object.freeze({ count: 2, dmg: 50, radius: 29, throwDist: 305, speed: 545, hoverDur: 0.40, cd: 1.46, kb: 112, heal: 0 }),
      Object.freeze({ count: 3, dmg: 60, radius: 32, throwDist: 330, speed: 575, hoverDur: 0.42, cd: 1.38, kb: 120, heal: 0 }),
      // Lv.6 超武【朔月断空】：3 枚巨型绯金回旋月镰交错折返 + 回程吸血（克制刷屏）
      Object.freeze({ count: 3, dmg: 76, radius: 36, throwDist: 375, speed: 605, hoverDur: 0.46, cd: 1.32, kb: 138, heal: 2, eclipse: true }),
    ]),
  }),
  Object.freeze({
    id: 'ember_field',
    evoId: 'aurora_sanctuary',
    partnerPassive: 'magnet_disc',
    glyph: '✺',
    evoGlyph: '✧',
    tone: 'warn',
    starter: false,
    levels: Object.freeze([
      Object.freeze({ radius: 88, dmg: 11, slow: 0.22, tick: 0.40, pull: 0 }),
      Object.freeze({ radius: 106, dmg: 16, slow: 0.26, tick: 0.36, pull: 0 }),
      Object.freeze({ radius: 124, dmg: 22, slow: 0.30, tick: 0.33, pull: 0 }),
      Object.freeze({ radius: 144, dmg: 29, slow: 0.34, tick: 0.29, pull: 0 }),
      Object.freeze({ radius: 166, dmg: 38, slow: 0.38, tick: 0.26, pull: 0 }),
      // Lv.6 超武【极光圣域】：巨型引力圣域聚怪 + 高频灼烧
      Object.freeze({ radius: 205, dmg: 42, slow: 0.40, tick: 0.24, pull: 76, aurora: true }),
    ]),
  }),
]);

export const PASSIVES_2077 = Object.freeze([
  Object.freeze({ id: 'feather', partnerWeapon: 'sakura_blade', glyph: '༄', tone: 'primary' }),
  Object.freeze({ id: 'prism', partnerWeapon: 'star_ring', glyph: '◇', tone: 'primary' }),
  Object.freeze({ id: 'catnip', partnerWeapon: 'hakimi_pounce', glyph: '🌿', tone: 'secondary' }),
  Object.freeze({ id: 'core', partnerWeapon: 'sky_bolt', glyph: '◈', tone: 'accent' }),
  Object.freeze({ id: 'whetstone', partnerWeapon: 'moon_slash', glyph: '◆', tone: 'warn' }),
  Object.freeze({ id: 'magnet_disc', partnerWeapon: 'ember_field', glyph: '◎', tone: 'secondary' }),
]);

const WEAPON_MAP = new Map(WEAPONS_2077.map((w) => [w.id, w]));
const PASSIVE_MAP = new Map(PASSIVES_2077.map((p) => [p.id, p]));

export function findWeapon2077(id) {
  return WEAPON_MAP.get(id) || null;
}

export function findPassive2077(id) {
  return PASSIVE_MAP.get(id) || null;
}

export function getWeaponDisplayName(id, level = 1) {
  const copy = ARCADE_2077_COPY.weapons[id];
  if (!copy) return id;
  return level >= EVOLVED_LEVEL ? copy.evoName : copy.name;
}

export function getWeaponGlyph(id, level = 1) {
  const spec = WEAPON_MAP.get(id);
  if (!spec) return '✦';
  return level >= EVOLVED_LEVEL ? spec.evoGlyph : spec.glyph;
}

/** 汇总 6 种被动装备（叠加可选的祭坛绯樱狂热态）带来的全局数值倍率（带平滑下限防后期乘区爆炸）。 */
export function computePlayerMods(passives, furyActive = false) {
  const lv = (id) => Math.max(0, Math.min(MAX_BASE_LEVEL, Number(passives.get(id) || 0)));
  const featherLv = lv('feather');
  const prismLv = lv('prism');
  const catnipLv = lv('catnip');
  const coreLv = lv('core');
  const whetstoneLv = lv('whetstone');
  const magnetLv = lv('magnet_disc');

  const speedMult = (1 + catnipLv * 0.09) * (furyActive ? 1.12 : 1);
  const dashCdMult = Math.max(0.58, (1 - catnipLv * 0.07) * (furyActive ? 0.88 : 1));
  const atkSpeedFactor = 1 / (1 + featherLv * 0.09);
  const cdrFactor = Math.max(0.66, 1 - coreLv * 0.065);
  const baseCdMult = Math.max(0.50, atkSpeedFactor * cdrFactor);
  const cdMult = furyActive ? Math.max(0.42, baseCdMult * 0.78) : baseCdMult;

  return {
    damageMult: (1 + whetstoneLv * 0.12) * (furyActive ? 1.20 : 1),
    cdMult,
    areaMult: 1 + prismLv * 0.10,
    moveSpeedMult: speedMult,
    dashCdMult,
    pickupRadius: Math.round(76 * (1 + magnetLv * 0.28)),
    xpMult: 1 + magnetLv * 0.06,
  };
}

/** 获取某个武器当前等级的数值配置（1..6）。 */
export function getWeaponLevelSpec(weaponId, level) {
  const spec = WEAPON_MAP.get(weaponId);
  if (!spec) return null;
  const idx = Math.max(0, Math.min(spec.levels.length - 1, Number(level || 1) - 1));
  return spec.levels[idx];
}

/** 列出当前满足超武进化条件（武器 Lv.5 + 配对被动 >= Lv.1）的武器 ID 列表。 */
export function listReadyEvolutions(weapons, passives) {
  const ready = [];
  for (const w of WEAPONS_2077) {
    const wLv = weapons.get(w.id) || 0;
    const pLv = passives.get(w.partnerPassive) || 0;
    if (wLv === MAX_BASE_LEVEL && pLv >= 1) {
      ready.push(w.id);
    }
  }
  return ready;
}

/**
 * 构建升级 3 选 1 候选卡片：
 * - 自动标注配对超武提示（当已持有配对另一半时高亮展示）；
 * - 略微提高已持有装备与配对装备权重，让构筑成型更爽快；
 * - 若所有装备均满级，则返回樱花大福 + 星辉赏金补给卡，永不卡死。
 */
export function rollLevelUpOptions(weapons, passives, count = 3) {
  const c = ARCADE_2077_COPY;
  const pool = [];
  const canAddWeapon = weapons.size < MAX_WEAPON_SLOTS;
  const canAddPassive = passives.size < MAX_PASSIVE_SLOTS;

  for (const w of WEAPONS_2077) {
    const curLv = weapons.get(w.id) || 0;
    if (curLv >= MAX_BASE_LEVEL) continue;
    if (curLv === 0 && !canAddWeapon) continue;

    const wCopy = c.weapons[w.id];
    const pCopy = c.passives[w.partnerPassive];
    const ownsPartner = (passives.get(w.partnerPassive) || 0) >= 1;
    const nextLv = curLv + 1;
    let evoHint = '';
    let evoHighlight = false;
    if (ownsPartner) {
      evoHint = nextLv === MAX_BASE_LEVEL
        ? c.draftEvoReadyTag(wCopy.evoName)
        : c.draftEvoPairTag(wCopy.evoName);
      evoHighlight = true;
    } else if (pCopy) {
      evoHint = `${c.draftNeedsPairHint(pCopy.name)} → 【${wCopy.evoName}】`;
    }

    let weight = curLv > 0 ? 1.55 : 1.0;
    if (ownsPartner) weight += 0.45;
    if (curLv === MAX_BASE_LEVEL - 1 && ownsPartner) weight += 0.45;

    pool.push({
      kind: 'weapon',
      id: w.id,
      glyph: w.glyph,
      tone: w.tone,
      name: wCopy.name,
      curLv,
      nextLv,
      desc: wCopy.levels[nextLv - 1] || wCopy.desc,
      evoHint,
      evoHighlight,
      weight,
    });
  }

  for (const p of PASSIVES_2077) {
    const curLv = passives.get(p.id) || 0;
    if (curLv >= MAX_BASE_LEVEL) continue;
    if (curLv === 0 && !canAddPassive) continue;

    const pCopy = c.passives[p.id];
    const partnerWeapon = WEAPON_MAP.get(p.partnerWeapon);
    const wCopy = partnerWeapon ? c.weapons[partnerWeapon.id] : null;
    const partnerLv = partnerWeapon ? weapons.get(partnerWeapon.id) || 0 : 0;
    const ownsPartner = partnerLv >= 1 && partnerLv < EVOLVED_LEVEL;

    let evoHint = '';
    let evoHighlight = false;
    if (wCopy && ownsPartner) {
      evoHint = partnerLv === MAX_BASE_LEVEL
        ? c.draftEvoReadyTag(wCopy.evoName)
        : c.draftEvoPairTag(wCopy.evoName);
      evoHighlight = true;
    } else if (wCopy) {
      evoHint = `${c.draftNeedsPairHint(wCopy.name)} → 【${wCopy.evoName}】`;
    }

    let weight = curLv > 0 ? 1.35 : 0.95;
    if (ownsPartner) weight += 0.65;
    if (partnerLv === MAX_BASE_LEVEL && curLv === 0) weight += 1.2;

    pool.push({
      kind: 'passive',
      id: p.id,
      glyph: p.glyph,
      tone: p.tone,
      name: pCopy.name,
      curLv,
      nextLv: curLv + 1,
      desc: pCopy.desc,
      evoHint,
      evoHighlight,
      weight,
    });
  }

  if (pool.length === 0) {
    return [
      {
        kind: 'bonus',
        id: 'daifuku',
        glyph: '🍡',
        tone: 'secondary',
        name: c.bonusCards.daifuku.name,
        curLv: 0,
        nextLv: 0,
        desc: c.bonusCards.daifuku.desc,
        evoHint: '',
        evoHighlight: false,
      },
      {
        kind: 'bonus',
        id: 'bounty',
        glyph: '✦',
        tone: 'warn',
        name: c.bonusCards.bounty.name,
        curLv: 0,
        nextLv: 0,
        desc: c.bonusCards.bounty.desc,
        evoHint: '',
        evoHighlight: false,
      },
    ];
  }

  const picked = [];
  const available = [...pool];
  const targetCount = Math.min(count, available.length);
  for (let i = 0; i < targetCount; i += 1) {
    let totalW = 0;
    for (const item of available) totalW += item.weight;
    let r = Math.random() * totalW;
    let chosenIdx = 0;
    for (let j = 0; j < available.length; j += 1) {
      r -= available[j].weight;
      if (r <= 0) {
        chosenIdx = j;
        break;
      }
    }
    picked.push(available[chosenIdx]);
    available.splice(chosenIdx, 1);
  }
  return picked;
}

/**
 * 开启精英/Boss 金色宝箱结算：
 * 1) 优先进化一把已达 Lv.5 且持有配对被动的武器为【超武】；
 * 2) 否则随机连升 1~3 项已有未满级武器/被动；
 * 3) 若均已满级，则回血 +40 并奖励 +600 分。
 */
export function resolveGoldenChest(weapons, passives) {
  const c = ARCADE_2077_COPY;
  const readyEvos = listReadyEvolutions(weapons, passives);
  if (readyEvos.length > 0) {
    const weaponId = readyEvos[Math.floor(Math.random() * readyEvos.length)];
    const wSpec = WEAPON_MAP.get(weaponId);
    const wCopy = c.weapons[weaponId];
    const pCopy = c.passives[wSpec.partnerPassive];
    weapons.set(weaponId, EVOLVED_LEVEL);
    return {
      kind: 'evolution',
      weaponId,
      passiveId: wSpec.partnerPassive,
      glyph: wSpec.evoGlyph,
      tone: 'warn',
      evoName: wCopy.evoName,
      evoDesc: wCopy.evoDesc,
      formula: c.chestEvoFormula(wCopy.name, pCopy.name, wCopy.evoName),
      rewards: [],
      heal: 20,
      bonusScore: 1200,
    };
  }

  // 收集当前已持有且未满级的装备，随机连升 1~3 次（高概率 2~3 次增强爽感）
  const roll = Math.random();
  const desiredCount = roll < 0.25 ? 3 : roll < 0.72 ? 2 : 1;
  const rewards = [];

  for (let i = 0; i < desiredCount; i += 1) {
    const candidates = [];
    for (const [id, lv] of weapons.entries()) {
      if (lv < MAX_BASE_LEVEL) candidates.push({ kind: 'weapon', id, lv });
    }
    for (const [id, lv] of passives.entries()) {
      if (lv < MAX_BASE_LEVEL) candidates.push({ kind: 'passive', id, lv });
    }
    if (candidates.length === 0) break;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    const nextLv = pick.lv + 1;
    if (pick.kind === 'weapon') {
      weapons.set(pick.id, nextLv);
      const spec = WEAPON_MAP.get(pick.id);
      const wCopy = c.weapons[pick.id];
      rewards.push({
        kind: 'weapon',
        id: pick.id,
        glyph: spec.glyph,
        tone: spec.tone,
        name: wCopy.name,
        fromLv: pick.lv,
        toLv: nextLv,
        desc: wCopy.levels[nextLv - 1] || wCopy.desc,
      });
    } else {
      passives.set(pick.id, nextLv);
      const spec = PASSIVE_MAP.get(pick.id);
      const pCopy = c.passives[pick.id];
      rewards.push({
        kind: 'passive',
        id: pick.id,
        glyph: spec.glyph,
        tone: spec.tone,
        name: pCopy.name,
        fromLv: pick.lv,
        toLv: nextLv,
        desc: pCopy.desc,
      });
    }
  }

  if (rewards.length === 0) {
    return {
      kind: 'maxed',
      rewards: [],
      heal: 40,
      bonusScore: 600,
    };
  }

  return {
    kind: 'upgrades',
    rewards,
    heal: 15,
    bonusScore: 220 * rewards.length,
  };
}
