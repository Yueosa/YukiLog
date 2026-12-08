/**
 * 公开站友链页：<yukilog-page-friends>（方案 A：固定紧凑刊头 + 左 2 列名片墙 + 右常驻本站名片一键复制与实时预览申请表）
 * - 持久化外壳 + 局部更新架构，保证表单输入零丢焦、斜切入场零重播；
 * - 樱雪斜切后分幕编排：刊头揭幕 → 左侧 2 列同行名片斜角波浪落桌 + 右侧双卡片依次滑入；
 * - 支持刊头右下角「随机串门 ↗」随机访问同行者小站。
 */

import '../components/page-head.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { animateEntrance, isReducedMotion, notifyBootPageReady, onPageReveal } from '../../shared/core/motion.js';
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
  #shellMounted = false;
  #revealed = isReducedMotion();
  #wallEntered = false;
  #mobileOpen = false;
  #submitting = false;
  #form = { name: '', url: '', email: '', avatar_url: '', description: '' };

  set site(val) {
    if (val === this.#site) return;
    this.#site = val;
    this.#syncHead();
    this.#syncMyCard();
  }

  onConnect() {
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    void this.#load();
  }

  #syncHead() {
    const pageEl = this.$('.inner-page');
    const head = this.$('yukilog-page-head');
    const stat = this.$('#friends-total-stat');
    const wanderBtn = this.$('[data-act="wander"]');
    const bg = this.#site?.mastheadUrl || '';
    if (pageEl) pageEl.classList.toggle('no-head-bg', !bg);
    if (head) head.setAttribute('bg', bg);
    if (stat) stat.textContent = PUBLIC_COPY.friends.totalStat(this.#items.length);
    if (wanderBtn) wanderBtn.disabled = !this.#items.length;
  }

  #syncMobileDrawer() {
    this.$('.drawer-backdrop')?.classList.toggle('is-open', this.#mobileOpen);
    this.$('.exchange-pane')?.classList.toggle('is-mobile-open', this.#mobileOpen);
  }

  #syncSubmitState() {
    const btn = this.$('.apply-submit');
    if (btn) btn.disabled = this.#submitting;
  }

  #syncFormInputs() {
    const form = this.$('#friend-form');
    if (!form) return;
    for (const key of ['name', 'url', 'email', 'avatar_url', 'description']) {
      const el = form.querySelector(`[data-ff="${key}"]`);
      if (el && el.value !== this.#form[key]) el.value = this.#form[key];
    }
  }

  #syncMyCard() {
    const host = this.$('#my-card-host');
    if (!host) return;
    const myTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    const myOrigin = window.location.origin;
    const myAvatar = this.#site?.avatarUrl || '';
    const myDesc = this.#site?.heroQuote || this.#site?.siteDescription || PUBLIC_COPY.hero.defaultQuote;

    renderInto(
      host,
      html`
        <span class="friend-avatar" style="background:${paletteFor(myTitle)}">
          ${myTitle.slice(0, 1)}
          ${myAvatar ? html`<img src="${myAvatar}" alt="${myTitle}" data-fallback-img>` : ''}
        </span>
        <div class="friend-copy">
          <div class="my-title">${myTitle}</div>
          <span class="my-url">${myOrigin}</span>
          <p class="my-desc">${myDesc}</p>
        </div>
      `,
    );
    host.querySelector('img[data-fallback-img]')?.addEventListener('error', (e) => e.currentTarget.remove(), { once: true });
  }

  async #load() {
    try {
      const res = await publicApi.friends();
      this.#items = res.items || [];
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.#syncHead();
      this.#renderWall();
      notifyBootPageReady();
    }
  }

  /** 首进斜切揭示后的同行名片墙分幕入场：刊头揭幕 → 左 2 列名片斜角波浪落桌 + 右双卡依次滑入。 */
  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    this.$('.inner-page')?.classList.remove('is-staging');
    this.$('yukilog-page-head')?.playEntrance();

    const pane = this.$('.exchange-pane');
    if (pane && !pane.classList.contains('is-mobile-open') && getComputedStyle(pane).display !== 'none') {
      const sideCards = this.$$('.exchange-pane .side-card');
      if (sideCards.length) {
        animateEntrance(sideCards, {
          dx: 32,
          dy: 8,
          stagger: 90,
          duration: 540,
          delayBase: 140,
          scale: 0.985,
        });
      }
    }

    if (!this.#loading && this.#items.length) {
      this.#playWallEntrance();
    }
  }

  #playWallEntrance() {
    if (this.#wallEntered) return;
    const cards = this.$$('.friend-card').slice(0, 10);
    if (!cards.length) return;
    this.#wallEntered = true;
    animateEntrance(cards, {
      dx: -12,
      dy: 22,
      duration: 500,
      delayBase: 95,
      scale: 0.955,
      delayForIndex: (i) => Math.min((Math.floor(i / 2) + (i % 2)) * 52, 340),
    });
  }

  #renderWall() {
    const pane = this.$('#wall-pane');
    if (!pane) return;
    const c = PUBLIC_COPY.friends;

    renderInto(
      pane,
      this.#loading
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
          : html`<yukilog-empty text="${c.empty}"></yukilog-empty>`,
    );

    for (const img of pane.querySelectorAll('img[data-fallback-img]')) {
      img.addEventListener('error', () => img.remove(), { once: true, signal: this.signal });
    }

    if (!this.#loading && this.#items.length && this.#revealed && !this.#wallEntered) {
      this.#playWallEntrance();
    }
  }

  #wanderRandom() {
    if (!this.#items.length) return;
    const pick = this.#items[Math.floor(Math.random() * this.#items.length)];
    toast.info(PUBLIC_COPY.friends.randomVisitToast(pick.name));
    window.open(pick.url, '_blank', 'noopener,noreferrer');
  }

  async #copyMyCard() {
    const c = PUBLIC_COPY.friends;
    const title = this.#site?.siteTitle || COMMON_COPY.brand;
    const origin = window.location.origin;
    const avatar = this.#site?.avatarUrl || `${origin}/favicon.ico`;
    const desc = this.#site?.heroQuote || this.#site?.siteDescription || PUBLIC_COPY.hero.defaultQuote;
    const text = c.cardTemplate({ title, origin, avatar, desc });
    try {
      await navigator.clipboard.writeText(text);
      toast.success(c.cardCopiedToast);
    } catch {
      toast.error(c.cardCopyFailedToast);
    }
  }

  #syncPreviewCard() {
    const box = this.$('#apply-preview');
    if (!box) return;
    const c = PUBLIC_COPY.friends;
    const name = this.#form.name.trim() || c.previewNamePlaceholder;
    const host = hostOf(this.#form.url);
    const avatar = this.#form.avatar_url.trim();
    const desc = this.#form.description.trim() || c.previewDescPlaceholder;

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
        <span class="preview-tag">${c.previewTag}</span>
      `,
    );
    box.querySelector('img[data-fallback-img]')?.addEventListener('error', (e) => e.currentTarget.remove(), { once: true });
  }

  async #apply(event) {
    event.preventDefault();
    if (this.#submitting) return;
    if (!this.#form.name.trim() || !this.#form.url.trim() || !this.#form.email.trim()) {
      return toast.error(PUBLIC_COPY.friends.requiredFieldsToast);
    }
    this.#submitting = true;
    this.#syncSubmitState();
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
      this.#syncFormInputs();
      this.#syncPreviewCard();
      this.#syncMobileDrawer();
      toast.success(PUBLIC_COPY.friends.submitted);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      this.#syncSubmitState();
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.friends;
    const bg = this.#site?.mastheadUrl || '';

    return html`
      <main class="inner-page ${bg ? '' : 'no-head-bg'} ${this.#revealed ? '' : 'is-staging'}">
        <yukilog-page-head kicker="YukiLog — Friends" title="${c.title}" lead="${c.lead}" bg="${bg}" compact ${this.#revealed ? '' : 'staged'}>
          <span slot="top-right" class="head-stat" id="friends-total-stat">${c.totalStat(this.#items.length)}</span>
          <div slot="bottom-right" class="head-actions">
            <button type="button" class="wander-btn mobile-apply-btn" data-act="open-drawer">
              <yukilog-icon name="plus" size="14"></yukilog-icon>
              <span>${c.exchangeButton}</span>
            </button>
            <button type="button" class="wander-btn" data-act="wander" ${this.#items.length ? '' : 'disabled'}>
              <yukilog-icon name="shuffle" size="14"></yukilog-icon>
              <span>${c.randomVisit}</span>
            </button>
          </div>
        </yukilog-page-head>

        <div class="friends-stage">
          <section class="wall-pane" id="wall-pane" aria-label="${c.wallAria}"></section>

          <div class="drawer-backdrop" data-act="close-drawer"></div>

          <aside class="exchange-pane" id="apply" aria-label="${c.exchangeAria}">
            <section class="side-card">
              <div class="side-head">
                <h2>${c.siteCardTitle}</h2>
                <div class="side-head-actions">
                  <button type="button" class="copy-site-btn" data-act="copy-site">
                    <yukilog-icon name="copy" size="12"></yukilog-icon>${c.copyCardBtn}
                  </button>
                  <button type="button" class="drawer-close" data-act="close-drawer" aria-label="${COMMON_COPY.actions.close}">
                    <yukilog-icon name="close" size="15"></yukilog-icon>
                  </button>
                </div>
              </div>
              <div class="my-card" id="my-card-host"></div>
            </section>

            <section class="side-card apply-card">
              <div class="side-head is-flush">
                <h2>${c.applyTitle}</h2>
              </div>

              <div class="preview-box" id="apply-preview"></div>

              <form class="apply-form" id="friend-form">
                <input data-ff="name" placeholder="${c.placeholderName}" required value="${this.#form.name}">
                <input type="url" data-ff="url" placeholder="${c.placeholderUrl}" required value="${this.#form.url}">
                <input type="email" data-ff="email" placeholder="${c.placeholderEmail}" required value="${this.#form.email}">
                <input type="url" data-ff="avatar_url" placeholder="${c.placeholderAvatar}" value="${this.#form.avatar_url}">
                <textarea class="wide" rows="2" data-ff="description" placeholder="${c.placeholderDesc}">${this.#form.description}</textarea>
                <button type="submit" class="apply-submit" ${this.#submitting ? 'disabled' : ''}>${c.submit}</button>
              </form>
              <p class="apply-note">${c.applyNote}</p>
            </section>
          </aside>
        </div>
      </main>
    `;
  }

  onRendered() {
    this.#syncHead();
    this.#syncMyCard();
    this.#syncPreviewCard();
    this.#renderWall();

    this.$('[data-act="wander"]')?.addEventListener('click', () => this.#wanderRandom(), { signal: this.signal });
    this.$('[data-act="copy-site"]')?.addEventListener('click', () => void this.#copyMyCard(), { signal: this.signal });
    this.$('[data-act="open-drawer"]')?.addEventListener('click', () => {
      this.#mobileOpen = true;
      this.#syncMobileDrawer();
    }, { signal: this.signal });
    for (const el of this.$$('[data-act="close-drawer"]')) {
      el.addEventListener('click', () => {
        this.#mobileOpen = false;
        this.#syncMobileDrawer();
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
