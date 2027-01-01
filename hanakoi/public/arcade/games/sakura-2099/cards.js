/**
 * 《夜樱 2099》四层构筑卡池与进化引擎（纯函数，零 DOM）：
 * 1. 武器卡（开局选 1 把核心主武器）；
 * 2. 通用卡（10 张，可无限叠加，达到 evoLevel 自动进化解锁强力质变特效）；
 * 3. 武器提升卡（每把武器 4 张，累计拿满 7 张立即解锁双路线派生二选一，约 8 分钟节点）；
 * 4. 派生专属卡（每条派生 3 张，累计拿满 4 张立即觉醒派生终极形态，约 10–12 分钟爽期）。
 */

import { ARCADE_2099_COPY } from '../../copy/arcade-2099.js';
import { findBranch2099, findWeapon2099, getWeaponBranches2099 } from './weapons.js';

const C = ARCADE_2099_COPY.cards;
const R = ARCADE_2099_COPY.relics;
const S = ARCADE_2099_COPY.synergies;

/** 累计拿取多少张武器提升卡后解锁派生形态二选一（配合慢节奏波次约 7.5–8.5 分钟）。 */
export const BRANCH_UNLOCK_THRESHOLD = 7;
/** 累计拿取多少张派生专属卡后觉醒派生终极形态（约 10–12 分钟进入全面爽期）。 */
export const BRANCH_ULTIMATE_THRESHOLD = 4;
/** 存档反篡改与无限叠卡安全上界（玩法上视为无限）。 */
export const MAX_INFINITE_STACK = 99;

export const UNIVERSAL_CARDS = Object.freeze([
  Object.freeze({ id: 'u_dmg', ...C.u_dmg, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'plus', scope: 'universal' }),
  Object.freeze({ id: 'u_rate', ...C.u_rate, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'activity', scope: 'universal' }),
  Object.freeze({ id: 'u_crit', ...C.u_crit, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'eye', scope: 'universal' }),
  Object.freeze({ id: 'u_multi', ...C.u_multi, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 3, icon: 'grid-2', scope: 'universal' }),
  Object.freeze({ id: 'u_shield', ...C.u_shield, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'heart', scope: 'universal' }),
  Object.freeze({ id: 'u_frost', ...C.u_frost, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'sliders', scope: 'universal' }),
  Object.freeze({ id: 'u_exec', ...C.u_exec, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'arrow-up-right', scope: 'universal' }),
  Object.freeze({ id: 'u_overdrive', ...C.u_overdrive, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'refresh', scope: 'universal' }),
  Object.freeze({ id: 'u_boss_slayer', ...C.u_boss_slayer, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'trophy', scope: 'universal' }),
  Object.freeze({ id: 'u_vamp', ...C.u_vamp, rarity: 'common', maxStack: MAX_INFINITE_STACK, evoLevel: 5, icon: 'heart', scope: 'universal' }),
]);

