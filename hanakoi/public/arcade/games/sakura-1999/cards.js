/**
 * 《夜樱 1999 · 星夜尖塔》纯数据叶子模块（零 DOM、零 saves/engine 循环依赖）：
 * - 2 套模式配置（classic 标准十层 / expert 深渊进阶）；
 * - 4 张初始牌（10 张起始牌组）+ 24 张四大流派构筑牌（全含 + 强化版）；
 * - 10 件星灵遗物；
 * - 9 种星夜敌影（含精英与终局首领永夜星龙）及十层尖塔编排。
 */

import { ARCADE_1999_COPY } from '../../copy/arcade-1999.js';

export const MAX_FLOOR_1999 = 10;
export const CAMPFIRE_FLOORS_1999 = Object.freeze([5, 8]);
export const ELITE_FLOORS_1999 = Object.freeze([4, 7]);
export const RELIC_FLOORS_1999 = Object.freeze([4, 7, 9]);

export const MODE_CONFIGS_1999 = Object.freeze({
  classic: Object.freeze({
    variant: 'classic',
    startHp: 70,
    baseEnergy: 3,
    baseDraw: 5,
    enemyHpMult: 1,
    enemyDmgMult: 1,
    scoreMult: 1,
    clearBonus: 5000,
  }),
  expert: Object.freeze({
    variant: 'expert',
    startHp: 62,
    baseEnergy: 3,
    baseDraw: 5,
    enemyHpMult: 1.22,
    enemyDmgMult: 1.18,
    scoreMult: 1.35,
    clearBonus: 6500,
  }),
});

export const STARTER_DECK_1999 = Object.freeze([
  'star_slash',
  'star_slash',
  'star_slash',
  'star_slash',
  'moon_shield',
  'moon_shield',
  'moon_shield',
  'moon_shield',
  'sakura_cleave',
  'hakimi_pounce',
]);

const CC = ARCADE_1999_COPY.cards;
const RC = ARCADE_1999_COPY.relics;
const EC = ARCADE_1999_COPY.enemies;

function cardDef(id, spec) {
  const copy = CC[id] || { name: id, flavor: '' };
  return Object.freeze({
    id,
    name: copy.name,
    flavor: copy.flavor,
    type: spec.type,
    archetype: spec.archetype,
    rarity: spec.rarity,
    target: spec.target,
    exhaust: Boolean(spec.exhaust),
    icon: spec.icon,
    base: Object.freeze({ ...spec.base }),
    plus: Object.freeze({ ...spec.plus }),
  });
}

export const STARTER_CARDS_1999 = Object.freeze([
  cardDef('star_slash', {
    type: 'attack',
    archetype: 'starter',
    rarity: 'starter',
    target: 'enemy',
    icon: 'slash',
    base: { cost: 1, dmg: 6 },
    plus: { cost: 1, dmg: 9 },
  }),
  cardDef('moon_shield', {
    type: 'skill',
    archetype: 'starter',
    rarity: 'starter',
    target: 'self',
    icon: 'shield',
    base: { cost: 1, block: 5 },
    plus: { cost: 1, block: 8 },
  }),
  cardDef('sakura_cleave', {
    type: 'attack',
    archetype: 'starter',
    rarity: 'starter',
    target: 'enemy',
    icon: 'cleave',
    base: { cost: 2, dmg: 10, vuln: 2 },
    plus: { cost: 2, dmg: 14, vuln: 3 },
  }),
  cardDef('hakimi_pounce', {
    type: 'attack',
    archetype: 'starter',
    rarity: 'starter',
    target: 'enemy',
    icon: 'paw',
    base: { cost: 0, dmg: 4, draw: 1 },
    plus: { cost: 0, dmg: 6, draw: 1 },
  }),
]);

