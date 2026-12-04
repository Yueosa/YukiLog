/** 管理端友链管理页：<yukilog-admin-friends> */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const sheet = await loadStyleSheet(new URL('./friends.css', import.meta.url));

export class YukilogAdminFriends extends YukilogElement {
  static styles = [sheet];

  #editing = null;
  #checkingId = null;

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

  async #checkNow(item) {
    if (!item || this.#checkingId) return;
    const c = ADMIN_COPY.friends;
    this.#checkingId = item.id;
    this.requestRender();
    try {
      const updated = await adminApi.checkFriend(item.id);
      await adminStore.refreshAll();
      if (updated.consecutive_failures === 0) {
        toast.success(c.checkedOk(updated.name, updated.last_check_status));
      } else {
        toast.error(c.checkedFail(updated.name, updated.last_check_error));
      }
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#checkingId = null;
      this.requestRender();
    }
  }

  #healthBadge(item) {
    const c = ADMIN_COPY.friends;
    if (item.auto_hidden) {
      return html`<yukilog-badge tone="danger">${c.statusAutoHidden}</yukilog-badge>`;
    }
    if (!item.last_checked_at) {
      return html`<yukilog-badge>${c.healthPending}</yukilog-badge>`;
    }
    if (item.consecutive_failures > 0) {
      return html`<yukilog-badge tone="warn">${c.healthFail(item.consecutive_failures, item.last_check_error)}</yukilog-badge>`;
    }
    return html`<yukilog-badge tone="success">${c.healthOk(item.last_check_status)}</yukilog-badge>`;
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
                          ${item.is_visible ? c.statusVisible : c.statusHidden}
                        </yukilog-badge>
                        ${this.#healthBadge(item)}
                        <yukilog-badge>权重 ${item.sort_order}</yukilog-badge>
                      </div>
                      <div class="url">
                        ${item.url}
                        ${item.last_checked_at
                          ? ` · 上次巡检 ${formatDate(item.last_checked_at, { withTime: true })}`
                          : ''}
                      </div>
                      ${item.description ? html`<p class="desc">${item.description}</p>` : ''}
                    </div>
                    <div class="ops">
                      <yukilog-button
                        size="sm"
                        tone="secondary"
                        data-check="${item.id}"
                        ${this.#checkingId === item.id ? 'disabled' : ''}
                      >${this.#checkingId === item.id ? c.checking : c.checkNow}</yukilog-button>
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
    for (const btn of this.$$('[data-check]')) {
      btn.addEventListener('click', () => void this.#checkNow(adminStore.friends.find((f) => f.id === btn.dataset.check)), { signal: this.signal });
    }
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
