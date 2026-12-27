/**
 * <yukilog-subscribe-modal>：全站统一订阅中心弹窗（RSS 全源一键复制 + 独立分项邮件订阅）。
 * - 所有 UI 文案收敛于 PUBLIC_COPY.subscribe，零散落硬编码；
 * - 文章、系列、动态三项独立可选；右栏卡片与左栏严丝合缝等高对齐。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./subscribe-modal.css', import.meta.url));

export function openSubscribeModal(options = {}) {
  window.dispatchEvent(new CustomEvent('yukilog:open-subscribe', { detail: options }));
}

export class YukilogSubscribeModal extends YukilogElement {
  static styles = [sheet];

  #site = null;
  #open = false;
  #focusSeriesSlug = '';
  #seriesList = [];
  #seriesLoaded = false;
  #seriesQuery = '';
  #email = '';
  #subArticles = true;
  #subSeries = true;
  #subDynamics = true;
  #busy = false;
  #prevOverflow = '';
  #scrollLocked = false;

  set site(val) {
    this.#site = val;
    if (this.#open) this.requestRender();
  }

  #setOpen(next) {
    const target = Boolean(next);
    if (target === this.#open) return;
    this.#open = target;
    this.#syncScrollLock();
    this.requestRender();
  }

  #syncScrollLock() {
    const docEl = document.documentElement;
    if (this.#open) {
      if (!this.#scrollLocked) {
        this.#prevOverflow = docEl.style.overflow;
        docEl.style.overflow = 'hidden';
        docEl.dataset.ykModalOpen = '1';
        this.#scrollLocked = true;
      }
    } else if (this.#scrollLocked) {
      docEl.style.overflow = this.#prevOverflow;
      delete docEl.dataset.ykModalOpen;
      this.#scrollLocked = false;
    }
  }

  #findScrollableParent(event) {
    const path = event.composedPath?.() || [];
    for (const node of path) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.classList?.contains('rss-series-scroll') || node.classList?.contains('body')) {
        if (node.scrollHeight > node.clientHeight + 1) return node;
      }
      if (node.classList?.contains('mask')) break;
    }
    return null;
  }

  onDisconnect() {
    if (this.#scrollLocked) {
      document.documentElement.style.overflow = this.#prevOverflow;
      delete document.documentElement.dataset.ykModalOpen;
      this.#scrollLocked = false;
    }
  }

  onConnect() {
    window.addEventListener(
      'yukilog:open-subscribe',
      (e) => {
        this.#focusSeriesSlug = e.detail?.focusSeriesSlug || '';
        this.#seriesQuery = '';
        this.#setOpen(true);
        if (!this.#seriesLoaded) {
          this.#seriesLoaded = true;
          void publicApi.seriesList().then((res) => {
            this.#seriesList = res.items || [];
            if (this.#open) this.requestRender();
          }).catch(() => {});
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (this.#open && e.key === 'Escape') {
          this.#setOpen(false);
        }
      },
      { signal: this.signal },
    );
  }

  async #copyUrl(path) {
    const copy = PUBLIC_COPY.subscribe;
    const full = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(full);
      toast.success(copy.copiedUrl(path));
    } catch {
      toast.error(copy.copyFailed);
    }
  }

  async #submitMail(event) {
    event.preventDefault();
    if (this.#busy) return;
    const copy = PUBLIC_COPY.subscribe;
    if (!this.#subArticles && !this.#subSeries && !this.#subDynamics) {
      return toast.error(copy.selectOne);
    }
    if (!this.#email.trim()) {
      return toast.error(copy.enterEmail);
    }
    if (!this.#site?.mailEnabled) {
      return toast.info(copy.mailUnavailable);
    }
    this.#busy = true;
    this.requestRender();
    try {
      await publicApi.subscribe({
        email: this.#email.trim(),
        subscribe_articles: this.#subArticles,
        subscribe_series: this.#subSeries,
        subscribe_dynamics: this.#subDynamics,
      });
      this.#email = '';
      toast.success(copy.submitted);
      this.#setOpen(false);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#busy = false;
      this.requestRender();
    }
  }

  #filteredSeries() {
    const q = this.#seriesQuery.trim().toLowerCase();
    const sorted = [...this.#seriesList].sort((a, b) => {
      if (a.slug === this.#focusSeriesSlug) return -1;
      if (b.slug === this.#focusSeriesSlug) return 1;
      return 0;
    });
    if (!q) return sorted;
    return sorted.filter(
      (s) => s.name.toLowerCase().includes(q) || s.slug.toLowerCase().includes(q),
    );
  }

  #renderSeriesRows() {
    const host = this.$('#series-rss-list');
    if (!host) return;
    const copy = PUBLIC_COPY.subscribe;
    const origin = window.location.origin;
    const list = this.#filteredSeries();
    renderInto(
      host,
      list.length
        ? html`${list.map((s) => {
            const path = `/feeds/series/${s.slug}.xml`;
            const focused = s.slug === this.#focusSeriesSlug;
            return html`
              <div class="rss-row ${focused ? 'is-focus' : ''}">
                <div class="rss-info">
                  <span class="rss-label">${s.name}</span>
                  <span class="rss-url">${origin}${path}</span>
                </div>
                <div class="rss-actions">
                  <yukilog-button size="xs" tone="secondary" pill data-copy="${path}">
                    <yukilog-icon name="copy" size="12"></yukilog-icon>
                    <span>${copy.copyBtn}</span>
                  </yukilog-button>
                  <a class="mini-btn" href="${path}" target="_blank" rel="noopener">${copy.openBtn}</a>
                </div>
              </div>
            `;
          })}`
        : html`<p class="mail-note">${copy.rssSeriesEmpty}</p>`,
    );
    for (const btn of host.querySelectorAll('[data-copy]')) {
      btn.addEventListener('click', () => void this.#copyUrl(btn.dataset.copy), { signal: this.signal });
    }
  }

  template() {
    if (!this.#open) return '';

    const copy = PUBLIC_COPY.subscribe;
    const origin = window.location.origin;
    const coreFeeds = [
      { label: copy.rssAll, path: '/feed.xml' },
      { label: copy.rssArticles, path: '/feeds/articles.xml' },
      { label: copy.rssSeries, path: '/feeds/series.xml' },
      { label: copy.rssDynamics, path: '/feeds/dynamics.xml' },
    ];

    return html`
      <div class="mask" data-act="close" role="dialog" aria-modal="true" aria-label="${copy.title}">
        <div class="dialog" data-stop>
          <header class="head">
            <div class="head-title">
              <yukilog-icon name="bell" size="20"></yukilog-icon>
              <h2>${copy.title}</h2>
              <span class="head-badge">${copy.badge}</span>
            </div>
            <yukilog-button icon size="sm" tone="ghost" pill data-act="close" aria-label="${copy.closeAria}">
              <yukilog-icon name="close" size="18"></yukilog-icon>
            </yukilog-button>
          </header>

          <div class="body">
            <section class="col col-rss">
              <h3 class="col-title"><yukilog-icon name="rss" size="15"></yukilog-icon>${copy.rssHeading}</h3>
              <div class="rss-group">
                ${coreFeeds.map(
                  (f) => html`
                    <div class="rss-row">
                      <div class="rss-info">
                        <span class="rss-label">${f.label}</span>
                        <span class="rss-url">${origin}${f.path}</span>
                      </div>
                      <div class="rss-actions">
                        <yukilog-button size="xs" tone="secondary" pill data-copy="${f.path}">
                          <yukilog-icon name="copy" size="12"></yukilog-icon>
                          <span>${copy.copyBtn}</span>
                        </yukilog-button>
                        <a class="mini-btn" href="${f.path}" target="_blank" rel="noopener">${copy.openBtn}</a>
                      </div>
                    </div>
                  `,
                )}
              </div>

              ${this.#seriesList.length
                ? html`
                    <div class="rss-sub-head">
                      <p class="rss-subhead">${copy.rssSeriesSubhead(this.#seriesList.length)}</p>
                      ${this.#seriesList.length > 4
                        ? html`<yukilog-input class="series-filter" type="search" id="series-filter" placeholder="${copy.rssSeriesFilterPlaceholder}" value="${this.#seriesQuery}"></yukilog-input>`
                        : ''}
                    </div>
                    <div class="rss-series-scroll" id="series-rss-list"></div>
                  `
                : ''}
            </section>

            <section class="col col-mail">
              <h3 class="col-title"><yukilog-icon name="mail" size="15"></yukilog-icon>${copy.mailHeading}</h3>
              <div class="mail-card">
                <p class="mail-lead">${copy.lead}</p>

                <form class="mail-form" id="sub-modal-form" novalidate>
                  <yukilog-input
                    type="email"
                    id="sub-modal-email"
                    placeholder="${copy.emailPlaceholder}"
                    value="${this.#email}"
                    required
                  ></yukilog-input>
                  <div class="mail-checks">
                    <yukilog-checkbox label="${copy.articles}" data-sc="articles" ${this.#subArticles ? 'checked' : ''}></yukilog-checkbox>
                    <yukilog-checkbox label="${copy.series}" data-sc="series" ${this.#subSeries ? 'checked' : ''}></yukilog-checkbox>
                    <yukilog-checkbox label="${copy.dynamics}" data-sc="dynamics" ${this.#subDynamics ? 'checked' : ''}></yukilog-checkbox>
                  </div>
                  <yukilog-button type="submit" tone="ink" size="lg" pill full ${this.#busy ? 'loading' : ''}>
                    ${this.#busy ? copy.submitting : copy.submit}
                  </yukilog-button>
                </form>

                <ul class="mail-perks">
                  ${copy.perks.map((item) => html`<li>${item}</li>`)}
                </ul>
              </div>
            </section>
          </div>
        </div>
      </div>
    `;
  }

  onRendered() {
    if (!this.#open) return;
    this.#renderSeriesRows();

    for (const el of this.$$('[data-act="close"]')) {
      el.addEventListener('click', () => {
        this.#setOpen(false);
      }, { signal: this.signal });
    }
    const mask = this.$('.mask');
    mask?.addEventListener(
      'wheel',
      (event) => {
        event.stopPropagation();
        const scroller = this.#findScrollableParent(event);
        if (!scroller) {
          event.preventDefault();
          return;
        }
        const atTop = scroller.scrollTop <= 0 && event.deltaY < 0;
        const atBottom =
          scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 && event.deltaY > 0;
        if (atTop || atBottom) event.preventDefault();
      },
      { passive: false, signal: this.signal },
    );
    mask?.addEventListener(
      'touchmove',
      (event) => {
        event.stopPropagation();
        if (!this.#findScrollableParent(event)) event.preventDefault();
      },
      { passive: false, signal: this.signal },
    );
    this.$('[data-stop]')?.addEventListener('click', (e) => e.stopPropagation(), { signal: this.signal });
    for (const btn of this.$$('[data-copy]')) {
      btn.addEventListener('click', () => void this.#copyUrl(btn.dataset.copy), { signal: this.signal });
    }
    this.$('#series-filter')?.addEventListener('input', (e) => {
      this.#seriesQuery = e.detail?.value ?? '';
      this.#renderSeriesRows();
    }, { signal: this.signal });

    const form = this.$('#sub-modal-form');
    if (form) {
      form.querySelector('#sub-modal-email')?.addEventListener('input', (e) => { this.#email = e.detail?.value ?? ''; }, { signal: this.signal });
      form.querySelector('[data-sc="articles"]')?.addEventListener('change', (e) => { this.#subArticles = e.detail.checked; }, { signal: this.signal });
      form.querySelector('[data-sc="series"]')?.addEventListener('change', (e) => { this.#subSeries = e.detail.checked; }, { signal: this.signal });
      form.querySelector('[data-sc="dynamics"]')?.addEventListener('change', (e) => { this.#subDynamics = e.detail.checked; }, { signal: this.signal });
      form.addEventListener('submit', (e) => void this.#submitMail(e), { signal: this.signal });
    }
  }
}

defineElement('yukilog-subscribe-modal', YukilogSubscribeModal);
