/** 公开站动态时间线页：<yukilog-page-dynamics>
 * 还原原版左竖线蓝/粉圆点时间线 + 朋友圈形态卡片 + 九宫格灯箱 + 内联评论胶囊输入框。 */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html, rawHtml } from '../../shared/core/html.js';
import { formatDate, relTime } from '../../shared/core/format.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host {
  display: block;
}
.inner-page {
  width: min(1180px, calc(100% - 64px));
  min-height: 100dvh;
  margin: 0 auto;
  padding: 120px 0 96px;
}
.page-head {
  margin-bottom: 52px;
  padding-bottom: 36px;
  border-bottom: 1px solid var(--yk-color-border);
}
.page-head.has-bg {
  position: relative;
  overflow: hidden;
  padding: 40px 36px 36px;
  border-bottom: 0;
  border-radius: 20px;
  background-position: center;
  background-size: cover;
}
.page-head.has-bg::after {
  position: absolute;
  inset: 0;
  content: '';
  background: linear-gradient(180deg, rgb(10 14 20 / 12%) 0%, rgb(10 14 20 / 56%) 100%);
}
.page-head.has-bg > * { position: relative; z-index: 1; }
.page-head .kicker {
  margin: 0 0 14px;
  color: var(--yk-color-secondary-strong);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.26em;
  text-transform: uppercase;
}
.page-head h1 {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: clamp(38px, 5vw, 54px);
  font-weight: 700;
  line-height: 1.15;
}
.page-head .inner-lede {
  max-width: 560px;
  margin: 12px 0 0;
  color: var(--yk-color-ink-muted);
  font-size: 15px;
  line-height: 1.8;
}
.page-head.has-bg h1,
.page-head.has-bg .kicker,
.page-head.has-bg .inner-lede {
  color: #ffffff;
  text-shadow: 0 2px 0 rgb(9 13 20 / 55%), 0 6px 20px rgb(9 13 20 / 35%);
}

/* 左竖线时间线 + 朋友圈卡片 */
.timeline {
  position: relative;
  max-width: 720px;
  margin: 0 auto;
}
.timeline::before {
  position: absolute;
  top: 8px;
  bottom: 0;
  left: 6px;
  width: 1px;
  content: '';
  background: var(--yk-color-border);
}
.moment {
  position: relative;
  padding: 0 0 42px 34px;
}
.moment::before {
  position: absolute;
  top: 22px;
  left: 2px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  content: '';
  background: var(--yk-color-primary);
  transition: background 300ms ease, scale 300ms ease;
}
.moment:hover::before {
  background: var(--yk-color-secondary);
  scale: 1.4;
}
.moment-card {
  padding: 20px 22px 16px;
  border: 1px solid var(--yk-color-border);
  border-radius: 18px;
  background: var(--yk-color-surface);
  transition: border-color 300ms ease, box-shadow 300ms ease;
}
.moment:hover .moment-card {
  border-color: color-mix(in srgb, var(--yk-color-primary) 42%, var(--yk-color-border));
  box-shadow: 0 14px 34px -18px rgb(74 147 194 / 30%);
}
.moment-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.moment-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  object-fit: cover;
  background: linear-gradient(145deg, var(--yk-color-secondary), var(--yk-color-primary));
  color: #ffffff;
  display: grid;
  place-items: center;
  font-family: var(--yk-font-serif);
  font-size: 16px;
  flex: none;
}
.moment-who { display: flex; flex-direction: column; gap: 2px; }
.moment-author { font-size: 15px; font-weight: 700; color: var(--yk-color-ink); }
.moment-who time { color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); font-size: 11px; letter-spacing: 0.12em; }
.mood-pill {
  margin-left: auto;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--yk-color-secondary-soft);
  color: var(--yk-color-secondary-strong);
  font-size: 11.5px;
}
.m-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-top: 12px;
  max-width: 420px;
}
.m-grid.count-1 { grid-template-columns: minmax(0, 360px); }
.m-grid.count-2,
.m-grid.count-4 { grid-template-columns: repeat(2, 1fr); max-width: 320px; }
.m-grid img {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 8px;
  cursor: zoom-in;
  display: block;
  transition: scale 350ms ease;
}
.m-grid.count-1 img { aspect-ratio: auto; max-height: 360px; }
.m-grid img:hover { scale: 1.03; }
.mfoot {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-top: 14px;
  color: var(--yk-color-ink-faint);
  font-size: 12px;
}
.m-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
  border: 0;
  background: none;
  color: var(--yk-color-ink-faint);
  font-size: 12.5px;
  transition: color 200ms ease;
}
.m-btn:hover { color: var(--yk-color-secondary-strong); }
.m-comments {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--yk-color-ink) 4%, var(--yk-color-page));
}
.m-comment { padding: 6px 0; font-size: 13.5px; line-height: 1.7; border-bottom: 1px dashed var(--yk-color-border); }
.m-comment:last-of-type { border-bottom: 0; }
.m-reply { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.m-reply input {
  flex: 1;
  min-width: 120px;
  padding: 8px 13px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  background: var(--yk-color-surface);
  font-size: 13px;
}
.m-reply input:focus { outline: none; border-color: var(--yk-color-primary); }
.m-reply button {
  padding: 0 18px;
  border: 0;
  border-radius: 999px;
  background: var(--yk-color-ink);
  color: #ffffff;
  font-size: 12.5px;
}
.m-reply button:hover { background: var(--yk-color-primary-strong); }

.pager { display: flex; align-items: center; justify-content: center; gap: 10px; margin-top: 40px; }
.pager button {
  padding: 7px 16px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  background: var(--yk-color-surface);
  color: var(--yk-color-ink-muted);
  font-size: 12.5px;
}
.pager button:disabled { opacity: 0.4; cursor: default; }

@media (max-width: 760px) {
  .inner-page { width: min(100% - 40px, 1180px); padding-top: 104px; }
}
`;

export class YukilogPageDynamics extends YukilogElement {
  static styles = [STYLES];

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
        <header class="page-head ${bg ? 'has-bg' : ''}" style="${bg ? `background-image:url('${bg}')` : ''}">
          <p class="kicker">YukiLog — Dynamics</p>
          <h1>${c.title}</h1>
          <p class="inner-lede">${c.lead}</p>
        </header>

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
