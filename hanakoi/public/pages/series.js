/**
 * 公开站系列页：<yukilog-page-series> & <yukilog-page-series-detail>
 * - 无白雾景深横向无限卷轴：卡片从视口边缘从小放大柔和入场；
 * - 首尾无缝三联循环（总宽超出视口时自动启环，永不撞墙）；
 * - 支持鼠标滚轮阻尼横翻、按住卷轴横拉、按住底部进度条直接左右拖动与键盘 ←/→。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { animateStagger } from '../../shared/core/motion.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./series.css', import.meta.url));
const REDUCED = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class YukilogPageSeries extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #loading = true;
  #loopMode = false;
  #loopInitialized = false;
  #targetScroll = 0;
  #rafId = 0;
  #resizeObserver = null;

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.requestRender();
  }

  onConnect() {
    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    void this.#load();
  }

  onDisconnect() {
    cancelAnimationFrame(this.#rafId);
    this.#resizeObserver?.disconnect();
  }

  async #load() {
    try {
      const res = await publicApi.seriesList();
      this.#items = res.items || [];
      // 3 个及以上系列启用首尾无缝无限循环卷轴
      this.#loopMode = this.#items.length >= 3;
      this.#loopInitialized = false;
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  #loopWidth() {
    if (!this.#loopMode) return 0;
    const mainFirst = this.$('[data-loop-anchor="main"]');
    const tailFirst = this.$('[data-loop-anchor="tail"]');
    if (!mainFirst || !tailFirst) return 0;
    return Math.max(0, tailFirst.offsetLeft - mainFirst.offsetLeft);
  }

  #wrapInfiniteScroll() {
    if (!this.#loopMode) return;
    const reel = this.$('.series-reel');
    const lw = this.#loopWidth();
    if (!reel || lw <= 0) return;

    if (reel.scrollLeft < lw * 0.45) {
      reel.scrollLeft += lw;
      this.#targetScroll += lw;
    } else if (reel.scrollLeft >= lw * 1.55) {
      reel.scrollLeft -= lw;
      this.#targetScroll -= lw;
    }
  }

  #onKeyDown = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.key === 'ArrowLeft') this.#nudge(-1);
    else if (event.key === 'ArrowRight') this.#nudge(1);
  };

  #nudge(direction) {
    const reel = this.$('.series-reel');
    if (!reel) return;
    const step = Math.max(320, Math.round(reel.clientWidth * 0.52));
    const base = this.#rafId ? this.#targetScroll : reel.scrollLeft;
    if (this.#loopMode) {
      this.#targetScroll = base + direction * step;
    } else {
      const max = Math.max(0, reel.scrollWidth - reel.clientWidth);
      this.#targetScroll = Math.max(0, Math.min(max, base + direction * step));
    }
    this.#startSmoothScroll();
  }

  #startSmoothScroll() {
    if (this.#rafId) return;
    const tick = () => {
      const reel = this.$('.series-reel');
      if (!reel) {
        this.#rafId = 0;
        return;
      }
      const diff = this.#targetScroll - reel.scrollLeft;
      if (Math.abs(diff) < 0.8) {
        reel.scrollLeft = this.#targetScroll;
        this.#wrapInfiniteScroll();
        this.#rafId = 0;
        this.#syncVisuals();
        return;
      }
      reel.scrollLeft += diff * 0.18;
      this.#wrapInfiniteScroll();
      this.#syncVisuals();
      this.#rafId = requestAnimationFrame(tick);
    };
    this.#rafId = requestAnimationFrame(tick);
  }

  /** 实时驱动两件事：① 边缘卡片从小放大 + 柔显入场；② 底部进度轨滑块与百分比同步。 */
  #syncVisuals = () => {
    const reel = this.$('.series-reel');
    if (!reel) return;
    const viewW = reel.clientWidth;
    if (!viewW) return;

    // 1. 边缘卡片从小放大渐显（完全替代白雾）
    if (!REDUCED()) {
      const scrollL = reel.scrollLeft;
      const scrollR = scrollL + viewW;
      const edgeZone = Math.min(260, viewW * 0.28);

      for (const spot of this.$$('.series-reel yukilog-series-spot')) {
        const left = spot.offsetLeft;
        const width = spot.offsetWidth;
        if (!width) continue;
        const center = left + width / 2;

        // 计算卡片在视口内的可见权重：完全在视口内为 1，滑入/滑出边缘平滑缩至 0
        let visibility = 1;
        if (left < scrollL) {
          const visiblePx = Math.max(0, left + width - scrollL);
          visibility = Math.min(1, visiblePx / Math.min(width, edgeZone));
        } else if (left + width > scrollR) {
          const visiblePx = Math.max(0, scrollR - left);
          visibility = Math.min(1, visiblePx / Math.min(width, edgeZone));
        }
        // 缓动曲线让缩放入场更有弹性质感
        const eased = 1 - Math.pow(1 - Math.max(0, Math.min(1, visibility)), 2);
        const scale = 0.86 + 0.14 * eased;
        const opacity = 0.45 + 0.55 * eased;
        const origin = center < scrollL + viewW * 0.5 ? 'right center' : 'left center';
        spot.style.transformOrigin = origin;
        spot.style.transform = `scale(${scale.toFixed(4)})`;
        spot.style.opacity = opacity.toFixed(3);
      }
    }

    // 2. 同步底部进度轨滑块
    const thumb = this.$('.reel-thumb');
    const rail = this.$('.reel-track-rail');
    const meta = this.$('.reel-meta');
    const prevBtn = this.$('[data-step="-1"]');
    const nextBtn = this.$('[data-step="1"]');
    if (!thumb || !rail) return;

    const trackW = rail.clientWidth || 220;

    if (this.#loopMode) {
      const lw = this.#loopWidth();
      if (lw <= 0) return;
      const normalized = (((reel.scrollLeft - lw) % lw) + lw) % lw;
      const pct = normalized / lw;
      const ratio = Math.min(1, Math.max(0.14, viewW / lw));
      const thumbW = Math.max(36, Math.round(trackW * ratio));
      const travel = Math.max(0, trackW - thumbW);

      thumb.style.width = `${thumbW}px`;
      thumb.style.transform = `translate3d(${Math.round(travel * pct)}px, 0, 0)`;
      if (prevBtn) prevBtn.disabled = false;
      if (nextBtn) nextBtn.disabled = false;
      if (meta) meta.textContent = `${Math.round(pct * 100)}% · 无限卷轴`;
    } else {
      const max = Math.max(0, reel.scrollWidth - viewW);
      const pct = max > 1 ? Math.min(1, Math.max(0, reel.scrollLeft / max)) : 0;
      const ratio = reel.scrollWidth > 0 ? Math.min(1, viewW / reel.scrollWidth) : 1;
      const thumbW = Math.max(36, Math.round(trackW * ratio));
      const travel = Math.max(0, trackW - thumbW);

      thumb.style.width = `${thumbW}px`;
      thumb.style.transform = `translate3d(${Math.round(travel * pct)}px, 0, 0)`;
      if (prevBtn) prevBtn.disabled = reel.scrollLeft <= 4;
      if (nextBtn) nextBtn.disabled = max - reel.scrollLeft <= 4;
      if (meta) {
        meta.textContent = max > 4
          ? `${Math.round(pct * 100)}% · 拖动或滚轮翻卷`
          : `全览 · 共 ${this.#items.length} 个系列`;
      }
    }
  };

  #scrubToClientX(clientX) {
    const reel = this.$('.series-reel');
    const rail = this.$('.reel-track-rail');
    if (!reel || !rail) return;
    const rect = rail.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));

    cancelAnimationFrame(this.#rafId);
    this.#rafId = 0;

    if (this.#loopMode) {
      const lw = this.#loopWidth();
      if (lw <= 0) return;
      // 映射到主段 [lw, 2*lw)，让拖拽滑块 0%→100% 精准覆盖完整一圈
      const nextPos = lw + pct * (lw - 1);
      reel.scrollLeft = nextPos;
      this.#targetScroll = nextPos;
    } else {
      const max = Math.max(0, reel.scrollWidth - reel.clientWidth);
      const nextPos = pct * max;
      reel.scrollLeft = nextPos;
      this.#targetScroll = nextPos;
    }
    this.#syncVisuals();
  }

  template() {
    const c = PUBLIC_COPY.series;
    const bg = this.#site?.mastheadUrl || '';
    const segments = this.#loopMode
      ? [
          { seg: 'head', list: this.#items },
          { seg: 'main', list: this.#items },
          { seg: 'tail', list: this.#items },
        ]
      : [{ seg: 'main', list: this.#items }];

    return html`
      <main class="inner-page is-reel-mode ${bg ? '' : 'no-head-bg'}">
        <yukilog-page-head kicker="YukiLog — Series" title="${c.title}" lead="${c.lead}" bg="${bg}" compact>
          <span slot="top-right" class="head-stat">共 ${this.#items.length} 个系列</span>
        </yukilog-page-head>

        <div class="reel-stage">
          ${this.#loading
            ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
            : this.#items.length
              ? html`
                  <div class="series-reel" tabindex="0" aria-label="系列横向无限卷轴">
                    ${segments.map(({ seg, list }) =>
                      list.map(
                        (ser, idx) => html`
                          <yukilog-series-spot
                            data-seg="${seg}"
                            data-idx="${idx}"
                            ${idx === 0 ? `data-loop-anchor="${seg}"` : ''}
                          ></yukilog-series-spot>
                        `,
                      ),
                    )}
                  </div>
                `
              : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}
        </div>

        ${!this.#loading && this.#items.length
          ? html`
              <div class="reel-bar-wrap">
                <div class="reel-bar">
                  <button type="button" class="reel-step" data-step="-1" data-tip="向左翻卷" aria-label="向左翻卷">
                    <yukilog-icon name="chevron-left" size="15"></yukilog-icon>
                  </button>
                  <div class="reel-track" role="slider" aria-label="拖动浏览系列卷轴" tabindex="0">
                    <div class="reel-track-rail">
                      <span class="reel-thumb"></span>
                    </div>
                  </div>
                  <button type="button" class="reel-step" data-step="1" data-tip="向右翻卷" aria-label="向右翻卷">
                    <yukilog-icon name="chevron-right" size="15"></yukilog-icon>
                  </button>
                  <span class="reel-meta">共 ${this.#items.length} 个系列</span>
                </div>
              </div>
            `
          : ''}
      </main>
    `;
  }

  onRendered() {
    const spots = this.$$('.series-reel yukilog-series-spot');
    for (const spot of spots) {
      const idx = Number(spot.dataset.idx);
      if (this.#items[idx]) spot.data = { series: this.#items[idx], chapters: null };
    }

    const reel = this.$('.series-reel');
    if (reel) {
      const ensureLoopStart = () => {
        if (this.#loopMode && !this.#loopInitialized) {
          const lw = this.#loopWidth();
          if (lw > 0) {
            this.#loopInitialized = true;
            reel.scrollLeft = lw;
            this.#targetScroll = lw;
          }
        }
        this.#syncVisuals();
      };

      // 鼠标垂直滚轮顺滑阻尼横翻（支持首尾无缝循环）
      reel.addEventListener(
        'wheel',
        (event) => {
          const max = reel.scrollWidth - reel.clientWidth;
          if (max <= 2) return;
          const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
          if (!delta) return;
          event.preventDefault();
          const base = this.#rafId ? this.#targetScroll : reel.scrollLeft;
          if (this.#loopMode) {
            this.#targetScroll = base + delta * 1.45;
          } else {
            this.#targetScroll = Math.max(0, Math.min(max, base + delta * 1.45));
          }
          this.#startSmoothScroll();
        },
        { passive: false, signal: this.signal },
      );

      // 鼠标按住卷轴画布左右横拉
      let dragging = false;
      let dragged = false;
      let startX = 0;
      let startScroll = 0;
      reel.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || reel.scrollWidth <= reel.clientWidth + 2) return;
        dragging = true;
        dragged = false;
        startX = e.clientX;
        startScroll = reel.scrollLeft;
        cancelAnimationFrame(this.#rafId);
        this.#rafId = 0;
        reel.classList.add('is-dragging');
      }, { signal: this.signal });

      window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        if (Math.abs(dx) > 6) dragged = true;
        if (dragged) {
          reel.scrollLeft = startScroll - dx;
          this.#targetScroll = reel.scrollLeft;
          this.#wrapInfiniteScroll();
          // 若发生无缝回绕，同步修正拖拽基准
          startX = e.clientX;
          startScroll = reel.scrollLeft;
          this.#syncVisuals();
        }
      }, { signal: this.signal });

      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        reel.classList.remove('is-dragging');
      };
      window.addEventListener('pointerup', stopDrag, { signal: this.signal });
      window.addEventListener('pointercancel', stopDrag, { signal: this.signal });

      reel.addEventListener('click', (e) => {
        if (dragged) {
          e.preventDefault();
          e.stopPropagation();
          dragged = false;
        }
      }, { capture: true, signal: this.signal });

      reel.addEventListener(
        'scroll',
        () => {
          if (!this.#rafId) {
            this.#wrapInfiniteScroll();
            this.#syncVisuals();
          }
        },
        { passive: true, signal: this.signal },
      );

      this.#resizeObserver?.disconnect();
      this.#resizeObserver = new ResizeObserver(() => ensureLoopStart());
      this.#resizeObserver.observe(reel);
      for (const spot of spots) this.#resizeObserver.observe(spot);
      requestAnimationFrame(() => ensureLoopStart());
    }

    for (const btn of this.$$('[data-step]')) {
      btn.addEventListener('click', () => this.#nudge(Number(btn.dataset.step)), { signal: this.signal });
    }

    // 底部进度条：支持直接按住滑块或轨道任意处左右实时拖动！
    const track = this.$('.reel-track');
    if (track) {
      let scrubbing = false;
      track.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        scrubbing = true;
        track.classList.add('is-scrubbing');
        track.setPointerCapture?.(e.pointerId);
        this.#scrubToClientX(e.clientX);
      }, { signal: this.signal });

      track.addEventListener('pointermove', (e) => {
        if (!scrubbing) return;
        this.#scrubToClientX(e.clientX);
      }, { signal: this.signal });

      const stopScrub = (e) => {
        if (!scrubbing) return;
        scrubbing = false;
        track.classList.remove('is-scrubbing');
        if (track.hasPointerCapture?.(e.pointerId)) {
          track.releasePointerCapture(e.pointerId);
        }
      };
      track.addEventListener('pointerup', stopScrub, { signal: this.signal });
      track.addEventListener('pointercancel', stopScrub, { signal: this.signal });
    }
  }
}

