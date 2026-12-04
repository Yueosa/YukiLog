/**
 * 公开站系列页：<yukilog-page-series> & <yukilog-page-series-detail>
 * - 横向卷轴画廊书架：横屏海报与竖屏书封按自然宽高比舒展并肩，滚轮丝滑阻尼横向翻动；
 * - 底部毛玻璃滚动进度轨：实时映射视野窗口位置与百分比，支持点击进度轨定位、左右步进与键盘 ←/→。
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

export class YukilogPageSeries extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #loading = true;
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
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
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
    const step = Math.max(320, Math.round(reel.clientWidth * 0.55));
    const max = Math.max(0, reel.scrollWidth - reel.clientWidth);
    this.#targetScroll = Math.max(0, Math.min(max, (this.#rafId ? this.#targetScroll : reel.scrollLeft) + direction * step));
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
        this.#rafId = 0;
        this.#syncProgress();
        return;
      }
      reel.scrollLeft += diff * 0.18;
      this.#syncProgress();
      this.#rafId = requestAnimationFrame(tick);
    };
    this.#rafId = requestAnimationFrame(tick);
  }

  #syncProgress = () => {
    const stage = this.$('.reel-stage');
    const reel = this.$('.series-reel');
    const thumb = this.$('.reel-thumb');
    const meta = this.$('.reel-meta');
    const prevBtn = this.$('[data-step="-1"]');
    const nextBtn = this.$('[data-step="1"]');
    if (!reel || !thumb) return;

    const max = Math.max(0, reel.scrollWidth - reel.clientWidth);
    const ratio = reel.scrollWidth > 0 ? Math.min(1, reel.clientWidth / reel.scrollWidth) : 1;
    const pct = max > 1 ? Math.min(1, Math.max(0, reel.scrollLeft / max)) : 0;

    stage?.classList.toggle('can-left', reel.scrollLeft > 4);
    stage?.classList.toggle('can-right', max - reel.scrollLeft > 4);

    if (prevBtn) prevBtn.disabled = reel.scrollLeft <= 4;
    if (nextBtn) nextBtn.disabled = max - reel.scrollLeft <= 4;

    const track = this.$('.reel-track');
    const trackW = track?.clientWidth || 200;
    const thumbW = Math.max(32, Math.round(trackW * ratio));
    const travel = Math.max(0, trackW - thumbW);
    thumb.style.width = `${thumbW}px`;
    thumb.style.transform = `translate3d(${Math.round(travel * pct)}px, 0, 0)`;

    if (meta) {
      meta.textContent = max > 4
        ? `${Math.round(pct * 100)}% · 滚轮横向翻卷`
        : `全览 · 共 ${this.#items.length} 个系列`;
    }
  };

  template() {
    const c = PUBLIC_COPY.series;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="inner-page is-reel-mode ${bg ? '' : 'no-head-bg'}">
        <yukilog-page-head kicker="YukiLog — Series" title="${c.title}" lead="${c.lead}" bg="${bg}" compact>
          <span slot="top-right" class="head-stat">共 ${this.#items.length} 个系列</span>
        </yukilog-page-head>

        <div class="reel-stage">
          <span class="reel-fade left" aria-hidden="true"></span>
          <span class="reel-fade right" aria-hidden="true"></span>

          ${this.#loading
            ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
            : this.#items.length
              ? html`
                  <div class="series-reel" tabindex="0" aria-label="系列横向卷轴">
                    ${this.#items.map((ser) => html`<yukilog-series-spot data-slug="${ser.slug}"></yukilog-series-spot>`)}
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
                  <div class="reel-track" role="scrollbar" aria-label="卷轴进度">
                    <span class="reel-thumb"></span>
                  </div>
                  <button type="button" class="reel-step" data-step="1" data-tip="向右翻卷" aria-label="向右翻卷">
                    <yukilog-icon name="chevron-right" size="15"></yukilog-icon>
                  </button>
                  <span class="reel-meta">全览 · 共 ${this.#items.length} 个系列</span>
                </div>
              </div>
            `
          : ''}
      </main>
    `;
  }

  onRendered() {
    const spots = this.$$('yukilog-series-spot');
    spots.forEach((spot, i) => {
      if (this.#items[i]) spot.data = { series: this.#items[i], chapters: null };
    });

    if (!this.#loading && spots.length) {
      animateStagger(spots, { direction: 1, stagger: 60, distance: 30 });
    }

    const reel = this.$('.series-reel');
    if (reel) {
      this.#targetScroll = reel.scrollLeft;

      // 鼠标垂直滚轮顺滑转化为横向卷轴翻动（保留原生横向触摸板滑动）
      reel.addEventListener(
        'wheel',
        (event) => {
          const max = reel.scrollWidth - reel.clientWidth;
          if (max <= 2) return;
          const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
          if (!delta) return;
          event.preventDefault();
          const base = this.#rafId ? this.#targetScroll : reel.scrollLeft;
          this.#targetScroll = Math.max(0, Math.min(max, base + delta * 1.45));
          this.#startSmoothScroll();
        },
        { passive: false, signal: this.signal },
      );

      // 鼠标按住拖拽横拉（区分点击 vs 拖拽，绝不误触跳转）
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
          this.#syncProgress();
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

      reel.addEventListener('scroll', this.#syncProgress, { passive: true, signal: this.signal });

      this.#resizeObserver?.disconnect();
      this.#resizeObserver = new ResizeObserver(() => this.#syncProgress());
      this.#resizeObserver.observe(reel);
      for (const spot of spots) this.#resizeObserver.observe(spot);
      requestAnimationFrame(() => this.#syncProgress());
    }

    for (const btn of this.$$('[data-step]')) {
      btn.addEventListener('click', () => this.#nudge(Number(btn.dataset.step)), { signal: this.signal });
    }

    // 点击底部进度轨任意位置平滑跳过去
    this.$('.reel-track')?.addEventListener('click', (e) => {
      if (!reel) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const max = Math.max(0, reel.scrollWidth - reel.clientWidth);
      this.#targetScroll = Math.round(max * pct);
      this.#startSmoothScroll();
    }, { signal: this.signal });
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