export const DRAFT_CARDS_1999 = Object.freeze([
  // ===== 飞刃连击流（5 张） =====
  cardDef('petal_flurry', {
    type: 'attack',
    archetype: 'combo',
    rarity: 'uncommon',
    target: 'enemy',
    icon: 'flurry',
    base: { cost: 1, dmg: 4, hits: 2 },
    plus: { cost: 1, dmg: 4, hits: 3 },
  }),
  cardDef('night_breeze_blade', {
    type: 'attack',
    archetype: 'combo',
    rarity: 'common',
    target: 'enemy',
    icon: 'wind',
    base: { cost: 0, dmg: 5, comboBonusMin: 2, comboBonusDmg: 3 },
    plus: { cost: 0, dmg: 7, comboBonusMin: 2, comboBonusDmg: 4 },
  }),
  cardDef('combo_finisher', {
    type: 'attack',
    archetype: 'combo',
    rarity: 'rare',
    target: 'enemy',
    icon: 'finisher',
    base: { cost: 1, dmg: 4, dmgPerPlayed: 3 },
    plus: { cost: 1, dmg: 5, dmgPerPlayed: 4 },
  }),
  cardDef('blossom_storm', {
    type: 'attack',
    archetype: 'combo',
    rarity: 'rare',
    target: 'all',
    icon: 'storm',
    base: { cost: 1, dmg: 4, hits: 2 },
    plus: { cost: 1, dmg: 6, hits: 2 },
  }),
  cardDef('swift_stride', {
    type: 'skill',
    archetype: 'combo',
    rarity: 'common',
    target: 'self',
    icon: 'draw',
    base: { cost: 0, draw: 2 },
    plus: { cost: 0, draw: 3 },
  }),

  // ===== 破甲重击流（5 张） =====
  cardDef('starfall_smash', {
    type: 'attack',
    archetype: 'burst',
    rarity: 'common',
    target: 'enemy',
    icon: 'meteor',
    base: { cost: 2, dmg: 16 },
    plus: { cost: 2, dmg: 22 },
  }),
  cardDef('crimson_shatter', {
    type: 'attack',
    archetype: 'burst',
    rarity: 'common',
    target: 'enemy',
    icon: 'shatter',
    base: { cost: 1, dmg: 7, vuln: 2 },
    plus: { cost: 1, dmg: 10, vuln: 3 },
  }),
  cardDef('sword_focus', {
    type: 'power',
    archetype: 'burst',
    rarity: 'uncommon',
    target: 'self',
    icon: 'focus',
    base: { cost: 1, strength: 2 },
    plus: { cost: 1, strength: 3 },
  }),
  cardDef('starcore_overload', {
    type: 'power',
    archetype: 'burst',
    rarity: 'rare',
    target: 'self',
    icon: 'core',
    base: { cost: 2, strength: 3, energy: 1 },
    plus: { cost: 1, strength: 4, energy: 1 },
  }),
  cardDef('void_sever', {
    type: 'attack',
    archetype: 'burst',
    rarity: 'rare',
    target: 'enemy',
    icon: 'sever',
    base: { cost: 2, dmg: 14, strMult: 2 },
    plus: { cost: 2, dmg: 18, strMult: 3 },
  }),

  // ===== 坚盾反击流（5 张） =====
  cardDef('crystal_bastion', {
    type: 'skill',
    archetype: 'guard',
    rarity: 'uncommon',
    target: 'self',
    icon: 'bastion',
    base: { cost: 2, block: 14 },
    plus: { cost: 2, block: 19 },
  }),
  cardDef('star_thorns', {
    type: 'power',
    archetype: 'guard',
    rarity: 'uncommon',
    target: 'self',
    icon: 'thorns',
    base: { cost: 1, thorns: 4, block: 4 },
    plus: { cost: 1, thorns: 6, block: 6 },
  }),
  cardDef('shield_slam', {
    type: 'attack',
    archetype: 'guard',
    rarity: 'uncommon',
    target: 'enemy',
    icon: 'slam',
    base: { cost: 1, dmgFromBlock: true },
    plus: { cost: 0, dmgFromBlock: true },
  }),
  cardDef('eternal_barrier', {
    type: 'skill',
    archetype: 'guard',
    rarity: 'rare',
    target: 'all',
    icon: 'barrier',
    base: { cost: 1, block: 8, weak: 2 },
    plus: { cost: 1, block: 11, weak: 3 },
  }),
  cardDef('frost_veil', {
    type: 'skill',
    archetype: 'guard',
    rarity: 'common',
    target: 'self',
    icon: 'veil',
    base: { cost: 1, block: 7, draw: 1 },
    plus: { cost: 1, block: 10, draw: 1 },
  }),

  // ===== 星能法术流（9 张） =====
  cardDef('starlight_meditation', {
    type: 'skill',
    archetype: 'arcane',
    rarity: 'uncommon',
    target: 'self',
    exhaust: true,
    icon: 'meditate',
    base: { cost: 0, energy: 1, draw: 1 },
    plus: { cost: 0, energy: 2, draw: 1 },
  }),
  cardDef('sakura_burn', {
    type: 'skill',
    archetype: 'arcane',
    rarity: 'common',
    target: 'enemy',
    icon: 'burn',
    base: { cost: 1, burn: 5, block: 4 },
    plus: { cost: 1, burn: 8, block: 5 },
  }),
  cardDef('star_thunder', {
    type: 'attack',
    archetype: 'arcane',
    rarity: 'uncommon',
    target: 'all',
    icon: 'thunder',
    base: { cost: 2, dmg: 11, weak: 1 },
    plus: { cost: 2, dmg: 15, weak: 2 },
  }),
  cardDef('daifuku_heal', {
    type: 'skill',
    archetype: 'arcane',
    rarity: 'rare',
    target: 'self',
    exhaust: true,
    icon: 'daifuku',
    base: { cost: 1, heal: 8, block: 4 },
    plus: { cost: 1, heal: 12, block: 6 },
  }),
  cardDef('orbit_echo', {
    type: 'skill',
    archetype: 'arcane',
    rarity: 'rare',
    target: 'self',
    icon: 'echo',
    base: { cost: 1, echo: 1 },
    plus: { cost: 0, echo: 1 },
  }),
  cardDef('spacetime_fold', {
    type: 'skill',
    archetype: 'arcane',
    rarity: 'uncommon',
    target: 'self',
    icon: 'fold',
    base: { cost: 1, draw: 3, block: 4 },
    plus: { cost: 1, draw: 4, block: 6 },
  }),
  cardDef('hakimi_cheer', {
    type: 'skill',
    archetype: 'arcane',
    rarity: 'common',
    target: 'self',
    icon: 'cheer',
    base: { cost: 1, strength: 1, block: 5, draw: 1 },
    plus: { cost: 1, strength: 2, block: 6, draw: 1 },
  }),
  cardDef('crescent_reap', {
    type: 'attack',
    archetype: 'arcane',
    rarity: 'uncommon',
    target: 'enemy',
    icon: 'reap',
    base: { cost: 1, dmg: 9, onKillHeal: 5, onKillEnergy: 1 },
    plus: { cost: 1, dmg: 13, onKillHeal: 7, onKillEnergy: 1 },
  }),
  cardDef('starfall_finale', {
    type: 'attack',
    archetype: 'arcane',
    rarity: 'rare',
    target: 'all',
    icon: 'finale',
    base: { cost: 3, dmg: 22, vuln: 2 },
    plus: { cost: 3, dmg: 30, vuln: 3 },
  }),
]);

