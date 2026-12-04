/** 公开站文章阅读页：<yukilog-page-article>
 * 博客级增强：顶部阅读进度条 + 三栏阅读布局（左侧联动目录 + 中间共享 <yukilog-prose> 正文 + 右侧旁注栏）
 * + 系列上下章导航 + 点赞互动 + 两级评论树与回复表单。 */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html, rawHtml } from '../../shared/core/html.js';
import { formatDate, formatDotDate } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; }
.progress {
  position: fixed;
  top: 0;
  left: 0;
  z-index: calc(var(--yk-z-nav) + 5);
  width: 100%;
  height: 3px;
  background: transparent;
  pointer-events: none;
}
.progress-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, var(--yk-color-primary), var(--yk-color-secondary));
  transition: width 80ms linear;
}
.wrap {
  max-width: var(--yk-container-wide);
  margin: 0 auto;
  padding: var(--yk-space-8) var(--yk-space-5) var(--yk-space-16);
}
.reading-grid {
  display: grid;
  grid-template-columns: 210px minmax(0, 760px) 230px;
  justify-content: center;
  gap: var(--yk-space-8);
  align-items: start;
}
.toc-col {
  position: sticky;
  top: calc(var(--yk-nav-height) + var(--yk-space-6));
  max-height: 75dvh;
  overflow: auto;
  padding-left: var(--yk-space-3);
  border-left: 1px solid var(--yk-color-border);
}
.rail-kicker {
  margin: 0 0 var(--yk-space-3);
  font-family: var(--yk-font-mono);
  font-size: 11px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--yk-color-ink-faint);
}
.toc-link {
  display: block;
  padding: 4px 0;
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-muted);
  transition: color var(--yk-dur-fast) var(--yk-ease-out);
}
.toc-link.level-3 { padding-left: 12px; }
.toc-link.level-4 { padding-left: 24px; }
.toc-link:hover,
.toc-link.is-active { color: var(--yk-color-primary-strong); font-weight: 600; }

.article-head { margin-bottom: var(--yk-space-6); }
.article-head h1 {
  margin: var(--yk-space-3) 0 var(--yk-space-2);
  font-family: var(--yk-font-serif);
  font-size: clamp(26px, 4vw, 38px);
  line-height: 1.38;
}
.meta-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-3); font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); }
.summary {
  margin: var(--yk-space-4) 0 0;
  padding: var(--yk-space-4);
  border-left: 3px solid var(--yk-color-primary);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface);
  color: var(--yk-color-ink-muted);
  font-size: var(--yk-text-sm);
}
.cover { width: 100%; max-height: 460px; object-fit: cover; border-radius: var(--yk-radius-card); margin-bottom: var(--yk-space-6); display: block; }
.notes-col {
  position: sticky;
  top: calc(var(--yk-nav-height) + var(--yk-space-6));
  max-height: 75dvh;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-3);
}
.note-card {
  padding: var(--yk-space-3);
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface);
  font-size: var(--yk-text-xs);
  line-height: 1.75;
  color: var(--yk-color-ink-muted);
}
.note-card.is-flash {
  border-color: var(--yk-color-secondary-strong);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--yk-color-secondary) 28%, transparent);
}
.note-idx { font-family: var(--yk-font-mono); color: var(--yk-color-secondary-strong); font-weight: 700; margin-right: 6px; }

.article-foot {
  margin-top: var(--yk-space-8);
  padding-top: var(--yk-space-6);
  border-top: 1px solid var(--yk-color-border);
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-5);
}
.like-bar { display: flex; align-items: center; justify-content: space-between; gap: var(--yk-space-3); }
.nav-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--yk-space-4); }
.nav-card-label { font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); }
.nav-card-title { font-family: var(--yk-font-serif); font-weight: 700; margin-top: 4px; display: block; }

