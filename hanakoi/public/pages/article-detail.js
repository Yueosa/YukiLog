/**
 * 公开站文章阅读页：<yukilog-page-article>
 * - 持久化正文壳架构：点赞、切布局/字号、开关浮窗、写评论绝不重建 <yukilog-prose>；
 * - 左侧零横滚目录 + 右侧 Tufte 正文同行挂边多级旁注 + 文内点击弹出多级叠层旁注栈（绝不修改地址栏 URL）；
 * - 开头与文末双来源感知返回胶囊（配合 nav-state.js 无损回到上一页筛选状态与滚动高度）；
 * - CC BY-NC-SA 4.0 版权小卡片 + 封面背景化上一篇/下一篇 + 失焦收起两级评论区；
 * - 右下角「一键评论/跳回正文 + 阅读工具（三档布局/三档字号/代码显示/复制链接）」+ 左下角非侵入系列选集浮窗。
 */

import { adoptKatexStyleSheet } from '../../shared/components/prose.js';
import '../../shared/components/toggle.js';
import { enhanceProse, setCodeDisplay } from '../../shared/lianmarkup/prose-enhance.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, rawHtml, renderInto, escapeHtml } from '../../shared/core/html.js';
import { scrollAndHighlightInRoot } from '../../shared/core/highlight.js';
import {
  animateEntrance,
  animateExit,
  armBookFlip,
  armCoverTransition,
  isPageRevealStaged,
  isReducedMotion,
  measureCoverOrigin,
  notifyBootPageReady,
  scaleEnterMs,
  scrollToHashTarget,
} from '../../shared/core/motion.js';
import { FONT_PRESETS, LAYOUT_PRESETS, readingPrefs } from '../../shared/core/reading-prefs.js';
import { formatDate, formatDotDate } from '../../shared/core/format.js';
import { buildCommentAvatarChain, hostOfUrl } from '../../shared/core/avatar.js';
import {
  getPublicViewer,
  loadVisitorIdentity,
  resolveCommentAvatarCandidates,
  saveVisitorIdentity,
} from '../../shared/core/comment-avatar.js';
import {
  COMMENT_IMAGE_ACCEPT,
  CommentImagePicker,
  buildCommentSubmitBody,
} from '../../shared/core/comment-media.js';
import {
  ARTICLE_SHARE_ITEMS,
  handleArticleShareAction,
} from '../../shared/core/yukilog-share.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/components/cover.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const RAIL_QUERY = '(min-width: 1340px)';
const sheet = await loadStyleSheet(new URL('./article-detail.css', import.meta.url));
const commentMediaSheet = await loadStyleSheet(
  new URL('../../shared/components/comment-media.css', import.meta.url),
);

function groupNotes(notes) {
  const ordered = [...(notes || [])].sort((a, b) =>
    a.anchor.localeCompare(b.anchor, undefined, { numeric: true }),
  );
  const map = new Map();
  for (const note of ordered) {
    const rootKey = note.anchor.split('.')[0];
    const list = map.get(rootKey) || [];
    list.push(note);
    map.set(rootKey, list);
  }
  return [...map.entries()];
}

function noteDisplayLabel(anchor) {
  const raw = anchor.replace(/^note-/, '');
  return raw.includes('.') ? raw : raw.padStart(2, '0');
}

function cssUrl(url) {
  if (!url) return '';
  const safe = String(url).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r|\n/g, '');
  return `url("${safe}")`;
}

function showShareToast(msg, tone) {
  if (tone === 'success') toast.success(msg);
  else if (tone === 'error') toast.error(msg);
  else toast.info(msg);
}

export class YukilogPageArticle extends YukilogElement {
  static styles = [sheet, commentMediaSheet];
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
  #activeHeading = '';
  #readPct = 0;

  #appliedHighlightKey = '';
  #savedScrollBeforeComments = null;
  #inCommentsZone = false;
  #programmaticScrolling = false;
  #programmaticIdleTimer = null;

  #toolsOpen = false;
  #episodesOpen = false;

  #composeOpen = false;
  #composeBlurTimer = null;
  #replyTo = null;
  #imagePicker = new CommentImagePicker();
  #submitting = false;
  #form = { display_name: '', email: '', website: '', content: '' };
  #viewer = null;
  #identityTouched = false;
  #localBlobUrls = [];

  #proseReady = false;
  #commentsLoaded = false;
  #pendingCommentAnchorId = '';
  #pulsedCommentAnchorId = '';
  #anchorPulseTimer = 0;
  #anchorCalibrateTimer = 0;

  #noteMap = new Map();
  #notePopOrigin = null;
  #notePopScrollY = 0;
  #resizeObserver = null;
  #railMedia = null;

  set site(val) {
    this.#site = val;
    this.#syncSiteMeta();
  }

