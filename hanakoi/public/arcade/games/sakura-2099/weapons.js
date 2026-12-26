/**
 * 《夜樱 2099》6 大主武器声明式注册表。
 * 以后想新增第 7、8 把武器，只需在此数组追加配置并在 engine.js / cards.js 注册开火分支即可。
 */

import { ARCADE_2099_COPY } from '../../../../shared/copy/arcade-2099.js';

const W = ARCADE_2099_COPY.weapons;

export const WEAPONS_2099 = Object.freeze([
  Object.freeze({
    id: 'bow',
    ...W.bow,
    glyph: '➶',
    icon: 'arrow-up-right',
    tone: 'primary',
    base: Object.freeze({
      damage: 24,
      fireRate: 2.15,
      critChance: 0.18,
      critMult: 1.85,
      projectiles: 1,
      pierce: 2,
      bounce: 0,
      speed: 780,
    }),
    signatureStats: Object.freeze(['pierce', 'bounce']),
    exclusiveCardIds: Object.freeze(['bow_pierce', 'bow_bounce', 'bow_fan', 'bow_burst']),
  }),
  Object.freeze({
    id: 'laser',
    ...W.laser,
    glyph: '⚡',
    icon: 'activity',
    tone: 'accent',
    base: Object.freeze({
      damage: 14, // 每 0.14s 灼烧跳伤基础值，配合三阶蓄热最高可达 2.6×+
      fireRate: 7.2,
      critChance: 0.12,
      critMult: 1.75,
      projectiles: 1,
      prismForks: 0,
      maxHeat: 2.5,
    }),
    signatureStats: Object.freeze(['prismForks', 'maxHeat']),
    exclusiveCardIds: Object.freeze(['laser_prism', 'laser_heat', 'laser_detonate', 'laser_beam']),
  }),
  Object.freeze({
    id: 'wave',
    ...W.wave,
    glyph: '〰',
    icon: 'rss',
    tone: 'primary',
    base: Object.freeze({
      damage: 28,
      fireRate: 1.25,
      critChance: 0.12,
      critMult: 1.7,
      projectiles: 1,
      knockback: 76,
      waveWidth: 68, // 半角度数对应的视觉扇面展示
      waveRange: 430,
    }),
    signatureStats: Object.freeze(['knockback', 'waveWidth']),
    exclusiveCardIds: Object.freeze(['wave_aftershock', 'wave_domino', 'wave_vortex', 'wave_wide']),
  }),
  Object.freeze({
    id: 'fireball',
    ...W.fireball,
    glyph: '✦',
    icon: 'heart',
    tone: 'warn',
    base: Object.freeze({
      damage: 34,
      fireRate: 1.18,
      critChance: 0.14,
      critMult: 1.8,
      projectiles: 1,
      blastRadius: 68,
      burnDps: 14,
      speed: 520,
    }),
    signatureStats: Object.freeze(['blastRadius', 'burnDps']),
    exclusiveCardIds: Object.freeze(['fire_cluster', 'fire_scorch', 'fire_corpse', 'fire_meteor']),
  }),
  Object.freeze({
    id: 'arc',
    ...W.arc,
    glyph: '⛓',
    icon: 'shuffle',
    tone: 'accent',
    base: Object.freeze({
      damage: 22,
      fireRate: 1.68,
      critChance: 0.15,
      critMult: 1.8,
      projectiles: 1,
      chainCount: 4,
      shockAmp: 0.18,
    }),
    signatureStats: Object.freeze(['chainCount', 'shockAmp']),
    exclusiveCardIds: Object.freeze(['arc_chain', 'arc_rebound', 'arc_cloud', 'arc_shock']),
  }),
  Object.freeze({
    id: 'blade',
    ...W.blade,
    glyph: '❖',
    icon: 'refresh',
    tone: 'secondary',
    base: Object.freeze({
      damage: 23,
      fireRate: 1.48,
      critChance: 0.16,
      critMult: 1.85,
      projectiles: 1,
      bladeCount: 1,
      dwellTime: 0.15,
      speed: 560,
    }),
    signatureStats: Object.freeze(['bladeCount', 'dwellTime']),
    exclusiveCardIds: Object.freeze(['blade_hover', 'blade_orbit', 'blade_split', 'blade_giant']),
  }),
]);

const WEAPON_BY_ID = new Map(WEAPONS_2099.map((w) => [w.id, w]));

export function findWeapon2099(id) {
  return WEAPON_BY_ID.get(id) || WEAPONS_2099[0];
}
