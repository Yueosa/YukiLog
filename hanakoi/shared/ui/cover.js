/**
 * <yukilog-cover>：统一自适应封面组件（还原夜航六色兜底渐变 + 朝向自适应比例 + 竖图柔焦底）。
 * - adaptive-ratio：按图片自然比例自动切换 3/4（竖）、1/1（方）、16/9（横），并反射 orientation 属性供父级收窄图列。
 * - adaptive：文章详情头图模式，按自然比例限高 max-height（默认 72vh），竖/方图居中收缩无黑边。
 * - fit="auto"（默认）：非 adaptive-ratio 且竖图时启用模糊背景层 + contain 完整展示；fit="cover" 始终裁满。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { cssUrl } from '../core/format.js';

const COVER_TOKEN_GROUPS = Object.freeze([
  Object.freeze(['--yk-cover-g1-a', '--yk-cover-g1-m', '--yk-cover-g1-b', '55%']),
  Object.freeze(['--yk-cover-g2-a', '--yk-cover-g2-m', '--yk-cover-g2-b', '60%']),
  Object.freeze(['--yk-cover-g3-a', '--yk-cover-g3-m', '--yk-cover-g3-b', '55%']),
  Object.freeze(['--yk-cover-g4-a', '--yk-cover-g4-m', '--yk-cover-g4-b', '55%']),
  Object.freeze(['--yk-cover-g5-a', '--yk-cover-g5-m', '--yk-cover-g5-b', '55%']),
  Object.freeze(['--yk-cover-g6-a', '--yk-cover-g6-m', '--yk-cover-g6-b', '55%']),
]);

export const COVER_PALETTES = Object.freeze(
  COVER_TOKEN_GROUPS.map(([a, m, b, stop]) => `linear-gradient(150deg, var(${a}), var(${m}) ${stop}, var(${b}))`),
);

let resolvedCoverPalettes = null;

function readCoverPalettes() {
  if (resolvedCoverPalettes) return resolvedCoverPalettes;
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return COVER_PALETTES;
  }
  const cs = getComputedStyle(document.documentElement);
  const firstA = cs.getPropertyValue('--yk-cover-g1-a').trim();
  if (!firstA) return COVER_PALETTES;
  resolvedCoverPalettes = Object.freeze(
    COVER_TOKEN_GROUPS.map(([a, m, b, stop], idx) => {
      const va = cs.getPropertyValue(a).trim();
      const vm = cs.getPropertyValue(m).trim();
      const vb = cs.getPropertyValue(b).trim();
      if (!va || !vb) return COVER_PALETTES[idx];
      return vm
        ? `linear-gradient(150deg, ${va}, ${vm} ${stop}, ${vb})`
        : `linear-gradient(150deg, ${va}, ${vb})`;
    }),
  );
  return resolvedCoverPalettes;
}

export function paletteFor(seed) {
  let hash = 0;
  for (const ch of String(seed || 'yukilog')) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 997;
  }
  const list = readCoverPalettes();
  return list[hash % list.length];
}

const sheet = await loadStyleSheet(new URL('./cover.css', import.meta.url));

export class YukilogCover extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['src', 'alt', 'ratio', 'fit', 'adaptive', 'adaptive-ratio', 'max-height', 'seed'];

  #phase = 'loading';
  #naturalRatio = 0;
  #lastSrc = '';

  #computeRatio() {
    const baseRatio = this.getAttribute('ratio') || '16 / 9';
    if (!this.hasAttribute('adaptive-ratio') || this.#naturalRatio <= 0) return baseRatio;
    if (this.#naturalRatio < 0.8) return '3 / 4';
    if (this.#naturalRatio <= 1.25) return '1 / 1';
    return '16 / 9';
  }

  template() {
    const src = this.getAttribute('src') || '';
    const alt = this.getAttribute('alt') || '';
    const seed = this.getAttribute('seed') || src || alt || 'yukilog';
    const maxHeight = this.getAttribute('max-height') || '72vh';
    const adaptive = this.hasAttribute('adaptive');

    if (src !== this.#lastSrc) {
      this.#lastSrc = src;
      this.#phase = src ? 'loading' : 'broken';
      this.#naturalRatio = 0;
      this.removeAttribute('orientation');
    }

    const clamped = Math.min(Math.max(this.#naturalRatio || 16 / 9, 0.45), 2.4);
    const shrink = adaptive && this.#naturalRatio > 0 && this.#naturalRatio < 1.25;
    const styleParts = [
      `--cover-ratio:${this.#computeRatio()}`,
      `--cover-fallback:${paletteFor(seed)}`,
      `--cover-max-h:${maxHeight}`,
    ];
    if (adaptive && this.#naturalRatio > 0) {
      styleParts.push(`--cover-natural:${clamped}`);
    }

    const showImage = src !== '' && this.#phase !== 'broken';
    const cls = `frame${adaptive ? ' adaptive' : ''}${shrink ? ' shrink' : ''} ${this.#phase}`;

    return html`
      <div class="${cls}" style="${styleParts.join(';')}">
        ${showImage
          ? html`
              <div class="bg" aria-hidden="true"></div>
              <img class="fg" src="${src}" alt="${alt}" loading="lazy" decoding="async">
            `
          : ''}
      </div>
    `;
  }

  onRendered() {
    const img = this.$('img.fg');
    if (!img) return;
    const bg = this.$('.bg');
    const bgImage = cssUrl(img.getAttribute('src') || '');
    if (bg && bg.style.backgroundImage !== bgImage) bg.style.backgroundImage = bgImage;
    const applyLoaded = () => {
      const { naturalWidth, naturalHeight } = img;
      if (!naturalWidth || !naturalHeight) {
        this.#phase = 'broken';
        this.removeAttribute('orientation');
        this.requestRender();
        return;
      }
      const ratio = naturalWidth / naturalHeight;
      this.#naturalRatio = ratio;
      const orientation = ratio < 0.8 ? 'portrait' : ratio <= 1.25 ? 'square' : 'landscape';
      this.setAttribute('orientation', orientation);
      const fit = this.getAttribute('fit') || 'auto';
      const adaptiveRatio = this.hasAttribute('adaptive-ratio');
      this.#phase = fit === 'cover' || adaptiveRatio || ratio >= 1.25 ? 'landscape' : 'portrait';
      this.#syncFrame(img);
    };

    if (img.complete && img.naturalWidth > 0) {
      applyLoaded();
      return;
    }
    img.addEventListener('load', applyLoaded, { once: true, signal: this.signal });
    img.addEventListener(
      'error',
      () => {
        this.#phase = 'broken';
        this.removeAttribute('orientation');
        this.requestRender();
      },
      { once: true, signal: this.signal },
    );
  }

  #syncFrame(img) {
    const frame = this.$('.frame');
    if (!frame) return;
    const adaptive = this.hasAttribute('adaptive');
    const shrink = adaptive && this.#naturalRatio > 0 && this.#naturalRatio < 1.25;
    frame.className = `frame${adaptive ? ' adaptive' : ''}${shrink ? ' shrink' : ''} ${this.#phase}`;
    frame.style.setProperty('--cover-ratio', this.#computeRatio());
    if (adaptive && this.#naturalRatio > 0) {
      const clamped = Math.min(Math.max(this.#naturalRatio, 0.45), 2.4);
      frame.style.setProperty('--cover-natural', String(clamped));
    }
    img.style.opacity = '1';
  }
}

defineElement('yukilog-cover', YukilogCover);
