/**
 * 《夜樱 2099》6 大主武器声明式注册表（经游戏策划平衡校准，Wave 1 基准有效 DPS 锚定于 68–80 区间）。
 */

import { ARCADE_2099_COPY } from '../../copy/arcade-2099.js';

const W = ARCADE_2099_COPY.weapons;

export const WEAPONS_2099 = Object.freeze([
  Object.freeze({
    id: 'bow',
    ...W.bow,
    glyph: '➶',
    icon: 'arrow-up-right',
    tone: 'primary',
    ratings: Object.freeze({ single: 4, crowd: 4, control: 2 }),
    base: Object.freeze({
      damage: 29,
      fireRate: 2.35,
      critChance: 0.2,
      critMult: 1.9,
      projectiles: 1,
      pierce: 2,
      bounce: 0,
      speed: 920,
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
    ratings: Object.freeze({ single: 5, crowd: 3, control: 2 }),
    base: Object.freeze({
      damage: 11,
      fireRate: 6.0,
      critChance: 0.14,
      critMult: 1.8,
      projectiles: 1,
      prismForks: 0,
      maxHeat: 2.2,
      speed: 1200,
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
    ratings: Object.freeze({ single: 3, crowd: 5, control: 4 }),
    base: Object.freeze({
      damage: 46,
      fireRate: 1.55,
      critChance: 0.15,
      critMult: 1.8,
      projectiles: 1,
      knockback: 48,
      waveWidth: 74,
      waveRange: 520,
      speed: 600,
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
    ratings: Object.freeze({ single: 4, crowd: 5, control: 2 }),
    base: Object.freeze({
      damage: 40,
      fireRate: 1.45,
      critChance: 0.15,
      critMult: 1.85,
      projectiles: 1,
      blastRadius: 76,
      burnDps: 18,
      speed: 640,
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
    ratings: Object.freeze({ single: 3, crowd: 5, control: 3 }),
    base: Object.freeze({
      damage: 27,
      fireRate: 1.85,
      critChance: 0.18,
      critMult: 1.8,
      projectiles: 1,
      chainCount: 3,
      shockAmp: 0.2,
      speed: 1200,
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
    ratings: Object.freeze({ single: 4, crowd: 4, control: 4 }),
    base: Object.freeze({
      damage: 25,
      fireRate: 1.65,
      critChance: 0.18,
      critMult: 1.85,
      projectiles: 1,
      bladeCount: 1,
      dwellTime: 0.4,
      speed: 700,
    }),
    signatureStats: Object.freeze(['bladeCount', 'dwellTime']),
    exclusiveCardIds: Object.freeze(['blade_hover', 'blade_orbit', 'blade_split', 'blade_giant']),
  }),
]);

const WEAPON_BY_ID = new Map(WEAPONS_2099.map((w) => [w.id, w]));

export function findWeapon2099(id) {
  return WEAPON_BY_ID.get(id) || WEAPONS_2099[0];
}
