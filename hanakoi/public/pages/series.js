/**
 * 公开站系列页：<yukilog-page-series> & <yukilog-page-series-detail>
 * - 全视口破框横向无限卷轴 + 真透明边缘羽化 + 卡片边缘由小放大渐显入场；
 * - 物理速度 + 指数阻尼惯性引擎（滚轮与拖拽甩动均带丝绒般顺滑惯性，自适应 60/144/240Hz 高刷屏）；
 * - 底部进度条支持直接按住滑块/轨道实时拖拽，完整覆盖单圈 0% → 100% 并无缝循环。
 */

import '../components/page-head.js';
import '../components/series-spot.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  animateEntrance,
  animateExit,
  animateStagger,
  armCoverTransition,
  captureRects,
  isPageEntranceSuppressed,
  isReducedMotion,
  measureCoverOrigin,
  notifyBootPageReady,
  onPageReveal,
  playFlip,
  scaleEnterMs,
  syncPillThumb,
} from '../../shared/core/motion.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/components/cover.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openSubscribeModal } from '../components/subscribe-loader.js';
import { publicApi } from '../api/client.js';

const [showcaseSheet, sheet] = await Promise.all([
  loadStyleSheet(new URL('../components/article-showcase.css', import.meta.url)),
  loadStyleSheet(new URL('./series.css', import.meta.url)),
]);
const REDUCED = () => false;
const PAGE_SIZE = 6;