export const WEAPON_UPGRADE_CARDS = Object.freeze([
  // 弓箭
  Object.freeze({ id: 'bow_u_pierce', weapon: 'bow', ...C.bow_u_pierce, rarity: 'rare', maxStack: 6, icon: 'arrow-up-right', scope: 'weapon' }),
  Object.freeze({ id: 'bow_u_fan', weapon: 'bow', ...C.bow_u_fan, rarity: 'rare', maxStack: 4, icon: 'grid-3', scope: 'weapon' }),
  Object.freeze({ id: 'bow_u_vel', weapon: 'bow', ...C.bow_u_vel, rarity: 'rare', maxStack: 5, icon: 'activity', scope: 'weapon' }),
  Object.freeze({ id: 'bow_u_burst', weapon: 'bow', ...C.bow_u_burst, rarity: 'rare', maxStack: 4, icon: 'heart', scope: 'weapon' }),
  // 激光
  Object.freeze({ id: 'laser_u_heat', weapon: 'laser', ...C.laser_u_heat, rarity: 'rare', maxStack: 6, icon: 'activity', scope: 'weapon' }),
  Object.freeze({ id: 'laser_u_beam', weapon: 'laser', ...C.laser_u_beam, rarity: 'rare', maxStack: 3, icon: 'grid-2', scope: 'weapon' }),
  Object.freeze({ id: 'laser_u_burn', weapon: 'laser', ...C.laser_u_burn, rarity: 'rare', maxStack: 6, icon: 'heart', scope: 'weapon' }),
  Object.freeze({ id: 'laser_u_focus', weapon: 'laser', ...C.laser_u_focus, rarity: 'rare', maxStack: 6, icon: 'plus', scope: 'weapon' }),
  // 冲击波
  Object.freeze({ id: 'wave_u_wide', weapon: 'wave', ...C.wave_u_wide, rarity: 'rare', maxStack: 5, icon: 'globe', scope: 'weapon' }),
  Object.freeze({ id: 'wave_u_after', weapon: 'wave', ...C.wave_u_after, rarity: 'rare', maxStack: 4, icon: 'rss', scope: 'weapon' }),
  Object.freeze({ id: 'wave_u_domino', weapon: 'wave', ...C.wave_u_domino, rarity: 'rare', maxStack: 5, icon: 'arrow-up', scope: 'weapon' }),
  Object.freeze({ id: 'wave_u_amp', weapon: 'wave', ...C.wave_u_amp, rarity: 'rare', maxStack: 6, icon: 'plus', scope: 'weapon' }),
  // 火球
  Object.freeze({ id: 'fire_u_radius', weapon: 'fireball', ...C.fire_u_radius, rarity: 'rare', maxStack: 5, icon: 'globe', scope: 'weapon' }),
  Object.freeze({ id: 'fire_u_scorch', weapon: 'fireball', ...C.fire_u_scorch, rarity: 'rare', maxStack: 5, icon: 'activity', scope: 'weapon' }),
  Object.freeze({ id: 'fire_u_rapid', weapon: 'fireball', ...C.fire_u_rapid, rarity: 'rare', maxStack: 5, icon: 'refresh', scope: 'weapon' }),
  Object.freeze({ id: 'fire_u_spark', weapon: 'fireball', ...C.fire_u_spark, rarity: 'rare', maxStack: 4, icon: 'grid-3', scope: 'weapon' }),
  // 雷电
  Object.freeze({ id: 'arc_u_jump', weapon: 'arc', ...C.arc_u_jump, rarity: 'rare', maxStack: 6, icon: 'shuffle', scope: 'weapon' }),
  Object.freeze({ id: 'arc_u_shock', weapon: 'arc', ...C.arc_u_shock, rarity: 'rare', maxStack: 5, icon: 'eye', scope: 'weapon' }),
  Object.freeze({ id: 'arc_u_surge', weapon: 'arc', ...C.arc_u_surge, rarity: 'rare', maxStack: 6, icon: 'plus', scope: 'weapon' }),
  Object.freeze({ id: 'arc_u_spark', weapon: 'arc', ...C.arc_u_spark, rarity: 'rare', maxStack: 4, icon: 'activity', scope: 'weapon' }),
]);

