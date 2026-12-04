/** 管理端评论审核页：<yukilog-admin-comments> */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.list { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--yk-space-2); margin-bottom: var(--yk-space-2); }
.who { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-2); font-size: var(--yk-text-sm); }
.meta { font-size: var(--yk-text-xs); color: var(--yk-color-ink-faint); }
.content { margin: 0 0 var(--yk-space-3); font-size: var(--yk-text-sm); white-space: pre-wrap; }
.ops { display: flex; flex-wrap: wrap; gap: var(--yk-space-2); }
`;

export class YukilogAdminComments extends YukilogElement {
  static styles = [STYLES];

  #filter = 'all';

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  template() {
    const c = ADMIN_COPY.comments;
    const artMap = new Map(adminStore.articles.map((a) => [a.id, a.title]));
    const items = adminStore.comments.filter((item) => this.#filter === 'all' || item.status === this.#filter);

    return html`
      <div><yukilog-segmented value="${this.#filter}"></yukilog-segmented></div>
      ${items.length
        ? html`<div class="list">
            ${items.map((item) => {
              const tone = item.status === 'visible' ? 'success' : item.status === 'pending' ? 'warn' : 'default';
              const target = item.article_id ? `文章《${artMap.get(item.article_id) || '已删除'}》` : '动态评论';
              return html`
                <yukilog-card padding="md">
                  <div class="head">
                    <div class="who">
                      <strong>${item.display_name}</strong>
                      <yukilog-badge tone="${tone}">${COMMON_COPY.status[item.status] || item.status}</yukilog-badge>
                      <span class="meta">${target}</span>
                    </div>
                    <span class="meta">${formatDate(item.created_at, { withTime: true })}</span>
                  </div>
                  <p class="content">${item.content}</p>
                  <div class="ops">
                    ${item.status !== 'visible' ? html`<yukilog-button size="sm" tone="primary" data-status="${item.id}" data-next="visible">${c.approve}</yukilog-button>` : ''}
                    ${item.status !== 'hidden' ? html`<yukilog-button size="sm" data-status="${item.id}" data-next="hidden">${c.hide}</yukilog-button>` : ''}
                    <yukilog-button size="sm" tone="danger" data-del="${item.id}">${COMMON_COPY.actions.delete}</yukilog-button>
                  </div>
                </yukilog-card>
              `;
            })}
          </div>`
        : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`}
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.comments;
    const seg = this.$('yukilog-segmented');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.filterAll, count: adminStore.comments.length },
        { value: 'pending', label: c.filterPending, count: adminStore.comments.filter((x) => x.status === 'pending').length },
        { value: 'visible', label: c.filterVisible, count: adminStore.comments.filter((x) => x.status === 'visible').length },
        { value: 'hidden', label: c.filterHidden, count: adminStore.comments.filter((x) => x.status === 'hidden').length },
      ];
      seg.value = this.#filter;
      seg.addEventListener('change', (e) => { this.#filter = e.detail.value; this.requestRender(); }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-status]')) {
      btn.addEventListener(
        'click',
        () => void adminStore.run(async () => {
          await adminApi.updateCommentStatus(btn.dataset.status, btn.dataset.next);
          await adminStore.refreshAll();
        }, '评论状态已更新'),
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-del]')) {
      btn.addEventListener(
        'click',
        () => {
          if (!confirm(c.deleteConfirm)) return;
          void adminStore.run(async () => {
            await adminApi.deleteComment(btn.dataset.del);
            await adminStore.refreshAll();
          }, COMMON_COPY.status.deleted);
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-admin-comments', YukilogAdminComments);
