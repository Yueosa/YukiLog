/** 管理端文章列表页：<yukilog-admin-articles> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
}
.bar-left { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-3); flex: 1; }
.bar-left yukilog-input { width: min(300px, 100%); }
.list { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--yk-space-4);
}
.title-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-2); }
.title { margin: 0; font-size: var(--yk-text-base); font-weight: 700; cursor: pointer; }
.title:hover { color: var(--yk-color-primary-strong); }
.meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--yk-space-3);
  margin-top: 6px;
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-muted);
}
.slug { font-family: var(--yk-font-mono); color: var(--yk-color-ink-faint); }
.ops { display: flex; flex-wrap: wrap; gap: var(--yk-space-2); }
@media (max-width: 780px) { .row { grid-template-columns: 1fr; } }
`;

export class YukilogAdminArticles extends YukilogElement {
  static styles = [STYLES];

  #filter = 'all';
  #query = '';

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  template() {
    const c = ADMIN_COPY.articles;
    const catMap = new Map(adminStore.categories.map((item) => [item.id, item.name]));
    const seriesMap = new Map(adminStore.series.map((item) => [item.id, item.name]));
    const q = this.#query.trim().toLowerCase();

    const filtered = adminStore.articles.filter((art) => {
      if (this.#filter === 'published' && art.status !== 'published') return false;
      if (this.#filter === 'draft' && art.status !== 'draft') return false;
      if (this.#filter === 'featured' && !art.featured_at) return false;
      if (q && !`${art.title} ${art.slug} ${art.summary || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    return html`
      <div class="bar">
        <div class="bar-left">
          <yukilog-input placeholder="${c.searchPlaceholder}" value="${this.#query}"></yukilog-input>
          <yukilog-segmented value="${this.#filter}"></yukilog-segmented>
        </div>
        <yukilog-button tone="primary" data-act="new">
          <yukilog-icon name="plus" size="15"></yukilog-icon>
          ${c.newArticle}
        </yukilog-button>
      </div>

      ${filtered.length
        ? html`<div class="list">
            ${filtered.map(
              (art) => html`
                <yukilog-card padding="md">
                  <div class="row">
                    <div>
                      <div class="title-line">
                        <h3 class="title" data-edit="${art.id}">${art.title}</h3>
                        <yukilog-badge tone="${art.status === 'published' ? 'success' : 'warn'}">
                          ${COMMON_COPY.status[art.status] || art.status}
                        </yukilog-badge>
                        ${art.featured_at ? html`<yukilog-badge tone="secondary">${c.filterFeatured}</yukilog-badge>` : ''}
                        ${art.series_id ? html`<yukilog-badge tone="primary">${seriesMap.get(art.series_id) || '系列'}</yukilog-badge>` : ''}
                      </div>
                      <div class="meta">
                        <span class="slug">/${art.slug}</span>
                        <span>${catMap.get(art.category_id) || '未分类'}</span>
                        <span>更新于 ${formatDate(art.updated_at, { withTime: true })}</span>
                      </div>
                    </div>
                    <div class="ops">
                      <yukilog-button size="sm" data-edit="${art.id}">${COMMON_COPY.actions.edit}</yukilog-button>
                      ${art.status === 'published'
                        ? html`
                            <yukilog-button size="sm" data-feature="${art.id}" data-val="${art.featured_at ? '0' : '1'}">
                              ${art.featured_at ? c.unfeature : c.feature}
                            </yukilog-button>
                            <yukilog-button size="sm" data-withdraw="${art.id}">${c.withdraw}</yukilog-button>
                          `
                        : html`<yukilog-button size="sm" tone="primary" data-publish="${art.id}">${c.publish}</yukilog-button>`}
                      <yukilog-button size="sm" tone="danger" data-del="${art.id}" data-title="${art.title}">
                        ${COMMON_COPY.actions.delete}
                      </yukilog-button>
                    </div>
                  </div>
                </yukilog-card>
              `,
            )}
          </div>`
        : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.articles;
    const seg = this.$('yukilog-segmented');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.filterAll, count: adminStore.articles.length },
        { value: 'published', label: c.filterPublished, count: adminStore.articles.filter((a) => a.status === 'published').length },
        { value: 'draft', label: c.filterDraft, count: adminStore.articles.filter((a) => a.status === 'draft').length },
        { value: 'featured', label: c.filterFeatured, count: adminStore.articles.filter((a) => Boolean(a.featured_at)).length },
      ];
      seg.value = this.#filter;
      seg.addEventListener(
        'change',
        (e) => {
          this.#filter = e.detail.value;
          this.requestRender();
        },
        { signal: this.signal },
      );
    }

    this.$('yukilog-input')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail.value;
        this.requestRender();
      },
      { signal: this.signal },
    );
    this.$('[data-act="new"]')?.addEventListener('click', () => navigateHash('#/articles/new'), { signal: this.signal });

    for (const el of this.$$('[data-edit]')) {
      el.addEventListener('click', () => navigateHash(`#/articles/${el.dataset.edit}`), { signal: this.signal });
    }
    for (const el of this.$$('[data-publish]')) {
      el.addEventListener(
        'click',
        () =>
          void adminStore.run(async () => {
            await adminApi.publishArticle(el.dataset.publish);
            await adminStore.refreshAll();
          }, '文章已发布'),
        { signal: this.signal },
      );
    }
    for (const el of this.$$('[data-withdraw]')) {
      el.addEventListener(
        'click',
        () =>
          void adminStore.run(async () => {
            await adminApi.withdrawArticle(el.dataset.withdraw);
            await adminStore.refreshAll();
          }, '已撤回为草稿'),
        { signal: this.signal },
      );
    }
    for (const el of this.$$('[data-feature]')) {
      el.addEventListener(
        'click',
        () =>
          void adminStore.run(async () => {
            await adminApi.setArticleFeatured(el.dataset.feature, el.dataset.val === '1');
            await adminStore.refreshAll();
          }, el.dataset.val === '1' ? '已设为精选' : '已取消精选'),
        { signal: this.signal },
      );
    }
    for (const el of this.$$('[data-del]')) {
      el.addEventListener(
        'click',
        () => {
          if (!confirm(c.deleteConfirm(el.dataset.title))) return;
          void adminStore.run(async () => {
            await adminApi.deleteArticle(el.dataset.del);
            await adminStore.refreshAll();
          }, COMMON_COPY.status.deleted);
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-admin-articles', YukilogAdminArticles);
