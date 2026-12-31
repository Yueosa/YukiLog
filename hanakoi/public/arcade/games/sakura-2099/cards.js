/**
 * 《夜樱 2099》强化卡池（12 通用 + 24 武器专属）、8 件可叠加星渊 Boss 遗物、
 * 双卡共鸣检测器与归一化实时属性计算器（纯函数，零 DOM）。
 */

import { ARCADE_2099_COPY } from '../../copy/arcade-2099.js';
import { findWeapon2099 } from './weapons.js';

const C = ARCADE_2099_COPY.cards;
const R = ARCADE_2099_COPY.relics;
const S = ARCADE_2099_COPY.synergies;

export const UNIVERSAL_CARDS = Object.freeze([
  Object.freeze({ id: 'u_dmg', ...C.u_dmg, rarity: 'common', maxStack: 6, icon: 'plus', scope: 'universal' }),
  Object.freeze({ id: 'u_rate', ...C.u_rate, rarity: 'common', maxStack: 6, icon: 'activity', scope: 'universal' }),
  Object.freeze({ id: 'u_crit', ...C.u_crit, rarity: 'common', maxStack: 5, icon: 'eye', scope: 'universal' }),
  Object.freeze({ id: 'u_multi', ...C.u_multi, rarity: 'epic', maxStack: 3, icon: 'grid-2', scope: 'universal' }),
  Object.freeze({ id: 'u_shield', ...C.u_shield, rarity: 'common', maxStack: 5, icon: 'heart', scope: 'universal' }),
  Object.freeze({ id: 'u_frost', ...C.u_frost, rarity: 'rare', maxStack: 3, icon: 'sliders', scope: 'universal' }),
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
  Object.freeze({ id: 'bow_fan', weapon: 'bow', ...C.bow_fan, rarity: 'rare', maxStack: 4, icon: 'grid-3', scope: 'exclusive' }),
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

export const SYNERGIES_2099 = Object.freeze({
  melt_vapor: Object.freeze({ id: 'melt_vapor', ...S.melt_vapor }),
  storm_tide: Object.freeze({ id: 'storm_tide', ...S.storm_tide }),
  ricochet_master: Object.freeze({ id: 'ricochet_master', ...S.ricochet_master }),
});

const CARD_BY_ID = new Map([...UNIVERSAL_CARDS, ...EXCLUSIVE_CARDS].map((card) => [card.id, card]));
const RELIC_BY_ID = new Map(BOSS_RELICS.map((relic) => [relic.id, relic]));
const CORE_OFFENSE_CARD_IDS = Object.freeze(
  new Set(['u_dmg', 'u_rate', 'u_crit', 'u_multi', 'u_exec', 'u_boss_slayer', 'u_crit_surge']),
);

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

/** 抽取每波结束的 3 选 1 强化卡（刷新时在候充足的情况下硬排除上一批，拒绝复读）。 */
export function rollWaveDraft(weaponId, cardCounts, wave, excludeIds = new Set()) {
  const isAvailable = (card) => (cardCounts.get(card.id) || 0) < card.maxStack;
  const allExclusive = EXCLUSIVE_CARDS.filter((c) => c.weapon === weaponId && isAvailable(c));
  const allUniversal = UNIVERSAL_CARDS.filter(isAvailable);
  const allCombined = [...allExclusive, ...allUniversal];

  const freshExclusive = allExclusive.filter((c) => !excludeIds.has(c.id));
  const freshCombined = allCombined.filter((c) => !excludeIds.has(c.id));
  const useHardExclude = excludeIds.size > 0 && freshCombined.length >= 3;

  const exclusivePool = useHardExclude && freshExclusive.length > 0 ? freshExclusive : allExclusive;
  const combined = useHardExclude ? freshCombined : allCombined;

  const weightOf = (card) => {
    const owned = cardCounts.get(card.id) || 0;
    const rarityBase = card.rarity === 'epic' ? 0.78 + Math.min(0.42, wave * 0.04) : card.rarity === 'rare' ? 1.0 : 1.12;
    const scopeBoost = card.scope === 'exclusive' ? 1.38 : 1.0;
    const repeatPenalty = owned > 0 ? 0.85 : 1.0;
    const rerollPenalty = excludeIds.has(card.id) ? 0.1 : 1.0;
    return rarityBase * scopeBoost * repeatPenalty * rerollPenalty;
  };

  const chosen = [];
  const pickedIds = new Set();

  if (exclusivePool.length) {
    const pick = weightedPick(exclusivePool.map((card) => ({ card, weight: weightOf(card) })));
    if (pick) {
      chosen.push(pick);
      pickedIds.add(pick.id);
    }
  }

  // 保底第 2 槽优先供给核心输出/流派联动卡，避免非酋连续三选纯防御卡导致中盘卡死
  if (chosen.length < 3) {
    const coreRemaining = combined.filter(
      (c) => !pickedIds.has(c.id) && (c.scope === 'exclusive' || CORE_OFFENSE_CARD_IDS.has(c.id)),
    );
    if (coreRemaining.length) {
      const pick = weightedPick(coreRemaining.map((card) => ({ card, weight: weightOf(card) })));
      if (pick) {
        chosen.push(pick);
        pickedIds.add(pick.id);
      }
    }
  }

  while (chosen.length < 3) {
    const remaining = combined.filter((c) => !pickedIds.has(c.id));
    if (!remaining.length) break;
    const pick = weightedPick(remaining.map((card) => ({ card, weight: weightOf(card) })));
    if (!pick) break;
    chosen.push(pick);
    pickedIds.add(pick.id);
  }

  for (const fid of ['u_dmg', 'u_rate', 'u_shield']) {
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

/** 抽取击败星渊 Boss 后的 3 选 1 金色遗物（优先给未拥有遗物；后期支持已拥有遗物升阶，绝无空点废遗物）。 */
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

/** 计算当前构筑已激活的双卡/跨流派「星轨共鸣」。 */
export function computeSynergies(weaponId, cardCounts, ownedRelics) {
  const active = [];
  const count = (id) => cardCounts.get(id) || 0;
  const relicLv = (id) => ownedRelics.get(id) || 0;

  const hasFrost = count('u_frost') > 0 || relicLv('cryo_field') > 0;
  const hasBurn = weaponId === 'fireball' || weaponId === 'laser' || relicLv('sub_laser') > 0;
  if (hasFrost && hasBurn) active.push(SYNERGIES_2099.melt_vapor);

  const hasArc = weaponId === 'arc' || relicLv('sub_arc') > 0;
  const hasWave = weaponId === 'wave' || relicLv('sub_wave') > 0;
  if (hasArc && hasWave) active.push(SYNERGIES_2099.storm_tide);

  if (weaponId === 'bow' && count('bow_bounce') >= 2 && count('bow_pierce') >= 2) {
    active.push(SYNERGIES_2099.ricochet_master);
  }

  return active;
}

/** 根据当前武器、已拿卡片叠加数和可叠加 Boss 遗物计算归一化战斗属性快照。 */
export function computeBuildStats(weaponId, cardCounts, ownedRelics) {
  const weapon = findWeapon2099(weaponId);
  const count = (id) => cardCounts.get(id) || 0;
  const relicLv = (id) => ownedRelics.get(id) || 0;

  const awakenLv = relicLv('weapon_awakening');
  const awakened = awakenLv > 0;
  const synergies = computeSynergies(weaponId, cardCounts, ownedRelics);
  const hasSynergy = (id) => synergies.some((s) => s.id === id);

  // 全局伤害乘区（收敛叠层膨胀，消除神装 500× vs 非酋 6× 剪刀差，并保持副武装公平缩放）
  const globalDmgMult = (1 + count('u_dmg') * 0.18) * (1 + awakenLv * 0.22);

  // 主武器独立修饰：仅在主炮自身生效（多重发射按 0.84^n 折算，确保 1.68×/2.12×/2.37× 合理强卡而非 3× 数值崩坏）
  const multiLv = count('u_multi');
  const mainMultiFactor = multiLv > 0 ? Math.pow(0.84, multiLv) : 1;
  const fireMeteorDmgMult = weapon.id === 'fireball' ? 1 + count('fire_meteor') * 0.2 : 1;
  const bladeGiantDmgMult = weapon.id === 'blade' ? 1 + count('blade_giant') * 0.2 : 1;

  const mainDamage = Math.max(
    1,
    Math.round(weapon.base.damage * globalDmgMult * mainMultiFactor * fireMeteorDmgMult * bladeGiantDmgMult),
  );

  // 归一化跨流派副武装/遗物/星震基准伤害（锚定 30 × 全局增伤，保证 6 把武器拿遗物收益一致）
  const relicPowerBase = Math.round(30 * globalDmgMult);

  const rateMult = (1 + count('u_rate') * 0.15) * (1 + awakenLv * 0.15);
  const critChance = Math.min(
    0.78,
    weapon.base.critChance + count('u_crit') * 0.09 + count('u_crit_surge') * 0.08 + awakenLv * 0.05,
  );
  const critMult =
    weapon.base.critMult +
    count('u_crit') * 0.25 +
    relicLv('cryo_field') * 0.28;

  const maxShield = 100 + count('u_shield') * 35;
  const slowFactor = Math.min(0.56, count('u_frost') * 0.18);
  const cryoSlow = relicLv('cryo_field') > 0 ? Math.min(0.55, 0.35 + (relicLv('cryo_field') - 1) * 0.08) : 0;
  const executeBonus = count('u_exec') * 0.24;
  const bossBonus = count('u_boss_slayer') * 0.26;
  const overdriveChargeMult = 1 + count('u_overdrive') * 0.32 + relicLv('perpetual_core') * 0.45;
  const overdriveDuration = 6.0 + count('u_overdrive') * 1.2 + relicLv('perpetual_core') * 3.0;
  const critChargeBonus = count('u_crit_surge') * 1.5;
  const vampPer12Kills = count('u_vamp') * 5;
  const overdriveNovaLevel = count('u_nova') + relicLv('perpetual_core');

  const baseProjectiles =
    weapon.base.projectiles +
    multiLv +
    (weapon.id === 'bow' ? count('bow_fan') : 0) +
    (weapon.id === 'laser' ? count('laser_beam') : 0) +
    (weapon.id === 'blade' ? Math.min(1, awakenLv) : 0);

  return {
    weaponId: weapon.id,
    damage: mainDamage,
    relicPowerBase,
    fireRate: Number((weapon.base.fireRate * rateMult).toFixed(2)),
    projSpeed: weapon.base.speed || 640,
    critChance,
    critMult,
    projectiles: baseProjectiles,
    maxShield,
    slowFactor,
    cryoSlow,
    executeBonus,
    bossBonus,
    overdriveChargeMult,
    overdriveDuration,
    critChargeBonus,
    vampPer12Kills,
    overdriveNovaLevel,
    awakened,
    awakenLv,
    synergies,
    hasMeltVapor: hasSynergy('melt_vapor'),
    hasStormTide: hasSynergy('storm_tide'),
    hasRicochetMaster: hasSynergy('ricochet_master'),

    // 弓箭
    pierce: (weapon.base.pierce || 0) + count('bow_pierce') * 2 + awakenLv * 2,
    pierceRamp: count('bow_pierce') * 0.16 + awakenLv * 0.1,
    bounce: (weapon.base.bounce || 0) + count('bow_bounce') * 2 + awakenLv,
    bowBurstLv: count('bow_burst'),

    // 激光
    prismForks: (weapon.base.prismForks || 0) + count('laser_prism') * 2 + awakenLv,
    maxHeat: Number(((weapon.base.maxHeat || 2.2) + count('laser_heat') * 0.7 + awakenLv * 0.5).toFixed(2)),
    laserDetonateLv: count('laser_detonate'),

    // 冲击波（控场有度，配合击退递减与霸体彻底杜绝无脑挂机锁屏）
    knockback: Math.round((weapon.base.knockback || 48) * (1 + count('wave_domino') * 0.22) * (1 + awakenLv * 0.12)),
    dominoMult: 1 + count('wave_domino') * 0.85,
    waveWidth: Math.min(140, (weapon.base.waveWidth || 74) + count('wave_wide') * 16 + awakenLv * 16),
    waveRange: Math.round((weapon.base.waveRange || 520) + count('wave_wide') * 40 + awakenLv * 40),
    waveAftershockLv: count('wave_aftershock') + (awakened ? 1 : 0),
    waveVortexLv: count('wave_vortex'),

    // 火球
    blastRadius: Math.round((weapon.base.blastRadius || 76) * (1 + count('fire_meteor') * 0.32) * (1 + awakenLv * 0.16)),
    burnDps: Math.round((weapon.base.burnDps || 18) * (1 + count('fire_scorch') * 0.45) * globalDmgMult * fireMeteorDmgMult),
    scorchRadius: Math.round(62 * (1 + count('fire_scorch') * 0.32)),
    scorchDuration: 3.2 + count('fire_scorch') * 2.0 + awakenLv * 1.2,
    clusterCount: count('fire_cluster') * 3 + awakenLv * 2,
    corpseBlastLv: count('fire_corpse') + (awakened ? 1 : 0),

    // 电弧
    chainCount: (weapon.base.chainCount || 3) + count('arc_chain') * 2 + awakenLv * 2,
    arcChainDecay: Math.min(0.96, 0.84 + count('arc_chain') * 0.025 + awakenLv * 0.03),
    arcReboundLv: count('arc_rebound') + (awakened ? 1 : 0),
    arcCloudLv: count('arc_cloud'),
    shockAmp: Number(((weapon.base.shockAmp || 0.2) + count('arc_shock') * 0.22 + awakenLv * 0.1).toFixed(2)),
    arcShockBurstLv: count('arc_shock'),

    // 星刃
    bladeCount: baseProjectiles,
    dwellTime: Number(((weapon.base.dwellTime || 0.4) + count('blade_hover') * 0.7 + awakenLv * 0.18).toFixed(2)),
    orbitBladeCount: count('blade_orbit') * 2 + relicLv('sub_blade') * 3,
    bladeSplitLv: count('blade_split') + (awakened ? 1 : 0),
    bladeRadius: Math.round(20 * (1 + count('blade_giant') * 0.28) * (1 + awakenLv * 0.15)),
    patrolBladeRadius: Math.round(16 * (1 + count('blade_giant') * 0.28)),
    patrolBladeDmg: Math.round(relicPowerBase * (1 + count('blade_giant') * 0.2) * (1 + Math.max(0, relicLv('sub_blade') - 1) * 0.3)),
    bladeGiantLv: count('blade_giant'),

    // 跨流派遗物等级
    subLaserLv: relicLv('sub_laser'),
    subWaveLv: relicLv('sub_wave'),
    subArcLv: relicLv('sub_arc'),
    twinDronesLv: relicLv('twin_drones'),
    cryoFieldLv: relicLv('cryo_field'),
    perpetualCoreLv: relicLv('perpetual_core'),
  };
}