export const ALL_CARDS_1999 = Object.freeze([...STARTER_CARDS_1999, ...DRAFT_CARDS_1999]);
export const CARD_BY_ID_1999 = new Map(ALL_CARDS_1999.map((c) => [c.id, c]));

export function findCard1999(id) {
  return CARD_BY_ID_1999.get(id) || null;
}

export function getCardSpec(cardOrId, upgraded = false) {
  const def = typeof cardOrId === 'string' ? findCard1999(cardOrId) : cardOrId;
  if (!def) return null;
  return upgraded ? def.plus : def.base;
}

/** 格式化卡牌效果说明（支持战斗中传入动态预估伤害 previewDmg）。 */
export function formatCardDesc(cardOrId, upgraded = false, preview = null) {
  const def = typeof cardOrId === 'string' ? findCard1999(cardOrId) : cardOrId;
  if (!def) return '';
  const s = upgraded ? def.plus : def.base;
  const parts = [];
  const scope = def.target === 'all' ? '全体' : '';

  if (s.dmgFromBlock) {
    const val = preview && Number.isFinite(preview.dmg) ? `（当前 ${preview.dmg}）` : '';
    parts.push(`造成等同于当前格挡的伤害${val}`);
  } else if (s.dmg != null) {
    const shownDmg = preview && Number.isFinite(preview.dmg) ? preview.dmg : s.dmg;
    const hits = s.hits || 1;
    if (hits > 1) {
      parts.push(`对${scope || '目标'}造成 ${shownDmg}×${hits} 伤害`);
    } else {
      parts.push(`对${scope || '目标'}造成 ${shownDmg} 伤害`);
    }
    if (s.comboBonusDmg) {
      parts.push(`本回合已出 ≥${s.comboBonusMin} 牌时额外 +${s.comboBonusDmg}`);
    }
    if (s.dmgPerPlayed) {
      parts.push(`本回合每已出 1 牌 +${s.dmgPerPlayed}`);
    }
    if (s.strMult && s.strMult > 1) {
      parts.push(`力量加成 ${s.strMult} 倍`);
    }
  }

  if (s.block) parts.push(`获得 ${s.block} 格挡`);
  if (s.heal) parts.push(`回复 ${s.heal} 生命`);
  if (s.vuln) parts.push(`施加${scope} ${s.vuln} 层易伤`);
  if (s.weak) parts.push(`施加${scope} ${s.weak} 层虚弱`);
  if (s.burn) parts.push(`施加 ${s.burn} 层灼烧`);
  if (s.strength) parts.push(`获得 +${s.strength} 力量`);
  if (s.thorns) parts.push(`获得 ${s.thorns} 层反甲`);
  if (s.energy) parts.push(`获得 +${s.energy} 星能`);
  if (s.draw) parts.push(`抽 ${s.draw} 张牌`);
  if (s.echo) parts.push('本回合下一张牌发动 2 次');
  if (s.onKillHeal) parts.push(`斩杀时回 ${s.onKillHeal} 血并 +${s.onKillEnergy || 1} 星能`);
  if (def.exhaust) parts.push('消耗');

  return parts.join('，');
}

