/**
 * 公开站文章阅读页：<yukilog-page-article>
 * - 持久化正文壳架构：点赞、切布局/字号、开关浮窗、写评论绝不重建 <yukilog-prose>；
 * - 模块化宿主控制器：目录（article/toc.js）、旁注（article/sidenotes.js）、阅读工具与连载导航（article/reading-dock.js）；
 * - 评论区复用共享 <yukilog-comment-composer variant="article"> + <yukilog-comment-thread variant="article">；
 * - 完整保留 public/app.js 依赖的全部共享封面 FLIP 变形与同系列连读翻篇公开接口。
 */

import '../../shared/widgets/prose.js';
import '../widgets/comment-composer.js';
import '../widgets/comment-thread.js';
import { setCodeDisplay } from '../../shared/lianmarkup/prose-enhance.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { scrollAndHighlightInRoot } from '../../shared/core/highlight.js';
import {
  animateEntrance, animateExit, armBookFlip, armCoverTransition, isPageRevealStaged,
  isReducedMotion, measureCoverOrigin, notifyBootPageReady, scaleEnterMs, scrollToHashTarget,
} from '../../shared/core/motion.js';
import { readingPrefs } from '../../shared/core/reading-prefs.js';
import { cssUrl, formatDotDate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/ui/cover.js';
import { openImageViewer } from '../../shared/ui/image-viewer.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/ui/toast.js';
import { publicApi } from '../api/client.js';
import {
  ArticleTocController, buildTocItems, renderDesktopToc, renderMobileInlineToc, renderTocDrawer, tocSheet,
} from './article/toc.js';
import {
  ArticleSidenotesController, renderNotePopStack, renderSidenotesRail, sidenotesSheet,
} from './article/sidenotes.js';
import {
  ArticleReadingDockController, readingDockSheet, renderEpisodesDock, renderReadingDock, renderSeriesBox,
} from './article/reading-dock.js';

const sheet = await loadStyleSheet(new URL('./article-detail.css', import.meta.url));
const SUPPORTS_SCROLLEND = typeof window !== 'undefined' && 'onscrollend' in window;

export class YukilogPageArticle extends YukilogElement {
  static styles = [sheet, tocSheet, sidenotesSheet, readingDockSheet];
  static observedAttributes = ['slug'];

  #site = null;
  #article = null;
  #seriesChapters = [];
  #metrics = null;
  #comments = [];
  #loading = true;
  #revealed = isReducedMotion();
  #morphHeld = false;
  #pendingBookFlipDir = 0;
  #enteredSlug = '';
  #mastheadReadyResolvers = [];

  #appliedHighlightKey = '';
  #programmaticScrolling = false;
  #programmaticIdleTimer = null;
  #scrollFrame = 0;

  #proseReady = false;
  #commentsLoaded = false;
  #pendingCommentAnchorId = '';
  #pulsedCommentAnchorId = '';

  #toc = new ArticleTocController({
    getRoot: () => this.root,
    getProse: () => this.$('yukilog-prose'),
    beginProgrammaticScroll: () => this.#beginProgrammaticScroll(),
    onOpenDrawer: () => this.#readingDock.closePopovers({ closeShare: true }),
  });

  #sidenotes = new ArticleSidenotesController({
    getRoot: () => this.root,
    getProse: () => this.$('yukilog-prose'),
  });

  #readingDock = new ArticleReadingDockController({
    getRoot: () => this.root,
    getProse: () => this.$('yukilog-prose'),
    beginProgrammaticScroll: () => this.#beginProgrammaticScroll(),
    closeTocDrawer: () => this.#toc.closeDrawer(),
    onRelayout: () => this.#sidenotes.relayout(),
  });

  set site(val) {
    this.#site = val;
    this.#syncSiteMeta();
  }

  onConnect() {
    const opts = { signal: this.signal };
    const passiveOpts = { passive: true, signal: this.signal };
    window.addEventListener('scroll', this.#onScroll, passiveOpts);
    window.addEventListener('scrollend', () => {
      if (this.#programmaticScrolling) this.#endProgrammaticScroll({ interrupted: false });
    }, passiveOpts);
    const yieldControl = (event) => {
      if (!this.#programmaticScrolling) return;
      if (
        event?.type === 'pointerdown' &&
        event.composedPath?.().some(
          (el) => el?.id === 'reading-dock' || el?.id === 'jump-comments-btn',
        )
      ) {
        return;
      }
      this.#endProgrammaticScroll({ interrupted: true });
    };
    window.addEventListener('wheel', yieldControl, passiveOpts);
    window.addEventListener('touchstart', yieldControl, passiveOpts);
    window.addEventListener('pointerdown', yieldControl, passiveOpts);
    window.addEventListener('resize', this.#relayoutAll, passiveOpts);
    readingPrefs.addEventListener('change', () => this.#readingDock.applyReadingPrefs(), opts);

    this.#sidenotes.connect(this.signal);
    this.#readingDock.connect(this.signal);

    window.addEventListener('yukilog:page-reveal', () => {
      if (!this.#revealed) this.#playEntrance();
    }, opts);

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.#sidenotes.hasOpenPopover()) {
        e.preventDefault();
        this.#sidenotes.closeTopPopover();
        return;
      }
      if (this.#readingDock.hasOpenPopover()) {
        this.#readingDock.closePopovers();
      }
    }, opts);

    window.addEventListener('hashchange', () => {
      const commentId = this.#readCommentHashId();
      if (commentId) {
        this.#pulsedCommentAnchorId = '';
        if (this.#commentsLoaded) {
          this.#focusCommentAnchor(commentId, { smooth: true, pulse: true, calibrate: true });
        } else {
          this.#pendingCommentAnchorId = commentId;
        }
        return;
      }
      const anchor = this.#readHashAnchor();
      if (!anchor) return;
      const prose = this.$('yukilog-prose');
      if (prose?.root && scrollAndHighlightInRoot(prose.root, '', { fallbackAnchor: anchor })) {
        return;
      }
      scrollToHashTarget(this.root);
    }, opts);

    void this.#load();
  }

  onDisconnect() {
    cancelAnimationFrame(this.#scrollFrame);
    this.#scrollFrame = 0;
    clearTimeout(this.#programmaticIdleTimer);
    this.#resolveMastheadReady();
    this.#sidenotes.disconnect();
    this.#readingDock.disconnect();
  }

  /** 由路由层调用：进入共享封面 FLIP 暂候态，等待封面飞抵再释放文字与白纸入场。 */
  setMorphHold(active) {
    this.#morphHeld = Boolean(active);
    if (this.#morphHeld) this.#revealed = false;
    const inner = this.$('.inner-page');
    if (inner) {
      inner.classList.toggle('is-morph-holding', this.#morphHeld);
      if (this.#morphHeld) inner.classList.remove('is-staging');
    }
  }

  /** 告知目标文章下一次渲染采用轻盈书页左右翻篇方向入场。 */
  setPendingBookFlip(dir) {
    this.#pendingBookFlipDir = dir || 0;
    if (this.#pendingBookFlipDir) {
      this.#revealed = true;
      this.#morphHeld = false;
    }
  }

  /** 等待当前文章的刊头 DOM 与封面自然宽高比检测就绪（最长兜底 950ms，绝不卡死）。 */
  whenMastheadReady(timeoutMs = 950) {
    if (!this.#loading && this.#article && this.$('.post-masthead')) {
      const img = this.$('.masthead-img');
      if (!img || (img.complete && img.naturalWidth > 0)) return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(done, timeoutMs);
      this.#mastheadReadyResolvers.push(done);
    });
  }

  #resolveMastheadReady() {
    notifyBootPageReady();
    if (!this.#mastheadReadyResolvers.length) return;
    const list = this.#mastheadReadyResolvers.splice(0);
    for (const fn of list) fn();
  }

  /** 返回当前白纸顶封的精确目标内矩形（量测 .masthead-media 彻底消除 1px 边框偏移与交接抖动）。 */
  getMastheadTargets() {
    const masthead = this.$('.post-masthead');
    if (!masthead || !this.#article) return null;
    const media = this.$('.masthead-media') || masthead;
    const mr = media.getBoundingClientRect();
    if (mr.width < 20 || mr.height < 20) return null;
    const isPortrait = masthead.classList.contains('is-portrait');
    const plate = isPortrait ? this.$('.masthead-portrait-plate') : null;
    const pr = plate ? plate.getBoundingClientRect() : null;
    return {
      isPortrait,
      mastheadRect: { left: mr.left, top: mr.top, width: mr.width, height: mr.height },
      mastheadRadius: '21px 21px 0 0',
      plateRect: pr && pr.width > 20 ? { left: pr.left, top: pr.top, width: pr.width, height: pr.height } : null,
      plateRadius: plate ? getComputedStyle(plate).borderRadius || '14px' : '14px',
    };
  }

  /** 在离开文章详情前采集顶部刊头精确内矩形供反向 Cover FLIP 缩回原卡片。 */
  captureMastheadOrigin() {
    const masthead = this.$('.post-masthead');
    const art = this.#article;
    if (!masthead || !art) return null;
    const media = this.$('.masthead-media') || masthead;
    const mr = media.getBoundingClientRect();
    if (mr.width < 20 || mr.height < 20 || mr.bottom < 72 || mr.top > window.innerHeight - 60) {
      return null;
    }
    const isPortrait = masthead.classList.contains('is-portrait');
    const plate = isPortrait ? this.$('.masthead-portrait-plate') : null;
    const pr = plate ? plate.getBoundingClientRect() : null;
    const targetRect = isPortrait && pr && pr.width > 20 ? pr : mr;
    return {
      kind: 'article',
      slug: art.slug,
      src: art.coverUrl || '',
      bgStyle: art.coverUrl ? '' : paletteFor(art.slug),
      isPortrait: Boolean(isPortrait && pr && pr.width > 20),
      radius: isPortrait && plate ? getComputedStyle(plate).borderRadius || '14px' : '21px 21px 0 0',
      rect: { left: targetRect.left, top: targetRect.top, width: targetRect.width, height: targetRect.height },
      ambientRect: isPortrait ? { left: mr.left, top: mr.top, width: mr.width, height: mr.height } : null,
      ambientRadius: '21px 21px 0 0',
    };
  }

  /** 共享封面 100% 落位瞬间：先在浮层正后方点亮真实底层封面（文字与白纸仍隐身等待），完成零闪烁交接。 */
  prepareMorphHandoff() {
    const inner = this.$('.inner-page');
    if (!inner) return;
    inner.classList.remove('is-morph-holding', 'is-staging');
    inner.classList.add('is-morph-cover-only');
  }

  /** 浮层无痕撤去后的同一帧：刊头左右分向落位、标题升起、白纸展纸、固定目录逐项滑入。 */
  playMorphReveal({ morphMatched = true } = {}) {
    this.#morphHeld = false;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-morph-holding', 'is-morph-cover-only', 'is-staging');
    if (!this.#article) return;
    this.#enteredSlug = this.#article.slug;

    if (!morphMatched) {
      this.#enteredSlug = '';
      this.#playEntrance();
      return;
    }

    const backPill = this.$('.masthead-top yukilog-back-pill');
    const pills = this.$('.masthead-pills');
    const mastheadCopy = this.$$('.masthead-copy h1, .masthead-copy .masthead-meta');
    const sheetEl = this.$('.article-sheet');
    const tocHead = this.$('.post-toc-sticky .rail-kicker');
    const tocItems = this.$$('.post-toc-sticky .post-toc-item').slice(0, 10);
    const tocFoot = this.$('.post-toc-sticky .toc-foot');
    const docks = [this.$('#reading-dock'), this.$('#episodes-dock')].filter(Boolean);

    if (backPill) animateEntrance([backPill], { dx: -24, dy: 0, duration: 400, delayBase: 0, scale: 0.98 });
    if (pills) animateEntrance([pills], { dx: 24, dy: 0, duration: 400, delayBase: 25, scale: 0.98 });
    if (mastheadCopy.length) {
      animateEntrance(mastheadCopy, { dx: -14, dy: 20, stagger: 55, duration: 460, delayBase: 40, scale: 0.985 });
    }
    if (sheetEl && !isReducedMotion()) {
      sheetEl.animate(
        [
          { opacity: 0, transform: 'translate3d(0, 30px, 0) scale(0.992)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        ],
        {
          duration: scaleEnterMs(480),
          delay: scaleEnterMs(40),
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        },
      );
      const leadBlocks = [
        this.$('.post-summary'),
        ...(this.$('yukilog-prose')?.root?.querySelectorAll('article > *') || []),
      ].filter(Boolean).slice(0, 4);
      if (leadBlocks.length) {
        animateEntrance(leadBlocks, { dx: 0, dy: 18, stagger: 48, duration: 440, delayBase: 110, scale: 0.992 });
      }
    }
    const tocWave = [tocHead, ...tocItems, tocFoot].filter(Boolean);
    if (tocWave.length) {
      animateEntrance(tocWave, { dx: -26, dy: 6, stagger: 24, duration: 420, delayBase: 105, maxStagger: 220, scale: 0.99 });
    }
    if (docks.length) {
      animateEntrance(docks, { dx: 0, dy: 22, stagger: 45, duration: 400, delayBase: 185, scale: 0.96 });
    }
  }

  /** 返回列表页前：杂志白纸向下轻收、刊头文字隐退、固定目录左滑收起，让封面体面起飞缩回。 */
  playCoverReturnExit() {
    if (isReducedMotion()) return false;
    animateExit([this.$('.masthead-top')], { dy: -14, scale: 0.98, duration: 155 });
    animateExit([this.$('.masthead-copy')], { dx: -10, dy: 14, scale: 0.985, duration: 160 });
    animateExit([this.$('.article-sheet')], { dy: 36, scale: 0.985, duration: 185 });
    animateExit([this.$('.post-toc-sticky')], { dx: -28, scale: 0.98, duration: 175 });
    animateExit([this.$('#reading-dock'), this.$('#episodes-dock')], { dy: 20, scale: 0.94, duration: 155 });
    animateExit(this.$$('.series-box, .post-nav, .comments'), { dy: 28, scale: 0.985, duration: 165 });
    const mh = this.$('.post-masthead');
    if (mh) mh.style.opacity = '0';
    return true;
  }

  /** 点击文末封面上下篇升腾换文时：旧正文与目录柔和退场让出画面。 */
  playCoverExit(targetSlug) {
    if (isReducedMotion()) return false;
    animateExit([this.$('.post-masthead')], { dy: -24, scale: 0.98, duration: 180 });
    animateExit([this.$('.article-sheet')], { dy: -22, scale: 0.985, duration: 185 });
    animateExit([this.$('.post-toc-sticky')], { dx: -24, scale: 0.98, duration: 175 });
    animateExit([this.$('.series-box')], { dy: -16, scale: 0.98, duration: 175 });
    animateExit([this.$('.comments')], { dy: 24, scale: 0.985, duration: 175 });
    const otherNavs = [];
    for (const nav of this.$$('.post-nav-item')) {
      if (nav.dataset.navSlug === targetSlug) nav.style.visibility = 'hidden';
      else otherNavs.push(nav);
    }
    animateExit(otherNavs, { dy: 18, scale: 0.96, duration: 175 });
    return true;
  }

  /** 文章内连读切章：旧书页向反方向轻滑退隐。 */
  async playBookFlipOut(dir = 1) {
    if (isReducedMotion()) return;
    const targets = [this.$('.post-masthead'), this.$('.article-page')].filter(Boolean);
    if (!targets.length) return;
    const anims = targets.map((el) =>
      el.animate(
        [
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          { opacity: 0, transform: `translate3d(${dir > 0 ? -36 : 36}px, 0, 0)` },
        ],
        { duration: 210, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
      ),
    );
    await Promise.all(anims.map((a) => a.finished.catch(() => {})));
  }

  #playBookFlipIn(dir) {
    const masthead = this.$('.post-masthead');
    const sheetEl = this.$('.article-sheet');
    const tocInner = this.$('.post-toc-sticky');
    const dx = dir > 0 ? 44 : -44;
    if (masthead) animateEntrance([masthead], { dx, dy: 0, duration: 460, delayBase: 0, scale: 0.992 });
    if (sheetEl) animateEntrance([sheetEl], { dx: Math.round(dx * 0.85), dy: 8, duration: 500, delayBase: 45, scale: 0.992 });
    if (tocInner) animateEntrance([tocInner], { dx: -14, dy: 0, duration: 400, delayBase: 95, scale: 0.995 });
  }

  #beginProgrammaticScroll() {
    this.#programmaticScrolling = true;
    clearTimeout(this.#programmaticIdleTimer);
    // 若目标已在当前视口导致 0px 滚动（不会触发 scroll/scrollend），360ms 后安全解锁
    this.#programmaticIdleTimer = setTimeout(
      () => this.#endProgrammaticScroll({ interrupted: false }),
      360,
    );
  }

  #endProgrammaticScroll = ({ interrupted = false } = {}) => {
    clearTimeout(this.#programmaticIdleTimer);
    this.#programmaticIdleTimer = null;
    this.#programmaticScrolling = false;
    this.#readingDock.onProgrammaticScrollEnd({ interrupted });
  };

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'slug' && oldVal !== newVal && this.isConnected) {
      void this.#load();
      return;
    }
    super.attributeChangedCallback();
  }

  #syncSiteMeta() {
    const authorEl = this.$('#license-author');
    if (authorEl) {
      authorEl.textContent = this.#site?.ownerName || this.#site?.siteTitle || COMMON_COPY.brand;
    }
    const composer = this.$('#article-comment-composer');
    const thread = this.$('#article-comment-thread');
    if (composer) composer.site = this.#site;
    if (thread) thread.site = this.#site;
  }

  #readHashAnchor() {
    const raw = (window.location.hash || '').replace(/^#/, '');
    if (!raw) return '';
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  #readCommentHashId() {
    const anchor = this.#readHashAnchor();
    return anchor.startsWith('comment-') ? anchor.slice('comment-'.length).trim() : '';
  }

  #focusCommentAnchor(commentId, { smooth = true, pulse = true, calibrate = false } = {}) {
    const thread = this.$('#article-comment-thread');
    if (!commentId || !thread?.hasComment(commentId)) return false;
    if (pulse) this.#pulsedCommentAnchorId = commentId;
    return thread.focusComment(commentId, { smooth, pulse, calibrate });
  }

  #syncCoverOrientation() {
    const masthead = this.$('.post-masthead');
    const img = this.$('.masthead-img');
    if (!masthead || !img || !img.naturalWidth || !img.naturalHeight) return;
    const isPortrait = img.naturalWidth / img.naturalHeight < 1.08;
    const changed = masthead.classList.contains('is-portrait') !== isPortrait;
    masthead.classList.toggle('is-portrait', isPortrait);
    if (changed) {
      requestAnimationFrame(() => {
        this.#sidenotes.relayout();
        this.#resolveMastheadReady();
      });
    } else {
      this.#resolveMastheadReady();
    }
  }

  #playEntrance() {
    if (this.#morphHeld) return;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-staging', 'is-morph-holding');
    if (!this.#article || this.#enteredSlug === this.#article.slug) return;
    this.#enteredSlug = this.#article.slug;

    if (this.#pendingBookFlipDir) {
      const dir = this.#pendingBookFlipDir;
      this.#pendingBookFlipDir = 0;
      this.#playBookFlipIn(dir);
      return;
    }

    const masthead = this.$('.post-masthead');
    const mastheadTop = this.$('.masthead-top');
    const mastheadCopy = this.$$('.masthead-copy h1, .masthead-copy .masthead-meta');
    const portraitPlate = this.$('.masthead-portrait-plate');
    const sheetEl = this.$('.article-sheet');
    const tocInner = this.$('.post-toc-sticky');

    if (masthead) animateEntrance([masthead], { dx: 0, dy: 16, duration: 540, delayBase: 0, scale: 0.985 });
    if (mastheadTop) animateEntrance([mastheadTop], { dx: 0, dy: -10, duration: 460, delayBase: 80, scale: 0.99 });
    if (mastheadCopy.length) {
      animateEntrance(mastheadCopy, { dx: -12, dy: 14, stagger: 65, duration: 520, delayBase: 110, scale: 0.99 });
    }
    if (portraitPlate && masthead?.classList.contains('is-portrait')) {
      animateEntrance([portraitPlate], { dx: 22, dy: 10, duration: 560, delayBase: 115, scale: 0.95 });
    }
    if (sheetEl) animateEntrance([sheetEl], { dx: 0, dy: 24, duration: 560, delayBase: 150, scale: 0.99 });
    if (tocInner) animateEntrance([tocInner], { dx: -18, dy: 8, duration: 480, delayBase: 210, scale: 0.99 });
  }

  #relayoutAll = () => {
    this.$('yukilog-prose')?.relayout?.();
    this.#sidenotes.relayout();
  };

  #onScroll = () => {
    if (this.#scrollFrame) return;
    this.#scrollFrame = requestAnimationFrame(() => {
      this.#scrollFrame = 0;
      if (this.isConnected) this.#updateScroll();
    });
  };

  #updateScroll = () => {
    this.#sidenotes.onScroll();
    this.#toc.updateOnScroll();
    if (this.#programmaticScrolling) {
      clearTimeout(this.#programmaticIdleTimer);
      // 支持原生 scrollend 时以 scrollend 为主（0ms 瞬时解锁），长看门狗仅作防死锁兜底，
      // 避免长文滚屏途中图片/Mermaid 栅格化卡顿 ~700ms 误判滚完提前解锁
      const watchdogMs = SUPPORTS_SCROLLEND ? 2500 : 420;
      this.#programmaticIdleTimer = setTimeout(
        () => this.#endProgrammaticScroll({ interrupted: false }),
        watchdogMs,
      );
      return;
    }
    this.#readingDock.updateOnActiveScroll();
  };

  async #load() {
    const slug = this.getAttribute('slug');
    if (!slug) return;
    this.#loading = true;
    if (!this.#morphHeld) {
      this.#revealed = isReducedMotion() || Boolean(this.#pendingBookFlipDir) || !isPageRevealStaged();
    }
    this.#enteredSlug = '';
    this.#article = null;
    this.#comments = [];
    this.#seriesChapters = [];
    this.$('#article-comment-composer')?.resetDraft();
    this.$('#article-comment-thread')?.revokeLocalBlobs();
    this.#proseReady = false;
    this.#commentsLoaded = false;
    this.#pendingCommentAnchorId = this.#readCommentHashId();
    this.#pulsedCommentAnchorId = '';
    this.#toc.reset();
    this.#readingDock.reset();
    this.#sidenotes.setNotes([]);
    this.requestRender();

    try {
      const commentsPromise = publicApi.articleComments(slug).catch(() => null);
      const detail = await publicApi.articleDetail(slug);
      if (this.getAttribute('slug') !== slug) return;
      this.#article = detail;
      this.#metrics = { view_count: detail.views, like_count: detail.likes, liked: false };
      this.#sidenotes.setNotes(detail.notes || []);
      this.#loading = false;
      document.title = `${detail.title} · ${this.#site?.siteTitle || COMMON_COPY.brand}`;
      this.requestRender();
      setTimeout(() => notifyBootPageReady(), 450);

      void commentsPromise.then((commentsRes) => {
        if (!commentsRes || this.#article?.slug !== detail.slug) return;
        this.#comments = commentsRes.items || [];
        this.#commentsLoaded = true;
        this.#syncCommentsView();
        if (this.#pendingCommentAnchorId) {
          this.#focusCommentAnchor(this.#pendingCommentAnchorId, { smooth: true, pulse: true, calibrate: true });
          if (this.#proseReady) this.#pendingCommentAnchorId = '';
        }
      });

      if (detail.series?.slug) {
        void publicApi.seriesDetail(detail.series.slug).then((s) => {
          if (this.#article?.slug !== detail.slug) return;
          this.#seriesChapters = s.chapters || [];
          this.#readingDock.renderEpisodesList(this.#article, this.#seriesChapters);
        }).catch(() => {});
      }

      void publicApi.recordArticleView(detail.id).then((m) => {
        if (this.#article?.id !== detail.id) return;
        this.#metrics = m;
        this.#syncMetricsDom();
      }).catch(() => {});
    } catch (err) {
      this.#loading = false;
      this.#resolveMastheadReady();
      toast.error(err?.message || PUBLIC_COPY.articles.notFound);
      this.requestRender();
    }
  }

  #syncMetricsDom() {
    const c = PUBLIC_COPY.articles;
    const views = this.#metrics?.view_count ?? this.#article?.views ?? 0;
    const likes = this.#metrics?.like_count ?? this.#article?.likes ?? 0;
    const liked = Boolean(this.#metrics?.liked);
    const viewsEl = this.$('#meta-views');
    const likesEl = this.$('#meta-likes');
    const likeBtn = this.$('#post-like-btn');
    const likeText = this.$('#post-like-text');
    if (viewsEl) viewsEl.textContent = `${views} ${c.viewsUnit}`;
    if (likesEl) likesEl.textContent = `${likes} ${c.likesUnit}`;
    if (likeBtn) likeBtn.classList.toggle('liked', liked);
    if (likeText) likeText.textContent = `${liked ? c.likedButton : c.likeButton} · ${likes}`;
  }

  async #toggleLike() {
    if (!this.#article || !this.#metrics) return;
    try {
      this.#metrics = this.#metrics.liked
        ? await publicApi.unlikeArticle(this.#article.id)
        : await publicApi.likeArticle(this.#article.id);
      this.#syncMetricsDom();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  #syncCommentsCounts() {
    const countEl = this.$('#comments-count');
    if (countEl) countEl.textContent = PUBLIC_COPY.comments.count(this.#comments.length);
    this.#readingDock.updateCommentCount(this.#comments.length);
  }

  #syncCommentsView() {
    this.#syncCommentsCounts();
    const thread = this.$('#article-comment-thread');
    if (thread) {
      thread.site = this.#site;
      thread.comments = this.#comments;
    }
  }

  async #onCommentSubmitted(detail) {
    if (!this.#article || !detail) return;
    if (detail.status === 'visible') {
      try {
        const refreshed = await publicApi.articleComments(this.#article.slug);
        this.#comments = refreshed.items || [];
        this.#syncCommentsView();
        if (detail.submitted?.id) {
          this.#focusCommentAnchor(String(detail.submitted.id), { smooth: true, pulse: true });
        }
      } catch {
        // 忽略列表刷新异常，评论本身已落库
      }
      return;
    }

    const thread = this.$('#article-comment-thread');
    if (!thread || !detail.pendingPayload) return;
    const localComment = await thread.appendPendingComment(detail.pendingPayload);
    this.#comments = thread.comments;
    this.#syncCommentsCounts();
    this.#focusCommentAnchor(localComment.id, { smooth: true, pulse: true });
  }

  template() {
    const c = PUBLIC_COPY.articles;
    const cm = PUBLIC_COPY.comments;
    if (this.#loading) {
      return html`
        <main class="inner-page ${this.#morphHeld || this.#pendingBookFlipDir || !this.#revealed ? 'is-morph-holding' : ''}">
          <div class="article-page"><yukilog-skeleton lines="8" height="24"></yukilog-skeleton></div>
        </main>
      `;
    }
    const art = this.#article;
    if (!art) {
      return html`
        <main class="inner-page">
          <div class="article-page"><yukilog-empty text="${c.notFound}"></yukilog-empty></div>
        </main>
      `;
    }

    const tocItems = buildTocItems(art.headings || []);
    const hasToc = tocItems.length > 1;
    const currentPos = art.series?.order != null ? art.series.order + 1 : null;
    const fallbackBack = art.series?.slug ? `/series/${encodeURIComponent(art.series.slug)}` : '/articles';
    const fallbackBackLabel = art.series?.slug ? PUBLIC_COPY.series.backToList : c.backToList;
    const authorName = this.#site?.ownerName || this.#site?.siteTitle || COMMON_COPY.brand;
    const canonicalUrl = `${window.location.origin}/articles/${art.slug}`;
    const hasCover = Boolean(art.coverUrl);

    return html`
      <main
        class="inner-page ${readingPrefs.layout === 'full-compact' ? 'is-full-compact' : ''} ${this.#morphHeld ? 'is-morph-holding' : this.#revealed ? '' : 'is-staging'}"
        data-layout="${readingPrefs.layout}"
      >
        ${renderDesktopToc(tocItems, this.#toc.readPct)}

        <section class="post-masthead ${hasCover ? 'has-cover' : 'no-cover'}">
          ${hasCover
            ? html`
                <div class="masthead-media">
                  <img class="masthead-img" src="${art.coverUrl}" alt="${art.title}">
                  <div class="masthead-scrim" aria-hidden="true"></div>
                </div>
              `
            : html`<div class="masthead-ambient" aria-hidden="true"></div>`}

          <div class="masthead-inner">
            <div class="masthead-main">
              <div class="masthead-top">
                <yukilog-back-pill fallback="${fallbackBack}" fallback-label="${fallbackBackLabel}" tone="${hasCover ? 'on-media' : ''}"></yukilog-back-pill>
                <div class="masthead-pills">
                  ${art.series
                    ? html`
                        <a class="masthead-chip is-series" href="/series/${encodeURIComponent(art.series.slug)}" data-spa>
                          <yukilog-icon name="series" size="13"></yukilog-icon>
                          <span>${art.series.name}</span>
                          ${currentPos ? html`<em>${currentPos}/${art.series.total}</em>` : ''}
                        </a>
                      `
                    : ''}
                  ${art.category
                    ? html`<a class="masthead-chip is-cat" href="/articles?category=${encodeURIComponent(art.category.slug)}" data-spa><span>${art.category.name}</span></a>`
                    : ''}
                  ${hasCover
                    ? html`<button type="button" class="masthead-zoom" data-act="view-cover" data-tip="${c.viewCoverTip}" aria-label="${c.viewCoverTip}"><yukilog-icon name="zoom-in" size="15"></yukilog-icon></button>`
                    : ''}
                </div>
              </div>

              <div class="masthead-copy">
                <h1>${art.title}</h1>
                <p class="masthead-meta">
                  <time>${formatDotDate(art.publishedAt)}</time>
                  <span class="dot"></span>
                  <span id="meta-views">${this.#metrics?.view_count ?? art.views} ${c.viewsUnit}</span>
                  <span class="dot"></span>
                  <span id="meta-likes">${this.#metrics?.like_count ?? art.likes} ${c.likesUnit}</span>
                </p>
              </div>
            </div>

            ${hasCover
              ? html`
                  <button type="button" class="masthead-portrait-plate" data-act="view-cover" data-tip="${c.viewCoverTip}" aria-label="${c.viewCoverTip}">
                    <img src="${art.coverUrl}" alt="${art.title}">
                  </button>
                `
              : ''}
          </div>
        </section>

        <div class="article-page" data-layout="${readingPrefs.layout}">
          <div class="article-sheet">
            ${art.summary ? html`<p class="post-summary">${art.summary}</p>` : ''}
            ${renderMobileInlineToc(tocItems)}
            <yukilog-prose heading-anchors></yukilog-prose>
            ${renderSidenotesRail(art.notes)}

            <p class="post-end" aria-hidden="true">FIN</p>

            ${art.tags?.length
              ? html`<div class="post-tags">${art.tags.map((t) => html`<a class="post-tag" href="/articles?tag=${encodeURIComponent(t.slug)}" data-spa>#${t.name}</a>`)}</div>`
              : ''}

            <div class="post-foot">
              <span class="post-meta">${c.updatedPrefix} ${formatDotDate(art.updatedAt)}</span>
              <button class="post-like ${this.#metrics?.liked ? 'liked' : ''}" id="post-like-btn" type="button" data-act="like">
                <yukilog-icon name="heart" size="15"></yukilog-icon>
                <span id="post-like-text">${this.#metrics?.liked ? c.likedButton : c.likeButton} · ${this.#metrics?.like_count ?? art.likes}</span>
              </button>
            </div>

            <section class="license-card" aria-label="${c.licenseBadge}">
              <div class="license-head">
                <span class="license-badge">${c.licenseBadge}</span>
                <a class="license-link-title" href="${c.licenseUrl}" target="_blank" rel="noopener noreferrer">${c.licenseName}</a>
              </div>
              <dl class="license-meta">
                <dt>${c.licenseAuthorLabel}</dt>
                <dd id="license-author">${authorName}</dd>
                <dt>${c.licenseLinkLabel}</dt>
                <dd><button type="button" class="license-url-btn" data-act="copy-link" data-tip="${c.copyLink}">${canonicalUrl}</button></dd>
              </dl>
              <p class="license-note">© ${new Date().getFullYear()} ${authorName} · ${c.licenseNote}</p>
            </section>

            <div class="back-pill-row">
              <yukilog-back-pill fallback="${fallbackBack}" fallback-label="${fallbackBackLabel}"></yukilog-back-pill>
              <yukilog-action-menu id="article-share-menu" variant="pill" align="right" icon="share" label="${COMMON_COPY.share.button}" aria-label="${COMMON_COPY.share.articleAriaLabel}"></yukilog-action-menu>
            </div>
          </div>

          ${renderSeriesBox(art, currentPos)}

          ${art.prev || art.next
            ? html`
                <nav class="post-nav" aria-label="${c.adjacentNavAria}">
                  ${art.next
                    ? html`
                        <a class="post-nav-item" data-nav-slug="${art.next.slug}" data-nav-cover="${art.next.coverUrl || ''}" href="/articles/${encodeURIComponent(art.next.slug)}" data-spa>
                          <span class="post-nav-bg" ${art.next.coverUrl ? html`data-bg-src="${art.next.coverUrl}"` : html`style="${`background:${paletteFor(art.next.slug)}`}"`} aria-hidden="true"></span>
                          <span class="post-nav-kicker">← ${c.prevArticle}</span>
                          <span class="post-nav-title">${art.next.title}</span>
                        </a>
                      `
                    : html`<div></div>`}
                  ${art.prev
                    ? html`
                        <a class="post-nav-item older" data-nav-slug="${art.prev.slug}" data-nav-cover="${art.prev.coverUrl || ''}" href="/articles/${encodeURIComponent(art.prev.slug)}" data-spa>
                          <span class="post-nav-bg" ${art.prev.coverUrl ? html`data-bg-src="${art.prev.coverUrl}"` : html`style="${`background:${paletteFor(art.prev.slug)}`}"`} aria-hidden="true"></span>
                          <span class="post-nav-kicker">${c.nextArticle} →</span>
                          <span class="post-nav-title">${art.prev.title}</span>
                        </a>
                      `
                    : html`<div></div>`}
                </nav>
              `
            : ''}

          <section class="comments" id="comments">
            <yukilog-section-head class="comments-head" icon="comment" heading="${cm.title}">
              <yukilog-badge slot="meta" id="comments-count" size="sm" tone="default">${cm.count(this.#comments.length)}</yukilog-badge>
            </yukilog-section-head>

            ${art.allowComments
              ? html`<yukilog-comment-composer id="article-comment-composer" variant="article" target-type="article" target-id="${art.id}"></yukilog-comment-composer>`
              : html`<p class="comment-closed-note">${cm.closed}</p>`}

            <yukilog-comment-thread id="article-comment-thread" variant="article" allow-comments="${art.allowComments ? 'true' : 'false'}"></yukilog-comment-thread>
          </section>
        </div>
      </main>

      ${renderNotePopStack()}
      ${renderEpisodesDock(art, currentPos)}
      ${renderReadingDock({
        hasToc,
        commentCount: this.#comments.length,
        hasSeries: Boolean(art.series),
        seriesPosText: art.series ? `${currentPos ? `${currentPos}/` : ''}${art.series.total}` : '',
      })}
      ${renderTocDrawer(tocItems, { readPct: this.#toc.readPct, activeHeading: this.#toc.activeHeading })}
    `;
  }

  onRendered() {
    if (!this.#article) return;

    for (const bgEl of this.$$('[data-bg-src]')) {
      const src = bgEl.dataset.bgSrc;
      if (src) bgEl.style.backgroundImage = cssUrl(src);
    }

    const prose = this.$('yukilog-prose');
    if (prose) {
      prose.style.setProperty('--lm-prose-scale', String(readingPrefs.fontScale));
      setCodeDisplay(prose, readingPrefs.codeDisplay);
      const hl = parseQuery().get('hl') || '';
      const anchor = this.#readHashAnchor();
      const isCommentAnchor = anchor.startsWith('comment-');
      const hlKey = `${this.#article.slug}|${hl}|${anchor}`;
      const shouldLocate = (hl || (anchor && !isCommentAnchor)) && this.#appliedHighlightKey !== hlKey;

      prose.addEventListener('prose-ready', () => {
        this.#proseReady = true;
        this.#sidenotes.bindProseReady(this.signal);
        this.#readingDock.onProseReady(prose.root?.querySelector('article') || prose.root);

        if (shouldLocate) {
          this.#appliedHighlightKey = hlKey;
          scrollAndHighlightInRoot(prose.root, hl || '', { fallbackAnchor: anchor });
        }

        if (this.#pendingCommentAnchorId && this.#commentsLoaded) {
          const targetId = this.#pendingCommentAnchorId;
          this.#pendingCommentAnchorId = '';
          const shouldPulse = this.#pulsedCommentAnchorId !== targetId;
          requestAnimationFrame(() => {
            this.#focusCommentAnchor(targetId, { smooth: false, pulse: shouldPulse, calibrate: true });
          });
        }
      }, { once: true, signal: this.signal });

      prose.contentHtml = this.#article.html;
      if (!hl && anchor && !isCommentAnchor) scrollToHashTarget(this.root);
    }

    this.#toc.bindRendered(this.signal);
    this.#sidenotes.bindRendered(this.signal);
    this.#readingDock.bindRendered(this.signal, {
      getArticle: () => this.#article,
      getMetrics: () => this.#metrics,
      getSite: () => this.#site,
    });

    const composer = this.$('#article-comment-composer');
    const thread = this.$('#article-comment-thread');
    if (composer) {
      composer.site = this.#site;
      composer.addEventListener('comment-submitted', (e) => void this.#onCommentSubmitted(e.detail), {
        signal: this.signal,
      });
    }
    if (thread) {
      thread.site = this.#site;
      thread.composer = composer || null;
      thread.beforeProgrammaticScroll = () => this.#beginProgrammaticScroll();
    }

    const coverImg = this.$('.masthead-img');
    if (coverImg) {
      const handleCoverError = () => {
        const masthead = this.$('.post-masthead');
        if (!masthead) return;
        masthead.classList.remove('has-cover', 'is-portrait');
        masthead.classList.add('no-cover');
        masthead.querySelector('.masthead-media')?.remove();
        masthead.querySelector('.masthead-portrait-plate')?.remove();
        masthead.querySelector('.masthead-zoom')?.remove();
        masthead.querySelector('yukilog-back-pill')?.removeAttribute('tone');
        requestAnimationFrame(() => {
          this.#sidenotes.relayout();
          this.#resolveMastheadReady();
        });
      };
      coverImg.addEventListener('error', handleCoverError, { once: true, signal: this.signal });
      if (coverImg.complete) {
        if (coverImg.naturalWidth > 0) this.#syncCoverOrientation();
        else handleCoverError();
      } else {
        coverImg.addEventListener('load', () => this.#syncCoverOrientation(), {
          once: true,
          signal: this.signal,
        });
      }
    } else {
      requestAnimationFrame(() => this.#resolveMastheadReady());
    }

    for (const btn of this.$$('[data-act="view-cover"]')) {
      btn.addEventListener('click', () => {
        if (this.#article?.coverUrl) {
          openImageViewer([{ src: this.#article.coverUrl, alt: this.#article.title }], 0);
        }
      }, { signal: this.signal });
    }

    this.$('[data-act="like"]')?.addEventListener('click', () => void this.#toggleLike(), {
      signal: this.signal,
    });

    for (const a of this.$$('a[data-spa]')) {
      const targetHref = a.getAttribute('href') || '';
      if (targetHref.startsWith('/articles/')) {
        const targetSlug = decodeURIComponent(targetHref.slice('/articles/'.length).split(/[?#]/)[0]);
        if (targetSlug) {
          let hoverTimer = 0;
          const pOpts = { passive: true, signal: this.signal };
          a.addEventListener('pointerenter', () => {
            clearTimeout(hoverTimer);
            hoverTimer = setTimeout(() => void publicApi.prefetchArticle(targetSlug), 75);
          }, pOpts);
          a.addEventListener('pointerleave', () => clearTimeout(hoverTimer), pOpts);
          a.addEventListener('pointerdown', () => {
            clearTimeout(hoverTimer);
            void publicApi.prefetchArticle(targetSlug);
          }, pOpts);
        }
      }
      a.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        if (a.dataset.bookDir) {
          armBookFlip(Number(a.dataset.bookDir));
        } else if (a.dataset.navSlug) {
          armCoverTransition(
            measureCoverOrigin(a, {
              kind: 'article',
              slug: a.dataset.navSlug,
              src: a.dataset.navCover || '',
              bgStyle: a.dataset.navCover ? '' : paletteFor(a.dataset.navSlug),
            }),
          );
        }
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }

    this.#syncCommentsView();
    if (this.#pendingCommentAnchorId && this.#commentsLoaded) {
      this.#focusCommentAnchor(this.#pendingCommentAnchorId, { smooth: true, pulse: true, calibrate: true });
      if (this.#proseReady) this.#pendingCommentAnchorId = '';
    }
    if (this.#seriesChapters.length) {
      this.#readingDock.renderEpisodesList(this.#article, this.#seriesChapters);
    }
    if (this.#revealed && !this.#morphHeld && this.#enteredSlug !== this.#article.slug) {
      this.#playEntrance();
    }
  }
}

defineElement('yukilog-page-article', YukilogPageArticle);
