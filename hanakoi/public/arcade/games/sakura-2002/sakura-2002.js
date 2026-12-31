/**
 * 《夜樱 2002》中英双模星空打字防线游戏插件：<yukilog-game-2002>。
 * - 72:28 左右分栏全屏沉浸舞台：左侧星夜极光与水晶键帽 Canvas 2D 画布，右侧终端遥测面板；
 * - 4 大精选词库（极客 / 英文 / 古风诗意 / 赛博日常），中文词库无缝支持拼音直敲与中文输入法直打；
 * - 严格遵守电玩厅插件契约：零排行榜 UI、接入统一波次检查点存档、永不拦截 Escape、paused 时 100% 键盘静默。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_2002_COPY } from '../../copy/arcade-2002.js';
import { toast } from '../../../../shared/ui/toast.js';
import {
  clearGameSaveSlot,
  getGameMuted,
  getGameSaveSlot,
  getLastVariant,
  setGameMuted,
  setGameSaveSlot,
  setLastVariant,
  validateGameSlot,
} from '../../saves.js';
import { SynthAudio2002 } from './audio.js';
import { Sakura2002Engine, createIdleHubState2002 } from './engine.js';
import { isChineseVariant2002, normalizeVariant2002 } from './words.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../../../shared/tokens/game.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./sakura-2002.css', import.meta.url));

function enemyBadgeTone(kind) {
  if (kind === 'boss' || kind === 'cruiser') return 'secondary';
  if (kind === 'comet') return 'warn';
  if (kind === 'carrier') return 'primary';
  return 'default';
}

export class YukilogGame2002 extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];
  static observedAttributes = ['fullscreen', 'paused'];

  #shellMounted = false;
  #paused = false;
  #variant = 'geek';
  #audio = new SynthAudio2002();
  #engine = null;
  #resizeObserver = null;

  #renderedFeedSig = '';
  #prevCombo = 0;
  #prevEmpReady = null;
  #imeNotified = false;
  #composing = false;
  #resumeSlot = null;

  get fullscreen() {
    return this.hasAttribute('fullscreen');
  }
  set fullscreen(val) {
    this.toggleAttribute('fullscreen', Boolean(val));
  }

  get paused() {
    return this.#paused;
  }
  set paused(val) {
    const next = Boolean(val);
    if (next === this.#paused) return;
    this.#paused = next;
    this.#engine?.setExternalPaused(this.#paused);
    if (this.#paused) {
      this.#blurOwnInputs();
    } else if (isChineseVariant2002(this.#variant) && this.#engine?.phase === 'playing') {
      this.#focusImeInput();
    } else {
      this.#blurDeepActive();
    }
    this.#syncPauseOverlay();
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'paused') {
      this.paused = next !== null && next !== 'false';
      return;
    }
    if (name === 'fullscreen') {
      requestAnimationFrame(() => this.#syncCanvasSize());
    }
  }

  onDisconnect() {
    this.#engine?.stop();
    this.#engine = null;
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#audio.destroy();
  }

  /** 穿透多层 Shadow DOM 递归失焦，防止空格/回车误触发工具栏或分段胶囊按钮。 */
  #blurDeepActive() {
    let cur = document.activeElement;
    const chain = [];
    for (let guard = 0; cur && guard < 12; guard += 1) {
      chain.push(cur);
      const next = cur.shadowRoot?.activeElement || null;
      if (!next || next === cur) break;
      cur = next;
    }
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      if (typeof chain[i].blur === 'function') chain[i].blur();
    }
  }

  #blurOwnInputs() {
    this.#composing = false;
    this.#updateImePill('');
    for (const sel of ['#ime-key-input', '#mobile-key-input']) {
      const el = this.$(sel);
      if (el) {
        el.value = '';
        el.blur();
      }
    }
  }

  #focusImeInput({ allowTouch = false } = {}) {
    if (this.#paused || !isChineseVariant2002(this.#variant)) return;
    const phase = this.#engine?.phase || 'ready';
    if (phase !== 'playing' && phase !== 'ready') return;
    if (!allowTouch && window.matchMedia?.('(pointer: coarse)')?.matches) return;
    this.$('#ime-key-input')?.focus({ preventScroll: true });
  }

  #restoreFocusAfterButton() {
    if (isChineseVariant2002(this.#variant) && this.#engine?.phase === 'playing') {
      this.#focusImeInput();
    } else {
      this.#blurDeepActive();
    }
  }

  #updateImePill(composingText = '') {
    const c = ARCADE_2002_COPY;
    const pill = this.$('#ime-pill');
    const textEl = this.$('#ime-status');
    if (!pill || !textEl) return;
    const active = Boolean(composingText);
    pill.classList.toggle('is-composing', active);
    textEl.textContent = active ? c.imePillComposing(composingText) : c.imePillReady;
  }

  #syncInputModeUi() {
    const c = ARCADE_2002_COPY;
    const isZh = isChineseVariant2002(this.#variant);
    const showPill = isZh && (this.#engine?.phase || 'ready') === 'playing';
    const pill = this.$('#ime-pill');
    if (pill) {
      pill.hidden = !showPill;
      if (!showPill) this.#updateImePill('');
    }
    const hint = this.$('#arena-hint');
    if (hint) hint.textContent = isZh ? c.arenaHintZh : c.arenaHint;
  }

  #syncEmpButton(ready) {
    const empBtn = this.$('#btn-emp');
    if (!empBtn) return;
    const c = ARCADE_2002_COPY;
    this.#prevEmpReady = Boolean(ready);
    empBtn.disabled = !this.#prevEmpReady;
    empBtn.setAttribute('tone', this.#prevEmpReady ? 'primary' : 'secondary');
    const labelEl = empBtn.querySelector('.emp-btn-label');
    if (labelEl) labelEl.textContent = this.#prevEmpReady ? c.empTriggerBtn : c.empChargingBtn;
  }

  #resetUiCounters(combo = 0) {
    this.#renderedFeedSig = null;
    this.#prevCombo = combo;
    this.#prevEmpReady = null;
  }

  /** 公共插件接口：导出当前波次检查点存档。 */
  exportSave() {
    if (this.#engine?.phase === 'gameover') return null;
    return this.#engine?.exportSnapshot?.() || this.#resumeSlot || null;
  }

  /** 公共插件接口：热加载一份已校验的波次检查点并停留在安全就绪层等待开火。 */
  importSave(rawSlot) {
    const slot = validateGameSlot('2002', rawSlot);
    if (!slot) return false;
    this.#variant = normalizeVariant2002(slot.variant);
    this.#resumeSlot = slot;
    setLastVariant('2002', this.#variant);
    setGameSaveSlot('2002', this.#variant, slot);
    this.#resetUiCounters(slot.combo || 0);
    this.#syncVariantControls();
    this.#renderGameOver(null);
    this.#syncReadyOverlayCopy();
    this.#showReadyOverlay(true);
    this.#syncPauseOverlay();
    this.#engine?.loadCheckpointReady(slot);
    this.#syncInputModeUi();
    this.emit('arcade-state', this.getState());
    return true;
  }

  #syncReadyOverlayCopy() {
    const c = ARCADE_2002_COPY;
    const isZh = isChineseVariant2002(this.#variant);
    const slot = this.#resumeSlot && this.#resumeSlot.variant === this.#variant ? this.#resumeSlot : null;
    const badgeEl = this.$('#ready-badge');
    if (badgeEl) {
      badgeEl.textContent = slot ? c.resumeBadge(slot.wave) : c.readyBadge;
      badgeEl.setAttribute('tone', slot ? 'warn' : 'secondary');
    }
    const leadEl = this.$('#ready-lead');
    if (leadEl) {
      leadEl.textContent = slot
        ? c.resumeMeta(Number(slot.score || 0).toLocaleString('en-US'), slot.words || 0, slot.shield || 4)
        : c.readyLead;
    }
    const btnLabelEl = this.$('#btn-start-label');
    if (btnLabelEl) btnLabelEl.textContent = slot ? c.resumeStartBtn(slot.wave) : c.readyStartBtn;
    const hintEl = this.$('#ready-start-hint');
    if (hintEl) {
      hintEl.textContent = slot
        ? (isZh ? c.resumeStartHintZh : c.resumeStartHint)
        : (isZh ? c.readyStartHintZh : c.readyStartHint);
    }
  }

  restart() {
    this.#blurOwnInputs();
    this.#blurDeepActive();
    clearGameSaveSlot('2002', this.#variant);
    this.#resumeSlot = null;
    this.#resetUiCounters(0);
    this.#syncEmpButton(false);
    this.#renderGameOver(null);
    this.#syncReadyOverlayCopy();
    this.#showReadyOverlay(true);
    this.#syncPauseOverlay();
    this.#engine?.resetToReady(this.#variant);
    this.#syncInputModeUi();
    this.#focusImeInput();
    this.emit('arcade-state', this.getState());
  }

  getState() {
    return this.#engine ? this.#engine.getHubState() : createIdleHubState2002(this.#variant);
  }

  #selectVariant(nextRaw, { fromRail = false } = {}) {
    this.#blurOwnInputs();
    this.#blurDeepActive();
    const next = normalizeVariant2002(nextRaw);
    if (next === this.#variant) return;
    this.#variant = next;
    setLastVariant('2002', next);
    this.#syncVariantControls();

    const c = ARCADE_2002_COPY;
    const label = (c.variants[next] || c.variants.geek).label;
    const phase = this.#engine?.phase || 'ready';

    if (phase === 'gameover') {
      toast.info(c.variantSwitchedToast(label));
      const saved = getGameSaveSlot('2002', next);
      if (saved) this.importSave(saved);
      else this.restart();
      return;
    }

    if (fromRail && phase === 'playing') {
      toast.info(c.variantSwitchedToast(label));
      const saved = getGameSaveSlot('2002', next);
      if (saved) {
        this.importSave(saved);
      } else {
        this.#resumeSlot = null;
        this.#startRun();
      }
      return;
    }

    const saved = getGameSaveSlot('2002', next);
    if (saved) {
      this.#resumeSlot = saved;
      this.#syncReadyOverlayCopy();
      this.#engine?.loadCheckpointReady(saved);
    } else {
      this.#resumeSlot = null;
      this.#syncReadyOverlayCopy();
      this.#engine?.resetToReady(next);
    }
    this.#syncInputModeUi();
    this.#focusImeInput();
    this.emit('arcade-state', this.getState());
  }

  #syncVariantControls() {
    const seg = this.$('#seg-variant');
    if (seg && seg.value !== this.#variant) seg.value = this.#variant;
    for (const card of this.$$('[data-dict]')) {
      const selected = card.dataset.dict === this.#variant;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', selected ? 'true' : 'false');
    }
  }

  #startRun(openingLetter = '', openingChinese = '') {
    this.#blurDeepActive();
    this.#audio.unlock();
    this.#resetUiCounters(0);
    this.#syncEmpButton(false);
    this.#showReadyOverlay(false);
    this.#renderGameOver(null);
    this.#syncCanvasSize();

    const resumeSlot =
      this.#resumeSlot && this.#resumeSlot.variant === this.#variant ? this.#resumeSlot : null;
    this.#resumeSlot = null;
    this.#syncReadyOverlayCopy();
    if (resumeSlot) this.#engine?.resumeFromCheckpoint(resumeSlot, openingLetter, openingChinese);
    else this.#engine?.startRun(this.#variant, openingLetter, openingChinese);
    this.#syncPauseOverlay();
    this.#syncInputModeUi();
    if (isChineseVariant2002(this.#variant)) this.#focusImeInput();
    else this.#blurOwnInputs();
  }

  #showReadyOverlay(visible) {
    const el = this.$('#ready-overlay');
    if (el) el.hidden = !visible;
  }

  #syncPauseOverlay() {
    const el = this.$('#pause-overlay');
    if (el) el.hidden = !(this.#paused && this.#engine?.phase === 'playing');
  }

  #syncCanvasSize() {
    const wrap = this.$('#arena-canvas-wrap');
    if (!wrap || !this.#engine) return;
    const rect = wrap.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) this.#engine.resize(rect.width, rect.height);
  }

  #toggleMute() {
    const nextMuted = !this.#audio.muted;
    this.#audio.setMuted(nextMuted);
    if (!nextMuted) this.#audio.unlock();
    setGameMuted('2002', nextMuted);
    this.#syncAudioButton();
    this.#restoreFocusAfterButton();
  }

  #syncAudioButton() {
    const c = ARCADE_2002_COPY;
    const muted = this.#audio.muted;
    const audioBtn = this.$('#btn-audio');
    if (!audioBtn) return;
    const tip = muted ? c.audioOffTip : c.audioOnTip;
    audioBtn.classList.toggle('is-muted', muted);
    audioBtn.setAttribute('data-tip', tip);
    audioBtn.setAttribute('aria-label', tip);
  }

  #onKeyDown = (event) => {
    // 严格红线：外部暂停（例如排行榜抽屉输入昵称）时 100% 静默不吞键！
    if (this.#paused) return;
    // 严格红线：绝不拦截 Escape（留给 hub.js 退出全屏或关闭抽屉）！
    if (event.key === 'Escape') {
      if (!this.#composing && !event.isComposing) this.#blurOwnInputs();
      return;
    }
    if (event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;

    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const imeInput = this.$('#ime-key-input');
    const mobileInput = this.$('#mobile-key-input');
    const isFromIme = Boolean(imeInput && path[0] === imeInput);
    const isFromMobile = Boolean(mobileInput && path[0] === mobileInput);
    if (!isFromIme && !isFromMobile) {
      const origin = path[0] || event.target;
      const tag = origin?.tagName?.toLowerCase?.();
      if (tag === 'input' || tag === 'textarea' || origin?.isContentEditable) return;
    }

    const isZh = isChineseVariant2002(this.#variant);
    const isIme = Boolean(this.#composing || event.isComposing || event.key === 'Process' || event.keyCode === 229);
    let key = event.key;

    if (isIme) {
      if (isFromMobile || (isZh && isFromIme)) return;
      if (isZh) this.#focusImeInput();
      const codeMatch = /^Key([A-Z])$/.exec(event.code || '');
      if (!codeMatch) return;
      key = codeMatch[1].toLowerCase();
      if (!isZh && !this.#imeNotified) {
        this.#imeNotified = true;
        toast.info(ARCADE_2002_COPY.imeFallbackToast);
      }
    }

    const phase = this.#engine?.phase || 'ready';
    if (phase === 'ready') {
      if (/^[a-zA-Z]$/.test(key)) {
        event.preventDefault();
        this.#startRun(key.toLowerCase());
      } else if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        this.#startRun();
      }
      return;
    }
    if (phase !== 'playing') return;

    if (key === 'Tab') {
      event.preventDefault();
      this.#engine?.cancelLock();
    } else if (key === ' ') {
      event.preventDefault();
      this.#engine?.triggerEmp({ fromSpace: true });
    } else if (key === 'Enter') {
      event.preventDefault();
      this.#engine?.triggerEmp({ fromSpace: false });
    } else if (/^[a-zA-Z]$/.test(key)) {
      event.preventDefault();
      this.#engine?.handleLetter(key.toLowerCase());
    } else if (isZh && !isFromIme && !isFromMobile && /^[\u4e00-\u9fff]$/.test(key)) {
      event.preventDefault();
      this.#engine?.handleChineseText(key);
    }
  };

  /** 统一双模文本消费：中文词库含汉字走汉字齐射，纯英文/拼音字母逐键开火。 */
  #consumeDualInput(raw) {
    if (this.#paused || !raw) return;
    const str = String(raw);
    if (isChineseVariant2002(this.#variant) && /[\u4e00-\u9fff]/.test(str)) {
      if (this.#engine?.phase === 'ready') this.#startRun('', str);
      else if (this.#engine?.phase === 'playing') this.#engine.handleChineseText(str);
      return;
    }
    for (const ch of str) {
      if (/^[a-zA-Z]$/.test(ch)) {
        const lower = ch.toLowerCase();
        if (this.#engine?.phase === 'ready') this.#startRun(lower);
        else if (this.#engine?.phase === 'playing') this.#engine.handleLetter(lower);
      } else if (ch === ' ' && this.#engine?.phase === 'playing') {
        this.#engine.triggerEmp({ fromSpace: true });
      }
    }
  }

  #onProxyInput = (event) => {
    event.stopPropagation();
    const input = event.target;
    if (!input) return;
    const isImeProxy = input.id === 'ime-key-input';
    if (event.isComposing || (isImeProxy && this.#composing)) {
      if (isImeProxy) this.#updateImePill(String(input.value || ''));
      return;
    }
    const raw = String(input.value || '');
    input.value = '';
    this.#consumeDualInput(raw);
  };

  #onProxyChange = (event) => {
    event.stopPropagation();
  };

  #onImeCompositionStart = (event) => {
    event.stopPropagation();
    this.#composing = true;
    this.#updateImePill('');
  };

  #onImeCompositionUpdate = (event) => {
    event.stopPropagation();
    this.#composing = true;
    this.#updateImePill(String(event.data || ''));
  };

  #onProxyCompositionEnd = (event) => {
    event.stopPropagation();
    const input = event.target;
    if (!input) return;
    if (input.id === 'ime-key-input') {
      this.#composing = false;
      this.#updateImePill('');
    }
    // 仅消费仍滞留在 input.value 中的文本并清空，杜绝跨浏览器 input/compositionend 双重触发
    const raw = String(input.value || '');
    input.value = '';
    this.#consumeDualInput(raw);
  };

  #onUiTick(snap) {
    if (!snap) return;
    const c = ARCADE_2002_COPY;

    const wpmEl = this.$('#tele-wpm');
    if (wpmEl) wpmEl.textContent = String(snap.wpm);

    const accEl = this.$('#tele-acc');
    if (accEl) {
      accEl.textContent = `${snap.accuracy}%`;
      accEl.classList.toggle('is-high-acc', snap.accuracy >= 95 && snap.words > 0);
      accEl.classList.toggle('is-low-acc', snap.accuracy < 80);
    }

    const comboEl = this.$('#tele-combo');
    const maxComboEl = this.$('#tele-max-combo');
    if (comboEl) {
      comboEl.textContent = String(snap.combo);
      if (snap.combo > this.#prevCombo && snap.combo >= 10 && snap.combo % 10 === 0) {
        comboEl.animate?.(
          [{ transform: 'scale(1)' }, { transform: 'scale(1.16)' }, { transform: 'scale(1)' }],
          { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'none' },
        );
      }
      this.#prevCombo = snap.combo;
    }
    if (maxComboEl) maxComboEl.textContent = c.statMaxCombo(snap.maxCombo);

    const wordsEl = this.$('#tele-words');
    const waveSubEl = this.$('#tele-wave-sub');
    if (wordsEl) wordsEl.textContent = String(snap.words);
    if (waveSubEl) waveSubEl.textContent = c.statWaveSub(snap.wave);

    const shieldVal = this.$('#shield-val');
    const shieldHost = this.$('#shield-slots');
    if (shieldVal) shieldVal.textContent = c.shieldVal(snap.shield, snap.maxShield);
    if (shieldHost) {
      shieldHost.classList.toggle('is-critical', snap.shield <= 1);
      shieldHost.querySelectorAll('.shield-slot').forEach((slot, idx) => {
        slot.classList.toggle('is-on', idx < snap.shield);
      });
    }

    const empFill = this.$('#emp-fill');
    const empBadge = this.$('#emp-badge');
    if (empFill) {
      empFill.style.width = `${Math.max(0, Math.min(100, snap.empCharge))}%`;
      empFill.classList.toggle('is-ready', snap.empReady);
    }
    if (empBadge) {
      empBadge.textContent = snap.empReady ? c.empReadyBadge : c.empPctBadge(snap.empCharge);
      empBadge.setAttribute('tone', snap.empReady ? 'secondary' : 'default');
    }
    if (snap.empReady !== this.#prevEmpReady) this.#syncEmpButton(snap.empReady);

    this.#syncKillFeed(snap.recentKills, snap.words);
  }

  #syncKillFeed(recentKills, totalWords) {
    const c = ARCADE_2002_COPY;
    const countBadge = this.$('#feed-count-badge');
    if (countBadge) countBadge.textContent = c.feedCount(totalWords);

    const list = Array.isArray(recentKills) ? recentKills : [];
    const sig = list.map((item) => item.id).join(',');
    if (sig === this.#renderedFeedSig) return;
    this.#renderedFeedSig = sig;

    const host = this.$('#kill-feed');
    if (!host) return;
    if (!list.length) {
      renderInto(host, html`<p class="feed-empty">${c.feedEmpty}</p>`);
      return;
    }

    renderInto(
      host,
      html`
        ${list.map(
          (item) => html`
            <div class="feed-item is-${item.kind}">
              <yukilog-badge size="xs" tone="${enemyBadgeTone(item.kind)}">
                ${c.enemyTypeLabels[item.kind] || item.kind}
              </yukilog-badge>
              <span class="feed-word">${item.word}</span>
              <span class="feed-pts">+${item.points}</span>
            </div>
          `,
        )}
      `,
    );
  }

  #renderGameOver(state, recap = null) {
    const host = this.$('#gameover-overlay');
    if (!host) return;
    if (!state || !recap) {
      host.hidden = true;
      host.replaceChildren();
      return;
    }

    const c = ARCADE_2002_COPY;
    const scoreText = Number(state.score || 0).toLocaleString('en-US');
    const grade = recap.grade || 'C';
    const isTopGrade = grade === 'S+' || grade === 'S';
    const cells = [
      { k: c.recapWpm, v: c.wpmUnit(recap.wpm), cls: 'is-primary' },
      { k: c.recapAccuracy, v: `${recap.accuracy}%`, cls: '' },
      { k: c.recapMaxCombo, v: recap.maxCombo, cls: 'is-secondary' },
      { k: c.recapWave, v: c.waveUnit(recap.wave), cls: '' },
      { k: c.recapWords, v: recap.words, cls: '' },
      { k: c.recapEmp, v: recap.empUsed, cls: '' },
    ];

    host.hidden = false;
    renderInto(
      host,
      html`
        <div class="gameover-card">
          <div class="grade-banner ${isTopGrade ? 'is-top' : ''}">
            <span class="grade-emblem">${grade}</span>
            <div class="grade-meta">
              <span class="grade-k">${c.gradeLabel}</span>
              <strong class="grade-note">${c.gradeNotes[grade] || c.gradeNotes.C}</strong>
            </div>
          </div>

          <h3 class="gameover-title">${c.gameOverTitle}</h3>
          <p class="gameover-desc">${c.gameOverDesc(recap.wave, recap.words, scoreText)}</p>

          <div class="recap-grid">
            ${cells.map(
              (cell) => html`
                <div class="recap-cell ${cell.cls}">
                  <span class="recap-k">${cell.k}</span>
                  <strong class="recap-v">${cell.v}</strong>
                </div>
              `,
            )}
          </div>

          <div class="gameover-actions">
            <yukilog-button id="btn-go-submit" tone="primary" size="md" pill ${state.canSubmit ? '' : 'disabled'}>
              <yukilog-icon name="trophy" size="14"></yukilog-icon>
              <span>${c.gameOverSubmitBtn}</span>
            </yukilog-button>
            <yukilog-button id="btn-go-retry" tone="ink" size="md" pill>
              <yukilog-icon name="refresh" size="14"></yukilog-icon>
              <span>${c.gameOverRetryBtn}</span>
            </yukilog-button>
            <yukilog-button id="btn-go-dict" tone="secondary" size="md" pill>
              <yukilog-icon name="shuffle" size="14"></yukilog-icon>
              <span>${c.gameOverSwitchDictBtn}</span>
            </yukilog-button>
          </div>
        </div>
      `,
    );

    const opts = { signal: this.signal };
    host.querySelector('#btn-go-submit')?.addEventListener(
      'click',
      () => this.emit('arcade-open-leaderboard', { focusInput: true }),
      opts,
    );
    host.querySelector('#btn-go-retry')?.addEventListener('click', () => this.#startRun(), opts);
    host.querySelector('#btn-go-dict')?.addEventListener('click', () => this.restart(), opts);
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_2002_COPY;
    const dictList = [c.variants.geek, c.variants.starlight, c.variants.poetry, c.variants.cyber];

    return html`
      <div class="stage-split arcade-dark-scope">
        <section class="arena-pane">
          <div class="arena-canvas-wrap" id="arena-canvas-wrap">
            <canvas class="arena-canvas" id="arena-canvas"></canvas>

            <input class="ime-key-input" id="ime-key-input" type="text" inputmode="text"
              autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
              tabindex="-1" aria-label="${c.imeInputAria}">
            <input class="mobile-key-input" id="mobile-key-input" type="text" inputmode="text"
              autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"
              tabindex="-1" aria-label="${c.mobileInputAria}">

            <div class="arena-bottom-hud">
              <button type="button" class="ime-pill" id="ime-pill" hidden>
                <span class="ime-dot" aria-hidden="true"></span>
                <span class="ime-status" id="ime-status">${c.imePillReady}</span>
              </button>
              <p class="arena-hint" id="arena-hint">${c.arenaHint}</p>
              <yukilog-button class="mobile-kbd-trigger" id="btn-mobile-kbd" size="xs" tone="secondary" pill
                data-tip="${c.mobileKeyTip}" data-tip-pos="top">
                <yukilog-icon name="gamepad" size="13"></yukilog-icon>
                <span>${c.mobileKeyBtn}</span>
              </yukilog-button>
            </div>

            <div class="stage-overlay" id="ready-overlay">
              <div class="ready-panel">
                <header class="ready-head">
                  <yukilog-badge id="ready-badge" size="sm" tone="secondary">${c.readyBadge}</yukilog-badge>
                  <h2 class="ready-title">${c.readyTitle}</h2>
                  <p class="ready-lead" id="ready-lead">${c.readyLead}</p>
                </header>

                <div class="dict-section">
                  <span class="dict-heading">${c.readyDictHeading}</span>
                  <div class="dict-grid">
                    ${dictList.map((item) => {
                      const selected = item.value === this.#variant;
                      return html`
                        <button type="button" class="dict-card is-${item.value} ${selected ? 'is-selected' : ''}"
                          data-dict="${item.value}" aria-pressed="${selected ? 'true' : 'false'}">
                          <div class="dict-card-top">
                            <div class="dict-title-group">
                              <strong class="dict-name">${item.label}</strong>
                              <span class="dict-tag">${item.badge}</span>
                            </div>
                            <span class="dict-check" aria-hidden="true">
                              <yukilog-icon name="check" size="12"></yukilog-icon>
                            </span>
                          </div>
                          <p class="dict-desc">${item.desc}</p>
                          <span class="dict-sample">${item.sample}</span>
                        </button>
                      `;
                    })}
                  </div>
                </div>

                <div class="ready-features">
                  ${c.readyFeatures.map(
                    (feat) => html`
                      <div class="feature-pill">
                        <span class="feature-head">
                          <yukilog-icon name="${feat.icon}" size="13"></yukilog-icon>
                          <span>${feat.label}</span>
                        </span>
                        <p class="feature-desc">${feat.desc}</p>
                      </div>
                    `,
                  )}
                </div>

                <div class="ready-cta">
                  <yukilog-button id="btn-start-run" tone="primary" size="lg" pill>
                    <yukilog-icon name="play" size="15"></yukilog-icon>
                    <span id="btn-start-label">${c.readyStartBtn}</span>
                  </yukilog-button>
                  <p class="ready-start-hint" id="ready-start-hint">${c.readyStartHint}</p>
                </div>
              </div>
            </div>

            <div class="stage-overlay is-pause" id="pause-overlay" hidden>
              <div class="pause-card">
                <yukilog-badge size="sm" tone="primary">${c.pausedBadge}</yukilog-badge>
                <p class="pause-desc">${c.pausedDesc}</p>
              </div>
            </div>

            <div class="stage-overlay" id="gameover-overlay" hidden></div>
          </div>
        </section>

        <aside class="telemetry-rail" aria-label="${c.railAria}">
          <div class="rail-top-bar">
            <yukilog-segmented id="seg-variant" tone="ink" value="${this.#variant}"></yukilog-segmented>
            <yukilog-button id="btn-audio" size="sm" tone="ghost" icon pill
              data-tip="${c.audioOnTip}" data-tip-pos="bottom" aria-label="${c.audioOnTip}">
              <yukilog-icon name="music" size="15"></yukilog-icon>
            </yukilog-button>
          </div>

          <section class="telemetry-grid">
            <div class="tele-card is-wpm">
              <span class="tele-label">${c.statWpm}</span>
              <div class="tele-num-row">
                <span class="tele-num" id="tele-wpm">0</span>
                <span class="tele-sub">${c.statWpmUnit}</span>
              </div>
            </div>
            <div class="tele-card">
              <span class="tele-label">${c.statAccuracy}</span>
              <div class="tele-num-row"><span class="tele-num" id="tele-acc">100%</span></div>
            </div>
            <div class="tele-card is-combo">
              <span class="tele-label">${c.statCombo}</span>
              <div class="tele-num-row">
                <span class="tele-num" id="tele-combo">0</span>
                <span class="tele-sub" id="tele-max-combo">${c.statMaxCombo(0)}</span>
              </div>
            </div>
            <div class="tele-card">
              <span class="tele-label">${c.statWords}</span>
              <div class="tele-num-row">
                <span class="tele-num" id="tele-words">0</span>
                <span class="tele-sub" id="tele-wave-sub">${c.statWaveSub(1)}</span>
              </div>
            </div>
          </section>

          <section class="rail-vitals">
            <div class="vital-block">
              <div class="vital-head">
                <span class="vital-label">${c.shieldHeading}</span>
                <span class="vital-val" id="shield-val">${c.shieldVal(4, 4)}</span>
              </div>
              <div class="shield-slots" id="shield-slots" aria-hidden="true">
                <span class="shield-slot is-on"></span><span class="shield-slot is-on"></span>
                <span class="shield-slot is-on"></span><span class="shield-slot is-on"></span>
              </div>
            </div>

            <div class="vital-block">
              <div class="vital-head">
                <span class="vital-label">${c.empHeading}</span>
                <yukilog-badge id="emp-badge" size="xs" tone="default">0%</yukilog-badge>
              </div>
              <div class="emp-track"><div class="emp-fill" id="emp-fill"></div></div>
              <div class="emp-action-wrap">
                <yukilog-button id="btn-emp" size="sm" tone="secondary" pill full disabled
                  data-tip="${c.empTip}" data-tip-pos="top">
                  <yukilog-icon name="activity" size="13"></yukilog-icon>
                  <span class="emp-btn-label">${c.empChargingBtn}</span>
                </yukilog-button>
              </div>
            </div>
          </section>

          <section class="rail-feed-sec">
            <div class="rail-sec-head">
              <span class="rail-sec-title">${c.feedHeading}</span>
              <yukilog-badge id="feed-count-badge" size="xs" tone="default">${c.feedCount(0)}</yukilog-badge>
            </div>
            <div class="kill-feed" id="kill-feed"><p class="feed-empty">${c.feedEmpty}</p></div>
          </section>

          <section class="rail-keys">
            <div class="rail-sec-head"><span class="rail-sec-title">${c.controlsHeading}</span></div>
            <div class="keys-grid">
              ${c.controlsList.map(
                (item) => html`
                  <div class="key-row">
                    <span class="key-cap">${item.key}</span>
                    <span class="key-desc">${item.desc}</span>
                  </div>
                `,
              )}
            </div>
          </section>
        </aside>
      </div>
    `;
  }

  onRendered() {
    const c = ARCADE_2002_COPY;
    const opts = { signal: this.signal };
    window.addEventListener('keydown', this.#onKeyDown, opts);

    const seg = this.$('#seg-variant');
    if (seg) {
      seg.options = c.variantOptions;
      seg.value = this.#variant;
      seg.addEventListener('change', (e) => {
        if (e.detail?.value) this.#selectVariant(e.detail.value, { fromRail: true });
      }, opts);
    }

    for (const card of this.$$('[data-dict]')) {
      card.addEventListener('click', () => this.#selectVariant(card.dataset.dict), opts);
    }

    this.$('#btn-start-run')?.addEventListener('click', () => this.#startRun(), opts);
    this.$('#btn-audio')?.addEventListener('click', () => this.#toggleMute(), opts);
    this.$('#btn-emp')?.addEventListener('click', () => {
      this.#engine?.triggerEmp({ fromSpace: false });
      this.#restoreFocusAfterButton();
    }, opts);

    const bindProxy = (input, isImeProxy) => {
      if (!input) return;
      input.addEventListener('input', this.#onProxyInput, opts);
      input.addEventListener('change', this.#onProxyChange, opts);
      input.addEventListener('compositionend', this.#onProxyCompositionEnd, opts);
      if (!isImeProxy) return;
      input.addEventListener('compositionstart', this.#onImeCompositionStart, opts);
      input.addEventListener('compositionupdate', this.#onImeCompositionUpdate, opts);
      input.addEventListener('blur', () => {
        this.#composing = false;
        this.#updateImePill('');
      }, opts);
    };
    bindProxy(this.$('#ime-key-input'), true);
    const mobileInput = this.$('#mobile-key-input');
    bindProxy(mobileInput, false);

    this.$('#ime-pill')?.addEventListener('click', () => this.#focusImeInput({ allowTouch: true }), opts);
    this.$('#btn-mobile-kbd')?.addEventListener('click', () => {
      if (this.#paused) return;
      this.#audio.unlock();
      if (this.#engine?.phase === 'ready') this.#startRun();
      mobileInput?.focus({ preventScroll: true });
    }, opts);

    this.#audio.setMuted(getGameMuted('2002'));
    this.#syncAudioButton();
    this.#variant = normalizeVariant2002(getLastVariant('2002', 'geek'));
    this.#syncVariantControls();

    const canvas = this.$('#arena-canvas');
    const wrap = this.$('#arena-canvas-wrap');
    if (canvas) {
      this.#engine = new Sakura2002Engine({
        canvas,
        audio: this.#audio,
        callbacks: {
          onHubState: (state) => this.emit('arcade-state', state),
          onUiTick: (snap) => this.#onUiTick(snap),
          onCheckpoint: (snap) => {
            if (snap) setGameSaveSlot('2002', snap.variant, snap);
          },
          onGameOver: (state, recap) => {
            clearGameSaveSlot('2002', this.#variant);
            this.#resumeSlot = null;
            this.#blurOwnInputs();
            this.#syncInputModeUi();
            this.#renderGameOver(state, recap);
            this.emit('arcade-gameover', state);
          },
        },
      });
      this.#engine.setVariant(this.#variant);
      this.#engine.setExternalPaused(this.#paused);

      canvas.addEventListener('pointerdown', () => {
        if (isChineseVariant2002(this.#variant) && !this.#paused && this.#engine?.phase === 'playing') {
          requestAnimationFrame(() => this.#focusImeInput());
        } else {
          this.#blurDeepActive();
        }
      }, opts);
    }

    const saved = getGameSaveSlot('2002', this.#variant);
    if (saved) {
      this.importSave(saved);
    } else {
      this.#syncReadyOverlayCopy();
      this.#syncInputModeUi();
    }
    this.#focusImeInput();

    if (wrap && typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.#syncCanvasSize());
      this.#resizeObserver.observe(wrap);
    }
    requestAnimationFrame(() => this.#syncCanvasSize());

    this.emit('arcade-state', this.getState());
  }
}

defineElement('yukilog-game-2002', YukilogGame2002);