export const RELICS_1999 = Object.freeze([
  Object.freeze({ id: 'sakura_pendant', ...RC.sakura_pendant, icon: 'pendant', tone: 'secondary' }),
  Object.freeze({ id: 'hakimi_bell', ...RC.hakimi_bell, icon: 'bell', tone: 'warn', hasCounter: true }),
  Object.freeze({ id: 'moon_mirror', ...RC.moon_mirror, icon: 'mirror', tone: 'primary' }),
  Object.freeze({ id: 'blood_petal', ...RC.blood_petal, icon: 'petal', tone: 'danger' }),
  Object.freeze({ id: 'star_prism', ...RC.star_prism, icon: 'prism', tone: 'accent' }),
  Object.freeze({ id: 'whetstone_charm', ...RC.whetstone_charm, icon: 'charm', tone: 'warn' }),
  Object.freeze({ id: 'feather_fan', ...RC.feather_fan, icon: 'fan', tone: 'primary' }),
  Object.freeze({ id: 'phoenix_ember', ...RC.phoenix_ember, icon: 'ember', tone: 'danger', oneShot: true }),
  Object.freeze({ id: 'combo_core', ...RC.combo_core, icon: 'combo', tone: 'accent' }),
  Object.freeze({ id: 'dragon_scale', ...RC.dragon_scale, icon: 'scale', tone: 'secondary' }),
]);