export const BRANCH_CARDS = Object.freeze([
  // 弓 · 弹壁穿云
  Object.freeze({ id: 'bow_a_wall', weapon: 'bow', branch: 'bow_ricochet', ...C.bow_a_wall, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'shuffle', scope: 'branch' }),
  Object.freeze({ id: 'bow_a_pierce', weapon: 'bow', branch: 'bow_ricochet', ...C.bow_a_pierce, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'arrow-up-right', scope: 'branch' }),
  Object.freeze({ id: 'bow_a_prism', weapon: 'bow', branch: 'bow_ricochet', ...C.bow_a_prism, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'grid-3', scope: 'branch' }),
  // 弓 · 狩猎印记
  Object.freeze({ id: 'bow_b_detonate', weapon: 'bow', branch: 'bow_mark', ...C.bow_b_detonate, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'heart', scope: 'branch' }),
  Object.freeze({ id: 'bow_b_spread', weapon: 'bow', branch: 'bow_mark', ...C.bow_b_spread, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'shuffle', scope: 'branch' }),
  Object.freeze({ id: 'bow_b_focus', weapon: 'bow', branch: 'bow_mark', ...C.bow_b_focus, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'eye', scope: 'branch' }),
  // 激光 · 熔核折射
  Object.freeze({ id: 'laser_a_fork', weapon: 'laser', branch: 'laser_prism', ...C.laser_a_fork, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'shuffle', scope: 'branch' }),
  Object.freeze({ id: 'laser_a_melt', weapon: 'laser', branch: 'laser_prism', ...C.laser_a_melt, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'activity', scope: 'branch' }),
  Object.freeze({ id: 'laser_a_flare', weapon: 'laser', branch: 'laser_prism', ...C.laser_a_flare, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'globe', scope: 'branch' }),
  // 激光 · 定时晶核
  Object.freeze({ id: 'laser_b_yield', weapon: 'laser', branch: 'laser_bomb', ...C.laser_b_yield, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'heart', scope: 'branch' }),
  Object.freeze({ id: 'laser_b_chain', weapon: 'laser', branch: 'laser_bomb', ...C.laser_b_chain, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'shuffle', scope: 'branch' }),
  Object.freeze({ id: 'laser_b_haste', weapon: 'laser', branch: 'laser_bomb', ...C.laser_b_haste, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'refresh', scope: 'branch' }),
  // 冲击波 · 全场星震
  Object.freeze({ id: 'wave_a_shatter', weapon: 'wave', branch: 'wave_quake', ...C.wave_a_shatter, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'rss', scope: 'branch' }),
  Object.freeze({ id: 'wave_a_vortex', weapon: 'wave', branch: 'wave_quake', ...C.wave_a_vortex, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'refresh', scope: 'branch' }),
  Object.freeze({ id: 'wave_a_epicenter', weapon: 'wave', branch: 'wave_quake', ...C.wave_a_epicenter, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'globe', scope: 'branch' }),
  // 冲击波 · 压缩气功炮
  Object.freeze({ id: 'wave_b_core', weapon: 'wave', branch: 'wave_kame', ...C.wave_b_core, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'bolt', scope: 'branch' }),
  Object.freeze({ id: 'wave_b_pierce', weapon: 'wave', branch: 'wave_kame', ...C.wave_b_pierce, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'arrow-up-right', scope: 'branch' }),
  Object.freeze({ id: 'wave_b_trail', weapon: 'wave', branch: 'wave_kame', ...C.wave_b_trail, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'activity', scope: 'branch' }),
  // 火球 · 豪火灭却
  Object.freeze({ id: 'fire_a_giant', weapon: 'fireball', branch: 'fire_inferno', ...C.fire_a_giant, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'globe', scope: 'branch' }),
  Object.freeze({ id: 'fire_a_corpse', weapon: 'fireball', branch: 'fire_inferno', ...C.fire_a_corpse, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'heart', scope: 'branch' }),
  Object.freeze({ id: 'fire_a_lava', weapon: 'fireball', branch: 'fire_inferno', ...C.fire_a_lava, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'activity', scope: 'branch' }),
  // 火球 · 凤仙花雨
  Object.freeze({ id: 'fire_b_split', weapon: 'fireball', branch: 'fire_phoenix', ...C.fire_b_split, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'grid-3', scope: 'branch' }),
  Object.freeze({ id: 'fire_b_volley', weapon: 'fireball', branch: 'fire_phoenix', ...C.fire_b_volley, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'grid-2', scope: 'branch' }),
  Object.freeze({ id: 'fire_b_ignite', weapon: 'fireball', branch: 'fire_phoenix', ...C.fire_b_ignite, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'plus', scope: 'branch' }),
  // 雷电 · 链式跳动
  Object.freeze({ id: 'arc_a_jumps', weapon: 'arc', branch: 'arc_chain', ...C.arc_a_jumps, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'shuffle', scope: 'branch' }),
  Object.freeze({ id: 'arc_a_rebound', weapon: 'arc', branch: 'arc_chain', ...C.arc_a_rebound, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'refresh', scope: 'branch' }),
  Object.freeze({ id: 'arc_a_amp', weapon: 'arc', branch: 'arc_chain', ...C.arc_a_amp, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'eye', scope: 'branch' }),
  // 雷电 · 轨道落雷
  Object.freeze({ id: 'arc_b_cloud', weapon: 'arc', branch: 'arc_storm', ...C.arc_b_cloud, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'activity', scope: 'branch' }),
  Object.freeze({ id: 'arc_b_pillar', weapon: 'arc', branch: 'arc_storm', ...C.arc_b_pillar, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'bolt', scope: 'branch' }),
  Object.freeze({ id: 'arc_b_focus', weapon: 'arc', branch: 'arc_storm', ...C.arc_b_focus, rarity: 'epic', maxStack: MAX_INFINITE_STACK, icon: 'eye', scope: 'branch' }),
]);

// 兼容导出别名：saves.js / 外部可统一引用全量卡表
export const EXCLUSIVE_CARDS = Object.freeze([...WEAPON_UPGRADE_CARDS, ...BRANCH_CARDS]);

export const BOSS_RELICS = Object.freeze([
  Object.freeze({ id: 'sub_laser', ...R.sub_laser, rarity: 'mythic', icon: 'activity', skipWeapon: 'laser' }),
  Object.freeze({ id: 'sub_wave', ...R.sub_wave, rarity: 'mythic', icon: 'rss', skipWeapon: 'wave' }),
  Object.freeze({ id: 'sub_arc', ...R.sub_arc, rarity: 'mythic', icon: 'shuffle', skipWeapon: 'arc' }),
  Object.freeze({ id: 'sub_mortar', ...R.sub_mortar, rarity: 'mythic', icon: 'heart', skipWeapon: 'fireball' }),
  Object.freeze({ id: 'twin_drones', ...R.twin_drones, rarity: 'mythic', icon: 'gamepad', skipWeapon: null }),
  Object.freeze({ id: 'cryo_field', ...R.cryo_field, rarity: 'mythic', icon: 'sliders', skipWeapon: null }),
  Object.freeze({ id: 'perpetual_core', ...R.perpetual_core, rarity: 'mythic', icon: 'refresh', skipWeapon: null }),
  Object.freeze({ id: 'weapon_awakening', ...R.weapon_awakening, rarity: 'mythic', icon: 'trophy', skipWeapon: null }),
]);

export const SYNERGIES_2099 = Object.freeze({
  melt_vapor: Object.freeze({ id: 'melt_vapor', ...S.melt_vapor }),
  storm_tide: Object.freeze({ id: 'storm_tide', ...S.storm_tide }),
  star_overload: Object.freeze({ id: 'star_overload', ...S.star_overload }),
});

