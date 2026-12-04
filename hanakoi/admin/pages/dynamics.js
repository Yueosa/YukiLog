/** 管理端动态管理页：<yukilog-admin-dynamics> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDate, truncate } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.bar { display: flex; align-items: center; justify-content: space-between; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: var(--yk-space-4); }
.card-body { display: flex; flex-direction: column; gap: var(--yk-space-3); height: 100%; }
.top { display: flex; align-items: center; justify-content: space-between; gap: var(--yk-space-2); }
.time { font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); }
.content { margin: 0; font-size: var(--yk-text-sm); white-space: pre-wrap; flex: 1; }
.thumbs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.thumbs img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: var(--yk-radius-xs); }
.ops { display: flex; flex-wrap: wrap; gap: var(--yk-space-2); margin-top: auto; padding-top: var(--yk-space-2); border-top: 1px solid var(--yk-color-border); }
.form-stack { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.media-strip { display: flex; flex-wrap: wrap; gap: 8px; }
.media-chip { position: relative; width: 72px; height: 72px; border-radius: var(--yk-radius-xs); overflow: hidden; border: 1px solid var(--yk-color-border); }
.media-chip img { width: 100%; height: 100%; object-fit: cover; display: block; }
.media-chip button { position: absolute; top: 2px; right: 2px; width: 20px; height: 20px; border: 0; border-radius: 50%; background: rgb(0 0 0 / 65%); color: #fff; cursor: pointer; }
`;

export class YukilogAdminDynamics extends YukilogElement {
  static styles = [STYLES];

  #editing = null;

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  #openEdit(item = null) {
    this.#editing = item
      ? {
          id: item.id,
          content_markdown: item.content_markdown,
          mood: item.mood || '',
          allow_comments: item.allow_comments,
          media_ids: (item.media || []).map((m) => m.id),
        }
      : { id: null, content_markdown: '', mood: '', allow_comments: true, media_ids: [] };
    this.requestRender();
  }

  async #save(publishAfter = false) {
    const d = this.#editing;
    if (!d?.content_markdown.trim()) return toast.error('动态内容不能为空');
    const payload = {
      content_markdown: d.content_markdown,
      mood: d.mood.trim() || null,
      allow_comments: d.allow_comments,
      media_ids: d.media_ids,
    };
    await adminStore.run(async () => {
      let saved;
      if (d.id) saved = await adminApi.updateDynamic(d.id, payload);
      else saved = await adminApi.createDynamic(payload);
      if (publishAfter) await adminApi.publishDynamic(saved.id);
      this.#editing = null;
      await adminStore.refreshAll();
    }, publishAfter ? '动态已发布' : COMMON_COPY.status.saved);
  }

  template() {
    const c = ADMIN_COPY.dynamics;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));

    return html`
      <div class="bar">
        <yukilog-badge tone="primary">共 ${adminStore.dynamics.length} 条动态</yukilog-badge>
        <yukilog-button tone="primary" data-act="new">
          <yukilog-icon name="plus" size="15"></yukilog-icon>
          ${c.newDynamic}
        </yukilog-button>
      </div>

      ${adminStore.dynamics.length
        ? html`<div class="grid">
            ${adminStore.dynamics.map(
              (item) => html`
                <yukilog-card padding="md">
                  <div class="card-body">
                    <div class="top">
                      <yukilog-badge tone="${item.status === 'published' ? 'success' : 'warn'}">
                        ${COMMON_COPY.status[item.status] || item.status}
                      </yukilog-badge>
                      <span class="time">${formatDate(item.updated_at, { withTime: true })}</span>
                    </div>
                    ${item.mood ? html`<yukilog-badge tone="secondary">${item.mood}</yukilog-badge>` : ''}
                    <p class="content">${truncate(item.content_markdown, 140)}</p>
                    ${item.media?.length
                      ? html`<div class="thumbs">
                          ${item.media.slice(0, 6).map((m) => html`<img src="${m.url}" alt="" loading="lazy">`)}
                        </div>`
                      : ''}
                    <div class="ops">
                      <yukilog-button size="sm" data-edit="${item.id}">${COMMON_COPY.actions.edit}</yukilog-button>
                      ${item.status === 'published'
                        ? html`<yukilog-button size="sm" data-withdraw="${item.id}">撤回</yukilog-button>`
                        : html`<yukilog-button size="sm" tone="primary" data-publish="${item.id}">发布</yukilog-button>`}
                      <yukilog-button size="sm" tone="danger" data-del="${item.id}">${COMMON_COPY.actions.delete}</yukilog-button>
                    </div>
                  </div>
                </yukilog-card>
              `,
            )}
          </div>`
        : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}

      <yukilog-modal title="${this.#editing?.id ? c.editDynamic : c.newDynamic}" size="lg" ${this.#editing ? 'open' : ''}>
        ${this.#editing
          ? html`<div class="form-stack">
              <yukilog-textarea label="${c.fieldContent}" rows="6" data-ef="content" value="${this.#editing.content_markdown}"></yukilog-textarea>
              <yukilog-input label="${c.fieldMood}" maxlength="40" data-ef="mood" value="${this.#editing.mood}"></yukilog-input>
              <div>
                <yukilog-button size="sm" data-act="pick-media">${c.addMedia}（${this.#editing.media_ids.length}/9）</yukilog-button>
              </div>
              ${this.#editing.media_ids.length
                ? html`<div class="media-strip">
                    ${this.#editing.media_ids.map((id, idx) => {
                      const m = mediaMap.get(id);
                      return html`
                        <div class="media-chip">
                          ${m ? html`<img src="${m.thumb_url || m.url}" alt="">` : ''}
                          <button type="button" data-rm-media="${idx}">×</button>
                        </div>
                      `;
                    })}
                  </div>`
                : ''}
              <yukilog-toggle label="${c.fieldAllowComments}" ${this.#editing.allow_comments ? 'checked' : ''}></yukilog-toggle>
            </div>`
          : ''}
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="close">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="secondary" data-act="save">${COMMON_COPY.actions.save}</yukilog-button>
          <yukilog-button tone="primary" data-act="save-pub">保存并发布</yukilog-button>
        </div>
      </yukilog-modal>

      <yukilog-media-picker multiple images-only title="选择动态配图"></yukilog-media-picker>
    `;
  }

  onRendered() {
    this.$('[data-act="new"]')?.addEventListener('click', () => this.#openEdit(null), { signal: this.signal });
    for (const btn of this.$$('[data-edit]')) {
      btn.addEventListener('click', () => this.#openEdit(adminStore.dynamics.find((d) => d.id === btn.dataset.edit)), { signal: this.signal });
    }
    for (const btn of this.$$('[data-publish]')) {
      btn.addEventListener(
        'click',
        () => void adminStore.run(async () => { await adminApi.publishDynamic(btn.dataset.publish); await adminStore.refreshAll(); }, '动态已发布'),
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-withdraw]')) {
      btn.addEventListener(
        'click',
        () => void adminStore.run(async () => { await adminApi.withdrawDynamic(btn.dataset.withdraw); await adminStore.refreshAll(); }, '已撤回草稿'),
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-del]')) {
      btn.addEventListener(
        'click',
        () => {
          if (!confirm(ADMIN_COPY.dynamics.deleteConfirm)) return;
          void adminStore.run(async () => { await adminApi.deleteDynamic(btn.dataset.del); await adminStore.refreshAll(); }, COMMON_COPY.status.deleted);
        },
        { signal: this.signal },
      );
    }

    this.$('yukilog-modal')?.addEventListener('close', () => { this.#editing = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close"]')?.addEventListener('click', () => { this.#editing = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="save"]')?.addEventListener('click', () => void this.#save(false), { signal: this.signal });
    this.$('[data-act="save-pub"]')?.addEventListener('click', () => void this.#save(true), { signal: this.signal });
    this.$('[data-ef="content"]')?.addEventListener('input', (e) => { if (this.#editing) this.#editing.content_markdown = e.detail.value; }, { signal: this.signal });
    this.$('[data-ef="mood"]')?.addEventListener('input', (e) => { if (this.#editing) this.#editing.mood = e.detail.value; }, { signal: this.signal });
    this.$('yukilog-toggle')?.addEventListener('change', (e) => { if (this.#editing) this.#editing.allow_comments = e.detail.checked; }, { signal: this.signal });

    const picker = this.$('yukilog-media-picker');
    if (picker) {
      picker.media = adminStore.media;
      picker.addEventListener(
        'pick',
        (e) => {
          if (!this.#editing) return;
          const next = [...this.#editing.media_ids];
          for (const m of e.detail.mediaList || []) {
            if (next.length >= 9) break;
            if (!next.includes(m.id)) next.push(m.id);
          }
          this.#editing.media_ids = next;
          this.requestRender();
        },
        { signal: this.signal },
      );
    }
    this.$('[data-act="pick-media"]')?.addEventListener('click', () => {
      picker.setSelected(this.#editing?.media_ids || []);
      picker.open = true;
    }, { signal: this.signal });
    for (const btn of this.$$('[data-rm-media]')) {
      btn.addEventListener('click', () => {
        if (!this.#editing) return;
        const idx = Number(btn.dataset.rmMedia);
        this.#editing.media_ids = this.#editing.media_ids.filter((_, i) => i !== idx);
        this.requestRender();
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-admin-dynamics', YukilogAdminDynamics);