export const RELIC_BY_ID_1999 = new Map(RELICS_1999.map((r) => [r.id, r]));

export function findRelic1999(id) {
  return RELIC_BY_ID_1999.get(id) || null;
}

/** 9 种星夜敌影及固定循环招式表（零黑盒、高战术可读性）。 */
export const ENEMIES_1999 = Object.freeze({
  moon_firefly: Object.freeze({
    id: 'moon_firefly',
    ...EC.moon_firefly,
    sprite: 'moon_firefly',
    tier: 'normal',
    baseHp: 22,
    scoreValue: 320,
    moves: Object.freeze([
      Object.freeze({ kind: 'attack', dmg: 6 }),
      Object.freeze({ kind: 'block', block: 6 }),
      Object.freeze({ kind: 'attack', dmg: 7 }),
    ]),
  }),
  frost_slime: Object.freeze({
    id: 'frost_slime',
    ...EC.frost_slime,
    sprite: 'frost_slime',
    tier: 'normal',
    baseHp: 24,
    scoreValue: 340,
    moves: Object.freeze([
      Object.freeze({ kind: 'attack', dmg: 7 }),
      Object.freeze({ kind: 'attackDebuff', dmg: 5, weak: 1 }),
      Object.freeze({ kind: 'block', block: 8 }),
    ]),
  }),
  petal_wisp: Object.freeze({
    id: 'petal_wisp',
    ...EC.petal_wisp,
    sprite: 'petal_wisp',
    tier: 'normal',
    baseHp: 24,
    scoreValue: 380,
    moves: Object.freeze([
      Object.freeze({ kind: 'multi', dmg: 4, hits: 2 }),
      Object.freeze({ kind: 'buff', strength: 2, block: 0 }),
      Object.freeze({ kind: 'attack', dmg: 8 }),
    ]),
  }),
  sakura_fox: Object.freeze({
    id: 'sakura_fox',
    ...EC.sakura_fox,
    sprite: 'sakura_fox',
    tier: 'normal',
    baseHp: 34,
    scoreValue: 460,
    moves: Object.freeze([
      Object.freeze({ kind: 'attackDebuff', dmg: 8, weak: 1 }),
      Object.freeze({ kind: 'multi', dmg: 5, hits: 2 }),
      Object.freeze({ kind: 'attackDebuff', dmg: 7, vuln: 1 }),
    ]),
  }),
  mirror_golem: Object.freeze({
    id: 'mirror_golem',
    ...EC.mirror_golem,
    sprite: 'mirror_golem',
    tier: 'normal',
    baseHp: 44,
    scoreValue: 520,
    moves: Object.freeze([
      Object.freeze({ kind: 'thorns', block: 10, thorns: 2 }),
      Object.freeze({ kind: 'attack', dmg: 12 }),
      Object.freeze({ kind: 'block', block: 12 }),
    ]),
  }),
  astral_knight: Object.freeze({
    id: 'astral_knight',
    ...EC.astral_knight,
    sprite: 'astral_knight',
    tier: 'elite',
    baseHp: 62,
    scoreValue: 850,
    moves: Object.freeze([
      Object.freeze({ kind: 'attack', dmg: 11 }),
      Object.freeze({ kind: 'buff', strength: 2, block: 10 }),
      Object.freeze({ kind: 'multi', dmg: 7, hits: 2 }),
      Object.freeze({ kind: 'attackDebuff', dmg: 12, vuln: 1 }),
    ]),
  }),
  eclipse_witch: Object.freeze({
    id: 'eclipse_witch',
    ...EC.eclipse_witch,
    sprite: 'eclipse_witch',
    tier: 'elite',
    baseHp: 46,
    scoreValue: 740,
    moves: Object.freeze([
      Object.freeze({ kind: 'debuff', weak: 2, vuln: 1 }),
      Object.freeze({ kind: 'attack', dmg: 11 }),
      Object.freeze({ kind: 'buff', strength: 2, block: 8 }),
      Object.freeze({ kind: 'multi', dmg: 6, hits: 2 }),
    ]),
  }),
  star_sentinel: Object.freeze({
    id: 'star_sentinel',
    ...EC.star_sentinel,
    sprite: 'star_sentinel',
    tier: 'normal',
    baseHp: 56,
    scoreValue: 680,
    moves: Object.freeze([
      Object.freeze({ kind: 'buff', strength: 2, block: 12 }),
      Object.freeze({ kind: 'attack', dmg: 15 }),
      Object.freeze({ kind: 'attackDebuff', dmg: 11, vuln: 2 }),
    ]),
  }),
  eternal_star_dragon: Object.freeze({
    id: 'eternal_star_dragon',
    ...EC.eternal_star_dragon,
    sprite: 'eternal_star_dragon',
    tier: 'boss',
    baseHp: 128,
    scoreValue: 2200,
    moves: Object.freeze([
      Object.freeze({ kind: 'attack', dmg: 14 }),
      Object.freeze({ kind: 'buff', strength: 2, block: 12 }),
      Object.freeze({ kind: 'multi', dmg: 5, hits: 3 }),
      Object.freeze({ kind: 'attackDebuff', dmg: 10, weak: 2, vuln: 1 }),
    ]),
    enragedMoves: Object.freeze([
      Object.freeze({ kind: 'attack', dmg: 19 }),
      Object.freeze({ kind: 'multi', dmg: 5, hits: 4 }),
      Object.freeze({ kind: 'attackDebuff', dmg: 12, vuln: 2, block: 10 }),
    ]),
  }),
});

