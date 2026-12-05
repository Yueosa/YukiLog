/** 公开站文章阅读页：<yukilog-page-article>（样式独立在 article-detail.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, rawHtml } from '../../shared/core/html.js';
import { scrollAndHighlightInRoot } from '../../shared/core/highlight.js';
import { scrollToHashTarget } from '../../shared/core/motion.js';
import { formatDate, formatDotDate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const LAYOUT_KEY = 'yukilog-article-layout';
const sheet = await loadStyleSheet(new URL('./article-detail.css', import.meta.url));

export class YukilogPageArticle extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['slug'];

  #article = null;
  #seriesChapters = [];
  #metrics = null;
  #comments = [];
  #loading = true;
  #activeHeading = '';
  #readPct = 0;
  #composeOpen = false;
  #appliedHighlightKey = '';
  #replyTo = null;
  #toolsOpen = false;
  #episodesOpen = false;
  #layout = 'wide';
  #form = { display_name: '', email: '', website: '', content: '' };

  onConnect() {
    try {
      const saved = localStorage.getItem(LAYOUT_KEY);
      if (saved === 'compact' || saved === 'wide' || saved === 'full-compact') this.#layout = saved;
    } catch {}
    window.addEventListener('scroll', this.#onScroll, { passive: true, signal: this.signal });
    void this.#load();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'slug' && oldVal !== newVal && this.isConnected) {
      void this.#load();
      return;
    }
    super.attributeChangedCallback();
  }

  #onScroll = () => {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const pct = scrollable > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / scrollable) * 100))) : 0;
    this.#readPct = pct;
    const track = this.$('.toc-progress');
    if (track) track.style.height = `calc(${pct}% - 8px)`;
    const pctEl = this.$('.toc-foot b');
    if (pctEl) pctEl.textContent = `${pct}%`;

    const prose = this.$('yukilog-prose');
    const headings = prose?.root?.querySelectorAll('h2[id], h3[id], h4[id]') || [];
    let current = '';
    for (const h of headings) {
      if (h.getBoundingClientRect().top <= 130) current = h.id;
    }
    if (current && current !== this.#activeHeading) {
      this.#activeHeading = current;
      for (const link of this.$$('.post-toc-item')) {
        link.classList.toggle('is-active', link.dataset.target === current);
      }
    }
  };

  async #load() {
    const slug = this.getAttribute('slug');
    if (!slug) return;
    this.#loading = true;
    this.#article = null;
    this.#seriesChapters = [];
    this.#composeOpen = false;
    this.#replyTo = null;
    this.#episodesOpen = false;
    this.requestRender();

    try {
      const [detail, commentsRes] = await Promise.all([
        publicApi.articleDetail(slug),
        publicApi.articleComments(slug),
      ]);
      this.#article = detail;
      this.#comments = commentsRes.items || [];
      this.#metrics = { view_count: detail.views, like_count: detail.likes, liked: false };
      this.#loading = false;
      document.title = `${detail.title} · YukiLog`;

      if (detail.series?.slug) {
        void publicApi.seriesDetail(detail.series.slug).then((s) => {
          this.#seriesChapters = s.chapters || [];
          this.requestRender();
        }).catch(() => {});
      }

      this.requestRender();
      void publicApi.recordArticleView(detail.id).then((m) => {
        this.#metrics = m;
        this.requestRender();
      }).catch(() => {});
    } catch (err) {
      this.#loading = false;
      toast.error(err?.message || '文章不存在或尚未发布');
      this.requestRender();
    }
  }

  async #toggleLike() {
    if (!this.#article || !this.#metrics) return;
    try {
      this.#metrics = this.#metrics.liked
        ? await publicApi.unlikeArticle(this.#article.id)
        : await publicApi.likeArticle(this.#article.id);
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  async #submitComment(event) {
    event.preventDefault();
    if (!this.#article) return;
    if (!this.#form.display_name.trim() || !this.#form.content.trim()) {
      return toast.error('请填写昵称和评论内容');
    }
    try {
      await publicApi.createArticleComment(this.#article.id, {
        parent_id: this.#replyTo?.id || null,
        display_name: this.#form.display_name.trim(),
        email: this.#form.email.trim() || null,
        website: this.#form.website.trim() || null,
        content: this.#form.content.trim(),
      });
      this.#form.content = '';
      this.#replyTo = null;
      this.#composeOpen = false;
      toast.success(PUBLIC_COPY.comments.submitted);
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  template() {
    const c = PUBLIC_COPY.articles;
    const cm = PUBLIC_COPY.comments;
    if (this.#loading) {
      return html`<main class="inner-page"><div class="article-page"><yukilog-skeleton lines="8" height="24"></yukilog-skeleton></div></main>`;
    }
    const art = this.#article;
    if (!art) {
      return html`<main class="inner-page"><div class="article-page"><yukilog-empty text="未找到这篇文章"></yukilog-empty></div></main>`;
    }

    const roots = this.#comments.filter((item) => !item.parentId);
    const childrenByParent = new Map();
    for (const item of this.#comments) {
      if (!item.parentId) continue;
      const list = childrenByParent.get(item.parentId) || [];
      list.push(item);
      childrenByParent.set(item.parentId, list);
    }

    let h2Counter = 0;
    const tocItems = (art.headings || []).map((h) => ({
      ...h,
      no: h.level === 2 ? String(++h2Counter).padStart(2, '0') : '',
    }));

    const currentPos = art.series?.order != null ? art.series.order + 1 : null;

    return html`
      <main class="inner-page ${this.#layout === 'full-compact' ? 'is-full-compact' : ''}">
        <div class="article-page" data-layout="${this.#layout}">
          ${tocItems.length > 1
            ? html`
                <aside class="post-toc">
                  <div class="post-toc-sticky">
                    <p class="rail-kicker">${c.tocTitle}</p>
                    <nav class="toc" aria-label="文章目录">
                      <span class="toc-progress" aria-hidden="true"></span>
                      ${tocItems.map(
                        (h) => html`
                          <a class="post-toc-item level-${h.level}" href="#${h.id}" data-target="${h.id}">
                            ${h.no ? html`<span class="no">${h.no}</span>` : ''}
                            <span>${h.text}</span>
                          </a>
                        `,
                      )}
                    </nav>
                    <p class="toc-foot">已读 <b>${this.#readPct}%</b></p>
                  </div>
                </aside>
              `
            : ''}

          <a class="post-back" href="/articles" data-spa>← ${c.backToList}</a>

          <header class="post-head">
            <p class="post-kicker">
              ${art.category ? html`<a class="cat" href="/articles?category=${art.category.slug}" data-spa>${art.category.name}</a>` : 'ARTICLE'}
            </p>
            <h1>${art.title}</h1>
            <p class="post-meta">
              <time>${formatDotDate(art.publishedAt)}</time>
              <span class="dot"></span>
              <span>${this.#metrics?.view_count ?? art.views} ${c.viewsUnit}</span>
              <span class="dot"></span>
              <span>${this.#metrics?.like_count ?? art.likes} ${c.likesUnit}</span>
            </p>
            ${art.summary ? html`<p class="post-summary">${art.summary}</p>` : ''}
          </header>

          ${tocItems.length > 1
            ? html`
                <details class="post-toc-mobile">
                  <summary>${c.tocTitle}（${tocItems.length}）</summary>
                  <div class="toc-mobile-list">
                    ${tocItems.map(
                      (h) => html`
                        <a class="post-toc-item level-${h.level}" href="#${h.id}" data-target="${h.id}">
                          ${h.no ? html`<span class="no">${h.no}</span>` : ''}
                          <span>${h.text}</span>
                        </a>
                      `,
                    )}
                  </div>
                </details>
              `
            : ''}

          ${art.coverUrl
            ? html`<div class="post-cover"><yukilog-cover src="${art.coverUrl}" alt="${art.title}" seed="${art.slug}" adaptive></yukilog-cover></div>`
            : ''}

          <yukilog-prose></yukilog-prose>

          <p class="post-end" aria-hidden="true">完</p>

          ${art.tags?.length
            ? html`<div class="post-tags">
                ${art.tags.map((t) => html`<a class="post-tag" href="/articles?tag=${t.slug}" data-spa>#${t.name}</a>`)}
              </div>`
            : ''}

          <div class="post-foot">
            <span class="post-meta">最后更新于 ${formatDotDate(art.updatedAt)}</span>
            <button class="post-like ${this.#metrics?.liked ? 'liked' : ''}" type="button" data-act="like">
              <yukilog-icon name="heart" size="15"></yukilog-icon>
              <span>${this.#metrics?.liked ? c.likedButton : c.likeButton} · ${this.#metrics?.like_count ?? art.likes}</span>
            </button>
          </div>

          ${art.series
            ? html`
                <section class="series-box">
                  <a class="series-box-head" href="/series/${art.series.slug}" data-spa>
                    <span class="series-box-kicker">系列</span>
                    <span class="series-box-name">${art.series.name}</span>
                    <span class="series-box-pos">${currentPos ? `${currentPos} / ` : ''}${art.series.total} 篇</span>
                  </a>
                  <div class="series-box-nav">
                    ${art.series.prev
                      ? html`<a class="series-box-item prev" href="/articles/${art.series.prev.slug}" data-spa><span class="series-box-item-kicker">← 上一篇</span><span class="series-box-item-title">${art.series.prev.seriesTitle || art.series.prev.title}</span></a>`
                      : html`<div class="series-box-item is-empty"><span class="series-box-item-kicker">← 上一篇</span><span class="series-box-item-title">这是系列的起点</span></div>`}
                    ${art.series.next
                      ? html`<a class="series-box-item next" href="/articles/${art.series.next.slug}" data-spa><span class="series-box-item-kicker">下一篇 →</span><span class="series-box-item-title">${art.series.next.seriesTitle || art.series.next.title}</span></a>`
                      : html`<div class="series-box-item next is-empty"><span class="series-box-item-kicker">下一篇 →</span><span class="series-box-item-title">已是最新一篇</span></div>`}
                  </div>
                </section>
              `
            : ''}

          <nav class="post-nav" aria-label="相邻文章">
            ${art.prev
              ? html`<a class="post-nav-item" href="/articles/${art.prev.slug}" data-spa><span class="post-nav-kicker">← ${c.prevArticle}</span><span class="post-nav-title">${art.prev.title}</span></a>`
              : html`<div></div>`}
            ${art.next
              ? html`<a class="post-nav-item older" href="/articles/${art.next.slug}" data-spa><span class="post-nav-kicker">${c.nextArticle} →</span><span class="post-nav-title">${art.next.title}</span></a>`
              : html`<div></div>`}
          </nav>

          <section class="comments" id="comments">
            <header class="comments-head">
              <h2>${cm.title}</h2>
              <span class="comments-count">${cm.count(this.#comments.length)}</span>
            </header>

            ${art.allowComments
              ? this.#composeOpen || this.#replyTo
                ? html`
                    <form class="comment-form" id="comment-form">
                      ${this.#replyTo
                        ? html`<div class="reply-banner"><span>${cm.replyingTo(this.#replyTo.name)}</span><button type="button" class="comment-cancel" data-act="cancel-reply">${cm.cancelReply}</button></div>`
                        : ''}
                      <div class="comment-form-grid">
                        <label>${cm.fieldName}<input data-cf="display_name" required placeholder="${cm.fieldNamePlaceholder}" value="${this.#form.display_name}"></label>
                        <label>${cm.fieldEmail}<input type="email" data-cf="email" placeholder="${cm.fieldEmailPlaceholder}" value="${this.#form.email}"></label>
                        <label>${cm.fieldWebsite}<input type="url" data-cf="website" placeholder="${cm.fieldWebsitePlaceholder}" value="${this.#form.website}"></label>
                      </div>
                      <label>${cm.fieldContent}<textarea data-cf="content" required placeholder="${cm.fieldContentPlaceholder}">${this.#form.content}</textarea></label>
                      <div class="comment-form-foot">
                        <p class="comment-note">${cm.note}</p>
                        <div class="comment-form-actions">
                          <button type="button" class="comment-cancel" data-act="close-compose">先不写了</button>
                          <button type="submit" class="comment-submit">${cm.submit}</button>
                        </div>
                      </div>
                    </form>
                  `
                : html`
                    <button type="button" class="comment-compose" data-act="open-compose">
                      <yukilog-icon name="comment" size="16"></yukilog-icon>
                      <span class="comment-compose-hint">写下你的想法…</span>
                      <yukilog-icon name="chevron-down" size="15"></yukilog-icon>
                    </button>
                  `
              : html`<p class="comment-note is-spaced">${cm.closed}</p>`}

            ${roots.length
              ? html`
                  <ol class="comment-list">
                    ${roots.map(
                      (item) => html`
                        <li class="comment">
                          <header>
                            ${item.avatarUrl
                              ? html`<img class="comment-avatar" src="${item.avatarUrl}" alt="" loading="lazy">`
                              : html`<span class="comment-avatar">${item.displayName.slice(0, 1)}</span>`}
                            <div>
                              <div class="comment-line">
                                <span class="comment-name">${item.displayName}</span>
                                <time>${formatDate(item.createdAt, { withTime: true })}</time>
                              </div>
                            </div>
                            ${art.allowComments
                              ? html`<button type="button" class="comment-reply-btn" data-reply="${item.id}" data-rname="${item.displayName}">${cm.reply}</button>`
                              : ''}
                          </header>
                          <p>${rawHtml(item.contentHtml)}</p>
                          ${(childrenByParent.get(item.id) || []).length
                            ? html`
                                <ol class="comment-children">
                                  ${childrenByParent.get(item.id).map(
                                    (child) => html`
                                      <li class="comment">
                                        <header>
                                          ${child.avatarUrl
                                            ? html`<img class="comment-avatar" src="${child.avatarUrl}" alt="" loading="lazy">`
                                            : html`<span class="comment-avatar">${child.displayName.slice(0, 1)}</span>`}
                                          <div class="comment-line">
                                            <span class="comment-name">${child.displayName}</span>
                                            <time>${formatDate(child.createdAt, { withTime: true })}</time>
                                          </div>
                                        </header>
                                        <p>${rawHtml(child.contentHtml)}</p>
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
              : html`<p class="comment-note is-spaced">${cm.empty}</p>`}
          </section>

          ${art.notes?.length
            ? html`
                <aside class="post-notes">
                  <div class="post-notes-sticky">
                    <p class="rail-kicker">${c.notesTitle}</p>
                    ${art.notes.map(
                      (note) => html`
                        <div class="note-card" data-note="${note.anchor}">
                          <span class="note-idx">[${note.anchor.replace(/^note-/, '')}]</span>
                          <span>${rawHtml(note.html)}</span>
                        </div>
                      `,
                    )}
                  </div>
                </aside>
              `
            : ''}
        </div>
      </main>

      <div class="layout-switch ${art.series ? 'has-episodes' : ''}">
        <button class="layout-fab" type="button" data-act="toggle-tools" data-tip="阅读工具" aria-label="阅读工具">
          <yukilog-icon name="sliders" size="18"></yukilog-icon>
        </button>
        ${this.#toolsOpen
          ? html`
              <div class="layout-menu">
                ${art.series
                  ? html`
                      <button type="button" class="episode-open" data-act="open-episodes">
                        <yukilog-icon name="series" size="16"></yukilog-icon>
                        <span>选集目录</span>
                        <span class="episode-open-pos">${currentPos ? `${currentPos}/` : ''}${art.series.total}</span>
                      </button>
                    `
                  : ''}
                <div class="layout-menu-section">
                  <p class="layout-menu-kicker">阅读版面</p>
                  <div class="layout-options">
                    ${[
                      ['compact', '标准', '720'],
                      ['wide', '宽松', '880'],
                      ['full-compact', '全宽', '60%'],
                    ].map(
                      ([id, name, desc]) => html`
                        <button type="button" class="layout-option ${this.#layout === id ? 'active' : ''}" data-layout-opt="${id}">
                          <span>${name}</span><small>${desc}</small>
                        </button>
                      `,
                    )}
                  </div>
                </div>
              </div>
            `
          : ''}
      </div>

      ${this.#episodesOpen && art.series
        ? html`
            <div class="episode-mask" data-act="close-episodes">
              <div class="episode-modal" data-stop>
                <div class="episode-head">
                  <h3>${art.series.name}</h3>
                  <span class="episode-open-pos">共 ${this.#seriesChapters.length} 篇</span>
                  <button type="button" class="episode-close" data-act="close-episodes" aria-label="关闭">×</button>
                </div>
                <div class="episode-grid">
                  ${this.#seriesChapters.map(
                    (ch, idx) => html`
                      <a
                        class="ep ${ch.slug === art.slug ? 'now' : ''}"
                        href="/articles/${ch.slug}"
                        data-spa
                      >
                        <span class="no">${String(idx + 1).padStart(2, '0')}</span>
                        <span class="t">${ch.seriesTitle || ch.title}</span>
                      </a>
                    `,
                  )}
                </div>
              </div>
            </div>
          `
        : ''}
    `;
  }

  onRendered() {
    const prose = this.$('yukilog-prose');
    if (prose && this.#article) {
      const hl = parseQuery().get('hl') || '';
      const anchor = decodeURIComponent((window.location.hash || '').replace(/^#/, ''));
      const hlKey = `${this.#article.slug}|${hl}|${anchor}`;
      const shouldLocate = (hl || anchor) && this.#appliedHighlightKey !== hlKey;
      if (shouldLocate) {
        this.#appliedHighlightKey = hlKey;
        prose.addEventListener(
          'prose-ready',
          () => {
            if (hl) {
              scrollAndHighlightInRoot(prose.root, hl, { fallbackAnchor: anchor });
            } else if (anchor) {
              scrollAndHighlightInRoot(prose.root, '', { fallbackAnchor: anchor });
            }
          },
          { once: true, signal: this.signal },
        );
      }
      prose.contentHtml = this.#article.html;
      if (!hl) scrollToHashTarget(this.root);
      prose.addEventListener(
        'note-click',
        (e) => {
          const card = this.$(`[data-note="${CSS.escape(e.detail.anchor)}"]`);
          if (!card) return;
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          card.classList.add('is-flash');
          setTimeout(() => card.classList.remove('is-flash'), 1200);
        },
        { signal: this.signal },
      );
    }

    for (const link of this.$$('.post-toc-item')) {
      link.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          const target = this.$('yukilog-prose')?.root?.getElementById(link.dataset.target);
          target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
        { signal: this.signal },
      );
    }

    this.$('[data-act="like"]')?.addEventListener('click', () => void this.#toggleLike(), { signal: this.signal });
    this.$('[data-act="open-compose"]')?.addEventListener('click', () => { this.#composeOpen = true; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close-compose"]')?.addEventListener('click', () => { this.#composeOpen = false; this.#replyTo = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="cancel-reply"]')?.addEventListener('click', () => { this.#replyTo = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="toggle-tools"]')?.addEventListener('click', () => { this.#toolsOpen = !this.#toolsOpen; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="open-episodes"]')?.addEventListener('click', () => { this.#toolsOpen = false; this.#episodesOpen = true; this.requestRender(); }, { signal: this.signal });
    for (const el of this.$$('[data-act="close-episodes"]')) {
      el.addEventListener('click', () => { this.#episodesOpen = false; this.requestRender(); }, { signal: this.signal });
    }
    this.$('[data-stop]')?.addEventListener('click', (e) => e.stopPropagation(), { signal: this.signal });

    for (const btn of this.$$('[data-layout-opt]')) {
      btn.addEventListener('click', () => {
        this.#layout = btn.dataset.layoutOpt;
        try { localStorage.setItem(LAYOUT_KEY, this.#layout); } catch {}
        this.#toolsOpen = false;
        this.requestRender();
      }, { signal: this.signal });
    }

    const form = this.$('#comment-form');
    if (form) {
      for (const key of ['display_name', 'email', 'website', 'content']) {
        form.querySelector(`[data-cf="${key}"]`)?.addEventListener('input', (e) => { this.#form[key] = e.target.value; }, { signal: this.signal });
      }
      form.addEventListener('submit', (e) => void this.#submitComment(e), { signal: this.signal });
    }

    for (const btn of this.$$('[data-reply]')) {
      btn.addEventListener('click', () => {
        this.#replyTo = { id: btn.dataset.reply, name: btn.dataset.rname };
        this.#composeOpen = true;
        this.requestRender();
      }, { signal: this.signal });
    }

    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        this.#episodesOpen = false;
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-page-article', YukilogPageArticle);