  onConnect() {
    window.addEventListener('scroll', this.#onScroll, { passive: true, signal: this.signal });
    window.addEventListener('scrollend', this.#endProgrammaticScroll, { passive: true, signal: this.signal });
    const yieldControl = () => {
      if (this.#programmaticScrolling) this.#endProgrammaticScroll();
    };
    window.addEventListener('wheel', yieldControl, { passive: true, signal: this.signal });
    window.addEventListener('touchstart', yieldControl, { passive: true, signal: this.signal });
    window.addEventListener('pointerdown', yieldControl, { passive: true, signal: this.signal });
    window.addEventListener('resize', this.#relayoutAll, { passive: true, signal: this.signal });
    readingPrefs.addEventListener('change', this.#applyReadingPrefs, { signal: this.signal });

    this.#railMedia = window.matchMedia(RAIL_QUERY);
    this.#railMedia.addEventListener('change', this.#relayoutAll, { signal: this.signal });
    window.addEventListener(
      'yukilog:page-reveal',
      () => {
        if (!this.#revealed) this.#playEntrance();
      },
      { signal: this.signal },
    );

    document.addEventListener(
      'click',
      (e) => {
        const path = e.composedPath?.() || [];
        const toolsDock = this.$('#reading-dock');
        if (this.#toolsOpen && toolsDock && !path.includes(toolsDock)) {
          this.#toolsOpen = false;
          this.#syncPopovers();
        }
        const epDock = this.$('#episodes-dock');
        if (this.#episodesOpen && epDock && !path.includes(epDock)) {
          this.#episodesOpen = false;
          this.#syncPopovers();
        }
        const pop = this.$('#note-pop-stack');
        if (pop && pop.childElementCount > 0 && !path.includes(pop)) {
          const hitNoteref = path.some((el) => el instanceof Element && el.classList?.contains('lm-noteref'));
          if (!hitNoteref) this.#closeNotePopFrom(0);
        }
      },
      { signal: this.signal },
    );

    document.addEventListener(
      'yukilog:action-menu-open',
      () => {
        if (this.#toolsOpen || this.#episodesOpen) {
          this.#toolsOpen = false;
          this.#episodesOpen = false;
          this.#syncPopovers();
        }
        const tocDrawer = this.$('#toc-drawer');
        if (tocDrawer?.open) tocDrawer.close();
      },
      { signal: this.signal },
    );

    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        const pop = this.$('#note-pop-stack');
        if (pop && pop.childElementCount > 0) {
          e.preventDefault();
          this.#closeNotePopFrom(pop.childElementCount - 1);
          return;
        }
        if (this.#toolsOpen || this.#episodesOpen) {
          this.#toolsOpen = false;
          this.#episodesOpen = false;
          this.#syncPopovers();
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'hashchange',
      () => {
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
      },
      { signal: this.signal },
    );

    const savedIdentity = loadVisitorIdentity();
    this.#form.display_name = savedIdentity.display_name;
    this.#form.email = savedIdentity.email;
    this.#form.website = savedIdentity.website;
    void this.#initViewerIdentity();

    void this.#load();
  }

  onDisconnect() {
    cancelAnimationFrame(this.#scrollFrame);
    this.#scrollFrame = 0;
    clearTimeout(this.#composeBlurTimer);
    clearTimeout(this.#programmaticIdleTimer);
    clearTimeout(this.#anchorPulseTimer);
    clearTimeout(this.#anchorCalibrateTimer);
    this.#resolveMastheadReady();
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#imagePicker.clear();
    this.#revokeLocalBlobUrls();
  }

  /** 由路由层调用：进入共享封面 FLIP 暂候态，等待封面飞抵再释放文字与白纸入场。 */
  setMorphHold(active) {
    this.#morphHeld = Boolean(active);
    if (this.#morphHeld) {
      this.#revealed = false;
    }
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
      if (!img || (img.complete && img.naturalWidth > 0)) {
        return Promise.resolve(true);
      }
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
      plateRadius: plate ? (getComputedStyle(plate).borderRadius || '14px') : '14px',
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
      radius: isPortrait && plate
        ? (getComputedStyle(plate).borderRadius || '14px')
        : '21px 21px 0 0',
      rect: { left: targetRect.left, top: targetRect.top, width: targetRect.width, height: targetRect.height },
      ambientRect: isPortrait ? { left: mr.left, top: mr.top, width: mr.width, height: mr.height } : null,
      ambientRadius: '21px 21px 0 0',
    };
  }

  /** 共享封面 100% 落位瞬间：先在浮层正后方点亮真实底层封面（文字与白纸仍隐身等待），等 GPU 栅格化完成零闪烁交接。 */
  prepareMorphHandoff() {
    const inner = this.$('.inner-page');
    if (!inner) return;
    inner.classList.remove('is-morph-holding', 'is-staging');
    inner.classList.add('is-morph-cover-only');
  }

  /** 浮层无痕撤去后的同一帧：刊头左右分向落位、标题在暗幕下升起、白纸抽卷展纸、固定目录逐项滑入。 */
  playMorphReveal({ morphMatched = true } = {}) {
    this.#morphHeld = false;
    this.#revealed = true;
    const inner = this.$('.inner-page');
    inner?.classList.remove('is-morph-holding', 'is-morph-cover-only', 'is-staging');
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

    if (backPill) {
      animateEntrance([backPill], { dx: -24, dy: 0, duration: 400, delayBase: 0, scale: 0.98 });
    }
    if (pills) {
      animateEntrance([pills], { dx: 24, dy: 0, duration: 400, delayBase: 25, scale: 0.98 });
    }
    if (mastheadCopy.length) {
      animateEntrance(mastheadCopy, { dx: -14, dy: 20, stagger: 55, duration: 460, delayBase: 40, scale: 0.985 });
    }
    if (sheetEl && !isReducedMotion()) {
      // 白纸从刊头底边顺势纯 GPU 升展（避免对整篇长文做 clip-path 裁切动画拖垮帧率），配合顶段正文逐块轻浮
      sheetEl.animate(
        [
          {
            opacity: 0,
            transform: 'translate3d(0, 30px, 0) scale(0.992)',
          },
          {
            opacity: 1,
            transform: 'translate3d(0, 0, 0) scale(1)',
          },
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
      ]
        .filter(Boolean)
        .slice(0, 4);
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
      if (nav.dataset.navSlug === targetSlug) {
        nav.style.visibility = 'hidden';
      } else {
        otherNavs.push(nav);
      }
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

  /** 文章内连读切章：新书页顺方向平缓滑入。 */
  #playBookFlipIn(dir) {
    const masthead = this.$('.post-masthead');
    const sheetEl = this.$('.article-sheet');
    const tocInner = this.$('.post-toc-sticky');
    const dx = dir > 0 ? 44 : -44;
    if (masthead) {
      animateEntrance([masthead], { dx, dy: 0, duration: 460, delayBase: 0, scale: 0.992 });
    }
    if (sheetEl) {
      animateEntrance([sheetEl], { dx: Math.round(dx * 0.85), dy: 8, duration: 500, delayBase: 45, scale: 0.992 });
    }
    if (tocInner) {
      animateEntrance([tocInner], { dx: -14, dy: 0, duration: 400, delayBase: 95, scale: 0.995 });
    }
  }

  #beginProgrammaticScroll() {
    this.#programmaticScrolling = true;
    clearTimeout(this.#programmaticIdleTimer);
    // 兜底：若目标已在当前位置或浏览器不支持 scrollend，260ms 无新 scroll 事件自动结束锁定
    this.#programmaticIdleTimer = setTimeout(this.#endProgrammaticScroll, 260);
  }

  #endProgrammaticScroll = () => {
    clearTimeout(this.#programmaticIdleTimer);
    this.#programmaticIdleTimer = null;
    this.#programmaticScrolling = false;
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
    this.#syncCommentPreview();
  }

  #revokeLocalBlobUrls() {
    for (const url of this.#localBlobUrls) {
      URL.revokeObjectURL(url);
    }
    this.#localBlobUrls = [];
  }

  async #initViewerIdentity() {
    const viewer = await getPublicViewer(publicApi);
    if (!this.isConnected) return;
    this.#viewer = viewer;
    if (viewer.isOwner && !this.#identityTouched) {
      this.#form.display_name = viewer.displayName || this.#form.display_name;
      this.#form.email = viewer.email || '';
      this.#form.website = viewer.website || '';
      this.#syncIdentityInputs();
    }
    this.#syncCommentPreview();
  }

  #syncIdentityInputs() {
    const form = this.$('#compose-box');
    if (!form) return;
    for (const key of ['display_name', 'email', 'website']) {
      const input = form.querySelector(`[data-cf="${key}"]`);
      if (input && input.value !== this.#form[key]) {
        input.value = this.#form[key];
      }
    }
  }

  #syncCommentPreview() {
    const preview = this.$('#compose-preview');
    if (!preview) return;
    preview.data = {
      displayName: this.#form.display_name,
      email: this.#form.email,
      website: this.#form.website,
      isOwner: Boolean(this.#viewer?.isOwner),
      ownerAvatarUrl: this.#viewer?.avatarUrl || this.#site?.avatarUrl || '',
    };
  }

  #readCommentHashId() {
    const anchor = this.#readHashAnchor();
    if (!anchor.startsWith('comment-')) return '';
    return anchor.slice('comment-'.length).trim();
  }

  #focusCommentAnchor(commentId, { smooth = true, pulse = true, calibrate = false } = {}) {
    if (!commentId) return false;
    const el =
      this.root.getElementById(`comment-${commentId}`) ||
      this.$(`#comment-${CSS.escape(commentId)}`);
    if (!el) return false;

    const doScroll = (behavior) => {
      if (!this.isConnected || !el.isConnected) return;
      this.#beginProgrammaticScroll();
      el.scrollIntoView({ behavior, block: 'center' });
    };

    requestAnimationFrame(() => {
      doScroll(smooth && !isReducedMotion() ? 'smooth' : 'instant');
      if (pulse) {
        this.#pulsedCommentAnchorId = commentId;
        clearTimeout(this.#anchorPulseTimer);
        el.classList.remove('is-anchor-hit');
        void el.offsetWidth;
        el.classList.add('is-anchor-hit');
        this.#anchorPulseTimer = setTimeout(() => {
          el.classList.remove('is-anchor-hit');
        }, 2400);
      }
      if (calibrate) {
        clearTimeout(this.#anchorCalibrateTimer);
        this.#anchorCalibrateTimer = setTimeout(() => {
          doScroll('instant');
        }, 320);
      }
    });
    return true;
  }

  #captureReadingAnchor() {
    const artEl = this.$('yukilog-prose')?.root?.querySelector('article');
    if (!artEl) return null;
    const blocks = artEl.querySelectorAll('h2, h3, p, pre, .lm-cols, .lm-callout, .lm-fold, blockquote, table');
    for (const el of blocks) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > 96 && rect.top < window.innerHeight) {
        return { el, top: rect.top };
      }
    }
    return null;
  }

  #syncCoverOrientation() {
    const masthead = this.$('.post-masthead');
    const img = this.$('.masthead-img');
    if (!masthead || !img || !img.naturalWidth || !img.naturalHeight) return;
    const ratio = img.naturalWidth / img.naturalHeight;
    const isPortrait = ratio < 1.08;
    const changed = masthead.classList.contains('is-portrait') !== isPortrait;
    masthead.classList.toggle('is-portrait', isPortrait);
    if (changed) {
      requestAnimationFrame(() => {
        this.#relayoutSidenotes();
        this.#resolveMastheadReady();
      });
    } else {
      this.#resolveMastheadReady();
    }
  }

  #playEntrance() {
    if (this.#morphHeld) return;
    this.#revealed = true;
    const inner = this.$('.inner-page');
    inner?.classList.remove('is-staging', 'is-morph-holding');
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

    if (masthead) {
      animateEntrance([masthead], { dx: 0, dy: 16, duration: 540, delayBase: 0, scale: 0.985 });
    }
    if (mastheadTop) {
      animateEntrance([mastheadTop], { dx: 0, dy: -10, duration: 460, delayBase: 80, scale: 0.99 });
    }
    if (mastheadCopy.length) {
      animateEntrance(mastheadCopy, { dx: -12, dy: 14, stagger: 65, duration: 520, delayBase: 110, scale: 0.99 });
    }
    if (portraitPlate && masthead?.classList.contains('is-portrait')) {
      animateEntrance([portraitPlate], { dx: 22, dy: 10, duration: 560, delayBase: 115, scale: 0.95 });
    }
    if (sheetEl) {
      animateEntrance([sheetEl], { dx: 0, dy: 24, duration: 560, delayBase: 150, scale: 0.99 });
    }
    if (tocInner) {
      animateEntrance([tocInner], { dx: -18, dy: 8, duration: 480, delayBase: 210, scale: 0.99 });
    }
  }

  #applyReadingPrefs = () => {
    const anchor = this.#captureReadingAnchor();
    const inner = this.$('.inner-page');
    const page = this.$('.article-page');
    const prose = this.$('yukilog-prose');
    if (inner) {
      inner.classList.toggle('is-full-compact', readingPrefs.layout === 'full-compact');
      inner.dataset.layout = readingPrefs.layout;
    }
    if (page) page.dataset.layout = readingPrefs.layout;
    if (prose) {
      prose.style.setProperty('--lm-prose-scale', String(readingPrefs.fontScale));
      setCodeDisplay(prose, readingPrefs.codeDisplay);
    }
    const codeDisplay = readingPrefs.codeDisplay;
    const numbersToggle = this.$('#code-numbers-toggle');
    const wrapToggle = this.$('#code-wrap-toggle');
    if (numbersToggle && numbersToggle.checked !== codeDisplay.lineNumbers) numbersToggle.checked = codeDisplay.lineNumbers;
    if (wrapToggle && wrapToggle.checked !== codeDisplay.wrap) wrapToggle.checked = codeDisplay.wrap;

    for (const btn of this.$$('[data-layout-opt]')) {
      btn.classList.toggle('is-active', btn.dataset.layoutOpt === readingPrefs.layout);
    }
    for (const btn of this.$$('[data-font-opt]')) {
      btn.classList.toggle('is-active', btn.dataset.fontOpt === readingPrefs.font);
    }

    // 同步补偿当前阅读锚点位移，调节布局/字号时视野稳停在正在读的那一行，绝不跳动
    if (anchor && anchor.el.isConnected) {
      const afterTop = anchor.el.getBoundingClientRect().top;
      const delta = afterTop - anchor.top;
      if (Math.abs(delta) > 1) {
        window.scrollBy({ top: delta, behavior: 'instant' });
      }
    }
    requestAnimationFrame(() => {
      prose?.relayout?.();
      this.#relayoutSidenotes();
    });
  };

