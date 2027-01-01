/**
 * 《夜樱 2099》5 大核心主武器与 10 条双路线派生声明式注册表。
 * - 砍除笨重的星刃，聚焦「长弓 / 激光 / 冲击波 / 火球 / 雷电」5 大截然不同的手感与双派生机制；
 * - 冲击波特意定位为大地图（900×775）低伤控场起步，由「全场星震」或「压缩气功炮」彻底分叉。
 */

import { ARCADE_2099_COPY } from '../../copy/arcade-2099.js';

const W = ARCADE_2099_COPY.weapons;
const B = ARCADE_2099_COPY.branches;

function branchDef(id, weaponId, { tone, icon, cardIds }) {
  return Object.freeze({
    id,
    weaponId,
    ...B[id],
    tone,
    icon,
    cardIds: Object.freeze(cardIds),
  });
}

export const BRANCHES_2099 = Object.freeze([
  branchDef('bow_ricochet', 'bow', {
    tone: 'primary',
    icon: 'shuffle',
    cardIds: ['bow_a_wall', 'bow_a_pierce', 'bow_a_prism'],
  }),
  branchDef('bow_mark', 'bow', {
    tone: 'secondary',
    icon: 'eye',
    cardIds: ['bow_b_detonate', 'bow_b_spread', 'bow_b_focus'],
  }),
  branchDef('laser_prism', 'laser', {
    tone: 'accent',
    icon: 'shuffle',
    cardIds: ['laser_a_fork', 'laser_a_melt', 'laser_a_flare'],
  }),
  branchDef('laser_bomb', 'laser', {
    tone: 'warn',
    icon: 'heart',
    cardIds: ['laser_b_yield', 'laser_b_chain', 'laser_b_haste'],
  }),
  branchDef('wave_quake', 'wave', {
    tone: 'primary',
    icon: 'globe',
    cardIds: ['wave_a_shatter', 'wave_a_vortex', 'wave_a_epicenter'],
  }),
  branchDef('wave_kame', 'wave', {
    tone: 'secondary',
    icon: 'bolt',
    cardIds: ['wave_b_core', 'wave_b_pierce', 'wave_b_trail'],
  }),
  branchDef('fire_inferno', 'fireball', {
    tone: 'warn',
    icon: 'heart',
    cardIds: ['fire_a_giant', 'fire_a_corpse', 'fire_a_lava'],
  }),
  branchDef('fire_phoenix', 'fireball', {
    tone: 'secondary',
    icon: 'grid-3',
    cardIds: ['fire_b_split', 'fire_b_volley', 'fire_b_ignite'],
  }),
  branchDef('arc_chain', 'arc', {
    tone: 'accent',
    icon: 'shuffle',
    cardIds: ['arc_a_jumps', 'arc_a_rebound', 'arc_a_amp'],
  }),
  branchDef('arc_storm', 'arc', {
    tone: 'primary',
    icon: 'activity',
    cardIds: ['arc_b_cloud', 'arc_b_pillar', 'arc_b_focus'],
  }),
]);

const BRANCH_BY_ID = new Map(BRANCHES_2099.map((b) => [b.id, b]));

export const WEAPONS_2099 = Object.freeze([
  Object.freeze({
    id: 'bow',
    ...W.bow,
    glyph: '➶',
    icon: 'arrow-up-right',
    tone: 'primary',
    ratings: Object.freeze({ single: 4, crowd: 4, control: 2 }),
    base: Object.freeze({
      damage: 30,
      fireRate: 2.2,
      critChance: 0.2,
      critMult: 1.9,
      projectiles: 1,
      pierce: 2,
      bounce: 0,
      speed: 1140,
    }),
    signatureStats: Object.freeze(['pierce', 'bounce']),
    upgradeCardIds: Object.freeze(['bow_u_pierce', 'bow_u_fan', 'bow_u_vel', 'bow_u_burst']),
    branchIds: Object.freeze(['bow_ricochet', 'bow_mark']),
  }),
  Object.freeze({
    id: 'laser',
    ...W.laser,
    glyph: '⚡',
    icon: 'activity',
    tone: 'accent',
    ratings: Object.freeze({ single: 5, crowd: 3, control: 2 }),
    base: Object.freeze({
      damage: 11.5,
      fireRate: 6.0,
      critChance: 0.14,
      critMult: 1.8,
      projectiles: 1,
      prismForks: 0,
      maxHeat: 2.3,
      speed: 1300,
    }),
    signatureStats: Object.freeze(['prismForks', 'maxHeat']),
    upgradeCardIds: Object.freeze(['laser_u_heat', 'laser_u_beam', 'laser_u_burn', 'laser_u_focus']),
    branchIds: Object.freeze(['laser_prism', 'laser_bomb']),
  }),
  Object.freeze({
    id: 'wave',
    ...W.wave,
    glyph: '〰',
    icon: 'rss',
    tone: 'primary',
    ratings: Object.freeze({ single: 2, crowd: 4, control: 5 }),
    base: Object.freeze({
      damage: 32,
      fireRate: 1.45,
      critChance: 0.15,
      critMult: 1.8,
      projectiles: 1,
      knockback: 38,
      waveWidth: 82,
      waveRange: 780,
      speed: 720,
    }),
    signatureStats: Object.freeze(['knockback', 'waveWidth']),
    upgradeCardIds: Object.freeze(['wave_u_wide', 'wave_u_after', 'wave_u_domino', 'wave_u_amp']),
    branchIds: Object.freeze(['wave_quake', 'wave_kame']),
  }),
  Object.freeze({
    id: 'fireball',
    ...W.fireball,
    glyph: '✦',
    icon: 'heart',
    tone: 'warn',
    ratings: Object.freeze({ single: 3, crowd: 5, control: 2 }),
    base: Object.freeze({
      damage: 38,
      fireRate: 1.4,
      critChance: 0.15,
      critMult: 1.85,
      projectiles: 1,
      blastRadius: 100,
      burnDps: 17,
      speed: 800,
    }),
    signatureStats: Object.freeze(['blastRadius', 'burnDps']),
    upgradeCardIds: Object.freeze(['fire_u_radius', 'fire_u_scorch', 'fire_u_rapid', 'fire_u_spark']),
    branchIds: Object.freeze(['fire_inferno', 'fire_phoenix']),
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
      fireRate: 1.8,
      critChance: 0.18,
      critMult: 1.8,
      projectiles: 1,
      chainCount: 3,
      shockAmp: 0.2,
      speed: 1300,
    }),
    signatureStats: Object.freeze(['chainCount', 'shockAmp']),
    upgradeCardIds: Object.freeze(['arc_u_jump', 'arc_u_shock', 'arc_u_surge', 'arc_u_spark']),
    branchIds: Object.freeze(['arc_chain', 'arc_storm']),
  }),
]);

const WEAPON_BY_ID = new Map(WEAPONS_2099.map((w) => [w.id, w]));

export function findWeapon2099(id) {
  return WEAPON_BY_ID.get(id) || WEAPONS_2099[0];
}

export function findBranch2099(id) {
  return id ? BRANCH_BY_ID.get(id) || null : null;
}

export function getWeaponBranches2099(weaponId) {
  const w = findWeapon2099(weaponId);
  return w.branchIds.map((bid) => BRANCH_BY_ID.get(bid)).filter(Boolean);
}
