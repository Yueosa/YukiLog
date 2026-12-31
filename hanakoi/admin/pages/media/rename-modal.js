/**
 * 媒体库页：媒体资产重命名弹窗模板与控制器。
 * - 自动保留原文件扩展名防误删后缀；
 * - 保存后原位更新 adminStore 并保留视觉查重/分组元数据。
 */

import { html } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

export function renderRenameModal() {
  const c = ADMIN_COPY.media;
  return html`
    <yukilog-modal id="media-rename-modal" size="sm" heading="${c.renameTitle}">
      <form class="rename-form" id="media-rename-form">
        <yukilog-input
          id="media-rename-input"
          label="${c.renameFieldLabel}"
          placeholder="${c.renameFieldPlaceholder}"
          maxlength="255"
        ></yukilog-input>
        <p class="rename-hint">${c.renameHint}</p>
      </form>
      <div slot="footer" class="rename-foot">
        <yukilog-button id="media-rename-cancel" size="sm" tone="ghost" pill>
          ${COMMON_COPY.actions.cancel}
        </yukilog-button>
        <yukilog-button id="media-rename-save" size="sm" tone="ink" pill>
          ${COMMON_COPY.actions.save}
        </yukilog-button>
      </div>
    </yukilog-modal>
  `;
}

export function createRenameModalController() {
  let root = null;
  let item = null;
  let busy = false;

  async function submit(event) {
    event?.preventDefault();
    if (busy || !item || !root) return;
    const c = ADMIN_COPY.media;
    const input = root.$('#media-rename-input');
    const raw = String(input?.value ?? '').trim();
    if (!raw) {
      toast.error(c.renameRequired);
      input?.focus();
      return;
    }

    // 若用户只输入了主文件名未带扩展名，自动沿用原扩展名防误删后缀
    let nextName = raw;
    const oldName = String(item.original_name || '');
    const oldDot = oldName.lastIndexOf('.');
    const oldExt = oldDot > 0 ? oldName.slice(oldDot) : '';
    if (oldExt && !raw.includes('.') && raw.length + oldExt.length <= 255) {
      nextName = `${raw}${oldExt}`;
    }
    if (nextName.length > 255) {
      toast.error(c.renameTooLong);
      return;
    }

    const saveBtn = root.$('#media-rename-save');
    busy = true;
    if (saveBtn) {
      saveBtn.loading = true;
      saveBtn.disabled = true;
    }
    try {
      const updated = await adminApi.renameMedia(item.id, nextName);
      const merged = {
        ...item,
        ...updated,
        similar_peers: updated.similar_peers?.length ? updated.similar_peers : item.similar_peers || [],
        confirmed_peers: updated.confirmed_peers?.length ? updated.confirmed_peers : item.confirmed_peers || [],
      };
      adminStore.addMedia(merged, { skipOverview: true });
      const modal = root.$('#media-rename-modal');
      if (modal) modal.open = false;
      item = null;
      toast.success(c.renamedToast(merged.original_name));
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.unknownError);
    } finally {
      busy = false;
      if (saveBtn) {
        saveBtn.loading = false;
        saveBtn.disabled = false;
      }
    }
  }

  return {
    bind(hostEl, signal) {
      root = hostEl;
      const opts = { signal };
      root.$('#media-rename-form')?.addEventListener('submit', (e) => void submit(e), opts);
      root.$('#media-rename-save')?.addEventListener('click', () => void submit(), opts);
      root.$('#media-rename-cancel')?.addEventListener(
        'click',
        () => {
          const modal = root.$('#media-rename-modal');
          if (modal) modal.open = false;
        },
        opts,
      );
      root.$('#media-rename-modal')?.addEventListener(
        'close',
        () => {
          item = null;
        },
        opts,
      );
    },

    open(targetItem) {
      if (!targetItem || !root) return;
      item = targetItem;
      const modal = root.$('#media-rename-modal');
      const input = root.$('#media-rename-input');
      const saveBtn = root.$('#media-rename-save');
      if (input) input.value = targetItem.original_name || '';
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.loading = false;
      }
      if (modal) modal.open = true;
      requestAnimationFrame(() => input?.focus());
    },
  };
}