const CARD_BY_ID = new Map([...UNIVERSAL_CARDS, ...WEAPON_UPGRADE_CARDS, ...BRANCH_CARDS].map((card) => [card.id, card]));
const RELIC_BY_ID = new Map(BOSS_RELICS.map((relic) => [relic.id, relic]));

export function findCard2099(id) {
  return CARD_BY_ID.get(id) || null;
}

export function findRelic2099(id) {
  return RELIC_BY_ID.get(id) || null;
}

export function countWeaponUpgrades(weaponId, cardCounts) {
  let total = 0;
  for (const card of WEAPON_UPGRADE_CARDS) {
    if (card.weapon === weaponId) total += cardCounts.get(card.id) || 0;
  }
  return total;
}

export function countBranchCards(branchId, cardCounts) {
  if (!branchId) return 0;
  let total = 0;
  for (const card of BRANCH_CARDS) {
    if (card.branch === branchId) total += cardCounts.get(card.id) || 0;
  }
  return total;
}

export function getEvolvedUniversalIds(cardCounts) {
  const out = [];
  for (const card of UNIVERSAL_CARDS) {
    if ((cardCounts.get(card.id) || 0) >= card.evoLevel) out.push(card.id);
  }
  return out;
}

function weightedPick(entries) {
  let total = 0;
  for (const item of entries) total += item.weight;
  if (total <= 0) return entries[0]?.card || null;
  let roll = Math.random() * total;
  for (const item of entries) {
    roll -= item.weight;
    if (roll <= 0) return item.card;
  }
  return entries[entries.length - 1]?.card || null;
}

/** 抽取波次 3 选 1 强化卡：未派生前保底武器提升卡推进解锁；已派生后保底派生专属卡推进终极进化；通用卡无限叠加且优先助推临近进化卡！ */
export function rollWaveDraft(weaponId, branchId, cardCounts, wave, excludeIds = new Set()) {
  const isAvail = (card) => (cardCounts.get(card.id) || 0) < card.maxStack;
  const weaponPool = WEAPON_UPGRADE_CARDS.filter((c) => c.weapon === weaponId && isAvail(c));
  const branchPool = branchId ? BRANCH_CARDS.filter((c) => c.branch === branchId && isAvail(c)) : [];
  const universalPool = UNIVERSAL_CARDS.filter(isAvail);

  const pickFresh = (pool, picked) => {
    const avail = pool.filter((c) => !picked.has(c.id));
    const fresh = avail.filter((c) => !excludeIds.has(c.id));
    return fresh.length > 0 ? fresh : avail;
  };

  const weightOf = (card) => {
    const owned = cardCounts.get(card.id) || 0;
    let w = 1.0;
    if (card.scope === 'universal') {
      // 鼓励玩家向 Lv.5 / Lv.3 通用进化靠拢（已拿过 1–4 级的通用卡略提权重，形成真正构筑专注感）
      if (owned > 0 && owned < card.evoLevel) w *= 1.38;
      else if (owned >= card.evoLevel) w *= 0.85;
    } else if (card.scope === 'weapon') {
      w *= owned > 0 ? 0.92 : 1.15;
    } else if (card.scope === 'branch') {
      w *= owned > 0 ? 0.95 : 1.2;
    }
    if (excludeIds.has(card.id)) w *= 0.12;
    return w;
  };

  const chosen = [];
  const picked = new Set();

  const takeFrom = (pool) => {
    const candidates = pickFresh(pool, picked);
    if (!candidates.length) return false;
    const pick = weightedPick(candidates.map((card) => ({ card, weight: weightOf(card) })));
    if (!pick) return false;
    chosen.push(pick);
    picked.add(pick.id);
    return true;
  };

  if (!branchId) {
    // 阶段 1（未派生）：槽 1 必给武器提升卡，槽 2 必给通用卡，槽 3 武器提升与通用 55/45 混抽
    takeFrom(weaponPool);
    takeFrom(universalPool);
    if (Math.random() < 0.55) {
      if (!takeFrom(weaponPool)) takeFrom(universalPool);
    } else {
      takeFrom(universalPool);
    }
  } else {
    // 阶段 2（已派生）：槽 1 必给派生专属卡，槽 2 必给通用卡，槽 3 偏向派生专属/通用/武器提升
    takeFrom(branchPool);
    takeFrom(universalPool);
    const roll = Math.random();
    if (roll < 0.48) {
      if (!takeFrom(branchPool)) takeFrom(universalPool);
    } else if (roll < 0.82) {
      takeFrom(universalPool);
    } else {
      if (!takeFrom(weaponPool)) takeFrom(branchPool);
    }
  }

  while (chosen.length < 3) {
    if (!takeFrom(universalPool)) break;
  }
  return chosen;
}

/** 抽取双路线派生二选一选项。 */
export function rollBranchDraft(weaponId) {
  return getWeaponBranches2099(weaponId);
}

