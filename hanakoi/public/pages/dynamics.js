/**
 * 公开站动态页：<yukilog-page-dynamics>（方案 C：固定紧凑刊头 + 一屏 100dvh 双栏工作台）
 * - 零抖动局部更新架构：外壳/左栏动态流持久化，切换选中动态与点赞仅切 class / 局部刷新右侧评论面板，
 *   绝不重建左侧 <yukilog-prose> 与图片 DOM，彻底消除抖动与闪屏！
 */

import '../../shared/components/prose.js';
import '../components/page-head.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, rawHtml, renderInto, escapeHtml } from '../../shared/core/html.js';
import { scrollAndHighlightInRoot } from '../../shared/core/highlight.js';
import { animateEntrance, animateStagger, isReducedMotion, notifyBootPageReady, onPageReveal, scrollToHashTarget } from '../../shared/core/motion.js';
import { formatDate, relTime } from '../../shared/core/format.js';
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
  DYNAMIC_SHARE_ITEMS,
  handleDynamicShareAction,
  shortDynamicId,
} from '../../shared/core/yukilog-share.js';
import { parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { toast } from '../../shared/components/toast.js';
import { openSubscribeModal } from '../components/subscribe-loader.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./dynamics.css', import.meta.url));
const commentMediaSheet = await loadStyleSheet(
  new URL('../../shared/components/comment-media.css', import.meta.url),
);

const BODY_COLLAPSE_HEIGHT = 260;
const BODY_COLLAPSE_TOLERANCE = 36;

export class YukilogPageDynamics extends YukilogElement {
  static styles = [sheet, commentMediaSheet];
  static observedAttributes = ['focus'];

  #site = null;
  #items = [];
  #total = 0;
  #page = 1;
  #totalPages = 1;
  #loading = true;
  #shellMounted = false;
  #revealed = isReducedMotion();
  #feedEntered = false;
  #commentsEntered = false;
  #pendingFocusHighlightId = '';
  #focusHighlightTimer = 0;

  #selectedId = '';
  #commentsCache = new Map();
  #commentsLoading = false;
  #likedIds = new Set();
  #expandedIds = new Set();
  #proseResizeObserver = null;
  #collapseTimers = new Map();

