/**
 * 《夜樱 1999 · 星夜尖塔》十层肉鸽构筑卡牌游戏插件：<yukilog-game-1999>
 * - 全屏夜樱石桥沉浸剧场舞台 + 底部弧形扇面高辨识度实体手牌；
 * - 真正杀戮尖塔式拖拽出牌（单体攻击拉出红色贝塞尔瞄准箭头直指敌影，自身/群攻跟手拖放）+ 兼顾短按与 1–9 快捷键；
 * - 双模式独立进度存档（标准十层 / 深渊进阶），绝不拦截 Escape 键（仅在拖拽中取消拖拽）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_1999_COPY } from '../../copy/arcade-1999.js';
import {
  clearGameSaveSlot, getGameMuted, getGameSaveSlot, getLastVariant,
  setGameMuted, setGameSaveSlot, setLastVariant, validateGameSlot,
} from '../../saves.js';
import { SynthAudio1999 } from './audio.js';
import {
  FLOORS_1999, MAX_FLOOR_1999, findCard1999, findRelic1999, formatCardDesc, getCardSpec,
} from './cards.js';
import { createSpireDragController } from './drag-controller.js';
import { SpireEngine1999 } from './engine.js';
import { renderCampfireSvg, renderCardIconSvg, renderEnemySvg, renderRelicSvg } from './sprites.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-1999.css', import.meta.url));

const formatNum = (v) => Number(v || 0).toLocaleString('en-US');
const getModeMeta = (v) => ARCADE_1999_COPY.modes.find((m) => m.value === v) || ARCADE_1999_COPY.modes[0];

function renderStatuses(entity, isPlayer = false) {
  const s = ARCADE_1999_COPY.statuses;
  const items = [];
  if (entity.strength > 0) items.push({ cls: 'is-str', label: `${s.strength.name} +${entity.strength}`, tip: s.strength.tip(entity.strength) });
  if (entity.thorns > 0) items.push({ cls: 'is-thorns', label: `${s.thorns.name} ${entity.thorns}`, tip: s.thorns.tip(entity.thorns) });
  if (isPlayer && entity.echoNext > 0) items.push({ cls: 'is-echo', label: `${s.echo.name} ×${entity.echoNext}`, tip: s.echo.tip() });
  if (entity.vulnerable > 0) items.push({ cls: 'is-vuln', label: `${s.vulnerable.name} ${entity.vulnerable}`, tip: s.vulnerable.tip(entity.vulnerable) });
  if (entity.weak > 0) items.push({ cls: 'is-weak', label: `${s.weak.name} ${entity.weak}`, tip: s.weak.tip(entity.weak) });
  if (!isPlayer && entity.burn > 0) items.push({ cls: 'is-burn', label: `${s.burn.name} ${entity.burn}`, tip: s.burn.tip(entity.burn) });
  if (items.length === 0) return html``;
  return html`<div class="status-row">${items.map((st) => html`<span class="status-chip ${st.cls}" data-tip="${st.tip}">${st.label}</span>`)}</div>`;
}

function renderCardButton(
  cardInst,
  { playable = true, staticView = false, kbd = '', dataAttr = '', handIdx = -1, preview = null } = {},
) {
  const def = findCard1999(cardInst.id);
  if (!def) return html``;
  const spec = getCardSpec(def, cardInst.upgraded);
  const c = ARCADE_1999_COPY;
  const desc = formatCardDesc(def, cardInst.upgraded, preview);
  const descMod = preview?.mod === 'up' ? 'is-boosted' : preview?.mod === 'down' ? 'is-weakened' : '';
  const isHand = handIdx >= 0;
  return html`
    <button
      type="button"
      class="card-item type-${def.type} rarity-${def.rarity} ${cardInst.upgraded ? 'is-upgraded' : ''} ${!playable ? 'is-unplayable' : ''} ${staticView ? 'is-static' : ''} ${isHand ? 'is-hand-card' : ''}"
      ${isHand ? html`data-hand-idx="${handIdx}"` : ''}
      ${dataAttr ? html`data-card-action="${dataAttr}"` : ''}
      ${!playable && !staticView ? 'aria-disabled="true"' : ''}
    >
      <span class="card-cost ${spec.cost === 0 ? 'is-zero' : ''}">${spec.cost}</span>
      ${kbd ? html`<span class="card-kbd">${kbd}</span>` : ''}
      <div class="card-banner">
        <span class="card-name">${def.name}${cardInst.upgraded ? '+' : ''}</span>
      </div>
      <div class="card-art">${renderCardIconSvg(def.icon, { size: 38 })}</div>
      <div class="card-ribbon">${c.cardTypes[def.type]} · ${c.archetypes[def.archetype]}${def.exhaust ? ` · ${c.exhaustTag}` : ''}</div>
      <div class="card-body">
        <p class="card-desc ${descMod}">${desc}</p>
      </div>
    </button>
  `;
}

export class YukilogGame1999 extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];
  static observedAttributes = ['fullscreen', 'paused'];

  #shellMounted = false;
  #listenersBound = false;
  #paused = false;
  #audio = new SynthAudio1999();
  #engine = new SpireEngine1999();
  #dragCtrl = null;

  #accumulatedMs = 0;
  #runActiveSince = 0;
  #enemyTurnBusy = false;
  #phaseTransitionBusy = false;
  #campfireSmithMode = false;
  #pileModalKind = '';
  #poses = { lya: 'idle', cat: 'idle' };
  #poseTokens = { lya: 0, cat: 0 };
  #activeEnemyUid = '';
  #renderedArenaKey = '';
  #enemyAnim = new Map();
  #enemyAnimTokens = new Map();
  #dealAnimPending = false;
  #turnSeqId = 0;
  #timers = new Set();
  #bannerTimer = 0;

  set paused(val) {
    const next = Boolean(val);
    if (next === this.#paused) return;
    if (next) this.#dragCtrl?.cancel();
    if (this.#isRunActive()) {
      if (next && this.#runActiveSince > 0) {
        this.#accumulatedMs += Math.max(0, performance.now() - this.#runActiveSince);
        this.#runActiveSince = 0;
      } else if (!next && this.#runActiveSince === 0) {
        this.#runActiveSince = performance.now();
      }
    }
    this.#paused = next;
  }

  get paused() {
    return this.#paused;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'paused') this.paused = next !== null;
  }

  #isRunActive() {
    const p = this.#engine.phase;
    return p === 'combat' || p === 'reward' || p === 'campfire';
  }

  #getDurationMs() {
    let total = this.#accumulatedMs;
    if (this.#isRunActive() && this.#runActiveSince > 0) total += Math.max(0, performance.now() - this.#runActiveSince);
    return Math.max(0, Math.round(total));
  }

  #freezeClock() {
    if (this.#runActiveSince > 0) {
      this.#accumulatedMs += Math.max(0, performance.now() - this.#runActiveSince);
      this.#runActiveSince = 0;
    }
  }

  #later(fn, ms) {
    const id = setTimeout(() => {
      this.#timers.delete(id);
      if (this.isConnected) fn();
    }, ms);
    this.#timers.add(id);
    return id;
  }

  #sleep(ms, seqId) {
    return new Promise((resolve) => {
      this.#later(() => resolve(this.isConnected && seqId === this.#turnSeqId), ms);
    });
  }

  #clearTimers() {
    for (const id of this.#timers) clearTimeout(id);
    this.#timers.clear();
    clearTimeout(this.#bannerTimer);
    this.#bannerTimer = 0;
  }

  onDisconnect() {
    this.#turnSeqId += 1;
    this.#dragCtrl?.destroy();
    this.#persistSave();
    this.#clearTimers();
    this.#listenersBound = false;
    this.#shellMounted = false;
    this.#audio.destroy();
  }

  /* ===== 游戏厅标准插件接口 ===== */

  getState() {
    const c = ARCADE_1999_COPY;
    const e = this.#engine;
    const lowHp = e.hp > 0 && e.hp <= Math.ceil(e.maxHp * 0.3);
    return {
      score: e.score,
      canSubmit: e.score > 0,
      canUndo: false,
      variant: e.variant,
      variantLabel: getModeMeta(e.variant).variantLabel,
      durationMs: this.#getDurationMs(),
      meta: {
        floor: e.floor,
        kills: e.kills,
        cleared: e.cleared,
        hpLeft: e.hp,
        deckSize: e.deck.length,
        relics: e.relics.length,
        turns: e.turns,
      },
      metrics: [
        { key: 'score', label: c.scoreLabel, value: formatNum(e.score), tone: 'primary' },
        { key: 'floor', label: c.floorLabel, value: c.floorUnit(e.floor, MAX_FLOOR_1999), tone: 'secondary' },
        { key: 'hp', label: c.hpLabel, value: c.hpUnit(e.hp, e.maxHp), tone: lowHp ? 'danger' : 'default' },
      ],
    };
  }

  exportSave() {
    return this.#engine.exportSnapshot(this.#getDurationMs());
  }

  importSave(rawSlot) {
    const slot = validateGameSlot('1999', rawSlot);
    if (!slot) return false;
    this.#resetUiFlags();
    if (!this.#engine.loadSnapshot(slot)) return false;

    this.#accumulatedMs = Number(slot.durationMs) || 0;
    this.#runActiveSince = this.#paused ? 0 : performance.now();
    setLastVariant('1999', this.#engine.variant);
    this.#syncModeSeg();
    this.#hideBanner();
    this.$('#fx-layer')?.replaceChildren();
    this.#renderAll();
    this.#persistSave();
    this.emit('arcade-state', this.getState());
    return true;
  }

  restart() {
    clearGameSaveSlot('1999', this.#engine.variant);
    this.#initNewRun(this.#engine.variant);
  }

  #resetUiFlags() {
    this.#turnSeqId += 1;
    this.#dragCtrl?.cancel();
    this.#clearTimers();
    this.#enemyTurnBusy = false;
    this.#phaseTransitionBusy = false;
    this.#campfireSmithMode = false;
    this.#pileModalKind = '';
    this.#poses = { lya: 'idle', cat: 'idle' };
    this.#poseTokens = { lya: 0, cat: 0 };
    this.#activeEnemyUid = '';
    this.#renderedArenaKey = '';
    this.#enemyAnim.clear();
    this.#enemyAnimTokens.clear();
    this.#dealAnimPending = false;
  }

  #persistSave() {
    const p = this.#engine.phase;
    if (p === 'victory' || p === 'gameover') {
      clearGameSaveSlot('1999', this.#engine.variant);
      return;
    }
    const snap = this.exportSave();
    if (snap) setGameSaveSlot('1999', this.#engine.variant, snap);
  }

  #switchMode(nextVariant) {
    const key = nextVariant === 'expert' ? 'expert' : 'classic';
    if (key === this.#engine.variant) return;
    this.#persistSave();
    setLastVariant('1999', key);
    const saved = getGameSaveSlot('1999', key);
    if (saved && this.importSave(saved)) return;
    this.#initNewRun(key);
  }

  #initNewRun(variant) {
    this.#resetUiFlags();
    this.#engine.startNewRun(variant);
    this.#accumulatedMs = 0;
    this.#runActiveSince = this.#paused ? 0 : performance.now();
    this.#syncModeSeg();
    this.#hideBanner();
    this.$('#fx-layer')?.replaceChildren();
    this.#renderAll();
    this.emit('arcade-state', this.getState());
  }

  #syncModeSeg() {
    const seg = this.$('#seg-mode');
    if (seg && seg.value !== this.#engine.variant) seg.value = this.#engine.variant;
  }

  /* ===== 战斗与交互驱动 ===== */

  #runInterludeAction(res, sfxFn) {
    if (!res?.ok) return;
    sfxFn?.();
    this.#campfireSmithMode = false;
    this.#processEvents(res.events);
    this.#afterAction();
  }

  #handlePlayCard(handIdx, targetUid = null) {
    if (this.#paused || this.#enemyTurnBusy || this.#phaseTransitionBusy || this.#pileModalKind || this.#engine.phase !== 'combat') return;
    this.#audio.unlock();
    const res = this.#engine.playCard(handIdx, targetUid);
    if (!res.ok) {
      this.#audio.playBlocked();
      this.#processEvents(res.events);
      return;
    }

    const hitCount = res.events.filter((ev) => ev.type === 'enemy_hit').length;
    const phaseEnded = this.#engine.phase !== 'combat';
    this.#processEvents(res.events, { staggerHits: true });

    if (phaseEnded) {
      this.#phaseTransitionBusy = true;
      this.#dragCtrl?.cancel();
      this.#renderTopbar();
      this.#renderArenaHeader();
      this.#renderCombatArena();
      this.#renderHandDock();
      const seqId = this.#turnSeqId;
      const settleMs = Math.min(1300, 780 + Math.max(0, hitCount - 1) * 160);
      this.#later(() => {
        if (seqId !== this.#turnSeqId) return;
        this.#phaseTransitionBusy = false;
        this.#afterAction();
      }, settleMs);
      return;
    }

    this.#afterAction();
  }

  #handleEndTurn() {
    if (this.#paused || this.#enemyTurnBusy || this.#phaseTransitionBusy || this.#pileModalKind || this.#engine.phase !== 'combat') return;
    this.#dragCtrl?.cancel();
    this.#audio.unlock();
    this.#audio.playEndTurn();
    void this.#runEnemyTurnSequence();
  }

  async #runEnemyTurnSequence() {
    const c = ARCADE_1999_COPY;
    const e = this.#engine;
    const seqId = ++this.#turnSeqId;
    this.#enemyTurnBusy = true;

    const start = e.beginEnemyTurn();
    if (!start.ok) {
      this.#enemyTurnBusy = false;
      this.#syncEndTurnButton();
      return;
    }

    this.#renderHandDock();
    this.#renderCombatArena();
    this.#showBanner('warn', c.enemyTurnBanner, 2200);
    if (!(await this.#sleep(460, seqId))) return;

    const intentBannerTone = (kind) =>
      kind === 'attack' ? 'danger' : kind === 'debuff' ? 'accent' : kind === 'buff' ? 'warn' : 'primary';

    for (const uid of start.enemyUids) {
      if (e.phase !== 'combat' || e.hp <= 0) break;
      const enemy = e.enemies.find((x) => x.uid === uid && !x.dead);
      if (!enemy) continue;

      this.#activeEnemyUid = uid;
      this.#renderCombatArena();

      // 1. 清除旧盾并结算灼烧伤害
      const burnRes = e.stepEnemyStart(uid);
      if (burnRes.hadBurn) {
        this.#showBanner('danger', c.enemyBurnBanner(enemy.name, burnRes.burnDmg), 1600);
        this.#processEvents(burnRes.events, { staggerHits: false });
        this.#renderCombatArena();
        this.emit('arcade-state', this.getState());
        if (!(await this.#sleep(burnRes.killed ? 820 : 620, seqId))) return;
        if (burnRes.combatEnded) break;
        if (burnRes.killed) {
          this.#activeEnemyUid = '';
          this.#renderCombatArena();
          continue;
        }
      }

      // 2. 清晰播报当前敌影即将执行的动作
      const intent = enemy.intent;
      if (intent) {
        const info = e.getEnemyIntentInfo(enemy);
        this.#showBanner(intentBannerTone(info.kind), c.enemyActionBanner(enemy.name, info.actionText), 2400);
        if (!(await this.#sleep(380, seqId))) return;

        // 3. 护盾 / 蓄力强化 / 反甲壁垒
        if (intent.block || intent.strength || intent.thorns) {
          const animName = intent.strength ? 'acting-buff' : 'acting-defend';
          this.#setEnemyAnim(uid, animName, 680);
          const buffRes = e.stepEnemyBuffs(uid);
          this.#audio.playEnemyBuff();
          this.#processEvents(buffRes.events, { staggerHits: false });
          this.#renderCombatArena();
          if (!(await this.#sleep(720, seqId))) return;
        }

        // 4. 攻击 / 多段连击（逐段前扑打击 + 实时扣盾扣血）
        if (intent.baseDmg != null) {
          const hits = intent.hits || 1;
          for (let h = 0; h < hits; h += 1) {
            if (enemy.dead || e.hp <= 0 || e.phase !== 'combat') break;
            this.#setEnemyAnim(uid, 'acting-attack', 580);
            if (!(await this.#sleep(220, seqId))) return;

            const hitRes = e.stepEnemyHit(uid);
            this.#processEvents(hitRes.events, { staggerHits: false });
            this.#renderCombatArena();
            this.emit('arcade-state', this.getState());

            const postBeat = hitRes.combatEnded ? 680 : h < hits - 1 ? 480 : 620;
            if (!(await this.#sleep(postBeat, seqId))) return;
            if (hitRes.combatEnded || hitRes.enemyDied) break;
          }
          if (e.phase !== 'combat' || e.hp <= 0) break;
        }

        // 5. 诅咒 / 负面状态（虚弱、易伤）
        if (!enemy.dead && e.hp > 0 && (intent.weak || intent.vuln)) {
          if (intent.baseDmg == null) {
            this.#setEnemyAnim(uid, 'acting-debuff', 680);
            if (!(await this.#sleep(220, seqId))) return;
          }
          const debuffRes = e.stepEnemyDebuffs(uid);
          this.#audio.playEnemyDebuff();
          this.#processEvents(debuffRes.events, { staggerHits: false });
          this.#renderCombatArena();
          if (!(await this.#sleep(640, seqId))) return;
        }
      }

      // 6. 切换至该敌影下回合意图，留出呼吸间隙再轮到下一只
      e.finishEnemyAction(uid);
      this.#activeEnemyUid = '';
      this.#renderCombatArena();
      if (!(await this.#sleep(360, seqId))) return;
    }

    this.#activeEnemyUid = '';
    const endRes = e.finishEnemyTurn();
    if (endRes.combatEnded) {
      this.#processEvents(endRes.events, { staggerHits: false });
      this.#renderCombatArena();
      if (!(await this.#sleep(540, seqId))) return;
      this.#enemyTurnBusy = false;
      this.#afterAction();
      return;
    }

    this.#dealAnimPending = true;
    this.#enemyTurnBusy = false;
    this.#audio.playNewTurn();
    this.#showBanner('primary', c.playerTurnBanner(e.combatTurn), 1600);
    this.#processEvents(endRes.events, { staggerHits: false });
    this.#afterAction();
  }

  #afterAction() {
    const p = this.#engine.phase;
    if (p === 'victory' || p === 'gameover') {
      this.#dragCtrl?.cancel();
      this.#freezeClock();
      clearGameSaveSlot('1999', this.#engine.variant);
      this.#renderAll();
      const finalState = this.getState();
      this.emit('arcade-state', finalState);
      this.emit('arcade-gameover', finalState);
      return;
    }
    this.#renderAll();
    this.#persistSave();
    this.emit('arcade-state', this.getState());
  }

  #processEvents(events = [], { staggerHits = true } = {}) {
    let anyBlock = false;
    let anyRelic = false;
    let anyBossPhase2 = false;
    let cardType = '';
    let enemyHitSeq = 0;
    let enemyNoteSeq = 0;
    let playerNoteSeq = 0;
    const seqId = this.#turnSeqId;

    const runAt = (delayMs, fn) => {
      if (delayMs <= 0) {
        fn();
        return;
      }
      this.#later(() => {
        if (seqId === this.#turnSeqId) fn();
      }, delayMs);
    };

    for (const ev of events) {
      if (ev.type === 'card_play') {
        cardType = ev.cardType;
        this.#setActorPose('lya', ev.cardType === 'attack' ? 'attack' : 'happy', 560);
        if (ev.cardId === 'hakimi_pounce' || ev.cardId === 'hakimi_cheer') this.#setActorPose('cat', 'pounce', 640);
      } else if (ev.type === 'enemy_hit') {
        const hitIdx = enemyHitSeq;
        const delay = staggerHits ? hitIdx * 185 : 0;
        enemyHitSeq += 1;
        runAt(delay, () => {
          if (ev.source === 'hakimi') this.#setActorPose('cat', 'pounce', 640);
          const tone =
            ev.source === 'hakimi'
              ? 'hakimi'
              : ev.source === 'burn'
                ? 'burn'
                : ev.source === 'thorns'
                  ? 'block'
                  : ev.isCrit
                    ? 'crit'
                    : 'dmg';
          const txt =
            ev.dmg > 0
              ? ev.source === 'burn'
                ? `灼烧 -${ev.dmg}`
                : ev.source === 'thorns'
                  ? `反伤 -${ev.dmg}`
                  : ev.isCrit
                    ? `-${ev.dmg}!`
                    : `-${ev.dmg}`
              : '格挡';
          const pt = this.#actorAnchorPct(ev.enemyUid);
          this.#spawnFloat(pt.x, pt.y - Math.min(hitIdx, 3) * 4, txt, tone);
          this.#setEnemyAnim(ev.enemyUid, 'hit', 520);
          this.#audio.playEnemyHit(ev.killed);
        });
      } else if (ev.type === 'enemy_buff') {
        const delay = enemyNoteSeq * 190;
        const yOff = enemyNoteSeq * 5;
        enemyNoteSeq += 1;
        runAt(delay, () => {
          const pt = this.#actorAnchorPct(ev.enemyUid);
          const tone = ev.stat === 'block' || ev.stat === 'thorns' ? 'block' : 'buff';
          this.#spawnFloat(pt.x, pt.y - yOff, ev.text, tone);
        });
      } else if (ev.type === 'enemy_debuff') {
        const delay = (staggerHits && enemyHitSeq > 0 ? Math.min(enemyHitSeq, 2) * 150 : 0) + enemyNoteSeq * 170;
        const yOff = enemyNoteSeq * 5;
        enemyNoteSeq += 1;
        runAt(delay, () => {
          const pt = this.#actorAnchorPct(ev.enemyUid);
          const tone = ev.text?.includes('灼烧') ? 'burn' : 'debuff';
          this.#spawnFloat(pt.x, pt.y - 6 - yOff, ev.text, tone);
        });
      } else if (ev.type === 'player_block') {
        anyBlock = true;
        const delay = playerNoteSeq * 160;
        const yOff = playerNoteSeq * 5;
        playerNoteSeq += 1;
        runAt(delay, () => {
          const pt = this.#heroAnchorPct();
          this.#spawnFloat(pt.x, pt.y - yOff, `+${ev.amount} 盾`, 'block');
        });
      } else if (ev.type === 'player_heal') {
        const delay = playerNoteSeq * 160;
        const yOff = playerNoteSeq * 5;
        playerNoteSeq += 1;
        runAt(delay, () => {
          this.#audio.playHeal();
          this.#setActorPose('lya', 'happy', 580);
          const pt = this.#heroAnchorPct();
          this.#spawnFloat(pt.x, pt.y - yOff, `+${ev.amount} 血`, 'heal');
        });
      } else if (ev.type === 'player_buff') {
        const delay = playerNoteSeq * 190;
        const yOff = playerNoteSeq * 5;
        playerNoteSeq += 1;
        runAt(delay, () => {
          const pt = this.#heroAnchorPct();
          this.#spawnFloat(pt.x, pt.y - yOff, ev.text, ev.isDebuff ? 'debuff' : 'buff');
        });
      } else if (ev.type === 'player_hit') {
        const pt = this.#heroAnchorPct();
        if (ev.dmg > 0) {
          this.#setActorPose('lya', 'hurt', 560);
          this.#shakeArena();
          this.#spawnFloat(pt.x, pt.y, `-${ev.dmg}`, 'hurt');
        } else if (ev.blocked > 0) {
          this.#spawnFloat(pt.x, pt.y, '完全格挡', 'block');
        }
        this.#audio.playPlayerHit(ev.dmg);
      } else if (ev.type === 'boss_phase2') {
        anyBossPhase2 = true;
        this.#shakeArena();
      } else if (ev.type === 'relic_proc') {
        anyRelic = true;
        this.#flashSelector(`[data-relic-id="${ev.relicId}"]`, 'is-pulse');
      } else if (ev.type === 'banner') {
        this.#showBanner(ev.tone || 'warn', ev.text, 2800);
      } else if (ev.type === 'floor_clear') {
        this.#audio.playFloorClear();
      } else if (ev.type === 'victory') {
        this.#audio.playVictory();
      } else if (ev.type === 'gameover') {
        this.#audio.playGameOver();
      }
    }

    if (cardType) this.#audio.playCard(cardType);
    if (anyBlock && !cardType) this.#audio.playBlock();
    if (anyRelic) this.#audio.playRelic();
    if (anyBossPhase2) this.#audio.playBossRoar();
  }

  #heroAnchorPct() {
    const shell = this.$('#spire-shell');
    const el = this.$('#lya-sprite');
    if (shell && el) {
      const sr = shell.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      if (sr.width > 0 && sr.height > 0 && er.width > 0) {
        return {
          x: ((er.left + er.width * 0.52 - sr.left) / sr.width) * 100,
          y: ((er.top + er.height * 0.16 - sr.top) / sr.height) * 100,
        };
      }
    }
    return { x: 25, y: 36 };
  }

  #actorAnchorPct(enemyUid) {
    const shell = this.$('#spire-shell');
    const el = enemyUid ? this.root?.querySelector(`[data-enemy-uid="${enemyUid}"] .enemy-sprite-box`) : null;
    if (shell && el) {
      const sr = shell.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      if (sr.width > 0 && sr.height > 0 && er.width > 0) {
        return {
          x: ((er.left + er.width * 0.5 - sr.left) / sr.width) * 100,
          y: ((er.top + er.height * 0.16 - sr.top) / sr.height) * 100,
        };
      }
    }
    const idx = this.#engine.enemies.findIndex((e) => e.uid === enemyUid);
    return { x: this.#engine.enemies.length <= 1 ? 72 : idx === 0 ? 60 : 82, y: 36 };
  }

  #setEnemyAnim(enemyUid, animName, ms) {
    if (!enemyUid) return;
    const token = (this.#enemyAnimTokens.get(enemyUid) || 0) + 1;
    this.#enemyAnimTokens.set(enemyUid, token);
    this.#enemyAnim.set(enemyUid, animName);

    const el = this.root?.querySelector(`[data-enemy-uid="${enemyUid}"]`);
    if (el) {
      el.classList.remove('is-hit', 'is-acting-attack', 'is-acting-defend', 'is-acting-buff', 'is-acting-debuff');
      void el.offsetWidth;
      el.classList.add(`is-${animName}`);
    }

    this.#later(() => {
      if (this.#enemyAnimTokens.get(enemyUid) !== token) return;
      this.#enemyAnim.delete(enemyUid);
      const cur = this.root?.querySelector(`[data-enemy-uid="${enemyUid}"]`);
      if (cur) cur.classList.remove(`is-${animName}`);
    }, ms);
  }

  #setActorPose(which, pose, ms) {
    const token = (this.#poseTokens[which] || 0) + 1;
    this.#poseTokens[which] = token;
    this.#poses[which] = pose;
    const baseCls = which === 'lya' ? 'lya-sprite' : 'cat-sprite';
    const sel = which === 'lya' ? '#lya-sprite' : '#cat-sprite';
    const el = this.$(sel);
    if (el) {
      el.className = baseCls;
      void el.offsetWidth;
      el.className = `${baseCls}${pose !== 'idle' ? ` is-${pose}` : ''}`;
    }
    this.#later(() => {
      if (this.#poseTokens[which] !== token) return;
      this.#poses[which] = 'idle';
      const cur = this.$(sel);
      if (cur) cur.className = baseCls;
    }, ms);
  }

  #shakeArena() {
    const shell = this.$('#spire-shell');
    if (!shell) return;
    shell.classList.remove('is-shake');
    void shell.offsetWidth;
    shell.classList.add('is-shake');
    this.#later(() => shell.classList.remove('is-shake'), 480);
  }

  #flashSelector(sel, cls) {
    const el = this.root?.querySelector(sel);
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  #spawnFloat(xPct, yPct, text, tone) {
    const fx = this.$('#fx-layer');
    if (!fx) return;
    const node = document.createElement('span');
    node.className = `fx-float is-${tone}`;
    node.textContent = text;
    node.style.setProperty('--fx-x', `${xPct + (Math.random() - 0.5) * 4}%`);
    node.style.setProperty('--fx-y', `${yPct + (Math.random() - 0.5) * 3}%`);
    node.addEventListener('animationend', () => node.remove(), { once: true });
    fx.appendChild(node);
  }

  #showBanner(tone, text, durationMs = 2400) {
    const host = this.$('#combat-banner');
    if (!host || !text) return;
    clearTimeout(this.#bannerTimer);
    host.className = `combat-banner is-${tone}`;
    host.textContent = text;
    host.hidden = false;
    void host.offsetWidth;
    host.classList.add('is-pop');
    this.#bannerTimer = setTimeout(() => this.#hideBanner(), durationMs);
  }

  #hideBanner() {
    clearTimeout(this.#bannerTimer);
    const host = this.$('#combat-banner');
    if (host) {
      host.hidden = true;
      host.textContent = '';
    }
  }

  #toggleMute() {
    const nextMuted = !this.#audio.muted;
    this.#audio.setMuted(nextMuted);
    if (!nextMuted) this.#audio.unlock();
    setGameMuted('1999', nextMuted);
    this.#syncAudioButton();
  }

  #syncAudioButton() {
    const btn = this.$('#btn-audio');
    if (!btn) return;
    const muted = this.#audio.muted;
    const tip = muted ? ARCADE_1999_COPY.audioOffTip : ARCADE_1999_COPY.audioOnTip;
    btn.classList.toggle('is-muted', muted);
    btn.setAttribute('data-tip', tip);
    btn.setAttribute('aria-label', tip);
  }

  #onKeyDown = (event) => {
    if (this.#paused || event.defaultPrevented || event.key === 'Escape') return;
    const tag = event.target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      this.#toggleMute();
      return;
    }
    if (this.#pileModalKind || this.#enemyTurnBusy || this.#phaseTransitionBusy || this.#engine.phase !== 'combat') return;
    if (event.key >= '1' && event.key <= '9') {
      const idx = Number(event.key) - 1;
      if (idx < this.#engine.hand.length) {
        event.preventDefault();
        this.#handlePlayCard(idx, null);
      }
      return;
    }
    if (event.key === 'e' || event.key === 'E' || event.key === ' ') {
      event.preventDefault();
      this.#handleEndTurn();
    }
  };

  /* ===== 局部视图渲染 ===== */

  #renderAll() {
    this.#renderTopbar();
    this.#renderArenaHeader();
    this.#renderCombatArena();
    this.#renderInterlude();
    this.#renderHandDock();
    this.#renderPileModal();
    this.#renderResultOverlay();
  }

  #renderTopbar() {
    const c = ARCADE_1999_COPY;
    const e = this.#engine;
    const track = this.$('#spire-track');
    if (track) {
      const icons = { boss: '👑', elite: '★', campfire: '🔥', vanguard: '⚔', normal: '' };
      renderInto(track, html`${FLOORS_1999.map((f, idx) => {
        const cleared = f.floor < e.floor || (e.cleared && f.floor === MAX_FLOOR_1999);
        const current = !e.cleared && f.floor === e.floor;
        const tip = `${c.floorUnit(f.floor, MAX_FLOOR_1999)} · ${c.floors[idx].name}（${c.floorKindTip[f.kind]}）`;
        return html`
          ${idx > 0 ? html`<span class="spire-sep ${cleared ? 'is-cleared' : ''}" aria-hidden="true"></span>` : ''}
          <span class="spire-node is-${f.kind} ${cleared ? 'is-cleared' : ''} ${current ? 'is-current' : ''}" data-tip="${tip}" data-tip-pos="bottom">${icons[f.kind]}${f.floor}</span>
        `;
      })}`);
    }

    const relicTray = this.$('#relic-tray');
    if (relicTray) {
      renderInto(relicTray, html`${e.relics.map((id) => {
        const relic = findRelic1999(id);
        if (!relic) return '';
        const spent = id === 'phoenix_ember' && e.phoenixUsed;
        const counter = id === 'hakimi_bell' ? `${e.attacksPlayedCombat % 3}/3` : '';
        return html`
          <span class="relic-chip ${spent ? 'is-spent' : ''}" data-relic-id="${id}" data-tip="${relic.name}：${relic.desc}" data-tip-pos="bottom">
            ${renderRelicSvg(relic.icon, { size: 18 })}
            ${counter ? html`<span class="relic-counter">${counter}</span>` : ''}
          </span>
        `;
      })}`);
    }

    const deckLbl = this.$('#btn-deck-label');
    if (deckLbl) deckLbl.textContent = c.deckBtnLabel(e.deck.length);
  }

  #renderArenaHeader() {
    const c = ARCADE_1999_COPY;
    const e = this.#engine;
    const floorSpec = FLOORS_1999[e.floor - 1] || FLOORS_1999[0];
    const copyFloor = c.floors[e.floor - 1] || c.floors[0];
    this.$('#spire-shell')?.classList.toggle('is-boss-stage', floorSpec.kind === 'boss');

    const titleEl = this.$('#floor-title');
    if (titleEl) titleEl.textContent = `${c.floorUnit(e.floor, MAX_FLOOR_1999)} · ${copyFloor.name}`;

    const badge = this.$('#floor-kind-badge');
    if (badge) {
      const tones = { boss: 'danger', elite: 'warn', campfire: 'success', vanguard: 'secondary', normal: 'primary' };
      badge.setAttribute('tone', tones[floorSpec.kind] || 'primary');
      badge.textContent = floorSpec.kind === 'boss' ? c.bossBadge : floorSpec.kind === 'elite' ? c.eliteBadge : c.floorShort(e.floor);
    }

    const turnChip = this.$('#turn-chip');
    if (turnChip) {
      turnChip.hidden = e.phase !== 'combat';
      turnChip.textContent = e.cardsPlayedThisTurn > 0 ? `${c.turnsUnit(e.combatTurn)} · ${c.comboCountBadge(e.cardsPlayedThisTurn)}` : c.turnsUnit(e.combatTurn);
    }
  }

  #renderCombatArena() {
    const host = this.$('#battle-field');
    if (!host) return;
    const e = this.#engine;
    const c = ARCADE_1999_COPY;
    if (e.phase !== 'combat' && e.phase !== 'victory' && e.phase !== 'gameover' && !this.#phaseTransitionBusy) {
      host.hidden = true;
      this.#renderedArenaKey = '';
      return;
    }

    host.hidden = false;
    const arenaKey = `${e.floor}:${e.enemies.map((x) => x.uid).join(',')}`;
    if (this.#renderedArenaKey !== arenaKey) {
      this.#renderedArenaKey = arenaKey;
      renderInto(host, html`
        <div class="hero-side" id="hero-drop-zone">
          <div class="actor-stage hero-actors">
            <span class="floor-shadow is-hero" aria-hidden="true"></span>
            <span class="drop-ring is-hero" aria-hidden="true"></span>
            <button type="button" class="hero-sprite-btn" id="btn-pet-lya" data-tip="${c.heroPetHint}" aria-label="${c.heroName}">
              <span class="lya-sprite ${this.#poses.lya !== 'idle' ? `is-${this.#poses.lya}` : ''}" id="lya-sprite"></span>
            </button>
            <button type="button" class="hero-sprite-btn" id="btn-pet-cat" data-tip="${c.heroPetHint}" aria-label="哈基米">
              <span class="cat-sprite ${this.#poses.cat !== 'idle' ? `is-${this.#poses.cat}` : ''}" id="cat-sprite"></span>
            </button>
          </div>
          <div class="unit-hud">
            <div class="unit-hud-head">
              <span class="unit-name">${c.heroName}</span>
              <span id="hero-block-slot"></span>
            </div>
            <div class="hp-bar-wrap">
              <div class="hp-bar-fill" id="hero-hp-fill"></div>
              <span class="hp-bar-text" id="hero-hp-text"></span>
            </div>
            <div id="hero-status-slot"></div>
          </div>
        </div>

        <div class="enemy-side">
          ${e.enemies.map((enemy) => {
            const isBoss = enemy.tier === 'boss';
            return html`
              <button
                type="button"
                class="enemy-unit ${isBoss ? 'is-boss' : ''}"
                data-enemy-uid="${enemy.uid}"
                data-tip="${c.targetTip}"
              >
                <div class="enemy-head-float" data-slot="intent"></div>
                <div class="enemy-sprite-box">
                  <span class="floor-shadow ${isBoss ? 'is-boss' : ''}" aria-hidden="true"></span>
                  <span class="drop-ring is-enemy" aria-hidden="true"></span>
                  ${renderEnemySvg(enemy.sprite, { size: isBoss ? 216 : 156 })}
                </div>
                <div class="unit-hud">
                  <div class="unit-hud-head">
                    <span class="unit-name">${enemy.name}</span>
                    <span data-slot="block"></span>
                  </div>
                  <div class="hp-bar-wrap">
                    <div class="hp-bar-fill is-enemy" data-slot="hp-fill"></div>
                    <span class="hp-bar-text" data-slot="hp-text"></span>
                  </div>
                  <div data-slot="statuses"></div>
                </div>
              </button>
            `;
          })}
        </div>
      `);
    }

    // 原地增量更新血条、护盾、状态与聚焦态，绝不重建精灵节点以免打断动画与血条缓动
    const heroPct = e.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((e.hp / e.maxHp) * 100))) : 0;
    const heroFill = this.$('#hero-hp-fill');
    if (heroFill) {
      heroFill.style.width = `${heroPct}%`;
      heroFill.classList.toggle('is-low', heroPct <= 30);
    }
    const heroHpText = this.$('#hero-hp-text');
    if (heroHpText) heroHpText.textContent = `♥ ${c.hpUnit(e.hp, e.maxHp)}`;
    const heroBlock = this.$('#hero-block-slot');
    if (heroBlock) {
      renderInto(
        heroBlock,
        e.block > 0 ? html`<span class="block-pill" data-tip="${c.statuses.block.tip(e.block)}">🛡 ${e.block}</span>` : html``,
      );
    }
    const heroStatus = this.$('#hero-status-slot');
    if (heroStatus) renderInto(heroStatus, renderStatuses(e, true));

    const selected = e.getSelectedEnemy();
    const livingCount = e.getLivingEnemies().length;
    for (const enemy of e.enemies) {
      const unit = host.querySelector(`[data-enemy-uid="${enemy.uid}"]`);
      if (!unit) continue;
      const pct = enemy.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((enemy.hp / enemy.maxHp) * 100))) : 0;
      const isTarget = !enemy.dead && selected?.uid === enemy.uid;
      const intent = e.getEnemyIntentInfo(enemy);

      unit.classList.toggle('is-targeted', isTarget);
      unit.classList.toggle('is-dead', enemy.dead);
      unit.classList.toggle('is-turn-active', this.#activeEnemyUid === enemy.uid && !enemy.dead);
      unit.classList.toggle('is-turn-waiting', Boolean(this.#activeEnemyUid) && this.#activeEnemyUid !== enemy.uid && !enemy.dead);
      unit.setAttribute('data-tip', enemy.dead ? enemy.name : c.targetTip);

      const intentSlot = unit.querySelector('[data-slot="intent"]');
      if (intentSlot) {
        const intentSig = enemy.dead
          ? 'dead'
          : `${intent.kind}|${intent.icon}|${intent.label}|${intent.tip}|${isTarget && livingCount > 1 ? 1 : 0}`;
        if (intentSlot.dataset.sig !== intentSig) {
          intentSlot.dataset.sig = intentSig;
          renderInto(
            intentSlot,
            html`
              ${!enemy.dead ? html`<span class="intent-pill is-${intent.kind}" data-tip="${intent.tip}"><span>${intent.icon}</span><span>${intent.label}</span></span>` : ''}
              ${isTarget && livingCount > 1 ? html`<span class="target-reticle">${c.targetActiveBadge}</span>` : ''}
            `,
          );
        }
      }

      const blkSlot = unit.querySelector('[data-slot="block"]');
      if (blkSlot) {
        renderInto(
          blkSlot,
          enemy.block > 0 ? html`<span class="block-pill" data-tip="${c.statuses.block.tip(enemy.block)}">🛡 ${enemy.block}</span>` : html``,
        );
      }

      const fill = unit.querySelector('[data-slot="hp-fill"]');
      if (fill) fill.style.width = `${pct}%`;
      const hpTxt = unit.querySelector('[data-slot="hp-text"]');
      if (hpTxt) hpTxt.textContent = c.hpUnit(enemy.hp, enemy.maxHp);
      const stSlot = unit.querySelector('[data-slot="statuses"]');
      if (stSlot) renderInto(stSlot, renderStatuses(enemy, false));
    }
  }

  #renderInterlude() {
    const host = this.$('#interlude-panel');
    if (!host) return;
    if (this.#phaseTransitionBusy) {
      host.hidden = true;
      return;
    }
    const e = this.#engine;
    const c = ARCADE_1999_COPY;

    if (e.phase === 'reward') {
      host.hidden = false;
      const recap = e.lastBattleRecap;
      renderInto(host, html`
        <div class="interlude-sheet">
          <div class="interlude-head">
            <yukilog-badge size="sm" tone="secondary">${c.rewardBadge(e.floor)}</yukilog-badge>
            <h3 class="interlude-title">${c.rewardTitle}</h3>
            <div class="interlude-pills">
              ${recap.scoreGain > 0 ? html`<yukilog-badge size="xs" tone="primary">+${formatNum(recap.scoreGain)} 分</yukilog-badge>` : ''}
              ${recap.flawless ? html`<yukilog-badge size="xs" tone="warn">${c.rewardFlawlessBadge}</yukilog-badge>` : ''}
              ${recap.bloodPetalHeal > 0 ? html`<yukilog-badge size="xs" tone="success">${c.rewardBloodPetalNote(recap.bloodPetalHeal)}</yukilog-badge>` : ''}
            </div>
          </div>
          ${!e.relicClaimed && e.relicDraft.length > 0 ? html`
            <section class="reward-section">
              <h4 class="reward-sec-title">${c.rewardRelicHeading}</h4>
              <div class="relic-draft-row">
                ${e.relicDraft.map((rid) => {
                  const r = findRelic1999(rid);
                  return r ? html`
                    <button type="button" class="relic-choice-btn" data-pick-relic="${rid}">
                      <span class="relic-choice-icon">${renderRelicSvg(r.icon, { size: 24 })}</span>
                      <span class="relic-choice-body"><span class="relic-choice-name">${r.name}</span><span class="relic-choice-desc">${r.desc}</span></span>
                    </button>
                  ` : '';
                })}
              </div>
            </section>
          ` : ''}
          ${!e.cardClaimed && e.rewardDraft.length > 0 ? html`
            <section class="reward-section">
              <h4 class="reward-sec-title">${c.rewardCardHeading}</h4>
              <div class="card-draft-grid">${e.rewardDraft.map((cid) => renderCardButton({ id: cid, upgraded: false }, { playable: true, dataAttr: `pick-card:${cid}` }))}</div>
            </section>
          ` : ''}
          <div class="reward-actions">
            ${!e.cardClaimed ? html`<yukilog-button id="btn-skip-card" tone="ghost" size="sm" pill><span>${c.rewardSkipBtn}</span></yukilog-button>` : ''}
          </div>
        </div>
      `);
      return;
    }

    if (e.phase === 'campfire') {
      host.hidden = false;
      const healAmt = Math.round(e.maxHp * 0.35);
      const upgradable = e.getUpgradableDeckCards();
      if (this.#campfireSmithMode) {
        renderInto(host, html`
          <div class="interlude-sheet">
            <div class="interlude-head">
              <yukilog-badge size="sm" tone="warn">${c.campfireBadge(e.floor)}</yukilog-badge>
              <h3 class="interlude-title">${c.campfireSmithModalTitle}</h3>
              <p class="interlude-sub">${c.campfireSmithConfirmHint}</p>
            </div>
            <div class="smith-grid">${upgradable.map((card) => renderCardButton({ id: card.id, upgraded: true }, { playable: true, dataAttr: `smith:${card.uid}` }))}</div>
            <div class="reward-actions"><yukilog-button id="btn-smith-back" tone="ghost" size="sm" pill><span>${c.campfireSmithCancel}</span></yukilog-button></div>
          </div>
        `);
        return;
      }
      renderInto(host, html`
        <div class="interlude-sheet">
          <div class="interlude-head">
            <yukilog-badge size="sm" tone="warn">${c.campfireBadge(e.floor)}</yukilog-badge>
            <h3 class="interlude-title">${c.campfireTitle}</h3>
            <p class="interlude-sub">${c.campfireDesc}</p>
          </div>
          <div class="campfire-scene">
            <span class="lya-sprite is-rest" aria-hidden="true"></span>
            ${renderCampfireSvg({ size: 88 })}
            <span class="cat-sprite is-rest" aria-hidden="true"></span>
          </div>
          <div class="campfire-choices">
            <div class="camp-card is-rest">
              <h4>${c.campfireRestTitle}</h4>
              <p>${c.campfireRestDesc(healAmt, e.hp, e.maxHp)}</p>
              <yukilog-button id="btn-camp-rest" tone="primary" size="md" pill><yukilog-icon name="heart" size="14"></yukilog-icon><span>${c.campfireRestBtn(healAmt)}</span></yukilog-button>
            </div>
            <div class="camp-card is-smith">
              <h4>${c.campfireSmithTitle}</h4>
              <p>${c.campfireSmithDesc(upgradable.length)}</p>
              <yukilog-button id="btn-camp-smith" tone="secondary" size="md" pill ${upgradable.length === 0 ? 'disabled' : ''}><yukilog-icon name="bolt" size="14"></yukilog-icon><span>${c.campfireSmithBtn}</span></yukilog-button>
            </div>
          </div>
        </div>
      `);
      return;
    }

    host.hidden = true;
    host.replaceChildren();
  }

  #renderHandDock() {
    const hud = this.$('#combat-bottom-hud');
    if (!hud) return;
    const e = this.#engine;
    const c = ARCADE_1999_COPY;
    if (e.phase !== 'combat') {
      hud.hidden = true;
      return;
    }

    hud.hidden = false;
    const orb = this.$('#energy-orb');
    if (orb) {
      orb.classList.toggle('is-empty', e.energy <= 0);
      orb.setAttribute('data-tip', c.energyTip(e.energy, e.maxEnergy));
    }
    const setText = (sel, val) => { const el = this.$(sel); if (el) el.textContent = String(val); };
    setText('#energy-val', `${e.energy}/${e.maxEnergy}`);
    setText('#draw-pile-count', e.drawPile.length);
    setText('#discard-pile-count', e.discardPile.length);
    this.#syncEndTurnButton();

    const tray = this.$('#hand-tray');
    if (tray) {
      const target = e.getSelectedEnemy();
      const n = e.hand.length;
      renderInto(tray, html`${e.hand.map((card, idx) => renderCardButton(card, {
        playable: !this.#enemyTurnBusy && e.canPlayHandIndex(idx),
        kbd: idx < 9 ? String(idx + 1) : '',
        handIdx: idx,
        preview: e.previewCardDamage(card, target),
      }))}`);

      // 计算杀戮尖塔式扇面弧线角度、抛物线落差与多牌重叠
      const mid = (n - 1) / 2;
      const angleStep = n <= 1 ? 0 : Math.min(4.2, 22 / Math.max(4, n));
      const arcStep = n <= 1 ? 0 : Math.min(4.5, 22 / Math.max(4, n));
      const overlap = n <= 5 ? -6 : -Math.min(48, 8 + (n - 5) * 10);
      tray.style.setProperty('--fan-overlap', `${overlap}px`);
      const shouldDeal = this.#dealAnimPending;
      this.#dealAnimPending = false;
      const cards = tray.querySelectorAll('.card-item[data-hand-idx]');
      cards.forEach((el, idx) => {
        const offset = idx - mid;
        el.style.setProperty('--fan-rot', `${(offset * angleStep).toFixed(2)}deg`);
        el.style.setProperty('--fan-y', `${(offset * offset * arcStep).toFixed(1)}px`);
        el.style.setProperty('--fan-idx', String(idx));
        if (shouldDeal) {
          el.style.setProperty('--deal-delay', `${idx * 65}ms`);
          el.classList.add('is-dealing');
          el.addEventListener('animationend', () => el.classList.remove('is-dealing'), { once: true });
        }
      });
    }
  }

  #syncEndTurnButton() {
    const btn = this.$('#btn-end-turn');
    if (!btn) return;
    const e = this.#engine;
    const hasPlayable = e.hand.some((_, idx) => e.canPlayHandIndex(idx));
    btn.disabled = this.#enemyTurnBusy || this.#phaseTransitionBusy || e.phase !== 'combat';
    btn.classList.toggle('is-ready-highlight', !hasPlayable && !this.#enemyTurnBusy && !this.#phaseTransitionBusy);
    const lbl = btn.querySelector('.end-turn-text');
    if (lbl) lbl.textContent = this.#enemyTurnBusy ? ARCADE_1999_COPY.enemyTurnLabel : ARCADE_1999_COPY.endTurnBtn;
  }

  #renderPileModal() {
    const host = this.$('#pile-modal');
    if (!host) return;
    if (!this.#pileModalKind) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_1999_COPY;
    const e = this.#engine;
    const list = this.#pileModalKind === 'deck' ? e.deck.slice()
      : this.#pileModalKind === 'draw' ? e.drawPile.slice().sort((a, b) => a.id.localeCompare(b.id))
      : e.discardPile.slice();
    const title = this.#pileModalKind === 'deck' ? c.pileTitleDeck(list.length)
      : this.#pileModalKind === 'draw' ? c.pileTitleDraw(list.length)
      : c.pileTitleDiscard(list.length);

    host.hidden = false;
    renderInto(host, html`
      <div class="pile-card-sheet">
        <div class="pile-head">
          <h3 class="pile-title">${title}</h3>
          <yukilog-button id="btn-close-pile" tone="ghost" size="sm" pill><yukilog-icon name="close" size="14"></yukilog-icon><span>${c.pileCloseBtn}</span></yukilog-button>
        </div>
        ${list.length > 0
          ? html`<div class="pile-grid">${list.map((card) => renderCardButton(card, { playable: true, staticView: true }))}</div>`
          : html`<p class="pile-empty">${c.pileEmptyText}</p>`}
      </div>
    `);
  }

  #renderResultOverlay() {
    const host = this.$('#result-overlay');
    if (!host) return;
    const e = this.#engine;
    if (e.phase !== 'victory' && e.phase !== 'gameover') {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_1999_COPY;
    const isWin = e.phase === 'victory';
    const otherMode = getModeMeta(e.variant === 'classic' ? 'expert' : 'classic');
    const scoreText = formatNum(e.score);
    const durText = c.durationUnit(Math.floor(this.#getDurationMs() / 1000));

    host.hidden = false;
    renderInto(host, html`
      <div class="result-card ${isWin ? 'is-victory' : ''}">
        ${isWin ? renderEnemySvg('eternal_star_dragon', { size: 78 }) : renderCampfireSvg({ size: 64 })}
        <yukilog-badge size="sm" tone="${isWin ? 'warn' : 'danger'}">${isWin ? c.victoryBadge : c.gameOverBadge}</yukilog-badge>
        <h3 class="result-title">${isWin ? c.victoryTitle : c.gameOverTitle}</h3>
        <p class="result-desc">${isWin ? c.victoryDesc(getModeMeta(e.variant).variantLabel, scoreText) : c.gameOverDesc(e.floor, e.kills, scoreText)}</p>
        <div class="recap-grid">
          <div class="recap-pill is-highlight"><span class="recap-k">${c.recapScore}</span><strong class="recap-v">${scoreText}</strong></div>
          <div class="recap-pill"><span class="recap-k">${c.recapFloor}</span><strong class="recap-v">${c.floorUnit(e.floor, MAX_FLOOR_1999)}</strong></div>
          <div class="recap-pill"><span class="recap-k">${c.recapKills}</span><strong class="recap-v">${c.killsUnit(e.kills)}</strong></div>
          <div class="recap-pill"><span class="recap-k">${c.recapHp}</span><strong class="recap-v">${c.hpUnit(e.hp, e.maxHp)}</strong></div>
          <div class="recap-pill"><span class="recap-k">${c.recapBuild}</span><strong class="recap-v">${c.recapBuildVal(e.deck.length, e.relics.length)}</strong></div>
          <div class="recap-pill"><span class="recap-k">${c.recapTime}</span><strong class="recap-v">${c.recapTimeVal(durText, e.turns)}</strong></div>
        </div>
        <div class="result-actions">
          ${e.score > 0 ? html`<yukilog-button id="btn-res-submit" tone="primary" size="md" pill><yukilog-icon name="trophy" size="14"></yukilog-icon><span>${c.overlaySubmitBtn}</span></yukilog-button>` : ''}
          <yukilog-button id="btn-res-retry" tone="ink" size="md" pill><yukilog-icon name="refresh" size="14"></yukilog-icon><span>${c.overlayRetryBtn}</span></yukilog-button>
          <yukilog-button id="btn-res-switch" tone="secondary" size="md" pill><yukilog-icon name="shuffle" size="14"></yukilog-icon><span>${c.overlaySwitchModeBtn(otherMode.label)}</span></yukilog-button>
        </div>
      </div>
    `);
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_1999_COPY;
    return html`
      <div class="spire-shell arcade-dark-scope" id="spire-shell" aria-label="${c.stageAria}">
        <div class="stage-scenery" aria-hidden="true"></div>

        <header class="spire-topbar">
          <div class="topbar-left">
            <yukilog-segmented id="seg-mode" tone="ink" value="classic" data-tip="${c.modeTip}" data-tip-pos="bottom"></yukilog-segmented>
            <div class="floor-title-group">
              <yukilog-badge id="floor-kind-badge" size="xs" tone="primary">F1</yukilog-badge>
              <span class="floor-title" id="floor-title"></span>
            </div>
          </div>
          <nav class="spire-track" id="spire-track" aria-label="${c.spireTrackAria}"></nav>
          <div class="topbar-right">
            <span class="turn-chip" id="turn-chip"></span>
            <div class="relic-tray" id="relic-tray"></div>
            <yukilog-button id="btn-open-deck" size="sm" tone="ghost" pill data-tip="${c.deckBtnTip}" data-tip-pos="bottom"><yukilog-icon name="book" size="14"></yukilog-icon><span id="btn-deck-label">${c.deckBtnLabel(10)}</span></yukilog-button>
            <yukilog-button id="btn-audio" size="sm" tone="ghost" icon pill data-tip="${c.audioOnTip}" data-tip-pos="bottom" aria-label="${c.audioOnTip}"><yukilog-icon name="music" size="15"></yukilog-icon></yukilog-button>
          </div>
        </header>

        <div class="combat-banner" id="combat-banner" hidden aria-live="polite"></div>
        <div class="drag-zone-hint" id="drag-zone-hint" hidden aria-live="polite"></div>
        <div class="fx-layer" id="fx-layer" aria-hidden="true"></div>

        <main class="battle-field" id="battle-field"></main>
        <section class="interlude-panel" id="interlude-panel" hidden></section>

        <svg class="aim-arrow-svg" id="aim-arrow-svg" hidden aria-hidden="true"></svg>
        <div class="aim-dmg-badge" id="aim-dmg-badge" hidden aria-hidden="true"></div>

        <footer class="combat-bottom-hud" id="combat-bottom-hud">
          <div class="corner-left">
            <div class="energy-orb" id="energy-orb" data-tip="${c.energyTip(3, 3)}">
              <span class="energy-val" id="energy-val">3/3</span>
              <span class="energy-sub">${c.energyLabel}</span>
            </div>
            <button type="button" class="pile-btn" id="btn-draw-pile" data-tip="${c.drawPileTip}">
              <span>${c.drawPileLabel}</span><strong id="draw-pile-count">0</strong>
            </button>
          </div>

          <div class="hand-fan-zone">
            <div class="hand-tray" id="hand-tray" role="group" aria-label="${c.handAria}"></div>
            <p class="dock-foot-hint">${c.footHintDesktop}</p>
          </div>

          <div class="corner-right">
            <button type="button" class="end-turn-btn" id="btn-end-turn" data-tip="${c.endTurnTip}">
              <span class="end-turn-text">${c.endTurnBtn}</span>
              <span class="end-turn-kbd">E / Space</span>
            </button>
            <button type="button" class="pile-btn" id="btn-discard-pile" data-tip="${c.discardPileTip}">
              <span>${c.discardPileLabel}</span><strong id="discard-pile-count">0</strong>
            </button>
          </div>
        </footer>

        <div class="modal-overlay" id="pile-modal" hidden></div>
        <div class="modal-overlay" id="result-overlay" hidden></div>
      </div>
    `;
  }

  onRendered() {
    if (this.#listenersBound) return;
    this.#listenersBound = true;
    const opts = { signal: this.signal };
    window.addEventListener('keydown', this.#onKeyDown, opts);

    const seg = this.$('#seg-mode');
    if (seg) {
      seg.options = ARCADE_1999_COPY.modes.map((m) => ({ value: m.value, label: m.label }));
      seg.value = this.#engine.variant;
      seg.addEventListener('change', (ev) => { if (ev.detail?.value) this.#switchMode(ev.detail.value); }, opts);
    }

    const bind = (sel, fn) => this.$(sel)?.addEventListener('click', fn, opts);
    bind('#btn-audio', () => this.#toggleMute());
    bind('#btn-end-turn', () => this.#handleEndTurn());
    bind('#btn-open-deck', () => { this.#pileModalKind = 'deck'; this.#renderPileModal(); });
    bind('#btn-draw-pile', () => { this.#pileModalKind = 'draw'; this.#renderPileModal(); });
    bind('#btn-discard-pile', () => { this.#pileModalKind = 'discard'; this.#renderPileModal(); });

    bind('#battle-field', (ev) => {
      const enemyEl = ev.target?.closest?.('[data-enemy-uid]');
      if (enemyEl && !this.#paused && !this.#enemyTurnBusy && this.#engine.phase === 'combat') {
        if (this.#engine.selectTarget(enemyEl.dataset.enemyUid)) { this.#renderCombatArena(); this.#renderHandDock(); }
        return;
      }
      if (ev.target?.closest?.('#btn-pet-lya')) {
        this.#audio.unlock(); this.#audio.playPet(); this.#setActorPose('lya', 'happy', 620); this.#spawnFloat(26, 38, '♡', 'hakimi');
      } else if (ev.target?.closest?.('#btn-pet-cat')) {
        this.#audio.unlock(); this.#audio.playPet(); this.#setActorPose('cat', 'pounce', 540); this.#spawnFloat(26, 38, '喵~', 'hakimi');
      }
    });

    const c = ARCADE_1999_COPY;
    this.#dragCtrl = createSpireDragController({
      getRoot: () => this.root,
      getShell: () => this.$('#spire-shell'),
      getHandTray: () => this.$('#hand-tray'),
      canDrag: () => !this.#paused && !this.#enemyTurnBusy && !this.#phaseTransitionBusy && !this.#pileModalKind && this.#engine.phase === 'combat',
      getCardMeta: (handIdx) => {
        if (!this.#engine.canPlayHandIndex(handIdx)) return null;
        const card = this.#engine.hand[handIdx];
        const def = card ? findCard1999(card.id) : null;
        if (!def) return null;
        const hint = def.target === 'enemy' ? c.dragHintEnemy : def.target === 'all' ? c.dragHintAll : c.dragHintSelf;
        return { target: def.target, hint, readyHint: `${c.dragReadyRelease}「${def.name}${card.upgraded ? '+' : ''}」` };
      },
      getDamagePreview: (handIdx, enemyUid) => {
        const card = this.#engine.hand[handIdx];
        const enemy = this.#engine.enemies.find((x) => x.uid === enemyUid);
        if (!card || !enemy) return '';
        const prev = this.#engine.previewCardDamage(card, enemy);
        if (prev?.dmg != null) {
          const hits = prev.hits > 1 ? `×${prev.hits}` : '';
          return `⚔ -${prev.dmg}${hits}`;
        }
        const spec = getCardSpec(card.id, card.upgraded);
        if (spec?.burn) return `🔥 +${spec.burn} 灼烧`;
        return '';
      },
      onPlayCard: (handIdx, targetUid) => this.#handlePlayCard(handIdx, targetUid),
    });
    this.#dragCtrl.attach(this.signal);

    bind('#interlude-panel', (ev) => {
      if (this.#paused) return;
      this.#audio.unlock();
      const relicBtn = ev.target?.closest?.('[data-pick-relic]');
      if (relicBtn) { this.#runInterludeAction(this.#engine.pickRewardRelic(relicBtn.dataset.pickRelic), () => this.#audio.playRelic()); return; }
      const action = ev.target?.closest?.('[data-card-action]')?.dataset.cardAction || '';
      if (action.startsWith('pick-card:')) { this.#runInterludeAction(this.#engine.pickRewardCard(action.slice(10)), () => this.#audio.playCard('skill')); return; }
      if (action.startsWith('smith:')) { this.#runInterludeAction(this.#engine.campfireUpgrade(action.slice(6)), () => this.#audio.playSmith()); return; }
      if (ev.target?.closest?.('#btn-skip-card')) { this.#runInterludeAction(this.#engine.skipRewardCard(), () => this.#audio.playEndTurn()); return; }
      if (ev.target?.closest?.('#btn-camp-rest')) { this.#runInterludeAction(this.#engine.campfireRest(), () => this.#audio.playHeal()); return; }
      if (ev.target?.closest?.('#btn-camp-smith')) { this.#campfireSmithMode = true; this.#renderInterlude(); return; }
      if (ev.target?.closest?.('#btn-smith-back')) { this.#campfireSmithMode = false; this.#renderInterlude(); }
    });

    bind('#pile-modal', (ev) => {
      if (ev.target === ev.currentTarget || ev.target?.closest?.('#btn-close-pile')) { this.#pileModalKind = ''; this.#renderPileModal(); }
    });

    bind('#result-overlay', (ev) => {
      if (ev.target?.closest?.('#btn-res-submit')) this.emit('arcade-open-leaderboard', { focusInput: true });
      else if (ev.target?.closest?.('#btn-res-retry')) this.restart();
      else if (ev.target?.closest?.('#btn-res-switch')) this.#switchMode(this.#engine.variant === 'classic' ? 'expert' : 'classic');
    });

    this.#audio.setMuted(getGameMuted('1999'));
    this.#syncAudioButton();
    const initialVariant = getLastVariant('1999', 'classic') === 'expert' ? 'expert' : 'classic';
    const saved = getGameSaveSlot('1999', initialVariant);
    if (saved && this.importSave(saved)) return;
    this.#initNewRun(initialVariant);
  }
}

defineElement('yukilog-game-1999', YukilogGame1999);
