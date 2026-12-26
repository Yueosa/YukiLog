/**
 * 《夜樱 2099》强化卡池（12 通用 + 24 武器专属）与 8 件金色星渊 Boss 遗物池、
 * 三选一抽卡器与实时构筑属性计算器（纯函数，零 DOM）。
 */

import { ARCADE_2099_COPY } from '../../../../shared/copy/arcade-2099.js';
import { findWeapon2099 } from './weapons.js';

const C = ARCADE_2099_COPY.cards;
const R = ARCADE_2099_COPY.relics;

export const UNIVERSAL_CARDS = Object.freeze([
  Object.freeze({ id: 'u_dmg', ...C.u_dmg, rarity: 'common', maxStack: 6, icon: 'plus', scope: 'universal' }),
  Object.freeze({ id: 'u_rate', ...C.u_rate, rarity: 'common', maxStack: 6, icon: 'activity', scope: 'universal' }),
  Object.freeze({ id: 'u_crit', ...C.u_crit, rarity: 'common', maxStack: 5, icon: 'eye', scope: 'universal' }),
  Object.freeze({ id: 'u_multi', ...C.u_multi, rarity: 'epic', maxStack: 3, icon: 'grid-2', scope: 'universal' }),
  Object.freeze({ id: 'u_shield', ...C.u_shield, rarity: 'common', maxStack: 5, icon: 'heart', scope: 'universal' }),
  Object.freeze({ id: 'u_frost', ...C.u_frost, rarity: 'rare', maxStack: 4, icon: 'sliders', scope: 'universal' }),
  Object.freeze({ id: 'u_exec', ...C.u_exec, rarity: 'rare', maxStack: 4, icon: 'arrow-up-right', scope: 'universal' }),
  Object.freeze({ id: 'u_overdrive', ...C.u_overdrive, rarity: 'rare', maxStack: 4, icon: 'refresh', scope: 'universal' }),
  Object.freeze({ id: 'u_boss_slayer', ...C.u_boss_slayer, rarity: 'rare', maxStack: 4, icon: 'trophy', scope: 'universal' }),
  Object.freeze({ id: 'u_crit_surge', ...C.u_crit_surge, rarity: 'rare', maxStack: 4, icon: 'shuffle', scope: 'universal' }),
  Object.freeze({ id: 'u_vamp', ...C.u_vamp, rarity: 'common', maxStack: 4, icon: 'heart', scope: 'universal' }),
  Object.freeze({ id: 'u_nova', ...C.u_nova, rarity: 'epic', maxStack: 3, icon: 'rss', scope: 'universal' }),
]);

