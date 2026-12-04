/** 管理端分类与标签页：<yukilog-admin-taxonomy> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { slugify } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--yk-space-5); }
.list { display: flex; flex-direction: column; gap: var(--yk-space-2); }
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
  padding: var(--yk-space-3);
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface-subtle);
}
.title { font-size: var(--yk-text-sm); font-weight: 700; }
.meta { font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); font-family: var(--yk-font-mono); margin-top: 2px; }
.ops { display: flex; gap: var(--yk-space-2); flex: none; }
.form-stack { display: flex; flex-direction: column; gap: var(--yk-space-3); }
@media (max-width: 900px) { :host { grid-template-columns: 1fr; } }
`;

export class YukilogAdminTaxonomy extends YukilogElement {
  static styles = [STYLES];

  #catModal = null;
  #tagModal = null;

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  async #saveCat() {
    const d = this.#catModal;
    if (!d?.name.trim()) return toast.error('请填写分类名称');
    const body = {
      name: d.name.trim(),
      slug: d.slug.trim() || slugify(d.name),
      description: d.description.trim() || null,
      sort_order: Number(d.sort_order) || 0,
    };
    await adminStore.run(async () => {
      if (d.id) await adminApi.updateCategory(d.id, body);
      else await adminApi.createCategory(body);
      this.#catModal = null;
      await adminStore.refreshAll();
    }, COMMON_COPY.status.saved);
  }

  async #saveTag() {
    const d = this.#tagModal;
    if (!d?.name.trim()) return toast.error('请填写标签名称');
    const body = { name: d.name.trim(), slug: d.slug.trim() || slugify(d.name) };
    await adminStore.run(async () => {
      if (d.id) await adminApi.updateTag(d.id, body);
      else await adminApi.createTag(body);
      this.#tagModal = null;
      await adminStore.refreshAll();
    }, COMMON_COPY.status.saved);
  }

  template() {
    const c = ADMIN_COPY.taxonomy;
    const catCount = new Map();
    const tagCount = new Map();
    for (const art of adminStore.articles) {
      catCount.set(art.category_id, (catCount.get(art.category_id) || 0) + 1);
      for (const tid of art.tag_ids || []) tagCount.set(tid, (tagCount.get(tid) || 0) + 1);
    }

    return html`
      <yukilog-panel title="${c.categoriesTitle}" count="${adminStore.categories.length}">
        <yukilog-button slot="actions" size="sm" tone="primary" data-act="new-cat">
          <yukilog-icon name="plus" size="14"></yukilog-icon>${c.newCategory}
        </yukilog-button>
        <div class="list">
          ${adminStore.categories.map(
            (item) => html`
              <div class="row">
                <div>
                  <div class="title">${item.name}</div>
                  <div class="meta">/${item.slug} · 排序 ${item.sort_order} · ${catCount.get(item.id) || 0} 篇</div>
                </div>
                <div class="ops">
                  <yukilog-button size="sm" data-edit-cat="${item.id}">${COMMON_COPY.actions.edit}</yukilog-button>
                  <yukilog-button size="sm" tone="danger" data-del-cat="${item.id}" data-name="${item.name}">${COMMON_COPY.actions.delete}</yukilog-button>
                </div>
              </div>
            `,
          )}
        </div>
      </yukilog-panel>

      <yukilog-panel title="${c.tagsTitle}" count="${adminStore.tags.length}">
        <yukilog-button slot="actions" size="sm" tone="primary" data-act="new-tag">
          <yukilog-icon name="plus" size="14"></yukilog-icon>${c.newTag}
        </yukilog-button>
        <div class="list">
          ${adminStore.tags.map(
            (item) => html`
              <div class="row">
                <div>
                  <div class="title">#${item.name}</div>
                  <div class="meta">/${item.slug} · ${tagCount.get(item.id) || 0} 篇</div>
                </div>
                <div class="ops">
                  <yukilog-button size="sm" data-edit-tag="${item.id}">${COMMON_COPY.actions.edit}</yukilog-button>
                  <yukilog-button size="sm" tone="danger" data-del-tag="${item.id}" data-name="${item.name}">${COMMON_COPY.actions.delete}</yukilog-button>
                </div>
              </div>
            `,
          )}
        </div>
      </yukilog-panel>

      <yukilog-modal title="${this.#catModal?.id ? c.editCategory : c.newCategory}" ${this.#catModal ? 'open' : ''} data-modal="cat">
        ${this.#catModal
          ? html`<div class="form-stack">
              <yukilog-input label="${c.fieldName}" data-cf="name" value="${this.#catModal.name}"></yukilog-input>
              <yukilog-input label="${c.fieldSlug}" data-cf="slug" value="${this.#catModal.slug}"></yukilog-input>
              <yukilog-input label="${c.fieldDesc}" data-cf="description" value="${this.#catModal.description}"></yukilog-input>
              <yukilog-input label="${c.fieldSort}" type="number" data-cf="sort_order" value="${this.#catModal.sort_order}"></yukilog-input>
            </div>`
          : ''}
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="close-cat">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="save-cat">${COMMON_COPY.actions.save}</yukilog-button>
        </div>
      </yukilog-modal>

      <yukilog-modal title="${this.#tagModal?.id ? c.editTag : c.newTag}" ${this.#tagModal ? 'open' : ''} data-modal="tag">
        ${this.#tagModal
          ? html`<div class="form-stack">
              <yukilog-input label="${c.fieldName}" data-tf="name" value="${this.#tagModal.name}"></yukilog-input>
              <yukilog-input label="${c.fieldSlug}" data-tf="slug" value="${this.#tagModal.slug}"></yukilog-input>
            </div>`
          : ''}
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="close-tag">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="save-tag">${COMMON_COPY.actions.save}</yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.$('[data-act="new-cat"]')?.addEventListener('click', () => {
      this.#catModal = { id: null, name: '', slug: '', description: '', sort_order: 0 };
      this.requestRender();
    }, { signal: this.signal });
    this.$('[data-act="new-tag"]')?.addEventListener('click', () => {
      this.#tagModal = { id: null, name: '', slug: '' };
      this.requestRender();
    }, { signal: this.signal });

    for (const btn of this.$$('[data-edit-cat]')) {
      btn.addEventListener('click', () => {
        const item = adminStore.categories.find((x) => x.id === btn.dataset.editCat);
        if (!item) return;
        this.#catModal = { id: item.id, name: item.name, slug: item.slug, description: item.description || '', sort_order: item.sort_order };
        this.requestRender();
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-edit-tag]')) {
      btn.addEventListener('click', () => {
        const item = adminStore.tags.find((x) => x.id === btn.dataset.editTag);
        if (!item) return;
        this.#tagModal = { id: item.id, name: item.name, slug: item.slug };
        this.requestRender();
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-del-cat]')) {
      btn.addEventListener('click', () => {
        if (!confirm(ADMIN_COPY.taxonomy.deleteCategoryConfirm(btn.dataset.name))) return;
        void adminStore.run(async () => { await adminApi.deleteCategory(btn.dataset.delCat); await adminStore.refreshAll(); }, COMMON_COPY.status.deleted);
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-del-tag]')) {
      btn.addEventListener('click', () => {
        if (!confirm(ADMIN_COPY.taxonomy.deleteTagConfirm(btn.dataset.name))) return;
        void adminStore.run(async () => { await adminApi.deleteTag(btn.dataset.delTag); await adminStore.refreshAll(); }, COMMON_COPY.status.deleted);
      }, { signal: this.signal });
    }

    this.$('[data-modal="cat"]')?.addEventListener('close', () => { this.#catModal = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close-cat"]')?.addEventListener('click', () => { this.#catModal = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="save-cat"]')?.addEventListener('click', () => void this.#saveCat(), { signal: this.signal });
    for (const key of ['name', 'slug', 'description', 'sort_order']) {
      this.$(`[data-cf="${key}"]`)?.addEventListener('input', (e) => { if (this.#catModal) this.#catModal[key] = e.detail.value; }, { signal: this.signal });
    }

    this.$('[data-modal="tag"]')?.addEventListener('close', () => { this.#tagModal = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close-tag"]')?.addEventListener('click', () => { this.#tagModal = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="save-tag"]')?.addEventListener('click', () => void this.#saveTag(), { signal: this.signal });
    for (const key of ['name', 'slug']) {
      this.$(`[data-tf="${key}"]`)?.addEventListener('input', (e) => { if (this.#tagModal) this.#tagModal[key] = e.detail.value; }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-admin-taxonomy', YukilogAdminTaxonomy);
