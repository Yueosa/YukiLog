/**
 * 文章阅读工具栏 4 档媒体预载滑块与视频卡顿轻提示控制器（article/cache-popover.js）。
 * - 封装 #media-stutter-tip 卡顿气泡与 #media-preload-slider 4 档媒体预载控件；
 * - 托管 ArticleMediaPreloader 生命周期、预载进度状态文案与省流量模式降级提示。
 */

import { html } from '../../../shared/core/html.js';
import { MEDIA_PRELOAD_PRESETS, readingPrefs } from '../../../shared/core/reading-prefs.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';
import { toast } from '../../../shared/ui/toast.js';
import { ArticleMediaPreloader, formatMediaBytes } from './media-preloader.js';

/** 渲染视频播放卡顿时的右下角轻提示气泡（锚定于阅读工具按钮正上方）。 */
export function renderMediaStutterTip() {
  const c = PUBLIC_COPY.articles;
  return html`
    <div class="media-stutter-tip" id="media-stutter-tip" role="status" aria-live="polite">
      <div class="media-stutter-head">
        <span class="media-stutter-title">${c.mediaStutterTitle}</span>
        <button
          type="button"
          class="media-stutter-close"
          data-act="stutter-dismiss"
          aria-label="${c.mediaStutterDismissAria}"
        >
          <yukilog-icon name="x" size="13"></yukilog-icon>
        </button>
      </div>
      <p class="media-stutter-body">${c.mediaStutterBody}</p>
      <div class="media-stutter-actions">
        <yukilog-button size="xs" tone="primary" data-act="stutter-preset-50">${c.mediaStutterPreset50}</yukilog-button>
        <yukilog-button size="xs" tone="ghost" data-act="stutter-open-tools">${c.mediaStutterOpenTools}</yukilog-button>
      </div>
    </div>
  `;
}

/** 渲染阅读工具浮窗内的 4 档媒体预载滑块分组。 */
export function renderMediaPreloadSection() {
  const c = PUBLIC_COPY.articles;
  const mediaPreset = readingPrefs.mediaPreloadPreset;
  return html`
    <div class="tools-section">
      <div class="tools-heading-row">
        <p class="tools-kicker">${c.toolsMediaHeading}</p>
        <span class="tools-media-badge" id="media-preload-badge">${mediaPreset.label}</span>
      </div>
      <div class="media-slider-wrap" id="media-slider-wrap" data-level="${mediaPreset.index}">
        <div class="media-slider-rail" aria-hidden="true">
          <div class="media-slider-fill"></div>
          <span class="media-slider-dot" data-stop="0"></span>
          <span class="media-slider-dot" data-stop="1"></span>
          <span class="media-slider-dot" data-stop="2"></span>
          <span class="media-slider-dot" data-stop="3"></span>
        </div>
        <input
          class="media-slider-input"
          id="media-preload-slider"
          type="range"
          min="0"
          max="3"
          step="1"
          value="${mediaPreset.index}"
          aria-label="${c.toolsMediaSliderAria}"
          aria-valuetext="${mediaPreset.label}"
        >
      </div>
      <div class="media-slider-stops" role="group" aria-label="${c.toolsMediaSliderAria}">
        ${MEDIA_PRELOAD_PRESETS.map(
          (p) => html`
            <button
              type="button"
              class="media-stop-btn ${readingPrefs.mediaPreload === p.id ? 'is-active' : ''}"
              data-media-opt="${p.id}"
            >${p.label}</button>
          `,
        )}
      </div>
      <p class="media-preload-status" id="media-preload-status">${c.mediaStatusAuto}</p>
    </div>
  `;
}

export class ArticleMediaCacheController {
  #getRoot;
  #isToolsOpen;
  #onOpenTools;
  #onVisibilityChange;

  #stutterTipOpen = false;
  #stutterTipShown = false;
  #appliedMediaLevel = null;
  #mediaStatus = null;