export const EXCLUSIVE_CARDS = Object.freeze([
  // 弓箭
  Object.freeze({ id: 'bow_pierce', weapon: 'bow', ...C.bow_pierce, rarity: 'rare', maxStack: 4, icon: 'arrow-up-right', scope: 'exclusive' }),
  Object.freeze({ id: 'bow_bounce', weapon: 'bow', ...C.bow_bounce, rarity: 'epic', maxStack: 3, icon: 'shuffle', scope: 'exclusive' }),
  Object.freeze({ id: 'bow_fan', weapon: 'bow', ...C.bow_fan, rarity: 'rare', maxStack: 3, icon: 'grid-3', scope: 'exclusive' }),
  Object.freeze({ id: 'bow_burst', weapon: 'bow', ...C.bow_burst, rarity: 'epic', maxStack: 3, icon: 'heart', scope: 'exclusive' }),
  // 激光
  Object.freeze({ id: 'laser_prism', weapon: 'laser', ...C.laser_prism, rarity: 'epic', maxStack: 3, icon: 'shuffle', scope: 'exclusive' }),
  Object.freeze({ id: 'laser_heat', weapon: 'laser', ...C.laser_heat, rarity: 'rare', maxStack: 4, icon: 'activity', scope: 'exclusive' }),
  Object.freeze({ id: 'laser_detonate', weapon: 'laser', ...C.laser_detonate, rarity: 'epic', maxStack: 3, icon: 'heart', scope: 'exclusive' }),
  Object.freeze({ id: 'laser_beam', weapon: 'laser', ...C.laser_beam, rarity: 'epic', maxStack: 2, icon: 'grid-2', scope: 'exclusive' }),
  // 冲击波
  Object.freeze({ id: 'wave_aftershock', weapon: 'wave', ...C.wave_aftershock, rarity: 'epic', maxStack: 2, icon: 'rss', scope: 'exclusive' }),
  Object.freeze({ id: 'wave_domino', weapon: 'wave', ...C.wave_domino, rarity: 'rare', maxStack: 4, icon: 'arrow-up', scope: 'exclusive' }),
  Object.freeze({ id: 'wave_vortex', weapon: 'wave', ...C.wave_vortex, rarity: 'epic', maxStack: 3, icon: 'refresh', scope: 'exclusive' }),
  Object.freeze({ id: 'wave_wide', weapon: 'wave', ...C.wave_wide, rarity: 'rare', maxStack: 4, icon: 'globe', scope: 'exclusive' }),
  // 火球
  Object.freeze({ id: 'fire_cluster', weapon: 'fireball', ...C.fire_cluster, rarity: 'epic', maxStack: 3, icon: 'grid-3', scope: 'exclusive' }),
  Object.freeze({ id: 'fire_scorch', weapon: 'fireball', ...C.fire_scorch, rarity: 'rare', maxStack: 4, icon: 'activity', scope: 'exclusive' }),
  Object.freeze({ id: 'fire_corpse', weapon: 'fireball', ...C.fire_corpse, rarity: 'epic', maxStack: 3, icon: 'heart', scope: 'exclusive' }),
  Object.freeze({ id: 'fire_meteor', weapon: 'fireball', ...C.fire_meteor, rarity: 'rare', maxStack: 4, icon: 'plus', scope: 'exclusive' }),
  // 电弧
  Object.freeze({ id: 'arc_chain', weapon: 'arc', ...C.arc_chain, rarity: 'rare', maxStack: 4, icon: 'shuffle', scope: 'exclusive' }),
  Object.freeze({ id: 'arc_rebound', weapon: 'arc', ...C.arc_rebound, rarity: 'epic', maxStack: 3, icon: 'refresh', scope: 'exclusive' }),
  Object.freeze({ id: 'arc_cloud', weapon: 'arc', ...C.arc_cloud, rarity: 'epic', maxStack: 3, icon: 'activity', scope: 'exclusive' }),
  Object.freeze({ id: 'arc_shock', weapon: 'arc', ...C.arc_shock, rarity: 'rare', maxStack: 4, icon: 'eye', scope: 'exclusive' }),
  // 星刃
  Object.freeze({ id: 'blade_hover', weapon: 'blade', ...C.blade_hover, rarity: 'epic', maxStack: 3, icon: 'refresh', scope: 'exclusive' }),
  Object.freeze({ id: 'blade_orbit', weapon: 'blade', ...C.blade_orbit, rarity: 'epic', maxStack: 3, icon: 'globe', scope: 'exclusive' }),
  Object.freeze({ id: 'blade_split', weapon: 'blade', ...C.blade_split, rarity: 'rare', maxStack: 3, icon: 'grid-2', scope: 'exclusive' }),
  Object.freeze({ id: 'blade_giant', weapon: 'blade', ...C.blade_giant, rarity: 'rare', maxStack: 4, icon: 'plus', scope: 'exclusive' }),
]);

export const BOSS_RELICS = Object.freeze([
  Object.freeze({ id: 'sub_laser', ...R.sub_laser, rarity: 'mythic', icon: 'activity', skipWeapon: 'laser' }),
  Object.freeze({ id: 'sub_wave', ...R.sub_wave, rarity: 'mythic', icon: 'rss', skipWeapon: 'wave' }),
  Object.freeze({ id: 'sub_arc', ...R.sub_arc, rarity: 'mythic', icon: 'shuffle', skipWeapon: 'arc' }),
  Object.freeze({ id: 'sub_blade', ...R.sub_blade, rarity: 'mythic', icon: 'refresh', skipWeapon: 'blade' }),
  Object.freeze({ id: 'twin_drones', ...R.twin_drones, rarity: 'mythic', icon: 'gamepad', skipWeapon: null }),
  Object.freeze({ id: 'cryo_field', ...R.cryo_field, rarity: 'mythic', icon: 'sliders', skipWeapon: null }),
  Object.freeze({ id: 'perpetual_core', ...R.perpetual_core, rarity: 'mythic', icon: 'heart', skipWeapon: null }),
  Object.freeze({ id: 'weapon_awakening', ...R.weapon_awakening, rarity: 'mythic', icon: 'trophy', skipWeapon: null }),
]);

const CARD_BY_ID = new Map([...UNIVERSAL_CARDS, ...EXCLUSIVE_CARDS].map((card) => [card.id, card]));
const RELIC_BY_ID = new Map(BOSS_RELICS.map((relic) => [relic.id, relic]));

export function findCard2099(id) {
  return CARD_BY_ID.get(id) || null;
}

