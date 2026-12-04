/**
 * 公开站动态页：<yukilog-page-dynamics>（方案 C：固定紧凑刊头 + 一屏 100dvh 双栏工作台）
 * - 左栏：独立滚动动态流（配图灯箱、双向心跳点赞、选中态高亮、翻页胶囊）；
 * - 右栏：天然常驻楼中楼评论互动面板（完整两级评论树、站长徽标、头像兜底、常驻底部回复输入框）；
 * - 支持从首页动态/站点脉搏带 #dynamic-xxx 锚点直达自动选中定位并展开右侧评论。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, rawHtml } from '../../shared/core/html.js';
import { animateStagger, scrollToHashTarget, syncPillThumb } from '../../shared/core/motion.js';
import { formatDate, formatMonthDay, relTime, textFromHtml, truncate } from '../../shared/core/format.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./dynamics.css', import.meta.url));

export class YukilogPageDynamics extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #total = 0;
  #page = 1;
  #totalPages = 1;
  #mood = '';
  #loading = true;

  #selectedId = '';
  #commentsCache = new Map(); // dynamicId -> CommentItem[]
  #commentsLoading = false;
  #likedIds = new Set();

  #mobileDrawerOpen = false;
  #composerExpanded = false;
  #replyTo = null; // { id, name }
  #draft = { display_name: '', email: '', website: '', content: '' };
  #submitting = false;
  #savedFeedScroll = 0;
  #savedCommentScroll = 0;

  updateNow() {
    const feed = this.$('.feed-pane');
    const cm = this.$('.comment-scroll');
    if (feed) this.#savedFeedScroll = feed.scrollTop;
    if (cm) this.#savedCommentScroll = cm.scrollTop;
    super.updateNow();
  }

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.requestRender();
  }

  onConnect() {
    void this.#load();
    window.addEventListener('resize', () => this.#syncMoodThumb(), { passive: true, signal: this.signal });
  }

  async #load() {
    this.#loading = true;
    this.requestRender();
    try {
      const res = await publicApi.dynamics({ page: this.#page, pageSize: 12 });
      this.#items = res.items || [];
      this.#total = res.total ?? this.#items.length;
      this.#totalPages = Math.max(1, res.totalPages || 1);

      // 若 URL 带 #dynamic-<id> 锚点，自动定位选中那条动态
      const hashId = window.location.hash.startsWith('#dynamic-')
        ? window.location.hash.slice('#dynamic-'.length)
        : '';
      const matched = hashId && this.#items.find((d) => d.id === hashId);
      const visible = this.#visibleItems();
      const targetId = matched ? matched.id : (visible[0]?.id || this.#items[0]?.id || '');

      this.#loading = false;
      this.requestRender();

      if (targetId) {
        await this.#selectDynamic(targetId, { openMobile: false });
      }
      if (matched) {
        scrollToHashTarget(this.root);
      }
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
      this.#loading = false;
      this.requestRender();
    }
  }

  #visibleItems() {
    if (!this.#mood) return this.#items;
    return this.#items.filter((d) => d.mood === this.#mood);
  }

  #allMoods() {
    const set = new Set();
    for (const d of this.#items) {
      if (d.mood) set.add(d.mood);
    }
    return [...set];
  }

  async #selectDynamic(id, { openMobile = false, focusInput = false } = {}) {
    if (!id) return;
    const changed = this.#selectedId !== id;
    this.#selectedId = id;
    if (changed) {
      this.#replyTo = null;
      this.#savedCommentScroll = 0;
    }
    if (openMobile) this.#mobileDrawerOpen = true;
    this.requestRender();

    // 同步当前动态的点赞状态（不阻塞评论加载）
    void publicApi.getDynamicMetrics(id).then((m) => {
      if (m.liked) this.#likedIds.add(id);
      else this.#likedIds.delete(id);
      const item = this.#items.find((d) => d.id === id);
      if (item) item.likes = m.like_count;
      this.requestRender();
    }).catch(() => {});

    if (!this.#commentsCache.has(id)) {
      this.#commentsLoading = true;
      this.requestRender();
      try {
        const res = await publicApi.dynamicComments(id);
        this.#commentsCache.set(id, res.items || []);
      } catch (err) {
        toast.error(err?.message || COMMON_COPY.status.unknownError);
      } finally {
        this.#commentsLoading = false;
        this.requestRender();
      }
    } else if (changed) {
      requestAnimationFrame(() => {
        animateStagger(this.$$('.cm-list > .cm-item'), { direction: 0, stagger: 28, distance: 12 });
      });
    }

    if (focusInput) {
      this.#composerExpanded = true;
      this.requestRender();
      requestAnimationFrame(() => this.$('#cm-textarea')?.focus());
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
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  async #submitComment(event) {
    event?.preventDefault();
    if (!this.#selectedId || this.#submitting) return;
    if (!this.#draft.display_name.trim()) {
      this.#composerExpanded = true;
      this.requestRender();
      requestAnimationFrame(() => this.$('[data-cf="display_name"]')?.focus());
      return toast.error('请先填写昵称');
    }
    if (!this.#draft.content.trim()) {
      return toast.error('请填写评论内容');
    }

    this.#submitting = true;
    this.requestRender();
    try {
      await publicApi.createDynamicComment(this.#selectedId, {
        parent_id: this.#replyTo?.id || null,
        display_name: this.#draft.display_name.trim(),
        email: this.#draft.email.trim() || null,
        website: this.#draft.website.trim() || null,
        content: this.#draft.content.trim(),
      });
      this.#draft.content = '';
      this.#replyTo = null;
      this.#composerExpanded = false;
      toast.success(PUBLIC_COPY.comments.submitted);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      this.requestRender();
    }
  }

  #syncMoodThumb() {
    syncPillThumb(this.$('.mood-tabs'), this.$('.mood-tabs button[aria-pressed="true"]'), 'dynamics:mood');
  }

  #renderCommentTree(comments, ownerName) {
    if (this.#commentsLoading) {
      return html`<yukilog-skeleton lines="4" height="22"></yukilog-skeleton>`;
    }
    if (!comments.length) {
      return html`
        <div class="cm-empty">
          <yukilog-icon name="comment" size="26"></yukilog-icon>
          <span>还没有回应，来写下第一句吧</span>
        </div>
      `;
    }

    const roots = comments.filter((cm) => !cm.parentId);
    const childrenByParent = new Map();
    for (const cm of comments) {
      if (!cm.parentId) continue;
      const list = childrenByParent.get(cm.parentId) || [];
      list.push(cm);
      childrenByParent.set(cm.parentId, list);
    }

    const renderRow = (cm, allowReply) => {
      const isOwner = ownerName && cm.displayName === ownerName;
      return html`
        <div class="cm-row">
          <span class="cm-avatar" style="background:${paletteFor(cm.displayName)}">
            ${cm.displayName.slice(0, 1)}
            ${cm.avatarUrl ? html`<img src="${cm.avatarUrl}" alt="" loading="lazy" data-fallback-img>` : ''}
          </span>
          <div class="cm-main">
            <div class="cm-head">
              ${cm.website
                ? html`<a class="cm-name" href="${cm.website}" target="_blank" rel="noopener noreferrer">${cm.displayName}</a>`
                : html`<span class="cm-name">${cm.displayName}</span>`}
              ${isOwner ? html`<span class="owner-badge">博主</span>` : ''}
              <time data-tip="${formatDate(cm.createdAt, { withTime: true })}">${relTime(cm.createdAt)}</time>
              ${allowReply
                ? html`<button type="button" class="cm-reply-btn" data-reply="${cm.id}" data-rname="${cm.displayName}">回复</button>`
                : ''}
            </div>
            <p class="cm-text">${rawHtml(cm.contentHtml)}</p>
          </div>
        </div>
      `;
    };

    return html`
      <ol class="cm-list">
        ${roots.map((root) => {
          const replies = childrenByParent.get(root.id) || [];
          return html`
            <li class="cm-item">
              ${renderRow(root, true)}
              ${replies.length
                ? html`
                    <ol class="cm-children">
                      ${replies.map((child) => html`<li>${renderRow(child, false)}</li>`)}
                    </ol>
                  `
                : ''}
            </li>
          `;
        })}
      </ol>
    `;
  }

  template() {
    const c = PUBLIC_COPY.dynamics;
    const cmCopy = PUBLIC_COPY.comments;
    const bg = this.#site?.mastheadUrl || '';
    const author = this.#site?.ownerName || '恋';
    const avatar = this.#site?.avatarUrl || '';
    const moods = this.#allMoods();
    const visible = this.#visibleItems();
    const selected = this.#items.find((d) => d.id === this.#selectedId) || visible[0] || null;
    const selectedComments = selected ? (this.#commentsCache.get(selected.id) || []) : [];

    return html`
      <main class="inner-page ${bg ? '' : 'no-head-bg'}">
        <yukilog-page-head kicker="YukiLog — Dynamics" title="${c.title}" lead="${c.lead}" bg="${bg}" compact>
          <span slot="top-right" class="head-stat">共 ${this.#total} 条动态</span>
          ${moods.length
            ? html`
                <div slot="bottom-right" class="mood-tabs" role="group" aria-label="按心情筛选">
                  <span class="yk-pill-thumb" aria-hidden="true"></span>
                  <button type="button" data-mood="" aria-pressed="${!this.#mood ? 'true' : 'false'}">全部</button>
                  ${moods.map(
                    (m) => html`<button type="button" data-mood="${m}" aria-pressed="${this.#mood === m ? 'true' : 'false'}">${m}</button>`,
                  )}
                </div>
              `
            : ''}
        </yukilog-page-head>

        <div class="dyn-stage">
          <section class="feed-pane" aria-label="动态时间线">
            ${this.#loading
              ? html`<yukilog-skeleton lines="6" height="32"></yukilog-skeleton>`
              : visible.length
                ? html`
                    <div class="moment-list">
                      ${visible.map((item) => {
                        const count = item.mediaUrls?.length || 0;
                        const gridCls = count === 1 ? 'count-1' : count === 2 ? 'count-2' : count === 4 ? 'count-4' : '';
                        const isSelected = selected?.id === item.id;
                        const isLiked = this.#likedIds.has(item.id);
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

                            <div class="moment-prose">
                              <yukilog-prose data-dyn-prose="${item.id}"></yukilog-prose>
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
                                <span>${item.commentCount > 0 ? `${item.commentCount} 条评论` : '写评论'}</span>
                              </button>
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
                : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}
          </section>

          <div class="drawer-backdrop ${this.#mobileDrawerOpen ? 'is-open' : ''}" data-act="close-drawer"></div>

          <aside class="comment-pane ${this.#mobileDrawerOpen ? 'is-mobile-open' : ''}" aria-label="动态评论区">
            <header class="comment-pane-head">
              <div class="pane-head-row">
                <h2 class="pane-title"><span class="pane-no">02</span><span>${cmCopy.title}</span></h2>
                <span class="pane-count">${selected ? `${selectedComments.length || selected.commentCount} 条` : '0 条'}</span>
                <button type="button" class="drawer-close" data-act="close-drawer" aria-label="关闭评论抽屉">
                  <yukilog-icon name="close" size="16"></yukilog-icon>
                </button>
              </div>
              ${selected
                ? html`
                    <div class="pane-context">
                      <time>${formatMonthDay(selected.createdAt)}</time>
                      <span class="pane-context-text">${truncate(textFromHtml(selected.contentHtml), 42)}</span>
                    </div>
                  `
                : ''}
            </header>

            <div class="comment-scroll">
              ${selected ? this.#renderCommentTree(selectedComments, author) : html`<div class="cm-empty"><span>选择左侧一条动态查看回应</span></div>`}
            </div>

            ${selected
              ? html`
                  <form class="composer" id="dyn-comment-form">
                    ${this.#replyTo
                      ? html`
                          <div class="reply-bar">
                            <span>${cmCopy.replyingTo(this.#replyTo.name)}</span>
                            <button type="button" data-act="cancel-reply">取消 ×</button>
                          </div>
                        `
                      : ''}
                    ${this.#composerExpanded || this.#replyTo
                      ? html`
                          <div class="composer-meta">
                            <input data-cf="display_name" placeholder="昵称 *" required value="${this.#draft.display_name}">
                            <input type="email" data-cf="email" placeholder="邮箱（头像）" value="${this.#draft.email}">
                            <input type="url" data-cf="website" placeholder="网站 https://" value="${this.#draft.website}">
                          </div>
                        `
                      : ''}
                    <div class="composer-row">
                      <textarea
                        id="cm-textarea"
                        rows="1"
                        data-cf="content"
                        placeholder="${this.#replyTo ? `回复 @${this.#replyTo.name}…` : '写一句回应…'}"
                      >${this.#draft.content}</textarea>
                      <button type="submit" class="send-btn" ${this.#submitting ? 'disabled' : ''}>寄出</button>
                    </div>
                    ${this.#composerExpanded || this.#replyTo
                      ? html`
                          <div class="composer-hint">
                            <span>评论审核后公开展示 · Ctrl+Enter 发送</span>
                            <button type="button" class="collapse-btn" data-act="collapse-composer">收起</button>
                          </div>
                        `
                      : ''}
                  </form>
                `
              : ''}
          </aside>
        </div>
      </main>
    `;
  }

  onRendered() {
    const feed = this.$('.feed-pane');
    const cmScroll = this.$('.comment-scroll');
    if (feed && this.#savedFeedScroll) feed.scrollTop = this.#savedFeedScroll;
    if (cmScroll && this.#savedCommentScroll) cmScroll.scrollTop = this.#savedCommentScroll;

    requestAnimationFrame(() => this.#syncMoodThumb());

    for (const item of this.#visibleItems()) {
      const prose = this.$(`yukilog-prose[data-dyn-prose="${item.id}"]`);
      if (prose) prose.contentHtml = item.contentHtml;
    }

    for (const img of this.$$('img[data-fallback-img]')) {
      img.addEventListener('error', () => img.remove(), { once: true, signal: this.signal });
    }

    for (const btn of this.$$('[data-mood]')) {
      btn.addEventListener('click', () => {
        if (this.#mood === btn.dataset.mood) return;
        this.#mood = btn.dataset.mood;
        const first = this.#visibleItems()[0];
        if (first && !this.#visibleItems().some((d) => d.id === this.#selectedId)) {
          void this.#selectDynamic(first.id);
        } else {
          this.requestRender();
        }
        requestAnimationFrame(() => {
          animateStagger(this.$$('.moment-card'), { direction: 0, stagger: 30, distance: 14 });
        });
      }, { signal: this.signal });
    }

    for (const card of this.$$('.moment-card[data-select]')) {
      card.addEventListener('click', (e) => {
        if (e.target.closest('img[data-dyn], button, a')) return;
        void this.#selectDynamic(card.dataset.select);
      }, { signal: this.signal });
    }

    for (const img of this.$$('.m-grid img')) {
      img.addEventListener('click', (e) => {
        e.stopPropagation();
        const dyn = this.#items.find((d) => d.id === img.dataset.dyn);
        if (!dyn) return;
        openImageViewer(dyn.mediaUrls, Number(img.dataset.idx));
      }, { signal: this.signal });
    }

    for (const btn of this.$$('[data-like]')) {
      btn.addEventListener('click', (e) => void this.#toggleLike(btn.dataset.like, e), { signal: this.signal });
    }

    for (const btn of this.$$('[data-open-cm]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.#selectDynamic(btn.dataset.openCm, { openMobile: true, focusInput: true });
      }, { signal: this.signal });
    }

    for (const el of this.$$('[data-act="close-drawer"]')) {
      el.addEventListener('click', () => {
        this.#mobileDrawerOpen = false;
        this.requestRender();
      }, { signal: this.signal });
    }

    for (const btn of this.$$('[data-reply]')) {
      btn.addEventListener('click', () => {
        this.#replyTo = { id: btn.dataset.reply, name: btn.dataset.rname };
        this.#composerExpanded = true;
        this.requestRender();
        requestAnimationFrame(() => this.$('#cm-textarea')?.focus());
      }, { signal: this.signal });
    }

    this.$('[data-act="cancel-reply"]')?.addEventListener('click', () => {
      this.#replyTo = null;
      this.requestRender();
    }, { signal: this.signal });

    this.$('[data-act="collapse-composer"]')?.addEventListener('click', () => {
      this.#composerExpanded = false;
      this.#replyTo = null;
      this.requestRender();
    }, { signal: this.signal });

    const form = this.$('#dyn-comment-form');
    if (form) {
      const textarea = form.querySelector('#cm-textarea');
      textarea?.addEventListener('focus', () => {
        if (!this.#composerExpanded) {
          this.#composerExpanded = true;
          this.requestRender();
          requestAnimationFrame(() => this.$('#cm-textarea')?.focus());
        }
      }, { signal: this.signal });

      textarea?.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          void this.#submitComment();
        }
      }, { signal: this.signal });

      for (const key of ['display_name', 'email', 'website', 'content']) {
        form.querySelector(`[data-cf="${key}"]`)?.addEventListener('input', (e) => {
          this.#draft[key] = e.target.value;
        }, { signal: this.signal });
      }
      form.addEventListener('submit', (e) => void this.#submitComment(e), { signal: this.signal });
    }

    this.$('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#page = e.detail.page;
      void this.#load();
    }, { signal: this.signal });
  }
}

defineElement('yukilog-page-dynamics', YukilogPageDynamics);