  #relayoutAll = () => {
    this.$('yukilog-prose')?.relayout?.();
    this.#relayoutSidenotes();
  };

  #headingArticle = null;
  #headingNodes = [];
  #scrollFrame = 0;
  #onScroll = () => {
    if (this.#scrollFrame) return;
    this.#scrollFrame = requestAnimationFrame(() => {
      this.#scrollFrame = 0;
      if (this.isConnected) this.#updateScroll();
    });
  };

  #updateScroll = () => {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const pct = scrollable > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / scrollable) * 100))) : 0;
    const pctChanged = this.#readPct !== pct;
    this.#readPct = pct;

    const cmSection = this.$('#comments');
    const commentsTop = cmSection?.getBoundingClientRect().top;

    // 主动滚动超过 48px 时才自动收起旁注栈，绝不会因点击微抖 1px 被误杀
    const pop = this.$('#note-pop-stack');
    if (pop && pop.childElementCount > 0 && Math.abs(window.scrollY - this.#notePopScrollY) > 48) {
      this.#closeNotePopFrom(0);
    }

    const prose = this.$('yukilog-prose');
    const article = prose?.root?.querySelector('article');
    if (article !== this.#headingArticle) {
      this.#headingArticle = article;
      this.#headingNodes = [...(article?.querySelectorAll('h2[id], h3[id], h4[id]') || [])];
    }
    const headings = this.#headingNodes;
    let current = '';
    for (const h of headings) {
      if (h.getBoundingClientRect().top <= 136) current = h.id;
    }
    if (current && current !== this.#activeHeading) {
      this.#activeHeading = current;
      for (const link of this.$$('.post-toc-item')) {
        link.classList.toggle('is-active', link.dataset.target === current);
      }
    }

    const track = this.$('.toc-progress');
    if (track && pctChanged) track.style.transform = `scaleY(${pct / 100})`;
    if (pctChanged) {
      for (const pctEl of this.$$('.toc-foot b, #toc-drawer-progress b')) {
        pctEl.textContent = `${pct}%`;
      }
    }

    // 编程平滑滚动期间不断续期静止检测，绝不在半路（如 99% 处）提前解锁覆盖原正文高度！
    if (this.#programmaticScrolling) {
      clearTimeout(this.#programmaticIdleTimer);
      this.#programmaticIdleTimer = setTimeout(this.#endProgrammaticScroll, 220);
      return;
    }

    // 仅在用户主动滚动离开评论区时才重置「回到正文」状态
    if (cmSection) {
      const inZone = commentsTop <= window.innerHeight * 0.65;
      if (inZone !== this.#inCommentsZone) {
        this.#inCommentsZone = inZone;
        if (!inZone) {
          this.#savedScrollBeforeComments = null;
        }
        this.#syncCommentJumpButton();
      }
    }
  };

  #syncCommentJumpButton() {
    const btn = this.$('#jump-comments-btn');
    if (!btn) return;
    const c = PUBLIC_COPY.articles;
    const returnMode = this.#inCommentsZone && this.#savedScrollBeforeComments !== null;
    btn.classList.toggle('is-return-mode', returnMode);
    btn.setAttribute('data-tip', returnMode ? c.jumpBackReading : c.jumpComments);
    btn.setAttribute('aria-label', returnMode ? c.jumpBackReading : c.jumpComments);
    const icon = btn.querySelector('yukilog-icon');
    if (icon) icon.setAttribute('name', returnMode ? 'book' : 'comment');
    const badge = this.$('#dock-comments-count');
    if (badge) badge.hidden = returnMode || this.#comments.length === 0;
  }

  #syncPopovers() {
    this.$('#tools-popover')?.classList.toggle('is-open', this.#toolsOpen);
    this.$('#tools-fab')?.classList.toggle('is-active', this.#toolsOpen);
    this.$('#episodes-popover')?.classList.toggle('is-open', this.#episodesOpen);
    this.$('#episodes-fab')?.classList.toggle('is-open', this.#episodesOpen);
    if (this.#toolsOpen || this.#episodesOpen) {
      const dockShare = this.$('#dock-share-menu');
      if (dockShare) dockShare.open = false;
      const tocDrawer = this.$('#toc-drawer');
      if (tocDrawer?.open) tocDrawer.close();
    }
    if (this.#episodesOpen) {
      requestAnimationFrame(() => {
        this.$('.ep-item.is-now')?.scrollIntoView({ block: 'nearest' });
      });
    }
  }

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
    this.#composeOpen = false;
    this.#replyTo = null;
    this.#form.content = '';
    this.#revokeLocalBlobUrls();
    this.#proseReady = false;
    this.#commentsLoaded = false;
    this.#pendingCommentAnchorId = this.#readCommentHashId();
    this.#pulsedCommentAnchorId = '';
    this.#toolsOpen = false;
    this.#episodesOpen = false;
    this.#activeHeading = '';
    this.#readPct = 0;
    this.#savedScrollBeforeComments = null;
    this.#inCommentsZone = false;
    this.#noteMap.clear();
    this.requestRender();

    try {
      // 评论列表与正文并行发包但绝不阻塞正文与刊头首帧渲染（云端切文立减一次串行等待）
      const commentsPromise = publicApi.articleComments(slug).catch(() => null);
      const detail = await publicApi.articleDetail(slug);
      if (this.getAttribute('slug') !== slug) return;
      this.#article = detail;
      this.#metrics = { view_count: detail.views, like_count: detail.likes, liked: false };
      this.#noteMap = new Map((detail.notes || []).map((n) => [n.anchor, n]));
      this.#loading = false;
      document.title = `${detail.title} · ${this.#site?.siteTitle || COMMON_COPY.brand}`;

      this.requestRender();

      // 若封面大图云端下载偏慢，450ms 后即释放冷启开屏信号避免久等
      setTimeout(() => notifyBootPageReady(), 450);

      void commentsPromise.then((commentsRes) => {
        if (!commentsRes || this.#article?.slug !== detail.slug) return;
        this.#comments = commentsRes.items || [];
        this.#commentsLoaded = true;
        this.#renderCommentsList();
        this.#syncCommentJumpButton();
        if (this.#pendingCommentAnchorId) {
          const targetId = this.#pendingCommentAnchorId;
          this.#focusCommentAnchor(targetId, { smooth: true, pulse: true, calibrate: true });
          if (this.#proseReady) {
            this.#pendingCommentAnchorId = '';
          }
        }
      });

      if (detail.series?.slug) {
        void publicApi.seriesDetail(detail.series.slug).then((s) => {
          if (this.#article?.slug !== detail.slug) return;
          this.#seriesChapters = s.chapters || [];
          this.#renderEpisodesList();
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
    const viewsEl = this.$('#meta-views');
    const likesEl = this.$('#meta-likes');
    const likeBtn = this.$('#post-like-btn');
    const likeText = this.$('#post-like-text');
    const views = this.#metrics?.view_count ?? this.#article?.views ?? 0;
    const likes = this.#metrics?.like_count ?? this.#article?.likes ?? 0;
    const liked = Boolean(this.#metrics?.liked);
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

  #readHashAnchor() {
    const raw = (window.location.hash || '').replace(/^#/, '');
    if (!raw) return '';
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  async #copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  async #copyCanonicalUrl() {
    const c = PUBLIC_COPY.articles;
    const cleanUrl = `${window.location.origin}/articles/${encodeURIComponent(this.#article?.slug || '')}`;
    if (await this.#copyText(cleanUrl)) {
      toast.success(c.linkCopied);
    } else {
      toast.error(c.copyFailed);
    }
  }

  async #copyHeadingUrl(anchorId, button) {
    if (!this.#article?.slug || !anchorId) return;
    const cleanUrl = `${window.location.origin}/articles/${encodeURIComponent(this.#article.slug)}#${encodeURIComponent(anchorId)}`;
    if (await this.#copyText(cleanUrl)) {
      this.$('yukilog-prose')?.markHeadingCopied?.(button);
      toast.success(COMMON_COPY.share.headingLinkCopied);
    } else {
      toast.error(PUBLIC_COPY.articles.copyFailed);
    }
  }

  /* ===== Tufte 右侧旁注对齐与双向悬停高亮 ===== */
  #relayoutSidenotes() {
    const aside = this.$('#post-notes');
    const prose = this.$('yukilog-prose');
    if (!aside || !prose?.root) return;

    const groups = [...aside.querySelectorAll('.lm-note-group')];
    const wide = Boolean(this.#railMedia?.matches);
    aside.classList.toggle('is-railed', wide);
    const articleEl = prose.root.querySelector('article');

    if (!wide) {
      for (const g of groups) g.style.top = '';
      if (articleEl) articleEl.style.minHeight = '';
      return;
    }

    const asideTop = aside.getBoundingClientRect().top;
    let prevBottom = -Infinity;
    for (const group of groups) {
      const refId = (group.dataset.anchor || '').replace(/^note-/, 'noteref-');
      const ref = refId ? prose.root.getElementById(refId) : null;
      if (!ref) continue;
      let top = ref.getBoundingClientRect().top - asideTop - 3;
      top = Math.max(top, prevBottom + 12);
      group.style.top = `${top}px`;
      prevBottom = top + group.offsetHeight;
    }

    if (articleEl && Number.isFinite(prevBottom)) {
      const needed = Math.max(0, Math.ceil(asideTop + prevBottom - articleEl.getBoundingClientRect().top));
      articleEl.style.minHeight = `${needed}px`;
    }
  }

  #bindSidenoteInteractions() {
    const aside = this.$('#post-notes');
    const prose = this.$('yukilog-prose');
    if (!aside || !prose?.root) return;

    const allNotes = [...aside.querySelectorAll('.post-note')];
    const noteById = new Map(allNotes.map((n) => [n.dataset.noteId, n]));

    // 同时绑定正文与右侧旁注栏内部的所有 .lm-noteref a（含嵌套子旁注 [1.1] / [4.1]！）
    const refLinks = [
      ...prose.root.querySelectorAll('.lm-noteref a'),
      ...aside.querySelectorAll('.lm-noteref a'),
    ];
    for (const refLink of refLinks) {
      const anchor = refLink.getAttribute('href')?.replace(/^#/, '') || '';
      const targetNote = noteById.get(anchor);
      if (!targetNote) continue;
      const hostNote = refLink.closest('.post-note');

      refLink.addEventListener(
        'mouseenter',
        () => {
          targetNote.classList.add('is-hl');
          for (const other of allNotes) {
            if (other !== targetNote && other !== hostNote) other.classList.add('is-dim');
            else other.classList.remove('is-dim');
          }
        },
        { signal: this.signal },
      );
      refLink.addEventListener(
        'mouseleave',
        () => {
          targetNote.classList.remove('is-hl');
          for (const other of allNotes) other.classList.remove('is-dim');
        },
        { signal: this.signal },
      );
      targetNote.addEventListener('mouseenter', () => refLink.classList.add('hl'), { signal: this.signal });
      targetNote.addEventListener('mouseleave', () => refLink.classList.remove('hl'), { signal: this.signal });
    }

    // 右侧旁注内点击子旁注上标 -> 弹出子旁注卡片（绝不改 URL）；点图片进灯箱
    aside.addEventListener(
      'click',
      (e) => {
        const subLink = e.target.closest('.lm-noteref a');
        if (subLink) {
          e.preventDefault();
          e.stopPropagation();
          const anchor = subLink.getAttribute('href')?.replace(/^#/, '') || '';
          this.#openNotePop(anchor, subLink.getBoundingClientRect(), 0);
          return;
        }
        const img = e.target.closest('img[src]');
        if (img && !e.target.closest('a')) {
          openImageViewer([{ src: img.src, alt: img.alt || '' }], 0);
        }
      },
      { signal: this.signal },
    );
  }

  /* ===== 正文/旁注点击弹出多级叠层旁注卡片（原生 Top-Layer popover） ===== */
  #closeNotePopFrom(level) {
    const stack = this.$('#note-pop-stack');
    if (!stack) return;
    while (stack.children.length > level) {
      stack.lastElementChild?.remove();
    }
    if (stack.children.length === 0 && stack.matches?.(':popover-open')) {
      try { stack.hidePopover(); } catch { /* 静默兼容 */ }
    }
  }

  #openNotePop(anchor, originRect, level = 0) {
    const note = this.#noteMap.get(anchor);
    const stack = this.$('#note-pop-stack');
    if (!note || !stack) return;

    if (level === 0 && originRect) {
      this.#notePopOrigin = originRect;
      this.#notePopScrollY = window.scrollY;
    }
    this.#closeNotePopFrom(level);

    const card = document.createElement('section');
    card.className = 'note-pop-card';
    card.dataset.level = String(level);

    const label = noteDisplayLabel(anchor);
    const head = document.createElement('header');
    head.className = 'note-pop-head';

    const idx = document.createElement('span');
    idx.className = 'sn-no';
    idx.textContent = label;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'note-pop-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', PUBLIC_COPY.articles.closeNoteAria(label));
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.#closeNotePopFrom(level);
    });

    head.append(idx, closeBtn);

    const body = document.createElement('div');
    body.className = 'sn-body';
    body.innerHTML = note.html;
    for (const el of body.querySelectorAll('[id]')) el.removeAttribute('id');

    // 支持在弹出卡片内无限递归点击下级旁注 [4.1] -> [4.1.1]
    body.addEventListener('click', (e) => {
      const subLink = e.target.closest('.lm-noteref a');
      if (subLink) {
        e.preventDefault();
        e.stopPropagation();
        const childAnchor = subLink.getAttribute('href')?.replace(/^#/, '') || '';
        this.#openNotePop(childAnchor, null, level + 1);
        return;
      }
      const img = e.target.closest('img[src]');
      if (img && !e.target.closest('a')) {
        openImageViewer([{ src: img.src, alt: img.alt || '' }], 0);
      }
    });

    card.append(head, body);
    stack.append(card);

    const clampPopPosition = () => {
      const rect = this.#notePopOrigin;
      if (!rect || !stack.isConnected) return;
      const w = stack.offsetWidth || 320;
      const h = stack.offsetHeight || 120;
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - w - 12));
      const preferTop = rect.bottom + 8;
      const top = preferTop + h <= window.innerHeight - 12
        ? preferTop
        : Math.max(12, Math.min(rect.top - h - 8, window.innerHeight - h - 12));
      stack.style.left = `${left}px`;
      stack.style.top = `${top}px`;
    };

    // 先隐形打开 popover 精准测量尺寸与定位，再一次性显现，彻底消除两帧上下跳动！
    const needsOpen = typeof stack.showPopover === 'function' && !stack.matches(':popover-open');
    if (needsOpen) {
      stack.style.visibility = 'hidden';
      try { stack.showPopover(); } catch { /* 已打开时忽略 */ }
    }

    clampPopPosition();

    // 旁注弹窗独立于 <yukilog-prose> Shadow DOM，需补跑行内公式 / 剧透等共享增强并在完成后复校位置
    if (body.querySelector('.lm-math, .lm-spoiler')) {
      if (body.querySelector('.lm-math')) {
        void adoptKatexStyleSheet(this.root).catch(() => {});
      }
      void enhanceProse(body, {
        vendorBase: '/static/vendor',
        signal: this.signal,
        buildStrips: false,
        frameMedia: false,
        bindWheel: false,
      }).then(() => clampPopPosition());
    }

    if (needsOpen) {
      stack.style.visibility = '';
    }
    if (stack.scrollHeight > stack.clientHeight) {
      stack.scrollTop = stack.scrollHeight;
    }
  }

  /* ===== 左下角系列章节浮窗局部渲染（无章平铺 vs 有章可折叠两级树，默认仅展开当前所在章） ===== */
  #renderEpisodesList() {
    const host = this.$('#episodes-list');
    if (!host || !this.#article) return;
    const art = this.#article;
    const chapters = this.#seriesChapters;
    const hasGroups = chapters.some((ch) => Boolean(ch.chapterLabel));

    if (!hasGroups) {
      renderInto(
        host,
        html`${chapters.map((ch, idx) => {
          const no = String(idx + 1).padStart(2, '0');
          return html`
            <a class="ep-item ${ch.slug === art.slug ? 'is-now' : ''}" href="/articles/${encodeURIComponent(ch.slug)}" data-spa>
              <span class="ep-no">${no}</span>
              <span>${ch.seriesTitle || ch.title}</span>
            </a>
          `;
        })}`,
      );
    } else {
      const grouped = [];
      const byTitle = new Map();
      for (const ch of chapters) {
        const key = ch.chapterLabel || PUBLIC_COPY.series.unassignedGroup;
        let bucket = byTitle.get(key);
        if (!bucket) {
          bucket = { title: key, items: [], hasCurrent: false };
          byTitle.set(key, bucket);
          grouped.push(bucket);
        }
        if (ch.slug === art.slug) bucket.hasCurrent = true;
        bucket.items.push(ch);
      }
      // 默认仅展开当前正在读的那一章（若都不匹配则展开第一章）
      const anyCurrent = grouped.some((g) => g.hasCurrent);
      renderInto(
        host,
        html`${grouped.map((g, gIdx) => {
          const openByDefault = g.hasCurrent || (!anyCurrent && gIdx === 0);
          return html`
            <section class="ep-group ${openByDefault ? 'is-open' : ''} ${g.hasCurrent ? 'is-current-group' : ''}">
              <button type="button" class="ep-group-btn" data-toggle-ep-group>
                <span>${g.title}</span>
                <span class="ep-group-meta">
                  <span>${g.items.length} ${PUBLIC_COPY.series.sectionUnit}</span>
                  <span class="ep-group-chevron"><yukilog-icon name="chevron-down" size="13"></yukilog-icon></span>
                </span>
              </button>
              <div class="ep-group-body">
                ${g.items.map((ch, idx) => {
                  const no = ch.sectionNumber
                    ? String(ch.sectionNumber).padStart(2, '0')
                    : String(idx + 1).padStart(2, '0');
                  return html`
                    <a class="ep-item ${ch.slug === art.slug ? 'is-now' : ''}" href="/articles/${encodeURIComponent(ch.slug)}" data-spa>
                      <span class="ep-no">${no}</span>
                      <span>${ch.seriesTitle || ch.title}</span>
                    </a>
                  `;
                })}
              </div>
            </section>
          `;
        })}`,
      );
      for (const btn of host.querySelectorAll('[data-toggle-ep-group]')) {
        btn.addEventListener('click', () => {
          btn.closest('.ep-group')?.classList.toggle('is-open');
        });
      }
    }

    for (const a of host.querySelectorAll('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        const targetSlug = decodeURIComponent((a.getAttribute('href') || '').replace(/^\/articles\//, ''));
        const curIdx = this.#seriesChapters.findIndex((ch) => ch.slug === this.#article?.slug);
        const nextIdx = this.#seriesChapters.findIndex((ch) => ch.slug === targetSlug);
        armBookFlip(curIdx >= 0 && nextIdx >= 0 && nextIdx < curIdx ? -1 : 1);
        this.#episodesOpen = false;
        this.#syncPopovers();
        navigatePath(a.getAttribute('href'));
      });
    }
  }

  /* ===== 评论区局部更新（纯 CSS 失焦收起抽屉 + 两级楼中楼） ===== */
  #syncComposeState() {
    const box = this.$('#compose-box');
    const bar = this.$('#compose-reply-bar');
    const text = this.$('#compose-reply-text');
    const shouldOpen = this.#composeOpen || Boolean(this.#replyTo) || this.#imagePicker.hasPending;
    box?.classList.toggle('is-open', shouldOpen);
    if (bar && text) {
      bar.classList.toggle('is-hidden', !this.#replyTo);
      text.textContent = this.#replyTo ? PUBLIC_COPY.comments.replyingTo(this.#replyTo.name) : '';
    }
  }

  #scheduleComposeAutoCollapse() {
    clearTimeout(this.#composeBlurTimer);
    this.#composeBlurTimer = setTimeout(() => {
      const box = this.$('#compose-box');
      if (!box) return;
      const focusedInside = box.matches(':focus-within');
      const hasContent = Boolean(this.#form.content.trim()) || this.#imagePicker.hasPending;
      if (!focusedInside && !hasContent && !this.#replyTo) {
        this.#composeOpen = false;
        this.#syncComposeState();
      }
    }, 180);
  }

  #renderCommentsList() {
    const host = this.$('#comments-list-host');
    const countEl = this.$('#comments-count');
    const dockCount = this.$('#dock-comments-count');
    if (countEl) countEl.textContent = PUBLIC_COPY.comments.count(this.#comments.length);
    if (dockCount) {
      dockCount.textContent = String(this.#comments.length);
      dockCount.hidden = this.#comments.length === 0;
    }
    if (!host || !this.#article) return;

    const cm = PUBLIC_COPY.comments;
    const ownerAvatarUrl = this.#site?.avatarUrl || '';
    const roots = this.#comments.filter((item) => !item.parentId);
    const childrenByParent = new Map();
    for (const item of this.#comments) {
      if (!item.parentId) continue;
      const list = childrenByParent.get(item.parentId) || [];
      list.push(item);
      childrenByParent.set(item.parentId, list);
    }

    const renderMeta = (item) => {
      if (!item.website && !item.email) return '';
      const host = hostOfUrl(item.website);
      return html`
        <div class="comment-meta">
          ${item.website
            ? html`
                <a class="comment-meta-item is-link" href="${item.website}" target="_blank" rel="ugc nofollow noopener noreferrer">
                  <yukilog-icon name="globe" size="11"></yukilog-icon>
                  <span>${host || item.website}</span>
                </a>
              `
            : ''}
          ${item.email
            ? html`
                <span class="comment-meta-item">
                  <yukilog-icon name="mail" size="11"></yukilog-icon>
                  <span>${item.email}</span>
                </span>
              `
            : ''}
        </div>
      `;
    };

    const renderHeader = (item, rootId, isChild) => html`
      <header>
        <yukilog-avatar
          class="comment-avatar"
          size="${isChild ? 'sm' : 'md'}"
          name="${item.displayName}"
          data-cm-avatar="${item.id}"
        ></yukilog-avatar>
        <div class="comment-who">
          <div class="comment-line">
            ${item.website
              ? html`<a class="comment-name is-link" href="${item.website}" target="_blank" rel="ugc nofollow noopener noreferrer">${item.displayName}</a>`
              : html`<span class="comment-name">${item.displayName}</span>`}
            ${item.isOwner
              ? html`<yukilog-badge size="xs" tone="secondary">${PUBLIC_COPY.articles.ownerBadge}</yukilog-badge>`
              : ''}
            ${item.replyToName
              ? html`<yukilog-badge size="xs" tone="primary">${cm.replyToBadge(item.replyToName)}</yukilog-badge>`
              : ''}
            ${item.isPendingLocal
              ? html`<yukilog-badge size="xs" tone="warn">${cm.pendingLocalBadge}</yukilog-badge>`
              : ''}
            <time>${formatDate(item.createdAt, { withTime: true })}</time>
          </div>
          ${renderMeta(item)}
        </div>
        ${this.#article.allowComments && !item.isPendingLocal
          ? html`<yukilog-button
              size="xs"
              tone="ghost"
              pill
              class="comment-reply-btn"
              data-reply-root="${rootId}"
              data-reply-target="${item.id}"
              data-rname="${item.displayName}"
            >${cm.reply}</yukilog-button>`
          : ''}
      </header>
    `;

    renderInto(
      host,
      roots.length
        ? html`
            <ol class="comment-list">
              ${roots.map(
                (item) => html`
                  <li class="comment ${item.isPendingLocal ? 'is-pending-local' : ''}" id="comment-${item.id}">
                    ${renderHeader(item, item.id, false)}
                    ${item.contentHtml ? html`<p>${rawHtml(item.contentHtml)}</p>` : ''}
                    ${item.images?.length
                      ? html`<yukilog-comment-images class="comment-media" alt="${cm.imageAlt}" data-cm-imgs="${item.id}"></yukilog-comment-images>`
                      : ''}
                    ${(childrenByParent.get(item.id) || []).length
                      ? html`
                          <ol class="comment-children">
                            ${childrenByParent.get(item.id).map(
                              (child) => html`
                                <li class="comment ${child.isPendingLocal ? 'is-pending-local' : ''}" id="comment-${child.id}">
                                  ${renderHeader(child, item.id, true)}
                                  ${child.contentHtml ? html`<p>${rawHtml(child.contentHtml)}</p>` : ''}
                                  ${child.images?.length
                                    ? html`<yukilog-comment-images class="comment-media" alt="${cm.imageAlt}" data-cm-imgs="${child.id}"></yukilog-comment-images>`
                                    : ''}
                                </li>
                              `,
                            )}
                          </ol>
                        `
                      : ''}
                  </li>
                `,
              )}
            </ol>
          `
        : html`<p class="comment-note is-spaced">${cm.empty}</p>`,
    );

    const byId = new Map(this.#comments.map((item) => [String(item.id), item]));
    for (const avatarEl of host.querySelectorAll('yukilog-avatar[data-cm-avatar]')) {
      const item = byId.get(avatarEl.dataset.cmAvatar);
      if (item) {
        avatarEl.urls = buildCommentAvatarChain(item, { ownerAvatarUrl });
      }
    }
    for (const imgEl of host.querySelectorAll('yukilog-comment-images[data-cm-imgs]')) {
      const item = byId.get(imgEl.dataset.cmImgs);
      if (item?.images?.length) {
        imgEl.images = item.images;
      }
    }

    for (const btn of host.querySelectorAll('[data-reply-root]')) {
      btn.addEventListener('click', () => {
        this.#replyTo = {
          rootId: btn.dataset.replyRoot,
          targetId: btn.dataset.replyTarget,
          name: btn.dataset.rname,
        };
        this.#composeOpen = true;
        this.#syncComposeState();
        const ta = this.$('#compose-textarea');
        if (ta) {
          ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
          ta.focus();
        }
      });
    }
  }

  async #submitComment(event) {
    event?.preventDefault();
    if (!this.#article || this.#submitting) return;
    const files = [...this.#imagePicker.files];
    const submittedName = this.#form.display_name.trim();
    const submittedEmail = this.#form.email.trim();
    const submittedWebsite = this.#form.website.trim();
    const submittedContent = this.#form.content.trim();
    const submittedReplyTo = this.#replyTo ? { ...this.#replyTo } : null;

    if (!submittedName || (!submittedContent && !files.length)) {
      return toast.error(PUBLIC_COPY.articles.commentRequired);
    }
    this.#submitting = true;
    const submitBtn = this.$('#comment-submit-btn');
    if (submitBtn) {
      submitBtn.loading = true;
      submitBtn.textContent = PUBLIC_COPY.comments.submitting;
    }
    try {
      const body = buildCommentSubmitBody(
        {
          parent_id: submittedReplyTo?.rootId || null,
          reply_to_comment_id: submittedReplyTo?.targetId || null,
          display_name: submittedName,
          email: submittedEmail || null,
          website: submittedWebsite || null,
          content: submittedContent,
        },
        files,
      );
      const submitted = await publicApi.createArticleComment(this.#article.id, body);
      if (!submitted?.is_owner && !this.#viewer?.isOwner) {
        saveVisitorIdentity({
          display_name: submittedName,
          email: submittedEmail,
          website: submittedWebsite,
        });
      }
      this.#form.content = '';
      this.#imagePicker.clear();
      this.#replyTo = null;
      this.#composeOpen = false;
      const ta = this.$('#compose-textarea');
      if (ta) ta.value = '';
      this.#syncComposeState();
      if (submitted?.status === 'visible') {
        try {
          const refreshed = await publicApi.articleComments(this.#article.slug);
          this.#comments = refreshed.items || [];
          this.#renderCommentsList();
          this.#syncCommentJumpButton();
          if (submitted?.id) {
            this.#focusCommentAnchor(String(submitted.id), { smooth: true, pulse: true });
          }
        } catch {
          // 忽略列表刷新异常，评论本身已落库
        }
        toast.success(PUBLIC_COPY.comments.submittedOwner);
      } else {
        const localImages = files.map((file) => {
          const blobUrl = URL.createObjectURL(file);
          this.#localBlobUrls.push(blobUrl);
          return {
            url: blobUrl,
            thumbUrl: blobUrl,
            mediaType: file.type || '',
          };
        });
        const avatarCandidates = await resolveCommentAvatarCandidates({
          email: submittedEmail,
          website: submittedWebsite,
          isOwner: false,
        });
        const localId = String(submitted?.id || `local-${Date.now()}`);
        const localComment = {
          id: localId,
          parentId: submittedReplyTo?.rootId || null,
          replyToCommentId: submittedReplyTo?.targetId || null,
          replyToName: submittedReplyTo?.name || null,
          displayName: submittedName,
          email: submittedEmail || null,
          website: submittedWebsite || null,
          avatarUrl: avatarCandidates[0] || '',
          avatarFallbacks: avatarCandidates.slice(1),
          isOwner: false,
          contentHtml: escapeHtml(submittedContent),
          images: localImages,
          createdAt: new Date().toISOString(),
          isPendingLocal: true,
        };
        this.#comments = [...this.#comments, localComment];
        this.#renderCommentsList();
        this.#syncCommentJumpButton();
        this.#focusCommentAnchor(localId, { smooth: true, pulse: true });
        toast.success(PUBLIC_COPY.comments.submitted);
      }
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      if (submitBtn) {
        submitBtn.loading = false;
        submitBtn.textContent = PUBLIC_COPY.comments.submit;
      }
    }
  }

  template() {
    const c = PUBLIC_COPY.articles;
    const cm = PUBLIC_COPY.comments;
    if (this.#loading) {
      return html`<main class="inner-page ${this.#morphHeld || this.#pendingBookFlipDir || !this.#revealed ? 'is-morph-holding' : ''}"><div class="article-page"><yukilog-skeleton lines="8" height="24"></yukilog-skeleton></div></main>`;
    }
    const art = this.#article;
    if (!art) {
      return html`<main class="inner-page"><div class="article-page"><yukilog-empty text="${c.notFound}"></yukilog-empty></div></main>`;
    }

    let h2Counter = 0;
    const tocItems = (art.headings || []).map((h) => ({
      ...h,
      no: h.level === 2 ? String(++h2Counter).padStart(2, '0') : '',
    }));

    const noteGroups = groupNotes(art.notes || []);
    const currentPos = art.series?.order != null ? art.series.order + 1 : null;
    const fallbackBack = art.series?.slug
      ? `/series/${encodeURIComponent(art.series.slug)}`
      : '/articles';
    const fallbackBackLabel = art.series?.slug ? PUBLIC_COPY.series.backToList : c.backToList;
    const authorName = this.#site?.ownerName || this.#site?.siteTitle || COMMON_COPY.brand;
    const canonicalUrl = `${window.location.origin}/articles/${art.slug}`;
    const hasCover = Boolean(art.coverUrl);

    return html`
      <main
        class="inner-page ${readingPrefs.layout === 'full-compact' ? 'is-full-compact' : ''} ${this.#morphHeld ? 'is-morph-holding' : this.#revealed ? '' : 'is-staging'}"
        data-layout="${readingPrefs.layout}"
      >
        ${tocItems.length > 1
          ? html`
              <aside class="post-toc">
                <div class="post-toc-sticky">
                  <p class="rail-kicker">${c.tocTitle}</p>
                  <nav class="toc" aria-label="${c.tocTitle}">
                    <span class="toc-progress" aria-hidden="true"></span>
                    ${tocItems.map(
                      (h) => html`
                        <button type="button" class="post-toc-item level-${h.level}" data-target="${h.id}">
                          ${h.no ? html`<span class="no">${h.no}</span>` : ''}
                          <span>${h.text}</span>
                        </button>
                      `,
                    )}
                  </nav>
                  <p class="toc-foot">${c.tocReadLabel} <b>${this.#readPct}%</b></p>
                </div>
              </aside>
            `
          : ''}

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
                <yukilog-back-pill
                  fallback="${fallbackBack}"
                  fallback-label="${fallbackBackLabel}"
                  tone="${hasCover ? 'on-media' : ''}"
                ></yukilog-back-pill>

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
                    ? html`
                        <a class="masthead-chip is-cat" href="/articles?category=${encodeURIComponent(art.category.slug)}" data-spa>
                          <span>${art.category.name}</span>
                        </a>
                      `
                    : ''}
                  ${hasCover
                    ? html`
                        <button
                          type="button"
                          class="masthead-zoom"
                          data-act="view-cover"
                          data-tip="${c.viewCoverTip}"
                          aria-label="${c.viewCoverTip}"
                        >
                          <yukilog-icon name="zoom-in" size="15"></yukilog-icon>
                        </button>
                      `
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
                  <button
                    type="button"
                    class="masthead-portrait-plate"
                    data-act="view-cover"
                    data-tip="${c.viewCoverTip}"
                    aria-label="${c.viewCoverTip}"
                  >
                    <img src="${art.coverUrl}" alt="${art.title}">
                  </button>
                `
              : ''}
          </div>
        </section>

        <div class="article-page" data-layout="${readingPrefs.layout}">
          <div class="article-sheet">
            ${art.summary ? html`<p class="post-summary">${art.summary}</p>` : ''}

            ${tocItems.length > 1
              ? html`
                  <details class="post-toc-mobile">
                    <summary>${c.tocTitle}（${tocItems.length}）</summary>
                    <div class="toc-mobile-list">
                      ${tocItems.map(
                        (h) => html`
                          <button type="button" class="post-toc-item level-${h.level}" data-target="${h.id}">
                            ${h.no ? html`<span class="no">${h.no}</span>` : ''}
                            <span>${h.text}</span>
                          </button>
                        `,
                      )}
                    </div>
                  </details>
                `
              : ''}

            <yukilog-prose heading-anchors></yukilog-prose>

            ${noteGroups.length
              ? html`
                  <aside class="post-notes" id="post-notes" aria-label="${c.notesTitle}">
                    <p class="rail-kicker">${c.notesTitle}</p>
                    ${noteGroups.map(
                      ([rootAnchor, items]) => html`
                        <div class="lm-note-group" data-anchor="${rootAnchor}">
                          ${items.map((note) => {
                            const raw = note.anchor.replace(/^note-/, '');
                            const depth = Math.min(3, raw.split('.').length - 1);
                            return html`
                              <div class="post-note" data-note-id="${note.anchor}" style="--note-depth:${depth}">
                                <span class="sn-no">${noteDisplayLabel(note.anchor)}</span>
                                <span class="sn-body">${rawHtml(note.html)}</span>
                              </div>
                            `;
                          })}
                        </div>
                      `,
                    )}
                  </aside>
                `
              : ''}

            <p class="post-end" aria-hidden="true">FIN</p>

            ${art.tags?.length
              ? html`<div class="post-tags">
                  ${art.tags.map((t) => html`<a class="post-tag" href="/articles?tag=${encodeURIComponent(t.slug)}" data-spa>#${t.name}</a>`)}
                </div>`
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
              <yukilog-action-menu
                id="article-share-menu"
                variant="pill"
                align="right"
                icon="share"
                label="${COMMON_COPY.share.button}"
                aria-label="${COMMON_COPY.share.articleAriaLabel}"
              ></yukilog-action-menu>
            </div>
          </div>

          ${art.series
            ? (() => {
                const progressPct = currentPos && art.series.total
                  ? Math.min(100, Math.max(4, Math.round((currentPos / art.series.total) * 100)))
                  : 0;
                return html`
                  <section class="series-box">
                    <a class="series-box-head" href="/series/${encodeURIComponent(art.series.slug)}" data-spa>
                      <span
                        class="series-box-bg"
                        ${art.series.coverUrl
                          ? html`data-bg-src="${art.series.coverUrl}"`
                          : html`style="background:${paletteFor(art.series.slug)}"`}
                        aria-hidden="true"
                      ></span>
                      ${art.series.coverUrl
                        ? html`<img class="series-box-thumb" src="${art.series.coverUrl}" alt="${art.series.name}" loading="lazy">`
                        : html`<span class="series-box-thumb-fallback" style="background:${paletteFor(art.series.slug)}">${art.series.name.slice(0, 1)}</span>`}
                      <div class="series-box-info">
                        <div class="series-box-kicker-row">
                          <span class="series-box-kicker">SERIES</span>
                          <span class="series-box-pos">${c.seriesPosition(currentPos, art.series.total)}</span>
                        </div>
                        <span class="series-box-name">${art.series.name}</span>
                      </div>
                      <span class="series-box-all">${c.episodesTitle} ↗</span>
                    </a>
                    ${progressPct
                      ? html`<div class="series-box-progress"><div class="series-box-progress-fill" style="width:${progressPct}%"></div></div>`
                      : ''}
                    <div class="series-box-nav">
                      ${art.series.prev
                        ? html`<a class="series-box-item prev" data-book-dir="-1" href="/articles/${encodeURIComponent(art.series.prev.slug)}" data-spa><span class="series-box-item-kicker">← ${c.seriesPrev}</span><span class="series-box-item-title">${art.series.prev.seriesTitle || art.series.prev.title}</span></a>`
                        : html`<div class="series-box-item is-empty"><span class="series-box-item-kicker">← ${c.seriesPrev}</span><span class="series-box-item-title">${c.seriesStartEmpty}</span></div>`}
                      ${art.series.next
                        ? html`<a class="series-box-item next" data-book-dir="1" href="/articles/${encodeURIComponent(art.series.next.slug)}" data-spa><span class="series-box-item-kicker">${c.seriesNext} →</span><span class="series-box-item-title">${art.series.next.seriesTitle || art.series.next.title}</span></a>`
                        : html`<div class="series-box-item is-empty next"><span class="series-box-item-kicker">${c.seriesNext} →</span><span class="series-box-item-title">${c.seriesEndEmpty}</span></div>`}
                    </div>
                  </section>
                `;
              })()
            : ''}

          ${art.prev || art.next
            ? html`
                <nav class="post-nav" aria-label="${c.adjacentNavAria}">
                  ${art.next
                    ? html`
                        <a class="post-nav-item" data-nav-slug="${art.next.slug}" data-nav-cover="${art.next.coverUrl || ''}" href="/articles/${encodeURIComponent(art.next.slug)}" data-spa>
                          <span
                            class="post-nav-bg"
                            ${art.next.coverUrl
                              ? html`data-bg-src="${art.next.coverUrl}"`
                              : html`style="background:${paletteFor(art.next.slug)}"`}
                            aria-hidden="true"
                          ></span>
                          <span class="post-nav-kicker">← ${c.prevArticle}</span>
                          <span class="post-nav-title">${art.next.title}</span>
                        </a>
                      `
                    : html`<div></div>`}
                  ${art.prev
                    ? html`
                        <a class="post-nav-item older" data-nav-slug="${art.prev.slug}" data-nav-cover="${art.prev.coverUrl || ''}" href="/articles/${encodeURIComponent(art.prev.slug)}" data-spa>
                          <span
                            class="post-nav-bg"
                            ${art.prev.coverUrl
                              ? html`data-bg-src="${art.prev.coverUrl}"`
                              : html`style="background:${paletteFor(art.prev.slug)}"`}
                            aria-hidden="true"
                          ></span>
                          <span class="post-nav-kicker">${c.nextArticle} →</span>
                          <span class="post-nav-title">${art.prev.title}</span>
                        </a>
                      `
                    : html`<div></div>`}
                </nav>
              `
            : ''}

          <section class="comments" id="comments">
            <header class="comments-head">
              <h2>${cm.title}</h2>
              <span class="comments-count" id="comments-count">${cm.count(this.#comments.length)}</span>
            </header>

            ${art.allowComments
              ? html`
                  <form class="compose-box" id="compose-box">
                    <div class="compose-reply-bar is-hidden" id="compose-reply-bar">
                      <span id="compose-reply-text"></span>
                      <yukilog-button size="xs" tone="ghost" pill id="cancel-reply-btn">${cm.cancelReply}</yukilog-button>
                    </div>
                    <textarea
                      class="compose-textarea"
                      id="compose-textarea"
                      data-cf="content"
                      rows="1"
                      placeholder="${c.composePlaceholder}"
                    >${this.#form.content}</textarea>
                    <div class="cm-attach-strip" id="compose-attach-strip"></div>
                    <div class="compose-drawer">
                      <div class="compose-drawer-inner">
                        <div class="compose-meta-grid">
                          <input data-cf="display_name" required placeholder="${cm.fieldName} *" value="${this.#form.display_name}">
                          <input type="email" data-cf="email" placeholder="${cm.fieldEmailPlaceholder}" value="${this.#form.email}">
                          <input type="url" data-cf="website" placeholder="${cm.fieldWebsitePlaceholder}" value="${this.#form.website}">
                        </div>
                        <yukilog-comment-preview class="compose-preview" id="compose-preview"></yukilog-comment-preview>
                        <div class="compose-foot">
                          <div class="compose-foot-left">
                            <input
                              type="file"
                              id="compose-file-input"
                              class="cm-file-input"
                              accept="${COMMENT_IMAGE_ACCEPT}"
                              multiple
                            >
                            <button
                              type="button"
                              class="cm-attach-trigger"
                              id="compose-attach-btn"
                              data-tip="${cm.addImageTip}"
                              data-tip-align="start"
                              aria-label="${cm.addImageTip}"
                            >
                              <yukilog-icon name="media" size="14"></yukilog-icon>
                              <span>${cm.addImageBtn}</span>
                              <span class="cm-attach-count" id="compose-attach-count"></span>
                            </button>
                            <p class="comment-note">${cm.note}</p>
                          </div>
                          <yukilog-button type="submit" size="sm" tone="ink" pill id="comment-submit-btn">${cm.submit}</yukilog-button>
                        </div>
                      </div>
                    </div>
                  </form>
                `
              : html`<p class="comment-note is-spaced">${cm.closed}</p>`}

            <div id="comments-list-host"></div>
          </section>
        </div>
      </main>

      <div class="note-pop-stack" id="note-pop-stack" popover="manual" aria-label="${c.notesTitle}"></div>

      ${art.series
        ? html`
            <div class="episodes-dock" id="episodes-dock">
              <div class="episodes-popover" id="episodes-popover" role="dialog" aria-label="${c.episodesTitle}">
                <div class="episodes-head">
                  <h3>${art.series.name}</h3>
                  <span class="episodes-fab-pos">${currentPos ? `${currentPos}/` : ''}${art.series.total}</span>
                </div>
                <div class="episodes-list" id="episodes-list"></div>
                <div class="episodes-foot">
                  <a class="episodes-all-link" href="/series/${encodeURIComponent(art.series.slug)}" data-spa>${c.seriesViewAll} →</a>
                </div>
              </div>
              <button
                type="button"
                class="episodes-fab"
                id="episodes-fab"
                data-tip="${art.series.name}"
                aria-label="${c.episodesTitle}"
              >
                <yukilog-icon name="series" size="17"></yukilog-icon>
                <span class="episodes-fab-text">${c.episodesButton}</span>
                <span class="episodes-fab-pos">${currentPos ? `${currentPos}/` : ''}${art.series.total}</span>
              </button>
            </div>
          `
        : ''}

      <div class="reading-dock" id="reading-dock">
        ${tocItems.length > 1
          ? html`
              <button
                type="button"
                class="dock-btn toc-fab"
                id="toc-fab"
                data-tip="${c.tocTitle}"
                aria-label="${c.tocTitle}"
              >
                <yukilog-icon name="menu" size="18"></yukilog-icon>
              </button>
            `
          : ''}

        <button
          type="button"
          class="dock-btn"
          id="jump-comments-btn"
          data-tip="${c.jumpComments}"
          aria-label="${c.jumpComments}"
        >
          <yukilog-icon name="comment" size="18"></yukilog-icon>
          <span class="dock-count" id="dock-comments-count" ${this.#comments.length ? '' : 'hidden'}>${this.#comments.length}</span>
        </button>

        <yukilog-action-menu
          id="dock-share-menu"
          variant="dock"
          align="right"
          icon="share"
          data-tip="${COMMON_COPY.share.articleAriaLabel}"
          aria-label="${COMMON_COPY.share.articleAriaLabel}"
        ></yukilog-action-menu>

        <button
          type="button"
          class="dock-btn"
          id="tools-fab"
          data-tip="${c.toolsAria}"
          aria-label="${c.toolsAria}"
        >
          <yukilog-icon name="sliders" size="18"></yukilog-icon>
        </button>

        <div class="tools-popover" id="tools-popover" role="group" aria-label="${c.toolsAria}">
          <div class="tools-section is-layout-section">
            <p class="tools-kicker">${c.toolsLayoutHeading}</p>
            <div class="preset-grid">
              ${LAYOUT_PRESETS.map(
                (p) => html`
                  <button
                    type="button"
                    class="preset-btn ${readingPrefs.layout === p.id ? 'is-active' : ''}"
                    data-layout-opt="${p.id}"
                  >
                    <span>${p.label}</span>
                    <small>${p.hint}</small>
                  </button>
                `,
              )}
            </div>
          </div>

          <div class="tools-section">
            <p class="tools-kicker">${c.toolsFontHeading}</p>
            <div class="preset-grid">
              ${FONT_PRESETS.map(
                (p) => html`
                  <button
                    type="button"
                    class="preset-btn ${readingPrefs.font === p.id ? 'is-active' : ''}"
                    data-font-opt="${p.id}"
                  >
                    <span>${p.label}</span>
                    <small>${p.hint}</small>
                  </button>
                `,
              )}
            </div>
          </div>

          <div class="tools-section">
            <p class="tools-kicker">${c.toolsCodeHeading}</p>
            <div class="tools-code-options">
              <yukilog-toggle id="code-numbers-toggle" label="${c.toolsCodeLineNumbers}" ${readingPrefs.codeDisplay.lineNumbers ? 'checked' : ''}></yukilog-toggle>
              <yukilog-toggle id="code-wrap-toggle" label="${c.toolsCodeWrap}" ${readingPrefs.codeDisplay.wrap ? 'checked' : ''}></yukilog-toggle>
            </div>
          </div>

          <button type="button" class="tools-copy-btn" data-act="copy-link">
            <yukilog-icon name="copy" size="14"></yukilog-icon>
            <span>${c.copyLink}</span>
          </button>
        </div>
      </div>

      ${tocItems.length > 1
        ? html`
            <yukilog-drawer id="toc-drawer" heading="${c.tocTitle}" placement="right" aria-label="${c.tocTitle}">
              <span slot="header-actions" class="toc-drawer-progress" id="toc-drawer-progress">
                ${c.tocReadLabel} <b>${this.#readPct}%</b>
              </span>
              <nav class="toc-drawer-list" aria-label="${c.tocTitle}">
                ${tocItems.map(
                  (h) => html`
                    <button
                      type="button"
                      class="post-toc-item level-${h.level} ${this.#activeHeading === h.id ? 'is-active' : ''}"
                      data-target="${h.id}"
                    >
                      ${h.no ? html`<span class="no">${h.no}</span>` : ''}
                      <span>${h.text}</span>
                    </button>
                  `,
                )}
              </nav>
            </yukilog-drawer>
          `
        : ''}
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

      prose.addEventListener(
        'prose-ready',
        () => {
          this.#proseReady = true;
          this.#bindSidenoteInteractions();
          this.#relayoutSidenotes();

          this.#resizeObserver?.disconnect();
          if (typeof ResizeObserver === 'function') {
            this.#resizeObserver = new ResizeObserver(() => this.#relayoutSidenotes());
            const artEl = prose.root?.querySelector('article');
            if (artEl) this.#resizeObserver.observe(artEl);
          }
          for (const img of prose.root?.querySelectorAll('img') || []) {
            if (!img.complete) img.addEventListener('load', () => this.#relayoutSidenotes(), { once: true });
          }

          if (shouldLocate) {
            this.#appliedHighlightKey = hlKey;
            if (hl) {
              scrollAndHighlightInRoot(prose.root, hl, { fallbackAnchor: anchor });
            } else if (anchor) {
              scrollAndHighlightInRoot(prose.root, '', { fallbackAnchor: anchor });
            }
          }

          if (this.#pendingCommentAnchorId && this.#commentsLoaded) {
            const targetId = this.#pendingCommentAnchorId;
            this.#pendingCommentAnchorId = '';
            const shouldPulse = this.#pulsedCommentAnchorId !== targetId;
            requestAnimationFrame(() => {
              this.#focusCommentAnchor(targetId, { smooth: false, pulse: shouldPulse, calibrate: true });
            });
          }
        },
        { once: true, signal: this.signal },
      );

      prose.addEventListener(
        'note-click',
        (e) => {
          this.#openNotePop(e.detail.anchor, e.detail.rect, 0);
        },
        { signal: this.signal },
      );

      prose.addEventListener(
        'heading-share',
        (e) => {
          void this.#copyHeadingUrl(e.detail?.id, e.detail?.button);
        },
        { signal: this.signal },
      );

      prose.contentHtml = this.#article.html;
      if (!hl && anchor && !isCommentAnchor) scrollToHashTarget(this.root);
    }

    // 挂边/文末旁注位于文章页自身 Shadow DOM 内，需独立执行 KaTeX/剧透等行内增强并重排位置
    const asideNotes = this.$('#post-notes');
    if (asideNotes) {
      if (asideNotes.querySelector('.lm-math')) {
        void adoptKatexStyleSheet(this.root).catch(() => {});
      }
      void enhanceProse(asideNotes, {
        vendorBase: '/static/vendor',
        signal: this.signal,
        buildStrips: false,
        frameMedia: false,
        bindWheel: false,
      }).then(() => this.#relayoutSidenotes());
    }

    // 目录点击：平滑滚动到对应标题，绝不修改地址栏 URL
    for (const btn of this.$$('.post-toc-item')) {
      btn.addEventListener(
        'click',
        () => {
          const target = this.$('yukilog-prose')?.root?.getElementById(btn.dataset.target);
          target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          const mobileToc = this.$('.post-toc-mobile');
          if (mobileToc?.open) mobileToc.open = false;
          const tocDrawer = this.$('#toc-drawer');
          if (tocDrawer?.open) tocDrawer.close();
        },
        { signal: this.signal },
      );
    }

    const tocDrawer = this.$('#toc-drawer');
    const tocFab = this.$('#toc-fab');
    if (tocFab && tocDrawer) {
      tocFab.addEventListener(
        'click',
        () => {
          const nextOpen = !tocDrawer.open;
          if (nextOpen) {
            this.#toolsOpen = false;
            this.#episodesOpen = false;
            this.#syncPopovers();
            const dockShare = this.$('#dock-share-menu');
            if (dockShare) dockShare.open = false;
          }
          tocDrawer.open = nextOpen;
          tocFab.classList.toggle('is-active', nextOpen);
          if (nextOpen) {
            requestAnimationFrame(() => {
              tocDrawer.querySelector('.post-toc-item.is-active')?.scrollIntoView({ block: 'nearest' });
            });
          }
        },
        { signal: this.signal },
      );
      tocDrawer.addEventListener(
        'close',
        () => {
          tocFab.classList.remove('is-active');
        },
        { signal: this.signal },
      );
    }

    for (const btn of this.$$('[data-act="copy-link"]')) {
      btn.addEventListener('click', () => void this.#copyCanonicalUrl(), { signal: this.signal });
    }

    for (const shareMenu of [this.$('#article-share-menu'), this.$('#dock-share-menu')].filter(Boolean)) {
      shareMenu.items = ARTICLE_SHARE_ITEMS;
      shareMenu.addEventListener(
        'select',
        async (e) => {
          if (!this.#article) return;
          shareMenu.toggleAttribute('busy', true);
          try {
            await handleArticleShareAction(e.detail?.id, {
              article: {
                ...this.#article,
                bodyHtml: this.#article.bodyHtml || this.#article.html || '',
                views: this.#metrics?.view_count ?? this.#article.views,
              },
              site: this.#site || {},
              onToast: showShareToast,
            });
          } finally {
            shareMenu.removeAttribute('busy');
          }
        },
        { signal: this.signal },
      );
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
          this.#relayoutSidenotes();
          this.#resolveMastheadReady();
        });
      };
      coverImg.addEventListener('error', handleCoverError, { once: true, signal: this.signal });
      if (coverImg.complete) {
        if (coverImg.naturalWidth > 0) this.#syncCoverOrientation();
        else handleCoverError();
      } else {
        coverImg.addEventListener('load', () => this.#syncCoverOrientation(), { once: true, signal: this.signal });
      }
    } else {
      requestAnimationFrame(() => this.#resolveMastheadReady());
    }

    for (const btn of this.$$('[data-act="view-cover"]')) {
      btn.addEventListener(
        'click',
        () => {
          if (this.#article?.coverUrl) {
            openImageViewer([{ src: this.#article.coverUrl, alt: this.#article.title }], 0);
          }
        },
        { signal: this.signal },
      );
    }

    this.$('[data-act="like"]')?.addEventListener('click', () => void this.#toggleLike(), { signal: this.signal });

    // 右下角评论区跳转 / 回跳正文（scrollend + 静止防抖全程护航，任意长文绝不中途中断！）
    this.$('#jump-comments-btn')?.addEventListener(
      'click',
      () => {
        const cmSection = this.$('#comments');
        if (!cmSection) return;
        const returnMode = this.#inCommentsZone && this.#savedScrollBeforeComments !== null;
        if (returnMode) {
          const targetY = this.#savedScrollBeforeComments;
          this.#savedScrollBeforeComments = null;
          this.#inCommentsZone = false;
          this.#syncCommentJumpButton();
          this.#beginProgrammaticScroll();
          window.scrollTo({ top: targetY, behavior: 'smooth' });
        } else {
          this.#savedScrollBeforeComments = window.scrollY;
          this.#inCommentsZone = true;
          this.#syncCommentJumpButton();
          this.#beginProgrammaticScroll();
          cmSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      },
      { signal: this.signal },
    );

    // 右下角工具菜单
    this.$('#tools-fab')?.addEventListener(
      'click',
      () => {
        this.#toolsOpen = !this.#toolsOpen;
        this.#episodesOpen = false;
        this.#syncPopovers();
      },
      { signal: this.signal },
    );

    for (const btn of this.$$('[data-layout-opt]')) {
      btn.addEventListener('click', () => readingPrefs.setLayout(btn.dataset.layoutOpt), { signal: this.signal });
    }
    for (const btn of this.$$('[data-font-opt]')) {
      btn.addEventListener('click', () => readingPrefs.setFont(btn.dataset.fontOpt), { signal: this.signal });
    }

    this.$('#code-numbers-toggle')?.addEventListener(
      'change',
      (event) => readingPrefs.setCodeLineNumbers(event.detail.checked),
      { signal: this.signal },
    );
    this.$('#code-wrap-toggle')?.addEventListener(
      'change',
      (event) => readingPrefs.setCodeWrap(event.detail.checked),
      { signal: this.signal },
    );

    // 左下角系列选集浮窗
    this.$('#episodes-fab')?.addEventListener(
      'click',
      () => {
        this.#episodesOpen = !this.#episodesOpen;
        this.#toolsOpen = false;
        this.#syncPopovers();
      },
      { signal: this.signal },
    );

    // 评论区纯 CSS 失焦收起表单绑定
    const form = this.$('#compose-box');
    const ta = this.$('#compose-textarea');
    if (form && ta) {
      ta.addEventListener('focus', () => {
        clearTimeout(this.#composeBlurTimer);
        this.#composeOpen = true;
        this.#syncComposeState();
      }, { signal: this.signal });

      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          void this.#submitComment();
        }
      }, { signal: this.signal });

      form.addEventListener('focusin', () => clearTimeout(this.#composeBlurTimer), { signal: this.signal });
      form.addEventListener('focusout', () => this.#scheduleComposeAutoCollapse(), { signal: this.signal });

      for (const key of ['display_name', 'email', 'website', 'content']) {
        form.querySelector(`[data-cf="${key}"]`)?.addEventListener(
          'input',
          (e) => {
            this.#form[key] = e.target.value;
            if (key !== 'content') {
              this.#identityTouched = true;
              this.#syncCommentPreview();
            }
          },
          { signal: this.signal },
        );
      }
      this.#syncCommentPreview();
      this.$('#cancel-reply-btn')?.addEventListener('click', () => {
        this.#replyTo = null;
        this.#syncComposeState();
        this.#scheduleComposeAutoCollapse();
      }, { signal: this.signal });
      this.#imagePicker.bind({
        form,
        textarea: ta,
        pickBtn: this.$('#compose-attach-btn'),
        countEl: this.$('#compose-attach-count'),
        fileInput: this.$('#compose-file-input'),
        stripHost: this.$('#compose-attach-strip'),
        signal: this.signal,
        onExpand: () => {
          clearTimeout(this.#composeBlurTimer);
          this.#composeOpen = true;
          this.#syncComposeState();
        },
        onToast: (level, msg) => toast[level]?.(msg),
        onChange: () => this.#syncComposeState(),
      });
      form.addEventListener('submit', (e) => void this.#submitComment(e), { signal: this.signal });
    }

    for (const a of this.$$('a[data-spa]')) {
      const targetHref = a.getAttribute('href') || '';
      if (targetHref.startsWith('/articles/')) {
        const targetSlug = decodeURIComponent(targetHref.slice('/articles/'.length).split(/[?#]/)[0]);
        if (targetSlug) {
          let hoverTimer = 0;
          a.addEventListener('pointerenter', () => {
            clearTimeout(hoverTimer);
            hoverTimer = setTimeout(() => void publicApi.prefetchArticle(targetSlug), 75);
          }, { passive: true, signal: this.signal });
          a.addEventListener('pointerleave', () => clearTimeout(hoverTimer), { passive: true, signal: this.signal });
          a.addEventListener('pointerdown', () => {
            clearTimeout(hoverTimer);
            void publicApi.prefetchArticle(targetSlug);
          }, { passive: true, signal: this.signal });
        }
      }
      a.addEventListener(
        'click',
        (event) => {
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
        },
        { signal: this.signal },
      );
    }

    this.#renderCommentsList();
    if (this.#pendingCommentAnchorId && this.#commentsLoaded) {
      const targetId = this.#pendingCommentAnchorId;
      this.#focusCommentAnchor(targetId, { smooth: true, pulse: true, calibrate: true });
      if (this.#proseReady) this.#pendingCommentAnchorId = '';
    }
    if (this.#seriesChapters.length) this.#renderEpisodesList();
    if (this.#revealed && !this.#morphHeld && this.#enteredSlug !== this.#article.slug) {
      this.#playEntrance();
    }
  }
}

defineElement('yukilog-page-article', YukilogPageArticle);
