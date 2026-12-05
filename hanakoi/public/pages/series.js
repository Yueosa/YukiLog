/**
 * 公开站系列页：<yukilog-page-series> & <yukilog-page-series-detail>
 * - 全视口破框横向无限卷轴 + 真透明边缘羽化 + 卡片边缘由小放大渐显入场；
 * - 物理速度 + 指数阻尼惯性引擎（滚轮与拖拽甩动均带丝绒般顺滑惯性，自适应 60/144/240Hz 高刷屏）；
 * - 底部进度条支持直接按住滑块/轨道实时拖拽，完整覆盖单圈 0% → 100% 并无缝循环。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { animateStagger, captureRects, playFlip } from '../../shared/core/motion.js';
import { formatDotDate, formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/components/cover.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openSubscribeModal } from '../components/subscribe-modal.js';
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

  // 真实物理惯性状态（像素/帧 @ 60fps 基准）
  #velocity = 0;
  #pos = 0;
  #rafId = 0;
  #lastTs = 0;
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
    this.#stopPhysics();
    this.#resizeObserver?.disconnect();
  }

  async #load() {
    try {
      const res = await publicApi.seriesList();
      this.#items = res.items || [];
      this.#loopMode = this.#items.length >= 3;
      this.#loopInitialized = false;
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  #stopPhysics() {
    cancelAnimationFrame(this.#rafId);
    this.#rafId = 0;
    this.#velocity = 0;
    this.#lastTs = 0;
  }

  #loopWidth() {
    if (!this.#loopMode) return 0;
    const mainFirst = this.$('[data-loop-anchor="main"]');
    const tailFirst = this.$('[data-loop-anchor="tail"]');
    if (!mainFirst || !tailFirst) return 0;
    return Math.max(0, tailFirst.offsetLeft - mainFirst.offsetLeft);
  }

  #wrapInfinitePos(reel) {
    if (!this.#loopMode) return;
    const lw = this.#loopWidth();
    if (lw <= 0) return;

    if (this.#pos < lw * 0.45) {
      this.#pos += lw;
      reel.scrollLeft = this.#pos;
    } else if (this.#pos >= lw * 1.55) {
      this.#pos -= lw;
      reel.scrollLeft = this.#pos;
    }
  }

  #onKeyDown = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.key === 'ArrowLeft') this.#impulse(-42);
    else if (event.key === 'ArrowRight') this.#impulse(42);
  };

  /** 注入速度冲量并启动基于真实帧间隔的阻尼惯性滑行。 */
  #impulse(dv) {
    const reel = this.$('.series-reel');
    if (!reel) return;
    if (!this.#rafId) {
      this.#pos = reel.scrollLeft;
    }
    // 同向连滚顺滑加速，反向立刻利落制动
    if (Math.sign(dv) !== Math.sign(this.#velocity) && Math.abs(this.#velocity) > 2) {
      this.#velocity *= 0.25;
    }
    this.#velocity = Math.max(-140, Math.min(140, this.#velocity + dv));
    this.#startPhysics();
  }

  #startPhysics() {
    if (this.#rafId) return;
    this.#lastTs = performance.now();

    const step = (now) => {
      const reel = this.$('.series-reel');
      if (!reel) {
        this.#stopPhysics();
        return;
      }

      const dt = Math.min(48, Math.max(4, now - this.#lastTs));
      this.#lastTs = now;
      const frameScale = dt / 16.667;

      this.#pos += this.#velocity * frameScale;
      if (!this.#loopMode) {
        const max = Math.max(0, reel.scrollWidth - reel.clientWidth);
        if (this.#pos <= 0) {
          this.#pos = 0;
          this.#velocity = 0;
        } else if (this.#pos >= max) {
          this.#pos = max;
          this.#velocity = 0;
        }
      }

      reel.scrollLeft = this.#pos;
      this.#wrapInfinitePos(reel);

      // 丝绒指数摩擦阻尼（高刷屏按 frameScale 归一化，手感完全一致）
      this.#velocity *= Math.pow(0.915, frameScale);
      this.#syncVisuals();

      if (Math.abs(this.#velocity) < 0.14) {
        this.#stopPhysics();
        return;
      }
      this.#rafId = requestAnimationFrame(step);
    };

    this.#rafId = requestAnimationFrame(step);
  }

  /** 实时驱动：① 边缘卡片从小放大 + 柔显入场；② 底部进度轨滑块与百分比同步。 */
  #syncVisuals = () => {
    const reel = this.$('.series-reel');
    if (!reel) return;
    const viewW = reel.clientWidth;
    if (!viewW) return;

    const overflow = reel.scrollWidth > viewW + 8;
    reel.classList.toggle('is-all-visible', !overflow);

    // 1. 边缘卡片从小放大入场（自然景深过渡，告别白雾与硬切）
    if (!REDUCED()) {
      const scrollL = reel.scrollLeft;
      const scrollR = scrollL + viewW;
      const edgeZone = Math.min(280, viewW * 0.24);

      for (const spot of this.$$('.series-reel yukilog-series-spot')) {
        const left = spot.offsetLeft;
        const width = spot.offsetWidth;
        if (!width) continue;
        const center = left + width / 2;

        let visibility = 1;
        if (left < scrollL) {
          const visiblePx = Math.max(0, left + width - scrollL);
          visibility = Math.min(1, visiblePx / Math.min(width, edgeZone));
        } else if (left + width > scrollR) {
          const visiblePx = Math.max(0, scrollR - left);
          visibility = Math.min(1, visiblePx / Math.min(width, edgeZone));
        }
        const t = Math.max(0, Math.min(1, visibility));
        const eased = 1 - Math.pow(1 - t, 2.2);
        const scale = 0.88 + 0.12 * eased;
        const opacity = 0.42 + 0.58 * eased;
        spot.style.transformOrigin = center < scrollL + viewW * 0.5 ? 'right center' : 'left center';
        spot.style.transform = `scale(${scale.toFixed(4)})`;
        spot.style.opacity = opacity.toFixed(3);
      }
    }

    // 2. 同步底部进度轨滑块（无限模式双滑块首尾穿梭，绝不从一端突兀瞬移到另一端！）
    const thumb = this.$('.reel-thumb');
    const thumbWrap = this.$('.reel-thumb-wrap');
    const rail = this.$('.reel-track-rail');
    const prevBtn = this.$('[data-step="-1"]');
    const nextBtn = this.$('[data-step="1"]');
    if (!thumb || !rail) return;

    const trackW = rail.clientWidth || 220;

    if (this.#loopMode) {
      const lw = this.#loopWidth();
      if (lw <= 0) return;
      const normalized = (((reel.scrollLeft - lw) % lw) + lw) % lw;
      const pct = normalized / lw;
      const ratio = Math.min(0.85, Math.max(0.14, viewW / lw));
      const thumbW = Math.max(38, Math.round(trackW * ratio));
      const posX = pct * trackW;

      thumb.style.width = `${thumbW}px`;
      thumb.style.transform = `translate3d(${posX.toFixed(1)}px, 0, 0)`;

      if (thumbWrap) {
        if (posX + thumbW > trackW) {
          thumbWrap.style.width = `${thumbW}px`;
          thumbWrap.style.transform = `translate3d(${(posX - trackW).toFixed(1)}px, 0, 0)`;
          thumbWrap.style.opacity = '1';
        } else {
          thumbWrap.style.opacity = '0';
        }
      }

      if (prevBtn) prevBtn.disabled = false;
      if (nextBtn) nextBtn.disabled = false;
    } else {
      const max = Math.max(0, reel.scrollWidth - viewW);
      const pct = max > 1 ? Math.min(1, Math.max(0, reel.scrollLeft / max)) : 0;
      const ratio = reel.scrollWidth > 0 ? Math.min(1, viewW / reel.scrollWidth) : 1;
      const thumbW = Math.max(38, Math.round(trackW * ratio));
      const travel = Math.max(0, trackW - thumbW);

      thumb.style.width = `${thumbW}px`;
      thumb.style.transform = `translate3d(${Math.round(travel * pct)}px, 0, 0)`;
      if (thumbWrap) thumbWrap.style.opacity = '0';
      if (prevBtn) prevBtn.disabled = reel.scrollLeft <= 4;
      if (nextBtn) nextBtn.disabled = max - reel.scrollLeft <= 4;
    }
  };

  #scrubToClientX(clientX) {
    const reel = this.$('.series-reel');
    const rail = this.$('.reel-track-rail');
    if (!reel || !rail) return;
    const rect = rail.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));

    this.#stopPhysics();

    if (this.#loopMode) {
      const lw = this.#loopWidth();
      if (lw <= 0) return;
      const nextPos = lw + pct * (lw - 1);
      this.#pos = nextPos;
      reel.scrollLeft = nextPos;
    } else {
      const max = Math.max(0, reel.scrollWidth - reel.clientWidth);
      const nextPos = pct * max;
      this.#pos = nextPos;
      reel.scrollLeft = nextPos;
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
          <button slot="bottom-right" type="button" class="head-sub-btn" data-act="open-subscribe">
            <yukilog-icon name="rss" size="14"></yukilog-icon>
            <span>订阅系列</span>
          </button>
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
                            data-loop-anchor="${idx === 0 ? seg : ''}"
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
                  <div class="reel-track" role="slider" aria-label="按住拖动浏览系列卷轴" tabindex="0">
                    <div class="reel-track-rail">
                      <span class="reel-thumb"></span>
                      <span class="reel-thumb-wrap" aria-hidden="true"></span>
                    </div>
                  </div>
                  <button type="button" class="reel-step" data-step="1" data-tip="向右翻卷" aria-label="向右翻卷">
                    <yukilog-icon name="chevron-right" size="15"></yukilog-icon>
                  </button>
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
            this.#pos = lw;
            reel.scrollLeft = lw;
          }
        }
        this.#syncVisuals();
      };

      // 鼠标滚轮注入物理速度，获得丝绒惯性与阻尼滑行
      reel.addEventListener(
        'wheel',
        (event) => {
          const max = reel.scrollWidth - reel.clientWidth;
          if (max <= 2) return;
          const rawDelta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
          if (!rawDelta) return;
          event.preventDefault();
          const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? reel.clientWidth * 0.8 : 1;
          const pxDelta = rawDelta * unit;
          this.#impulse(pxDelta * 0.34);
        },
        { passive: false, signal: this.signal },
      );

      // 鼠标按住卷轴画布拖拽，松手无缝延续惯性滑行
      let dragging = false;
      let dragged = false;
      let lastX = 0;
      let lastMoveTime = 0;
      let dragVelocity = 0;

      reel.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || reel.scrollWidth <= reel.clientWidth + 2) return;
        dragging = true;
        dragged = false;
        lastX = e.clientX;
        lastMoveTime = performance.now();
        dragVelocity = 0;
        this.#stopPhysics();
        this.#pos = reel.scrollLeft;
        reel.classList.add('is-dragging');
      }, { signal: this.signal });

      window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const now = performance.now();
        const dx = e.clientX - lastX;
        if (Math.abs(dx) > 4) dragged = true;
        if (dragged) {
          const dt = Math.max(8, now - lastMoveTime);
          dragVelocity = (-dx / dt) * 16.667;
          this.#pos -= dx;
          reel.scrollLeft = this.#pos;
          this.#wrapInfinitePos(reel);
          this.#syncVisuals();
        }
        lastX = e.clientX;
        lastMoveTime = now;
      }, { signal: this.signal });

      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        reel.classList.remove('is-dragging');
        if (dragged && Math.abs(dragVelocity) > 1.2) {
          this.#velocity = Math.max(-110, Math.min(110, dragVelocity * 0.9));
          this.#startPhysics();
        }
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
          if (!this.#rafId && !dragging) {
            this.#pos = reel.scrollLeft;
            this.#wrapInfinitePos(reel);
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

    this.$('[data-act="open-subscribe"]')?.addEventListener('click', () => openSubscribeModal(), { signal: this.signal });

    for (const btn of this.$$('[data-step]')) {
      btn.addEventListener('click', () => this.#impulse(Number(btn.dataset.step) * 44), { signal: this.signal });
    }

    // 底部进度条：支持直接按住滑块或轨道左右实时拖拽！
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
  #order = 'asc';
  #layout = 'grid-3';
  #collapsedChapters = new Set();

  onConnect() {
    void this.#load();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'slug' && oldVal !== newVal && this.isConnected) {
      this.#collapsedChapters.clear();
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
      document.title = `${this.#series.name} · ${COMMON_COPY.brand}`;
    } catch (err) {
      toast.error(err?.message || PUBLIC_COPY.series.notFound);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  #buildChapterGroups(chapters) {
    const groups = [];
    const byKey = new Map();
    for (const ch of chapters) {
      const key = ch.chapterLabel || PUBLIC_COPY.series.unassignedGroup;
      let bucket = byKey.get(key);
      if (!bucket) {
        bucket = { key, title: key, items: [], isUnassigned: !ch.chapterLabel };
        byKey.set(key, bucket);
        groups.push(bucket);
      }
      bucket.items.push(ch);
    }
    return groups;
  }

  #renderFlatArticlesMode(chapters) {
    const c = PUBLIC_COPY.series;
    const artCopy = PUBLIC_COPY.articles;
    const ordered = this.#order === 'desc' ? [...chapters].reverse() : chapters;
    const total = chapters.length;

    return html`
      <div class="detail-toolbar">
        <span class="detail-toolbar-stat">${c.statArticlesOnly(total)}</span>
        <div class="detail-toolbar-controls">
          <yukilog-segmented id="sd-order-seg" tone="ink" memory-key="series-detail:order" value="${this.#order}"></yukilog-segmented>
          <yukilog-segmented id="sd-layout-seg" tone="ink" memory-key="series-detail:layout" value="${this.#layout}"></yukilog-segmented>
        </div>
      </div>

      <div class="flat-grid ${this.#layout === 'grid-2' ? 'is-grid-2' : 'is-grid-3'}" id="flat-grid">
        ${ordered.map((ch, i) => {
          const ordNo = this.#order === 'desc' ? total - i : i + 1;
          const noText = String(ordNo).padStart(2, '0');
          return html`
            <a class="flat-card" href="/articles/${encodeURIComponent(ch.slug)}" data-spa data-flip-id="${ch.slug}">
              <div class="flat-media">
                ${ch.coverUrl
                  ? html`<yukilog-cover src="${ch.coverUrl}" alt="${ch.seriesTitle || ch.title}" seed="${ch.slug}" ratio="16 / 10"></yukilog-cover>`
                  : html`<div class="flat-cover-fallback" style="background:${paletteFor(ch.slug)}"></div>`}
                <span class="flat-no">${noText}</span>
              </div>
              <div class="flat-body">
                <div class="flat-meta">
                  <time>${formatDotDate(ch.publishedAt)}</time>
                  <span>${ch.views} ${artCopy.viewsUnit} · ${ch.likes} ${artCopy.likesUnit}</span>
                </div>
                <h3 class="flat-title">${ch.seriesTitle || ch.title}</h3>
                ${ch.summary ? html`<p class="flat-summary">${ch.summary}</p>` : ''}
              </div>
            </a>
          `;
        })}
      </div>
    `;
  }

  #renderChapteredMode(chapters) {
    const c = PUBLIC_COPY.series;
    const artCopy = PUBLIC_COPY.articles;
    const groups = this.#buildChapterGroups(chapters);

    return html`
      <nav class="chapter-jump-bar" aria-label="${c.chapterJumpAria}">
        ${groups.map(
          (g, idx) => html`
            <button type="button" class="chapter-jump-chip" data-jump-chapter="${idx}">
              <span>${g.title}</span>
              <span class="chapter-jump-cnt">${g.items.length}</span>
            </button>
          `,
        )}
      </nav>

      <div class="chapter-books">
        ${groups.map((g, gIdx) => {
          const collapsed = this.#collapsedChapters.has(g.key);
          return html`
            <section class="chapter-book ${collapsed ? 'is-collapsed' : ''}" id="chapter-book-${gIdx}" data-chapter-key="${g.key}">
              <button type="button" class="chapter-book-head" data-toggle-book="${g.key}" aria-expanded="${collapsed ? 'false' : 'true'}">
                <div class="chapter-book-title-wrap">
                  <span class="chapter-book-bar" aria-hidden="true"></span>
                  <h2 class="chapter-book-title">${g.title}</h2>
                </div>
                <span class="chapter-book-meta">
                  <span>${c.chapterSectionCount(g.items.length)}</span>
                  <span class="chapter-book-chevron"><yukilog-icon name="chevron-down" size="15"></yukilog-icon></span>
                </span>
              </button>

              <div class="chapter-book-body">
                <ol class="chapter-sections">
                  ${g.items.map((ch, idx) => {
                    const no = ch.sectionNumber
                      ? String(ch.sectionNumber).padStart(2, '0')
                      : String(idx + 1).padStart(2, '0');
                    return html`
                      <li class="chapter-section-item">
                        <a class="section-row" href="/articles/${encodeURIComponent(ch.slug)}" data-spa>
                          <span class="section-no">${no}</span>
                          <div class="section-main">
                            <h3 class="section-title">${ch.seriesTitle || ch.title}</h3>
                            ${ch.summary ? html`<p class="section-summary">${ch.summary}</p>` : ''}
                            <div class="section-meta">
                              <time>${formatMonthDay(ch.publishedAt)}</time>
                              <span>${ch.views} ${artCopy.viewsUnit} · ${ch.likes} ${artCopy.likesUnit}</span>
                            </div>
                          </div>
                          ${ch.coverUrl
                            ? html`<img class="section-thumb" src="${ch.coverUrl}" alt="${ch.seriesTitle || ch.title}" loading="lazy">`
                            : ''}
                        </a>
                      </li>
                    `;
                  })}
                </ol>
              </div>
            </section>
          `;
        })}
      </div>
    `;
  }

  template() {
    const c = PUBLIC_COPY.series;
    if (this.#loading) {
      return html`<main class="inner-page detail-page no-head-bg"><yukilog-skeleton lines="6" height="28"></yukilog-skeleton></main>`;
    }
    const s = this.#series;
    if (!s) {
      return html`
        <main class="inner-page detail-page no-head-bg">
          <div class="detail-top-bar">
            <yukilog-back-pill fallback="/series" fallback-label="${c.backToList}"></yukilog-back-pill>
          </div>
          <yukilog-empty text="${c.notFound}"></yukilog-empty>
        </main>
      `;
    }

    const chapters = s.chapters || [];
    const groupNames = new Set(chapters.map((ch) => ch.chapterLabel).filter(Boolean));
    const hasGroups = groupNames.size > 0;
    const capText = hasGroups
      ? c.statChaptersAndArticles(groupNames.size, chapters.length)
      : c.statArticlesOnly(chapters.length);
    const firstSlug = chapters[0]?.slug || '';
    const bg = s.coverUrl || '';

    return html`
      <main class="inner-page detail-page ${bg ? '' : 'no-head-bg'}">
        <div class="detail-top-bar">
          <yukilog-back-pill fallback="/series" fallback-label="${c.backToList}"></yukilog-back-pill>
        </div>

        <yukilog-page-head kicker="${c.kicker}" title="${s.name}" lead="${s.description || ''}" bg="${bg}" compact>
          <span slot="top-right" class="head-stat">${capText}</span>
          <div slot="bottom-right" class="head-actions">
            ${firstSlug
              ? html`<a class="head-start-btn" href="/articles/${encodeURIComponent(firstSlug)}" data-spa><span>${c.startReading}</span><span>→</span></a>`
              : ''}
            <button type="button" class="head-sub-btn" data-act="sub-series">
              <yukilog-icon name="rss" size="14"></yukilog-icon>
              <span>${c.subscribeSeries}</span>
            </button>
          </div>
        </yukilog-page-head>

        <div class="series-detail-body">
          ${chapters.length
            ? (hasGroups ? this.#renderChapteredMode(chapters) : this.#renderFlatArticlesMode(chapters))
            : html`<yukilog-empty text="${c.emptyChapters}"></yukilog-empty>`}
        </div>

        <div class="detail-foot-bar">
          <yukilog-back-pill fallback="/series" fallback-label="${c.backToList}"></yukilog-back-pill>
        </div>
      </main>
    `;
  }

  onRendered() {
    if (this.#loading || !this.#series) return;
    const c = PUBLIC_COPY.series;

    const orderSeg = this.$('#sd-order-seg');
    if (orderSeg) {
      orderSeg.options = [
        { value: 'asc', label: c.orderAsc },
        { value: 'desc', label: c.orderDesc },
      ];
      orderSeg.value = this.#order;
      orderSeg.addEventListener(
        'change',
        (e) => {
          const prevRects = captureRects(this.root);
          this.#order = e.detail.value;
          this.requestRender();
          requestAnimationFrame(() => playFlip(this.root, prevRects));
        },
        { signal: this.signal },
      );
    }

    const layoutSeg = this.$('#sd-layout-seg');
    if (layoutSeg) {
      layoutSeg.options = [
        { value: 'grid-3', label: c.viewGrid3 },
        { value: 'grid-2', label: c.viewGrid2 },
      ];
      layoutSeg.value = this.#layout;
      layoutSeg.addEventListener(
        'change',
        (e) => {
          const prevRects = captureRects(this.root);
          this.#layout = e.detail.value;
          this.requestRender();
          requestAnimationFrame(() => playFlip(this.root, prevRects));
        },
        { signal: this.signal },
      );
    }

    // 章节快捷胶囊：平滑滚动定位到对应章卷册卡并轻闪高亮（绝不修改地址栏 URL！）
    for (const btn of this.$$('[data-jump-chapter]')) {
      btn.addEventListener(
        'click',
        () => {
          const target = this.$(`#chapter-book-${btn.dataset.jumpChapter}`);
          if (!target) return;
          const key = target.dataset.chapterKey;
          if (key && this.#collapsedChapters.has(key)) {
            this.#collapsedChapters.delete(key);
            target.classList.remove('is-collapsed');
            target.querySelector('.chapter-book-head')?.setAttribute('aria-expanded', 'true');
          }
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          target.classList.remove('is-jump-flash');
          void target.offsetWidth;
          target.classList.add('is-jump-flash');
          setTimeout(() => target.classList.remove('is-jump-flash'), 1200);
        },
        { signal: this.signal },
      );
    }

    // 卷册章节折叠（纯局部 class 切换，零重绘）
    for (const headBtn of this.$$('[data-toggle-book]')) {
      headBtn.addEventListener(
        'click',
        () => {
          const key = headBtn.dataset.toggleBook;
          const book = headBtn.closest('.chapter-book');
          if (!key || !book) return;
          if (this.#collapsedChapters.has(key)) {
            this.#collapsedChapters.delete(key);
            book.classList.remove('is-collapsed');
            headBtn.setAttribute('aria-expanded', 'true');
          } else {
            this.#collapsedChapters.add(key);
            book.classList.add('is-collapsed');
            headBtn.setAttribute('aria-expanded', 'false');
          }
        },
        { signal: this.signal },
      );
    }

    animateStagger(this.$$('.flat-card, .chapter-book'), { direction: 0, stagger: 32, distance: 16 });

    this.$('[data-act="sub-series"]')?.addEventListener(
      'click',
      () => openSubscribeModal({ focusSeriesSlug: this.#series?.slug || '' }),
      { signal: this.signal },
    );

    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener(
        'click',
        (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          navigatePath(a.getAttribute('href'));
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-page-series', YukilogPageSeries);
defineElement('yukilog-page-series-detail', YukilogPageSeriesDetail);