/** 十层尖塔固定节奏配置（1-3 常规 / 4 精英 / 5 篝火 / 6 中层 / 7 精英 / 8 篝火 / 9 前哨 / 10 首领）。 */
export const FLOORS_1999 = Object.freeze([
  Object.freeze({ floor: 1, kind: 'normal', enemies: Object.freeze(['moon_firefly', 'frost_slime']), hpScale: 0.92 }),
  Object.freeze({ floor: 2, kind: 'normal', enemies: Object.freeze(['frost_slime', 'petal_wisp']), hpScale: 1.0 }),
  Object.freeze({ floor: 3, kind: 'normal', enemies: Object.freeze(['sakura_fox', 'moon_firefly']), hpScale: 1.0 }),
  Object.freeze({ floor: 4, kind: 'elite', enemies: Object.freeze(['astral_knight']), hpScale: 1.0, dropsRelic: true, rareBoost: true }),
  Object.freeze({ floor: 5, kind: 'campfire', enemies: Object.freeze([]) }),
  Object.freeze({ floor: 6, kind: 'normal', enemies: Object.freeze(['mirror_golem', 'petal_wisp']), hpScale: 1.02 }),
  Object.freeze({ floor: 7, kind: 'elite', enemies: Object.freeze(['eclipse_witch', 'sakura_fox']), hpScale: 1.0, dropsRelic: true, rareBoost: true }),
  Object.freeze({ floor: 8, kind: 'campfire', enemies: Object.freeze([]) }),
  Object.freeze({ floor: 9, kind: 'vanguard', enemies: Object.freeze(['star_sentinel', 'frost_slime']), hpScale: 1.05, dropsRelic: true, rareBoost: true }),
  Object.freeze({ floor: 10, kind: 'boss', enemies: Object.freeze(['eternal_star_dragon']), hpScale: 1.0 }),
]);
