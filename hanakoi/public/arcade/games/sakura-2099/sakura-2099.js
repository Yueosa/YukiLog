/**
 * 《夜樱 2099》星轨自动防线游戏插件：<yukilog-game-2099>
 * 严格遵循电玩厅可插拔契约：
 * - 接收 `fullscreen` 与 `paused`；
 * - 暴露 `restart()` 与 `getState()`；
 * - 派发 `arcade-state`、`arcade-gameover`、`arcade-open-leaderboard`；
 * - 严禁内置排行榜 UI 与 localStorage，100% 消费 --yk-* Token 与 <yukilog-*> 组件。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_2099_COPY } from '../../../../shared/copy/arcade-2099.js';
import { toast } from '../../../../shared/components/toast.js';
import { SynthAudio2099 } from './audio.js';
import { findCard2099, findRelic2099 } from './cards.js';
import { Sakura2099Engine } from './engine.js';
import { WEAPONS_2099, findWeapon2099 } from './weapons.js';

const sheet = await loadStyleSheet(new URL('./sakura-2099.css', import.meta.url));

function formatStatValue(key, stats) {
  if (!stats) return '—';
  switch (key) {
    case 'damage': return String(stats.damage);
    case 'fireRate': return `${stats.fireRate.toFixed(2)}/s`;
    case 'critChance': return `${Math.round(stats.critChance * 100)}%`;
    case 'critMult': return `${Math.round(stats.critMult * 100)}%`;
    case 'projectiles': return String(stats.projectiles);
    case 'pierce': return String(stats.pierce);
    case 'bounce': return String(stats.bounce);
    case 'prismForks': return String(stats.prismForks);
    case 'maxHeat': return `${stats.maxHeat.toFixed(1)}×`;
    case 'knockback': return String(stats.knockback);
    case 'waveWidth': return `${stats.waveWidth}°`;
    case 'blastRadius': return `${stats.blastRadius}px`;
    case 'burnDps': return `${stats.burnDps}/s`;
    case 'chainCount': return String(stats.chainCount);
    case 'shockAmp': return `+${Math.round(stats.shockAmp * 100)}%`;
    case 'bladeCount': return String(stats.bladeCount);
    case 'dwellTime': return `${stats.dwellTime.toFixed(1)}s`;
    default: return '—';
  }
}

function rarityTone(rarity) {
  if (rarity === 'mythic') return 'warn';
  if (rarity === 'epic') return 'secondary';
  if (rarity === 'rare') return 'primary';
  return 'default';
}

function weaponBadgeTone(tone) {
  return tone === 'accent' ? 'primary' : tone || 'primary';
}

export class YukilogGame2099 extends YukilogElement {
  static styles = [sheet];

  #shellMounted = false;
  #paused = false;
  #audio = new SynthAudio2099();
  #engine = null;
  #resizeObserver = null;
  #lastWeaponId = 'bow';
  #prevStatSig = new Map();
  #renderedBuildSig = '';
  #renderedStatsWeapon = '';
  #renderedSpeedMult = 1;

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

  /** 大厅 HUD「重开」按钮调用：回到开局 6 选 1 武器选单。 */
  restart() {
    this.#engine?.stop();
    this.#showWeaponSelect();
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
    this.#renderedStatsWeapon = '';

    const selectEl = this.$('#weapon-select-overlay');
    if (selectEl) selectEl.hidden = true;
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
    const wrap = this.$('#arena-canvas-wrap');
    if (!wrap || !this.#engine) return;
    const rect = wrap.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.#engine.resize(rect.width, rect.height);
    }
  }

  #onUiTick(snap) {
    if (!snap || !snap.stats) return;
    const c = ARCADE_2099_COPY;

    // 1. 护盾条与樱核过载条（仅局部改属性与文本，零重建 DOM）
    const shieldPct = Math.max(0, Math.min(100, (snap.shield / Math.max(1, snap.maxShield)) * 100));
    const shieldBar = this.$('#meter-shield-fill');
    const shieldVal = this.$('#meter-shield-val');
    if (shieldBar) {
      shieldBar.style.width = `${shieldPct.toFixed(1)}%`;
      shieldBar.classList.toggle('is-low', shieldPct < 35);
    }
    if (shieldVal) shieldVal.textContent = `${snap.shield} / ${snap.maxShield}`;

    const odBar = this.$('#meter-od-fill');
    const odVal = this.$('#meter-od-val');
    const odLabel = this.$('#meter-od-label');
    if (odBar) {
      odBar.style.width = `${Math.max(0, Math.min(100, snap.overdrivePct))}%`;
      odBar.classList.toggle('is-active', snap.overdriveActive);
    }
    if (odLabel) {
      odLabel.textContent = snap.overdriveActive ? c.overdriveActiveLabel : c.overdriveLabel;
    }
    if (odVal) {
      odVal.textContent = snap.overdriveActive
        ? `${snap.overdriveLeft.toFixed(1)}s`
        : `${snap.overdrivePct}%`;
    }

    // 2. 倍速按钮同步（仅在倍速切换时更新 DOM）
    if (snap.speedMult !== this.#renderedSpeedMult) {
      this.#renderedSpeedMult = snap.speedMult;
      const speedBtn = this.$('#btn-speed');
      if (speedBtn) {
        speedBtn.textContent = c.speedLabel(snap.speedMult);
        speedBtn.setAttribute('tone', snap.speedMult >= 2 ? 'primary' : 'secondary');
      }
    }

    // 3. 武器标题与 6 项实时属性格
    this.#syncStatsPanel(snap.weaponId, snap.stats);

    // 4. 已获遗物与强化卡构筑墙（仅当构筑变更时重渲染）
    this.#syncBuildPanel(snap.cardCounts, snap.ownedRelics);
  }

  #syncStatsPanel(weaponId, stats) {
    const c = ARCADE_2099_COPY;
    const weapon = findWeapon2099(weaponId);
    const keys = ['damage', 'fireRate', 'critChance', 'projectiles', ...weapon.signatureStats];
    const host = this.$('#stats-grid');
    if (!host) return;

    const badge = this.$('#rail-weapon-badge');
    const nameEl = this.$('#rail-weapon-name');
    if (nameEl) nameEl.textContent = weapon.name;
    if (badge) {
      badge.textContent = weapon.role;
      badge.setAttribute('tone', weaponBadgeTone(weapon.tone));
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
                <span class="stat-value">${formatStatValue(key, stats)}</span>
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
      const next = formatStatValue(key, stats);
      if (this.#prevStatSig.get(key) === next) continue;
      this.#prevStatSig.set(key, next);
      const cell = host.querySelector(`[data-stat-key="${key}"]`);
      const valEl = cell?.querySelector('.stat-value');
      if (valEl) valEl.textContent = next;
      if (cell) {
        cell.classList.remove('is-bumped');
        cell.animate?.(
          [
            { transform: 'scale(1)' },
            { transform: 'scale(1.06)' },
            { transform: 'scale(1)' },
          ],
          { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'none' },
        );
      }
    }
  }

  #syncBuildPanel(cardCounts, ownedRelics) {
    const sig = `${[...ownedRelics].join(',')}|${[...cardCounts.entries()].map(([k, v]) => `${k}:${v}`).join(',')}`;
    if (sig === this.#renderedBuildSig) return;
    this.#renderedBuildSig = sig;

    const c = ARCADE_2099_COPY;
    const totalCards = [...cardCounts.values()].reduce((acc, n) => acc + n, 0);
    const countBadge = this.$('#build-count-badge');
    if (countBadge) {
      countBadge.textContent = c.buildCount(totalCards, ownedRelics.size);
    }

    const host = this.$('#build-list');
    if (!host) return;
    if (totalCards === 0 && ownedRelics.size === 0) {
      renderInto(host, html`<p class="build-empty">${c.buildEmpty}</p>`);
      return;
    }

    const relics = [...ownedRelics].map((id) => findRelic2099(id)).filter(Boolean);
    const cards = [...cardCounts.entries()]
      .map(([id, count]) => ({ card: findCard2099(id), count }))
      .filter((item) => item.card);

    renderInto(
      host,
      html`
        ${relics.map(
          (relic) => html`
            <div class="build-item is-mythic" data-tip="${relic.desc}" data-tip-pos="left">
              <span class="build-icon" aria-hidden="true">
                <yukilog-icon name="${relic.icon}" size="14"></yukilog-icon>
              </span>
              <span class="build-name">${relic.name}</span>
              <yukilog-badge size="xs" tone="warn">${c.relicTag}</yukilog-badge>
            </div>
          `,
        )}
        ${cards.map(
          ({ card, count }) => html`
            <div
              class="build-item is-${card.rarity}"
              data-tip="${card.desc}"
              data-tip-pos="left"
            >
              <span class="build-icon" aria-hidden="true">
                <yukilog-icon name="${card.icon}" size="14"></yukilog-icon>
              </span>
              <span class="build-name">${card.name}</span>
              <yukilog-badge size="xs" tone="${rarityTone(card.rarity)}">
                ${c.stackBadge(count)}
              </yukilog-badge>
            </div>
          `,
        )}
      `,
    );
  }

  #renderDraft(draft) {
    const host = this.$('#draft-overlay');
    if (!host) return;
    if (!draft) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_2099_COPY;
    const isBoss = draft.kind === 'boss';
    const cardCounts = this.#engine?.cardCounts || new Map();

    host.hidden = false;
    renderInto(
      host,
      html`
        <div class="draft-panel ${isBoss ? 'is-boss' : ''}">
          <header class="draft-head">
            <yukilog-badge size="sm" tone="${isBoss ? 'warn' : 'secondary'}">
              ${isBoss ? c.draftMythicTag : c.waveUnit(draft.wave)}
            </yukilog-badge>
            <h3 class="draft-title">
              ${isBoss ? c.draftBossTitle(draft.bossName) : c.draftWaveTitle(draft.wave)}
            </h3>
            <p class="draft-lead">${isBoss ? c.draftBossLead : c.draftWaveLead}</p>
          </header>

          <div class="draft-cards">
            ${draft.options.map((opt) => {
              const owned = isBoss ? 0 : cardCounts.get(opt.id) || 0;
              const scopeLabel = isBoss
                ? c.draftMythicTag
                : opt.scope === 'exclusive'
                  ? c.draftExclusiveTag
                  : c.draftUniversalTag;
              return html`
                <button
                  type="button"
                  class="draft-card is-${opt.rarity}"
                  data-draft-id="${opt.id}"
                >
                  <div class="draft-card-top">
                    <span class="draft-card-icon" aria-hidden="true">
                      <yukilog-icon name="${opt.icon}" size="18"></yukilog-icon>
                    </span>
                    <div class="draft-card-tags">
                      <yukilog-badge size="xs" tone="${rarityTone(opt.rarity)}">
                        ${c.rarityLabels[opt.rarity] || opt.rarity}
                      </yukilog-badge>
                      <yukilog-badge size="xs" tone="${opt.scope === 'exclusive' ? 'secondary' : 'default'}">
                        ${scopeLabel}
                      </yukilog-badge>
                    </div>
                  </div>
                  <strong class="draft-card-name">${opt.name}</strong>
                  <p class="draft-card-desc">${opt.desc}</p>
                  ${!isBoss
                    ? html`<span class="draft-card-lv">${c.draftLevelNext(owned, owned + 1)}</span>`
                    : ''}
                </button>
              `;
            })}
          </div>

          ${!isBoss
            ? html`
                <footer class="draft-foot">
                  <yukilog-button
                    id="btn-draft-reroll"
                    size="sm"
                    tone="secondary"
                    pill
                    ?disabled="${draft.rerollsLeft <= 0}"
                  >
                    <yukilog-icon name="refresh" size="13"></yukilog-icon>
                    <span>
                      ${draft.rerollsLeft > 0
                        ? c.draftRerollBtn(draft.rerollsLeft)
                        : c.draftRerollUsed}
                    </span>
                  </yukilog-button>
                </footer>
              `
            : ''}
        </div>
      `,
    );

    for (const btn of host.querySelectorAll('[data-draft-id]')) {
      btn.addEventListener(
        'click',
        () => this.#engine?.selectDraftOption(btn.dataset.draftId),
        { signal: this.signal },
      );
    }
    host.querySelector('#btn-draft-reroll')?.addEventListener(
      'click',
      () => this.#engine?.rerollDraft(),
      { signal: this.signal },
    );
  }

  #renderGameOver(state) {
    const host = this.$('#gameover-overlay');
    if (!host) return;
    if (!state) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_2099_COPY;
    const wave = state.meta?.wave || 1;
    const kills = state.meta?.kills || 0;
    const scoreText = Number(state.score || 0).toLocaleString('en-US');

    host.hidden = false;
    renderInto(
      host,
      html`
        <div class="gameover-card">
          <h3 class="gameover-title">${c.gameOverTitle}</h3>
          <p class="gameover-desc">${c.gameOverDesc(wave, kills, scoreText)}</p>
          <div class="gameover-actions">
            <yukilog-button id="btn-go-submit" tone="primary" size="md" pill>
              <yukilog-icon name="trophy" size="14"></yukilog-icon>
              <span>${c.gameOverSubmitBtn}</span>
            </yukilog-button>
            <yukilog-button id="btn-go-quick" tone="ink" size="md" pill>
              <yukilog-icon name="refresh" size="14"></yukilog-icon>
              <span>${c.gameOverQuickRetryBtn}</span>
            </yukilog-button>
            <yukilog-button id="btn-go-switch" tone="secondary" size="md" pill>
              <yukilog-icon name="gamepad" size="14"></yukilog-icon>
              <span>${c.gameOverRestartBtn}</span>
            </yukilog-button>
          </div>
        </div>
      `,
    );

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
      <div class="stage-split">
        <section class="arena-pane">
          <div class="arena-canvas-wrap" id="arena-canvas-wrap">
            <canvas class="arena-canvas" id="arena-canvas"></canvas>
            <p class="arena-hint">${c.focusHint}</p>

            <div class="weapon-select-overlay" id="weapon-select-overlay">
              <div class="select-panel">
                <header class="select-head">
                  <h2 class="select-title">${c.selectHeading}</h2>
                  <p class="select-lead">${c.selectLead}</p>
                </header>
                <div class="weapon-grid">
                  ${WEAPONS_2099.map(
                    (w) => html`
                      <button
                        type="button"
                        class="weapon-card tone-${w.tone}"
                        data-pick-weapon="${w.id}"
                      >
                        <div class="weapon-card-head">
                          <span class="weapon-glyph" aria-hidden="true">${w.glyph}</span>
                          <div class="weapon-name-col">
                            <strong class="weapon-name">${w.name}</strong>
                            <yukilog-badge size="xs" tone="${weaponBadgeTone(w.tone)}">${w.role}</yukilog-badge>
                          </div>
                        </div>
                        <p class="weapon-desc">${w.desc}</p>
                        <div class="weapon-meta">
                          <span>${c.selectBranchesPrefix}${w.branches}</span>
                          <span>${c.selectOverdrivePrefix}${w.overdrive}</span>
                        </div>
                      </button>
                    `,
                  )}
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

            <div class="meter-block">
              <div class="meter-head">
                <span class="meter-label" id="meter-od-label">${c.overdriveLabel}</span>
                <span class="meter-val" id="meter-od-val">0%</span>
              </div>
              <div class="meter-track">
                <div class="meter-fill is-overdrive" id="meter-od-fill"></div>
              </div>
            </div>
          </section>

          <section class="rail-section">
            <div class="rail-sec-head">
              <span class="rail-sec-title" id="rail-weapon-name">${WEAPONS_2099[0].name}</span>
              <yukilog-badge id="rail-weapon-badge" size="xs" tone="primary">
                ${WEAPONS_2099[0].role}
              </yukilog-badge>
            </div>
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

    // 锁敌策略分段胶囊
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

    // 初始化 Canvas 2D 核心引擎
    const canvas = this.$('#arena-canvas');
    const wrap = this.$('#arena-canvas-wrap');
    if (canvas) {
      this.#engine = new Sakura2099Engine({
        canvas,
        audio: this.#audio,
        callbacks: {
          onHubState: (state) => this.emit('arcade-state', state),
          onUiTick: (snap) => this.#onUiTick(snap),
          onDraftChange: (draft) => this.#renderDraft(draft),
          onGameOver: (state) => {
            this.#renderGameOver(state);
            this.emit('arcade-gameover', state);
          },
          onNotice: (msg) => toast.info(msg),
        },
      });
      this.#engine.setExternalPaused(this.#paused);

      // 指针手动星标集火 & 点击流星彩蛋
      const toLocal = (event) => {
        const rect = canvas.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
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

    if (wrap && typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#syncCanvasSize());
      this.#resizeObserver.observe(wrap);
    }
    requestAnimationFrame(() => this.#syncCanvasSize());

    // 武器开局 6 选 1
    for (const btn of this.$$('[data-pick-weapon]')) {
      btn.addEventListener(
        'click',
        () => this.#startWithWeapon(btn.dataset.pickWeapon),
        opts,
      );
    }

    // 倍速切换
    this.$('#btn-speed')?.addEventListener(
      'click',
      () => {
        const next = (this.#engine?.speedMult || 1) >= 2 ? 1 : 2;
        this.#engine?.setSpeedMult(next);
      },
      opts,
    );

    // 音效开关
    const audioBtn = this.$('#btn-audio');
    audioBtn?.addEventListener(
      'click',
      () => {
        const nextMuted = !this.#audio.muted;
        this.#audio.setMuted(nextMuted);
        if (!nextMuted) this.#audio.unlock();
        audioBtn.classList.toggle('is-muted', nextMuted);
        audioBtn.setAttribute('data-tip', nextMuted ? c.audioOffTip : c.audioOnTip);
        audioBtn.setAttribute('aria-label', nextMuted ? c.audioOffTip : c.audioOnTip);
      },
      opts,
    );

    this.emit('arcade-state', this.getState());
  }
}

defineElement('yukilog-game-2099', YukilogGame2099);
