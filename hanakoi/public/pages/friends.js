/** 公开站友链页：<yukilog-page-friends> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; max-width: var(--yk-container-main); margin: 0 auto; padding: var(--yk-space-8) var(--yk-space-5) var(--yk-space-16); }
.head { margin-bottom: var(--yk-space-6); }
.head h1 { margin: 0 0 6px; font-family: var(--yk-font-serif); font-size: var(--yk-text-2xl); }
.head p { margin: 0; color: var(--yk-color-ink-muted); font-size: var(--yk-text-sm); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: var(--yk-space-4); margin-bottom: var(--yk-space-10); }
.friend-link { display: flex; align-items: center; gap: var(--yk-space-3); }
.avatar { width: 48px; height: 48px; border-radius: 50%; object-fit: cover; flex: none; background: var(--yk-color-surface-muted); }
.name { font-weight: 700; font-size: var(--yk-text-md); }
.host { font-family: var(--yk-font-mono); font-size: 11px; color: var(--yk-color-ink-faint); }
.desc { margin: 4px 0 0; font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); }
.form { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--yk-space-3); }
@media (max-width: 680px) { .form-grid { grid-template-columns: 1fr; } }
`;

export class YukilogPageFriends extends YukilogElement {
  static styles = [STYLES];

  #items = [];
  #loading = true;
  #form = { name: '', url: '', email: '', avatar_url: '', description: '' };

  onConnect() {
    void this.#load();
  }

  async #load() {
    try {
      const res = await publicApi.friends();
      this.#items = res.items || [];
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  async #apply(event) {
    event.preventDefault();
    if (!this.#form.name.trim() || !this.#form.url.trim() || !this.#form.email.trim()) {
      return toast.error('请填写站点名称、地址和联系邮箱');
    }
    try {
      await publicApi.applyFriendLink({
        name: this.#form.name.trim(),
        url: this.#form.url.trim(),
        email: this.#form.email.trim(),
        avatar_url: this.#form.avatar_url.trim() || null,
        description: this.#form.description.trim() || null,
      });
      this.#form = { name: '', url: '', email: '', avatar_url: '', description: '' };
      toast.success(PUBLIC_COPY.friends.submitted);
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  template() {
    const c = PUBLIC_COPY.friends;
    return html`
      <header class="head">
        <h1>${c.title}</h1>
        <p>${c.lead}</p>
      </header>

      ${this.#loading
        ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
        : this.#items.length
          ? html`<div class="grid">
              ${this.#items.map(
                (item) => html`
                  <yukilog-card padding="md" interactive>
                    <a class="friend-link" href="${item.url}" target="_blank" rel="noopener noreferrer">
                      <img class="avatar" src="${item.avatarUrl}" alt="${item.name}" loading="lazy">
                      <div style="min-width:0">
                        <div class="name">${item.name}</div>
                        <div class="host">${item.host}</div>
                        ${item.description ? html`<p class="desc">${item.description}</p>` : ''}
                      </div>
                    </a>
                  </yukilog-card>
                `,
              )}
            </div>`
          : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}

      <yukilog-panel title="${c.applyTitle}" subtitle="${c.applyLead}" id="apply">
        <form class="form" id="friend-form">
          <div class="form-grid">
            <yukilog-input label="${c.fieldName}" data-ff="name" required value="${this.#form.name}"></yukilog-input>
            <yukilog-input label="${c.fieldUrl}" type="url" placeholder="https://" data-ff="url" required value="${this.#form.url}"></yukilog-input>
            <yukilog-input label="${c.fieldEmail}" type="email" data-ff="email" required value="${this.#form.email}"></yukilog-input>
            <yukilog-input label="${c.fieldAvatar}" type="url" placeholder="https://" data-ff="avatar_url" value="${this.#form.avatar_url}"></yukilog-input>
          </div>
          <yukilog-input label="${c.fieldDesc}" data-ff="description" value="${this.#form.description}"></yukilog-input>
          <div><yukilog-button tone="primary" type="submit">${c.submit}</yukilog-button></div>
        </form>
      </yukilog-panel>
    `;
  }

  onRendered() {
    const form = this.$('#friend-form');
    if (!form) return;
    for (const key of ['name', 'url', 'email', 'avatar_url', 'description']) {
      form.querySelector(`[data-ff="${key}"]`)?.addEventListener('input', (e) => { this.#form[key] = e.detail.value; }, { signal: this.signal });
    }
    form.addEventListener('submit', (e) => void this.#apply(e), { signal: this.signal });
  }
}

defineElement('yukilog-page-friends', YukilogPageFriends);
