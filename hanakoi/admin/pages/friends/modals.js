/**
 * 友链管理页：添加/编辑弹窗与拒审弹窗模板与控制器（FriendModalsController）。
 * - 管理编辑弹窗的头像媒体库选择与外链实时预览、特别羁绊唯一互斥同步；
 * - 管理待审核友链拒审理由与可选拒审通知邮件发送。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { buildFriendAvatarChain } from '../../../shared/core/avatar.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import { classifyMediaList } from '../../state/media-usage.js';

export function resolveAvatarUrl(item, mediaMap) {
  if (item.avatar_media_id) {
    const m = mediaMap.get(item.avatar_media_id);
    if (m) return m.thumb_url || m.card_url || m.url || '';
  }
  return item.avatar_url || '';
}

export function resolveFullAvatarUrl(item, mediaMap) {
  if (item.avatar_media_id) {
    const m = mediaMap.get(item.avatar_media_id);
    if (m) return m.url || '';
  }
  return item.avatar_url || '';
}

export function resolveFriendAvatarChain(item, mediaMap) {
  const localUrl = item?.avatar_media_id
    ? (() => {
        const m = mediaMap.get(item.avatar_media_id);
        return m ? m.thumb_url || m.card_url || m.url || '' : '';
      })()
    : '';
  return buildFriendAvatarChain({
    localUrl,
    avatarUrl: item?.avatar_url || '',
    siteUrl: item?.url || '',
  });
}

export function renderFriendModals() {
  const c = ADMIN_COPY.friends;
  return html`
    <yukilog-modal id="friend-edit-modal" size="md" heading="${c.newFriend}">
      <form id="friend-edit-form" class="form-stack" novalidate>
        <div class="edit-avatar-row" id="edit-avatar-preview"></div>
        <div class="edit-applicant is-hidden" id="edit-applicant"></div>
        <div class="form-pair">
          <yukilog-input label="${c.fieldName}" data-ff="name"></yukilog-input>
          <yukilog-input label="${c.fieldUrl}" type="url" data-ff="url"></yukilog-input>
        </div>
        <yukilog-input label="${c.fieldAvatarUrl}" type="url" data-ff="avatar_url"></yukilog-input>
        <yukilog-input label="${c.fieldDesc}" data-ff="description"></yukilog-input>
        <yukilog-toggle id="friend-visible-toggle" label="${c.fieldVisible}"></yukilog-toggle>
        <yukilog-toggle
          id="friend-special-bond"
          label="${c.fieldSpecialBond}"
          hint="${c.fieldSpecialBondHint}"
        ></yukilog-toggle>
      </form>
      <yukilog-button slot="footer" tone="ghost" pill data-act="close-edit">${COMMON_COPY.actions.cancel}</yukilog-button>
      <yukilog-button slot="footer" id="btn-save-friend" tone="ink" pill>${COMMON_COPY.actions.save}</yukilog-button>
    </yukilog-modal>

    <yukilog-modal id="friend-reject-modal" size="sm" heading="">
      <div class="form-stack">
        <yukilog-textarea
          id="friend-reject-reason"
          rows="3"
          label="${c.rejectReasonLabel}"
          placeholder="${c.rejectReasonPlaceholder}"
        ></yukilog-textarea>
        <div class="reject-mail-box is-hidden" id="friend-reject-mail-box">
          <div class="edit-applicant" id="friend-reject-email"></div>
          <yukilog-checkbox id="friend-reject-mail" label="${c.rejectSendEmail}" checked></yukilog-checkbox>
        </div>
        <p class="reject-no-email-hint is-hidden" id="friend-reject-no-email">${c.rejectNoEmailHint}</p>
      </div>
      <yukilog-button slot="footer" tone="ghost" pill data-act="cancel-reject">${COMMON_COPY.actions.cancel}</yukilog-button>
      <yukilog-button slot="footer" id="btn-confirm-reject" tone="danger" pill>${c.rejectConfirm}</yukilog-button>
    </yukilog-modal>

    <yukilog-media-picker images-only heading="${c.pickAvatar}"></yukilog-media-picker>
  `;
}

export function createFriendModalsController({ root }) {
  let editing = null;
  let savingEdit = false;
  let rejectTarget = null;
  let rejectReason = '';
  let rejectSendEmail = true;
  let rejecting = false;

  function nextSortOrder() {
    if (!adminStore.friends.length) return 1;
    const max = Math.max(0, ...adminStore.friends.map((f) => Number(f.sort_order) || 0));
    return max + 1;
  }

  function syncEditAvatarPreview() {
    const host = root.$('#edit-avatar-preview');
    if (!host || !editing) return;
    const c = ADMIN_COPY.friends;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const avatarChain = resolveFriendAvatarChain(editing, mediaMap);

    renderInto(
      host,
      html`
        <div class="edit-avatar-box">
          <yukilog-avatar
            class="edit-avatar-img"
            name="${editing.name || '?'}"
            urls="${JSON.stringify(avatarChain)}"
            size="54"
          ></yukilog-avatar>
        </div>
        <div class="edit-avatar-ops">
          <div class="edit-avatar-hint">${c.fieldAvatarMedia}</div>
          <div class="edit-avatar-btns">
            <yukilog-button size="sm" tone="secondary" data-act="pick-avatar">
              ${editing.avatar_media_id ? c.changeAvatar : c.pickAvatar}
            </yukilog-button>
            ${editing.avatar_media_id
              ? html`<yukilog-button size="sm" tone="ghost" data-act="clear-avatar">${c.clearAvatar}</yukilog-button>`
              : ''}
          </div>
        </div>
      `,
    );

    const picker = root.$('yukilog-media-picker');
    host.querySelector('[data-act="pick-avatar"]')?.addEventListener('click', () => {
      if (!picker) return;
      picker.media = classifyMediaList(adminStore.media, adminStore);
      picker.setSelected(editing?.avatar_media_id);
      picker.open = true;
    });
    host.querySelector('[data-act="clear-avatar"]')?.addEventListener('click', () => {
      if (editing) editing.avatar_media_id = null;
      syncEditAvatarPreview();
    });
  }

  function openEdit(item = null) {
    const c = ADMIN_COPY.friends;
    editing = item
      ? {
          id: item.id,
          name: item.name,
          url: item.url,
          avatar_media_id: item.avatar_media_id || null,
          avatar_url: item.avatar_url || '',
          description: item.description || '',
          sort_order: item.sort_order ?? 0,
          is_visible: Boolean(item.is_visible),
          is_special_bond: Boolean(item.is_special_bond),
          application_email: item.application_email || null,
        }
      : {
          id: null,
          name: '',
          url: '',
          avatar_media_id: null,
          avatar_url: '',
          description: '',
          sort_order: nextSortOrder(),
          is_visible: true,
          is_special_bond: false,
          application_email: null,
        };

    const modal = root.$('#friend-edit-modal');
    if (modal) {
      modal.setAttribute('heading', item ? c.editFriend : c.newFriend);
      modal.open = true;
    }

    root.$('[data-ff="name"]').value = editing.name;
    root.$('[data-ff="url"]').value = editing.url;
    root.$('[data-ff="avatar_url"]').value = editing.avatar_url;
    root.$('[data-ff="description"]').value = editing.description;

    const toggle = root.$('#friend-visible-toggle');
    if (toggle) toggle.checked = Boolean(editing.is_visible);

    const bondToggle = root.$('#friend-special-bond');
    if (bondToggle) bondToggle.checked = Boolean(editing.is_special_bond);

    const applicantEl = root.$('#edit-applicant');
    if (applicantEl) {
      applicantEl.textContent = editing.application_email ? c.applicantLabel(editing.application_email) : '';
      applicantEl.classList.toggle('is-hidden', !editing.application_email);
    }

    syncEditAvatarPreview();
    requestAnimationFrame(() => root.$('[data-ff="name"]')?.focus?.());
  }

  async function saveEdit() {
    if (savingEdit || !editing) return;
    const d = editing;
    if (!d.name.trim() || !d.url.trim()) {
      return toast.error(ADMIN_COPY.friends.nameUrlRequired);
    }

    const body = {
      avatar_media_id: d.avatar_media_id || null,
      avatar_url: d.avatar_url.trim() || null,
      name: d.name.trim(),
      url: d.url.trim(),
      description: d.description.trim() || null,
      sort_order: Number(d.sort_order) || 0,
      is_visible: Boolean(d.is_visible),
      is_special_bond: Boolean(d.is_special_bond),
    };

    const saveBtn = root.$('#btn-save-friend');
    savingEdit = true;
    saveBtn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const saved = d.id ? await adminApi.updateFriend(d.id, body) : await adminApi.createFriend(body);
        if (saved.is_special_bond) {
          const prevSpecials = adminStore.friends.filter((f) => f.id !== saved.id && f.is_special_bond);
          for (const prev of prevSpecials) {
            adminStore.patchFriend({ ...prev, is_special_bond: false });
          }
        }
        adminStore.patchFriend(saved);
        editing = null;
        const modal = root.$('#friend-edit-modal');
        if (modal) modal.open = false;
      }, COMMON_COPY.status.saved);
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      savingEdit = false;
      saveBtn?.removeAttribute('loading');
    }
  }

  function openReject(item) {
    if (!item) return;
    const c = ADMIN_COPY.friends;
    const hasEmail = Boolean(item.application_email && String(item.application_email).trim());
    rejectTarget = item;
    rejectReason = '';
    rejectSendEmail = hasEmail;

    const modal = root.$('#friend-reject-modal');
    if (modal) {
      modal.heading = c.rejectTitle(item.name);
      modal.open = true;
    }

    const reasonEl = root.$('#friend-reject-reason');
    if (reasonEl) reasonEl.value = '';

    const mailBox = root.$('#friend-reject-mail-box');
    const mailAddr = root.$('#friend-reject-email');
    const mailCheck = root.$('#friend-reject-mail');
    const noEmailEl = root.$('#friend-reject-no-email');

    if (mailBox) mailBox.classList.toggle('is-hidden', !hasEmail);
    if (mailAddr) mailAddr.textContent = hasEmail ? c.applicantLabel(item.application_email) : '';
    if (mailCheck) mailCheck.checked = hasEmail;
    if (noEmailEl) noEmailEl.classList.toggle('is-hidden', hasEmail);
  }

  async function confirmReject() {
    if (rejecting || !rejectTarget) return;
    const c = ADMIN_COPY.friends;
    const target = rejectTarget;
    const reasonEl = root.$('#friend-reject-reason');
    const reason = String(reasonEl?.value ?? rejectReason ?? '').trim();
    const hasEmail = Boolean(target.application_email && String(target.application_email).trim());
    const sendEmail = Boolean(hasEmail && rejectSendEmail);

    const btn = root.$('#btn-confirm-reject');
    rejecting = true;
    btn?.setAttribute('loading', '');
    try {
      const res = await adminStore.runQuiet(async () => {
        const result = await adminApi.rejectFriend(target.id, {
          reason: reason || null,
          send_email: sendEmail,
        });
        adminStore.removeFriend(target.id);
        rejectTarget = null;
        rejectReason = '';
        const modal = root.$('#friend-reject-modal');
        if (modal) modal.open = false;
        return result;
      });
      if (res?.email_sent) toast.success(c.rejectedEmailSentToast);
      else if (sendEmail && !res?.email_sent) toast.error(c.rejectedEmailFailedToast(res?.email_error));
      else toast.success(c.rejectedToast);
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      rejecting = false;
      btn?.removeAttribute('loading');
    }
  }

  function bind(signal) {
    const opts = { signal };
    const editModal = root.$('#friend-edit-modal');
    const editForm = root.$('#friend-edit-form');

    editModal?.addEventListener('close', () => { editing = null; }, opts);
    root.$('[data-act="close-edit"]')?.addEventListener(
      'click',
      () => {
        editing = null;
        if (editModal) editModal.open = false;
      },
      opts,
    );
    editForm?.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        void saveEdit();
      },
      opts,
    );
    root.$('#btn-save-friend')?.addEventListener(
      'click',
      () => {
        if (editForm) editForm.requestSubmit();
        else void saveEdit();
      },
      opts,
    );

    for (const key of ['name', 'url', 'avatar_url', 'description']) {
      root.$(`[data-ff="${key}"]`)?.addEventListener(
        'input',
        (e) => {
          if (!editing) return;
          editing[key] = e.detail?.value ?? '';
          if (key === 'avatar_url' || key === 'name') syncEditAvatarPreview();
        },
        opts,
      );
    }

    root.$('#friend-visible-toggle')?.addEventListener(
      'change',
      (e) => {
        if (editing) editing.is_visible = Boolean(e.detail?.checked);
      },
      opts,
    );
    root.$('#friend-special-bond')?.addEventListener(
      'change',
      (e) => {
        if (editing) editing.is_special_bond = Boolean(e.detail?.checked);
      },
      opts,
    );

    const rejectModal = root.$('#friend-reject-modal');
    rejectModal?.addEventListener(
      'close',
      () => {
        rejectTarget = null;
        rejectReason = '';
      },
      opts,
    );
    root.$('[data-act="cancel-reject"]')?.addEventListener(
      'click',
      () => {
        rejectTarget = null;
        rejectReason = '';
        if (rejectModal) rejectModal.open = false;
      },
      opts,
    );
    root.$('#friend-reject-reason')?.addEventListener(
      'input',
      (e) => {
        rejectReason = e.detail?.value ?? '';
      },
      opts,
    );
    root.$('#friend-reject-mail')?.addEventListener(
      'change',
      (e) => {
        rejectSendEmail = Boolean(e.detail?.checked);
      },
      opts,
    );
    root.$('#btn-confirm-reject')?.addEventListener('click', () => void confirmReject(), opts);

    root.$('yukilog-media-picker')?.addEventListener(
      'pick',
      (e) => {
        if (!editing) return;
        editing.avatar_media_id = e.detail?.media?.id || null;
        syncEditAvatarPreview();
      },
      opts,
    );
  }

  return {
    openEdit,
    openReject,
    bind,
  };
}
