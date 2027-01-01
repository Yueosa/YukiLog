/**
 * 《夜樱 2099》星轨自动防线游戏插件：<yukilog-game-2099>（0.8× 大视野 · 双路线派生构筑版）。
 * - 5 把主武器选武卡（居中 3+2 网格）+ 三维能力条；
 * - 右栏内嵌实时派生/终极进化进度条与可选路线悬停预览，悬停抽卡实时预览属性 `→` 变化；
 * - 支持波次 3 选 1、武器 7 卡解锁双路线派生 2 选 1、派生 4 卡终极进化与通用卡无限叠加进化。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_2099_COPY } from '../../copy/arcade-2099.js';
import { toast } from '../../../../shared/ui/toast.js';
import {
  clearGameSaveSlot,
  getGameMuted,
  getGameSaveSlot,
  setGameMuted,
  setGameSaveSlot,
  validateGameSlot,
} from '../../saves.js';
import { SynthAudio2099 } from './audio.js';
import { computeBuildStats } from './cards.js';
import { Sakura2099Engine, WORLD_H, WORLD_W } from './engine.js';
import { WEAPONS_2099, findBranch2099, findWeapon2099 } from './weapons.js';
import {
  formatStatValue,
  renderBuildListView,
  renderDraftOverlayView,
  renderEvoPanelView,
  renderGameOverView,
  renderWeaponGridView,
  weaponBadgeTone,
} from './views.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-2099.css', import.meta.url));

export class YukilogGame2099 extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];

  #shellMounted = false;
  #paused = false;
  #audio = new SynthAudio2099();
  #engine = null;
  #resizeObserver = null;
  #lastWeaponId = 'bow';
  #prevStatSig = new Map();
  #renderedBuildSig = '';
  #renderedEvoSig = '';
  #renderedStatsWeapon = '';
  #renderedSpeedMult = 1;
  #previewStats = null;

  set paused(val) {
    this.#paused = Boolean(val);
    this.#engine?.setExternalPaused(this.#paused);
  }
  get paused() {
    return this.#paused;
  }

  onDisconnect() {
    this.#engine?.stop();
    this.#engine = null;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#audio.destroy();
  }

  /** 公共插件接口：导出当前波次/抽卡检查点存档。 */
  exportSave() {
    return this.#engine?.exportSnapshot?.() || null;
  }

  /** 公共插件接口：热加载并恢复一份已校验的波次/抽卡检查点。 */
  importSave(rawSlot) {
    const slot = validateGameSlot('2099', rawSlot);
    if (!slot || !this.#engine) return false;
    this.#lastWeaponId = findWeapon2099(slot.weaponId).id;
    this.#prevStatSig.clear();
    this.#renderedBuildSig = '';
    this.#renderedEvoSig = '';
    this.#renderedStatsWeapon = '';
    this.#previewStats = null;

    const selectEl = this.$('#weapon-select-overlay');
    if (selectEl) selectEl.hidden = true;
    this.$('#arena-canvas-wrap')?.classList.remove('is-overdrive');
    this.#renderGameOver(null);

    const seg = this.$('#seg-target');
    if (seg && slot.targetMode) seg.value = slot.targetMode;

    this.#syncCanvasSize();
    const ok = this.#engine.restoreSnapshot(slot);
    if (ok) {
      setGameSaveSlot('2099', 'endless', this.#engine.exportSnapshot() || slot);
    }
    return ok;
  }

  restart() {
    clearGameSaveSlot('2099', 'endless');
    this.#engine?.resetToIdle();
    this.#previewStats = null;
    this.#renderedEvoSig = '';
    this.#renderedBuildSig = '';
    this.#showWeaponSelect();
    this.$('#arena-canvas-wrap')?.classList.remove('is-overdrive');
    this.#renderDraft(null);
    this.#renderGameOver(null);
    this.emit('arcade-state', this.getState());
  }

  getState() {
    if (this.#engine && this.#engine.phase !== 'idle') {
      return this.#engine.getHubState();
    }
    const c = ARCADE_2099_COPY;
    return {
      score: 0,
      canSubmit: false,
      canUndo: false,
      variant: 'endless',
      durationMs: 0,
      meta: { wave: 1, kills: 0, weapon: this.#lastWeaponId, relics: 0, cards: 0 },
      metrics: [
        { key: 'score', label: c.scoreLabel, value: '0', tone: 'primary' },
        { key: 'wave', label: c.waveLabel, value: c.waveUnit(1), tone: 'secondary' },
        { key: 'kills', label: c.killsLabel, value: '0', tone: 'default' },
      ],
    };
  }

  #startWithWeapon(weaponId) {
    this.#lastWeaponId = findWeapon2099(weaponId).id;
    this.#audio.unlock();
    this.#prevStatSig.clear();
    this.#renderedBuildSig = '';
    this.#renderedEvoSig = '';
    this.#renderedStatsWeapon = '';
    this.#previewStats = null;

    const selectEl = this.$('#weapon-select-overlay');
    if (selectEl) selectEl.hidden = true;
    this.$('#arena-canvas-wrap')?.classList.remove('is-overdrive');
    this.#renderDraft(null);
    this.#renderGameOver(null);

    this.#syncCanvasSize();
    this.#engine?.startRun(this.#lastWeaponId);
  }

  #showWeaponSelect() {
    const selectEl = this.$('#weapon-select-overlay');
    if (selectEl) selectEl.hidden = false;
  }

  #syncCanvasSize() {
    const canvas = this.$('#arena-canvas');
    if (!canvas || !this.#engine) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.#engine.resize(rect.width, rect.height);
    }
  }

  #toggleMute() {
    const nextMuted = !this.#audio.muted;
    this.#audio.setMuted(nextMuted);
    if (!nextMuted) this.#audio.unlock();
    setGameMuted('2099', nextMuted);
    this.#syncAudioButton();
  }

  #syncAudioButton() {
    const c = ARCADE_2099_COPY;
    const muted = this.#audio.muted;
    const audioBtn = this.$('#btn-audio');
    if (audioBtn) {
      audioBtn.classList.toggle('is-muted', muted);
      audioBtn.setAttribute('data-tip', muted ? c.audioOffTip : c.audioOnTip);
      audioBtn.setAttribute('aria-label', muted ? c.audioOffTip : c.audioOnTip);
    }
  }

  #onKeyDown = (event) => {
    if (this.#paused || event.defaultPrevented) return;
    const tag = event.target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;

    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      this.#toggleMute();
      return;
    }

    if ((event.code === 'Space' || event.key === ' ') && this.#engine?.phase === 'playing') {
      event.preventDefault();
      this.#engine.triggerOverdrive();
      return;
    }

    const draft = this.#engine?.draft;
    if (this.#engine?.phase === 'draft' && draft) {
      if (event.key === '1' || event.key === '2' || event.key === '3') {
        const opt = draft.options[Number(event.key) - 1];
        if (opt) {
          event.preventDefault();
          this.#previewStats = null;
          this.#engine.selectDraftOption(opt.id);
        }
        return;
      }
      if ((event.key === 'r' || event.key === 'R') && draft.rerollsLeft > 0) {
        event.preventDefault();
        this.#previewStats = null;
        this.#engine.rerollDraft();
      }
    }
  };

  #onUiTick(snap) {
    if (!snap || !snap.stats) return;
    const c = ARCADE_2099_COPY;

    const shieldPct = Math.max(0, Math.min(100, (snap.shield / Math.max(1, snap.maxShield)) * 100));
    const shieldBar = this.$('#meter-shield-fill');
    const shieldVal = this.$('#meter-shield-val');
    if (shieldBar) {
      shieldBar.style.width = `${shieldPct.toFixed(1)}%`;
      shieldBar.classList.toggle('is-low', shieldPct < 35);
    }
    if (shieldVal) shieldVal.textContent = `${snap.shield} / ${snap.maxShield}`;

    const odBtn = this.$('#btn-overdrive');
    const odBar = this.$('#meter-od-fill');
    const odVal = this.$('#meter-od-val');
    const odLabel = this.$('#meter-od-label');
    const odReady = Boolean(snap.overdriveReady && !snap.overdriveActive);
    if (odBtn) {
      odBtn.classList.toggle('is-ready', odReady);
      if (odReady) {
        odBtn.setAttribute('data-tip', c.overdriveReadyTip);
      } else {
        odBtn.removeAttribute('data-tip');
      }
    }
    if (odBar) {
      odBar.style.width = `${Math.max(0, Math.min(100, snap.overdrivePct))}%`;
      odBar.classList.toggle('is-active', Boolean(snap.overdriveActive));
      odBar.classList.toggle('is-ready', odReady);
    }
    this.$('#arena-canvas-wrap')?.classList.toggle('is-overdrive', Boolean(snap.overdriveActive));
    if (odLabel) {
      odLabel.textContent = snap.overdriveActive
        ? c.overdriveActiveLabel
        : odReady
          ? c.overdriveReadyLabel
          : c.overdriveLabel;
    }
    if (odVal) {
      odVal.textContent = snap.overdriveActive
        ? `${snap.overdriveLeft.toFixed(1)}s`
        : odReady
          ? c.overdriveReadyAction
          : `${snap.overdrivePct}%`;
    }

    if (snap.speedMult !== this.#renderedSpeedMult) {
      this.#renderedSpeedMult = snap.speedMult;
      const speedBtn = this.$('#btn-speed');
      if (speedBtn) {
        speedBtn.textContent = c.speedLabel(snap.speedMult);
        const tone = snap.speedMult >= 3 ? 'warn' : snap.speedMult >= 2 ? 'primary' : 'secondary';
        speedBtn.setAttribute('tone', tone);
      }
    }

    this.#syncEvoPanel(snap.weaponId, snap.branchId, snap.stats);
    this.#syncStatsPanel(snap.weaponId, snap.branchId, snap.stats);
    this.#syncBuildPanel(snap.cardCounts, snap.ownedRelics, snap.stats);
  }

  #syncEvoPanel(weaponId, branchId, stats) {
    const sig = `${weaponId}|${branchId || ''}|${stats.weaponUpgradeCount}|${stats.branchCardCount}|${stats.branchUltimate ? 1 : 0}`;
    if (sig === this.#renderedEvoSig) return;
    this.#renderedEvoSig = sig;

    const host = this.$('#rail-evo-box');
    if (!host) return;
    const { pct, content } = renderEvoPanelView(weaponId, branchId, stats);
    renderInto(host, content);
    const fillEl = host.querySelector('#rail-evo-fill');
    if (fillEl) fillEl.style.width = `${pct}%`;
  }

  #syncStatsPanel(weaponId, branchId, stats) {
    const c = ARCADE_2099_COPY;
    const weapon = findWeapon2099(weaponId);
    const branch = findBranch2099(branchId);
    const keys = ['damage', 'fireRate', 'critChance', 'projectiles', ...weapon.signatureStats];
    const host = this.$('#stats-grid');
    if (!host) return;

    const badge = this.$('#rail-weapon-badge');
    const nameEl = this.$('#rail-weapon-name');
    if (nameEl) {
      nameEl.textContent = branch
        ? stats.branchUltimate
          ? `✦ ${branch.ultimateName}`
          : `${weapon.shortName} · ${branch.name}`
        : weapon.name;
    }
    if (badge) {
      badge.textContent = stats.branchUltimate
        ? c.evoUltimateBadge
        : branch
          ? branch.shortName
          : weapon.role;
      badge.setAttribute(
        'tone',
        stats.branchUltimate ? 'warn' : weaponBadgeTone(branch?.tone || weapon.tone),
      );
    }

    if (this.#renderedStatsWeapon !== weaponId) {
      this.#renderedStatsWeapon = weaponId;
      renderInto(
        host,
        html`
          ${keys.map(
            (key) => html`
              <div class="stat-cell" data-stat-key="${key}">
                <span class="stat-label">${c.statLabels[key] || key}</span>
                <span class="stat-value-row">
                  <span class="stat-value">${formatStatValue(key, stats)}</span>
                  <span class="stat-preview" hidden></span>
                </span>
              </div>
            `,
          )}
        `,
      );
      for (const key of keys) {
        this.#prevStatSig.set(key, formatStatValue(key, stats));
      }
      return;
    }

    for (const key of keys) {
      const cell = host.querySelector(`[data-stat-key="${key}"]`);
      if (!cell) continue;
      const curText = formatStatValue(key, stats);
      const valEl = cell.querySelector('.stat-value');
      const prevEl = cell.querySelector('.stat-preview');

      if (this.#prevStatSig.get(key) !== curText) {
        this.#prevStatSig.set(key, curText);
        if (valEl) valEl.textContent = curText;
        cell.animate?.(
          [{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }],
          { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'none' },
        );
      }

      if (prevEl) {
        const nextText = this.#previewStats ? formatStatValue(key, this.#previewStats) : curText;
        if (this.#previewStats && nextText !== curText) {
          prevEl.hidden = false;
          prevEl.textContent = `→ ${nextText}`;
          const curNum = Number(stats[key]);
          const nextNum = Number(this.#previewStats[key]);
          prevEl.classList.toggle('is-down', Number.isFinite(curNum) && Number.isFinite(nextNum) && nextNum < curNum);
        } else {
          prevEl.hidden = true;
          prevEl.textContent = '';
        }
      }
    }
  }

  #setDraftPreview(optionId, draftKind) {
    if (!optionId || !this.#engine) {
      this.#previewStats = null;
    } else {
      const nextCards = new Map(this.#engine.cardCounts);
      const nextRelics = new Map(this.#engine.ownedRelics);
      let nextBranchId = this.#engine.branchId;
      if (draftKind === 'boss') {
        nextRelics.set(optionId, (nextRelics.get(optionId) || 0) + 1);
      } else if (draftKind === 'branch') {
        nextBranchId = optionId;
      } else {
        nextCards.set(optionId, (nextCards.get(optionId) || 0) + 1);
      }
      this.#previewStats = computeBuildStats(this.#engine.weaponId, nextBranchId, nextCards, nextRelics);
    }
    if (this.#engine?.stats) {
      this.#syncStatsPanel(this.#engine.weaponId, this.#engine.branchId, this.#engine.stats);
    }
  }

  #syncBuildPanel(cardCounts, ownedRelics, stats) {
    const synergies = stats?.synergies || [];
    const evos = stats?.evolvedUniversals || [];
    const sig = `${synergies.map((s) => s.id).join(',')}|${evos.join(',')}|${[...ownedRelics.entries()].map(([k, v]) => `${k}:${v}`).join(',')}|${[...cardCounts.entries()].map(([k, v]) => `${k}:${v}`).join(',')}`;
    if (sig === this.#renderedBuildSig) return;
    this.#renderedBuildSig = sig;

    const c = ARCADE_2099_COPY;
    const totalCards = [...cardCounts.values()].reduce((acc, n) => acc + n, 0);
    const totalRelics = [...ownedRelics.values()].reduce((acc, n) => acc + n, 0);
    const countBadge = this.$('#build-count-badge');
    if (countBadge) {
      countBadge.textContent = c.buildCount(totalCards, totalRelics);
    }

    const host = this.$('#build-list');
    if (host) {
      renderInto(host, renderBuildListView(cardCounts, ownedRelics, stats));
    }
  }

  #renderDraft(draft) {
    const host = this.$('#draft-overlay');
    if (!host) return;
    if (!draft) {
      this.#previewStats = null;
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const kind = draft.kind;
    host.hidden = false;
    renderInto(
      host,
      renderDraftOverlayView({
        draft,
        weaponId: this.#engine?.weaponId || this.#lastWeaponId,
        branchId: this.#engine?.branchId || null,
        curStats: this.#engine?.stats || null,
        cardCounts: this.#engine?.cardCounts || new Map(),
        ownedRelics: this.#engine?.ownedRelics || new Map(),
      }),
    );

    for (const bar of host.querySelectorAll('[data-bar-pct]')) {
      bar.style.width = `${bar.dataset.barPct || 0}%`;
    }

    for (const btn of host.querySelectorAll('[data-draft-id]')) {
      btn.addEventListener(
        'pointerenter',
        () => this.#setDraftPreview(btn.dataset.draftId, kind),
        { signal: this.signal },
      );
      btn.addEventListener(
        'pointerleave',
        () => this.#setDraftPreview(null, kind),
        { signal: this.signal },
      );
      btn.addEventListener(
        'click',
        () => {
          this.#previewStats = null;
          this.#engine?.selectDraftOption(btn.dataset.draftId);
        },
        { signal: this.signal },
      );
    }
    host.querySelector('#btn-draft-reroll')?.addEventListener(
      'click',
      () => {
        this.#previewStats = null;
        this.#engine?.rerollDraft();
      },
      { signal: this.signal },
    );
  }

  #renderGameOver(state, recap = null) {
    const host = this.$('#gameover-overlay');
    if (!host) return;
    if (!state) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    host.hidden = false;
    renderInto(host, renderGameOverView(state, recap, this.#lastWeaponId));
    for (const seg of host.querySelectorAll('[data-bar-pct]')) {
      seg.style.width = `${seg.dataset.barPct || 0}%`;
    }

    host.querySelector('#btn-go-submit')?.addEventListener(
      'click',
      () => this.emit('arcade-open-leaderboard', { focusInput: true }),
      { signal: this.signal },
    );
    host.querySelector('#btn-go-quick')?.addEventListener(
      'click',
      () => this.#startWithWeapon(this.#lastWeaponId),
      { signal: this.signal },
    );
    host.querySelector('#btn-go-switch')?.addEventListener(
      'click',
      () => this.restart(),
      { signal: this.signal },
    );
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_2099_COPY;

    return html`
      <div class="stage-split arcade-dark-scope">
        <section class="arena-pane">
          <div class="arena-stage" id="arena-stage">
            <div class="arena-canvas-wrap" id="arena-canvas-wrap">
              <canvas class="arena-canvas" id="arena-canvas"></canvas>
              <p class="arena-hint">${c.focusHint}</p>
            </div>

            <div class="weapon-select-overlay" id="weapon-select-overlay">
              <div class="select-panel">
                <header class="select-head">
                  <h2 class="select-title">${c.selectHeading}</h2>
                  <p class="select-lead">${c.selectLead}</p>
                </header>
                <div class="weapon-grid">
                  ${renderWeaponGridView()}
                </div>
              </div>
            </div>

            <div class="draft-overlay" id="draft-overlay" hidden></div>
            <div class="gameover-overlay" id="gameover-overlay" hidden></div>
          </div>
        </section>

        <aside class="build-rail" aria-label="${c.railControlsAria}">
          <div class="rail-controls">
            <yukilog-segmented id="seg-target" size="sm" value="nearest"></yukilog-segmented>
            <div class="rail-control-btns">
              <yukilog-button
                id="btn-speed"
                size="sm"
                tone="secondary"
                pill
                data-tip="${c.speedTip}"
                data-tip-pos="bottom"
              >
                ${c.speedLabel(1)}
              </yukilog-button>
              <yukilog-button
                id="btn-audio"
                size="sm"
                tone="ghost"
                icon
                pill
                data-tip="${c.audioOnTip}"
                data-tip-pos="bottom"
                aria-label="${c.audioOnTip}"
              >
                <yukilog-icon name="music" size="15"></yukilog-icon>
              </yukilog-button>
            </div>
          </div>

          <section class="rail-vitals">
            <div class="meter-block">
              <div class="meter-head">
                <span class="meter-label">${c.shieldLabel}</span>
                <span class="meter-val" id="meter-shield-val">100 / 100</span>
              </div>
              <div class="meter-track">
                <div class="meter-fill is-shield" id="meter-shield-fill"></div>
              </div>
            </div>

            <button
              type="button"
              class="meter-block meter-od-btn"
              id="btn-overdrive"
              data-tip-pos="left"
            >
              <div class="meter-head">
                <span class="meter-label" id="meter-od-label">${c.overdriveLabel}</span>
                <span class="meter-val" id="meter-od-val">0%</span>
              </div>
              <div class="meter-track">
                <div class="meter-fill is-overdrive" id="meter-od-fill"></div>
              </div>
            </button>
          </section>

          <section class="rail-section">
            <div class="rail-sec-head">
              <span class="rail-sec-title" id="rail-weapon-name">${WEAPONS_2099[0].name}</span>
              <yukilog-badge id="rail-weapon-badge" size="xs" tone="primary">
                ${WEAPONS_2099[0].role}
              </yukilog-badge>
            </div>
            <div class="rail-evo-box" id="rail-evo-box"></div>
            <div class="stats-grid" id="stats-grid"></div>
          </section>

          <section class="rail-section rail-build-sec">
            <div class="rail-sec-head">
              <span class="rail-sec-title">${c.buildHeading}</span>
              <yukilog-badge id="build-count-badge" size="xs" tone="default">
                ${c.buildCount(0, 0)}
              </yukilog-badge>
            </div>
            <div class="build-list" id="build-list">
              <p class="build-empty">${c.buildEmpty}</p>
            </div>
          </section>
        </aside>
      </div>
    `;
  }

  onRendered() {
    const c = ARCADE_2099_COPY;
    const opts = { signal: this.signal };
    window.addEventListener('keydown', this.#onKeyDown, opts);

    const seg = this.$('#seg-target');
    if (seg) {
      seg.options = c.targets;
      seg.value = 'nearest';
      seg.addEventListener(
        'change',
        (event) => {
          const next = event.detail?.value;
          if (next) this.#engine?.setTargetMode(next);
        },
        opts,
      );
    }

    this.#audio.setMuted(getGameMuted('2099'));
    this.#syncAudioButton();

    const canvas = this.$('#arena-canvas');
    const stage = this.$('#arena-stage');
    if (canvas) {
      this.#engine = new Sakura2099Engine({
        canvas,
        audio: this.#audio,
        callbacks: {
          onHubState: (state) => this.emit('arcade-state', state),
          onUiTick: (snap) => this.#onUiTick(snap),
          onDraftChange: (draft) => this.#renderDraft(draft),
          onCheckpoint: (snap) => {
            if (snap) setGameSaveSlot('2099', 'endless', snap);
          },
          onGameOver: (state, recap) => {
            clearGameSaveSlot('2099', 'endless');
            this.#renderGameOver(state, recap);
            this.emit('arcade-gameover', state);
          },
          onNotice: (msg) => toast.info(msg),
        },
      });
      this.#engine.setExternalPaused(this.#paused);

      const toLocal = (event) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: (event.clientX - rect.left) * (WORLD_W / Math.max(1, rect.width)),
          y: (event.clientY - rect.top) * (WORLD_H / Math.max(1, rect.height)),
        };
      };
      canvas.addEventListener(
        'pointerdown',
        (event) => {
          if (event.button !== 0 && event.pointerType === 'mouse') return;
          const pt = toLocal(event);
          this.#engine?.handlePointerDown(pt.x, pt.y);
        },
        opts,
      );
      canvas.addEventListener(
        'pointermove',
        (event) => {
          const pt = toLocal(event);
          this.#engine?.handlePointerMove(pt.x, pt.y);
        },
        opts,
      );
      const release = () => this.#engine?.handlePointerUp();
      canvas.addEventListener('pointerup', release, opts);
      canvas.addEventListener('pointerleave', release, opts);
      canvas.addEventListener('pointercancel', release, opts);
    }

    if (typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#syncCanvasSize());
      if (canvas) this.#resizeObserver.observe(canvas);
      if (stage) this.#resizeObserver.observe(stage);
    }
    requestAnimationFrame(() => this.#syncCanvasSize());

    for (const btn of this.$$('[data-pick-weapon]')) {
      btn.addEventListener('click', () => this.#startWithWeapon(btn.dataset.pickWeapon), opts);
    }

    this.$('#btn-speed')?.addEventListener(
      'click',
      () => {
        const cur = this.#engine?.speedMult || 1;
        const next = cur === 1 ? 2 : cur === 2 ? 3 : 1;
        this.#engine?.setSpeedMult(next);
      },
      opts,
    );

    this.$('#btn-overdrive')?.addEventListener('click', () => this.#engine?.triggerOverdrive(), opts);
    this.$('#btn-audio')?.addEventListener('click', () => this.#toggleMute(), opts);

    const saved = getGameSaveSlot('2099', 'endless');
    if (saved && this.#engine) {
      this.importSave(saved);
    } else {
      this.emit('arcade-state', this.getState());
    }
  }
}

defineElement('yukilog-game-2099', YukilogGame2099);
