/**
 * 公开站系列列表页：<yukilog-page-series>
 * - 全视口破框横向无限卷轴 + 卡片视口边缘由小放大自然景深入场；
 * - 物理速度 + 指数阻尼惯性引擎（滚轮与拖拽甩动均带丝绒般顺滑惯性，自适应 60/144/240Hz 高刷屏）；
 * - 底部进度条支持直接按住滑块/轨道实时拖拽，完整覆盖单圈 0% → 100% 并无缝循环。
 */

import '../components/page-head.js';
import '../components/series-spot.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  isReducedMotion,
  notifyBootPageReady,
  onPageReveal,
  scaleEnterMs,
} from '../../shared/core/motion.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openSubscribeModal } from '../components/subscribe-loader.js';
import { publicApi } from '../api/client.js';

const [baseSheet, sheet] = await Promise.all([
  loadStyleSheet(new URL('./series.css', import.meta.url)),
  loadStyleSheet(new URL('./series-list.css', import.meta.url)),
]);

export class YukilogPageSeries extends YukilogElement {
  static styles = [baseSheet, sheet];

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
  #reelAbort = null;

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
    this.#reelAbort?.abort();
    this.#reelAbort = null;
  }

  #syncHead() {
    const pageEl = this.$('.inner-page');
    const head = this.$('yukilog-page-head');
    const stat = this.$('#series-total-stat');
    const subBtn = this.$('[data-act="open-subscribe"]');
    const bg = this.#site?.mastheadUrl || '';
    if (pageEl) pageEl.classList.toggle('no-head-bg', !bg);
    if (head) head.setAttribute('bg', bg);
    if (stat) stat.textContent = PUBLIC_COPY.series.totalStat(this.#items.length);
    if (subBtn) subBtn.setAttribute('tone', bg ? 'secondary' : 'ink');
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
    const tag = event.composedPath?.()[0]?.tagName || event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.key === 'ArrowLeft') this.#impulse(-42);
    else if (event.key === 'ArrowRight') this.#impulse(42);
  };

  /** 注入速度冲量并启动基于真实帧间隔的阻尼惯性滑行。 */
  #isMobileStacked() {
    return typeof window !== 'undefined' && window.innerWidth <= 760;
  }

  #impulse(dv) {
    if (this.#isMobileStacked()) return;
    const reel = this.$('.series-reel');
    if (!reel) return;
    if (!this.#rafId) {
      this.#pos = reel.scrollLeft;
    }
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
    if (this.#isMobileStacked()) {
      for (const spot of this.$$('.series-reel yukilog-series-spot')) {
        if (spot.style.transform) spot.style.transform = '';
        if (spot.style.opacity) spot.style.opacity = '';
        if (spot.style.transformOrigin) spot.style.transformOrigin = '';
      }
      return;
    }
    const viewW = reel.clientWidth;
    if (!viewW) return;

    const overflow = reel.scrollWidth > viewW + 8;
    reel.classList.toggle('is-all-visible', !overflow);

    if (!isReducedMotion()) {
      const scrollL = reel.scrollLeft;
      const scrollR = scrollL + viewW;
      const edgeZone = Math.min(280, viewW * 0.24);

      const cards = this.$$('.series-reel yukilog-series-spot').map((spot) => ({
        spot,
        left: spot.offsetLeft,
        width: spot.offsetWidth,
      }));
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
    if (this.#isMobileStacked()) {
      this.#syncVisuals();
      return;
    }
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

    this.#reelAbort?.abort();
    this.#reelAbort = new AbortController();
    const reelSignal = this.#reelAbort.signal;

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
                    (_, idx) => html`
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

    reel.addEventListener('dragstart', (e) => e.preventDefault(), { signal: reelSignal });

    const onWheel = (event) => {
      const max = reel.scrollWidth - reel.clientWidth;
      if (max <= 2) return;
      const rawDelta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!rawDelta) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? reel.clientWidth * 0.8 : 1;
      this.#impulse(rawDelta * unit * 0.34);
    };
    reel.addEventListener('wheel', onWheel, { passive: false, signal: reelSignal });

    let dragging = false;
    let dragged = false;
    let lastX = 0;
    let lastMoveTime = 0;
    let dragVelocity = 0;

    reel.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || reel.scrollWidth <= reel.clientWidth + 2) return;
        dragging = true;
        dragged = false;
        lastX = e.clientX;
        lastMoveTime = performance.now();
        dragVelocity = 0;
        this.#stopPhysics();
        this.#pos = reel.scrollLeft;
        reel.classList.add('is-dragging');
      },
      { signal: reelSignal },
    );

    const onDragMove = (e) => {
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
    };
    window.addEventListener('pointermove', onDragMove, { passive: true, signal: reelSignal });

    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      reel.classList.remove('is-dragging');
      if (dragged && Math.abs(dragVelocity) > 1.2) {
        this.#velocity = Math.max(-110, Math.min(110, dragVelocity * 0.9));
        this.#startPhysics();
      }
    };
    window.addEventListener('pointerup', stopDrag, { signal: reelSignal });
    window.addEventListener('pointercancel', stopDrag, { signal: reelSignal });

    reel.addEventListener(
      'click',
      (e) => {
        if (dragged) {
          e.preventDefault();
          e.stopPropagation();
          dragged = false;
        }
      },
      { capture: true, signal: reelSignal },
    );

    const onReelScroll = () => {
      if (!this.#rafId && !dragging) {
        this.#pos = reel.scrollLeft;
        this.#wrapInfinitePos(reel);
        this.#syncVisuals();
      }
    };
    reel.addEventListener('scroll', onReelScroll, { passive: true, signal: reelSignal });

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
        <yukilog-page-head kicker="${c.kicker}" heading="${c.title}" lead="${c.lead}" bg="${bg}" compact ${this.#revealed ? '' : 'staged'}>
          <span slot="top-right" class="head-stat" id="series-total-stat">${c.totalStat(this.#items.length)}</span>
          <yukilog-button
            slot="bottom-right"
            class="head-sub-btn"
            tone="${bg ? 'secondary' : 'ink'}"
            size="sm"
            pill
            data-act="open-subscribe"
          >
            <yukilog-icon name="rss" size="14"></yukilog-icon>
            <span>${c.subscribeButton}</span>
          </yukilog-button>
        </yukilog-page-head>

        <div class="reel-stage" id="reel-stage"></div>

        <div class="reel-bar-wrap is-hidden" id="reel-bar-wrap">
          <div class="reel-bar">
            <yukilog-button
              class="reel-step"
              tone="ghost"
              size="sm"
              icon
              pill
              data-step="-1"
              data-tip="${c.reelPrev}"
              aria-label="${c.reelPrev}"
            >
              <yukilog-icon name="chevron-left" size="15"></yukilog-icon>
            </yukilog-button>
            <div class="reel-track" role="slider" aria-label="${c.reelTrackAria}" tabindex="0">
              <div class="reel-track-rail">
                <span class="reel-thumb"></span>
                <span class="reel-thumb-wrap" aria-hidden="true"></span>
              </div>
            </div>
            <yukilog-button
              class="reel-step"
              tone="ghost"
              size="sm"
              icon
              pill
              data-step="1"
              data-tip="${c.reelNext}"
              aria-label="${c.reelNext}"
            >
              <yukilog-icon name="chevron-right" size="15"></yukilog-icon>
            </yukilog-button>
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

    const track = this.$('.reel-track');
    if (track) {
      let scrubbing = false;
      track.addEventListener(
        'pointerdown',
        (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          scrubbing = true;
          track.classList.add('is-scrubbing');
          track.setPointerCapture?.(e.pointerId);
          this.#scrubToClientX(e.clientX);
        },
        { signal: this.signal },
      );

      const onScrubMove = (e) => {
        if (!scrubbing) return;
        this.#scrubToClientX(e.clientX);
      };
      track.addEventListener('pointermove', onScrubMove, { passive: true, signal: this.signal });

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

defineElement('yukilog-page-series', YukilogPageSeries);
