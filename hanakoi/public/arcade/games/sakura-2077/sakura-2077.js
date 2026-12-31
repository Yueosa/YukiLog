/**
 * 《夜樱 2077》吸血鬼幸存者（小恋 & 哈基米）游戏插件：<yukilog-game-2077>
 * - 支持「10分钟标准」（05:00 中 Boss、08:00 血月、10:00 终局魔王，通关可转无尽）与「无尽夜潮」双模式；
 * - 桌面端 WASD/方向键/鼠标拖拽 + 空格樱闪，移动端浮动触控摇杆 + 右下专属樱闪按钮；
 * - 持久化外壳 + 局部 renderInto，严格零原生 <select>、零 title、零内联静态 style。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { formatArcadeNumber } from '../../catalog.js';
import { ARCADE_2077_COPY } from '../../copy/arcade-2077.js';
import {
  clearGameSaveSlot,
  getGameMuted,
  getLastVariant,
  getPreferredGameSave,
  setGameMuted,
  setGameSaveSlot,
  setLastVariant,
  validateGameSlot,
} from '../../saves.js';
import { SynthAudio2077 } from './audio.js';
import { Sakura2077Engine } from './engine.js';
import {
  EVOLVED_LEVEL,
  MAX_PASSIVE_SLOTS,
  MAX_WEAPON_SLOTS,
  STARTER_WEAPON_IDS,
  findPassive2077,
  findWeapon2077,
  getWeaponDisplayName,
  getWeaponGlyph,
} from './weapons.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-2077.css', import.meta.url));

const MOVE_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);
const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'YUKILOG-INPUT', 'YUKILOG-TEXTAREA']);

function isTypingTarget(event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  return path.some((n) => n?.nodeType === 1 && (TYPING_TAGS.has(n.tagName) || n.isContentEditable));
}

export class YukilogGame2077 extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];

  #shellMounted = false;
  #paused = false;
  #docHidden = false;
  #audio = new SynthAudio2077();
  #engine = null;
  #resizeObserver = null;

  #selectedVariant = 'standard';
  #selectedStarter = 'sakura_blade';
  #loadoutSig = '';
  #bannerTimer = 0;
  #chestOpenedAt = 0;

  get paused() {
    return this.#paused;
  }

  set paused(val) {
    this.#paused = Boolean(val);
    this.#engine?.setExternalPaused(this.#paused || this.#docHidden);
  }

  onDisconnect() {
    clearTimeout(this.#bannerTimer);
    this.#engine?.stop();
    this.#engine = null;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#audio.destroy();
  }

  exportSave() {
    return this.#engine?.exportSnapshot?.() || null;
  }

  importSave(rawSlot) {
    const slot = validateGameSlot('2077', rawSlot);
    if (!slot || !this.#engine) return false;
    this.#selectedVariant = slot.variant;
    this.#selectedStarter = slot.starterWeapon || 'sakura_blade';
    this.#loadoutSig = '';

    this.#hideAllModals();
    this.#syncCanvasSize();
    const ok = this.#engine.restoreSnapshot(slot);
    if (ok) {
      setLastVariant('2077', slot.variant);
      setGameSaveSlot('2077', slot.variant, this.#engine.exportSnapshot() || slot);
    }
    return ok;
  }

  restart() {
    clearGameSaveSlot('2077', this.#engine?.variant || this.#selectedVariant);
    this.#loadoutSig = '';
    this.#engine?.resetToIdle();
    this.#hideAllModals();
    this.#showStartOverlay();
    this.emit('arcade-state', this.getState());
  }

  getState() {
    if (this.#engine && this.#engine.phase !== 'idle') {
      return this.#engine.getHubState();
    }
    const c = ARCADE_2077_COPY;
    const isEndless = this.#selectedVariant === 'endless';
    return {
      score: 0,
      canSubmit: false,
      canUndo: false,
      variant: this.#selectedVariant,
      variantLabel: isEndless ? c.variantEndlessLabel : c.variantStandardLabel,
      durationMs: 0,
      meta: {
        kills: 0,
        level: 1,
        evolutions: 0,
        bosses: 0,
        cleared: false,
        weapons: [this.#selectedStarter],
      },
      metrics: [
        { key: 'score', label: c.scoreLabel, value: '0', tone: 'primary' },
        { key: 'time', label: c.timeLabel, value: '00:00', tone: 'secondary' },
        { key: 'kills', label: c.killsLabel, value: '0', tone: 'default' },
        { key: 'level', label: c.levelLabel, value: c.levelUnit(1), tone: 'default' },
      ],
    };
  }

  #hideAllModals() {
    for (const id of ['#start-overlay', '#draft-overlay', '#chest-overlay', '#pause-overlay', '#result-overlay']) {
      const el = this.$(id);
      if (el) el.hidden = true;
    }
  }

  #showStartOverlay() {
    const el = this.$('#start-overlay');
    if (el) el.hidden = false;
    this.#syncStartOverlaySelection();
  }

  #syncStartOverlaySelection() {
    const c = ARCADE_2077_COPY;
    const seg = this.$('#seg-mode');
    if (seg) seg.value = this.#selectedVariant;
    const note = this.$('#mode-note');
    if (note) {
      note.textContent =
        this.#selectedVariant === 'endless' ? c.startModeEndlessHint : c.startModeStandardHint;
    }
    for (const btn of this.$$('[data-starter-id]')) {
      btn.classList.toggle('is-selected', btn.dataset.starterId === this.#selectedStarter);
    }
  }

  #startGame() {
    this.#audio.unlock();
    this.#loadoutSig = '';
    setLastVariant('2077', this.#selectedVariant);
    clearGameSaveSlot('2077', this.#selectedVariant);
    this.#hideAllModals();
    this.#syncCanvasSize();
    this.#engine?.startRun(this.#selectedVariant, this.#selectedStarter);
  }

  #syncCanvasSize() {
    const root = this.$('#survivor-root');
    if (!root || !this.#engine) return;
    const rect = root.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) this.#engine.resize(rect.width, rect.height);
  }

  #toggleMute() {
    const next = !this.#audio.muted;
    this.#audio.setMuted(next);
    if (!next) this.#audio.unlock();
    setGameMuted('2077', next);
    this.#syncAudioControls();
  }

  #syncAudioControls() {
    const c = ARCADE_2077_COPY;
    const muted = this.#audio.muted;
    const btn = this.$('#btn-audio');
    if (btn) {
      const tip = muted ? c.hudAudioOffTip : c.hudAudioOnTip;
      btn.classList.toggle('is-muted', muted);
      btn.setAttribute('data-tip', tip);
      btn.setAttribute('aria-label', tip);
    }
    const pauseMute = this.$('#btn-pause-mute-label');
    if (pauseMute) pauseMute.textContent = muted ? c.pauseMuteOn : c.pauseMuteOff;
  }

  #showBanner(text) {
    const el = this.$('#wave-banner');
    if (!el || !text) return;
    el.textContent = text;
    el.hidden = false;
    el.animate?.(
      [
        { opacity: 0, transform: 'translate(-50%, -10px) scale(0.96)' },
        { opacity: 1, transform: 'translate(-50%, 0) scale(1)' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' },
    );
    clearTimeout(this.#bannerTimer);
    this.#bannerTimer = setTimeout(() => {
      if (this.isConnected && el) el.hidden = true;
    }, 2800);
  }

  #onKeyDown = (event) => {
    if (this.#paused || event.defaultPrevented || isTypingTarget(event)) return;
    const phase = this.#engine?.phase || 'idle';

    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      this.#toggleMute();
      return;
    }

    if (event.key === 'Escape' && (phase === 'playing' || phase === 'paused')) {
      event.preventDefault();
      event.stopPropagation();
      this.#engine?.togglePause();
      return;
    }

    if ((event.key === 'p' || event.key === 'P') && (phase === 'playing' || phase === 'paused')) {
      event.preventDefault();
      this.#engine?.togglePause();
      return;
    }

    if (phase === 'draft') {
      if (event.key === '1' || event.key === '2' || event.key === '3') {
        event.preventDefault();
        this.#engine?.selectDraftOption(Number(event.key) - 1);
      }
      return;
    }

    if (phase === 'chest') {
      if ((event.code === 'Space' || event.key === 'Enter') && performance.now() - this.#chestOpenedAt > 320) {
        event.preventDefault();
        this.#engine?.confirmChest();
      }
      return;
    }

    if (phase !== 'playing') return;
    if (MOVE_CODES.has(event.code)) {
      event.preventDefault();
      this.#audio.unlock();
      this.#engine?.setKey(event.code, true);
    } else if (event.code === 'Space' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      event.preventDefault();
      this.#engine?.triggerDash();
    }
  };

  #onKeyUp = (event) => this.#engine?.setKey(event.code, false);

  #onWindowBlur = () => this.#engine?.clearInputs();

  #onVisibilityChange = () => {
    this.#docHidden = Boolean(document.hidden);
    if (this.#docHidden) {
      this.#engine?.clearInputs();
      const snap = this.exportSave();
      if (snap) setGameSaveSlot('2077', snap.variant, snap);
    }
    this.#engine?.setExternalPaused(this.#paused || this.#docHidden);
  };

  #onUiTick(snap) {
    if (!snap) return;
    const c = ARCADE_2077_COPY;

    const xpFill = this.$('#xp-fill');
    if (xpFill) xpFill.style.width = `${snap.xpPct.toFixed(1)}%`;

    const clockTime = this.$('#hud-time');
    if (clockTime) clockTime.textContent = snap.timeText;

    const clockLv = this.$('#hud-lv');
    if (clockLv) clockLv.textContent = `${c.hudLevelPrefix}${snap.level}`;

    const furyPill = this.$('#hud-fury');
    if (furyPill) {
      if (snap.furySec > 0) {
        furyPill.hidden = false;
        furyPill.textContent = c.hudFuryTag(snap.furySec);
      } else {
        furyPill.hidden = true;
      }
    }

    const hpRatio = Math.max(0, Math.min(100, (snap.hp / Math.max(1, snap.maxHp)) * 100));
    const hpFill = this.$('#hp-fill');
    if (hpFill) {
      hpFill.style.width = `${hpRatio.toFixed(1)}%`;
      hpFill.classList.toggle('is-low', hpRatio < 35);
    }
    const hpText = this.$('#hp-text');
    if (hpText) hpText.textContent = `${snap.hp} / ${snap.maxHp}`;

    const dashBtn = this.$('#btn-dash');
    const dashFill = this.$('#dash-fill');
    const dashSub = this.$('#dash-sub');
    if (dashBtn) dashBtn.classList.toggle('is-cooling', !snap.dashReady);
    if (dashFill) dashFill.style.height = `${snap.dashPct}%`;
    if (dashSub) dashSub.textContent = snap.dashReady ? c.hudDashReady : `${snap.dashCdLeft.toFixed(1)}s`;

    this.#syncLoadoutHud(snap.weapons, snap.passives);
  }

  #syncLoadoutHud(weapons, passives) {
    const sig =
      [...weapons.entries()].map(([k, v]) => `${k}:${v}`).join(',') +
      '|' +
      [...passives.entries()].map(([k, v]) => `${k}:${v}`).join(',');
    if (sig === this.#loadoutSig) return;
    this.#loadoutSig = sig;

    const c = ARCADE_2077_COPY;
    const renderRow = (host, list, maxSlots, isPassive) => {
      if (!host) return;
      const cells = [];
      for (let i = 0; i < maxSlots; i += 1) {
        const entry = list[i];
        if (!entry) {
          const emptyTip = isPassive ? c.hudSlotEmptyPassive : c.hudSlotEmptyWeapon;
          cells.push(html`<span class="slot-cell ${isPassive ? 'is-passive' : ''}" data-tip="${emptyTip}" data-tip-pos="bottom">·</span>`);
          continue;
        }
        const [id, lv] = entry;
        const evolved = !isPassive && lv >= EVOLVED_LEVEL;
        const glyph = isPassive ? findPassive2077(id)?.glyph || '◈' : getWeaponGlyph(id, lv);
        const tip = isPassive
          ? `${c.passives[id]?.name || id} Lv.${lv} · ${c.passives[id]?.desc || ''}`
          : evolved
            ? `${getWeaponDisplayName(id, lv)}（${c.chestBadgeEvo}）`
            : `${getWeaponDisplayName(id, lv)} Lv.${lv}`;
        cells.push(html`
          <span class="slot-cell ${isPassive ? 'is-passive' : ''} is-filled ${evolved ? 'is-evolved' : ''}" data-tip="${tip}" data-tip-pos="bottom">
            <span>${glyph}</span>
            <span class="slot-lv">${evolved ? c.hudEvoShort : lv}</span>
          </span>
        `);
      }
      renderInto(host, html`${cells}`);
    };

    renderRow(this.$('#weapons-row'), [...weapons.entries()], MAX_WEAPON_SLOTS, false);
    renderRow(this.$('#passives-row'), [...passives.entries()], MAX_PASSIVE_SLOTS, true);
  }

  #renderDraft(draft) {
    const host = this.$('#draft-overlay');
    if (!host) return;
    if (!draft) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_2077_COPY;
    host.hidden = false;
    renderInto(
      host,
      html`
        <div class="modal-panel">
          <header class="panel-head">
            <yukilog-badge size="sm" tone="secondary">${c.draftBadge(draft.level)}</yukilog-badge>
            <h3 class="panel-title">${c.draftTitle}</h3>
            <p class="panel-lead">${c.draftLead}</p>
          </header>
          <div class="card-grid-3">
            ${draft.options.map((opt, idx) => {
              const tagText = opt.kind === 'weapon' ? c.draftTagWeapon : opt.kind === 'passive' ? c.draftTagPassive : c.draftTagBonus;
              const tagTone = opt.kind === 'weapon' ? 'primary' : opt.kind === 'passive' ? 'secondary' : 'warn';
              const lvText = opt.kind === 'bonus' ? c.draftTagBonus : opt.curLv <= 0 ? c.draftNew : c.draftLevelArrow(opt.curLv, opt.nextLv);
              return html`
                <button type="button" class="pick-card tone-${opt.tone}" data-draft-idx="${idx}">
                  <div class="pick-card-top">
                    <span class="pick-glyph" aria-hidden="true">${opt.glyph}</span>
                    <yukilog-badge size="xs" tone="${tagTone}">${tagText}</yukilog-badge>
                  </div>
                  <strong class="pick-name">${opt.name}</strong>
                  <p class="pick-desc">${opt.desc}</p>
                  ${opt.evoHint ? html`<span class="evo-chip ${opt.evoHighlight ? 'is-hot' : ''}">${opt.evoHint}</span>` : ''}
                  <div class="pick-foot">
                    <span class="pick-lv">${lvText}</span>
                    <span class="key-badge" aria-hidden="true">${idx + 1}</span>
                  </div>
                </button>
              `;
            })}
          </div>
        </div>
      `,
    );

    const opts = { signal: this.signal };
    for (const btn of host.querySelectorAll('[data-draft-idx]')) {
      btn.addEventListener('click', () => this.#engine?.selectDraftOption(Number(btn.dataset.draftIdx)), opts);
    }
  }

  #renderChest(outcome) {
    const host = this.$('#chest-overlay');
    if (!host) return;
    if (!outcome) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    this.#chestOpenedAt = performance.now();
    const c = ARCADE_2077_COPY;
    const isEvo = outcome.kind === 'evolution';
    host.hidden = false;

    renderInto(
      host,
      html`
        <div class="modal-panel is-chest">
          <header class="panel-head">
            <yukilog-badge size="sm" tone="warn">${isEvo ? c.chestBadgeEvo : c.chestBadgeLoot}</yukilog-badge>
            <h3 class="panel-title">${isEvo ? c.chestTitleEvo : c.chestTitleLoot}</h3>
            <p class="panel-lead">
              ${isEvo ? c.chestLeadEvo : outcome.kind === 'maxed' ? c.chestLeadMaxed : c.chestLeadLoot(outcome.rewards.length)}
            </p>
          </header>

          ${isEvo
            ? html`
                <div class="evo-showcase">
                  <span class="evo-glyph-lg" aria-hidden="true">${outcome.glyph}</span>
                  <h4 class="evo-name">【${outcome.evoName}】</h4>
                  <p class="evo-formula">${outcome.formula}</p>
                  <p class="panel-lead">${outcome.evoDesc}</p>
                </div>
              `
            : outcome.kind === 'maxed'
              ? html`<div class="evo-showcase"><span class="evo-glyph-lg" aria-hidden="true">✦</span><p class="evo-name">${c.chestMaxedReward}</p></div>`
              : html`
                  <div class="chest-list">
                    ${outcome.rewards.map(
                      (item) => html`
                        <div class="chest-row">
                          <span class="pick-glyph" aria-hidden="true">${item.glyph}</span>
                          <div class="chest-row-info">
                            <span class="chest-row-title">${item.name}</span>
                            <span class="chest-row-desc">${item.desc}</span>
                          </div>
                          <yukilog-badge size="xs" tone="warn">${c.draftLevelArrow(item.fromLv, item.toLv)}</yukilog-badge>
                        </div>
                      `,
                    )}
                  </div>
                `}

          <div class="panel-actions">
            <yukilog-button id="btn-chest-ok" tone="primary" size="md" pill>
              <yukilog-icon name="check" size="14"></yukilog-icon>
              <span>${c.chestConfirmBtn}</span>
            </yukilog-button>
          </div>
        </div>
      `,
    );

    host.querySelector('#btn-chest-ok')?.addEventListener('click', () => this.#engine?.confirmChest(), { signal: this.signal });
  }

  #renderPause(show) {
    const host = this.$('#pause-overlay');
    if (!host) return;
    if (!show) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }
    const c = ARCADE_2077_COPY;
    const opts = { signal: this.signal };
    host.hidden = false;
    renderInto(
      host,
      html`
        <div class="modal-panel is-compact">
          <header class="panel-head">
            <h3 class="panel-title">${c.pauseTitle}</h3>
            <p class="panel-lead">${c.pauseLead}</p>
          </header>
          <div class="panel-actions">
            <yukilog-button id="btn-pause-resume" tone="primary" size="md" pill>
              <yukilog-icon name="play" size="14"></yukilog-icon>
              <span>${c.pauseResumeBtn}</span>
            </yukilog-button>
            <yukilog-button id="btn-pause-mute" tone="secondary" size="md" pill>
              <yukilog-icon name="music" size="14"></yukilog-icon>
              <span id="btn-pause-mute-label">${this.#audio.muted ? c.pauseMuteOn : c.pauseMuteOff}</span>
            </yukilog-button>
            <yukilog-button id="btn-pause-restart" tone="ghost" size="md" pill>
              <yukilog-icon name="refresh" size="14"></yukilog-icon>
              <span>${c.pauseRestartBtn}</span>
            </yukilog-button>
          </div>
        </div>
      `,
    );
    host.querySelector('#btn-pause-resume')?.addEventListener('click', () => this.#engine?.togglePause(), opts);
    host.querySelector('#btn-pause-mute')?.addEventListener('click', () => this.#toggleMute(), opts);
    host.querySelector('#btn-pause-restart')?.addEventListener('click', () => this.emit('arcade-request-restart'), opts);
  }

  #renderResult(state, recap, { victory = false } = {}) {
    const host = this.$('#result-overlay');
    if (!host) return;
    if (!state || !recap) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_2077_COPY;
    const opts = { signal: this.signal };
    const scoreText = formatArcadeNumber(state.score);
    const stats = [
      [c.recapTime, recap.timeText],
      [c.recapKills, formatArcadeNumber(recap.kills)],
      [c.recapLevel, c.levelUnit(recap.level)],
      [c.recapEvos, recap.evolutions],
      [c.recapBosses, recap.bosses],
    ];

    host.hidden = false;
    renderInto(
      host,
      html`
        <div class="modal-panel ${victory ? 'is-victory' : ''}">
          <header class="panel-head">
            ${victory ? html`<yukilog-badge size="sm" tone="warn">${c.victoryBadge}</yukilog-badge>` : ''}
            <h3 class="panel-title">${victory ? c.victoryTitle : c.gameOverTitle}</h3>
            <p class="panel-lead">
              ${victory
                ? c.victoryDesc(recap.timeText, formatArcadeNumber(recap.kills), scoreText)
                : c.gameOverDesc(recap.timeText, formatArcadeNumber(recap.kills), scoreText)}
            </p>
          </header>

          <div class="recap-grid">
            ${stats.map(([k, v]) => html`<div class="recap-cell"><span class="recap-k">${k}</span><strong class="recap-v">${v}</strong></div>`)}
          </div>

          <div class="recap-weapons" aria-label="${c.recapLoadout}">
            ${recap.loadout.map(
              (item) => html`
                <yukilog-badge size="sm" tone="${item.evolved ? 'warn' : 'primary'}">
                  ${getWeaponGlyph(item.id, item.lv)} ${getWeaponDisplayName(item.id, item.lv)}${item.evolved ? '' : ` Lv.${item.lv}`}
                </yukilog-badge>
              `,
            )}
          </div>

          <div class="panel-actions">
            ${state.canSubmit
              ? html`<yukilog-button id="btn-res-submit" tone="primary" size="md" pill><yukilog-icon name="trophy" size="14"></yukilog-icon><span>${c.submitBtn}</span></yukilog-button>`
              : ''}
            ${victory
              ? html`<yukilog-button id="btn-res-endless" tone="secondary" size="md" pill><yukilog-icon name="bolt" size="14"></yukilog-icon><span>${c.victoryContinueEndlessBtn}</span></yukilog-button>`
              : ''}
            <yukilog-button id="btn-res-retry" tone="ink" size="md" pill><yukilog-icon name="refresh" size="14"></yukilog-icon><span>${c.retryBtn}</span></yukilog-button>
            <yukilog-button id="btn-res-mode" tone="ghost" size="md" pill><yukilog-icon name="sliders" size="14"></yukilog-icon><span>${c.changeModeBtn}</span></yukilog-button>
          </div>
        </div>
      `,
    );

    host.querySelector('#btn-res-submit')?.addEventListener('click', () => this.emit('arcade-open-leaderboard', { focusInput: true }), opts);
    host.querySelector('#btn-res-endless')?.addEventListener('click', () => {
      host.hidden = true;
      host.replaceChildren();
      this.#selectedVariant = 'endless';
      setLastVariant('2077', 'endless');
      this.#engine?.continueEndlessFromVictory();
    }, opts);
    host.querySelector('#btn-res-retry')?.addEventListener('click', () => this.#startGame(), opts);
    host.querySelector('#btn-res-mode')?.addEventListener('click', () => this.restart(), opts);
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_2077_COPY;

    return html`
      <div class="survivor-root yk-arcade-dark" id="survivor-root">
        <canvas class="arena-canvas" id="arena-canvas"></canvas>
        <div class="xp-rail" aria-hidden="true"><div class="xp-fill" id="xp-fill"></div></div>

        <header class="hud-top">
          <div class="hud-left">
            <div class="loadout-row" id="weapons-row" aria-label="${c.hudWeaponsAria}"></div>
            <div class="loadout-row" id="passives-row" aria-label="${c.hudPassivesAria}"></div>
          </div>
          <div class="hud-center">
            <div class="clock-pill">
              <span class="clock-time" id="hud-time">00:00</span>
              <span class="clock-lv" id="hud-lv">${c.hudLevelPrefix}1</span>
            </div>
            <span class="fury-pill" id="hud-fury" hidden></span>
          </div>
          <div class="hud-right">
            <button type="button" class="hud-icon-btn" id="btn-pause" data-tip="${c.hudPauseTip}" data-tip-pos="bottom" aria-label="${c.hudPauseTip}">II</button>
            <button type="button" class="hud-icon-btn" id="btn-audio" data-tip="${c.hudAudioOnTip}" data-tip-pos="bottom" aria-label="${c.hudAudioOnTip}">
              <yukilog-icon name="music" size="14"></yukilog-icon>
            </button>
          </div>
        </header>

        <div class="wave-banner" id="wave-banner" hidden aria-live="polite"></div>

        <footer class="hud-bottom">
          <div class="hp-pill">
            <span class="hp-label">${c.hudHpLabel}</span>
            <div class="hp-track"><div class="hp-fill" id="hp-fill"></div></div>
            <span class="hp-text" id="hp-text">100 / 100</span>
          </div>
          <button type="button" class="dash-btn" id="btn-dash" data-tip="${c.hudDashTip}" data-tip-pos="left" aria-label="${c.hudDashTip}">
            <span class="dash-fill" id="dash-fill"></span>
            <span class="dash-title">${c.hudDashLabel}</span>
            <span class="dash-sub" id="dash-sub">${c.hudDashReady}</span>
          </button>
        </footer>

        <div class="stage-overlay" id="start-overlay">
          <div class="modal-panel">
            <header class="panel-head">
              <h2 class="panel-title">${c.startHeading}</h2>
              <p class="panel-lead">${c.startLead}</p>
            </header>
            <div class="mode-bar">
              <yukilog-segmented id="seg-mode" size="sm" aria-label="${c.modeAria}"></yukilog-segmented>
              <p class="mode-note" id="mode-note">${c.startModeStandardHint}</p>
            </div>
            <p class="section-label">${c.startStarterTitle}</p>
            <div class="card-grid-3">
              ${STARTER_WEAPON_IDS.map((id) => {
                const spec = findWeapon2077(id);
                const wCopy = c.weapons[id];
                const pCopy = c.passives[spec.partnerPassive];
                return html`
                  <button type="button" class="pick-card tone-${spec.tone} ${id === this.#selectedStarter ? 'is-selected' : ''}" data-starter-id="${id}">
                    <div class="pick-card-top">
                      <span class="pick-glyph" aria-hidden="true">${spec.glyph}</span>
                      <yukilog-badge size="xs" tone="${spec.tone === 'accent' ? 'primary' : spec.tone}">${wCopy.role}</yukilog-badge>
                    </div>
                    <strong class="pick-name">${wCopy.name}</strong>
                    <p class="pick-desc">${wCopy.desc}</p>
                    <span class="evo-chip is-hot">${c.draftNeedsPairHint(pCopy.name)} → 【${wCopy.evoName}】</span>
                  </button>
                `;
              })}
            </div>
            <div class="panel-actions">
              <yukilog-button id="btn-start-run" tone="primary" size="md" pill>
                <yukilog-icon name="play" size="14"></yukilog-icon>
                <span>${c.startBtn}</span>
              </yukilog-button>
            </div>
            <p class="controls-foot">${c.startControlsHint}</p>
          </div>
        </div>

        <div class="stage-overlay" id="draft-overlay" hidden></div>
        <div class="stage-overlay" id="chest-overlay" hidden></div>
        <div class="stage-overlay" id="pause-overlay" hidden></div>
        <div class="stage-overlay" id="result-overlay" hidden></div>
      </div>
    `;
  }

  onRendered() {
    const c = ARCADE_2077_COPY;
    const opts = { signal: this.signal };

    this.#selectedVariant = getLastVariant('2077', 'standard') === 'endless' ? 'endless' : 'standard';
    this.#audio.setMuted(getGameMuted('2077'));
    this.#syncAudioControls();

    const seg = this.$('#seg-mode');
    if (seg) {
      seg.options = [
        { value: 'standard', label: c.variantStandardLabel },
        { value: 'endless', label: c.variantEndlessLabel },
      ];
      seg.value = this.#selectedVariant;
      seg.addEventListener('change', (event) => {
        const next = event.detail?.value;
        if (next === 'standard' || next === 'endless') {
          this.#selectedVariant = next;
          setLastVariant('2077', next);
          this.#syncStartOverlaySelection();
          this.emit('arcade-state', this.getState());
        }
      }, opts);
    }

    for (const btn of this.$$('[data-starter-id]')) {
      btn.addEventListener('click', () => {
        this.#selectedStarter = btn.dataset.starterId;
        this.#syncStartOverlaySelection();
      }, opts);
    }

    this.$('#btn-start-run')?.addEventListener('click', () => this.#startGame(), opts);
    this.$('#btn-pause')?.addEventListener('click', () => this.#engine?.togglePause(), opts);
    this.$('#btn-audio')?.addEventListener('click', () => this.#toggleMute(), opts);
    this.$('#btn-dash')?.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.#engine?.triggerDash();
    }, opts);

    window.addEventListener('keydown', this.#onKeyDown, { capture: true, signal: this.signal });
    window.addEventListener('keyup', this.#onKeyUp, opts);
    window.addEventListener('blur', this.#onWindowBlur, opts);
    document.addEventListener('visibilitychange', this.#onVisibilityChange, opts);

    const canvas = this.$('#arena-canvas');
    const root = this.$('#survivor-root');
    if (canvas) {
      this.#engine = new Sakura2077Engine({
        canvas,
        hostEl: root,
        audio: this.#audio,
        callbacks: {
          onHubState: (state) => this.emit('arcade-state', state),
          onUiTick: (snap) => this.#onUiTick(snap),
          onDraftChange: (draft) => this.#renderDraft(draft),
          onChestChange: (outcome) => this.#renderChest(outcome),
          onPauseChange: (paused) => this.#renderPause(paused),
          onBanner: (text) => this.#showBanner(text),
          onCheckpoint: (snap) => { if (snap) setGameSaveSlot('2077', snap.variant, snap); },
          onVictory: (state, recap) => {
            clearGameSaveSlot('2077', state.variant);
            this.#renderResult(state, recap, { victory: true });
            this.emit('arcade-gameover', state);
          },
          onGameOver: (state, recap) => {
            clearGameSaveSlot('2077', state.variant);
            this.#renderResult(state, recap, { victory: false });
            this.emit('arcade-gameover', state);
          },
        },
      });
      this.#engine.setExternalPaused(this.#paused);

      const toLocal = (event) => {
        const rect = canvas.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
      };
      canvas.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        canvas.setPointerCapture?.(event.pointerId);
        const pt = toLocal(event);
        this.#engine?.handlePointerDown(pt.x, pt.y, event.pointerId);
      }, opts);
      canvas.addEventListener('pointermove', (event) => {
        const pt = toLocal(event);
        this.#engine?.handlePointerMove(pt.x, pt.y, event.pointerId);
      }, opts);
      const release = (event) => {
        if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
        this.#engine?.handlePointerUp(event.pointerId);
      };
      canvas.addEventListener('pointerup', release, opts);
      canvas.addEventListener('pointercancel', release, opts);
    }

    if (root && typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#syncCanvasSize());
      this.#resizeObserver.observe(root);
    }
    requestAnimationFrame(() => this.#syncCanvasSize());

    const saved = getPreferredGameSave('2077');
    if (saved?.data && this.#engine) {
      this.importSave(saved.data);
    } else {
      this.#showStartOverlay();
      this.emit('arcade-state', this.getState());
    }
  }
}

defineElement('yukilog-game-2077', YukilogGame2077);
