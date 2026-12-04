/** 管理端系列与章节编排页：<yukilog-admin-series> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { slugify } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.bar { display: flex; align-items: center; justify-content: space-between; gap: var(--yk-space-3); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--yk-space-4); }
.cover { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--yk-radius-sm); background: var(--yk-color-surface-muted); display: block; margin-bottom: var(--yk-space-3); }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: var(--yk-space-2); }
.name { margin: 0; font-size: var(--yk-text-base); font-weight: 700; }
.desc { margin: 6px 0 var(--yk-space-3); font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); min-height: 2.8em; }
.ops { display: flex; flex-wrap: wrap; gap: var(--yk-space-2); }
.form-stack { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.chapter-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--yk-space-3);
  padding: var(--yk-space-2) var(--yk-space-3);
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface-subtle);
}
.chapter-list { display: flex; flex-direction: column; gap: var(--yk-space-2); }
.chapter-idx { font-family: var(--yk-font-mono); font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); min-width: 28px; }
`;

export class YukilogAdminSeries extends YukilogElement {
  static styles = [STYLES];

  #editing = null; // null | series draft
  #managing = null; // null | series object
  #chapters = []; // [{ article_id, title, series_order }]
  #removedIds = [];
  #addArticleId = '';

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  #openEdit(series = null) {
    this.#editing = series
      ? {
          id: series.id,
          name: series.name,
          slug: series.slug,
          description: series.description || '',
          cover_media_id: series.cover_media_id || null,
          featured: Boolean(series.featured),
        }
      : { id: null, name: '', slug: '', description: '', cover_media_id: null, featured: false };
    this.requestRender();
  }

  #openManage(series) {
    this.#managing = series;
    this.#removedIds = [];
    this.#addArticleId = '';
    const members = adminStore.articles
      .filter((a) => a.series_id === series.id)
      .sort((a, b) => (a.series_order ?? 9999) - (b.series_order ?? 9999));
    this.#chapters = members.map((a, idx) => ({
      article_id: a.id,
      title: a.title,
      series_order: a.series_order ?? idx,
    }));
    this.requestRender();
  }

  async #saveSeries() {
    const d = this.#editing;
    if (!d?.name.trim()) return toast.error('请填写系列名称');
    const payload = {
      name: d.name.trim(),
      slug: (d.slug.trim() || slugify(d.name)) || `series-${Date.now()}`,
      description: d.description.trim() || null,
      cover_media_id: d.cover_media_id || null,
      featured: d.featured,
    };
    await adminStore.run(async () => {
      if (d.id) await adminApi.updateSeries(d.id, payload);
      else await adminApi.createSeries(payload);
      this.#editing = null;
      await adminStore.refreshAll();
    }, COMMON_COPY.status.saved);
  }

  async #saveChapters() {
    if (!this.#managing) return;
    const payload = {
      chapters: this.#chapters.map((item, index) => ({
        article_id: item.article_id,
        series_order: index,
      })),
      remove: this.#removedIds,
    };
    await adminStore.run(async () => {
      await adminApi.saveSeriesChapters(this.#managing.id, payload);
      this.#managing = null;
      await adminStore.refreshAll();
    }, '系列编排已保存');
  }

  template() {
    const c = ADMIN_COPY.series;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const availableArticles = this.#managing
      ? adminStore.articles.filter(
          (a) => !this.#chapters.some((ch) => ch.article_id === a.id),
        )
      : [];

    return html`
      <div class="bar">
        <yukilog-badge tone="primary">共 ${adminStore.series.length} 个系列</yukilog-badge>
        <yukilog-button tone="primary" data-act="new">
          <yukilog-icon name="plus" size="15"></yukilog-icon>
          ${c.newSeries}
        </yukilog-button>
      </div>

      ${adminStore.series.length
        ? html`<div class="grid">
            ${adminStore.series.map((s) => {
              const cover = s.cover_media_id ? mediaMap.get(s.cover_media_id) : null;
              return html`
                <yukilog-card padding="md">
                  ${cover ? html`<img class="cover" src="${cover.card_url || cover.url}" alt="">` : ''}
                  <div class="head-row">
                    <h3 class="name">${s.name}</h3>
                    <div class="ops">
                      ${s.featured ? html`<yukilog-badge tone="secondary">精选</yukilog-badge>` : ''}
                      <yukilog-badge>${s.chapter_count} 篇</yukilog-badge>
                    </div>
                  </div>
                  <p class="desc">${s.description || '暂无系列简介'}</p>
                  <div class="ops">
                    <yukilog-button size="sm" tone="primary" data-manage="${s.id}">${c.manageChapters}</yukilog-button>
                    <yukilog-button size="sm" data-edit="${s.id}">${COMMON_COPY.actions.edit}</yukilog-button>
                    <yukilog-button size="sm" tone="danger" data-del="${s.id}" data-name="${s.name}">${COMMON_COPY.actions.delete}</yukilog-button>
                  </div>
                </yukilog-card>
              `;
            })}
          </div>`
        : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}

      <yukilog-modal title="${this.#editing?.id ? c.editSeries : c.newSeries}" ${this.#editing ? 'open' : ''} data-modal="edit">
        ${this.#editing
          ? html`<div class="form-stack">
              <yukilog-input label="${c.fieldName}" data-ef="name" value="${this.#editing.name}"></yukilog-input>
              <yukilog-input label="${c.fieldSlug}" data-ef="slug" value="${this.#editing.slug}"></yukilog-input>
              <yukilog-textarea label="${c.fieldDesc}" rows="3" data-ef="description" value="${this.#editing.description}"></yukilog-textarea>
              <div class="ops">
                <yukilog-button size="sm" data-act="pick-cover">${this.#editing.cover_media_id ? '更换封面' : '选择封面'}</yukilog-button>
                ${this.#editing.cover_media_id ? html`<yukilog-button size="sm" tone="ghost" data-act="clear-cover">清除</yukilog-button>` : ''}
              </div>
              <yukilog-toggle label="${c.fieldFeatured}" ${this.#editing.featured ? 'checked' : ''}></yukilog-toggle>
            </div>`
          : ''}
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="close-edit">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="save-series">${COMMON_COPY.actions.save}</yukilog-button>
        </div>
      </yukilog-modal>

      <yukilog-modal title="${this.#managing ? `${c.manageChapters} · ${this.#managing.name}` : ''}" size="lg" ${this.#managing ? 'open' : ''} data-modal="manage">
        ${this.#managing
          ? html`<div class="form-stack">
              <div class="ops">
                <yukilog-select placeholder="选择要加入系列的文章" style="flex:1" data-role="add-article"></yukilog-select>
                <yukilog-button tone="primary" data-act="add-article">${c.addArticle}</yukilog-button>
              </div>
              ${this.#chapters.length
                ? html`<div class="chapter-list">
                    ${this.#chapters.map(
                      (ch, i) => html`
                        <div class="chapter-row">
                          <span class="chapter-idx">#${i + 1}</span>
                          <span>${ch.title}</span>
                          <div class="ops">
                            <yukilog-button size="sm" data-move="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>↑</yukilog-button>
                            <yukilog-button size="sm" data-move="${i}" data-dir="1" ${i === this.#chapters.length - 1 ? 'disabled' : ''}>↓</yukilog-button>
                            <yukilog-button size="sm" tone="danger" data-remove="${i}">移出</yukilog-button>
                          </div>
                        </div>
                      `,
                    )}
                  </div>`
                : html`<yukilog-empty text="这个系列还没有收录文章"></yukilog-empty>`}
            </div>`
          : ''}
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="close-manage">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="save-chapters">${c.saveOutline}</yukilog-button>
        </div>
      </yukilog-modal>

      <yukilog-media-picker images-only title="选择系列封面"></yukilog-media-picker>
    `;
  }

  onRendered() {
    this.$('[data-act="new"]')?.addEventListener('click', () => this.#openEdit(null), { signal: this.signal });
    for (const btn of this.$$('[data-edit]')) {
      btn.addEventListener(
        'click',
        () => this.#openEdit(adminStore.series.find((s) => s.id === btn.dataset.edit)),
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-manage]')) {
      btn.addEventListener(
        'click',
        () => this.#openManage(adminStore.series.find((s) => s.id === btn.dataset.manage)),
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-del]')) {
      btn.addEventListener(
        'click',
        () => {
          if (!confirm(ADMIN_COPY.series.deleteConfirm(btn.dataset.name))) return;
          void adminStore.run(async () => {
            await adminApi.deleteSeries(btn.dataset.del);
            await adminStore.refreshAll();
          }, COMMON_COPY.status.deleted);
        },
        { signal: this.signal },
      );
    }

    this.$('[data-modal="edit"]')?.addEventListener('close', () => { this.#editing = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close-edit"]')?.addEventListener('click', () => { this.#editing = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="save-series"]')?.addEventListener('click', () => void this.#saveSeries(), { signal: this.signal });

    this.$('[data-ef="name"]')?.addEventListener('input', (e) => { if (this.#editing) this.#editing.name = e.detail.value; }, { signal: this.signal });
    this.$('[data-ef="slug"]')?.addEventListener('input', (e) => { if (this.#editing) this.#editing.slug = e.detail.value; }, { signal: this.signal });
    this.$('[data-ef="description"]')?.addEventListener('input', (e) => { if (this.#editing) this.#editing.description = e.detail.value; }, { signal: this.signal });
    this.$('yukilog-toggle')?.addEventListener('change', (e) => { if (this.#editing) this.#editing.featured = e.detail.checked; }, { signal: this.signal });

    const picker = this.$('yukilog-media-picker');
    if (picker) {
      picker.media = adminStore.media;
      picker.addEventListener(
        'pick',
        (e) => {
          if (this.#editing) this.#editing.cover_media_id = e.detail.media?.id || null;
          this.requestRender();
        },
        { signal: this.signal },
      );
    }
    this.$('[data-act="pick-cover"]')?.addEventListener('click', () => {
      picker.setSelected(this.#editing?.cover_media_id);
      picker.open = true;
    }, { signal: this.signal });
    this.$('[data-act="clear-cover"]')?.addEventListener('click', () => {
      if (this.#editing) this.#editing.cover_media_id = null;
      this.requestRender();
    }, { signal: this.signal });

    this.$('[data-modal="manage"]')?.addEventListener('close', () => { this.#managing = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close-manage"]')?.addEventListener('click', () => { this.#managing = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="save-chapters"]')?.addEventListener('click', () => void this.#saveChapters(), { signal: this.signal });

    const addSel = this.$('[data-role="add-article"]');
    if (addSel && this.#managing) {
      const avail = adminStore.articles.filter((a) => !this.#chapters.some((ch) => ch.article_id === a.id));
      addSel.options = avail.map((a) => ({ value: a.id, label: a.title }));
      addSel.value = this.#addArticleId;
      addSel.addEventListener('change', (e) => { this.#addArticleId = e.detail.value; }, { signal: this.signal });
    }
    this.$('[data-act="add-article"]')?.addEventListener(
      'click',
      () => {
        const art = adminStore.articles.find((a) => a.id === this.#addArticleId);
        if (!art) return;
        this.#removedIds = this.#removedIds.filter((id) => id !== art.id);
        this.#chapters = [...this.#chapters, { article_id: art.id, title: art.title, series_order: this.#chapters.length }];
        this.#addArticleId = '';
        this.requestRender();
      },
      { signal: this.signal },
    );
    for (const btn of this.$$('[data-move]')) {
      btn.addEventListener(
        'click',
        () => {
          const i = Number(btn.dataset.move);
          const j = i + Number(btn.dataset.dir);
          if (j < 0 || j >= this.#chapters.length) return;
          const next = [...this.#chapters];
          [next[i], next[j]] = [next[j], next[i]];
          this.#chapters = next;
          this.requestRender();
        },
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-remove]')) {
      btn.addEventListener(
        'click',
        () => {
          const i = Number(btn.dataset.remove);
          const target = this.#chapters[i];
          if (!target) return;
          this.#chapters = this.#chapters.filter((_, idx) => idx !== i);
          if (!this.#removedIds.includes(target.article_id)) this.#removedIds.push(target.article_id);
          this.requestRender();
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-admin-series', YukilogAdminSeries);
