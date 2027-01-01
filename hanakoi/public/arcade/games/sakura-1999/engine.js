/**
 * 《夜樱 1999 · 星夜尖塔》纯回合制爬塔卡牌肉鸽引擎（零 DOM、确定性规则、完整十层流程）：
 * - 负责抽牌/洗牌/弃牌/消耗堆、能量与连携、10 件遗物钩子、易伤/虚弱/力量/反甲/灼烧/回响状态；
 * - 敌方意图预演与动态伤害计算、Boss 半血二阶段觉醒、战利品三选一与精英遗物二选一、篝火回血与锻造；
 * - 干净的存档导出/导入快照（战斗中断档复原至当层开战状态，杜绝刷分漏洞）。
 */

import { ARCADE_1999_COPY } from '../../copy/arcade-1999.js';
import {
  CAMPFIRE_FLOORS_1999,
  DRAFT_CARDS_1999,
  ENEMIES_1999,
  FLOORS_1999,
  MAX_FLOOR_1999,
  MODE_CONFIGS_1999,
  RELICS_1999,
  STARTER_DECK_1999,
  findCard1999,
  findRelic1999,
  getCardSpec,
} from './cards.js';

const MAX_HAND_SIZE = 10;
const MAX_SCORE = 500_000;
const SKIP_CARD_BONUS = 250;
const FLAWLESS_BONUS = 200;