/** 抽取击败星渊 Boss 后的 3 选 1 金色副武装/核心遗物。 */
export function rollBossRelicDraft(weaponId, ownedRelics) {
  const validForWeapon = BOSS_RELICS.filter((relic) => relic.skipWeapon !== weaponId);
  const unowned = validForWeapon.filter((relic) => (ownedRelics.get(relic.id) || 0) === 0);
  const pool = unowned.length >= 3 ? [...unowned] : [...validForWeapon];
  const chosen = [];
  while (chosen.length < 3 && pool.length > 0) {
    const idx = Math.floor(Math.random() * pool.length);
    chosen.push(pool.splice(idx, 1)[0]);
  }
  return chosen;
}

/** 计算当前构筑已激活的跨系统共鸣。 */
export function computeSynergies(weaponId, branchId, cardCounts, ownedRelics) {
  const active = [];
  const count = (id) => cardCounts.get(id) || 0;
  const relicLv = (id) => ownedRelics.get(id) || 0;

  const hasFrost = count('u_frost') > 0 || relicLv('cryo_field') > 0;
  const hasBurn =
    weaponId === 'fireball' || weaponId === 'laser' || relicLv('sub_laser') > 0 || relicLv('sub_mortar') > 0;
  if (hasFrost && hasBurn) active.push(SYNERGIES_2099.melt_vapor);

  const hasArc = weaponId === 'arc' || relicLv('sub_arc') > 0;
  const hasWave = weaponId === 'wave' || relicLv('sub_wave') > 0;
  if (hasArc && hasWave) active.push(SYNERGIES_2099.storm_tide);

  if (getEvolvedUniversalIds(cardCounts).length > 0) {
    active.push(SYNERGIES_2099.star_overload);
  }

  return active;
}

