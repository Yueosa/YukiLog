/** 管理端友链管理页：<yukilog-admin-friends> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.bar { display: flex; align-items: center; justify-content: space-between; }
.list { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--yk-space-3); }
.title-line { display: flex; align-items: center; gap: var(--yk-space-2); }
.url { font-family: var(--yk-font-mono); font-size: var(--yk-text-xs); color: var(--yk-color-primary-strong); }
.desc { margin: 4px 0 0; font-size: var(--yk-text-xs); color: var(--yk-color-ink-muted); }
.ops { display: flex; gap: var(--yk-space-2); }
.form-stack { display: flex; flex-direction: column; gap: var(--yk-space-3); }
`;

export class YukilogAdminFriends extends YukilogElement {
  static styles = [STYLES];

  #editing = null;

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  #openEdit(item = null) {
    this.#editing = item
      ? {
          id: item.id,
          name: item.name,
          url: item.url,
          avatar_media_id: item.avatar_media_id || null,
          avatar_url: item.avatar_url || '',
          description: item.description || '',
          sort_order: item.sort_order ?? 0,
          is_visible: Boolean(item.is_visible),
        }
      : { id: null, name: '', url: '', avatar_media_id: null, avatar_url: '', description: '', sort_order: 0, is_visible: true };
    this.requestRender();
  }

  async #save() {
    const d = this.#editing;
    if (!d?.name.trim() || !d?.url.trim()) return toast.error('名称和链接不能为空');
    const body = {
      avatar_media_id: d.avatar_media_id || null,
      avatar_url: d.avatar_url.trim() || null,
      name: d.name.trim(),
      url: d.url.trim(),
      description: d.description.trim() || null,
      sort_order: Number(d.sort_order) || 0,
      is_visible: d.is_visible,
    };
    await adminStore.run(async () => {
      if (d.id) await adminApi.updateFriend(d.id, body);
      else await adminApi.createFriend(body);
      this.#editing = null;
      await adminStore.refreshAll();
    }, COMMON_COPY.status.saved);
  }

  template() {
    const c = ADMIN_COPY.friends;
    return html`
      <div class="bar">
        <yukilog-badge tone="primary">共 ${adminStore.friends.length} 个友链</yukilog-badge>
        <yukilog-button tone="primary" data-act="new">
          <yukilog-icon name="plus" size="15"></yukilog-icon>${c.newFriend}
        </yukilog-button>
      </div>

      ${adminStore.friends.length
        ? html`<div class="list">
            ${adminStore.friends.map(
              (item) => html`
                <yukilog-card padding="md">
                  <div class="row">
                    <div>
                      <div class="title-line">
                        <strong>${item.name}</strong>
                        <yukilog-badge tone="${item.is_visible ? 'success' : 'warn'}">
                          ${item.is_visible ? '公开' : '待审核/隐藏'}
                        </yukilog-badge>
                        <yukilog-badge>权重 ${item.sort_order}</yukilog-badge>
                      </div>
                      <div class="url">${item.url}</div>
                      ${item.description ? html`<p class="desc">${item.description}</p>` : ''}
                    </div>
                    <div class="ops">
                      <yukilog-button size="sm" data-edit="${item.id}">${COMMON_COPY.actions.edit}</yukilog-button>
                      <yukilog-button size="sm" tone="danger" data-del="${item.id}" data-name="${item.name}">${COMMON_COPY.actions.delete}</yukilog-button>
                    </div>
                  </div>
                </yukilog-card>
              `,
            )}
          </div>`
        : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}

      <yukilog-modal title="${this.#editing?.id ? c.editFriend : c.newFriend}" ${this.#editing ? 'open' : ''}>
        ${this.#editing
          ? html`<div class="form-stack">
              <yukilog-input label="${c.fieldName}" data-ff="name" value="${this.#editing.name}"></yukilog-input>
              <yukilog-input label="${c.fieldUrl}" type="url" data-ff="url" value="${this.#editing.url}"></yukilog-input>
              <yukilog-input label="${c.fieldAvatarUrl}" type="url" data-ff="avatar_url" value="${this.#editing.avatar_url}"></yukilog-input>
              <yukilog-input label="${c.fieldDesc}" data-ff="description" value="${this.#editing.description}"></yukilog-input>
              <yukilog-input label="${c.fieldSort}" type="number" data-ff="sort_order" value="${this.#editing.sort_order}"></yukilog-input>
              <yukilog-toggle label="${c.fieldVisible}" ${this.#editing.is_visible ? 'checked' : ''}></yukilog-toggle>
            </div>`
          : ''}
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="close">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="save">${COMMON_COPY.actions.save}</yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.$('[data-act="new"]')?.addEventListener('click', () => this.#openEdit(null), { signal: this.signal });
    for (const btn of this.$$('[data-edit]')) {
      btn.addEventListener('click', () => this.#openEdit(adminStore.friends.find((f) => f.id === btn.dataset.edit)), { signal: this.signal });
    }
    for (const btn of this.$$('[data-del]')) {
      btn.addEventListener('click', () => {
        if (!confirm(ADMIN_COPY.friends.deleteConfirm(btn.dataset.name))) return;
        void adminStore.run(async () => { await adminApi.deleteFriend(btn.dataset.del); await adminStore.refreshAll(); }, COMMON_COPY.status.deleted);
      }, { signal: this.signal });
    }
    this.$('yukilog-modal')?.addEventListener('close', () => { this.#editing = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close"]')?.addEventListener('click', () => { this.#editing = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="save"]')?.addEventListener('click', () => void this.#save(), { signal: this.signal });
    for (const key of ['name', 'url', 'avatar_url', 'description', 'sort_order']) {
      this.$(`[data-ff="${key}"]`)?.addEventListener('input', (e) => { if (this.#editing) this.#editing[key] = e.detail.value; }, { signal: this.signal });
    }
    this.$('yukilog-toggle')?.addEventListener('change', (e) => { if (this.#editing) this.#editing.is_visible = e.detail.checked; }, { signal: this.signal });
  }
}

defineElement('yukilog-admin-friends', YukilogAdminFriends);