export class YukilogPageSeries extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #loading = true;
  #shellMounted = false;
  #revealed = isReducedMotion();
  #reelEntered = false;
  #enterTimer = 0;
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
    this.#syncHead();
  }

  onConnect() {
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    window.addEventListener('keydown', this.#onKeyDown, { signal: this.signal });
    void this.#load();
  }

  onDisconnect() {
    clearTimeout(this.#enterTimer);
    this.#stopPhysics();
    this.#resizeObserver?.disconnect();
  }

  #syncHead() {
    const pageEl = this.$('.inner-page');
    const head = this.$('yukilog-page-head');
    const stat = this.$('#series-total-stat');
    const bg = this.#site?.mastheadUrl || '';
    if (pageEl) pageEl.classList.toggle('no-head-bg', !bg);
    if (head) head.setAttribute('bg', bg);
    if (stat) stat.textContent = PUBLIC_COPY.series.totalStat(this.#items.length);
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
      this.#syncHead();
      this.#renderReelStage();
      notifyBootPageReady();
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

      const cards = this.$$('.series-reel yukilog-series-spot').map((spot) => ({ spot, left: spot.offsetLeft, width: spot.offsetWidth }));
      for (const { spot, left, width } of cards) {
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

  #ensureLoopStart = () => {
    const reel = this.$('.series-reel');
    if (!reel) return;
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

  /** 首进斜切揭示后的画廊书卷分幕入场：刊头揭幕 → 画廊视窗左向右展开 + 视口内书卷卡横向轻滑落位 → 底部进度轨舒展。 */
  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance();
    if (!this.#loading && this.#items.length) {
      this.#playReelEntrance();
    }
  }

  #playReelEntrance() {
    if (this.#reelEntered) return;
    this.#reelEntered = true;
    this.#ensureLoopStart();
    if (isReducedMotion()) return;

    const stage = this.$('.reel-stage');
    const barWrap = this.$('.reel-bar-wrap');
    clearTimeout(this.#enterTimer);
    stage?.classList.remove('is-entering');
    barWrap?.classList.remove('is-entering');
    if (stage) void stage.offsetWidth;
    stage?.classList.add('is-entering');
    barWrap?.classList.add('is-entering');
    this.#enterTimer = setTimeout(() => {
      stage?.classList.remove('is-entering');
      barWrap?.classList.remove('is-entering');
    }, scaleEnterMs(960));

    // 仅对当前视口可见卡片叠加独立 CSS `translate` 入场滑行，与 #syncVisuals 的 transform: scale(...) 完全正交零冲突
    const reel = this.$('.series-reel');
    if (!reel) return;
    const viewL = reel.scrollLeft;
    const viewR = viewL + reel.clientWidth;
    const visibleSpots = this.$$('.series-reel yukilog-series-spot')
      .filter((spot) => spot.offsetLeft + spot.offsetWidth > viewL - 40 && spot.offsetLeft < viewR + 80)
      .sort((a, b) => a.offsetLeft - b.offsetLeft);

    visibleSpots.forEach((spot, idx) => {
      if (typeof spot.animate !== 'function') return;
      spot.animate(
        [
          { translate: '56px 12px' },
          { translate: '0 0' },
        ],
        {
          duration: scaleEnterMs(640),
          delay: scaleEnterMs(85 + Math.min(idx * 68, 280)),
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        },
      );
    });
  }

  #renderReelStage() {
    const stage = this.$('#reel-stage');
    const barWrap = this.$('#reel-bar-wrap');
    if (!stage) return;
    const c = PUBLIC_COPY.series;
    const segments = this.#loopMode
      ? [
          { seg: 'head', list: this.#items },
          { seg: 'main', list: this.#items },
          { seg: 'tail', list: this.#items },
        ]
      : [{ seg: 'main', list: this.#items }];

    renderInto(
      stage,
      this.#loading
        ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
        : this.#items.length
          ? html`
              <div class="series-reel" tabindex="0" aria-label="${c.reelAria}">
                ${segments.map(({ seg, list }) =>
                  list.map(
                    (ser, idx) => html`
                      <yukilog-series-spot
                        data-seg="${seg}"
                        data-idx="${idx}"
                        data-loop-anchor="${idx === 0 ? seg : ''}"
                        ${seg !== 'main' ? html`aria-hidden="true" inert` : ''}
                      ></yukilog-series-spot>
                    `,
                  ),
                )}
              </div>
            `
          : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`,
    );

    if (barWrap) {
      barWrap.classList.toggle('is-hidden', this.#loading || !this.#items.length);
    }

    const spots = this.$$('.series-reel yukilog-series-spot');
    for (const spot of spots) {
      const idx = Number(spot.dataset.idx);
      if (this.#items[idx]) spot.data = { series: this.#items[idx], chapters: null };
    }

    const reel = this.$('.series-reel');
    this.#resizeObserver?.disconnect();
    if (!reel) return;

    reel.addEventListener('dragstart', (e) => e.preventDefault(), { signal: this.signal });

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
    }, { passive: true, signal: this.signal });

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

    this.#resizeObserver = new ResizeObserver(() => this.#ensureLoopStart());
    this.#resizeObserver.observe(reel);
    for (const spot of spots) this.#resizeObserver.observe(spot);
    requestAnimationFrame(() => {
      this.#ensureLoopStart();
      if (this.#revealed && !this.#reelEntered) {
        this.#playReelEntrance();
      }
    });
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.series;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="inner-page is-reel-mode ${bg ? '' : 'no-head-bg'} ${this.#revealed ? '' : 'is-staging'}">
        <yukilog-page-head kicker="${c.kicker}" title="${c.title}" lead="${c.lead}" bg="${bg}" compact ${this.#revealed ? '' : 'staged'}>
          <span slot="top-right" class="head-stat" id="series-total-stat">${c.totalStat(this.#items.length)}</span>
          <button slot="bottom-right" type="button" class="head-sub-btn" data-act="open-subscribe">
            <yukilog-icon name="rss" size="14"></yukilog-icon>
            <span>${c.subscribeButton}</span>
          </button>
        </yukilog-page-head>

        <div class="reel-stage" id="reel-stage"></div>

        <div class="reel-bar-wrap is-hidden" id="reel-bar-wrap">
          <div class="reel-bar">
            <button type="button" class="reel-step" data-step="-1" data-tip="${c.reelPrev}" aria-label="${c.reelPrev}">
              <yukilog-icon name="chevron-left" size="15"></yukilog-icon>
            </button>
            <div class="reel-track" role="slider" aria-label="${c.reelTrackAria}" tabindex="0">
              <div class="reel-track-rail">
                <span class="reel-thumb"></span>
                <span class="reel-thumb-wrap" aria-hidden="true"></span>
              </div>
            </div>
            <button type="button" class="reel-step" data-step="1" data-tip="${c.reelNext}" aria-label="${c.reelNext}">
              <yukilog-icon name="chevron-right" size="15"></yukilog-icon>
            </button>
          </div>
        </div>
      </main>
    `;
  }

  onRendered() {
    this.#syncHead();
    this.#renderReelStage();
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
      }, { passive: true, signal: this.signal });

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
  static styles = [showcaseSheet, sheet];
  static observedAttributes = ['slug'];

  #series = null;
  #loading = true;
  #revealed = isReducedMotion() || isPageEntranceSuppressed();
  #contentEntered = isPageEntranceSuppressed();
  #listReadyResolvers = [];
  #order = 'asc';
  #layout = 'grid-3';
  #page = 1;
  #activeChapterIdx = 0;
  #pendingFlip = null;
  #pendingDir = 0;

  #readQueryState() {
    const params = new URLSearchParams(window.location.search);
    const rawPage = Number.parseInt(params.get('page') || '', 10);
    this.#page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
    const rawOrder = params.get('order');
    this.#order = rawOrder === 'desc' ? 'desc' : 'asc';
  }

  #syncQueryUrl() {
    const chapters = this.#series?.chapters || [];
    const hasGroups = chapters.some((ch) => Boolean(ch.chapterLabel));
    if (hasGroups) return;
    const params = new URLSearchParams(window.location.search);
    if (this.#page > 1) params.set('page', String(this.#page));
    else params.delete('page');
    if (this.#order === 'desc') params.set('order', 'desc');
    else params.delete('order');
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }

  onConnect() {
    this.#readQueryState();
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.#series || this.#loading) return;
        const tag = e.composedPath?.()[0]?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const chapters = this.#series.chapters || [];
        const hasGroups = chapters.some((ch) => Boolean(ch.chapterLabel));
        if (hasGroups) return;
        const totalPages = Math.max(1, Math.ceil(chapters.length / PAGE_SIZE));
        if (e.key === 'ArrowLeft' && this.#page > 1) {
          this.#pendingDir = -1;
          this.#page -= 1;
          this.#syncQueryUrl();
          this.requestRender();
        } else if (e.key === 'ArrowRight' && this.#page < totalPages) {
          this.#pendingDir = 1;
          this.#page += 1;
          this.#syncQueryUrl();
          this.requestRender();
        }
      },
      { signal: this.signal },
    );
    void this.#load();
  }

  onDisconnect() {
    this.#resolveListReady();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'slug' && oldVal !== newVal && this.isConnected) {
      this.#readQueryState();
      this.#activeChapterIdx = 0;
      void this.#load();
      return;
    }
    super.attributeChangedCallback();
  }

  async #load() {
    const slug = this.getAttribute('slug');
    if (!slug) return;
    this.#loading = true;
    this.#readQueryState();
    this.#activeChapterIdx = 0;
    this.#contentEntered = isPageEntranceSuppressed();
    this.requestRender();
    try {
      this.#series = await publicApi.seriesDetail(slug);
      document.title = `${this.#series.name} · ${COMMON_COPY.brand}`;
      const chapters = this.#series?.chapters || [];
      const hasGroups = chapters.some((ch) => Boolean(ch.chapterLabel));
      if (!hasGroups && chapters.length) {
        const totalPages = Math.max(1, Math.ceil(chapters.length / PAGE_SIZE));
        if (this.#page > totalPages) {
          this.#page = totalPages;
          this.#syncQueryUrl();
        }
      }
    } catch (err) {
      toast.error(err?.message || PUBLIC_COPY.series.notFound);
    } finally {
      this.#loading = false;
      this.requestRender();
      this.#resolveListReady();
      notifyBootPageReady();
    }
  }

  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance();
    if (!this.#loading && this.#series) {
      this.#playDetailContentEntrance();
    }
  }

  #playDetailContentEntrance() {
    if (this.#contentEntered || isReducedMotion() || isPageEntranceSuppressed()) return;
    this.#contentEntered = true;
    const toolbar = this.$('.detail-toolbar');
    const jumpBar = this.$('.chapter-jump-bar');
    const cards = this.$$('.shelf .card');
    const books = this.$$('.chapter-book');
    const pager = this.$('.pager-wrap');
    if (toolbar) animateEntrance([toolbar], { dx: 0, dy: -12, duration: 440, delayBase: 70, scale: 0.99 });
    if (jumpBar) animateEntrance([jumpBar], { dx: -16, dy: 0, duration: 440, delayBase: 75, scale: 0.99 });
    if (cards.length) {
      const cols = this.#layout === 'grid-2' ? 2 : 3;
      animateEntrance(cards, {
        dx: -14,
        dy: 24,
        duration: 520,
        delayBase: 120,
        scale: 0.955,
        delayForIndex: (i) => Math.min((Math.floor(i / cols) + (i % cols)) * 54, 280),
      });
    } else if (books.length) {
      animateEntrance(books.slice(0, 4), { dx: 28, dy: 10, stagger: 70, duration: 520, delayBase: 110, scale: 0.975 });
    }
    if (pager) animateEntrance([pager], { dx: 0, dy: 14, duration: 420, delayBase: 220, scale: 0.985 });
  }

  /** 等待系列详情文章卡片就绪（供无章系列反向 Cover FLIP 定位使用）。 */
  whenListReady(timeoutMs = 550) {
    if (!this.#loading && this.#series) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(done, timeoutMs);
      this.#listReadyResolvers.push(done);
    });
  }

  #resolveListReady() {
    if (!this.#listReadyResolvers.length) return;
    const list = this.#listReadyResolvers.splice(0);
    for (const fn of list) fn();
  }

  /** 返回无章系列展柜中指定文章卡封面的视口几何（有章模式无大图返回 null）。 */
  findArticleCoverTarget(slug) {
    if (!slug) return null;
    const card = this.$(`.shelf .card[data-flip-id="${CSS.escape(slug)}"]`);
    const coverEl = card?.querySelector('.card-cover');
    if (!coverEl) return null;
    const r = coverEl.getBoundingClientRect();
    if (r.width < 20 || r.height < 20 || r.bottom < 48 || r.top > window.innerHeight - 24) return null;
    return {
      el: coverEl,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      radius: getComputedStyle(coverEl).borderRadius || '12px',
    };
  }

  playCoverExit(activeSlug) {
    if (isReducedMotion()) return false;
    animateExit([this.$('yukilog-page-head')], { dy: -18, scale: 0.985, duration: 180 });
    animateExit([this.$('.detail-toolbar')], { dy: -12, scale: 0.99, duration: 170 });
    animateExit([this.$('.pager-wrap')], { dy: 16, scale: 0.98, duration: 165 });
    const siblings = [];
    for (const card of this.$$('.shelf .card')) {
      if (card.dataset.flipId === activeSlug) {
        const cov = card.querySelector('.card-cover');
        if (cov) cov.style.visibility = 'hidden';
        animateExit([card.querySelector('.card-body')], { dy: 10, scale: 0.98, duration: 150 });
        animateExit([card], { scale: 1, duration: 165 });
      } else {
        siblings.push(card);
      }
    }
    animateExit(siblings, { dy: 16, scale: 0.955, duration: 185, stagger: 16, maxStagger: 64 });
    return true;
  }

  playCoverReturnEnter(returnSlug) {
    if (isReducedMotion()) return;
    const head = this.$('yukilog-page-head');
    const toolbar = this.$('.detail-toolbar');
    const pager = this.$('.pager-wrap');
    if (head) animateEntrance([head], { dx: 0, dy: -18, duration: 420, delayBase: 0, scale: 0.99 });
    if (toolbar) animateEntrance([toolbar], { dx: 0, dy: -10, duration: 400, delayBase: 35, scale: 0.99 });
    if (pager) animateEntrance([pager], { dx: 0, dy: 16, duration: 380, delayBase: 140, scale: 0.985 });
    const siblings = [];
    for (const card of this.$$('.shelf .card')) {
      if (returnSlug && card.dataset.flipId === returnSlug) {
        const body = card.querySelector('.card-body');
        if (body) animateEntrance([body], { dx: 0, dy: 12, duration: 380, delayBase: 90, scale: 0.99 });
      } else {
        siblings.push(card);
      }
    }
    if (siblings.length) {
      animateEntrance(siblings, { dx: 0, dy: 24, stagger: 38, duration: 460, delayBase: 30, scale: 0.955 });
    }
  }

  playCoverReturnLanded(returnSlug) {
    if (!returnSlug || isReducedMotion()) return;
    const card = this.$(`.shelf .card[data-flip-id="${CSS.escape(returnSlug)}"]`);
    if (!card || typeof card.animate !== 'function') return;
    card.animate(
      [
        { boxShadow: '0 16px 34px -16px color-mix(in srgb, var(--yk-color-primary) 42%, transparent)' },
        { boxShadow: '0 2px 10px rgb(28 39 51 / 4%)' },
      ],
      { duration: 420, easing: 'ease-out' },
    );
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

  /* 形态 A：无章纯篇，100% 复用 /articles 同源展柜卡片样式与 100dvh 翻页架构 */
  #renderFlatArticlesMode(chapters) {
    const c = PUBLIC_COPY.series;
    const ordered = this.#order === 'desc' ? [...chapters].reverse() : chapters;
    const total = ordered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const safePage = Math.min(this.#page, totalPages);
    const start = (safePage - 1) * PAGE_SIZE;
    const slice = ordered.slice(start, start + PAGE_SIZE);

    return html`
      <div class="detail-toolbar">
        <span class="detail-toolbar-stat">${c.statArticlesOnly(total)}</span>
        <div class="detail-toolbar-controls">
          <div class="view-switch" id="sd-view-switch" role="group" aria-label="${c.viewGrid3}">
            <span class="yk-pill-thumb" aria-hidden="true"></span>
            <button
              type="button"
              data-layout="grid-3"
              data-tip="${c.viewGrid3}"
              aria-label="${c.viewGrid3}"
              aria-pressed="${this.#layout === 'grid-3' ? 'true' : 'false'}"
            ><yukilog-icon name="grid-3" size="15"></yukilog-icon></button>
            <button
              type="button"
              data-layout="grid-2"
              data-tip="${c.viewGrid2}"
              aria-label="${c.viewGrid2}"
              aria-pressed="${this.#layout === 'grid-2' ? 'true' : 'false'}"
            ><yukilog-icon name="grid-2" size="15"></yukilog-icon></button>
          </div>
          <yukilog-segmented id="sd-order-seg" tone="ink" memory-key="series-detail:order" value="${this.#order}"></yukilog-segmented>
        </div>
      </div>

      <div class="shelf-wrap">
        <div class="shelf layout-${this.#layout}">
          ${slice.map((ch, idx) => {
            const ordNo = this.#order === 'desc' ? total - (start + idx) : start + idx + 1;
            const noBadge = c.orderLabel(ordNo);
            return html`
              <a class="card" href="/articles/${encodeURIComponent(ch.slug)}" data-flip-id="${ch.slug}" data-spa>
                <div class="card-cover">
                  ${ch.coverUrl
                    ? html`<img class="cover-img" src="${ch.coverUrl}" alt="${ch.seriesTitle || ch.title}" loading="lazy">`
                    : html`<div class="cover-fallback" style="background:${paletteFor(ch.slug)}"></div>`}
                  <span class="cover-cat">${noBadge}</span>
                  <span class="cover-date">${formatMonthDay(ch.publishedAt)}</span>
                </div>
                <div class="card-body">
                  <h2 class="card-title"><span>${ch.seriesTitle || ch.title}</span></h2>
                  ${ch.summary ? html`<p class="card-summary">${ch.summary}</p>` : ''}
                  <div class="card-foot">
                    <span class="card-tags">${this.#series.name}</span>
                    <span class="card-stats">
                      <span class="stat-item"><yukilog-icon name="eye" size="12"></yukilog-icon>${ch.views}</span>
                      <span class="stat-item"><yukilog-icon name="heart" size="12"></yukilog-icon>${ch.likes}</span>
                    </span>
                  </div>
                </div>
              </a>
            `;
          })}
        </div>
      </div>

      ${totalPages > 1
        ? html`
            <div class="pager-wrap">
              <yukilog-pager scope="series-detail" page="${safePage}" total-pages="${totalPages}"></yukilog-pager>
            </div>
          `
        : ''}
    `;
  }

  /* 形态 B：有章—节，100dvh 固定刊头 + 章节快捷胶囊 + 横向卷轴式章卷舞台 */
  #renderChapteredMode(chapters) {
    const c = PUBLIC_COPY.series;
    const artCopy = PUBLIC_COPY.articles;
    const groups = this.#buildChapterGroups(chapters);

    return html`
      <nav class="chapter-jump-bar" id="chapter-jump-bar" aria-label="${c.chapterJumpAria}">
        ${groups.map(
          (g, idx) => html`
            <button
              type="button"
              class="chapter-jump-chip ${idx === this.#activeChapterIdx ? 'is-active' : ''}"
              data-jump-chapter="${idx}"
            >
              <span>${g.title}</span>
              <span class="chapter-jump-cnt">${g.items.length}</span>
            </button>
          `,
        )}
      </nav>

      <div class="chapter-reel-stage" id="chapter-reel-stage">
        <div class="chapter-reel-track" id="chapter-reel-track">
          ${groups.map(
            (g, gIdx) => html`
              <section class="chapter-book" id="chapter-book-${gIdx}" data-chapter-idx="${gIdx}">
                <header class="chapter-book-head">
                  <div class="chapter-book-title-wrap">
                    <span class="chapter-book-bar" aria-hidden="true"></span>
                    <h2 class="chapter-book-title">${g.title}</h2>
                  </div>
                  <span class="chapter-book-meta">${c.chapterSectionCount(g.items.length)}</span>
                </header>

                <div class="chapter-book-scroll">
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
            `,
          )}
        </div>
      </div>
    `;
  }

  template() {
    const c = PUBLIC_COPY.series;
    if (this.#loading) {
      return html`<main class="inner-page detail-page no-head-bg ${this.#revealed ? '' : 'is-staging'}"><yukilog-skeleton lines="6" height="28"></yukilog-skeleton></main>`;
    }
    const s = this.#series;
    if (!s) {
      return html`
        <main class="inner-page detail-page no-head-bg">
          <yukilog-back-pill fallback="/series" fallback-label="${c.backToList}"></yukilog-back-pill>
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
      <main class="inner-page detail-page is-locked-stage ${bg ? '' : 'no-head-bg'} ${this.#revealed ? '' : 'is-staging'}">
        <yukilog-page-head kicker="${c.kicker}" title="${s.name}" lead="${s.description || ''}" bg="${bg}" compact ${this.#revealed ? '' : 'staged'}>
          <div slot="top-right" class="head-top-group">
            <yukilog-back-pill fallback="/series" fallback-label="${c.backToList}" tone="${bg ? 'on-media' : ''}"></yukilog-back-pill>
            <span class="head-stat">${capText}</span>
          </div>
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

        ${chapters.length
          ? (hasGroups ? this.#renderChapteredMode(chapters) : this.#renderFlatArticlesMode(chapters))
          : html`<div class="detail-empty"><yukilog-empty text="${c.emptyChapters}"></yukilog-empty></div>`}
      </main>
    `;
  }

  onRendered() {
    if (this.#loading || !this.#series) return;
    const c = PUBLIC_COPY.series;

    // 同步无章展柜的 3x2/2x3 视图滑块与正/倒序分段器
    const viewSwitch = this.$('#sd-view-switch');
    if (viewSwitch) {
      requestAnimationFrame(() => {
        syncPillThumb(viewSwitch, viewSwitch.querySelector('[aria-pressed="true"]'), 'series-detail:view');
      });
      for (const btn of viewSwitch.querySelectorAll('[data-layout]')) {
        btn.addEventListener(
          'click',
          () => {
            if (this.#layout === btn.dataset.layout) return;
            this.#pendingFlip = captureRects(this.root);
            this.#layout = btn.dataset.layout;
            this.requestRender();
          },
          { signal: this.signal },
        );
      }
    }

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
          this.#pendingFlip = captureRects(this.root);
          this.#order = e.detail.value === 'desc' ? 'desc' : 'asc';
          this.#page = 1;
          this.#syncQueryUrl();
          this.requestRender();
        },
        { signal: this.signal },
      );
    }

    this.$('yukilog-pager')?.addEventListener(
      'page-change',
      (e) => {
        this.#pendingDir = e.detail.page > this.#page ? 1 : -1;
        this.#page = e.detail.page;
        this.#syncQueryUrl();
        this.requestRender();
      },
      { signal: this.signal },
    );

    if (this.#pendingFlip) {
      const rects = this.#pendingFlip;
      this.#pendingFlip = null;
      playFlip(this.root, rects);
    } else if (this.#revealed && !isPageEntranceSuppressed()) {
      if (!this.#contentEntered) {
        this.#playDetailContentEntrance();
      } else {
        animateStagger(this.$$('.shelf .card, .chapter-book'), {
          direction: this.#pendingDir,
          stagger: 32,
          distance: 22,
        });
      }
      this.#pendingDir = 0;
    }

    // 有章模式：横向卷轴章卷舞台交互（顶部胶囊平滑横滑 + 智能滚轮横翻 + 拖拽横滑）
    const stage = this.$('#chapter-reel-stage');
    if (stage) {
      const syncActiveChip = () => {
        const books = [...stage.querySelectorAll('.chapter-book')];
        if (!books.length) return;
        const stageLeft = stage.getBoundingClientRect().left;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (const book of books) {
          const dist = Math.abs(book.getBoundingClientRect().left - stageLeft);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = Number(book.dataset.chapterIdx) || 0;
          }
        }
        if (bestIdx !== this.#activeChapterIdx) {
          this.#activeChapterIdx = bestIdx;
          for (const chip of this.$$('[data-jump-chapter]')) {
            chip.classList.toggle('is-active', Number(chip.dataset.jumpChapter) === bestIdx);
          }
        }
      };

      stage.addEventListener('scroll', syncActiveChip, { passive: true, signal: this.signal });

      // 鼠标滚轮智能分流：若指针在可纵向滚动的章内列表且未触顶/底，正常纵滚；否则平滑横向翻章
      stage.addEventListener(
        'wheel',
        (e) => {
          if (stage.scrollWidth <= stage.clientWidth + 2) return;
          if (!e.deltaY || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
          const scroller = e.target.closest?.('.chapter-book-scroll');
          if (scroller && scroller.scrollHeight > scroller.clientHeight + 2) {
            const atTop = scroller.scrollTop <= 1 && e.deltaY < 0;
            const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 && e.deltaY > 0;
            if (!atTop && !atBottom) return;
          }
          e.preventDefault();
          stage.scrollLeft += e.deltaY;
        },
        { passive: false, signal: this.signal },
      );

      for (const btn of this.$$('[data-jump-chapter]')) {
        btn.addEventListener(
          'click',
          () => {
            const idx = Number(btn.dataset.jumpChapter) || 0;
            this.#activeChapterIdx = idx;
            for (const chip of this.$$('[data-jump-chapter]')) {
              chip.classList.toggle('is-active', Number(chip.dataset.jumpChapter) === idx);
            }
            const target = this.$(`#chapter-book-${idx}`);
            if (!target) return;
            target.scrollIntoView({ behavior: REDUCED() ? 'auto' : 'smooth', inline: 'start', block: 'nearest' });
            target.classList.remove('is-jump-flash');
            void target.offsetWidth;
            target.classList.add('is-jump-flash');
            setTimeout(() => target.classList.remove('is-jump-flash'), 1100);
          },
          { signal: this.signal },
        );
      }
    }

    this.$('[data-act="sub-series"]')?.addEventListener(
      'click',
      () => openSubscribeModal({ focusSeriesSlug: this.#series?.slug || '' }),
      { signal: this.signal },
    );

    for (const a of this.$$('a[data-spa]')) {
      const href = a.getAttribute('href') || '';
      if (href.startsWith('/articles/')) {
        const slug = decodeURIComponent(href.slice('/articles/'.length).split(/[?#]/)[0]);
        if (slug) {
          let hoverTimer = 0;
          a.addEventListener('pointerenter', () => {
            clearTimeout(hoverTimer);
            hoverTimer = setTimeout(() => void publicApi.prefetchArticle(slug), 75);
          }, { passive: true, signal: this.signal });
          a.addEventListener('pointerleave', () => clearTimeout(hoverTimer), { passive: true, signal: this.signal });
          a.addEventListener('pointerdown', () => {
            clearTimeout(hoverTimer);
            void publicApi.prefetchArticle(slug);
          }, { passive: true, signal: this.signal });
        }
      }
      a.addEventListener(
        'click',
        (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          const slug = a.dataset.flipId || '';
          const coverEl = a.querySelector('.card-cover');
          if (slug && coverEl) {
            const ch = (this.#series?.chapters || []).find((item) => item.slug === slug);
            armCoverTransition(
              measureCoverOrigin(coverEl, {
                kind: 'article',
                slug,
                src: ch?.coverUrl || '',
                bgStyle: ch?.coverUrl ? '' : paletteFor(slug),
              }),
            );
          }
          navigatePath(a.getAttribute('href'));
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-page-series', YukilogPageSeries);
defineElement('yukilog-page-series-detail', YukilogPageSeriesDetail);