export class YukilogPageSeriesDetail extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['slug'];

  #series = null;
  #loading = true;

  onConnect() {
    void this.#load();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'slug' && oldVal !== newVal && this.isConnected) {
      void this.#load();
      return;
    }
    super.attributeChangedCallback();
  }

  async #load() {
    const slug = this.getAttribute('slug');
    if (!slug) return;
    this.#loading = true;
    this.requestRender();
    try {
      this.#series = await publicApi.seriesDetail(slug);
    } catch (err) {
      toast.error(err?.message || '系列不存在');
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  template() {
    const c = PUBLIC_COPY.series;
    if (this.#loading) return html`<main class="inner-page no-head-bg"><yukilog-skeleton lines="6" height="28"></yukilog-skeleton></main>`;
    const s = this.#series;
    if (!s) return html`<main class="inner-page no-head-bg"><yukilog-empty text="${c.empty}"></yukilog-empty></main>`;

    const chapters = s.chapters || [];
    const groupNames = new Set(chapters.map((ch) => ch.chapterLabel).filter(Boolean));
    const hasGroups = groupNames.size > 0;
    const capText = hasGroups
      ? `共 ${groupNames.size} 章 · ${chapters.length} 篇`
      : `共 ${chapters.length} 篇`;
    let lastGroup = null;

    return html`
      <main class="inner-page no-head-bg">
        <a class="post-back" href="/series" data-spa>← 返回系列</a>
        <yukilog-page-head kicker="YukiLog — Series" title="${s.name}" lead="${s.description || ''}" compact>
          <span slot="top-right" class="head-stat">${capText}</span>
        </yukilog-page-head>

        <div style="margin-top:24px">
          ${chapters.length
            ? html`
                <ol class="series-toc">
                  ${chapters.map((ch, idx) => {
                    const group = ch.chapterLabel || c.unassignedGroup;
                    const groupHeader =
                      hasGroups && group !== lastGroup
                        ? ((lastGroup = group), html`<h2 class="group-title">${group}</h2>`)
                        : '';
                    const no = ch.sectionNumber
                      ? String(ch.sectionNumber).padStart(2, '0')
                      : String(idx + 1).padStart(2, '0');
                    return html`
                      ${groupHeader}
                      <li>
                        <a class="series-toc-row" href="/articles/${ch.slug}" data-spa>
                          <span class="no">${no}</span>
                          <span class="series-toc-main">
                            <span class="t">${ch.seriesTitle || ch.title}</span>
                            ${ch.summary ? html`<span class="series-toc-summary">${ch.summary}</span>` : ''}
                          </span>
                          <time>${formatMonthDay(ch.publishedAt)}</time>
                        </a>
                      </li>
                    `;
                  })}
                </ol>
              `
            : html`<yukilog-empty text="${c.emptyChapters}"></yukilog-empty>`}
        </div>
      </main>
    `;
  }

  onRendered() {
    if (!this.#loading) {
      animateStagger(this.$$('.series-toc-row'), { direction: 0, stagger: 26, distance: 14 });
    }
    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-page-series', YukilogPageSeries);
defineElement('yukilog-page-series-detail', YukilogPageSeriesDetail);