/** 归一化实时属性计算器（支持无限叠卡温和缩放 + 通用进化 + 10 派生 + 派生终极形态）。 */
export function computeBuildStats(weaponId, branchId, cardCounts, ownedRelics) {
  const weapon = findWeapon2099(weaponId);
  const branch = findBranch2099(branchId);
  const validBranchId = branch && branch.weaponId === weapon.id ? branch.id : null;

  const count = (id) => cardCounts.get(id) || 0;
  const relicLv = (id) => ownedRelics.get(id) || 0;

  const weaponUpgradeCount = countWeaponUpgrades(weapon.id, cardCounts);
  const branchCardCount = countBranchCards(validBranchId, cardCounts);
  const branchUltimate = Boolean(validBranchId && branchCardCount >= BRANCH_ULTIMATE_THRESHOLD);

  const evolvedUniversals = new Set(getEvolvedUniversalIds(cardCounts));
  const hasEvo = (id) => evolvedUniversals.has(id);

  const awakenLv = relicLv('weapon_awakening');
  const synergies = computeSynergies(weapon.id, validBranchId, cardCounts, ownedRelics);
  const hasSynergy = (id) => synergies.some((s) => s.id === id);

  // 无限叠卡温和防爆炸公式：前 6 级满额线性，超出后平滑边际增长，既越叠越强又不致溢出
  const softStack = (lv, full = 6, tail = 0.55) => (lv <= full ? lv : full + (lv - full) * tail);

  const dmgLv = count('u_dmg');
  const rateLv = count('u_rate');
  const critLv = count('u_crit');
  const multiLv = count('u_multi');
  const shieldLv = count('u_shield');
  const frostLv = count('u_frost');
  const execLv = count('u_exec');
  const odLv = count('u_overdrive');
  const bossLv = count('u_boss_slayer');
  const vampLv = count('u_vamp');

  const globalDmgMult =
    (1 + softStack(dmgLv, 6, 0.65) * 0.16) *
    (1 + awakenLv * 0.2) *
    (hasEvo('u_dmg') ? 1.2 : 1);

  // 武器基础增伤卡 & 派生增伤卡
  const weaponDirectDmgMult =
    (weapon.id === 'laser' ? 1 + count('laser_u_focus') * 0.16 : 1) *
    (weapon.id === 'wave' ? 1 + count('wave_u_amp') * 0.16 : 1) *
    (weapon.id === 'fireball' ? 1 + count('fire_u_radius') * 0.12 : 1) *
    (weapon.id === 'arc' ? 1 + count('arc_u_surge') * 0.16 : 1) *
    (validBranchId === 'wave_kame' ? (1.42 + count('wave_b_core') * 0.38) * (branchUltimate ? 1.28 : 1) : 1) *
    (validBranchId === 'fire_inferno' ? 1.15 + count('fire_a_giant') * 0.28 : 1) *
    (validBranchId === 'fire_phoenix' ? 0.88 + count('fire_b_volley') * 0.12 : 1) *
    (validBranchId === 'wave_quake' ? 0.92 + count('wave_a_epicenter') * 0.15 : 1);

  // 多重发射：前 4 级每级 +1 弹道；超过 Lv.4 改为每级补 +14% 伤害防止屏幕卡爆
  const effectiveMultiProj = Math.min(4, multiLv);
  const overflowMultiBonus = multiLv > 4 ? 1 + (multiLv - 4) * 0.14 : 1;
  const multiDecayBase = hasEvo('u_multi') ? 0.93 : 0.86;
  const mainMultiFactor = effectiveMultiProj > 0 ? Math.pow(multiDecayBase, effectiveMultiProj) : 1;

  const mainDamage = Math.max(
    1,
    Math.round(weapon.base.damage * globalDmgMult * weaponDirectDmgMult * mainMultiFactor * overflowMultiBonus),
  );
  const relicPowerBase = Math.round(32 * globalDmgMult);

  const weaponRateBoost =
    (weapon.id === 'fireball' ? 1 + count('fire_u_rapid') * 0.14 : 1) *
    (validBranchId === 'fire_phoenix' ? 1.28 : 1) *
    (validBranchId === 'wave_kame' ? 0.86 : 1);
  const rateMult =
    (1 + softStack(rateLv, 6, 0.45) * 0.13) *
    (1 + awakenLv * 0.12) *
    weaponRateBoost;

  const critChance = Math.min(
    0.85,
    weapon.base.critChance +
      critLv * 0.08 +
      awakenLv * 0.05 +
      (weapon.id === 'bow' ? count('bow_u_vel') * 0.06 : 0) +
      (weapon.id === 'laser' ? count('laser_u_focus') * 0.05 : 0) +
      (weapon.id === 'arc' ? count('arc_u_surge') * 0.05 : 0) +
      (hasSynergy('star_overload') ? 0.05 : 0),
  );
  const critMult =
    weapon.base.critMult +
    softStack(critLv, 6, 0.6) * 0.22 +
    relicLv('cryo_field') * 0.28 +
    (hasEvo('u_crit') ? 0.35 : 0);

  const maxShield = 100 + shieldLv * 35;
  const slowFactor = Math.min(0.62, frostLv * 0.15);
  const cryoSlow = relicLv('cryo_field') > 0 ? Math.min(0.55, 0.35 + (relicLv('cryo_field') - 1) * 0.08) : 0;
  const executeBonus = softStack(execLv, 6, 0.6) * 0.2;
  const bossBonus = softStack(bossLv, 6, 0.6) * 0.22;
  const overdriveChargeMult =
    1 +
    softStack(odLv, 6, 0.5) * 0.28 +
    relicLv('perpetual_core') * 0.45 +
    (hasSynergy('star_overload') ? 0.15 : 0);
  const overdriveDuration = 6.0 + softStack(odLv, 6, 0.45) * 1.0 + relicLv('perpetual_core') * 3.0;
  const vampPerKills = vampLv > 0 ? vampLv * 5 : 0;
  const vampKillsNeeded = hasEvo('u_vamp') ? 8 : 12;
  const overdriveNovaLevel = (hasEvo('u_overdrive') ? 1 : 0) + relicLv('perpetual_core');

  const baseProjectiles =
    weapon.base.projectiles +
    effectiveMultiProj +
    (weapon.id === 'bow' ? count('bow_u_fan') : 0) +
    (weapon.id === 'laser' ? count('laser_u_beam') : 0) +
    (validBranchId === 'fire_phoenix' ? 1 + count('fire_b_volley') : 0);

  const projSpeed = Math.round(
    (weapon.base.speed || 680) *
      (1 + (weapon.id === 'bow' ? count('bow_u_vel') * 0.14 : 0) + (weapon.id === 'fireball' ? count('fire_u_rapid') * 0.12 : 0) + (weapon.id === 'wave' ? count('wave_u_amp') * 0.1 : 0)),
  );

  return {
    weaponId: weapon.id,
    branchId: validBranchId,
    weaponUpgradeCount,
    branchCardCount,
    branchUltimate,
    evolvedUniversals: [...evolvedUniversals],

    damage: mainDamage,
    relicPowerBase,
    fireRate: Number((weapon.base.fireRate * rateMult).toFixed(2)),
    projSpeed,
    critChance,
    critMult,
    projectiles: Math.min(8, baseProjectiles),
    maxShield,
    slowFactor,
    cryoSlow,
    executeBonus,
    bossBonus,
    overdriveChargeMult,
    overdriveDuration,
    vampPerKills,
    vampKillsNeeded,
    overdriveNovaLevel,
    awakened: awakenLv > 0 || branchUltimate,
    awakenLv,
    synergies,
    hasMeltVapor: hasSynergy('melt_vapor'),
    hasStormTide: hasSynergy('storm_tide'),

    // 通用卡进化开关
    evoIgnoreShielder: hasEvo('u_dmg'),
    evoDoubleEcho: hasEvo('u_rate'),
    evoCritNova: hasEvo('u_crit'),
    evoMultiHoming: hasEvo('u_multi'),
    evoShieldRegen: hasEvo('u_shield'),
    evoFrostFreeze: hasEvo('u_frost'),
    evoExecInstant: hasEvo('u_exec'),
    evoOverdriveApex: hasEvo('u_overdrive'),
    evoBossShred: hasEvo('u_boss_slayer'),
    evoVampOverflow: hasEvo('u_vamp'),

    // ① 弓箭（基础 + 弹壁穿云 / 狩猎印记）
    pierce:
      (weapon.base.pierce || 0) +
      count('bow_u_pierce') +
      (validBranchId === 'bow_ricochet' ? 1 + count('bow_a_pierce') * 2 : 0) +
      awakenLv,
    pierceRamp:
      count('bow_u_pierce') * 0.12 +
      (validBranchId === 'bow_ricochet' ? 0.12 + count('bow_a_pierce') * 0.14 : 0),
    bounce:
      (weapon.base.bounce || 0) +
      (validBranchId === 'bow_ricochet' ? 3 + count('bow_a_wall') * 2 : 0),
    bounceDmgRamp: validBranchId === 'bow_ricochet' ? 0.15 + count('bow_a_wall') * 0.18 : 0,
    bowWallPrismLv: validBranchId === 'bow_ricochet' ? count('bow_a_prism') : 0,
    bowBurstLv: count('bow_u_burst'),
    bowMarkActive: validBranchId === 'bow_mark',
    bowMarkThreshold: validBranchId === 'bow_mark' && branchUltimate ? 2 : 3,
    bowMarkDmgMult: 1.85 + count('bow_b_detonate') * 0.45 + (branchUltimate ? 0.55 : 0),
    bowMarkRadius: Math.round(92 * (1 + count('bow_b_detonate') * 0.24) * (branchUltimate ? 1.2 : 1)),
    bowMarkSpread: validBranchId === 'bow_mark' ? 2 + count('bow_b_spread') * 2 + (branchUltimate ? 3 : 0) : 0,
    bowMarkCritBonus: validBranchId === 'bow_mark' ? count('bow_b_focus') * 0.35 : 0,
    bowMarkDoubleChance: validBranchId === 'bow_mark' ? Math.min(0.65, count('bow_b_focus') * 0.22) : 0,

    // ② 激光（基础 + 熔核折射 / 定时晶核）
    prismForks:
      (weapon.base.prismForks || 0) +
      (validBranchId === 'laser_prism' ? 2 + count('laser_a_fork') * 2 : 0) +
      awakenLv,
    maxHeat: Number(
      (
        (weapon.base.maxHeat || 2.3) +
        count('laser_u_heat') * 0.45 +
        (validBranchId === 'laser_prism' ? 0.6 + count('laser_a_melt') * 0.8 : 0) +
        awakenLv * 0.4
      ).toFixed(2),
    ),
    laserBurnMult:
      (1 + count('laser_u_burn') * 0.35) *
      (validBranchId === 'laser_prism' ? 1.45 + count('laser_a_melt') * 0.35 : 1) *
      (validBranchId === 'laser_prism' && branchUltimate ? 1.4 : 1),
    laserFlareLv: validBranchId === 'laser_prism' ? count('laser_a_flare') : 0,
    laserBombActive: validBranchId === 'laser_bomb',
    laserBombFuse: Math.max(0.9, 2.0 - count('laser_b_haste') * 0.25),
    laserBombDmgMult: 2.8 + count('laser_b_yield') * 0.95 + (branchUltimate ? 1.1 : 0),
    laserBombRadius: Math.round(104 * (1 + count('laser_b_yield') * 0.24) * (branchUltimate ? 1.22 : 1)),
    laserBombChainLv: validBranchId === 'laser_bomb' ? count('laser_b_chain') : 0,

    // ③ 冲击波（基础低伤控场 + 全场星震 / 压缩气功炮）
    knockback:
      validBranchId === 'wave_kame'
        ? 14
        : Math.round((weapon.base.knockback || 38) * (1 + (validBranchId === 'wave_quake' ? 0.25 : 0))),
    dominoMult: 1 + count('wave_u_domino') * 0.65 + (validBranchId === 'wave_quake' ? 0.4 : 0),
    waveWidth:
      validBranchId === 'wave_quake'
        ? 180
        : validBranchId === 'wave_kame'
          ? 24 + count('wave_b_core') * 6 + (branchUltimate ? 12 : 0)
          : Math.min(148, (weapon.base.waveWidth || 82) + count('wave_u_wide') * 14),
    waveRange: Math.round(
      (weapon.base.waveRange || 780) +
        count('wave_u_wide') * 68 +
        (validBranchId === 'wave_quake' ? 320 : 0),
    ),
    waveAftershockLv: count('wave_u_after'),
    waveQuakeActive: validBranchId === 'wave_quake',
    waveQuakeVuln: validBranchId === 'wave_quake' ? 0.22 + count('wave_a_shatter') * 0.18 : 0,
    waveVortexLv: validBranchId === 'wave_quake' ? 1 + count('wave_a_vortex') : 0,
    waveEpicenterLv: validBranchId === 'wave_quake' ? count('wave_a_epicenter') : 0,
    waveKameActive: validBranchId === 'wave_kame',
    waveKameWidth: 30 + count('wave_b_core') * 7 + (validBranchId === 'wave_kame' && branchUltimate ? 16 : 0),
    waveKamePierceRamp: validBranchId === 'wave_kame' ? 0.1 + count('wave_b_pierce') * 0.14 : 0,
    waveKameTrailLv: validBranchId === 'wave_kame' ? count('wave_b_trail') : 0,

    // ④ 火球（基础 + 豪火灭却 / 凤仙花雨）
    blastRadius: Math.round(
      (weapon.base.blastRadius || 100) *
        (1 + count('fire_u_radius') * 0.2) *
        (validBranchId === 'fire_inferno' ? 1.38 + count('fire_a_giant') * 0.3 : 1) *
        (validBranchId === 'fire_phoenix' ? 0.78 : 1) *
        (validBranchId === 'fire_inferno' && branchUltimate ? 1.2 : 1),
    ),
    burnDps: Math.round(
      (weapon.base.burnDps || 17) *
        (1 + count('fire_u_scorch') * 0.3) *
        (validBranchId === 'fire_inferno' ? 1.35 + count('fire_a_giant') * 0.25 : 1) *
        (validBranchId === 'fire_phoenix' ? 1 + count('fire_b_ignite') * 0.35 : 1) *
        globalDmgMult,
    ),
    scorchRadius: Math.round(
      82 *
        (1 + count('fire_u_scorch') * 0.22) *
        (validBranchId === 'fire_inferno' ? 1.35 + count('fire_a_lava') * 0.24 : 1),
    ),
    scorchDuration:
      3.2 +
      count('fire_u_scorch') * 1.2 +
      (validBranchId === 'fire_inferno' ? 1.8 + count('fire_a_lava') * 2.5 : 0),
    scorchSlow: validBranchId === 'fire_inferno' && count('fire_a_lava') > 0 ? Math.min(0.45, 0.18 + count('fire_a_lava') * 0.08) : 0,
    clusterCount:
      count('fire_u_spark') * 2 +
      (validBranchId === 'fire_phoenix' ? 4 + count('fire_b_split') * 3 : 0),
    firePhoenixActive: validBranchId === 'fire_phoenix',
    fireInfernoActive: validBranchId === 'fire_inferno',
    fireSubDmgMult: validBranchId === 'fire_phoenix' ? 0.58 + count('fire_b_volley') * 0.16 : 0.45,
    corpseBlastLv: validBranchId === 'fire_inferno' ? 1 + count('fire_a_corpse') : 0,

    // ⑤ 雷电（基础 + 链式跳动 / 轨道落雷）
    chainCount:
      (weapon.base.chainCount || 3) +
      count('arc_u_jump') +
      (validBranchId === 'arc_chain' ? 3 + count('arc_a_jumps') * 3 : 0) +
      awakenLv,
    arcChainDecay:
      validBranchId === 'arc_chain' && branchUltimate
        ? 0.99
        : Math.min(0.97, 0.84 + count('arc_u_jump') * 0.02 + (validBranchId === 'arc_chain' ? 0.06 + count('arc_a_jumps') * 0.03 : 0)),
    arcReboundLv: validBranchId === 'arc_chain' ? 1 + count('arc_a_rebound') * 2 : 0,
    arcChainChargeBonus: validBranchId === 'arc_chain' ? count('arc_a_amp') * 0.25 : 0,
    arcStormActive: validBranchId === 'arc_storm',
    arcCloudMax: validBranchId === 'arc_storm' ? 2 + count('arc_b_cloud') * 2 + (branchUltimate ? 2 : 0) : 0,
    arcCloudRadius: Math.round(92 * (1 + count('arc_b_cloud') * 0.25)),
    arcPillarLv: validBranchId === 'arc_storm' ? 1 + count('arc_b_pillar') : 0,
    arcFocusLv: validBranchId === 'arc_storm' ? count('arc_b_focus') : 0,
    shockAmp: Number(
      (
        (weapon.base.shockAmp || 0.2) +
        count('arc_u_shock') * 0.16 +
        (validBranchId === 'arc_chain' ? 0.15 + count('arc_a_amp') * 0.24 : 0)
      ).toFixed(2),
    ),
    arcShockBurstLv: count('arc_u_spark') + (validBranchId === 'arc_chain' && branchUltimate ? 2 : 0),

    // Boss 副武装等级
    subLaserLv: relicLv('sub_laser'),
    subWaveLv: relicLv('sub_wave'),
    subArcLv: relicLv('sub_arc'),
    subMortarLv: relicLv('sub_mortar'),
    twinDronesLv: relicLv('twin_drones'),
    cryoFieldLv: relicLv('cryo_field'),
    perpetualCoreLv: relicLv('perpetual_core'),
  };
}
