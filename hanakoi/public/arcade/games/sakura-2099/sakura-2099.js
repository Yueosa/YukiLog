/**
 * 《夜樱 2099》星轨自动防线游戏插件：<yukilog-game-2099>（v3 审核精修版）。
 * - 选武器卡含三维能力条（单体 / 群清 / 控场）；
 * - 悬停强化卡实时在右栏预览属性 `→` 数值变化，支持快捷键 `1/2/3` 选卡、`R` 刷新、`M` 静音；
 * - 右栏构筑墙置顶展示已激活的金色「星轨共鸣」与可叠加 Boss 遗物；
 * - 战败结算卡含主武器、击破 Boss 数、最高单次暴击与 4 路输出占比条。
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
import { computeBuildStats, findCard2099, findRelic2099 } from './cards.js';
import { Sakura2099Engine, WORLD_H, WORLD_W } from './engine.js';
import { WEAPONS_2099, findWeapon2099 } from './weapons.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-2099.css', import.meta.url));

function formatStatValue(key, stats) {
  if (!stats) return '—';
  switch (key) {
    case 'damage': return String(stats.damage);
    case 'fireRate': return `${stats.fireRate.toFixed(2)}/s`;
    case 'critChance': return `${Math.round(stats.critChance * 100)}%`;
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

function renderRatingDots(score) {
  return html`
    <span class="rating-dots" aria-hidden="true">
      ${[1, 2, 3, 4, 5].map((i) => html`<span class="rating-dot ${i <= score ? 'is-on' : ''}"></span>`)}
    </span>
  `;
}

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

    this.#syncStatsPanel(snap.weaponId, snap.stats);
    this.#syncBuildPanel(snap.cardCounts, snap.ownedRelics, snap.stats.synergies || []);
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

  #setDraftPreview(optionId, isBoss) {
    if (!optionId || !this.#engine) {
      this.#previewStats = null;
    } else {
      const nextCards = new Map(this.#engine.cardCounts);
      const nextRelics = new Map(this.#engine.ownedRelics);
      if (isBoss) {
        nextRelics.set(optionId, (nextRelics.get(optionId) || 0) + 1);
      } else {
        nextCards.set(optionId, (nextCards.get(optionId) || 0) + 1);
      }
      this.#previewStats = computeBuildStats(this.#engine.weaponId, nextCards, nextRelics);
    }
    if (this.#engine?.stats) {
      this.#syncStatsPanel(this.#engine.weaponId, this.#engine.stats);
    }
  }

  #syncBuildPanel(cardCounts, ownedRelics, synergies) {
    const sig = `${synergies.map((s) => s.id).join(',')}|${[...ownedRelics.entries()].map(([k, v]) => `${k}:${v}`).join(',')}|${[...cardCounts.entries()].map(([k, v]) => `${k}:${v}`).join(',')}`;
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
    if (!host) return;
    if (totalCards === 0 && totalRelics === 0 && synergies.length === 0) {
      renderInto(host, html`<p class="build-empty">${c.buildEmpty}</p>`);
      return;
    }

    const relics = [...ownedRelics.entries()]
      .map(([id, lv]) => ({ relic: findRelic2099(id), lv }))
      .filter((item) => item.relic);
    const cards = [...cardCounts.entries()]
      .map(([id, count]) => ({ card: findCard2099(id), count }))
      .filter((item) => item.card);

    renderInto(
      host,
      html`
        ${synergies.map(
          (syn) => html`
            <div class="build-item is-synergy" data-tip="${syn.desc}" data-tip-pos="left">
              <span class="build-icon" aria-hidden="true">
                <yukilog-icon name="trophy" size="14"></yukilog-icon>
              </span>
              <span class="build-name">${syn.name}</span>
              <yukilog-badge size="xs" tone="secondary">${c.synergyTag}</yukilog-badge>
            </div>
          `,
        )}
        ${relics.map(
          ({ relic, lv }) => html`
            <div class="build-item is-mythic" data-tip="${relic.desc}" data-tip-pos="left">
              <span class="build-icon" aria-hidden="true">
                <yukilog-icon name="${relic.icon}" size="14"></yukilog-icon>
              </span>
              <span class="build-name">${relic.name}</span>
              <yukilog-badge size="xs" tone="warn">
                ${lv > 1 ? `Lv.${lv}` : c.relicTag}
              </yukilog-badge>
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
      this.#previewStats = null;
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_2099_COPY;
    const isBoss = draft.kind === 'boss';
    const cardCounts = this.#engine?.cardCounts || new Map();
    const ownedRelics = this.#engine?.ownedRelics || new Map();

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
            ${draft.options.map((opt, idx) => {
              const owned = isBoss ? ownedRelics.get(opt.id) || 0 : cardCounts.get(opt.id) || 0;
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
                  <div class="draft-card-foot">
                    <span class="draft-card-lv">${c.draftLevelNext(owned, owned + 1)}</span>
                    <span class="draft-key-hint" aria-hidden="true">${idx + 1}</span>
                  </div>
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
        'pointerenter',
        () => this.#setDraftPreview(btn.dataset.draftId, isBoss),
        { signal: this.signal },
      );
      btn.addEventListener(
        'pointerleave',
        () => this.#setDraftPreview(null, isBoss),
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

    const c = ARCADE_2099_COPY;
    const wave = state.meta?.wave || 1;
    const kills = state.meta?.kills || 0;
    const scoreText = Number(state.score || 0).toLocaleString('en-US');
    const weapon = findWeapon2099(recap?.weaponId || state.meta?.weapon || this.#lastWeaponId);
    const dmg = recap?.dmgBreakdown || { main: 1, dot: 0, relic: 0, patrol: 0 };
    const totalDmg = Math.max(1, dmg.main + dmg.dot + dmg.relic + dmg.patrol);
    const pct = (v) => Math.round((v / totalDmg) * 100);

    host.hidden = false;
    renderInto(
      host,
      html`
        <div class="gameover-card">
          <h3 class="gameover-title">${c.gameOverTitle}</h3>
          <p class="gameover-desc">${c.gameOverDesc(wave, kills, scoreText)}</p>

          <div class="recap-grid">
            <div class="recap-pill">
              <span class="recap-k">${c.recapWeapon}</span>
              <strong class="recap-v">${weapon.name}</strong>
            </div>
            <div class="recap-pill">
              <span class="recap-k">${c.recapBosses}</span>
              <strong class="recap-v">${recap?.bossesKilled || 0}</strong>
            </div>
            <div class="recap-pill">
              <span class="recap-k">${c.recapMaxCrit}</span>
              <strong class="recap-v">${(recap?.maxCrit || 0).toLocaleString('en-US')}</strong>
            </div>
          </div>

          <div class="recap-split">
            <span class="recap-k">${c.recapDamageSplit}</span>
            <div class="recap-bar">
              <span class="recap-seg is-main" style="width:${pct(dmg.main)}%"></span>
              <span class="recap-seg is-dot" style="width:${pct(dmg.dot)}%"></span>
              <span class="recap-seg is-relic" style="width:${pct(dmg.relic)}%"></span>
              <span class="recap-seg is-patrol" style="width:${pct(dmg.patrol)}%"></span>
            </div>
            <div class="recap-legend">
              <span>${c.recapDmgMain} ${pct(dmg.main)}%</span>
              ${dmg.dot > 0 ? html`<span>${c.recapDmgDot} ${pct(dmg.dot)}%</span>` : ''}
              ${dmg.relic > 0 ? html`<span>${c.recapDmgRelic} ${pct(dmg.relic)}%</span>` : ''}
              ${dmg.patrol > 0 ? html`<span>${c.recapDmgPatrol} ${pct(dmg.patrol)}%</span>` : ''}
            </div>
          </div>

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
                        <div class="weapon-ratings">
                          <span class="rating-row"><em>${c.ratingSingle}</em>${renderRatingDots(w.ratings.single)}</span>
                          <span class="rating-row"><em>${c.ratingCrowd}</em>${renderRatingDots(w.ratings.crowd)}</span>
                          <span class="rating-row"><em>${c.ratingControl}</em>${renderRatingDots(w.ratings.control)}</span>
                        </div>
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