export function findRelic2099(id) {
  return RELIC_BY_ID.get(id) || null;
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

/** 抽取每波结束的 3 选 1 强化卡（保证至少 1 张当前武器专属卡，增强流派成型感）。 */
export function rollWaveDraft(weaponId, cardCounts, wave, excludeIds = new Set()) {
  const isAvailable = (card) => (cardCounts.get(card.id) || 0) < card.maxStack;
  const exclusivePool = EXCLUSIVE_CARDS.filter((c) => c.weapon === weaponId && isAvailable(c));
  const universalPool = UNIVERSAL_CARDS.filter(isAvailable);

  const weightOf = (card) => {
    const owned = cardCounts.get(card.id) || 0;
    const rarityBase = card.rarity === 'epic' ? 0.72 + Math.min(0.45, wave * 0.04) : card.rarity === 'rare' ? 1.0 : 1.15;
    const scopeBoost = card.scope === 'exclusive' ? 1.38 : 1.0;
    const repeatPenalty = owned > 0 ? 0.85 : 1.0;
    const rerollPenalty = excludeIds.has(card.id) ? 0.25 : 1.0;
    return rarityBase * scopeBoost * repeatPenalty * rerollPenalty;
  };

  const chosen = [];
  const pickedIds = new Set();

  // 第 1 槽优先保证 1 张本武器专属卡（若专属卡未全满）
  if (exclusivePool.length) {
    const pick = weightedPick(exclusivePool.map((card) => ({ card, weight: weightOf(card) })));
    if (pick) {
      chosen.push(pick);
      pickedIds.add(pick.id);
    }
  }

  const combined = [...exclusivePool, ...universalPool];
  while (chosen.length < 3) {
    const remaining = combined.filter((c) => !pickedIds.has(c.id));
    if (!remaining.length) break;
    const pick = weightedPick(remaining.map((card) => ({ card, weight: weightOf(card) })));
    if (!pick) break;
    chosen.push(pick);
    pickedIds.add(pick.id);
  }

  // 若全卡池几乎满层，兜底补充核心数值卡
  const fallbacks = ['u_dmg', 'u_rate', 'u_shield'];
  for (const fid of fallbacks) {
    if (chosen.length >= 3) break;
    if (!pickedIds.has(fid)) {
      const card = findCard2099(fid);
      if (card) {
        chosen.push(card);
        pickedIds.add(fid);
      }
    }
  }

  return chosen;
}

/** 抽取击败星渊 Boss 后的 3 选 1 金色遗物（偏向提供跨流派副武装 + 终极觉醒）。 */
export function rollBossRelicDraft(weaponId, ownedRelics) {
  const available = BOSS_RELICS.filter(
    (relic) => !ownedRelics.has(relic.id) && relic.skipWeapon !== weaponId,
  );
  const pool = [...available];
  const chosen = [];

  // 优先抽 1 件武器觉醒或永动/浮游，再抽跨流派副武装
  while (chosen.length < 3 && pool.length > 0) {
    const idx = Math.floor(Math.random() * pool.length);
    chosen.push(pool.splice(idx, 1)[0]);
  }

  // 若已拿满全部遗物，允许重复堆叠终极强化型遗物
  if (chosen.length < 3) {
    const extra = BOSS_RELICS.filter((r) => !chosen.some((c) => c.id === r.id));
    while (chosen.length < 3 && extra.length > 0) {
      chosen.push(extra.shift());
    }
  }

  return chosen;
}

/** 根据当前武器、已拿卡片叠加数和 Boss 遗物计算完整战斗属性快照。 */
export function computeBuildStats(weaponId, cardCounts, ownedRelics) {
  const weapon = findWeapon2099(weaponId);
  const count = (id) => cardCounts.get(id) || 0;
  const hasRelic = (id) => ownedRelics.has(id);
  const awakened = hasRelic('weapon_awakening');

  const multiLv = count('u_multi');
  const multiDmgPenalty = multiLv > 0 ? Math.pow(0.86, multiLv) : 1;

  const dmgMult =
    (1 + count('u_dmg') * 0.24) *
    multiDmgPenalty *
    (awakened ? 1.4 : 1) *
    (1 + count('fire_meteor') * 0.38);

  const rateMult = (1 + count('u_rate') * 0.2) * (awakened ? 1.25 : 1);
  const critChance = Math.min(
    0.85,
    weapon.base.critChance + count('u_crit') * 0.11 + count('u_crit_surge') * 0.08 + (awakened ? 0.08 : 0),
  );
  const critMult =
    weapon.base.critMult +
    count('u_crit') * 0.35 +
    (hasRelic('cryo_field') ? 0.28 : 0);

  const maxShield = 100 + count('u_shield') * 35;
  const slowFactor = Math.min(0.55, count('u_frost') * 0.18);
  const executeBonus = count('u_exec') * 0.35;
  const bossBonus = count('u_boss_slayer') * 0.4;
  const overdriveChargeMult = 1 + count('u_overdrive') * 0.32 + (hasRelic('perpetual_core') ? 0.45 : 0);
  const overdriveDuration = 6.0 + count('u_overdrive') * 1.2 + (hasRelic('perpetual_core') ? 3.0 : 0);
  const critChargeBonus = count('u_crit_surge') * 1.6;
  const vampPer12Kills = count('u_vamp') * 5;
  const overdriveNovaLevel = count('u_nova') + (hasRelic('perpetual_core') ? 1 : 0);

  const baseProjectiles =
    weapon.base.projectiles +
    multiLv +
    (weapon.id === 'bow' ? count('bow_fan') * 2 : 0) +
    (weapon.id === 'laser' ? count('laser_beam') : 0) +
    (weapon.id === 'blade' ? (awakened ? 1 : 0) : 0);

  return {
    weaponId: weapon.id,
    damage: Math.round(weapon.base.damage * dmgMult),
    fireRate: Number((weapon.base.fireRate * rateMult).toFixed(2)),
    critChance,
    critMult,
    projectiles: baseProjectiles,
    maxShield,
    slowFactor,
    executeBonus,
    bossBonus,
    overdriveChargeMult,
    overdriveDuration,
    critChargeBonus,
    vampPer12Kills,
    overdriveNovaLevel,
    awakened,

    // 弓箭专属
    pierce: (weapon.base.pierce || 0) + count('bow_pierce') * 2 + (awakened ? 2 : 0),
    pierceRamp: count('bow_pierce') * 0.16 + (awakened ? 0.1 : 0),
    bounce: (weapon.base.bounce || 0) + count('bow_bounce') * 2 + (awakened ? 1 : 0),
    bowBurstLv: count('bow_burst'),

    // 激光专属
    prismForks: (weapon.base.prismForks || 0) + count('laser_prism') * 2 + (awakened ? 1 : 0),
    maxHeat: Number(((weapon.base.maxHeat || 2.5) + count('laser_heat') * 0.75 + (awakened ? 0.6 : 0)).toFixed(2)),
    laserDetonateLv: count('laser_detonate'),

    // 冲击波专属
    knockback: Math.round((weapon.base.knockback || 76) * (1 + count('wave_domino') * 0.38) * (awakened ? 1.2 : 1)),
    dominoMult: 1 + count('wave_domino') * 1.0,
    waveWidth: Math.min(180, (weapon.base.waveWidth || 68) + count('wave_wide') * 22 + (awakened ? 28 : 0)),
    waveRange: Math.round((weapon.base.waveRange || 430) + count('wave_wide') * 55 + (awakened ? 60 : 0)),
    waveAftershockLv: count('wave_aftershock') + (awakened ? 1 : 0),
    waveVortexLv: count('wave_vortex'),

    // 火球专属
    blastRadius: Math.round((weapon.base.blastRadius || 68) * (1 + count('fire_meteor') * 0.32) * (awakened ? 1.2 : 1)),
    burnDps: Math.round((weapon.base.burnDps || 14) * (1 + count('fire_scorch') * 0.45) * (1 + count('u_dmg') * 0.2)),
    scorchRadius: Math.round(58 * (1 + count('fire_scorch') * 0.35)),
    scorchDuration: 3.0 + count('fire_scorch') * 2.0 + (awakened ? 1.5 : 0),
    clusterCount: count('fire_cluster') * 3 + (awakened ? 2 : 0),
    corpseBlastLv: count('fire_corpse') + (awakened ? 1 : 0),

    // 电弧专属
    chainCount: (weapon.base.chainCount || 4) + count('arc_chain') * 3 + (awakened ? 2 : 0),
    arcReboundLv: count('arc_rebound') + (awakened ? 1 : 0),
    arcCloudLv: count('arc_cloud'),
    shockAmp: Number(((weapon.base.shockAmp || 0.18) + count('arc_shock') * 0.22 + (awakened ? 0.12 : 0)).toFixed(2)),
    arcShockBurstLv: count('arc_shock'),

    // 星刃专属
    bladeCount: baseProjectiles,
    dwellTime: Number(((weapon.base.dwellTime || 0.15) + count('blade_hover') * 0.9 + (awakened ? 0.35 : 0)).toFixed(2)),
    orbitBladeCount: count('blade_orbit') * 2 + (hasRelic('sub_blade') ? 3 : 0),
    bladeSplitLv: count('blade_split') + (awakened ? 1 : 0),
    bladeRadius: Math.round(18 * (1 + count('blade_giant') * 0.34) * (awakened ? 1.2 : 1)),
    bladeGiantLv: count('blade_giant'),

    // 跨流派遗物
    hasSubLaser: hasRelic('sub_laser'),
    hasSubWave: hasRelic('sub_wave'),
    hasSubArc: hasRelic('sub_arc'),
    hasTwinDrones: hasRelic('twin_drones'),
    hasCryoField: hasRelic('cryo_field'),
    hasPerpetualCore: hasRelic('perpetual_core'),
  };
}
