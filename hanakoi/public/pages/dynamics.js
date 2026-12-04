/** 公开站动态时间线页：<yukilog-page-dynamics> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html, rawHtml } from '../../shared/core/html.js';
import { formatDate, relTime } from '../../shared/core/format.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; max-width: var(--yk-container-narrow); margin: 0 auto; padding: var(--yk-space-8) var(--yk-space-5) var(--yk-space-16); }
.head { margin-bottom: var(--yk-space-6); }
.head h1 { margin: 0 0 6px; font-family: var(--yk-font-serif); font-size: var(--yk-text-2xl); }
.head p { margin: 0; color: var(--yk-color-ink-muted); font-size: var(--yk-text-sm); }
.list { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.card-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--yk-space-3); font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); }
.gallery { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: var(--yk-space-3); }
.gallery.count-1 { grid-template-columns: minmax(0, 360px); }
.gallery.count-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.gallery img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: var(--yk-radius-sm); cursor: zoom-in; display: block; }
.gallery.count-1 img { aspect-ratio: auto; max-height: 360px; }
.foot { display: flex; align-items: center; gap: var(--yk-space-3); margin-top: var(--yk-space-4); padding-top: var(--yk-space-3); border-top: 1px solid var(--yk-color-border); }
.comments { margin-top: var(--yk-space-3); padding-top: var(--yk-space-3); border-top: 1px dashed var(--yk-color-border); display: flex; flex-direction: column; gap: var(--yk-space-2); }
.cm-row { font-size: var(--yk-text-xs); padding: 6px 10px; border-radius: var(--yk-radius-sm); background: var(--yk-color-surface-subtle); }
.cm-form { display: flex; flex-direction: column; gap: var(--yk-space-2); margin-top: var(--yk-space-2); }
.pager { display: flex; align-items: center; justify-content: center; gap: var(--yk-space-3); margin-top: var(--yk-space-6); }
`;

export class YukilogPageDynamics extends YukilogElement {
  static styles = [STYLES];

  #items = [];
  #page = 1;
  #totalPages = 1;
  #loading = true;
  #openComments = new Map(); // dynamicId -> comments[]
  #draftName = '';
  #draftContent = new Map();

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
    return html`
      <header class="head">
        <h1>${c.title}</h1>
        <p>${c.lead}</p>
      </header>

      ${this.#loading
        ? html`<yukilog-skeleton lines="6" height="32"></yukilog-skeleton>`
        : this.#items.length
          ? html`<div class="list">
              ${this.#items.map((item) => {
                const count = item.mediaUrls?.length || 0;
                const open = this.#openComments.has(item.id);
                const comments = this.#openComments.get(item.id) || [];
                return html`
                  <yukilog-card padding="md" id="dynamic-${item.id}">
                    <div class="card-head">
                      <time title="${formatDate(item.createdAt, { withTime: true })}">${relTime(item.createdAt)}</time>
                      ${item.mood ? html`<yukilog-badge tone="secondary">${item.mood}</yukilog-badge>` : ''}
                    </div>
                    <yukilog-prose data-dyn-prose="${item.id}"></yukilog-prose>
                    ${count
                      ? html`<div class="gallery count-${Math.min(count, 3)}">
                          ${item.mediaUrls.map((url, idx) => html`
                            <img
                              src="${item.mediaCardUrls?.[idx] || url}"
                              data-dyn="${item.id}"
                              data-idx="${idx}"
                              alt=""
                              loading="lazy"
                            >
                          `)}
                        </div>`
                      : ''}
                    <div class="foot">
                      <yukilog-button size="sm" tone="ghost" data-like="${item.id}">
                        <yukilog-icon name="heart" size="14"></yukilog-icon>${item.likes}
                      </yukilog-button>
                      <yukilog-button size="sm" tone="ghost" data-comments="${item.id}">
                        <yukilog-icon name="comment" size="14"></yukilog-icon>${c.commentsToggle(item.commentCount)}
                      </yukilog-button>
                    </div>
                    ${open
                      ? html`<div class="comments">
                          ${comments.map(
                            (cm) => html`<div class="cm-row"><strong>${cm.displayName}</strong>：${rawHtml(cm.contentHtml)}</div>`,
                          )}
                          <div class="cm-form">
                            <yukilog-input placeholder="你的昵称" data-dn="${item.id}" value="${this.#draftName}"></yukilog-input>
                            <yukilog-input placeholder="写一条评论…" data-dc="${item.id}" value="${this.#draftContent.get(item.id) || ''}"></yukilog-input>
                            <div><yukilog-button size="sm" tone="primary" data-send="${item.id}">发表评论</yukilog-button></div>
                          </div>
                        </div>`
                      : ''}
                  </yukilog-card>
                `;
              })}
            </div>`
          : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}

      ${this.#totalPages > 1
        ? html`<div class="pager">
            <yukilog-button size="sm" data-page="${this.#page - 1}" ${this.#page <= 1 ? 'disabled' : ''}>${COMMON_COPY.actions.prev}</yukilog-button>
            <yukilog-badge>${this.#page} / ${this.#totalPages}</yukilog-badge>
            <yukilog-button size="sm" data-page="${this.#page + 1}" ${this.#page >= this.#totalPages ? 'disabled' : ''}>${COMMON_COPY.actions.next}</yukilog-button>
          </div>`
        : ''}
    `;
  }

  onRendered() {
    for (const item of this.#items) {
      const prose = this.$(`yukilog-prose[data-dyn-prose="${item.id}"]`);
      if (prose) prose.contentHtml = item.contentHtml;
    }
    for (const img of this.$$('.gallery img')) {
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
      input.addEventListener('input', (e) => { this.#draftName = e.detail.value; }, { signal: this.signal });
    }
    for (const input of this.$$('[data-dc]')) {
      input.addEventListener('input', (e) => { this.#draftContent.set(input.dataset.dc, e.detail.value); }, { signal: this.signal });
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
