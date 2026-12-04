/**
 * 公开站友链页：<yukilog-page-friends>（方案 A：固定紧凑刊头 + 左 2 列名片墙 + 右常驻本站名片一键复制与实时预览申请表）
 * - 支持刊头右下角「随机串门 ↗」随机访问同行者小站；
 * - 零抖动局部更新：表单实时预览只更新预览卡节点，不重建输入框失去焦点。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { animateStagger } from '../../shared/core/motion.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./friends.css', import.meta.url));

function hostOf(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return 'your-site.example';
  try {
    return new URL(s.includes('://') ? s : `https://${s}`).host;
  } catch {
    return s.replace(/^https?:\/\//, '').split('/')[0] || 'your-site.example';
  }
}

export class YukilogPageFriends extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #items = [];
  #loading = true;
  #mobileOpen = false;
  #submitting = false;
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

  #wanderRandom() {
    if (!this.#items.length) return;
    const pick = this.#items[Math.floor(Math.random() * this.#items.length)];
    toast.info(`正在前往「${pick.name}」串门 ↗`);
    window.open(pick.url, '_blank', 'noopener,noreferrer');
  }

  async #copyMyCard() {
    const title = this.#site?.siteTitle || 'YukiLog';
    const origin = window.location.origin;
    const avatar = this.#site?.avatarUrl || `${origin}/favicon.ico`;
    const desc = this.#site?.heroQuote || this.#site?.siteDescription || PUBLIC_COPY.hero.defaultQuote;
    const text = `站点名称：${title}\n站点地址：${origin}\n头像链接：${avatar}\n站点简介：${desc}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success('已复制本站友链名片，直接粘贴即可！');
    } catch {
      toast.error('复制失败，请手动复制');
    }
  }

  #syncPreviewCard() {
    const box = this.$('#apply-preview');
    if (!box) return;
    const name = this.#form.name.trim() || '你的站点名称';
    const host = hostOf(this.#form.url);
    const avatar = this.#form.avatar_url.trim();
    const desc = this.#form.description.trim() || '这里会展示你的一句话简介…';

    renderInto(
      box,
      html`
        <span class="friend-avatar" style="background:${paletteFor(name)}">
          ${name.slice(0, 1)}
          ${avatar ? html`<img src="${avatar}" alt="" data-fallback-img>` : ''}
        </span>
        <div class="friend-copy">
          <div class="my-title">${name}</div>
          <span class="my-url">${host}</span>
          <p class="my-desc">${desc}</p>
        </div>
        <span class="preview-tag">预览</span>
      `,
    );
    box.querySelector('img[data-fallback-img]')?.addEventListener('error', (e) => e.currentTarget.remove(), { once: true });
  }

  async #apply(event) {
    event.preventDefault();
    if (this.#submitting) return;
    if (!this.#form.name.trim() || !this.#form.url.trim() || !this.#form.email.trim()) {
      return toast.error('请填写站点名称、地址和联系邮箱');
    }
    this.#submitting = true;
    this.requestRender();
    try {
      await publicApi.applyFriendLink({
        name: this.#form.name.trim(),
        url: this.#form.url.trim(),
        email: this.#form.email.trim(),
        avatar_url: this.#form.avatar_url.trim() || null,
        description: this.#form.description.trim() || null,
      });
      this.#form = { name: '', url: '', email: '', avatar_url: '', description: '' };
      this.#mobileOpen = false;
      toast.success(PUBLIC_COPY.friends.submitted);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      this.requestRender();
    }
  }

  template() {
    const c = PUBLIC_COPY.friends;
    const bg = this.#site?.mastheadUrl || '';
    const myTitle = this.#site?.siteTitle || 'YukiLog';
    const myOrigin = window.location.origin;
    const myAvatar = this.#site?.avatarUrl || '';
    const myDesc = this.#site?.heroQuote || this.#site?.siteDescription || PUBLIC_COPY.hero.defaultQuote;

    return html`
      <main class="inner-page ${bg ? '' : 'no-head-bg'}">
        <yukilog-page-head kicker="YukiLog — Friends" title="${c.title}" lead="${c.lead}" bg="${bg}" compact>
          <span slot="top-right" class="head-stat">共 ${this.#items.length} 位同行者</span>
          <div slot="bottom-right" class="head-actions">
            <button type="button" class="wander-btn mobile-apply-btn" data-act="open-drawer">
              <yukilog-icon name="plus" size="14"></yukilog-icon>
              <span>交换友链</span>
            </button>
            <button type="button" class="wander-btn" data-act="wander" ${this.#items.length ? '' : 'disabled'}>
              <yukilog-icon name="shuffle" size="14"></yukilog-icon>
              <span>随机串门 ↗</span>
            </button>
          </div>
        </yukilog-page-head>

        <div class="friends-stage">
          <section class="wall-pane" aria-label="友链名片墙">
            ${this.#loading
              ? html`<yukilog-skeleton lines="6" height="32"></yukilog-skeleton>`
              : this.#items.length
                ? html`
                    <div class="friends-grid">
                      ${this.#items.map(
                        (item) => html`
                          <a class="friend-card" href="${item.url}" target="_blank" rel="noopener noreferrer">
                            <span class="friend-avatar" style="background:${paletteFor(item.name)}">
                              ${item.name.slice(0, 1)}
                              ${item.avatarUrl ? html`<img src="${item.avatarUrl}" alt="${item.name}" loading="lazy" data-fallback-img>` : ''}
                            </span>
                            <div class="friend-copy">
                              <div class="friend-head">
                                <h3><span>${item.name}</span></h3>
                                <span class="ext-arrow" aria-hidden="true">↗</span>
                              </div>
                              <span class="furl">${item.host}</span>
                              ${item.description ? html`<p>${item.description}</p>` : ''}
                            </div>
                          </a>
                        `,
                      )}
                    </div>
                  `
                : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`}
          </section>

          <div class="drawer-backdrop ${this.#mobileOpen ? 'is-open' : ''}" data-act="close-drawer"></div>

          <aside class="exchange-pane ${this.#mobileOpen ? 'is-mobile-open' : ''}" id="apply" aria-label="交换友链">
            <section class="side-card">
              <div class="side-head">
                <h2>本站名片</h2>
                <div style="display:flex;gap:6px;align-items:center">
                  <button type="button" class="copy-site-btn" data-act="copy-site">
                    <yukilog-icon name="copy" size="12"></yukilog-icon>复制信息
                  </button>
                  <button type="button" class="drawer-close" data-act="close-drawer" aria-label="关闭">
                    <yukilog-icon name="close" size="15"></yukilog-icon>
                  </button>
                </div>
              </div>
              <div class="my-card">
                <span class="friend-avatar" style="background:${paletteFor(myTitle)}">
                  ${myTitle.slice(0, 1)}
                  ${myAvatar ? html`<img src="${myAvatar}" alt="${myTitle}" data-fallback-img>` : ''}
                </span>
                <div class="friend-copy">
                  <div class="my-title">${myTitle}</div>
                  <span class="my-url">${myOrigin}</span>
                  <p class="my-desc">${myDesc}</p>
                </div>
              </div>
            </section>

            <section class="side-card apply-card">
              <div class="side-head" style="margin-bottom:0">
                <h2>${c.applyTitle}</h2>
              </div>

              <div class="preview-box" id="apply-preview"></div>

              <form class="apply-form" id="friend-form">
                <input data-ff="name" placeholder="站点名称 *" required value="${this.#form.name}">
                <input type="url" data-ff="url" placeholder="站点地址 https:// *" required value="${this.#form.url}">
                <input type="email" data-ff="email" placeholder="联系邮箱（不公开）*" required value="${this.#form.email}">
                <input type="url" data-ff="avatar_url" placeholder="头像链接（可选）" value="${this.#form.avatar_url}">
                <textarea class="wide" rows="2" data-ff="description" placeholder="一句话简介（可选）">${this.#form.description}</textarea>
                <button type="submit" class="apply-submit" ${this.#submitting ? 'disabled' : ''}>${c.submit}</button>
              </form>
              <p class="apply-note">提交后经审核展示，可先在贵站添加上方本站名片。</p>
            </section>
          </aside>
        </div>
      </main>
    `;
  }

  onRendered() {
    this.#syncPreviewCard();

    if (!this.#loading && this.#items.length) {
      animateStagger(this.$$('.friend-card'), { direction: 0, stagger: 28, distance: 16 });
    }

    for (const img of this.$$('img[data-fallback-img]')) {
      img.addEventListener('error', () => img.remove(), { once: true, signal: this.signal });
    }

    this.$('[data-act="wander"]')?.addEventListener('click', () => this.#wanderRandom(), { signal: this.signal });
    this.$('[data-act="copy-site"]')?.addEventListener('click', () => void this.#copyMyCard(), { signal: this.signal });
    this.$('[data-act="open-drawer"]')?.addEventListener('click', () => {
      this.#mobileOpen = true;
      this.requestRender();
    }, { signal: this.signal });
    for (const el of this.$$('[data-act="close-drawer"]')) {
      el.addEventListener('click', () => {
        this.#mobileOpen = false;
        this.requestRender();
      }, { signal: this.signal });
    }

    const form = this.$('#friend-form');
    if (form) {
      for (const key of ['name', 'url', 'email', 'avatar_url', 'description']) {
        form.querySelector(`[data-ff="${key}"]`)?.addEventListener('input', (e) => {
          this.#form[key] = e.target.value;
          this.#syncPreviewCard();
        }, { signal: this.signal });
      }
      form.addEventListener('submit', (e) => void this.#apply(e), { signal: this.signal });
    }
  }
}

defineElement('yukilog-page-friends', YukilogPageFriends);
