/**
 * YukiEditor（<yuki-editor>）：解耦双栏实时 LianMarkup 沉浸写作引擎
 * - 零管理端依赖（不引用任何 hanakoi/admin/* 模块，仅组合 hanakoi/shared/* 原语）；
 * - 三态视图（写作 / 分栏 / 预览，默认分栏）：横屏左右分栏（可拖拽 18%–74%，默认 32%:68% 确保预览区完整呈现左目录 + 中正文 + 右旁注三栏），竖屏自动切换为上下分栏（可拖拽 20%–78%，绝不退化砍掉分栏）；
 * - 单向指数阻尼视口跟随（源码滚动驱动预览平滑居中对齐，滚预览/点目录绝不反向挪动源码光标或滚动条）；
 * - 26px 底部状态栏（文章检查摘要无警告时翡翠绿常亮，点击直呼宿主侧栏检查区；行列坐标、字数阅读时长、同步滚动开关、快捷键入口）；
 * - 快捷键体系 + 长按 Ctrl / ⌘ 约 1 秒在屏幕正中偏上浮出快捷键速查窗（松开按键自动收起）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../shared/core/element.js';
import { html, renderInto } from '../shared/core/html.js';
import { isImageViewerOpen } from '../shared/components/image-viewer.js';
import { toast } from '../shared/components/toast.js';
import '../shared/components/icon.js';
import '../shared/components/button.js';
import '../shared/components/segmented.js';
import '../shared/components/prose.js';
import '../shared/components/editor.js';
import '../shared/components/punctuation-modal.js';
import { YUKI_EDITOR_COPY } from './copy.js';
import {
  centeredPreviewTarget,
  collectSourceBlocks,
  resolvePreviewScrollTopFromAnchor,
  samplePreviewViewportAnchor,
} from './scroll-sync.js';
import { YukiPreviewStageController, yukiPreviewStageSheet } from './preview-stage.js';

const sheet = await loadStyleSheet(new URL('./yuki-editor.css', import.meta.url));

const IS_APPLE =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');

const DEFAULT_SPLIT_H = 40;
const DEFAULT_SPLIT_V = 44;
const SPLIT_H_KEY = 'yuki-editor:split-h:v3';
const SPLIT_V_KEY = 'yuki-editor:split-v:v2';
const SYNC_SCROLL_KEY = 'yuki-editor:sync-scroll';
const HOLD_MODIFIER_MS = 380;
const INLINE_MEDIA_EXT_RE = /\.(png|jpe?g|gif|webp|svg|mp3|ogg|wav|flac|m4a|aac|mp4|webm)$/i;

function readStoredNumber(key, fallback, min, max) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw.trim() === '') return fallback;
    const num = Number(raw);
    if (Number.isFinite(num)) return Math.max(min, Math.min(max, num));
  } catch {
    // 忽略隐私模式限制
  }
  return fallback;
}

function readStoredBool(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch {
    // 忽略隐私模式限制
  }
  return fallback;
}

function writeStorage(key, val) {
  try {
    localStorage.setItem(key, String(val));
  } catch {
    // 忽略隐私模式限制
  }
}

function countVisibleChars(text) {
  return String(text || '').replace(/\s+/g, '').length;
}

function estimateReadMinutes(charCount) {
  return Math.max(1, Math.ceil(charCount / 420));
}

function isSupportedMediaFile(file) {
  if (!file) return false;
  const mime = String(file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  if (mime === 'video/mp4' || mime === 'video/webm') return true;
  if (mime.startsWith('audio/')) return true;
  return INLINE_MEDIA_EXT_RE.test(String(file.name || ''));
}

function extractClipboardFiles(clipboardData) {
  if (!clipboardData) return [];
  const direct = [...(clipboardData.files || [])];
  if (direct.length) return direct.filter(isSupportedMediaFile);
  return [...(clipboardData.items || [])]
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter(isSupportedMediaFile);
}

function extractDropFiles(dataTransfer) {
  if (!dataTransfer) return [];
  return [...(dataTransfer.files || [])].filter(isSupportedMediaFile);
}

function hasFileTransfer(dataTransfer) {
  return Array.from(dataTransfer?.types || []).includes('Files');
}

function normalizeMode(val) {
  if (val === 'write' || val === 'preview' || val === 'split') return val;
  return 'split';
}

export class YukiEditor extends YukilogElement {
  static styles = [sheet, yukiPreviewStageSheet];
  static observedAttributes = ['placeholder', 'mode', 'immersive', 'chromeless'];

  #mounted = false;
  #value = '';
  #mode = 'split';
  #lastNonSplitMode = 'write';
  #immersive = false;
  #chromeless = false;
  #axis = 'horizontal'; // horizontal | vertical
  #splitH = readStoredNumber(SPLIT_H_KEY, DEFAULT_SPLIT_H, 18, 74);
  #splitV = readStoredNumber(SPLIT_V_KEY, DEFAULT_SPLIT_V, 20, 78);
  #syncScroll = readStoredBool(SYNC_SCROLL_KEY, true);

  #renderer = null;
  #uploadFiles = null;
  #diagnostics = null;
  #extraShortcuts = [];

  #cursorLine = 1;
  #cursorCol = 1;
  #savedEditorScrollTop = null;
  #pendingPreviewAnchor = null;
  #previewUserPausedFollow = false;

  #renderTimer = 0;
  #renderAbort = null;
  #renderSeq = 0;
  #renderedSource = null;
  #previewHtml = '';
  #proseReady = false;
  #isSyncingPreview = false;
  #sourceBlocks = [];

  #followFrame = 0;
  #followTarget = 0;
  #prevFollowTime = 0;
  #followPos = 0;

  #workspaceResizeObserver = null;

  #hudOpen = false;
  #hudOpenedByHold = false;
  #holdTimer = 0;
  #holdKey = '';

  #previewStage = new YukiPreviewStageController({
    getRoot: () => this.root,
    getPane: () => this.$('#ye-preview-pane'),
    getProse: () => this.$('#ye-prose'),
    onUserScroll: () => {
      this.#stopFollowing();
      this.#previewUserPausedFollow = true;
      this.#pendingPreviewAnchor = null;
    },
  });

  get sourceEditor() {
    return this.$('#ye-source-editor');
  }

  get value() {
    const ed = this.sourceEditor;
    return ed ? ed.value : this.#value;
  }
  set value(next) {
    const str = String(next ?? '');
    const changed = str !== this.#value;
    this.#value = str;
    const ed = this.sourceEditor;
    if (ed && ed.value !== str) {
      ed.value = str;
    }
    if (this.#mounted) {
      this.#syncWordStats();
      if (changed) {
        this.#schedulePreviewRender(this.#mode === 'write' ? 480 : 60);
      }
    }
  }

  get mode() {
    return this.#mode;
  }
  set mode(val) {
    this.setMode(val);
  }

  get immersive() {
    return this.#immersive;
  }
  set immersive(val) {
    const next = Boolean(val);
    if (next === this.#immersive && this.hasAttribute('immersive') === next) return;
    this.#immersive = next;
    this.toggleAttribute('immersive', next);
    this.#syncImmersiveUI();
  }

  get chromeless() {
    return this.#chromeless;
  }
  set chromeless(val) {
    const next = Boolean(val);
    if (next === this.#chromeless && this.hasAttribute('chromeless') === next) return;
    this.#chromeless = next;
    this.toggleAttribute('chromeless', next);
    if (next && this.#mode === 'split') {
      this.setMode('write', { emitEvent: true });
    }
  }

  get syncScroll() {
    return this.#syncScroll;
  }
  set syncScroll(val) {
    const next = Boolean(val);
    if (next === this.#syncScroll) return;
    this.#syncScroll = next;
    writeStorage(SYNC_SCROLL_KEY, next ? '1' : '0');
    this.#previewUserPausedFollow = false;
    this.#syncStatusBar();
    if (next && this.#mode === 'split') {
      this.#follow();
    } else {
      this.#stopFollowing();
    }
  }

  get renderer() {
    return this.#renderer;
  }
  set renderer(fn) {
    this.#renderer = typeof fn === 'function' ? fn : null;
    if (this.#mounted && this.#renderer && this.#renderedSource !== this.value) {
      this.#schedulePreviewRender(40);
    }
  }

  get uploadFiles() {
    return this.#uploadFiles;
  }
  set uploadFiles(fn) {
    this.#uploadFiles = typeof fn === 'function' ? fn : null;
  }

  get diagnostics() {
    return this.#diagnostics;
  }
  set diagnostics(next) {
    this.#diagnostics = next && typeof next === 'object' ? { ...next } : null;
    if (this.#mounted) this.#syncDiagnosticsPill();
  }

  get extraShortcuts() {
    return this.#extraShortcuts;
  }
  set extraShortcuts(list) {
    this.#extraShortcuts = Array.isArray(list) ? list : [];
    if (this.#mounted && this.#hudOpen) this.#renderShortcutHud();
  }

  focus(opts) {
    this.sourceEditor?.focus?.(opts);
  }

  revealLine(number) {
    if (!Number.isFinite(number)) return;
    if (this.#mode === 'preview') {
      this.setMode(this.#chromeless ? 'write' : 'split', { focusEditor: false });
    }
    this.#previewUserPausedFollow = false;
    requestAnimationFrame(() => {
      this.sourceEditor?.revealLine?.(number);
      if (this.#mode === 'split' && this.#syncScroll) {
        requestAnimationFrame(() => this.#follow());
      }
    });
  }

  insertAtCursor(text) {
    this.sourceEditor?.insertAtCursor?.(text);
  }

  replaceFirst(needle, replacement) {
    return this.sourceEditor?.replaceFirst?.(needle, replacement) ?? false;
  }

  applyMarkedReplacements(edits) {
    return this.sourceEditor?.applyMarkedReplacements?.(edits) ?? 0;
  }

  clearHighlights() {
    this.sourceEditor?.clearHighlights?.();
  }

  refreshPreview({ immediate = false } = {}) {
    this.#renderedSource = null;
    if (immediate) {
      clearTimeout(this.#renderTimer);
      this.#renderTimer = 0;
      void this.#runPreviewRender();
    } else {
      this.#schedulePreviewRender(80);
    }
  }

  relayoutPreview() {
    this.#previewStage.syncLayoutNow();
    this.#previewStage.updateScrollStateNow();
  }

  openPunctuationModal() {
    if (this.#mode === 'preview') {
      this.setMode(this.#chromeless ? 'write' : 'split', { focusEditor: true });
    }
    const ed = this.sourceEditor;
    if (ed) this.$('#ye-punct-modal')?.openForEditor?.(ed);
  }

  setMode(rawMode, { focusEditor = false, emitEvent = true } = {}) {
    let next = normalizeMode(rawMode);
    if (this.#chromeless && next === 'split') next = 'write';
    if (next === this.#mode) return;
    const prev = this.#mode;
    const ed = this.sourceEditor;
    const previewPane = this.$('#ye-preview-pane');

    if (prev !== 'split') this.#lastNonSplitMode = prev;

    if (prev === 'write' || prev === 'split') {
      this.#savedEditorScrollTop = ed?.getScrollTop?.() ?? null;
    }

    let anchorForPreview = null;
    if (next === 'preview' && prev === 'write') {
      anchorForPreview = ed?.getViewportAnchor?.() || {
        edge: 'middle',
        line: 1,
        focusFrac: 0.5,
        ratio: ed?.getScrollRatio?.() ?? 0,
      };
    } else if ((next === 'preview' && prev === 'split') || (next === 'split' && prev === 'preview')) {
      anchorForPreview = samplePreviewViewportAnchor(previewPane, this.#sourceBlocks);
    }

    this.#stopFollowing();
    this.#previewUserPausedFollow = false;
    this.#mode = next;
    this.setAttribute('mode', next);
    this.#syncModeUI();

    const savedTop = this.#savedEditorScrollTop;
    if ((next === 'write' || next === 'split') && Number.isFinite(savedTop)) {
      if (Math.abs((ed?.getScrollTop?.() ?? 0) - savedTop) > 1) {
        ed?.setScrollTop?.(savedTop);
      }
      requestAnimationFrame(() => {
        if (this.#mode !== 'write' && this.#mode !== 'split') return;
        if (Math.abs((ed?.getScrollTop?.() ?? 0) - savedTop) > 1) {
          ed?.setScrollTop?.(savedTop);
        }
        if (focusEditor) ed?.focus?.({ preventScroll: true });
      });
    } else if (focusEditor && (next === 'write' || next === 'split')) {
      ed?.focus?.({ preventScroll: true });
    }

    if (next === 'split' || next === 'preview') {
      this.#previewStage.syncLayoutNow();
      this.#sourceBlocks = collectSourceBlocks(this.$('#ye-prose')?.root);
      if (this.#renderedSource !== this.value) {
        this.#pendingPreviewAnchor = anchorForPreview;
        clearTimeout(this.#renderTimer);
        this.#renderTimer = 0;
        void this.#runPreviewRender();
      } else if (anchorForPreview && previewPane) {
        previewPane.scrollTop = Math.round(
          resolvePreviewScrollTopFromAnchor(previewPane, this.#sourceBlocks, anchorForPreview),
        );
        this.#previewStage.updateScrollStateNow();
      } else if (next === 'split' && this.#syncScroll) {
        this.#follow();
      }
    }

    if (emitEvent) {
      this.emit('mode-change', { mode: next, previousMode: prev });
    }
  }

  toggleImmersive() {
    this.immersive = !this.#immersive;
    this.emit('immersive-change', { immersive: this.#immersive });
  }

  onConnect() {
    if (this.hasAttribute('mode')) {
      this.#mode = normalizeMode(this.getAttribute('mode'));
    }
    this.#immersive = this.hasAttribute('immersive');
    this.#chromeless = this.hasAttribute('chromeless');
    if (this.#chromeless && this.#mode === 'split') {
      this.#mode = 'write';
    }

    window.addEventListener('keydown', this.#onWindowKeyDown, { capture: true, signal: this.signal });
    window.addEventListener('keyup', this.#onWindowKeyUp, { capture: true, signal: this.signal });
    window.addEventListener('blur', this.#onWindowBlur, { signal: this.signal });
    window.addEventListener('pointerdown', this.#onGlobalPointerDown, {
      capture: true,
      passive: true,
      signal: this.signal,
    });
    window.addEventListener('wheel', this.#cancelHoldTimer, { passive: true, signal: this.signal });
    document.addEventListener('visibilitychange', this.#onVisibilityChange, { signal: this.signal });
    window.addEventListener(
      'dragend',
      () => this.$('#ye-editor-pane')?.classList.remove('is-dragover'),
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#cancelHoldTimer();
    this.#stopFollowing();
    clearTimeout(this.#renderTimer);
    this.#renderTimer = 0;
    this.#renderAbort?.abort();
    this.#renderAbort = null;
    this.#workspaceResizeObserver?.disconnect();
    this.#workspaceResizeObserver = null;
    this.#previewStage.disconnect();
  }

  attributeChangedCallback(name, _oldVal, nextVal) {
    if (name === 'placeholder') {
      const ed = this.sourceEditor;
      if (ed) ed.setAttribute('placeholder', nextVal || '');
      return;
    }
    if (name === 'mode') {
      const normalized = normalizeMode(nextVal);
      if (normalized !== this.#mode) {
        if (this.#mounted) this.setMode(normalized, { emitEvent: false });
        else this.#mode = normalized;
      }
      return;
    }
    if (name === 'immersive') {
      const next = nextVal !== null;
      if (next !== this.#immersive) {
        this.#immersive = next;
        if (this.#mounted) this.#syncImmersiveUI();
      }
      return;
    }
    if (name === 'chromeless') {
      const next = nextVal !== null;
      if (next !== this.#chromeless) {
        this.#chromeless = next;
        if (next && this.#mode === 'split' && this.#mounted) {
          this.setMode('write', { emitEvent: true });
        }
      }
      return;
    }
    super.attributeChangedCallback(name, _oldVal, nextVal);
  }

  #hasBlockingOverlay() {
    if (isImageViewerOpen() || this.$('#ye-punct-modal')?.open) return true;
    return Boolean(
      document.querySelector(
        'yukilog-modal[open], yukilog-confirm-modal[open], yukilog-dispatch-modal[open]',
      ),
    );
  }

  #cancelHoldTimer = () => {
    if (this.#holdTimer) {
      clearTimeout(this.#holdTimer);
      this.#holdTimer = 0;
    }
    this.#holdKey = '';
  };

  #onVisibilityChange = () => {
    if (document.hidden) {
      this.#cancelHoldTimer();
      if (this.#hudOpen && this.#hudOpenedByHold) this.#closeShortcutHud();
    }
  };

  #onWindowBlur = () => {
    this.#cancelHoldTimer();
    if (this.#hudOpen && this.#hudOpenedByHold) this.#closeShortcutHud();
  };

  #onGlobalPointerDown = (e) => {
    this.#cancelHoldTimer();
    if (!this.#hudOpen) return;
    const hud = this.$('#ye-shortcut-hud');
    const trigger = this.$('#ye-shortcuts-btn');
    const path = e.composedPath?.() || [];
    if ((hud && path.includes(hud)) || (trigger && path.includes(trigger))) return;
    this.#closeShortcutHud();
  };

  #onWindowKeyDown = (e) => {
    if (e.isComposing) {
      this.#cancelHoldTimer();
      return;
    }

    if (e.key === 'Escape') {
      this.#cancelHoldTimer();
      if (this.#hudOpen) {
        e.preventDefault();
        e.stopPropagation();
        this.#closeShortcutHud();
        return;
      }
      if (this.#previewStage.hasOpenPopover()) {
        e.preventDefault();
        this.#previewStage.closeTopPopover();
        return;
      }
    }

    // 纯按住 Ctrl 或 ⌘ 键达 1 秒呼出正中偏上快捷键提示窗
    const isPureModifier =
      (e.key === 'Control' || e.key === 'Meta') &&
      !e.altKey &&
      !e.shiftKey &&
      !(e.ctrlKey && e.metaKey);

    if (isPureModifier) {
      if (!e.repeat && !this.#hudOpen && !this.#holdTimer && !this.#hasBlockingOverlay()) {
        this.#holdKey = e.key;
        this.#holdTimer = setTimeout(() => {
          this.#holdTimer = 0;
          if (!this.isConnected || this.#hasBlockingOverlay()) return;
          this.#openShortcutHud({ byHold: true });
        }, HOLD_MODIFIER_MS);
      }
      return;
    }

    // 按下任何其他按键时立即取消长按计时；若已是长按呼出的提示窗则一并收起
    this.#cancelHoldTimer();
    if (this.#hudOpen && this.#hudOpenedByHold) {
      this.#closeShortcutHud();
    }

    const primaryMod = IS_APPLE ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const anySaveMod = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;

    if (anySaveMod && (e.code === 'KeyS' || e.key?.toLowerCase() === 's')) {
      if (this.#hasBlockingOverlay()) return;
      e.preventDefault();
      e.stopPropagation();
      this.emit('save');
      return;
    }

    if (!primaryMod || e.altKey) return;

    // Ctrl/⌘ + Shift + F：沉浸模式 ↔ 普通模式
    if (e.shiftKey && (e.code === 'KeyF' || e.key?.toLowerCase() === 'f')) {
      if (this.#hasBlockingOverlay()) return;
      e.preventDefault();
      e.stopPropagation();
      this.toggleImmersive();
      return;
    }

    if (e.shiftKey) return;

    // Ctrl/⌘ + \：分栏 ↔ 写作（仅在非 chromeless 即沉浸模式下启用分栏）
    if (e.code === 'Backslash' || e.key === '\\') {
      if (this.#chromeless || this.#hasBlockingOverlay()) return;
      e.preventDefault();
      e.stopPropagation();
      const target = this.#mode === 'split' ? 'write' : 'split';
      this.setMode(target, { focusEditor: true });
      return;
    }

    // Ctrl/⌘ + E：沉浸模式下 写作 → 分栏 → 预览 循环；普通模式（chromeless）下仅 写作 ↔ 预览
    if (e.code === 'KeyE' || e.key?.toLowerCase() === 'e') {
      if (this.#hasBlockingOverlay()) return;
      e.preventDefault();
      e.stopPropagation();
      const next = this.#chromeless
        ? this.#mode === 'preview'
          ? 'write'
          : 'preview'
        : this.#mode === 'write'
          ? 'split'
          : this.#mode === 'split'
            ? 'preview'
            : 'write';
      this.setMode(next, { focusEditor: next !== 'preview' });
    }
  };

  #onWindowKeyUp = (e) => {
    if (e.key === 'Control' || e.key === 'Meta' || (!e.ctrlKey && !e.metaKey)) {
      this.#cancelHoldTimer();
      if (this.#hudOpen && this.#hudOpenedByHold) {
        this.#closeShortcutHud();
      }
    }
  };

  #openShortcutHud({ byHold = false } = {}) {
    this.#hudOpen = true;
    this.#hudOpenedByHold = byHold;
    this.#renderShortcutHud();
    const hud = this.$('#ye-shortcut-hud');
    if (hud) {
      hud.classList.add('is-open');
      hud.setAttribute('aria-hidden', 'false');
    }
  }

  #closeShortcutHud() {
    this.#hudOpen = false;
    this.#hudOpenedByHold = false;
    const hud = this.$('#ye-shortcut-hud');
    if (hud) {
      hud.classList.remove('is-open');
      hud.setAttribute('aria-hidden', 'true');
    }
  }

  #shortcutItems() {
    const s = YUKI_EDITOR_COPY.shortcuts;
    const mod = IS_APPLE ? '⌘' : 'Ctrl';
    const base = [
      ...(this.#chromeless
        ? []
        : [{ keys: IS_APPLE ? '⌘ \\' : 'Ctrl + \\', label: s.toggleSplit }]),
      { keys: IS_APPLE ? '⌘ E' : 'Ctrl + E', label: s.cycleMode },
      ...this.#extraShortcuts.map((item) => ({
        keys: IS_APPLE && item.macKeys ? item.macKeys : item.keys,
        label: item.label,
      })),
      { keys: IS_APPLE ? '⌘ ⇧ F' : 'Ctrl + Shift + F', label: s.toggleImmersive },
      { keys: `${mod} + S`, label: s.save },
      { keys: IS_APPLE ? s.holdCmdKey : s.holdCtrlKey, label: s.holdReveal },
    ];
    return base;
  }

  #renderShortcutHud() {
    const body = this.$('#ye-hud-body');
    const hint = this.$('#ye-hud-hint');
    if (!body) return;
    const s = YUKI_EDITOR_COPY.shortcuts;
    if (hint) {
      hint.textContent = this.#hudOpenedByHold ? s.hudHoldHint : s.hudClickHint;
    }
    const items = this.#shortcutItems();
    renderInto(
      body,
      html`
        <ul class="ye-hud-list">
          ${items.map(
            (it) => html`
              <li class="ye-hud-row">
                <span class="ye-hud-desc">${it.label}</span>
                <kbd class="ye-hud-kbd">${it.keys}</kbd>
              </li>
            `,
          )}
        </ul>
      `,
    );
  }

  #schedulePreviewRender(delayMs = 220) {
    clearTimeout(this.#renderTimer);
    this.#renderTimer = 0;
    if (!this.#mounted || !this.isConnected || !this.#renderer) return;

    const source = this.value;
    if (!source.trim()) {
      this.#applyRenderedResult(source, { html: '', headings: [], notes: [], frontMatter: null });
      return;
    }
    if (source === this.#renderedSource) return;

    this.#renderTimer = setTimeout(() => {
      this.#renderTimer = 0;
      if (!this.isConnected) return;
      void this.#runPreviewRender();
    }, delayMs);
  }

  async #runPreviewRender() {
    if (!this.#renderer || !this.isConnected) return;
    const source = this.value;
    if (!source.trim()) {
      this.#applyRenderedResult(source, { html: '', headings: [], notes: [], frontMatter: null });
      return;
    }
    if (source === this.#renderedSource) {
      this.#isSyncingPreview = false;
      this.#syncStatusBar();
      return;
    }

    this.#renderAbort?.abort();
    const controller = new AbortController();
    this.#renderAbort = controller;
    const seq = ++this.#renderSeq;
    this.#isSyncingPreview = true;
    this.#syncStatusBar();

    try {
      const result = await this.#renderer(source, { signal: controller.signal });
      if (controller.signal.aborted || !this.isConnected || seq !== this.#renderSeq) return;
      if (source !== this.value) return;
      this.#applyRenderedResult(source, result || {});
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError' || !this.isConnected) return;
      this.#isSyncingPreview = false;
      this.#syncStatusBar();
      if (this.#mode !== 'write') {
        toast.error(err?.message || YUKI_EDITOR_COPY.preview.renderFailed);
      }
    }
  }

  #applyRenderedResult(source, res) {
    this.#renderedSource = source;
    this.#isSyncingPreview = false;
    const prose = this.$('#ye-prose');
    const emptyEl = this.$('#ye-preview-empty');
    const nextHtml = String(res?.html || '');
    const isEmpty = !source.trim() || !nextHtml;

    if (emptyEl) {
      emptyEl.classList.toggle('is-hidden', !isEmpty);
      emptyEl.textContent =
        this.#mode === 'split'
          ? YUKI_EDITOR_COPY.preview.emptySplitHint
          : YUKI_EDITOR_COPY.preview.emptySingleHint;
    }

    if (isEmpty) {
      this.#previewHtml = '';
      this.#proseReady = true;
      this.#sourceBlocks = [];
      this.#previewStage.reset();
      if (prose) prose.contentHtml = '';
      this.#syncStatusBar();
      this.emit('preview-rendered', { source, result: res });
      return;
    }

    const htmlChanged = nextHtml !== this.#previewHtml || !this.#proseReady;
    this.#previewHtml = nextHtml;
    this.#previewStage.setData({
      headings: res.headings || [],
      notes: res.notes || [],
    });

    if (htmlChanged) {
      this.#proseReady = false;
      if (prose) prose.contentHtml = nextHtml;
    } else {
      this.#sourceBlocks = collectSourceBlocks(prose?.root);
      this.#afterPreviewDomSettled();
    }

    this.#syncStatusBar();
    this.emit('preview-rendered', { source, result: res });
  }

  #afterPreviewDomSettled() {
    if (this.#mode === 'write') return;
    const previewPane = this.$('#ye-preview-pane');
    this.#previewStage.syncLayoutNow();
    if (this.#pendingPreviewAnchor && previewPane) {
      const anchor = this.#pendingPreviewAnchor;
      this.#pendingPreviewAnchor = null;
      previewPane.scrollTop = Math.round(
        resolvePreviewScrollTopFromAnchor(previewPane, this.#sourceBlocks, anchor),
      );
    } else if (this.#mode === 'split' && this.#syncScroll && !this.#previewUserPausedFollow) {
      this.#follow();
    }
    this.#previewStage.updateScrollStateNow();
  }

  #stopFollowing() {
    if (this.#followFrame) {
      cancelAnimationFrame(this.#followFrame);
      this.#followFrame = 0;
    }
  }

  #follow = () => {
    if (
      this.#mode !== 'split' ||
      !this.#syncScroll ||
      this.#previewUserPausedFollow ||
      this.#renderedSource !== this.value
    ) {
      this.#stopFollowing();
      return;
    }
    const ed = this.sourceEditor;
    const view = ed?.view;
    const previewPane = this.$('#ye-preview-pane');
    if (!view || !previewPane || !view.scrollDOM.clientHeight || !previewPane.clientHeight) {
      this.#stopFollowing();
      return;
    }
    this.#followTarget = centeredPreviewTarget(view, previewPane, this.#sourceBlocks);
    if (this.#followFrame) return;
    this.#prevFollowTime = performance.now();
    this.#followPos = previewPane.scrollTop;
    this.#followFrame = requestAnimationFrame(this.#stepFollow);
  };

  #stepFollow = (now) => {
    const previewPane = this.$('#ye-preview-pane');
    if (!previewPane || this.#mode !== 'split' || !this.#syncScroll) {
      this.#followFrame = 0;
      return;
    }
    const range = Math.max(0, previewPane.scrollHeight - previewPane.clientHeight);
    const target = Math.min(this.#followTarget, range);
    const current = previewPane.scrollTop;
    const dt = Math.max(1, now - this.#prevFollowTime);
    const weight = 1 - Math.exp(-dt / 82);
    this.#prevFollowTime = now;
    if (Math.abs(this.#followPos - current) > 2) this.#followPos = current;
    this.#followPos += (target - this.#followPos) * weight;
    const done = Math.abs(target - this.#followPos) < 0.75;
    previewPane.scrollTo({ top: done ? target : this.#followPos, behavior: 'instant' });
    this.#followFrame = done ? 0 : requestAnimationFrame(this.#stepFollow);
  };

  #updateSplitRatio(nextVal) {
    if (this.#axis === 'vertical') {
      this.#splitV = Math.max(20, Math.min(78, nextVal));
      writeStorage(SPLIT_V_KEY, Math.round(this.#splitV * 10) / 10);
    } else {
      this.#splitH = Math.max(18, Math.min(74, nextVal));
      writeStorage(SPLIT_H_KEY, Math.round(this.#splitH * 10) / 10);
    }
    this.#applySplitCssVars();
    this.#previewStage.syncLayoutNow();
    if (this.#mode === 'split' && this.#syncScroll && !this.#previewUserPausedFollow) {
      this.#follow();
    }
  }

  #applySplitCssVars() {
    const ws = this.$('#ye-workspace');
    const divider = this.$('#ye-divider');
    if (!ws) return;
    ws.style.setProperty('--ye-split-h', `${this.#splitH}%`);
    ws.style.setProperty('--ye-split-v', `${this.#splitV}%`);
    ws.dataset.splitAxis = this.#axis;
    if (divider) {
      const sp = YUKI_EDITOR_COPY.split;
      const isVert = this.#axis === 'vertical';
      divider.setAttribute('aria-orientation', isVert ? 'horizontal' : 'vertical');
      divider.setAttribute('aria-label', isVert ? sp.dividerAriaV : sp.dividerAriaH);
      divider.setAttribute('aria-valuenow', String(Math.round(isVert ? this.#splitV : this.#splitH)));
    }
  }

  #syncModeUI() {
    if (!this.#mounted) return;
    const ws = this.$('#ye-workspace');
    const seg = this.$('#ye-mode-seg');
    const editorPane = this.$('#ye-editor-pane');
    const previewPane = this.$('#ye-preview-pane');
    const punctBtn = this.$('#ye-punct-btn');
    const emptyEl = this.$('#ye-preview-empty');

    if (ws) ws.dataset.mode = this.#mode;
    if (seg && seg.value !== this.#mode) seg.value = this.#mode;

    const showEditor = this.#mode === 'write' || this.#mode === 'split';
    const showPreview = this.#mode === 'preview' || this.#mode === 'split';

    if (editorPane) {
      editorPane.classList.toggle('pane-inactive', !showEditor);
      editorPane.toggleAttribute('inert', !showEditor);
    }
    if (previewPane) {
      previewPane.classList.toggle('pane-inactive', !showPreview);
      previewPane.toggleAttribute('inert', !showPreview);
    }
    punctBtn?.classList.toggle('is-hidden', !showEditor);

    if (emptyEl && !emptyEl.classList.contains('is-hidden')) {
      emptyEl.textContent =
        this.#mode === 'split'
          ? YUKI_EDITOR_COPY.preview.emptySplitHint
          : YUKI_EDITOR_COPY.preview.emptySingleHint;
    }

    this.#previewStage.onVisibilityChange(showPreview);
    this.#syncStatusBar();
  }

  #syncImmersiveUI() {
    if (!this.#mounted) return;
    const btn = this.$('#ye-immersive-btn');
    if (!btn) return;
    const t = YUKI_EDITOR_COPY.toolbar;
    const shortcut = IS_APPLE ? '⌘⇧F' : 'Ctrl+Shift+F';
    const tip = this.#immersive ? t.exitImmersiveTip(shortcut) : t.enterImmersiveTip(shortcut);
    const label = this.#immersive ? t.exitImmersive : t.enterImmersive;
    const iconName = this.#immersive ? 'minimize' : 'maximize';
    btn.setAttribute('tone', this.#immersive ? 'secondary' : 'primary');
    btn.dataset.tip = tip;
    btn.setAttribute('aria-label', label);
    const iconEl = btn.querySelector('yukilog-icon');
    if (iconEl) iconEl.setAttribute('name', iconName);
    const textEl = btn.querySelector('.ye-imm-label');
    if (textEl) textEl.textContent = label;
  }

  #syncWordStats() {
    const el = this.$('#ye-word-stats');
    if (!el) return;
    const chars = countVisibleChars(this.#value);
    const mins = estimateReadMinutes(chars);
    el.textContent = YUKI_EDITOR_COPY.status.wordAndReadTime(chars, mins);
  }

  #syncDiagnosticsPill() {
    const btn = this.$('#ye-diag-btn');
    const textEl = this.$('#ye-diag-text');
    if (!btn || !textEl) return;
    if (!this.#diagnostics) {
      btn.classList.add('is-hidden');
      return;
    }
    btn.classList.remove('is-hidden');
    const st = YUKI_EDITOR_COPY.status;
    const { state = 'ready', errors = 0, warnings = 0 } = this.#diagnostics;

    btn.classList.remove('is-clean', 'is-warn', 'is-error', 'is-pending');
    if (errors > 0) {
      btn.classList.add('is-error');
      textEl.textContent = st.checkErrorsAndWarns(errors, warnings);
    } else if (state === 'pending') {
      btn.classList.add('is-pending');
      textEl.textContent = warnings > 0 ? st.checkWarnsOnly(warnings) : st.checkPending;
    } else if (state === 'failed') {
      btn.classList.add('is-error');
      textEl.textContent = st.checkFailed;
    } else if (warnings > 0) {
      btn.classList.add('is-warn');
      textEl.textContent = st.checkWarnsOnly(warnings);
    } else {
      btn.classList.add('is-clean');
      textEl.textContent = st.checkClean;
    }
  }

  #syncStatusBar() {
    if (!this.#mounted) return;
    const st = YUKI_EDITOR_COPY.status;
    const cursorEl = this.$('#ye-cursor-pos');
    if (cursorEl) {
      cursorEl.classList.toggle('is-hidden', this.#mode === 'preview');
      cursorEl.textContent = st.cursorPos(this.#cursorLine, this.#cursorCol);
    }

    this.#syncWordStats();
    this.#syncDiagnosticsPill();

    const syncBtn = this.$('#ye-sync-btn');
    const syncLabel = this.$('#ye-sync-label');
    if (syncBtn && syncLabel) {
      syncBtn.classList.toggle('is-hidden', this.#mode !== 'split');
      const active = this.#syncScroll && !this.#previewUserPausedFollow;
      syncBtn.classList.toggle('is-active', active);
      syncBtn.setAttribute('aria-pressed', String(this.#syncScroll));
      syncLabel.textContent = this.#syncScroll ? st.syncScrollOn : st.syncScrollOff;
    }

    const previewStateEl = this.$('#ye-preview-state');
    const previewStateText = this.$('#ye-preview-state-text');
    if (previewStateEl && previewStateText) {
      const show = Boolean(this.#renderer) && this.#mode !== 'write';
      previewStateEl.classList.toggle('is-hidden', !show);
      previewStateEl.classList.toggle('is-syncing', this.#isSyncingPreview);
      previewStateText.textContent = this.#isSyncingPreview ? st.previewSyncing : st.previewSynced;
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = YUKI_EDITOR_COPY;
    const cycleKey = IS_APPLE ? '⌘E' : 'Ctrl+E';
    const splitKey = IS_APPLE ? '⌘\\' : 'Ctrl+\\';
    const immKey = IS_APPLE ? '⌘⇧F' : 'Ctrl+Shift+F';

    return html`
      <div class="ye-shell">
        <header class="ye-toolbar">
          <div class="ye-toolbar-left">
            <slot name="toolbar-left"></slot>
          </div>

          <div class="ye-toolbar-center">
            <yukilog-segmented
              id="ye-mode-seg"
              value="${this.#mode}"
              aria-label="${c.modes.switcherAria}"
              data-tip="${c.modes.switcherTip(cycleKey, splitKey)}"
              data-tip-pos="bottom"
            ></yukilog-segmented>
          </div>

          <div class="ye-toolbar-right">
            <slot name="toolbar-tools"></slot>

            <yukilog-button
              id="ye-punct-btn"
              size="sm"
              tone="secondary"
              pill
              data-tip="${c.toolbar.punctuationTip}"
              data-tip-pos="bottom"
            >
              <yukilog-icon name="sliders" size="13"></yukilog-icon>
              <span class="ye-btn-text">${c.toolbar.punctuationBtn}</span>
            </yukilog-button>

            <slot name="toolbar-actions"></slot>

            <yukilog-button
              id="ye-immersive-btn"
              size="sm"
              tone="secondary"
              pill
              data-tip="${c.toolbar.exitImmersiveTip(immKey)}"
              data-tip-pos="bottom"
            >
              <yukilog-icon name="${this.#immersive ? 'minimize' : 'maximize'}" size="13"></yukilog-icon>
              <span class="ye-imm-label ye-btn-text">${this.#immersive ? c.toolbar.exitImmersive : c.toolbar.enterImmersive}</span>
            </yukilog-button>
          </div>
        </header>

        <div class="ye-banner-slot"><slot name="banner"></slot></div>

        <div class="ye-workspace" id="ye-workspace" data-mode="${this.#mode}" data-split-axis="${this.#axis}">
          <section class="ye-editor-pane" id="ye-editor-pane">
            <yukilog-editor
              id="ye-source-editor"
              placeholder="${this.getAttribute('placeholder') || ''}"
            ></yukilog-editor>
          </section>

          <div
            class="ye-divider"
            id="ye-divider"
            role="separator"
            tabindex="0"
            aria-valuemin="18"
            aria-valuemax="78"
            aria-valuenow="${this.#splitH}"
            aria-label="${c.split.dividerAriaH}"
            data-tip="${c.split.dividerTip}"
          >
            <span class="ye-divider-grip" aria-hidden="true"></span>
          </div>

          <section class="ye-preview-pane" id="ye-preview-pane">
            <div class="preview-stage" id="preview-stage">
              <aside class="preview-toc-rail" id="preview-toc-rail" aria-label="${c.preview.tocTitle}"></aside>
              <div class="preview-head-slot">
                <slot name="preview-masthead"></slot>
                <div class="preview-toc-inline-host" id="preview-toc-inline"></div>
              </div>
              <div class="preview-prose-slot">
                <p class="ye-preview-empty is-hidden" id="ye-preview-empty">${c.preview.emptySplitHint}</p>
                <yukilog-prose id="ye-prose"></yukilog-prose>
              </div>
              <aside class="preview-notes" id="preview-notes" aria-label="${c.preview.notesTitle}"></aside>
            </div>
            <div
              class="note-pop-stack"
              id="preview-note-pop-stack"
              popover="manual"
              aria-label="${c.preview.notesTitle}"
            ></div>
          </section>
        </div>

        <footer class="ye-statusbar" aria-label="${c.status.barAria}">
          <div class="ye-status-left">
            <button
              type="button"
              class="ye-status-btn ye-diag-btn is-hidden"
              id="ye-diag-btn"
              data-tip="${c.status.checkTip}"
            >
              <span class="ye-status-dot" aria-hidden="true"></span>
              <span id="ye-diag-text"></span>
            </button>
            <slot name="status-extra"></slot>
          </div>

          <div class="ye-status-right">
            <span class="ye-status-item ye-mono" id="ye-cursor-pos"></span>
            <span class="ye-status-sep" aria-hidden="true"></span>
            <span class="ye-status-item ye-mono" id="ye-word-stats"></span>
            <button
              type="button"
              class="ye-status-btn ye-sync-btn"
              id="ye-sync-btn"
              aria-pressed="${String(this.#syncScroll)}"
              data-tip="${c.status.syncScrollTip}"
            >
              <span class="ye-status-dot" aria-hidden="true"></span>
              <span id="ye-sync-label">${c.status.syncScrollOn}</span>
            </button>
            <span class="ye-status-item ye-preview-state is-hidden" id="ye-preview-state">
              <span class="ye-status-dot" aria-hidden="true"></span>
              <span id="ye-preview-state-text">${c.status.previewSynced}</span>
            </span>
            <button
              type="button"
              class="ye-status-btn ye-shortcuts-btn"
              id="ye-shortcuts-btn"
              data-tip="${c.status.shortcutsTip}"
            >
              <yukilog-icon name="keyboard" size="12"></yukilog-icon>
              <span class="ye-shortcuts-label">${c.status.shortcutsBtn}</span>
            </button>
          </div>
        </footer>
      </div>

      <aside
        class="ye-shortcut-hud"
        id="ye-shortcut-hud"
        role="dialog"
        aria-label="${c.shortcuts.hudTitle}"
        aria-hidden="true"
      >
        <header class="ye-hud-head">
          <div class="ye-hud-title-wrap">
            <yukilog-icon name="keyboard" size="15"></yukilog-icon>
            <strong class="ye-hud-title">${c.shortcuts.hudTitle}</strong>
          </div>
          <yukilog-button
            id="ye-hud-close"
            size="xs"
            tone="ghost"
            icon
            pill
            aria-label="${c.shortcuts.closeAria}"
          >
            <yukilog-icon name="close" size="13"></yukilog-icon>
          </yukilog-button>
        </header>
        <div class="ye-hud-body" id="ye-hud-body"></div>
        <p class="ye-hud-hint" id="ye-hud-hint">${c.shortcuts.hudHoldHint}</p>
      </aside>

      <yukilog-punctuation-modal id="ye-punct-modal"></yukilog-punctuation-modal>
    `;
  }

  onRendered() {
    const c = YUKI_EDITOR_COPY;
    const opts = { signal: this.signal };

    const seg = this.$('#ye-mode-seg');
    if (seg) {
      seg.options = [
        { value: 'write', label: c.modes.write },
        { value: 'split', label: c.modes.split },
        { value: 'preview', label: c.modes.preview },
      ];
      seg.value = this.#mode;
      seg.addEventListener(
        'change',
        (e) => {
          const val = normalizeMode(e.detail?.value);
          this.setMode(val, { focusEditor: val !== 'preview' });
        },
        opts,
      );
    }

    const ed = this.sourceEditor;
    if (ed) {
      if (this.#value && ed.value !== this.#value) {
        ed.value = this.#value;
      }
      const pos = ed.getCursorPosition?.() || { line: 1, col: 1 };
      this.#cursorLine = pos.line;
      this.#cursorCol = pos.col;

      ed.addEventListener(
        'input',
        (e) => {
          e.stopPropagation();
          this.#value = e.detail?.value ?? ed.value ?? '';
          this.#previewUserPausedFollow = false;
          this.#syncWordStats();
          this.emit('input', { value: this.#value });
          this.emit('change', { value: this.#value });
          this.#schedulePreviewRender(this.#mode === 'write' ? 600 : 220);
        },
        opts,
      );

      ed.addEventListener(
        'cursor-change',
        (e) => {
          this.#cursorLine = e.detail?.line || 1;
          this.#cursorCol = e.detail?.col || 1;
          const cursorEl = this.$('#ye-cursor-pos');
          if (cursorEl) {
            cursorEl.textContent = YUKI_EDITOR_COPY.status.cursorPos(
              this.#cursorLine,
              this.#cursorCol,
            );
          }
        },
        opts,
      );

      ed.addEventListener(
        'editor-scroll',
        () => {
          if (this.#mode === 'split' && this.#syncScroll) {
            this.#previewUserPausedFollow = false;
            this.#syncStatusBar();
            this.#follow();
          }
        },
        opts,
      );
    }

    const editorPane = this.$('#ye-editor-pane');
    if (editorPane) {
      editorPane.addEventListener(
        'paste',
        (e) => {
          if (!this.#uploadFiles) return;
          const files = extractClipboardFiles(e.clipboardData);
          if (!files.length) return;
          e.preventDefault();
          e.stopPropagation();
          void this.#uploadFiles(files, { fromPaste: true, editor: this });
        },
        { capture: true, signal: this.signal },
      );

      const onDragOver = (e) => {
        if (!this.#uploadFiles || !hasFileTransfer(e.dataTransfer)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        editorPane.classList.add('is-dragover');
      };
      editorPane.addEventListener('dragenter', onDragOver, { capture: true, signal: this.signal });
      editorPane.addEventListener('dragover', onDragOver, { capture: true, signal: this.signal });
      editorPane.addEventListener(
        'dragleave',
        (e) => {
          const rect = editorPane.getBoundingClientRect();
          if (
            e.clientX <= rect.left ||
            e.clientX >= rect.right ||
            e.clientY <= rect.top ||
            e.clientY >= rect.bottom
          ) {
            editorPane.classList.remove('is-dragover');
          }
        },
        { capture: true, signal: this.signal },
      );
      editorPane.addEventListener(
        'drop',
        (e) => {
          editorPane.classList.remove('is-dragover');
          if (!this.#uploadFiles || !hasFileTransfer(e.dataTransfer)) return;
          e.preventDefault();
          e.stopPropagation();
          const files = extractDropFiles(e.dataTransfer);
          if (files.length) void this.#uploadFiles(files, { fromPaste: false, editor: this });
        },
        { capture: true, signal: this.signal },
      );
    }

    // 分隔条拖拽与键盘/双击微调（同时支持横屏左右分栏与竖屏上下分栏）
    const divider = this.$('#ye-divider');
    const ws = this.$('#ye-workspace');
    if (divider && ws) {
      divider.addEventListener(
        'pointerdown',
        (e) => {
          if (e.button !== 0) return;
          divider.setPointerCapture(e.pointerId);
          divider.classList.add('is-dragging');
        },
        opts,
      );
      divider.addEventListener(
        'pointermove',
        (e) => {
          if (!divider.hasPointerCapture(e.pointerId)) return;
          const rect = ws.getBoundingClientRect();
          if (this.#axis === 'vertical') {
            if (rect.height <= 0) return;
            this.#updateSplitRatio(((e.clientY - rect.top) / rect.height) * 100);
          } else {
            if (rect.width <= 0) return;
            this.#updateSplitRatio(((e.clientX - rect.left) / rect.width) * 100);
          }
        },
        { passive: true, signal: this.signal },
      );
      const releaseDrag = (e) => {
        if (divider.hasPointerCapture?.(e.pointerId)) {
          divider.releasePointerCapture(e.pointerId);
        }
        divider.classList.remove('is-dragging');
      };
      divider.addEventListener('pointerup', releaseDrag, opts);
      divider.addEventListener('pointercancel', releaseDrag, opts);
      divider.addEventListener(
        'dblclick',
        () => {
          this.#updateSplitRatio(this.#axis === 'vertical' ? DEFAULT_SPLIT_V : DEFAULT_SPLIT_H);
        },
        opts,
      );
      divider.addEventListener(
        'keydown',
        (e) => {
          if (this.#axis === 'vertical') {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              this.#updateSplitRatio(this.#splitV + (e.key === 'ArrowUp' ? -4 : 4));
            }
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            this.#updateSplitRatio(this.#splitH + (e.key === 'ArrowLeft' ? -4 : 4));
          }
        },
        opts,
      );
    }

    // 监听工作区尺寸：竖屏（高 > 宽 或 窄宽 < 760px）自动切换为上下分栏，并同步紧凑顶栏/状态栏档位
    const syncResponsiveTiers = (width, height) => {
      if (width <= 0 && height <= 0) return;
      const tier = width < 680 ? 'sm' : width < 1280 ? 'md' : 'lg';
      const shell = this.$('.ye-shell');
      if (shell && shell.dataset.widthTier !== tier) {
        shell.dataset.widthTier = tier;
      }
      if (this.dataset.widthTier !== tier) {
        this.dataset.widthTier = tier;
        const compactIcons = tier !== 'lg';
        this.$('#ye-punct-btn')?.toggleAttribute('icon', compactIcons);
        this.$('#ye-immersive-btn')?.toggleAttribute('icon', compactIcons);
        this.emit('width-tier-change', { tier, compactIcons });
      }
      const nextAxis = height > width || width < 760 ? 'vertical' : 'horizontal';
      if (nextAxis !== this.#axis) {
        this.#axis = nextAxis;
        this.#applySplitCssVars();
        this.#previewStage.syncLayoutNow();
        if (this.#mode === 'split' && this.#syncScroll && !this.#previewUserPausedFollow) {
          this.#follow();
        }
      }
    };
    if (ws && typeof ResizeObserver === 'function') {
      let tierRaf = 0;
      this.#workspaceResizeObserver = new ResizeObserver((entries) => {
        const box = entries[0]?.contentRect;
        if (!box) return;
        const { width, height } = box;
        if (tierRaf) cancelAnimationFrame(tierRaf);
        tierRaf = requestAnimationFrame(() => {
          tierRaf = 0;
          if (this.isConnected) syncResponsiveTiers(width, height);
        });
      });
      this.#workspaceResizeObserver.observe(ws);
    }

    // 预览区用户主动滚动时仅暂停单向跟随，绝不反推编辑器滚动位置
    const previewPane = this.$('#ye-preview-pane');
    const pauseFollowOnUserScroll = () => {
      this.#stopFollowing();
      this.#previewUserPausedFollow = true;
      this.#pendingPreviewAnchor = null;
      this.#syncStatusBar();
    };
    previewPane?.addEventListener('wheel', pauseFollowOnUserScroll, { passive: true, signal: this.signal });
    previewPane?.addEventListener('touchstart', pauseFollowOnUserScroll, { passive: true, signal: this.signal });
    previewPane?.addEventListener(
      'load',
      () => {
        if (this.#mode === 'split' && this.#syncScroll && !this.#previewUserPausedFollow) {
          this.#follow();
        }
      },
      { capture: true, passive: true, signal: this.signal },
    );
    previewPane?.addEventListener(
      'toggle',
      () => {
        this.#previewStage.relayoutSidenotes();
        if (this.#mode === 'split' && this.#syncScroll && !this.#previewUserPausedFollow) {
          this.#follow();
        }
      },
      { capture: true, signal: this.signal },
    );

    this.#previewStage.connect(this.signal);

    this.$('#ye-prose')?.addEventListener(
      'prose-ready',
      () => {
        this.#proseReady = true;
        const prose = this.$('#ye-prose');
        if (prose?.root) {
          for (const img of prose.root.querySelectorAll('img')) {
            if (img.loading === 'lazy') img.loading = 'eager';
          }
          this.#sourceBlocks = collectSourceBlocks(prose.root);
        }
        this.#previewStage.onProseReady();
        this.#afterPreviewDomSettled();
      },
      opts,
    );

    this.$('#ye-punct-btn')?.addEventListener('click', () => this.openPunctuationModal(), opts);
    this.$('#ye-immersive-btn')?.addEventListener('click', () => this.toggleImmersive(), opts);

    this.$('#ye-diag-btn')?.addEventListener(
      'click',
      () => {
        this.emit('diagnostics-click', { diagnostics: this.#diagnostics });
      },
      opts,
    );

    this.$('#ye-sync-btn')?.addEventListener(
      'click',
      () => {
        if (this.#syncScroll && this.#previewUserPausedFollow) {
          this.#previewUserPausedFollow = false;
          this.#syncStatusBar();
          this.#follow();
          return;
        }
        this.syncScroll = !this.#syncScroll;
      },
      opts,
    );

    this.$('#ye-shortcuts-btn')?.addEventListener(
      'click',
      () => {
        if (this.#hudOpen) this.#closeShortcutHud();
        else this.#openShortcutHud({ byHold: false });
      },
      opts,
    );

    this.$('#ye-hud-close')?.addEventListener('click', () => this.#closeShortcutHud(), opts);

    this.#applySplitCssVars();
    this.#syncImmersiveUI();
    this.#syncModeUI();
    if (this.#renderer) {
      this.#schedulePreviewRender(40);
    }
  }
}

defineElement('yuki-editor', YukiEditor);