.comments-section { margin-top: var(--yk-space-8); display: flex; flex-direction: column; gap: var(--yk-space-4); }
.comment-form { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.comment-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--yk-space-3); }
.comment-list { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.comment-item { display: flex; flex-direction: column; gap: 6px; }
.comment-children { margin-left: var(--yk-space-6); padding-left: var(--yk-space-4); border-left: 2px solid var(--yk-color-border); display: flex; flex-direction: column; gap: var(--yk-space-3); margin-top: var(--yk-space-2); }
.comment-head { display: flex; align-items: center; justify-content: space-between; font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); }
.comment-body { margin: 0; font-size: var(--yk-text-sm); white-space: pre-wrap; }

@media (max-width: 1180px) {
  .reading-grid { grid-template-columns: minmax(0, 760px); }
  .toc-col, .notes-col { position: static; max-height: none; border-left: 0; padding-left: 0; }
}
@media (max-width: 680px) {
  .comment-grid, .nav-pair { grid-template-columns: 1fr; }
}
`;

export class YukilogPageArticle extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['slug'];

  #article = null;
  #metrics = null;
  #comments = [];
  #loading = true;
  #activeHeading = '';
  #replyTo = null; // { id, name }
  #form = { display_name: '', email: '', website: '', content: '' };

  onConnect() {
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
    const fill = this.$('.progress-fill');
    if (fill) {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const pct = scrollable > 0 ? Math.min(100, Math.max(0, (window.scrollY / scrollable) * 100)) : 0;
      fill.style.width = `${pct}%`;
    }
    const prose = this.$('yukilog-prose');
    const headings = prose?.root?.querySelectorAll('h2[id], h3[id], h4[id]') || [];
    let current = '';
    for (const h of headings) {
      if (h.getBoundingClientRect().top <= 120) current = h.id;
    }
    if (current && current !== this.#activeHeading) {
      this.#activeHeading = current;
      for (const link of this.$$('.toc-link')) {
        link.classList.toggle('is-active', link.dataset.target === current);
      }
    }
  };

  async #load() {
    const slug = this.getAttribute('slug');
    if (!slug) return;
    this.#loading = true;
    this.#article = null;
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
      return html`<div class="wrap"><yukilog-skeleton lines="8" height="24"></yukilog-skeleton></div>`;
    }
    const art = this.#article;
    if (!art) {
      return html`<div class="wrap"><yukilog-empty text="未找到这篇文章"><yukilog-button size="sm" href="/articles" data-spa>${c.backToList}</yukilog-button></yukilog-empty></div>`;
    }

    const roots = this.#comments.filter((item) => !item.parentId);
    const childrenByParent = new Map();
    for (const item of this.#comments) {
      if (!item.parentId) continue;
      const list = childrenByParent.get(item.parentId) || [];
      list.push(item);
      childrenByParent.set(item.parentId, list);
    }

    return html`
      <div class="progress" aria-hidden="true"><div class="progress-fill"></div></div>
      <div class="wrap">
        <div class="reading-grid">
          <aside class="toc-col">
            ${art.headings?.length > 1
              ? html`
                  <p class="rail-kicker">${c.tocTitle}</p>
                  ${art.headings.map(
                    (h) => html`<a class="toc-link level-${h.level}" href="#${h.id}" data-target="${h.id}">${h.text}</a>`,
                  )}
                `
              : ''}
          </aside>

          <main>
            <header class="article-head">
              <yukilog-button size="sm" tone="ghost" href="/articles" data-spa>
                <yukilog-icon name="chevron-left" size="14"></yukilog-icon>${c.backToList}
              </yukilog-button>
              <h1>${art.title}</h1>
              <div class="meta-row">
                ${art.category ? html`<yukilog-badge tone="primary"><a href="/articles?category=${art.category.slug}" data-spa>${art.category.name}</a></yukilog-badge>` : ''}
                <time>${formatDotDate(art.publishedAt)}</time>
                <span>${this.#metrics?.view_count ?? art.views} ${c.viewsUnit}</span>
                <span>${this.#metrics?.like_count ?? art.likes} ${c.likesUnit}</span>
              </div>
              ${art.summary ? html`<p class="summary">${art.summary}</p>` : ''}
            </header>

            ${art.coverUrl ? html`<img class="cover" src="${art.coverUrl}" alt="${art.title}">` : ''}

            <yukilog-prose></yukilog-prose>

            <footer class="article-foot">
              <div class="like-bar">
                <div style="display:flex;flex-wrap:wrap;gap:6px">
                  ${(art.tags || []).map((t) => html`<yukilog-badge><a href="/articles?tag=${t.slug}" data-spa>#${t.name}</a></yukilog-badge>`)}
                </div>
                <yukilog-button tone="${this.#metrics?.liked ? 'primary' : 'secondary'}" pill data-act="like">
                  <yukilog-icon name="heart" size="15"></yukilog-icon>
                  ${this.#metrics?.liked ? c.likedButton : c.likeButton}（${this.#metrics?.like_count ?? art.likes}）
                </yukilog-button>
              </div>

              ${art.series
                ? html`<yukilog-panel title="${c.seriesBanner(art.series.name, art.series.total)}">
                    <yukilog-button slot="actions" size="sm" href="/series/${art.series.slug}" data-spa>${c.seriesViewAll}</yukilog-button>
                    <div class="nav-pair">
                      ${art.series.prev
                        ? html`<yukilog-card padding="sm" interactive><a href="/articles/${art.series.prev.slug}" data-spa><span class="nav-card-label">← ${c.seriesPrev}</span><span class="nav-card-title">${art.series.prev.seriesTitle || art.series.prev.title}</span></a></yukilog-card>`
                        : html`<div></div>`}
                      ${art.series.next
                        ? html`<yukilog-card padding="sm" interactive><a href="/articles/${art.series.next.slug}" data-spa><span class="nav-card-label">${c.seriesNext} →</span><span class="nav-card-title">${art.series.next.seriesTitle || art.series.next.title}</span></a></yukilog-card>`
                        : html`<div></div>`}
                    </div>
                  </yukilog-panel>`
                : ''}

              <div class="nav-pair">
                ${art.prev
                  ? html`<yukilog-card padding="sm" interactive><a href="/articles/${art.prev.slug}" data-spa><span class="nav-card-label">← ${c.prevArticle}</span><span class="nav-card-title">${art.prev.title}</span></a></yukilog-card>`
                  : html`<div></div>`}
                ${art.next
                  ? html`<yukilog-card padding="sm" interactive><a href="/articles/${art.next.slug}" data-spa><span class="nav-card-label">${c.nextArticle} →</span><span class="nav-card-title">${art.next.title}</span></a></yukilog-card>`
                  : html`<div></div>`}
              </div>
            </footer>

            <section class="comments-section" id="comments">
              <yukilog-panel title="${cm.title}" count="${cm.count(this.#comments.length)}">
                ${art.allowComments
                  ? html`<form class="comment-form" id="comment-form">
                      ${this.#replyTo
                        ? html`<div style="display:flex;align-items:center;gap:8px">
                            <yukilog-badge tone="primary">${cm.replyingTo(this.#replyTo.name)}</yukilog-badge>
                            <yukilog-button size="sm" tone="ghost" data-act="cancel-reply">${cm.cancelReply}</yukilog-button>
                          </div>`
                        : ''}
                      <div class="comment-grid">
                        <yukilog-input label="${cm.fieldName}" placeholder="${cm.fieldNamePlaceholder}" data-cf="display_name" required value="${this.#form.display_name}"></yukilog-input>
                        <yukilog-input label="${cm.fieldEmail}" type="email" placeholder="${cm.fieldEmailPlaceholder}" data-cf="email" value="${this.#form.email}"></yukilog-input>
                        <yukilog-input label="${cm.fieldWebsite}" type="url" placeholder="${cm.fieldWebsitePlaceholder}" data-cf="website" value="${this.#form.website}"></yukilog-input>
                      </div>
                      <yukilog-textarea label="${cm.fieldContent}" rows="3" placeholder="${cm.fieldContentPlaceholder}" data-cf="content" required value="${this.#form.content}"></yukilog-textarea>
                      <div style="display:flex;align-items:center;justify-content:space-between">
                        <span style="font-size:var(--yk-text-xs);color:var(--yk-color-ink-faint)">${cm.note}</span>
                        <yukilog-button tone="primary" type="submit">${cm.submit}</yukilog-button>
                      </div>
                    </form>`
                  : html`<yukilog-empty text="${cm.closed}"></yukilog-empty>`}

                ${roots.length
                  ? html`<div class="comment-list" style="margin-top:var(--yk-space-5)">
                      ${roots.map(
                        (item) => html`
                          <yukilog-card padding="sm">
                            <div class="comment-item">
                              <div class="comment-head">
                                <strong>${item.displayName}</strong>
                                <div style="display:flex;align-items:center;gap:8px">
                                  <time>${formatDate(item.createdAt, { withTime: true })}</time>
                                  ${art.allowComments ? html`<yukilog-button size="sm" tone="ghost" data-reply="${item.id}" data-rname="${item.displayName}">${cm.reply}</yukilog-button>` : ''}
                                </div>
                              </div>
                              <p class="comment-body">${rawHtml(item.contentHtml)}</p>
                              ${(childrenByParent.get(item.id) || []).length
                                ? html`<div class="comment-children">
                                    ${childrenByParent.get(item.id).map(
                                      (child) => html`
                                        <div class="comment-item">
                                          <div class="comment-head">
                                            <strong>${child.displayName}</strong>
                                            <time>${formatDate(child.createdAt, { withTime: true })}</time>
                                          </div>
                                          <p class="comment-body">${rawHtml(child.contentHtml)}</p>
                                        </div>
                                      `,
                                    )}
                                  </div>`
                                : ''}
                            </div>
                          </yukilog-card>
                        `,
                      )}
                    </div>`
                  : html`<yukilog-empty text="${cm.empty}" style="margin-top:var(--yk-space-4)"></yukilog-empty>`}
              </yukilog-panel>
            </section>
          </main>

          <aside class="notes-col">
            ${art.notes?.length
              ? html`
                  <p class="rail-kicker">${c.notesTitle}</p>
                  ${art.notes.map(
                    (note) => html`
                      <div class="note-card" data-note="${note.anchor}">
                        <span class="note-idx">[${note.anchor.replace(/^note-/, '')}]</span>
                        <span>${rawHtml(note.html)}</span>
                      </div>
                    `,
                  )}
                `
              : ''}
          </aside>
        </div>
      </div>
    `;
  }

  onRendered() {
    const prose = this.$('yukilog-prose');
    if (prose && this.#article) {
      prose.contentHtml = this.#article.html;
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

    for (const link of this.$$('.toc-link')) {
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

    const form = this.$('#comment-form');
    if (form) {
      for (const key of ['display_name', 'email', 'website', 'content']) {
        form.querySelector(`[data-cf="${key}"]`)?.addEventListener('input', (e) => { this.#form[key] = e.detail.value; }, { signal: this.signal });
      }
      form.addEventListener('submit', (e) => void this.#submitComment(e), { signal: this.signal });
    }
    this.$('[data-act="cancel-reply"]')?.addEventListener('click', () => { this.#replyTo = null; this.requestRender(); }, { signal: this.signal });
    for (const btn of this.$$('[data-reply]')) {
      btn.addEventListener('click', () => {
        this.#replyTo = { id: btn.dataset.reply, name: btn.dataset.rname };
        this.requestRender();
      }, { signal: this.signal });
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

defineElement('yukilog-page-article', YukilogPageArticle);