function shuffleArray(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export class SpireEngine1999 {
  #uidSeq = 1;

  variant = 'classic';
  cfg = MODE_CONFIGS_1999.classic;
  phase = 'combat'; // 'combat' | 'reward' | 'campfire' | 'victory' | 'gameover'
  floor = 1;

  hp = 70;
  maxHp = 70;
  score = 0;
  kills = 0;
  turns = 1;
  cleared = false;
  phoenixUsed = false;

  deck = [];
  relics = [];

  // 战斗态
  combatTurn = 1;
  energy = 3;
  maxEnergy = 3;
  block = 0;
  strength = 0;
  thorns = 0;
  vulnerable = 0;
  weak = 0;
  echoNext = 0;

  drawPile = [];
  hand = [];
  discardPile = [];
  exhaustPile = [];
  enemies = [];
  selectedTargetUid = '';

  cardsPlayedThisTurn = 0;
  attacksPlayedCombat = 0;
  prismUsedThisTurn = false;
  comboCoreUsedThisTurn = false;
  tookHpDamageThisFloor = false;

  // 当层开战快照（用于战斗中安全存档，避免 SL 刷击杀与分数）
  #floorEntry = null;

  // 战利品态
  rewardDraft = [];
  relicDraft = [];
  cardClaimed = false;
  relicClaimed = false;
  lastBattleRecap = { scoreGain: 0, flawless: false, bloodPetalHeal: 0 };

  #nextUid(prefix) {
    this.#uidSeq += 1;
    return `${prefix}_${this.#uidSeq}`;
  }

  hasRelic(id) {
    return this.relics.includes(id);
  }

  #capScore(raw, cleared = this.cleared) {
    const hpForCap = cleared ? Math.max(0, this.hp) : 0;
    const ceiling = Math.min(
      MAX_SCORE,
      this.floor * 1500 +
        this.kills * 900 +
        (cleared ? 15000 : 0) +
        hpForCap * 120 +
        this.relics.length * 1200 +
        3000,
    );
    return Math.max(0, Math.min(Math.round(raw), ceiling));
  }

  #addScore(basePts) {
    if (basePts <= 0) return 0;
    const scaled = Math.round(basePts * this.cfg.scoreMult);
    const prev = this.score;
    this.score = this.#capScore(prev + scaled, this.cleared);
    return Math.max(0, this.score - prev);
  }

  /** 开启一局全新十层爬塔。 */
  startNewRun(variant = 'classic') {
    this.variant = variant === 'expert' ? 'expert' : 'classic';
    this.cfg = MODE_CONFIGS_1999[this.variant];
    this.floor = 1;
    this.maxHp = this.cfg.startHp;
    this.hp = this.cfg.startHp;
    this.score = 0;
    this.kills = 0;
    this.turns = 1;
    this.cleared = false;
    this.phoenixUsed = false;

    this.deck = STARTER_DECK_1999.map((id) => ({
      uid: this.#nextUid('c'),
      id,
      upgraded: false,
    }));
    this.relics = [];
    this.rewardDraft = [];
    this.relicDraft = [];
    this.cardClaimed = false;
    this.relicClaimed = false;
    this.lastBattleRecap = { scoreGain: 0, flawless: false, bloodPetalHeal: 0 };

    return this.#enterFloor(1, true);
  }

  /** 导出干净的存档快照（供 saves.js 校验与持久化）。 */
  exportSnapshot(durationMs = 0) {
    if (this.phase === 'victory' || this.phase === 'gameover') return null;

    if (this.phase === 'combat') {
      const entry = this.#floorEntry;
      if (!entry) return null;
      // 尚未突破第 1 层且零分零击杀时不落空档
      if (this.floor <= 1 && entry.score === 0 && entry.kills === 0) return null;
      return {
        variant: this.variant,
        floor: this.floor,
        phase: 'combat',
        hp: entry.hp,
        maxHp: this.maxHp,
        score: entry.score,
        kills: entry.kills,
        turns: entry.turns,
        phoenixUsed: entry.phoenixUsed,
        deck: this.deck.map((c) => ({ id: c.id, upgraded: Boolean(c.upgraded) })),
        relics: this.relics.slice(),
        rewardDraft: null,
        relicDraft: null,
        cardClaimed: false,
        relicClaimed: false,
        durationMs: Math.max(0, Math.round(durationMs || 0)),
      };
    }

    return {
      variant: this.variant,
      floor: this.floor,
      phase: this.phase, // 'reward' | 'campfire'
      hp: this.hp,
      maxHp: this.maxHp,
      score: this.score,
      kills: this.kills,
      turns: this.turns,
      phoenixUsed: this.phoenixUsed,
      deck: this.deck.map((c) => ({ id: c.id, upgraded: Boolean(c.upgraded) })),
      relics: this.relics.slice(),
      rewardDraft: this.phase === 'reward' ? this.rewardDraft.slice() : null,
      relicDraft: this.phase === 'reward' ? this.relicDraft.slice() : null,
      cardClaimed: this.phase === 'reward' ? Boolean(this.cardClaimed) : false,
      relicClaimed: this.phase === 'reward' ? Boolean(this.relicClaimed) : false,
      durationMs: Math.max(0, Math.round(durationMs || 0)),
    };
  }

  /** 从已校验的存档快照恢复整局状态。 */
  loadSnapshot(slot) {
    if (!slot || typeof slot !== 'object') return false;
    this.variant = slot.variant === 'expert' ? 'expert' : 'classic';
    this.cfg = MODE_CONFIGS_1999[this.variant];
    this.floor = clamp(Number(slot.floor) || 1, 1, MAX_FLOOR_1999);
    this.maxHp = clamp(Number(slot.maxHp) || this.cfg.startHp, 40, 150);
    this.hp = clamp(Number(slot.hp) || this.maxHp, 1, this.maxHp);
    this.score = Math.max(0, Number(slot.score) || 0);
    this.kills = Math.max(0, Number(slot.kills) || 0);
    this.turns = Math.max(1, Number(slot.turns) || 1);
    this.phoenixUsed = Boolean(slot.phoenixUsed);
    this.cleared = false;

    this.deck = Array.isArray(slot.deck)
      ? slot.deck
          .filter((c) => c && findCard1999(c.id))
          .map((c) => ({
            uid: this.#nextUid('c'),
            id: c.id,
            upgraded: Boolean(c.upgraded),
          }))
      : [];
    if (this.deck.length < 5) return false;

    this.relics = Array.isArray(slot.relics)
      ? [...new Set(slot.relics.filter((id) => Boolean(findRelic1999(id))))]
      : [];

    this.lastBattleRecap = { scoreGain: 0, flawless: false, bloodPetalHeal: 0 };

    if (slot.phase === 'campfire' && CAMPFIRE_FLOORS_1999.includes(this.floor)) {
      this.phase = 'campfire';
      this.enemies = [];
      this.hand = [];
      this.drawPile = [];
      this.discardPile = [];
      this.exhaustPile = [];
      this.rewardDraft = [];
      this.relicDraft = [];
      this.cardClaimed = false;
      this.relicClaimed = false;
      this.#floorEntry = null;
      return true;
    }

    if (slot.phase === 'reward' && this.floor < MAX_FLOOR_1999) {
      this.phase = 'reward';
      this.enemies = [];
      this.hand = [];
      this.drawPile = [];
      this.discardPile = [];
      this.exhaustPile = [];
      this.rewardDraft = Array.isArray(slot.rewardDraft)
        ? slot.rewardDraft.filter((id) => Boolean(findCard1999(id)))
        : [];
      this.relicDraft = Array.isArray(slot.relicDraft)
        ? slot.relicDraft.filter((id) => Boolean(findRelic1999(id)) && !this.relics.includes(id))
        : [];
      this.cardClaimed = Boolean(slot.cardClaimed) || this.rewardDraft.length === 0;
      this.relicClaimed = Boolean(slot.relicClaimed) || this.relicDraft.length === 0;
      this.#floorEntry = null;
      return true;
    }

    // 默认按当层开战状态进入（若当层是篝火则进篝火）
    this.#enterFloor(this.floor, false);
    return true;
  }

  #enterFloor(floorNum, isFirstTurnOfRun = false) {
    const events = [];
    this.floor = clamp(floorNum, 1, MAX_FLOOR_1999);
    const spec = FLOORS_1999[this.floor - 1];

    if (spec.kind === 'campfire') {
      this.phase = 'campfire';
      this.enemies = [];
      this.hand = [];
      this.drawPile = [];
      this.discardPile = [];
      this.exhaustPile = [];
      this.rewardDraft = [];
      this.relicDraft = [];
      this.cardClaimed = false;
      this.relicClaimed = false;
      this.#floorEntry = null;
      return { ok: true, events };
    }

    // 进入战斗层
    this.phase = 'combat';
    this.rewardDraft = [];
    this.relicDraft = [];
    this.cardClaimed = false;
    this.relicClaimed = false;

    // 拍下开战前快照（供安全存档）
    this.#floorEntry = {
      hp: this.hp,
      score: this.score,
      kills: this.kills,
      turns: this.turns,
      phoenixUsed: this.phoenixUsed,
    };

    this.combatTurn = 0;
    this.maxEnergy = this.cfg.baseEnergy;
    this.energy = this.maxEnergy;
    this.block = 0;
    this.strength = 0;
    this.thorns = 0;
    this.vulnerable = 0;
    this.weak = 0;
    this.echoNext = 0;
    this.attacksPlayedCombat = 0;
    this.tookHpDamageThisFloor = false;

    // 生成本层敌影
    this.enemies = spec.enemies.map((enemyId) => {
      const def = ENEMIES_1999[enemyId];
      const maxHp = Math.max(10, Math.round(def.baseHp * (spec.hpScale || 1) * this.cfg.enemyHpMult));
      const enemy = {
        uid: this.#nextUid('e'),
        id: def.id,
        name: def.name,
        title: def.title,
        sprite: def.sprite,
        tier: def.tier,
        hp: maxHp,
        maxHp,
        block: 0,
        strength: 0,
        thorns: 0,
        vulnerable: 0,
        weak: 0,
        burn: 0,
        moveIdx: 0,
        enraged: false,
        dead: false,
        scoreValue: def.scoreValue,
        intent: null,
      };
      enemy.intent = this.#computeNextIntent(enemy);
      return enemy;
    });
    this.selectedTargetUid = this.enemies[0]?.uid || '';

    // 遗物：战斗开始钩子
    if (this.hasRelic('whetstone_charm')) {
      this.strength += 2;
      events.push({ type: 'relic_proc', relicId: 'whetstone_charm', text: ARCADE_1999_COPY.floats.relicWhetstone });
    }

    // 洗入整套牌组
    this.drawPile = shuffleArray(this.deck.map((c) => ({ ...c })));
    this.hand = [];
    this.discardPile = [];
    this.exhaustPile = [];

    const turnEvents = this.#beginPlayerTurn(isFirstTurnOfRun);
    events.push(...turnEvents);
    return { ok: true, events };
  }

  #computeNextIntent(enemy) {
    const def = ENEMIES_1999[enemy.id];
    const pool = enemy.enraged && def.enragedMoves ? def.enragedMoves : def.moves;
    const raw = pool[enemy.moveIdx % pool.length];
    const scaledDmg =
      raw.dmg != null ? Math.max(1, Math.round(raw.dmg * this.cfg.enemyDmgMult)) : null;
    return {
      ...raw,
      baseDmg: scaledDmg,
    };
  }

  /** 计算敌方当前意图对玩家造成的单发预计伤害（含力量、虚弱、玩家易伤）。 */
  previewEnemyDamage(enemy) {
    if (!enemy || enemy.dead || !enemy.intent || enemy.intent.baseDmg == null) return 0;
    let dmg = enemy.intent.baseDmg + (enemy.strength || 0);
    if (enemy.weak > 0) dmg = Math.floor(dmg * 0.75);
    if (this.vulnerable > 0) dmg = Math.floor(dmg * 1.5);
    return Math.max(0, dmg);
  }

  /** 格式化敌方当前意图的图标、标签、动作播报与悬浮说明（供 UI 直接消费）。 */
  getEnemyIntentInfo(enemy) {
    const c = ARCADE_1999_COPY;
    const intent = enemy?.intent;
    if (!intent) return { kind: 'block', icon: '🛡', label: '…', tip: '', actionText: c.enemyActions.fallback() };

    const dmg = this.previewEnemyDamage(enemy);
    const debuffParts = [];
    if (intent.weak) debuffParts.push(c.debuffWeakLayers(intent.weak));
    if (intent.vuln) debuffParts.push(c.debuffVulnLayers(intent.vuln));
    const debuffText = debuffParts.join(c.debuffJoiner) || c.debuffGeneric;

    switch (intent.kind) {
      case 'attack':
        return { kind: 'attack', icon: '⚔', ...c.intents.attack(dmg), actionText: c.enemyActions.attack(dmg) };
      case 'multi':
        return {
          kind: 'attack',
          icon: '⚔',
          ...c.intents.multi(dmg, intent.hits || 2),
          actionText: c.enemyActions.multi(dmg, intent.hits || 2),
        };
      case 'attackDebuff':
        return {
          kind: 'attack',
          icon: '⚔',
          ...c.intents.attackDebuff(dmg, debuffText),
          actionText: c.enemyActions.attackDebuff(dmg, debuffText),
        };
      case 'block':
        return {
          kind: 'block',
          icon: '🛡',
          ...c.intents.block(intent.block || 0),
          actionText: c.enemyActions.block(intent.block || 0),
        };
      case 'buff':
        return {
          kind: 'buff',
          icon: '✦',
          ...c.intents.buff(intent.strength || 0, intent.block || 0),
          actionText: c.enemyActions.buff(intent.strength || 0, intent.block || 0),
        };
      case 'debuff':
        return {
          kind: 'debuff',
          icon: '☣',
          ...c.intents.debuff(debuffText),
          actionText: c.enemyActions.debuff(debuffText),
        };
      case 'thorns':
        return {
          kind: 'block',
          icon: '🛡',
          ...c.intents.thorns(intent.block || 0, intent.thorns || 0),
          actionText: c.enemyActions.thorns(intent.block || 0, intent.thorns || 0),
        };
      default:
        return { kind: 'block', icon: '✦', ...c.intentFallback, actionText: c.enemyActions.fallback() };
    }
  }

  /** 计算手牌对当前选定目标的动态预估单发伤害（含力量、连击、虚弱、敌方易伤）。 */
  previewCardDamage(cardInstance, targetEnemy = null) {
    const def = findCard1999(cardInstance?.id);
    if (!def || def.type !== 'attack') return null;
    const s = getCardSpec(def, cardInstance.upgraded);
    if (!s) return null;

    let base = 0;
    if (s.dmgFromBlock) {
      base = this.block;
    } else if (s.dmg != null) {
      base = s.dmg;
      if (s.comboBonusDmg && this.cardsPlayedThisTurn >= (s.comboBonusMin || 2)) {
        base += s.comboBonusDmg;
      }
      if (s.dmgPerPlayed) {
        base += this.cardsPlayedThisTurn * s.dmgPerPlayed;
      }
    } else {
      return null;
    }

    const strMult = s.strMult || 1;
    let dmg = base + this.strength * strMult;
    if (this.weak > 0) dmg = Math.floor(dmg * 0.75);

    const refEnemy =
      def.target === 'enemy' ? targetEnemy || this.getSelectedEnemy() : targetEnemy || this.getLivingEnemies()[0];
    if (refEnemy && !refEnemy.dead && refEnemy.vulnerable > 0) {
      dmg = Math.floor(dmg * 1.5);
    }

    const finalDmg = Math.max(0, dmg);
    const baseline = s.dmgFromBlock ? this.block : s.dmg;
    const mod = finalDmg > baseline ? 'up' : finalDmg < baseline ? 'down' : 'normal';
    return { dmg: finalDmg, hits: s.hits || 1, mod };
  }

  getLivingEnemies() {
    return this.enemies.filter((e) => !e.dead);
  }

  getSelectedEnemy() {
    const living = this.getLivingEnemies();
    if (living.length === 0) return null;
    const found = living.find((e) => e.uid === this.selectedTargetUid);
    if (found) return found;
    this.selectedTargetUid = living[0].uid;
    return living[0];
  }

  selectTarget(enemyUid) {
    const target = this.enemies.find((e) => e.uid === enemyUid && !e.dead);
    if (!target) return false;
    this.selectedTargetUid = target.uid;
    return true;
  }

  #beginPlayerTurn(isRunStart = false) {
    const events = [];
    this.combatTurn += 1;
    if (!isRunStart) {
      this.turns = Math.min(300, this.turns + 1);
    }
    this.block = 0;
    this.energy = this.maxEnergy;
    this.echoNext = 0;
    this.cardsPlayedThisTurn = 0;
    this.prismUsedThisTurn = false;
    this.comboCoreUsedThisTurn = false;

    // 遗物：夜樱吊坠（首回合 +1 星能）
    if (this.combatTurn === 1 && this.hasRelic('sakura_pendant')) {
      this.energy += 1;
      events.push({ type: 'relic_proc', relicId: 'sakura_pendant', text: ARCADE_1999_COPY.floats.relicPendant });
    }

    // 遗物：月华古镜（每回合 +4 格挡）
    if (this.hasRelic('moon_mirror')) {
      this.block += 4;
      events.push({ type: 'player_block', amount: 4 });
      events.push({ type: 'relic_proc', relicId: 'moon_mirror', text: ARCADE_1999_COPY.floats.relicMoonMirror });
    }

    const drawCount = this.cfg.baseDraw + (this.hasRelic('feather_fan') ? 1 : 0);
    this.#drawCards(drawCount);
    return events;
  }

  #drawCards(count) {
    let drawn = 0;
    for (let i = 0; i < count; i += 1) {
      if (this.hand.length >= MAX_HAND_SIZE) break;
      if (this.drawPile.length === 0) {
        if (this.discardPile.length === 0) break;
        this.drawPile = shuffleArray(this.discardPile);
        this.discardPile = [];
      }
      const next = this.drawPile.pop();
      if (next) {
        this.hand.push(next);
        drawn += 1;
      }
    }
    return drawn;
  }

  canPlayHandIndex(handIdx) {
    if (this.phase !== 'combat') return false;
    const card = this.hand[handIdx];
    if (!card) return false;
    const spec = getCardSpec(card.id, card.upgraded);
    if (!spec) return false;
    return this.energy >= spec.cost;
  }

  /** 打出一张手牌（索引 0..hand.length-1，可选显式指定目标 enemyUid 供拖拽释放）。 */
  playCard(handIdx, targetUid = null) {
    if (this.phase !== 'combat') return { ok: false, reason: 'not_combat', events: [] };
    const card = this.hand[handIdx];
    if (!card) return { ok: false, reason: 'missing', events: [] };
    const def = findCard1999(card.id);
    const spec = getCardSpec(def, card.upgraded);
    if (!def || !spec) return { ok: false, reason: 'invalid', events: [] };

    if (this.energy < spec.cost) {
      return {
        ok: false,
        reason: 'energy',
        events: [{ type: 'banner', tone: 'warn', text: ARCADE_1999_COPY.bannerNeedEnergy }],
      };
    }

    if (targetUid && def.target === 'enemy') {
      this.selectTarget(targetUid);
    }

    const events = [];
    this.energy -= spec.cost;
    this.hand.splice(handIdx, 1);

    const playedBeforeThis = this.cardsPlayedThisTurn;
    this.cardsPlayedThisTurn += 1;

    // 判断是否触发星轨回响（不递归回响自身）
    let executions = 1;
    if (!spec.echo && this.echoNext > 0) {
      this.echoNext -= 1;
      executions = 2;
    }

    events.push({ type: 'card_play', cardId: def.id, cardType: def.type, isEcho: executions > 1 });

    // 执行卡牌效果（若触发回响则连续结算两次）
    for (let exec = 0; exec < executions; exec += 1) {
      if (exec === 1) {
        events.push({
          type: 'banner',
          tone: 'accent',
          text: ARCADE_1999_COPY.bannerEchoTriggered(def.name),
        });
      }
      this.#resolveCardEffects(def, spec, playedBeforeThis, events);
      if (this.getLivingEnemies().length === 0 || this.hp <= 0) break;
    }

    // 结算去向：能力牌与消耗牌进消耗堆，其余进弃牌堆
    if (def.type === 'power' || def.exhaust) {
      this.exhaustPile.push(card);
    } else {
      this.discardPile.push(card);
    }

    // 遗物：连携星核（单回合第 4 张牌 +1 星能）
    if (
      this.hasRelic('combo_core') &&
      !this.comboCoreUsedThisTurn &&
      this.cardsPlayedThisTurn >= 4 &&
      this.getLivingEnemies().length > 0 &&
      this.hp > 0
    ) {
      this.comboCoreUsedThisTurn = true;
      this.energy += 1;
      events.push({ type: 'relic_proc', relicId: 'combo_core', text: ARCADE_1999_COPY.floats.relicComboCore });
      events.push({ type: 'banner', tone: 'accent', text: ARCADE_1999_COPY.bannerComboCore });
    }

    // 遗物：哈基米铃铛（每打出 3 张攻击牌，哈基米扑击追加 4 伤）
    if (def.type === 'attack' && this.hp > 0) {
      this.attacksPlayedCombat += 1;
      if (this.hasRelic('hakimi_bell') && this.attacksPlayedCombat % 3 === 0) {
        const living = this.getLivingEnemies();
        if (living.length > 0) {
          const pick = living[Math.floor(Math.random() * living.length)];
          events.push({ type: 'relic_proc', relicId: 'hakimi_bell', text: ARCADE_1999_COPY.floats.relicHakimiBell });
          events.push({ type: 'banner', tone: 'secondary', text: ARCADE_1999_COPY.bannerHakimiBell });
          this.#dealDamageToEnemy(pick, 4, { source: 'hakimi', events, triggerThorns: false });
        }
      }
    }

    // 检查是否全灭敌影或玩家阵亡
    if (this.hp <= 0) {
      this.#finishGameOver(events);
      return { ok: true, events };
    }
    if (this.getLivingEnemies().length === 0) {
      this.#finishCombatVictory(events);
      return { ok: true, events };
    }

    // 确保主目标依然存活
    this.getSelectedEnemy();
    return { ok: true, events };
  }

  #resolveCardEffects(def, spec, playedBeforeThis, events) {
    // 1. 伤害结算
    if (spec.dmgFromBlock || spec.dmg != null) {
      let rawBase = 0;
      if (spec.dmgFromBlock) {
        rawBase = this.block;
      } else {
        rawBase = spec.dmg;
        if (spec.comboBonusDmg && playedBeforeThis >= (spec.comboBonusMin || 2)) {
          rawBase += spec.comboBonusDmg;
        }
        if (spec.dmgPerPlayed) {
          rawBase += playedBeforeThis * spec.dmgPerPlayed;
        }
      }

      const strMult = spec.strMult || 1;
      const hits = spec.hits || 1;

      if (def.target === 'all') {
        for (let h = 0; h < hits; h += 1) {
          for (const enemy of this.getLivingEnemies()) {
            const perHit = this.#calcPlayerAttackDamage(rawBase, strMult, enemy);
            const res = this.#dealDamageToEnemy(enemy, perHit, {
              source: def.id === 'hakimi_pounce' ? 'hakimi' : 'player',
              events,
              triggerThorns: true,
            });
            if (res.killed && spec.onKillHeal) {
              this.#applyOnKillBonus(spec, events);
            }
            if (this.hp <= 0) return;
          }
        }
      } else {
        for (let h = 0; h < hits; h += 1) {
          const target = this.getSelectedEnemy();
          if (!target) break;
          const perHit = this.#calcPlayerAttackDamage(rawBase, strMult, target);
          const res = this.#dealDamageToEnemy(target, perHit, {
            source: def.id === 'hakimi_pounce' ? 'hakimi' : 'player',
            events,
            triggerThorns: true,
          });
          if (res.killed && spec.onKillHeal) {
            this.#applyOnKillBonus(spec, events);
          }
          if (this.hp <= 0) return;
        }
      }
    }

    // 2. 格挡
    if (spec.block) {
      this.block += spec.block;
      events.push({ type: 'player_block', amount: spec.block });
    }

    // 3. 治疗
    if (spec.heal) {
      const healed = this.#healPlayer(spec.heal);
      if (healed > 0) events.push({ type: 'player_heal', amount: healed, source: 'card' });
    }

    // 4. 力量 / 反甲 / 回响 / 星能
    const f = ARCADE_1999_COPY.floats;
    if (spec.strength) {
      this.strength += spec.strength;
      events.push({ type: 'player_buff', text: f.strengthGain(spec.strength) });
    }
    if (spec.thorns) {
      this.thorns += spec.thorns;
      events.push({ type: 'player_buff', text: f.thornsGain(spec.thorns) });
    }
    if (spec.echo) {
      this.echoNext += spec.echo;
      events.push({ type: 'player_buff', text: f.echoReady });
    }
    if (spec.energy) {
      this.energy += spec.energy;
      events.push({ type: 'player_buff', text: f.energyGain(spec.energy) });
    }

    // 5. 对敌方施加易伤 / 虚弱 / 灼烧
    if (spec.vuln || spec.weak || spec.burn) {
      const targets =
        def.target === 'all' ? this.getLivingEnemies() : [this.getSelectedEnemy()].filter(Boolean);
      let prismTriggeredNow = false;
      const canPrism = this.hasRelic('star_prism') && !this.prismUsedThisTurn;

      for (const enemy of targets) {
        if (enemy.dead) continue;
        if (spec.vuln) {
          const extra = canPrism && !prismTriggeredNow ? 1 : 0;
          if (extra) prismTriggeredNow = true;
          enemy.vulnerable += spec.vuln + extra;
          events.push({ type: 'enemy_debuff', stat: 'vuln', enemyUid: enemy.uid, text: f.vulnGain(spec.vuln + extra) });
        }
        if (spec.weak) {
          const extra = canPrism && !prismTriggeredNow ? 1 : 0;
          if (extra) prismTriggeredNow = true;
          enemy.weak += spec.weak + extra;
          events.push({ type: 'enemy_debuff', stat: 'weak', enemyUid: enemy.uid, text: f.weakGain(spec.weak + extra) });
        }
        if (spec.burn) {
          enemy.burn += spec.burn;
          events.push({ type: 'enemy_debuff', stat: 'burn', enemyUid: enemy.uid, text: f.burnGain(spec.burn) });
        }
      }
      if (prismTriggeredNow) {
        this.prismUsedThisTurn = true;
        events.push({ type: 'relic_proc', relicId: 'star_prism', text: f.relicStarPrism });
      }
    }

    // 6. 抽牌
    if (spec.draw) {
      this.#drawCards(spec.draw);
    }
  }

  #applyOnKillBonus(spec, events) {
    const healed = this.#healPlayer(spec.onKillHeal || 0);
    const eGain = spec.onKillEnergy || 1;
    this.energy += eGain;
    if (healed > 0) events.push({ type: 'player_heal', amount: healed, source: 'reap' });
    events.push({ type: 'banner', tone: 'primary', text: ARCADE_1999_COPY.bannerReapBonus(spec.onKillHeal) });
  }

  #calcPlayerAttackDamage(rawBase, strMult, enemy) {
    let dmg = rawBase + this.strength * strMult;
    if (this.weak > 0) dmg = Math.floor(dmg * 0.75);
    if (enemy && enemy.vulnerable > 0) dmg = Math.floor(dmg * 1.5);
    return Math.max(0, dmg);
  }

  #dealDamageToEnemy(enemy, amount, { source = 'player', events = [], triggerThorns = false, ignoreBlock = false } = {}) {
    if (!enemy || enemy.dead) return { dmg: 0, killed: false };
    let remaining = Math.max(0, amount);
    let blocked = 0;

    if (!ignoreBlock && enemy.block > 0 && remaining > 0) {
      blocked = Math.min(enemy.block, remaining);
      enemy.block -= blocked;
      remaining -= blocked;
    }

    if (remaining > 0) {
      enemy.hp = Math.max(0, enemy.hp - remaining);
    }

    const killed = enemy.hp <= 0;
    events.push({
      type: 'enemy_hit',
      enemyUid: enemy.uid,
      dmg: remaining,
      blocked,
      killed,
      isCrit: enemy.vulnerable > 0 && source === 'player',
      source,
    });

    if (killed) {
      enemy.dead = true;
      this.kills = Math.min(30, this.kills + 1);
      this.#addScore(enemy.scoreValue || 320);
    } else if (
      enemy.id === 'eternal_star_dragon' &&
      !enemy.enraged &&
      enemy.hp <= Math.ceil(enemy.maxHp * 0.5)
    ) {
      // 终局首领半血二阶段咆哮！
      enemy.enraged = true;
      enemy.strength += 3;
      enemy.block += 14;
      enemy.moveIdx = 0;
      enemy.intent = this.#computeNextIntent(enemy);
      events.push({ type: 'boss_phase2', enemyUid: enemy.uid });
      events.push({ type: 'banner', tone: 'danger', text: ARCADE_1999_COPY.bannerBossPhase2 });
    }

    // 若敌方带反甲（如星镜石偶）且受到直接攻击
    if (triggerThorns && !killed && enemy.thorns > 0 && source === 'player') {
      this.#damagePlayer(enemy.thorns, enemy.uid, events);
    }

    return { dmg: remaining, killed };
  }

  #damagePlayer(rawAmount, enemyUid, events) {
    let remaining = Math.max(0, rawAmount);
    let blocked = 0;
    if (this.block > 0 && remaining > 0) {
      blocked = Math.min(this.block, remaining);
      this.block -= blocked;
      remaining -= blocked;
    }

    // 遗物：苍穹龙鳞（单次未格挡伤害 > 10 减免 3 点）
    if (remaining > 10 && this.hasRelic('dragon_scale')) {
      remaining = Math.max(0, remaining - 3);
      events.push({ type: 'relic_proc', relicId: 'dragon_scale', text: ARCADE_1999_COPY.floats.relicDragonScale });
    }

    if (remaining > 0) {
      this.hp = Math.max(0, this.hp - remaining);
      this.tookHpDamageThisFloor = true;
    }

    events.push({ type: 'player_hit', dmg: remaining, blocked, enemyUid });

    // 遗物：不死樱烬（每局首次濒死回 20 血）
    if (this.hp <= 0 && this.hasRelic('phoenix_ember') && !this.phoenixUsed) {
      this.phoenixUsed = true;
      this.hp = Math.min(this.maxHp, 20);
      events.push({ type: 'relic_proc', relicId: 'phoenix_ember', text: ARCADE_1999_COPY.floats.relicPhoenix });
      events.push({ type: 'player_heal', amount: this.hp, source: 'phoenix' });
      events.push({ type: 'banner', tone: 'warn', text: ARCADE_1999_COPY.bannerPhoenix });
    }
  }

  #healPlayer(amount) {
    const gain = Math.max(0, Math.round(amount));
    if (gain <= 0) return 0;
    const prev = this.hp;
    this.hp = Math.min(this.maxHp, prev + gain);
    return this.hp - prev;
  }

  /** 进入敌方回合：弃掉当前手牌、衰减玩家自身状态，并返回本轮依次行动的存活敌影 UID 列表。 */
  beginEnemyTurn() {
    if (this.phase !== 'combat') return { ok: false, enemyUids: [], events: [] };
    const events = [];

    while (this.hand.length > 0) {
      this.discardPile.push(this.hand.pop());
    }
    if (this.vulnerable > 0) this.vulnerable -= 1;
    if (this.weak > 0) this.weak -= 1;
    this.echoNext = 0;

    return {
      ok: true,
      enemyUids: this.getLivingEnemies().map((e) => e.uid),
      events,
    };
  }

  /** 单名敌影回合开始：清除旧护盾并触发灼烧（无视护盾）。 */
  stepEnemyStart(enemyUid) {
    const events = [];
    const enemy = this.enemies.find((e) => e.uid === enemyUid && !e.dead);
    if (!enemy || this.phase !== 'combat') {
      return { ok: false, hadBurn: false, burnDmg: 0, killed: false, combatEnded: this.phase !== 'combat', events };
    }

    enemy.block = 0;
    if (enemy.burn > 0) {
      const burnDmg = enemy.burn;
      enemy.burn = Math.max(0, enemy.burn - 1);
      const res = this.#dealDamageToEnemy(enemy, burnDmg, {
        source: 'burn',
        events,
        ignoreBlock: true,
      });
      if (res.killed && this.getLivingEnemies().length === 0) {
        this.#finishCombatVictory(events);
        return { ok: true, hadBurn: true, burnDmg, killed: true, combatEnded: true, events };
      }
      return { ok: true, hadBurn: true, burnDmg, killed: res.killed, combatEnded: false, events };
    }

    return { ok: true, hadBurn: false, burnDmg: 0, killed: false, combatEnded: false, events };
  }

  /** 单名敌影执行护盾 / 力量强化 / 反甲壁垒部分。 */
  stepEnemyBuffs(enemyUid) {
    const events = [];
    const enemy = this.enemies.find((e) => e.uid === enemyUid && !e.dead);
    const intent = enemy?.intent;
    if (!enemy || !intent || this.phase !== 'combat') return { ok: false, acted: false, events };

    const f = ARCADE_1999_COPY.floats;
    let acted = false;
    if (intent.block) {
      enemy.block += intent.block;
      events.push({ type: 'enemy_buff', enemyUid: enemy.uid, stat: 'block', text: f.blockGain(intent.block) });
      acted = true;
    }
    if (intent.strength) {
      enemy.strength += intent.strength;
      events.push({ type: 'enemy_buff', enemyUid: enemy.uid, stat: 'strength', text: f.strengthGain(intent.strength) });
      acted = true;
    }
    if (intent.thorns) {
      enemy.thorns += intent.thorns;
      events.push({ type: 'enemy_buff', enemyUid: enemy.uid, stat: 'thorns', text: f.thornsGain(intent.thorns) });
      acted = true;
    }
    return { ok: true, acted, events };
  }

  /** 单名敌影执行单次攻击打击（支持多段连击逐击调用，含玩家反甲反击与濒死检测）。 */
  stepEnemyHit(enemyUid) {
    const events = [];
    const enemy = this.enemies.find((e) => e.uid === enemyUid && !e.dead);
    const intent = enemy?.intent;
    if (!enemy || !intent || intent.baseDmg == null || this.phase !== 'combat' || this.hp <= 0) {
      return { ok: false, combatEnded: this.phase !== 'combat', enemyDied: !enemy || enemy.dead, events };
    }

    const dmg = this.previewEnemyDamage(enemy);
    this.#damagePlayer(dmg, enemy.uid, events);

    if (this.hp > 0 && this.thorns > 0 && !enemy.dead) {
      this.#dealDamageToEnemy(enemy, this.thorns, {
        source: 'thorns',
        events,
        triggerThorns: false,
      });
    }

    if (this.hp <= 0) {
      this.#finishGameOver(events);
      return { ok: true, combatEnded: true, enemyDied: enemy.dead, events };
    }
    if (this.getLivingEnemies().length === 0) {
      this.#finishCombatVictory(events);
      return { ok: true, combatEnded: true, enemyDied: true, events };
    }
    return { ok: true, combatEnded: false, enemyDied: enemy.dead, events };
  }

  /** 单名敌影施加虚弱 / 易伤等负面状态。 */
  stepEnemyDebuffs(enemyUid) {
    const events = [];
    const enemy = this.enemies.find((e) => e.uid === enemyUid && !e.dead);
    const intent = enemy?.intent;
    if (!enemy || !intent || this.phase !== 'combat' || this.hp <= 0) {
      return { ok: false, acted: false, events };
    }

    const f = ARCADE_1999_COPY.floats;
    let acted = false;
    if (intent.weak) {
      this.weak += intent.weak;
      events.push({ type: 'player_buff', text: f.weakGain(intent.weak), isDebuff: true });
      acted = true;
    }
    if (intent.vuln) {
      this.vulnerable += intent.vuln;
      events.push({ type: 'player_buff', text: f.vulnGain(intent.vuln), isDebuff: true });
      acted = true;
    }
    return { ok: true, acted, events };
  }

  /** 单名敌影行动结束：衰减其易伤/虚弱并切换到下一回合意图。 */
  finishEnemyAction(enemyUid) {
    const enemy = this.enemies.find((e) => e.uid === enemyUid && !e.dead);
    if (!enemy) return { ok: false };
    if (enemy.vulnerable > 0) enemy.vulnerable -= 1;
    if (enemy.weak > 0) enemy.weak -= 1;
    enemy.moveIdx += 1;
    enemy.intent = this.#computeNextIntent(enemy);
    return { ok: true };
  }

  /** 全部敌影行动完毕：校验胜负并开启玩家下一回合。 */
  finishEnemyTurn() {
    const events = [];
    if (this.phase !== 'combat') return { ok: true, combatEnded: true, events };

    if (this.hp <= 0) {
      this.#finishGameOver(events);
      return { ok: true, combatEnded: true, events };
    }
    if (this.getLivingEnemies().length === 0) {
      this.#finishCombatVictory(events);
      return { ok: true, combatEnded: true, events };
    }

    const nextEvents = this.#beginPlayerTurn(false);
    events.push(...nextEvents);
    this.getSelectedEnemy();
    return { ok: true, combatEnded: false, events };
  }

  /** 一次性同步结算整个敌方回合（等价于逐帧编排完整走完，供单元测试与快捷逻辑复用）。 */
  endTurn() {
    const start = this.beginEnemyTurn();
    if (!start.ok) return { ok: false, events: [] };
    const events = [...start.events];

    for (const uid of start.enemyUids) {
      if (this.phase !== 'combat' || this.hp <= 0) break;
      const burnRes = this.stepEnemyStart(uid);
      events.push(...burnRes.events);
      if (burnRes.combatEnded) return { ok: true, events };
      if (burnRes.killed) continue;

      const enemy = this.enemies.find((e) => e.uid === uid && !e.dead);
      const intent = enemy?.intent;
      if (intent) {
        const buffRes = this.stepEnemyBuffs(uid);
        events.push(...buffRes.events);

        if (intent.baseDmg != null) {
          const hits = intent.hits || 1;
          for (let h = 0; h < hits; h += 1) {
            const hitRes = this.stepEnemyHit(uid);
            events.push(...hitRes.events);
            if (hitRes.combatEnded) return { ok: true, events };
            if (hitRes.enemyDied) break;
          }
        }

        const debuffRes = this.stepEnemyDebuffs(uid);
        events.push(...debuffRes.events);
      }
      this.finishEnemyAction(uid);
    }

    const endRes = this.finishEnemyTurn();
    events.push(...endRes.events);
    return { ok: true, events };
  }

  #finishCombatVictory(events) {
    const spec = FLOORS_1999[this.floor - 1];
    const flawless = !this.tookHpDamageThisFloor;
    const floorBonus = this.floor * 260 + (flawless ? FLAWLESS_BONUS : 0);
    const gained = this.#addScore(floorBonus);

    // 遗物：绯樱露瓣（胜后回 8 血）
    let bloodPetalHeal = 0;
    if (this.hasRelic('blood_petal')) {
      bloodPetalHeal = this.#healPlayer(8);
      if (bloodPetalHeal > 0) {
        events.push({ type: 'relic_proc', relicId: 'blood_petal', text: ARCADE_1999_COPY.floats.relicBloodPetal(bloodPetalHeal) });
      }
    }

    this.lastBattleRecap = { scoreGain: gained, flawless, bloodPetalHeal };

    // 第 10 层首领击败 → 全塔通关！
    if (this.floor >= MAX_FLOOR_1999) {
      this.cleared = true;
      const clearPts = this.cfg.clearBonus + this.hp * 60 + this.relics.length * 400;
      this.#addScore(clearPts);
      this.phase = 'victory';
      this.#floorEntry = null;
      events.push({ type: 'victory' });
      return;
    }

    // 生成战利品：3 张不重复卡牌 +（精英/前哨层）2 件未持有遗物
    this.phase = 'reward';
    this.#floorEntry = null;
    this.rewardDraft = this.#rollCardDraft(Boolean(spec.rareBoost));
    this.relicDraft = spec.dropsRelic ? this.#rollRelicDraft() : [];
    this.cardClaimed = false;
    this.relicClaimed = this.relicDraft.length === 0;
    events.push({ type: 'floor_clear', floor: this.floor });
  }

  #finishGameOver(events) {
    this.hp = 0;
    this.cleared = false;
    this.phase = 'gameover';
    this.#floorEntry = null;
    // 确保战败时分数不超 0 HP 上限
    this.score = this.#capScore(this.score, false);
    events.push({ type: 'gameover' });
  }

  #rollCardDraft(rareBoost = false) {
    const ownedCounts = new Map();
    for (const c of this.deck) {
      ownedCounts.set(c.id, (ownedCounts.get(c.id) || 0) + 1);
    }

    const pool = DRAFT_CARDS_1999.slice();
    const chosen = [];
    const pickedIds = new Set();

    const weightOf = (card) => {
      let w =
        card.rarity === 'rare'
          ? rareBoost
            ? 2.2
            : 0.72 + this.floor * 0.08
          : card.rarity === 'uncommon'
            ? rareBoost
              ? 1.35
              : 1.08
            : rareBoost
              ? 0.6
              : 1.15;
      const owned = ownedCounts.get(card.id) || 0;
      if (owned >= 2) w *= 0.45;
      return w;
    };

    for (let slot = 0; slot < 3; slot += 1) {
      const candidates = pool.filter((c) => !pickedIds.has(c.id));
      if (candidates.length === 0) break;
      // 精英/前哨第 1 槽位保底稀有/星辉牌
      const filtered =
        rareBoost && slot === 0
          ? candidates.filter((c) => c.rarity === 'rare')
          : candidates;
      const active = filtered.length > 0 ? filtered : candidates;
      let total = 0;
      for (const c of active) total += weightOf(c);
      let roll = Math.random() * total;
      let pick = active[active.length - 1];
      for (const c of active) {
        roll -= weightOf(c);
        if (roll <= 0) {
          pick = c;
          break;
        }
      }
      pickedIds.add(pick.id);
      chosen.push(pick.id);
    }
    return chosen;
  }

  #rollRelicDraft() {
    const unowned = RELICS_1999.filter((r) => !this.relics.includes(r.id));
    return shuffleArray(unowned)
      .slice(0, 2)
      .map((r) => r.id);
  }

  /** 战利品：选择 1 件星灵遗物。 */
  pickRewardRelic(relicId) {
    if (this.phase !== 'reward' || this.relicClaimed) return { ok: false, events: [] };
    if (!this.relicDraft.includes(relicId) || !findRelic1999(relicId)) {
      return { ok: false, events: [] };
    }
    if (!this.relics.includes(relicId)) {
      this.relics.push(relicId);
    }
    this.relicClaimed = true;
    const events = [{ type: 'relic_pick', relicId }];
    if (this.cardClaimed) {
      return this.#advanceToNextFloor(events);
    }
    return { ok: true, events };
  }

  /** 战利品：选择 1 张卡牌收入牌组。 */
  pickRewardCard(cardId) {
    if (this.phase !== 'reward' || this.cardClaimed) return { ok: false, events: [] };
    if (!this.rewardDraft.includes(cardId) || !findCard1999(cardId)) {
      return { ok: false, events: [] };
    }
    if (this.deck.length < 60) {
      this.deck.push({ uid: this.#nextUid('c'), id: cardId, upgraded: false });
    }
    this.cardClaimed = true;
    const events = [{ type: 'card_pick', cardId }];
    if (this.relicClaimed) {
      return this.#advanceToNextFloor(events);
    }
    return { ok: true, events };
  }

  /** 战利品：跳过选牌，获得星辉加分。 */
  skipRewardCard() {
    if (this.phase !== 'reward' || this.cardClaimed) return { ok: false, events: [] };
    this.cardClaimed = true;
    this.#addScore(SKIP_CARD_BONUS);
    const events = [{ type: 'card_skip' }];
    if (this.relicClaimed) {
      return this.#advanceToNextFloor(events);
    }
    return { ok: true, events };
  }

  proceedAfterReward() {
    if (this.phase !== 'reward') return { ok: false, events: [] };
    if (!this.relicClaimed || !this.cardClaimed) return { ok: false, events: [] };
    return this.#advanceToNextFloor([]);
  }

  #advanceToNextFloor(prevEvents = []) {
    const res = this.#enterFloor(this.floor + 1, false);
    return { ok: res.ok, events: [...prevEvents, ...res.events] };
  }

  /** 篝火：小憩回血 +35% Max HP。 */
  campfireRest() {
    if (this.phase !== 'campfire') return { ok: false, events: [] };
    const healAmount = Math.round(this.maxHp * 0.35);
    const healed = this.#healPlayer(healAmount);
    const events = [{ type: 'campfire_rest', amount: healed }];
    const next = this.#enterFloor(this.floor + 1, false);
    return { ok: true, events: [...events, ...next.events] };
  }

  /** 篝火：锻造牌组中指定卡牌为 + 强化版。 */
  campfireUpgrade(cardUid) {
    if (this.phase !== 'campfire') return { ok: false, events: [] };
    const card = this.deck.find((c) => c.uid === cardUid && !c.upgraded);
    if (!card) return { ok: false, events: [] };
    card.upgraded = true;
    const events = [{ type: 'campfire_smith', cardId: card.id }];
    const next = this.#enterFloor(this.floor + 1, false);
    return { ok: true, events: [...events, ...next.events] };
  }

  getUpgradableDeckCards() {
    return this.deck.filter((c) => !c.upgraded);
  }
}
