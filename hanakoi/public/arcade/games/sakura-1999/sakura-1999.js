/**
 * 《夜樱 1999 · 星夜尖塔》十层肉鸽构筑卡牌游戏插件：<yukilog-game-1999>
 * - 全屏夜樱石桥沉浸剧场舞台 + 底部弧形扇面高辨识度实体手牌；
 * - 真正杀戮尖塔式拖拽出牌（单体攻击拉出红色贝塞尔瞄准箭头直指敌影，自身/群攻跟手拖放）+ 兼顾短按与 1–9 快捷键；
 * - 双模式独立进度存档（标准十层 / 深渊进阶），绝不拦截 Escape 键（仅在拖拽中取消拖拽）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { renderInto } from '../../../../shared/core/html.js';
import { ARCADE_1999_COPY } from '../../copy/arcade-1999.js';
import {
  clearGameSaveSlot, getGameMuted, getGameSaveSlot, getLastVariant,
  setGameMuted, setGameSaveSlot, setLastVariant, validateGameSlot,
} from '../../saves.js';
import { SynthAudio1999 } from './audio.js';
import { MAX_FLOOR_1999, findCard1999, getCardSpec } from './cards.js';
import { createSpireDragController } from './drag-controller.js';
import { SpireEngine1999 } from './engine.js';
import {
  renderBattleFieldSkeleton,
  renderCampfireSheet,
  renderPileSheet,
  renderRelicTray,
  renderResultCard,
  renderRewardSheet,
  renderSpireShellTemplate,
  renderSpireTrack,
  syncArenaHeaderDom,
  syncCombatArenaDom,
  syncHandDockDom,
} from './views.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-1999.css', import.meta.url));

const formatNum = (v) => Number(v || 0).toLocaleString('en-US');
const getModeMeta = (v) => ARCADE_1999_COPY.modes.find((m) => m.value === v) || ARCADE_1999_COPY.modes[0];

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

    const f = ARCADE_1999_COPY.floats;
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
                ? f.burnDmg(ev.dmg)
                : ev.source === 'thorns'
                  ? f.thornsDmg(ev.dmg)
                  : ev.isCrit
                    ? `-${ev.dmg}!`
                    : `-${ev.dmg}`
              : f.blocked;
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
          const tone = ev.stat === 'burn' ? 'burn' : 'debuff';
          this.#spawnFloat(pt.x, pt.y - 6 - yOff, ev.text, tone);
        });
      } else if (ev.type === 'player_block') {
        anyBlock = true;
        const delay = playerNoteSeq * 160;
        const yOff = playerNoteSeq * 5;
        playerNoteSeq += 1;
        runAt(delay, () => {
          const pt = this.#heroAnchorPct();
          this.#spawnFloat(pt.x, pt.y - yOff, f.blockGain(ev.amount), 'block');
        });
      } else if (ev.type === 'player_heal') {
        const delay = playerNoteSeq * 160;
        const yOff = playerNoteSeq * 5;
        playerNoteSeq += 1;
        runAt(delay, () => {
          this.#audio.playHeal();
          this.#setActorPose('lya', 'happy', 580);
          const pt = this.#heroAnchorPct();
          this.#spawnFloat(pt.x, pt.y - yOff, f.healGain(ev.amount), 'heal');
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
          this.#spawnFloat(pt.x, pt.y, f.fullBlock, 'block');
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
    const e = this.#engine;
    const track = this.$('#spire-track');
    if (track) renderInto(track, renderSpireTrack(e));
    const relicTray = this.$('#relic-tray');
    if (relicTray) renderInto(relicTray, renderRelicTray(e));
    const deckLbl = this.$('#btn-deck-label');
    if (deckLbl) deckLbl.textContent = ARCADE_1999_COPY.deckBtnLabel(e.deck.length);
  }

  #renderArenaHeader() {
    if (this.root) syncArenaHeaderDom(this.root, this.#engine);
  }

  #renderCombatArena() {
    const host = this.$('#battle-field');
    if (!host) return;
    const e = this.#engine;
    if (e.phase !== 'combat' && e.phase !== 'victory' && e.phase !== 'gameover' && !this.#phaseTransitionBusy) {
      host.hidden = true;
      this.#renderedArenaKey = '';
      return;
    }

    host.hidden = false;
    const arenaKey = `${e.floor}:${e.enemies.map((x) => x.uid).join(',')}`;
    if (this.#renderedArenaKey !== arenaKey) {
      this.#renderedArenaKey = arenaKey;
      renderInto(host, renderBattleFieldSkeleton(e, this.#poses));
    }
    syncCombatArenaDom(host, e, this.#activeEnemyUid);
  }

  #renderInterlude() {
    const host = this.$('#interlude-panel');
    if (!host) return;
    if (this.#phaseTransitionBusy) {
      host.hidden = true;
      return;
    }
    const e = this.#engine;
    if (e.phase === 'reward') {
      host.hidden = false;
      renderInto(host, renderRewardSheet(e, formatNum));
      return;
    }
    if (e.phase === 'campfire') {
      host.hidden = false;
      renderInto(host, renderCampfireSheet(e, this.#campfireSmithMode));
      return;
    }
    host.hidden = true;
    host.replaceChildren();
  }

  #renderHandDock() {
    const hud = this.$('#combat-bottom-hud');
    if (!hud) return;
    const e = this.#engine;
    if (e.phase !== 'combat') {
      hud.hidden = true;
      return;
    }
    hud.hidden = false;
    const dealAnim = this.#dealAnimPending;
    this.#dealAnimPending = false;
    syncHandDockDom(hud, e, { busy: this.#enemyTurnBusy || this.#phaseTransitionBusy, dealAnim });
    this.#syncEndTurnButton();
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
    renderInto(host, renderPileSheet(title, list));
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
    host.hidden = false;
    renderInto(
      host,
      renderResultCard(e, {
        formatNum,
        getModeMeta,
        durationSec: Math.floor(this.#getDurationMs() / 1000),
      }),
    );
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    return renderSpireShellTemplate();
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
        this.#audio.unlock(); this.#audio.playPet(); this.#setActorPose('cat', 'pounce', 540); this.#spawnFloat(26, 38, ARCADE_1999_COPY.petCatMeow, 'hakimi');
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
        if (spec?.burn) return c.aimBurnPreview(spec.burn);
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
