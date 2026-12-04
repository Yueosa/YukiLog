/** 公开站友链页：<yukilog-page-friends>（复用 <yukilog-page-head>，样式独立在 friends.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./friends.css', import.meta.url));

export class YukilogPageFriends extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #loading = true;
  #form = { name: '', url: '', email: '', avatar_url: '', description: '' };

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.requestRender();
  }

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
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="inner-page">
        <yukilog-page-head kicker="YukiLog — Friends" title="${c.title}" lead="${c.lead}" bg="${bg}"></yukilog-page-head>

        ${this.#loading
          ? html`<yukilog-skeleton lines="4" height="32"></yukilog-skeleton>`
          : this.#items.length
            ? html`
                <div class="friends-grid">
                  ${this.#items.map(
                    (item) => html`
                      <a class="friend" href="${item.url}" target="_blank" rel="noopener noreferrer">
                        <span class="friend-avatar" style="background:${paletteFor(item.name)}">
                          ${item.name.slice(0, 1)}
                          ${item.avatarUrl ? html`<img src="${item.avatarUrl}" alt="${item.name}" loading="lazy">` : ''}
                        </span>
                        <div style="min-width:0">
                          <h3>${item.name}</h3>
                          <span class="furl">${item.host}</span>
                          ${item.description ? html`<p>${item.description}</p>` : ''}
                        </div>
                      </a>
                    `,
                  )}
                </div>
              `
            : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}

        <section class="friend-apply" id="apply">
          <p class="kicker">APPLY</p>
          <h2>${c.applyTitle}</h2>
          <p class="apply-lede">${c.applyLead}</p>
          <form class="apply-form" id="friend-form">
            <label>${c.fieldName}<input data-ff="name" required value="${this.#form.name}"></label>
            <label>${c.fieldUrl}<input type="url" placeholder="https://" data-ff="url" required value="${this.#form.url}"></label>
            <label>${c.fieldEmail}<input type="email" data-ff="email" required value="${this.#form.email}"></label>
            <label>${c.fieldAvatar}<input type="url" placeholder="https://" data-ff="avatar_url" value="${this.#form.avatar_url}"></label>
            <label class="wide">${c.fieldDesc}<input data-ff="description" value="${this.#form.description}"></label>
            <button type="submit">${c.submit}</button>
          </form>
        </section>
      </main>
    `;
  }

  onRendered() {
    const form = this.$('#friend-form');
    if (!form) return;
    for (const key of ['name', 'url', 'email', 'avatar_url', 'description']) {
      form.querySelector(`[data-ff="${key}"]`)?.addEventListener('input', (e) => { this.#form[key] = e.target.value; }, { signal: this.signal });
    }
    form.addEventListener('submit', (e) => void this.#apply(e), { signal: this.signal });
  }
}

defineElement('yukilog-page-friends', YukilogPageFriends);
