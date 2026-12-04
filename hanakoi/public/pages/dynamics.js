/** 公开站动态时间线页：<yukilog-page-dynamics>（复用 <yukilog-page-head>，样式独立在 dynamics.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, rawHtml } from '../../shared/core/html.js';
import { scrollToHashTarget } from '../../shared/core/motion.js';
import { formatDate, relTime } from '../../shared/core/format.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./dynamics.css', import.meta.url));

export class YukilogPageDynamics extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #page = 1;
  #totalPages = 1;
  #loading = true;
  #openComments = new Map();
  #draftName = '';
  #draftContent = new Map();

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.requestRender();
  }

  onConnect() {
    void this.#load();
  }

  async #load() {
    this.#loading = true;
    this.requestRender();
    try {
      const res = await publicApi.dynamics({ page: this.#page, pageSize: 12 });
      this.#items = res.items || [];
      this.#totalPages = Math.max(1, res.totalPages || 1);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  async #toggleComments(id) {
    if (this.#openComments.has(id)) {
      this.#openComments.delete(id);
      this.requestRender();
      return;
    }
    try {
      const res = await publicApi.dynamicComments(id);
      this.#openComments.set(id, res.items || []);
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  async #like(id) {
    try {
      const m = await publicApi.likeDynamic(id);
      const item = this.#items.find((d) => d.id === id);
      if (item) item.likes = m.like_count;
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  async #submitComment(id) {
    const content = (this.#draftContent.get(id) || '').trim();
    if (!this.#draftName.trim() || !content) return toast.error('请填写昵称和评论内容');
    try {
      await publicApi.createDynamicComment(id, {
        parent_id: null,
        display_name: this.#draftName.trim(),
        email: null,
        website: null,
        content,
      });
      this.#draftContent.set(id, '');
      toast.success(PUBLIC_COPY.comments.submitted);
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  template() {
    const c = PUBLIC_COPY.dynamics;
    const bg = this.#site?.mastheadUrl || '';
    const author = this.#site?.ownerName || '恋';
    const avatar = this.#site?.avatarUrl || '';

    return html`
      <main class="inner-page">
        <yukilog-page-head kicker="YukiLog — Dynamics" title="${c.title}" lead="${c.lead}" bg="${bg}"></yukilog-page-head>

        ${this.#loading
          ? html`<div class="timeline"><yukilog-skeleton lines="6" height="32"></yukilog-skeleton></div>`
          : this.#items.length
            ? html`
                <div class="timeline">
                  ${this.#items.map((item) => {
                    const count = item.mediaUrls?.length || 0;
                    const open = this.#openComments.has(item.id);
                    const comments = this.#openComments.get(item.id) || [];
                    const gridCls = count === 1 ? 'count-1' : count === 2 ? 'count-2' : count === 4 ? 'count-4' : '';
                    return html`
                      <article class="moment" id="dynamic-${item.id}">
                        <div class="moment-card">
                          <header class="moment-head">
                            ${avatar
                              ? html`<img class="moment-avatar" src="${avatar}" alt="${author}">`
                              : html`<span class="moment-avatar">${author.slice(0, 1)}</span>`}
                            <div class="moment-who">
                              <span class="moment-author">${author}</span>
                              <time title="${formatDate(item.createdAt, { withTime: true })}">${relTime(item.createdAt)}</time>
                            </div>
                            ${item.mood ? html`<span class="mood-pill">${item.mood}</span>` : ''}
                          </header>

                          <yukilog-prose data-dyn-prose="${item.id}"></yukilog-prose>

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

                          <div class="mfoot">
                            <button type="button" class="m-btn" data-like="${item.id}">
                              <yukilog-icon name="heart" size="14"></yukilog-icon>
                              <span>${item.likes}</span>
                            </button>
                            <button type="button" class="m-btn" data-comments="${item.id}">
                              <yukilog-icon name="comment" size="14"></yukilog-icon>
                              <span>${c.commentsToggle(item.commentCount)}</span>
                            </button>
                          </div>

                          ${open
                            ? html`
                                <div class="m-comments">
                                  ${comments.map(
                                    (cm) => html`<div class="m-comment"><strong>${cm.displayName}</strong>：${rawHtml(cm.contentHtml)}</div>`,
                                  )}
                                  <div class="m-reply">
                                    <input placeholder="你的昵称" data-dn="${item.id}" value="${this.#draftName}">
                                    <input placeholder="写一条评论…" data-dc="${item.id}" value="${this.#draftContent.get(item.id) || ''}">
                                    <button type="button" data-send="${item.id}">发送</button>
                                  </div>
                                </div>
                              `
                            : ''}
                        </div>
                      </article>
                    `;
                  })}
                </div>
              `
            : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}

        ${this.#totalPages > 1
          ? html`
              <div class="pager">
                <button type="button" data-page="${this.#page - 1}" ${this.#page <= 1 ? 'disabled' : ''}>← ${COMMON_COPY.actions.prev}</button>
                <span>${this.#page} / ${this.#totalPages}</span>
                <button type="button" data-page="${this.#page + 1}" ${this.#page >= this.#totalPages ? 'disabled' : ''}>${COMMON_COPY.actions.next} →</button>
              </div>
            `
          : ''}
      </main>
    `;
  }

  onRendered() {
    for (const item of this.#items) {
      const prose = this.$(`yukilog-prose[data-dyn-prose="${item.id}"]`);
      if (prose) prose.contentHtml = item.contentHtml;
    }
    if (!this.#loading && this.#items.length) {
      scrollToHashTarget(this.root);
    }
    for (const img of this.$$('.m-grid img')) {
      img.addEventListener('click', () => {
        const dyn = this.#items.find((d) => d.id === img.dataset.dyn);
        if (!dyn) return;
        openImageViewer(dyn.mediaUrls, Number(img.dataset.idx));
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-like]')) {
      btn.addEventListener('click', () => void this.#like(btn.dataset.like), { signal: this.signal });
    }
    for (const btn of this.$$('[data-comments]')) {
      btn.addEventListener('click', () => void this.#toggleComments(btn.dataset.comments), { signal: this.signal });
    }
    for (const input of this.$$('[data-dn]')) {
      input.addEventListener('input', (e) => { this.#draftName = e.target.value; }, { signal: this.signal });
    }
    for (const input of this.$$('[data-dc]')) {
      input.addEventListener('input', (e) => { this.#draftContent.set(input.dataset.dc, e.target.value); }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-send]')) {
      btn.addEventListener('click', () => void this.#submitComment(btn.dataset.send), { signal: this.signal });
    }
    for (const btn of this.$$('[data-page]')) {
      btn.addEventListener('click', () => {
        this.#page = Number(btn.dataset.page);
        void this.#load();
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-page-dynamics', YukilogPageDynamics);