  #preloader = new ArticleMediaPreloader({
    onStateChange: (state) => {
      this.#mediaStatus = state;
      this.#syncMediaStatusText();
    },
    onVideoStutter: () => {
      if (this.#stutterTipShown || this.#isToolsOpen?.() || readingPrefs.mediaPreload !== 'auto') return;
      this.#stutterTipShown = true;
      this.#stutterTipOpen = true;
      this.#onVisibilityChange?.();
    },
  });

  constructor({ getRoot, isToolsOpen, onOpenTools, onVisibilityChange }) {
    this.#getRoot = getRoot;
    this.#isToolsOpen = isToolsOpen;
    this.#onOpenTools = onOpenTools;
    this.#onVisibilityChange = onVisibilityChange;
  }

  get stutterTipOpen() {
    return this.#stutterTipOpen;
  }

  dismissStutterTip() {
    if (!this.#stutterTipOpen) return false;
    this.#stutterTipOpen = false;
    this.syncVisibility();
    return true;
  }

  syncVisibility() {
    this.#getRoot()?.querySelector('#media-stutter-tip')?.classList.toggle('is-open', this.#stutterTipOpen);
  }

  disconnect() {
    this.#preloader.detach();
    this.#appliedMediaLevel = null;
    this.#mediaStatus = null;
    this.#stutterTipOpen = false;
  }

  reset() {
    this.#preloader.detach();
    this.#stutterTipOpen = false;
    this.#stutterTipShown = false;
    this.#appliedMediaLevel = null;
    this.#mediaStatus = null;
  }

  onProseReady(proseRoot) {
    const level = readingPrefs.mediaPreload;
    this.#appliedMediaLevel = level;
    this.#preloader.attach(proseRoot, level);
    this.syncControls();
  }

  applyPrefChange() {
    const nextMediaLevel = readingPrefs.mediaPreload;
    if (this.#appliedMediaLevel !== null && nextMediaLevel !== this.#appliedMediaLevel) {
      this.#appliedMediaLevel = nextMediaLevel;
      if (nextMediaLevel !== 'auto' && this.#stutterTipOpen) {
        this.#stutterTipOpen = false;
        this.#onVisibilityChange?.();
      }
      this.#preloader.applyLevel(nextMediaLevel, { userTriggered: true });
    }
  }

  syncControls() {
    const root = this.#getRoot();
    if (!root) return;
    const mediaPreset = readingPrefs.mediaPreloadPreset;
    const sliderWrap = root.querySelector('#media-slider-wrap');
    const sliderInput = root.querySelector('#media-preload-slider');
    const badge = root.querySelector('#media-preload-badge');
    if (sliderWrap) sliderWrap.dataset.level = String(mediaPreset.index);
    if (sliderInput) {
      if (Number(sliderInput.value) !== mediaPreset.index) {
        sliderInput.value = String(mediaPreset.index);
      }
      sliderInput.setAttribute('aria-valuetext', mediaPreset.label);
    }
    if (badge) badge.textContent = mediaPreset.label;
    for (const btn of root.querySelectorAll('[data-media-opt]')) {
      btn.classList.toggle('is-active', btn.dataset.mediaOpt === readingPrefs.mediaPreload);
    }
    this.#syncMediaStatusText();
  }

  #syncMediaStatusText() {
    const el = this.#getRoot()?.querySelector('#media-preload-status');
    if (!el) return;
    const c = PUBLIC_COPY.articles;
    const st = this.#mediaStatus;
    if (!st || st.status === 'auto') {
      el.textContent = c.mediaStatusAuto;
      el.dataset.state = 'auto';
      return;
    }
    if (st.status === 'save-data') {
      el.textContent = c.mediaStatusSaveData;
      el.dataset.state = 'muted';
      return;
    }
    if (st.status === 'no-media') {
      el.textContent = c.mediaStatusNoMedia;
      el.dataset.state = 'muted';
      return;
    }
    if (st.status === 'images-only') {
      el.textContent = c.mediaStatusImagesOnly(st.imageCount || 0);
      el.dataset.state = 'done';
      return;
    }
    if (st.status === 'probing') {
      el.textContent = c.mediaStatusProbing;
      el.dataset.state = 'loading';
      return;
    }
    if (st.status === 'loading') {
      el.textContent = c.mediaStatusProgress(
        formatMediaBytes(st.loadedBytes),
        formatMediaBytes(st.targetBytes),
        st.pct || 0,
      );
      el.dataset.state = 'loading';
      return;
    }
    if (st.status === 'done') {
      const ratioPct = Math.round((st.ratio || 0) * 100);
      el.textContent = c.mediaStatusDone(formatMediaBytes(st.loadedBytes || st.targetBytes), ratioPct);
      el.dataset.state = 'done';
    }
  }

  bindRendered(signal) {
    const root = this.#getRoot();
    if (!root) return;
    const opts = { signal };

    root.querySelector('[data-act="stutter-dismiss"]')?.addEventListener(
      'click',
      () => {
        this.#stutterTipOpen = false;
        this.#onVisibilityChange?.();
      },
      opts,
    );

    root.querySelector('[data-act="stutter-preset-50"]')?.addEventListener(
      'click',
      () => {
        this.#stutterTipOpen = false;
        this.#onVisibilityChange?.();
        readingPrefs.setMediaPreload('50');
        toast.success(PUBLIC_COPY.articles.mediaStutterEnabledToast);
      },
      opts,
    );

    root.querySelector('[data-act="stutter-open-tools"]')?.addEventListener(
      'click',
      () => {
        this.#stutterTipOpen = false;
        this.#onOpenTools?.();
      },
      opts,
    );

    const mediaSlider = root.querySelector('#media-preload-slider');
    if (mediaSlider) {
      const syncFromSlider = () => {
        const idx = Math.max(0, Math.min(MEDIA_PRELOAD_PRESETS.length - 1, Number(mediaSlider.value) || 0));
        const preset = MEDIA_PRELOAD_PRESETS[idx];
        if (preset) readingPrefs.setMediaPreload(preset.id);
      };
      mediaSlider.addEventListener('input', syncFromSlider, opts);
      mediaSlider.addEventListener('change', syncFromSlider, opts);
    }
    for (const btn of root.querySelectorAll('[data-media-opt]')) {
      btn.addEventListener('click', () => readingPrefs.setMediaPreload(btn.dataset.mediaOpt), opts);
    }
  }
}
