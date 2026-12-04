/**
 * <yukilog-cover>：统一自适应封面组件（还原夜航六色兜底渐变 + 朝向自适应比例 + 竖图柔焦底）。
 * - adaptive-ratio：按图片自然比例自动切换 3/4（竖）、1/1（方）、16/9（横），并反射 orientation 属性供父级收窄图列。
 * - adaptive：文章详情头图模式，按自然比例限高 max-height（默认 72vh），竖/方图居中收缩无黑边。
 * - fit="auto"（默认）：非 adaptive-ratio 且竖图时启用模糊背景层 + contain 完整展示；fit="cover" 始终裁满。
 */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';

export const COVER_PALETTES = Object.freeze([
  'linear-gradient(150deg, #3d5a80, #7eb6d9 55%, #c9a0b4)',
  'linear-gradient(150deg, #1d2b4a, #45618f 60%, #7eb6d9)',
  'linear-gradient(150deg, #5c4a72, #a17fa8 55%, #e8a4b4)',
  'linear-gradient(150deg, #274c57, #3f7d8c 55%, #8fc7c9)',
  'linear-gradient(150deg, #6b4a68, #b07fa0 55%, #e8c9b4)',
  'linear-gradient(150deg, #2c3e50, #5f7d9c 55%, #a9c6de)',
]);

export function paletteFor(seed) {
  let hash = 0;
  for (const ch of String(seed || 'yukilog')) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 997;
  }
  return COVER_PALETTES[hash % COVER_PALETTES.length];
}

const STYLES = `
:host {
  display: block;
}
.frame {
  position: relative;
  display: block;
  width: 100%;
  overflow: hidden;
  border-radius: inherit;
  background: var(--cover-fallback) center / cover no-repeat;
  aspect-ratio: var(--cover-ratio, 16 / 9);
}
.frame.adaptive {
  max-height: var(--cover-max-h, 72vh);
  aspect-ratio: var(--cover-natural, var(--cover-ratio, 16 / 9));
}
.frame.adaptive.shrink {
  width: min(100%, calc(var(--cover-max-h, 72vh) * var(--cover-natural)));
  margin-inline: auto;
}
.frame.adaptive.shrink .bg {
  display: none;
}
.bg {
  position: absolute;
  inset: 0;
  display: none;
  background-position: center;
  background-size: cover;
  filter: blur(30px) brightness(0.84) saturate(1.08);
  scale: 1.32;
}
.frame.portrait .bg {
  display: block;
}
.fg {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 420ms ease;
}
.frame.landscape .fg,
.frame.portrait .fg {
  opacity: 1;
}
.frame.portrait .fg {
  object-fit: contain;
}
`;

export class YukilogCover extends YukilogElement {
  static styles = [STYLES];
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
              <div class="bg" aria-hidden="true" style="background-image:url('${src}')"></div>
              <img class="fg" src="${src}" alt="${alt}" loading="lazy" decoding="async">
            `
          : ''}
      </div>
    `;
  }

  onRendered() {
    const img = this.$('img.fg');
    if (!img) return;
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