  #mobileDrawerOpen = false;
  #composerExpanded = false;
  #replyTo = null;
  #draft = { display_name: '', email: '', website: '', content: '' };
  #submitting = false;
  #imagePicker = new CommentImagePicker();
  #composerAbort = null;
  #viewer = null;
  #identityTouched = false;
  #localBlobUrls = [];
  #pendingCommentAnchorId = '';
  #commentAnchorTimer = 0;

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.#syncHead();
    this.#syncCommentPreview();
    if (!this.#loading && this.#items.length) {
      this.#renderFeed();
      this.#renderCommentPane();
    }
  }

  onConnect() {
    const queryPage = Number(parseQuery().get('page'));
    if (Number.isInteger(queryPage) && queryPage > 1) {
      this.#page = queryPage;
    }

    const savedIdentity = loadVisitorIdentity();
    this.#draft.display_name = savedIdentity.display_name;
    this.#draft.email = savedIdentity.email;
    this.#draft.website = savedIdentity.website;
    void this.#initViewerIdentity();

    window.addEventListener(
      'hashchange',
      () => {
        const commentId = this.#readCommentHashId();
        if (!commentId) return;
        if (!this.#focusCommentAnchor(commentId, { smooth: true, pulse: true, openMobileOnSmall: true })) {
          this.#pendingCommentAnchorId = commentId;
        }
      },
      { signal: this.signal },
    );

    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    void this.#load();
  }

  onDisconnect() {
    clearTimeout(this.#focusHighlightTimer);
    clearTimeout(this.#commentAnchorTimer);
    for (const timer of this.#collapseTimers.values()) clearTimeout(timer);
    this.#collapseTimers.clear();
    this.#proseResizeObserver?.disconnect();
    this.#proseResizeObserver = null;
    this.#composerAbort?.abort();
    this.#imagePicker.clear();
    this.#revokeLocalBlobUrls();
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
      this.#draft.display_name = viewer.displayName || this.#draft.display_name;
      this.#draft.email = viewer.email || '';
      this.#draft.website = viewer.website || '';
      this.#syncIdentityInputs();
    }
    this.#syncCommentPreview();
  }

  #syncIdentityInputs() {
    const form = this.$('#dyn-comment-form');
    if (!form) return;
    for (const key of ['display_name', 'email', 'website']) {
      const input = form.querySelector(`[data-cf="${key}"]`);
      if (input && input.value !== this.#draft[key]) {
        input.value = this.#draft[key];
      }
    }
  }

  #syncCommentPreview() {
    const preview = this.$('#dyn-compose-preview');
    if (!preview) return;
    preview.data = {
      displayName: this.#draft.display_name,
      email: this.#draft.email,
      website: this.#draft.website,
      isOwner: Boolean(this.#viewer?.isOwner),
      ownerAvatarUrl: this.#viewer?.avatarUrl || this.#site?.avatarUrl || '',
    };
  }

  #readCommentHashId() {
    const raw = (window.location.hash || '').replace(/^#/, '');
    if (!raw.startsWith('comment-')) return '';
    try {
      return decodeURIComponent(raw.slice('comment-'.length)).trim();
    } catch {
      return raw.slice('comment-'.length).trim();
    }
  }

  #focusCommentAnchor(commentId, { smooth = true, pulse = true, openMobileOnSmall = true } = {}) {
    if (!commentId) return false;
    const scrollHost = this.$('#cm-scroll-host');
    if (!scrollHost) return false;
    const el = scrollHost.querySelector(`#comment-${CSS.escape(commentId)}`);
    if (!el) return false;

    if (openMobileOnSmall && window.matchMedia('(max-width: 1023px), (max-height: 719px)').matches) {
      this.#mobileDrawerOpen = true;
      this.#syncMobileDrawerClass();
    }

    requestAnimationFrame(() => {
      if (!this.isConnected || !el.isConnected) return;
      el.scrollIntoView({
        behavior: smooth && !isReducedMotion() ? 'smooth' : 'instant',
        block: 'center',
      });
      if (pulse) {
        clearTimeout(this.#commentAnchorTimer);
        el.classList.remove('is-anchor-hit');
        void el.offsetWidth;
        el.classList.add('is-anchor-hit');
        this.#commentAnchorTimer = setTimeout(() => {
          el.classList.remove('is-anchor-hit');
        }, 2400);
      }
    });
    return true;
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name !== 'focus' || !this.isConnected || oldVal === newVal) return;
    const focusKey = (newVal || '').trim();
    if (!focusKey) return;
    this.#pendingCommentAnchorId = this.#readCommentHashId();
    const localMatch = this.#findItemByKey(focusKey);
    if (localMatch) {
      this.#setBodyExpanded(localMatch.id, true, { instant: true });
      void this.#selectDynamic(localMatch.id);
      this.#scrollToFocusedCard(localMatch.id, { smooth: true, highlight: true });
      return;
    }
    void this.#load(focusKey);
  }

  #findItemByKey(rawKey) {
    const key = String(rawKey || '').trim().toLowerCase();
    if (!key) return null;
    return (
      this.#items.find(
        (d) =>
          String(d.id || '').toLowerCase() === key ||
          shortDynamicId(d) === key ||
          String(d.id || '').toLowerCase().startsWith(key),
      ) || null
    );
  }

  #pulseFocusedCard(id) {
    if (!id || isReducedMotion()) return;
    const card = this.$(`#dynamic-${CSS.escape(id)}`);
    if (!card) return;
    clearTimeout(this.#focusHighlightTimer);
    card.classList.remove('is-focus-highlight');
    void card.offsetWidth;
    card.classList.add('is-focus-highlight');
    this.#focusHighlightTimer = setTimeout(() => {
      card.classList.remove('is-focus-highlight');
    }, 1600);
  }

  #scrollToFocusedCard(id, { smooth = false, highlight = true } = {}) {
    if (!id) return;
    requestAnimationFrame(() => {
      if (!this.isConnected) return;
      const card = this.$(`#dynamic-${CSS.escape(id)}`);
      if (!card) return;
      card.scrollIntoView({
        behavior: smooth && !isReducedMotion() ? 'smooth' : 'instant',
        block: 'center',
      });
      if (highlight) {
        if (this.#revealed) {
          this.#pulseFocusedCard(id);
        } else {
          this.#pendingFocusHighlightId = id;
        }
      }
    });
  }

  /** 首进斜切揭示后的双栏工作台分幕入场：刊头揭幕 → 左动态流渐次浮起 + 右评论台对向滑入。 */
  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance();

    const commentPane = this.$('.comment-pane');
    if (commentPane && !commentPane.classList.contains('is-mobile-open') && getComputedStyle(commentPane).display !== 'none') {
      animateEntrance([commentPane], {
        dx: 34,
        dy: 6,
        duration: 560,
        delayBase: 130,
        scale: 0.985,
      });
    }

    if (!this.#loading && this.#items.length) {
      this.#playFeedEntrance(true);
    }

    const cmItems = this.$$('.cm-list > .cm-item');
    if (cmItems.length && !this.#commentsEntered) {
      this.#commentsEntered = true;
      animateEntrance(cmItems.slice(0, 8), { dx: 12, dy: 10, stagger: 34, duration: 420, delayBase: 250, scale: 0.99 });
    }

    if (this.#pendingFocusHighlightId) {
      const pendingId = this.#pendingFocusHighlightId;
      this.#pendingFocusHighlightId = '';
      setTimeout(() => {
        if (this.isConnected) this.#pulseFocusedCard(pendingId);
      }, 360);
    }
  }

  #playFeedEntrance(isInitial = false) {
    const cards = this.$$('.moment-card').slice(0, 6);
    if (!cards.length) return;
    if (isInitial) {
      this.#feedEntered = true;
      animateEntrance(cards, {
        dx: -18,
        dy: 24,
        stagger: 62,
        duration: 520,
        delayBase: 90,
        maxStagger: 300,
        scale: 0.975,
      });
      return;
    }
    animateStagger(cards, { dx: 0, dy: 20, stagger: 42, duration: 400, delayBase: 0, scale: 0.985 });
  }

  #syncHead() {
    const pageEl = this.$('.inner-page');
    const head = this.$('yukilog-page-head');
    const stat = this.$('#dyn-total-stat');
    const bg = this.#site?.mastheadUrl || '';
    if (pageEl) pageEl.classList.toggle('no-head-bg', !bg);
    if (head) head.setAttribute('bg', bg);
    if (stat) stat.textContent = PUBLIC_COPY.dynamics.totalStat(this.#total);
  }

  async #load(explicitFocus = null) {
    this.#loading = true;
    this.#pendingCommentAnchorId = this.#readCommentHashId();
    this.#renderFeed();
    const hashId = window.location.hash.startsWith('#dynamic-')
      ? decodeURIComponent(window.location.hash.slice('#dynamic-'.length))
      : '';
    const focusKey = (explicitFocus ?? (this.getAttribute('focus') || hashId)).trim();
    try {
      const res = await publicApi.dynamics({
        page: this.#page,
        pageSize: 12,
        focus: focusKey,
      });
      this.#items = res.items || [];
      this.#total = res.total ?? this.#items.length;
      this.#page = Math.max(1, res.page || this.#page);
      this.#totalPages = Math.max(1, res.totalPages || 1);
      this.#loading = false;
      this.#syncHead();

      const matched =
        (res.focusId && this.#items.find((d) => d.id === res.focusId)) ||
        (focusKey ? this.#findItemByKey(focusKey) : null);
      const targetId = matched ? matched.id : (this.#items[0]?.id || '');

      if (matched) {
        this.#expandedIds.add(matched.id);
      }

      this.#selectedId = targetId;
      this.#renderFeed(true);
      this.#renderCommentPane();
      notifyBootPageReady();

      if (targetId) {
        await this.#loadSelectedMetaAndComments(targetId);
      }
      if (matched) {
        const hl = parseQuery().get('hl') || '';
        this.#scrollToFocusedCard(matched.id, {
          smooth: Boolean(explicitFocus),
          highlight: !hl,
        });
        if (!this.getAttribute('focus') && hashId) {
          scrollToHashTarget(this.root);
        }
        if (hl) {
          const card = this.$(`#dynamic-${CSS.escape(matched.id)}`);
          const proseEl = card?.querySelector('yukilog-prose');
          const applyHit = () => {
            const foundInProse = proseEl?.root
              ? scrollAndHighlightInRoot(proseEl.root, hl, { scroll: true })
              : false;
            if (!foundInProse && card) {
              scrollAndHighlightInRoot(card, hl, { scroll: true });
            }
          };
          if (proseEl) {
            proseEl.addEventListener('prose-ready', applyHit, { once: true, signal: this.signal });
            setTimeout(applyHit, 180);
          } else {
            applyHit();
          }
        }
      }
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
      this.#loading = false;
      this.#renderFeed();
      notifyBootPageReady();
    }
  }

  #syncSelectionClasses() {
    for (const card of this.$$('.moment-card[data-select]')) {
      const active = card.dataset.select === this.#selectedId;
      card.classList.toggle('is-selected', active);
      const cmBtn = card.querySelector('[data-open-cm]');
      if (cmBtn) cmBtn.classList.toggle('is-active', active);
    }
  }

  #syncLikeButton(id, count, liked) {
    const btn = this.$(`[data-like="${CSS.escape(id)}"]`);
    if (!btn) return;
    btn.classList.toggle('is-liked', liked);
    btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
    const span = btn.querySelector('span');
    if (span) span.textContent = String(count);
  }

  #syncMobileDrawerClass() {
    this.$('.drawer-backdrop')?.classList.toggle('is-open', this.#mobileDrawerOpen);
    this.$('.comment-pane')?.classList.toggle('is-mobile-open', this.#mobileDrawerOpen);
  }

  async #selectDynamic(id, { openMobile = false, focusInput = false } = {}) {
    if (!id) return;
    const changed = this.#selectedId !== id;
    this.#selectedId = id;
    if (changed) {
      this.#replyTo = null;
      this.#syncSelectionClasses();
    }
    if (openMobile) {
      this.#mobileDrawerOpen = true;
      this.#syncMobileDrawerClass();
    }

    if (changed || !this.#commentsCache.has(id)) {
      await this.#loadSelectedMetaAndComments(id, changed);
    }

    if (focusInput) {
      this.#composerExpanded = true;
      this.#renderComposer();
      requestAnimationFrame(() => this.$('#cm-textarea')?.focus());
    }
  }

  async #loadSelectedMetaAndComments(id, animate = false) {
    void publicApi.getDynamicMetrics(id).then((m) => {
      if (m.liked) this.#likedIds.add(id);
      else this.#likedIds.delete(id);
      const item = this.#items.find((d) => d.id === id);
      if (item) item.likes = m.like_count;
      this.#syncLikeButton(id, m.like_count, m.liked);
    }).catch(() => {});

    if (!this.#commentsCache.has(id)) {
      this.#commentsLoading = true;
      this.#renderCommentPane();
      try {
        const res = await publicApi.dynamicComments(id);
        this.#commentsCache.set(id, res.items || []);
      } catch (err) {
        toast.error(err?.message || COMMON_COPY.status.unknownError);
      } finally {
        this.#commentsLoading = false;
        if (this.#selectedId === id) {
          this.#renderCommentPane(true);
        }
      }
    } else {
      this.#renderCommentPane(animate);
    }
  }

  async #toggleLike(id, event) {
    event?.stopPropagation();
    const alreadyLiked = this.#likedIds.has(id);
    try {
      const m = alreadyLiked ? await publicApi.unlikeDynamic(id) : await publicApi.likeDynamic(id);
      if (m.liked) this.#likedIds.add(id);
      else this.#likedIds.delete(id);
      const item = this.#items.find((d) => d.id === id);
      if (item) item.likes = m.like_count;
      this.#syncLikeButton(id, m.like_count, m.liked);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  async #submitComment(event) {
    event?.preventDefault();
    if (!this.#selectedId || this.#submitting) return;
    const files = [...this.#imagePicker.files];
    const submittedName = this.#draft.display_name.trim();
    const submittedEmail = this.#draft.email.trim();
    const submittedWebsite = this.#draft.website.trim();
    const submittedContent = this.#draft.content.trim();
    const submittedReplyTo = this.#replyTo ? { ...this.#replyTo } : null;

    if (!submittedName) {
      this.#composerExpanded = true;
      this.#renderComposer();
      requestAnimationFrame(() => this.$('[data-cf="display_name"]')?.focus());
      return toast.error(PUBLIC_COPY.dynamics.nameRequired);
    }
    if (!submittedContent && !files.length) {
      return toast.error(PUBLIC_COPY.dynamics.contentRequired);
    }

    this.#submitting = true;
    this.#renderComposer();
    const targetId = this.#selectedId;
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
      const submitted = await publicApi.createDynamicComment(targetId, body);
      if (!submitted?.is_owner && !this.#viewer?.isOwner) {
        saveVisitorIdentity({
          display_name: submittedName,
          email: submittedEmail,
          website: submittedWebsite,
        });
      }
      this.#draft.content = '';
      this.#imagePicker.clear();
      this.#replyTo = null;
      this.#composerExpanded = false;
      if (submitted?.status === 'visible') {
        try {
          const refreshed = await publicApi.dynamicComments(targetId);
          const items = refreshed.items || [];
          this.#commentsCache.set(targetId, items);
          const dyn = this.#items.find((d) => d.id === targetId);
          if (dyn) dyn.commentCount = items.length;
          const btnSpan = this.$(`[data-open-cm="${CSS.escape(targetId)}"] span`);
          if (btnSpan) btnSpan.textContent = PUBLIC_COPY.dynamics.commentsToggle(items.length);
          if (this.#selectedId === targetId) {
            this.#renderCommentPane(false, { scrollToCommentId: submitted?.id ? String(submitted.id) : '' });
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
        const prevList = this.#commentsCache.get(targetId) || [];
        this.#commentsCache.set(targetId, [...prevList, localComment]);
        if (this.#selectedId === targetId) {
          this.#renderCommentPane(false, { scrollToCommentId: localId });
        }
        toast.success(PUBLIC_COPY.comments.submitted);
      }
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      this.#renderComposer();
    }
  }

  /** 测量单条动态正文真实自然高度：仅对超限较明显的长文启用折叠与「展开全文」按钮。 */
  #measureProseWrap(wrap, proseEl) {
    if (!wrap || !proseEl) return;
    const naturalHeight = proseEl.offsetHeight || proseEl.scrollHeight || 0;
    const collapsible = naturalHeight > BODY_COLLAPSE_HEIGHT + BODY_COLLAPSE_TOLERANCE;
    wrap.classList.toggle('is-collapsible', collapsible);
  }

  #setBodyExpanded(id, nextExpanded, { instant = false } = {}) {
    if (!id) return;
    const escaped = CSS.escape(id);
    const wrap = this.$(`[data-prose-wrap="${escaped}"]`);
    const clip = this.$(`[data-prose-clip="${escaped}"]`);
    const proseEl = wrap?.querySelector('yukilog-prose');
    const btn = wrap?.querySelector(`[data-toggle-body="${escaped}"]`);
    const labelEl = btn?.querySelector('[data-expand-label]');
    const c = PUBLIC_COPY.dynamics;

    if (nextExpanded) this.#expandedIds.add(id);
    else this.#expandedIds.delete(id);

    if (!wrap || !clip) return;
    if (btn) btn.setAttribute('aria-expanded', nextExpanded ? 'true' : 'false');
    if (labelEl) labelEl.textContent = nextExpanded ? c.collapseBody : c.expandBody;

    const prevTimer = this.#collapseTimers.get(id);
    if (prevTimer) {
      clearTimeout(prevTimer);
      this.#collapseTimers.delete(id);
    }

    if (instant || isReducedMotion() || !proseEl) {
      wrap.classList.remove('is-animating');
      wrap.classList.toggle('is-expanded', nextExpanded);
      clip.style.maxHeight = '';
      return;
    }

    const finish = () => {
      const t = this.#collapseTimers.get(id);
      if (t) {
        clearTimeout(t);
        this.#collapseTimers.delete(id);
      }
      wrap.classList.remove('is-animating');
      clip.style.maxHeight = '';
    };

    const currentHeight = clip.offsetHeight;
    wrap.classList.add('is-animating');
    clip.style.maxHeight = `${currentHeight}px`;
    void clip.offsetHeight;

    if (nextExpanded) {
      wrap.classList.add('is-expanded');
      const targetHeight = Math.max(BODY_COLLAPSE_HEIGHT, proseEl.offsetHeight || proseEl.scrollHeight || currentHeight);
      clip.style.maxHeight = `${targetHeight}px`;
    } else {
      wrap.classList.remove('is-expanded');
      clip.style.maxHeight = `${BODY_COLLAPSE_HEIGHT}px`;
      const feedPane = this.$('#feed-pane');
      const card = this.$(`#dynamic-${escaped}`);
      if (feedPane && card) {
        const paneRect = feedPane.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        if (cardRect.top < paneRect.top) {
          card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    }

    clip.addEventListener('transitionend', (ev) => {
      if (ev.target === clip && ev.propertyName === 'max-height') finish();
    }, { once: true });
    this.#collapseTimers.set(id, setTimeout(finish, 360));
  }

  /** 仅在首屏加载或翻页时渲染左栏动态流，切换选中或点赞绝不碰左栏 DOM。 */
  #renderFeed(allowAnimate = false) {
    const host = this.$('#feed-pane');
    if (!host) return;
    this.#proseResizeObserver?.disconnect();
    this.#proseResizeObserver = null;
    for (const timer of this.#collapseTimers.values()) clearTimeout(timer);
    this.#collapseTimers.clear();

    const c = PUBLIC_COPY.dynamics;
    const author = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    const avatar = this.#site?.avatarUrl || '';

    renderInto(
      host,
      this.#loading
        ? html`<yukilog-skeleton lines="6" height="32"></yukilog-skeleton>`
        : this.#items.length
          ? html`
              <div class="moment-list">
                ${this.#items.map((item) => {
                  const count = item.mediaUrls?.length || 0;
                  const gridCls = count === 1 ? 'count-1' : count === 2 ? 'count-2' : count === 4 ? 'count-4' : '';
                  const isSelected = this.#selectedId === item.id;
                  const isLiked = this.#likedIds.has(item.id);
                  const isExpanded = this.#expandedIds.has(item.id);
                  return html`
                    <article class="moment-card ${isSelected ? 'is-selected' : ''}" id="dynamic-${item.id}" data-select="${item.id}">
                      <header class="moment-head">
                        ${avatar
                          ? html`<img class="moment-avatar" src="${avatar}" alt="${author}">`
                          : html`<span class="moment-avatar">${author.slice(0, 1)}</span>`}
                        <div class="moment-who">
                          <span class="moment-author">${author}</span>
                          <time data-tip="${formatDate(item.createdAt, { withTime: true })}">${relTime(item.createdAt)}</time>
                        </div>
                        ${item.mood ? html`<span class="mood-pill">${item.mood}</span>` : ''}
                      </header>

                      <div class="moment-prose-wrap ${isExpanded ? 'is-expanded' : ''}" data-prose-wrap="${item.id}">
                        <div class="moment-prose" data-prose-clip="${item.id}">
                          <yukilog-prose data-dyn-prose="${item.id}"></yukilog-prose>
                        </div>
                        <div class="moment-expand-bar">
                          <yukilog-button
                            class="moment-expand-btn"
                            tone="secondary"
                            size="sm"
                            pill
                            data-toggle-body="${item.id}"
                            aria-expanded="${isExpanded ? 'true' : 'false'}"
                          >
                            <span data-expand-label>${isExpanded ? c.collapseBody : c.expandBody}</span>
                            <yukilog-icon class="expand-chevron" name="chevron-down" size="13"></yukilog-icon>
                          </yukilog-button>
                        </div>
                      </div>

                      ${count
                        ? html`
                            <div class="m-grid ${gridCls}">
                              ${item.mediaUrls.map((url, idx) => html`
                                <img
                                  src="${item.mediaCardUrls?.[idx] || url}"
                                  data-dyn="${item.id}"
                                  data-idx="${idx}"
                                  alt=""
                                  loading="lazy"
                                >
                              `)}
                            </div>
                          `
                        : ''}

                      <div class="m-actions">
                        <button type="button" class="act-pill is-like ${isLiked ? 'is-liked' : ''}" data-like="${item.id}" aria-pressed="${isLiked ? 'true' : 'false'}">
                          <yukilog-icon name="heart" size="14"></yukilog-icon>
                          <span>${item.likes}</span>
                        </button>
                        <button type="button" class="act-pill ${isSelected ? 'is-active' : ''}" data-open-cm="${item.id}">
                          <yukilog-icon name="comment" size="14"></yukilog-icon>
                          <span>${c.commentsToggle(item.commentCount)}</span>
                        </button>
                        <yukilog-action-menu
                          class="share-menu"
                          variant="pill"
                          align="right"
                          icon="share"
                          label="${COMMON_COPY.share.button}"
                          aria-label="${COMMON_COPY.share.ariaLabel}"
                          data-share="${item.id}"
                        ></yukilog-action-menu>
                      </div>
                    </article>
                  `;
                })}
              </div>

              ${this.#totalPages > 1
                ? html`
                    <div class="pager-wrap">
                      <yukilog-pager scope="dynamics" page="${this.#page}" total-pages="${this.#totalPages}"></yukilog-pager>
                    </div>
                  `
                : ''}
            `
          : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`,
    );

    const proseObserver = typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          for (const entry of entries) {
            const proseEl = entry.target;
            const wrap = proseEl.closest?.('.moment-prose-wrap');
            if (wrap) this.#measureProseWrap(wrap, proseEl);
          }
        })
      : null;
    this.#proseResizeObserver = proseObserver;

    for (const item of this.#items) {
      const prose = host.querySelector(`yukilog-prose[data-dyn-prose="${item.id}"]`);
      const wrap = host.querySelector(`[data-prose-wrap="${CSS.escape(item.id)}"]`);
      if (prose) {
        prose.contentHtml = item.contentHtml;
        if (wrap) {
          prose.addEventListener('prose-ready', () => this.#measureProseWrap(wrap, prose), { signal: this.signal });
          proseObserver?.observe(prose);
          requestAnimationFrame(() => this.#measureProseWrap(wrap, prose));
        }
      }
    }

    for (const btn of host.querySelectorAll('[data-toggle-body]')) {
      btn.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          const id = btn.dataset.toggleBody;
          if (!id) return;
          this.#setBodyExpanded(id, !this.#expandedIds.has(id));
        },
        { signal: this.signal },
      );
    }

    for (const card of host.querySelectorAll('.moment-card[data-select]')) {
      card.addEventListener('click', (e) => {
        if (e.target.closest('img[data-dyn], button, a, yukilog-button, yukilog-action-menu')) return;
        void this.#selectDynamic(card.dataset.select);
      }, { signal: this.signal });
    }

    for (const menu of host.querySelectorAll('yukilog-action-menu[data-share]')) {
      menu.items = DYNAMIC_SHARE_ITEMS;
      menu.addEventListener(
        'select',
        async (e) => {
          const dyn = this.#items.find((d) => d.id === menu.dataset.share);
          if (!dyn) return;
          menu.setAttribute('busy', '');
          try {
            await handleDynamicShareAction(e.detail?.id, {
              dynamic: dyn,
              site: this.#site,
              onToast: (msg, kind) =>
                kind === 'success'
                  ? toast.success(msg)
                  : kind === 'error'
                    ? toast.error(msg)
                    : toast.info(msg),
            });
          } finally {
            menu.removeAttribute('busy');
          }
        },
        { signal: this.signal },
      );
    }

    for (const img of host.querySelectorAll('.m-grid img')) {
      img.addEventListener('click', (e) => {
        e.stopPropagation();
        const dyn = this.#items.find((d) => d.id === img.dataset.dyn);
        if (!dyn) return;
        openImageViewer(dyn.mediaUrls, Number(img.dataset.idx));
      }, { signal: this.signal });
    }

    for (const btn of host.querySelectorAll('[data-like]')) {
      btn.addEventListener('click', (e) => void this.#toggleLike(btn.dataset.like, e), { signal: this.signal });
    }

    for (const btn of host.querySelectorAll('[data-open-cm]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.#selectDynamic(btn.dataset.openCm, { openMobile: true, focusInput: true });
      }, { signal: this.signal });
    }

    host.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#page = e.detail.page;
      this.#expandedIds.clear();
      this.#pendingCommentAnchorId = '';
      if (this.hasAttribute('focus')) this.removeAttribute('focus');
      const nextUrl = this.#page > 1 ? `/dynamics?page=${this.#page}` : '/dynamics';
      window.history.replaceState(window.history.state, '', nextUrl);
      host.scrollTop = 0;
      void this.#load('');
    }, { signal: this.signal });

    if (allowAnimate && !this.#loading && this.#items.length && this.#revealed) {
      this.#playFeedEntrance(!this.#feedEntered);
    }
  }

  /** 局部更新右栏评论数、楼中楼评论树与输入框。 */
  #renderCommentPane(animate = false, { scrollToCommentId = '' } = {}) {
    const selected = this.#items.find((d) => d.id === this.#selectedId) || null;
    const comments = selected ? (this.#commentsCache.get(selected.id) || []) : [];
    const c = PUBLIC_COPY.dynamics;
    const cmCopy = PUBLIC_COPY.comments;
    const ownerAvatarUrl = this.#site?.avatarUrl || '';

    const countEl = this.$('#cm-pane-count');
    if (countEl) {
      countEl.textContent = cmCopy.count(selected ? (comments.length || selected.commentCount) : 0);
    }

    const scrollHost = this.$('#cm-scroll-host');
    if (scrollHost) {
      renderInto(
        scrollHost,
        !selected
          ? html`<div class="cm-empty"><span>${c.selectToViewComments}</span></div>`
          : this.#commentsLoading
            ? html`<yukilog-skeleton lines="4" height="22"></yukilog-skeleton>`
            : !comments.length
              ? html`
                  <div class="cm-empty">
                    <yukilog-icon name="comment" size="26"></yukilog-icon>
                    <span>${c.emptyComments}</span>
                  </div>
                `
              : this.#buildCommentTreeHtml(comments),
      );

      const byId = new Map(comments.map((cm) => [String(cm.id), cm]));
      for (const avatarEl of scrollHost.querySelectorAll('yukilog-avatar[data-cm-avatar]')) {
        const cm = byId.get(avatarEl.dataset.cmAvatar);
        if (cm) {
          avatarEl.urls = buildCommentAvatarChain(cm, { ownerAvatarUrl });
        }
      }
      for (const imgEl of scrollHost.querySelectorAll('yukilog-comment-images[data-cm-imgs]')) {
        const cm = byId.get(imgEl.dataset.cmImgs);
        if (cm?.images?.length) {
          imgEl.images = cm.images;
        }
      }

      for (const btn of scrollHost.querySelectorAll('[data-reply-root]')) {
        btn.addEventListener('click', () => {
          this.#replyTo = {
            rootId: btn.dataset.replyRoot,
            targetId: btn.dataset.replyTarget,
            name: btn.dataset.rname,
          };
          this.#composerExpanded = true;
          this.#renderComposer();
          requestAnimationFrame(() => {
            const ta = this.$('#cm-textarea');
            if (ta) {
              ta.focus();
              ta.selectionStart = ta.selectionEnd = ta.value.length;
            }
          });
        }, { signal: this.signal });
      }

      const targetAnchorId = scrollToCommentId || (!this.#commentsLoading ? this.#pendingCommentAnchorId : '');
      const anchored = targetAnchorId
        ? this.#focusCommentAnchor(targetAnchorId, {
            smooth: Boolean(scrollToCommentId),
            pulse: true,
            openMobileOnSmall: !scrollToCommentId,
          })
        : false;
      if (anchored && !scrollToCommentId) {
        this.#pendingCommentAnchorId = '';
      } else if (!anchored) {
        scrollHost.scrollTop = 0;
      }

      if (animate && !this.#commentsLoading && comments.length && this.#revealed) {
        this.#commentsEntered = true;
        animateStagger(scrollHost.querySelectorAll('.cm-list > .cm-item'), { direction: 0, stagger: 28, distance: 12 });
      }
    }

    this.#renderComposer();
  }

  #buildCommentTreeHtml(comments) {
    const roots = comments.filter((cm) => !cm.parentId);
    const childrenByParent = new Map();
    for (const cm of comments) {
      if (!cm.parentId) continue;
      const list = childrenByParent.get(cm.parentId) || [];
      list.push(cm);
      childrenByParent.set(cm.parentId, list);
    }

    const cmCopy = PUBLIC_COPY.comments;
    const renderRow = (cm, rootId, isChild) => {
      const isOwner = Boolean(cm.isOwner);
      const host = hostOfUrl(cm.website);
      return html`
        <div class="cm-row">
          <yukilog-avatar
            class="cm-avatar"
            size="${isChild ? 'xs' : 'sm'}"
            name="${cm.displayName}"
            data-cm-avatar="${cm.id}"
          ></yukilog-avatar>
          <div class="cm-main">
            <div class="cm-head">
              ${cm.website
                ? html`<a class="cm-name" href="${cm.website}" target="_blank" rel="ugc nofollow noopener noreferrer">${cm.displayName}</a>`
                : html`<span class="cm-name">${cm.displayName}</span>`}
              ${isOwner ? html`<yukilog-badge size="xs" tone="secondary">${PUBLIC_COPY.articles.ownerBadge}</yukilog-badge>` : ''}
              ${cm.replyToName ? html`<yukilog-badge size="xs" tone="primary">${cmCopy.replyToBadge(cm.replyToName)}</yukilog-badge>` : ''}
              ${cm.isPendingLocal ? html`<yukilog-badge size="xs" tone="warn">${cmCopy.pendingLocalBadge}</yukilog-badge>` : ''}
              <time data-tip="${formatDate(cm.createdAt, { withTime: true })}">${relTime(cm.createdAt)}</time>
              ${!cm.isPendingLocal
                ? html`<yukilog-button
                    size="xs"
                    tone="ghost"
                    pill
                    class="cm-reply-btn"
                    data-reply-root="${rootId}"
                    data-reply-target="${cm.id}"
                    data-rname="${cm.displayName}"
                  >${cmCopy.reply}</yukilog-button>`
                : ''}
            </div>
            ${cm.website || cm.email
              ? html`
                  <div class="cm-meta">
                    ${cm.website
                      ? html`
                          <a class="cm-meta-item is-link" href="${cm.website}" target="_blank" rel="ugc nofollow noopener noreferrer">
                            <yukilog-icon name="globe" size="11"></yukilog-icon>
                            <span>${host || cm.website}</span>
                          </a>
                        `
                      : ''}
                    ${cm.email
                      ? html`
                          <span class="cm-meta-item">
                            <yukilog-icon name="mail" size="11"></yukilog-icon>
                            <span>${cm.email}</span>
                          </span>
                        `
                      : ''}
                  </div>
                `
              : ''}
            ${cm.contentHtml ? html`<p class="cm-text">${rawHtml(cm.contentHtml)}</p>` : ''}
            ${cm.images?.length
              ? html`<yukilog-comment-images compact alt="${cmCopy.imageAlt}" data-cm-imgs="${cm.id}"></yukilog-comment-images>`
              : ''}
          </div>
        </div>
      `;
    };

    return html`
      <ol class="cm-list">
        ${roots.map((root) => {
          const replies = childrenByParent.get(root.id) || [];
          return html`
            <li class="cm-item ${root.isPendingLocal ? 'is-pending-local' : ''}" id="comment-${root.id}">
              ${renderRow(root, root.id, false)}
              ${replies.length
                ? html`
                    <ol class="cm-children">
                      ${replies.map(
                        (child) => html`
                          <li class="cm-child-item ${child.isPendingLocal ? 'is-pending-local' : ''}" id="comment-${child.id}">
                            ${renderRow(child, root.id, true)}
                          </li>
                        `,
                      )}
                    </ol>
                  `
                : ''}
            </li>
          `;
        })}
      </ol>
    `;
  }

  #hasDraftContent() {
    return Boolean(this.#draft.content.trim()) || this.#imagePicker.hasPending;
  }

  #renderComposer() {
    const host = this.$('#cm-composer-host');
    if (!host) return;
    this.#composerAbort?.abort();
    const selected = this.#items.find((d) => d.id === this.#selectedId) || null;
    if (!selected) {
      host.replaceChildren();
      return;
    }
    this.#composerAbort = new AbortController();
    const cSignal = this.#composerAbort.signal;
    const c = PUBLIC_COPY.dynamics;
    const cmCopy = PUBLIC_COPY.comments;
    const expanded = this.#composerExpanded || Boolean(this.#replyTo) || this.#imagePicker.hasPending;

    renderInto(
      host,
      html`
        <form class="composer ${expanded ? 'is-expanded' : ''}" id="dyn-comment-form">
          ${this.#replyTo
            ? html`
                <div class="reply-bar">
                  <span>${cmCopy.replyingTo(this.#replyTo.name)}</span>
                  <yukilog-button size="xs" tone="ghost" pill data-act="cancel-reply">${c.cancelReplyShort}</yukilog-button>
                </div>
              `
            : ''}
          <div class="composer-drawer composer-drawer-top">
            <div class="composer-drawer-inner">
              <div class="composer-meta">
                <input data-cf="display_name" placeholder="${c.fieldNameShort}" required value="${this.#draft.display_name}">
                <input type="email" data-cf="email" placeholder="${c.fieldEmailShort}" value="${this.#draft.email}">
                <input type="url" data-cf="website" placeholder="${c.fieldWebsiteShort}" value="${this.#draft.website}">
              </div>
              <yukilog-comment-preview class="composer-preview" id="dyn-compose-preview"></yukilog-comment-preview>
            </div>
          </div>
          <div class="cm-attach-strip" id="dyn-cm-attach-strip"></div>
          <div class="composer-row">
            <input
              type="file"
              id="dyn-cm-file-input"
              class="cm-file-input"
              accept="${COMMENT_IMAGE_ACCEPT}"
              multiple
            >
            <button
              type="button"
              class="cm-attach-trigger dyn-attach-btn"
              id="dyn-cm-attach-btn"
              data-tip="${cmCopy.addImageTip}"
              data-tip-align="start"
              aria-label="${cmCopy.addImageTip}"
            >
              <yukilog-icon name="media" size="15"></yukilog-icon>
              <span class="cm-attach-count" id="dyn-cm-attach-count"></span>
            </button>
            <textarea
              id="cm-textarea"
              rows="1"
              data-cf="content"
              placeholder="${this.#replyTo ? c.replyPlaceholder(this.#replyTo.name) : c.commentPlaceholder}"
            >${this.#draft.content}</textarea>
            <yukilog-button type="submit" size="md" tone="ink" pill class="send-btn" ${this.#submitting ? 'loading' : ''}>${this.#submitting ? cmCopy.submitting : c.sendButton}</yukilog-button>
          </div>
          <div class="composer-drawer composer-drawer-bottom">
            <div class="composer-drawer-inner">
              <p class="composer-hint">${c.composerHint}</p>
            </div>
          </div>
        </form>
      `,
    );

    const form = host.querySelector('#dyn-comment-form');
    if (!form) return;

    const setExpanded = (next) => {
      this.#composerExpanded = next;
      form.classList.toggle('is-expanded', next || Boolean(this.#replyTo) || this.#imagePicker.hasPending);
    };

    form.querySelector('[data-act="cancel-reply"]')?.addEventListener('click', () => {
      this.#replyTo = null;
      if (!this.#hasDraftContent()) this.#composerExpanded = false;
      this.#renderComposer();
    }, { signal: cSignal });

    // 聚焦任意输入框丝滑展开（只切 class，绝不销毁 DOM 导致丢焦点！）
    form.addEventListener('focusin', () => {
      setExpanded(true);
    }, { signal: cSignal });

    // 焦点真正离开整个表单且无正文/附图时平滑收起
    form.addEventListener('focusout', (e) => {
      if (e.relatedTarget && form.contains(e.relatedTarget)) return;
      requestAnimationFrame(() => {
        if (!form.isConnected) return;
        const active = this.root.activeElement;
        if (active && form.contains(active)) return;
        if (!this.#replyTo && !this.#hasDraftContent()) {
          setExpanded(false);
        }
      });
    }, { signal: cSignal });

    const textarea = form.querySelector('#cm-textarea');
    textarea?.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void this.#submitComment();
      }
    }, { signal: cSignal });

    this.#imagePicker.bind({
      form,
      textarea,
      pickBtn: form.querySelector('#dyn-cm-attach-btn'),
      countEl: form.querySelector('#dyn-cm-attach-count'),
      fileInput: form.querySelector('#dyn-cm-file-input'),
      stripHost: form.querySelector('#dyn-cm-attach-strip'),
      signal: cSignal,
      onExpand: () => setExpanded(true),
      onToast: (level, msg) => toast[level]?.(msg),
      onChange: () => setExpanded(this.#composerExpanded || this.#imagePicker.hasPending),
    });

    for (const key of ['display_name', 'email', 'website', 'content']) {
      form.querySelector(`[data-cf="${key}"]`)?.addEventListener('input', (e) => {
        this.#draft[key] = e.target.value;
        if (key !== 'content') {
          this.#identityTouched = true;
          this.#syncCommentPreview();
        }
      }, { signal: cSignal });
    }
    this.#syncCommentPreview();
    form.addEventListener('submit', (e) => void this.#submitComment(e), { signal: cSignal });
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;

    const c = PUBLIC_COPY.dynamics;
    const cmCopy = PUBLIC_COPY.comments;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="inner-page ${bg ? '' : 'no-head-bg'} ${this.#revealed ? '' : 'is-staging'}">
        <yukilog-page-head kicker="YukiLog — Dynamics" title="${c.title}" lead="${c.lead}" bg="${bg}" compact ${this.#revealed ? '' : 'staged'}>
          <span slot="top-right" class="head-stat" id="dyn-total-stat">${c.totalStat(this.#total)}</span>
          <button slot="bottom-right" type="button" class="head-sub-btn" data-act="open-subscribe">
            <yukilog-icon name="bell" size="14"></yukilog-icon>
            <span>${c.subscribeButton}</span>
          </button>
        </yukilog-page-head>

        <div class="dyn-stage">
          <section class="feed-pane" id="feed-pane" aria-label="${c.timelineAria}"></section>

          <div class="drawer-backdrop" data-act="close-drawer"></div>

          <aside class="comment-pane" aria-label="${c.commentPaneAria}">
            <header class="comment-pane-head">
              <div class="pane-head-row">
                <h2 class="pane-title">${cmCopy.title}</h2>
                <span class="pane-count" id="cm-pane-count">${cmCopy.count(0)}</span>
                <button type="button" class="drawer-close" data-act="close-drawer" aria-label="${c.closeDrawerAria}">
                  <yukilog-icon name="close" size="16"></yukilog-icon>
                </button>
              </div>
            </header>

            <div class="comment-scroll" id="cm-scroll-host"></div>
            <div id="cm-composer-host"></div>
          </aside>
        </div>
      </main>
    `;
  }

  onRendered() {
    this.$('[data-act="open-subscribe"]')?.addEventListener('click', () => openSubscribeModal(), { signal: this.signal });
    for (const el of this.$$('[data-act="close-drawer"]')) {
      el.addEventListener('click', () => {
        this.#mobileDrawerOpen = false;
        this.#syncMobileDrawerClass();
      }, { signal: this.signal });
    }
    this.#syncHead();
    this.#renderFeed();
    this.#renderCommentPane();
  }
}

defineElement('yukilog-page-dynamics', YukilogPageDynamics);
