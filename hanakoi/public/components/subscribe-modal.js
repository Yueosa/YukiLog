/**
 * <yukilog-subscribe-modal>：全站统一订阅中心弹窗（RSS 全源一键复制 + 防风暴邮件订阅）。
 * - 单系列专属 RSS 采用限高独立滚动 + 系列多时支持搜索过滤，永不挤爆弹窗；
 * - 绝不向访客暴露内部环境变量名，邮件表单始终完整美观展示。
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
  #subDynamics = true;
  #busy = false;

  set site(val) {
    this.#site = val;
    if (this.#open) this.requestRender();
  }

  onConnect() {
    window.addEventListener(
      'yukilog:open-subscribe',
      (e) => {
        this.#focusSeriesSlug = e.detail?.focusSeriesSlug || '';
        this.#seriesQuery = '';
        this.#open = true;
        this.requestRender();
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
          this.#open = false;
          this.requestRender();
        }
      },
      { signal: this.signal },
    );
  }

  async #copyUrl(path) {
    const full = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(full);
      toast.success(`已复制订阅地址：${path}`);
    } catch {
      toast.error('复制失败，请手动复制地址');
    }
  }

  async #submitMail(event) {
    event.preventDefault();
    if (this.#busy) return;
    if (!this.#subArticles && !this.#subDynamics) {
      return toast.error(PUBLIC_COPY.subscribe.selectOne);
    }
    if (!this.#email.trim()) {
      return toast.error('请输入邮箱地址');
    }
    if (!this.#site?.mailEnabled) {
      return toast.info('邮件推送暂未开放，欢迎先使用左侧 RSS 订阅');
    }
    this.#busy = true;
    this.requestRender();
    try {
      await publicApi.subscribe({
        email: this.#email.trim(),
        subscribe_articles: this.#subArticles,
        subscribe_dynamics: this.#subDynamics,
      });
      this.#email = '';
      toast.success(PUBLIC_COPY.subscribe.submitted);
      this.#open = false;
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
                  <button type="button" class="mini-btn" data-copy="${path}">
                    <yukilog-icon name="copy" size="12"></yukilog-icon>复制
                  </button>
                  <a class="mini-btn" href="${path}" target="_blank" rel="noopener">打开</a>
                </div>
              </div>
            `;
          })}`
        : html`<p class="mail-note">没有找到匹配的系列。</p>`,
    );
    for (const btn of host.querySelectorAll('[data-copy]')) {
      btn.addEventListener('click', () => void this.#copyUrl(btn.dataset.copy), { signal: this.signal });
    }
  }

  template() {
    if (!this.#open) return '';

    const origin = window.location.origin;
    const coreFeeds = [
      { label: '全站更新（文章 + 系列 + 动态）', path: '/feed.xml' },
      { label: '全部文章', path: '/feeds/articles.xml' },
      { label: '全部系列', path: '/feeds/series.xml' },
      { label: '全部动态', path: '/feeds/dynamics.xml' },
    ];

    return html`
      <div class="mask" data-act="close" role="dialog" aria-modal="true" aria-label="订阅中心">
        <div class="dialog" data-stop>
          <header class="head">
            <div class="head-title">
              <yukilog-icon name="bell" size="20"></yukilog-icon>
              <h2>订阅中心</h2>
              <span class="head-badge">RSS · MAIL</span>
            </div>
            <button type="button" class="close-btn" data-act="close" aria-label="关闭">
              <yukilog-icon name="close" size="18"></yukilog-icon>
            </button>
          </header>

          <div class="body">
            <section>
              <h3 class="col-title"><yukilog-icon name="rss" size="15"></yukilog-icon>RSS 订阅源</h3>
              <div class="rss-group">
                ${coreFeeds.map(
                  (f) => html`
                    <div class="rss-row">
                      <div class="rss-info">
                        <span class="rss-label">${f.label}</span>
                        <span class="rss-url">${origin}${f.path}</span>
                      </div>
                      <div class="rss-actions">
                        <button type="button" class="mini-btn" data-copy="${f.path}">
                          <yukilog-icon name="copy" size="12"></yukilog-icon>复制
                        </button>
                        <a class="mini-btn" href="${f.path}" target="_blank" rel="noopener">打开</a>
                      </div>
                    </div>
                  `,
                )}
              </div>

              ${this.#seriesList.length
                ? html`
                    <div class="rss-sub-head">
                      <p class="rss-subhead">单系列专属 RSS（${this.#seriesList.length}）</p>
                      ${this.#seriesList.length > 4
                        ? html`<input class="series-filter" type="search" id="series-filter" placeholder="筛选系列…" value="${this.#seriesQuery}">`
                        : ''}
                    </div>
                    <div class="rss-series-scroll" id="series-rss-list"></div>
                  `
                : ''}
            </section>

            <section>
              <h3 class="col-title"><yukilog-icon name="mail" size="15"></yukilog-icon>邮件提醒</h3>
              <div class="mail-card">
                <p class="mail-lead">
                  新内容发布后自动进入 <strong>10 分钟静默合并窗口</strong>：批量更新会自动整合为同一封合集邮件，不刷屏打扰；每封邮件末尾均支持一键退订。
                </p>

                <form class="mail-form" id="sub-modal-form">
                  <input type="email" placeholder="you@example.com" value="${this.#email}" required>
                  <div class="mail-checks">
                    <yukilog-checkbox label="文章更新（含连载系列新篇）" data-sc="articles" ${this.#subArticles ? 'checked' : ''}></yukilog-checkbox>
                    <yukilog-checkbox label="动态更新" data-sc="dynamics" ${this.#subDynamics ? 'checked' : ''}></yukilog-checkbox>
                  </div>
                  <button type="submit" class="submit-btn" ${this.#busy ? 'disabled' : ''}>发送确认邮件</button>
                </form>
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
        this.#open = false;
        this.requestRender();
      }, { signal: this.signal });
    }
    this.$('[data-stop]')?.addEventListener('click', (e) => e.stopPropagation(), { signal: this.signal });
    for (const btn of this.$$('[data-copy]')) {
      btn.addEventListener('click', () => void this.#copyUrl(btn.dataset.copy), { signal: this.signal });
    }
    this.$('#series-filter')?.addEventListener('input', (e) => {
      this.#seriesQuery = e.target.value;
      this.#renderSeriesRows();
    }, { signal: this.signal });

    const form = this.$('#sub-modal-form');
    if (form) {
      form.querySelector('input[type="email"]')?.addEventListener('input', (e) => { this.#email = e.target.value; }, { signal: this.signal });
      form.querySelector('[data-sc="articles"]')?.addEventListener('change', (e) => { this.#subArticles = e.detail.checked; }, { signal: this.signal });
      form.querySelector('[data-sc="dynamics"]')?.addEventListener('change', (e) => { this.#subDynamics = e.detail.checked; }, { signal: this.signal });
      form.addEventListener('submit', (e) => void this.#submitMail(e), { signal: this.signal });
    }
  }
}

defineElement('yukilog-subscribe-modal', YukilogSubscribeModal);
