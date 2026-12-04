/** 公开站友链页：<yukilog-page-friends>
 * 还原原版双列精致卡片墙（hover 上浮 + 蓝粉交替阴影）+ 顶 2px 深墨线友链申请区。 */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const STYLES = `
:host { display: block; }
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
.page-head h1 { margin: 0; font-family: var(--yk-font-serif); font-size: clamp(38px, 5vw, 54px); font-weight: 700; line-height: 1.15; }
.page-head .inner-lede { max-width: 560px; margin: 12px 0 0; color: var(--yk-color-ink-muted); font-size: 15px; line-height: 1.8; }
.page-head.has-bg h1,
.page-head.has-bg .kicker,
.page-head.has-bg .inner-lede {
  color: #ffffff;
  text-shadow: 0 2px 0 rgb(9 13 20 / 55%), 0 6px 20px rgb(9 13 20 / 35%);
}

.friends-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 26px;
}
.friend {
  display: flex;
  align-items: flex-start;
  gap: 20px;
  padding: 26px 28px;
  border: 1px solid var(--yk-color-border);
  border-radius: 16px;
  background: var(--yk-color-surface);
  transition: translate 350ms cubic-bezier(0.22, 0.61, 0.36, 1), box-shadow 350ms ease, border-color 350ms ease;
}
.friend:hover {
  translate: 0 -6px;
  border-color: transparent;
}
.friend:nth-child(odd):hover { box-shadow: 0 20px 40px -14px rgb(74 147 194 / 35%); }
.friend:nth-child(even):hover { box-shadow: 0 20px 40px -14px rgb(213 127 149 / 35%); }
.friend-avatar {
  position: relative;
  display: grid;
  width: 54px;
  height: 54px;
  flex: 0 0 54px;
  place-items: center;
  overflow: hidden;
  border-radius: 50%;
  color: #ffffff;
  font-family: var(--yk-font-serif);
  font-size: 21px;
}
.friend-avatar img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: var(--yk-color-surface);
}
.friend h3 { margin: 0; font-family: var(--yk-font-serif); font-size: 19px; }
.friend .furl {
  display: block;
  margin: 2px 0 8px;
  color: var(--yk-color-primary-strong);
  font-family: var(--yk-font-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
}
.friend p { margin: 0; color: var(--yk-color-ink-muted); font-size: 13.5px; line-height: 1.8; }

.friend-apply {
  margin-top: 64px;
  padding-top: 30px;
  border-top: 2px solid var(--yk-color-ink);
}
.friend-apply .kicker {
  margin: 0;
  color: var(--yk-color-secondary-strong);
  font-family: var(--yk-font-mono);
  font-size: 11px;
  letter-spacing: 0.24em;
  text-transform: uppercase;
}
.friend-apply h2 { margin: 10px 0 12px; font-family: var(--yk-font-serif); font-size: 24px; font-weight: 700; }
.apply-lede { margin: 0 0 22px; max-width: 52ch; color: var(--yk-color-ink-muted); font-size: 13.5px; line-height: 1.9; }
.apply-form { display: grid; grid-template-columns: 1fr 1fr; gap: 16px 18px; max-width: 640px; }
.apply-form label { display: grid; gap: 8px; color: var(--yk-color-ink); font-size: 12.5px; letter-spacing: 0.06em; }
.apply-form label.wide { grid-column: 1 / -1; }
.apply-form input {
  padding: 11px 14px;
  border: 1px solid var(--yk-color-border);
  border-radius: 10px;
  background: var(--yk-color-surface);
  font-size: 13.5px;
}
.apply-form input:focus {
  outline: none;
  border-color: var(--yk-color-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--yk-color-primary) 18%, transparent);
}
.apply-form button {
  justify-self: start;
  padding: 11px 30px;
  border: 0;
  border-radius: 999px;
  background: var(--yk-color-ink);
  color: #ffffff;
  font-size: 13px;
  letter-spacing: 0.12em;
  transition: background 200ms ease, translate 200ms ease;
}
.apply-form button:hover { background: var(--yk-color-primary-strong); translate: 0 -1px; }

@media (max-width: 760px) {
  .inner-page { width: min(100% - 40px, 1180px); padding-top: 104px; }
  .friends-grid, .apply-form { grid-template-columns: 1fr; }
}
`;

export class YukilogPageFriends extends YukilogElement {
  static styles = [STYLES];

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
        <header class="page-head ${bg ? 'has-bg' : ''}" style="${bg ? `background-image:url('${bg}')` : ''}">
          <p class="kicker">YukiLog — Friends</p>
          <h1>${c.title}</h1>
          <p class="inner-lede">${c.lead}</p>
        </header>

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
