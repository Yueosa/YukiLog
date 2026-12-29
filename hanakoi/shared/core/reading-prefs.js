/**
 * 轻量响应式阅读偏好 Store（零依赖 EventTarget，localStorage 持久化）。
 * 统一管理文章阅读宽度档位（compact / wide / full-compact）、正文字号档位（sm / md / lg）、代码显示与媒体预载档位。
 */

import { PUBLIC_COPY } from '../copy/public.js';

const LAYOUT_KEY = 'yukilog-article-layout';
const FONT_KEY = 'yukilog-article-font';
const CODE_NUMBERS_KEY = 'yukilog-article-code-numbers';
const CODE_WRAP_KEY = 'yukilog-article-code-wrap';
const MEDIA_PRELOAD_KEY = 'yukilog-article-media-preload';

const PREF_COPY = PUBLIC_COPY.readingPrefs;

export const LAYOUT_PRESETS = Object.freeze([
  { id: 'compact', label: PREF_COPY.layouts.compact.label, hint: PREF_COPY.layouts.compact.hint },
  { id: 'wide', label: PREF_COPY.layouts.wide.label, hint: PREF_COPY.layouts.wide.hint },
  { id: 'full-compact', label: PREF_COPY.layouts.fullCompact.label, hint: PREF_COPY.layouts.fullCompact.hint },
]);

export const FONT_PRESETS = Object.freeze([
  { id: 'sm', label: PREF_COPY.fonts.sm.label, hint: PREF_COPY.fonts.sm.hint, scale: 0.88 },
  { id: 'md', label: PREF_COPY.fonts.md.label, hint: PREF_COPY.fonts.md.hint, scale: 1 },
  { id: 'lg', label: PREF_COPY.fonts.lg.label, hint: PREF_COPY.fonts.lg.hint, scale: 1.18 },
]);

export const MEDIA_PRELOAD_PRESETS = Object.freeze([
  { id: 'auto', index: 0, ratio: 0, label: PREF_COPY.mediaPreload.auto.label, desc: PREF_COPY.mediaPreload.auto.desc },
  { id: '25', index: 1, ratio: 0.25, label: PREF_COPY.mediaPreload.p25.label, desc: PREF_COPY.mediaPreload.p25.desc },
  { id: '50', index: 2, ratio: 0.5, label: PREF_COPY.mediaPreload.p50.label, desc: PREF_COPY.mediaPreload.p50.desc },
  { id: 'full', index: 3, ratio: 1, label: PREF_COPY.mediaPreload.full.label, desc: PREF_COPY.mediaPreload.full.desc },
]);

function readStorage(key, allowed, fallback) {
  try {
    const val = localStorage.getItem(key);
    if (val && allowed.includes(val)) return val;
  } catch {
    /* 无痕模式或禁用存储时静默回退 */
  }
  return fallback;
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 忽略写入受限 */
  }
}

class ReadingPrefsStore extends EventTarget {
  #layout = readStorage(LAYOUT_KEY, ['compact', 'wide', 'full-compact'], 'wide');
  #font = readStorage(FONT_KEY, ['sm', 'md', 'lg'], 'md');
  #codeLineNumbers = readStorage(CODE_NUMBERS_KEY, ['on', 'off'], 'on') === 'on';
  #codeWrap = readStorage(CODE_WRAP_KEY, ['on', 'off'], 'off') === 'on';
  #mediaPreload = readStorage(MEDIA_PRELOAD_KEY, ['auto', '25', '50', 'full'], 'auto');

  get layout() {
    return this.#layout;
  }

  get font() {
    return this.#font;
  }

  get fontScale() {
    return FONT_PRESETS.find((p) => p.id === this.#font)?.scale ?? 1;
  }

  get codeDisplay() {
    return { lineNumbers: this.#codeLineNumbers, wrap: this.#codeWrap };
  }

  get mediaPreload() {
    return this.#mediaPreload;
  }

  get mediaPreloadPreset() {
    return MEDIA_PRELOAD_PRESETS.find((p) => p.id === this.#mediaPreload) || MEDIA_PRELOAD_PRESETS[0];
  }

  #notify() {
    this.dispatchEvent(new CustomEvent('change', {
      detail: {
        layout: this.#layout,
        font: this.#font,
        codeDisplay: this.codeDisplay,
        mediaPreload: this.#mediaPreload,
      },
    }));
  }

  setMediaPreload(next) {
    if (!['auto', '25', '50', 'full'].includes(next) || next === this.#mediaPreload) return;
    this.#mediaPreload = next;
    writeStorage(MEDIA_PRELOAD_KEY, next);
    this.#notify();
  }

  setCodeLineNumbers(next) {
    if (typeof next !== 'boolean' || next === this.#codeLineNumbers) return;
    this.#codeLineNumbers = next;
    writeStorage(CODE_NUMBERS_KEY, next ? 'on' : 'off');
    this.#notify();
  }

  setCodeWrap(next) {
    if (typeof next !== 'boolean' || next === this.#codeWrap) return;
    this.#codeWrap = next;
    writeStorage(CODE_WRAP_KEY, next ? 'on' : 'off');
    this.#notify();
  }

  setLayout(next) {
    if (!['compact', 'wide', 'full-compact'].includes(next) || next === this.#layout) return;
    this.#layout = next;
    writeStorage(LAYOUT_KEY, next);
    this.#notify();
  }

  setFont(next) {
    if (!['sm', 'md', 'lg'].includes(next) || next === this.#font) return;
    this.#font = next;
    writeStorage(FONT_KEY, next);
    this.#notify();
  }
}

export const readingPrefs = new ReadingPrefsStore();
