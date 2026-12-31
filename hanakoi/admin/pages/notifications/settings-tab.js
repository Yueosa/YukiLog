/**
 * 消息与通知设置页：邮件提醒设置页签模板与控制器（NotificationSettingsController）。
 * - 独立管理草稿快照与未保存脏态守卫（hasUnsavedChanges）；
 * - 同步顶栏与面板徽章状态、全局发信停用横幅与 7 项表单控件。
 */

import { html } from '../../../shared/core/html.js';
import { navigateHash } from '../../../shared/core/router.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

export function snapshotNotificationSettings(s) {
  if (!s) return '';
  return JSON.stringify({
    notification_email: String(s.notification_email || '').trim(),
    email_notifications_enabled: Boolean(s.email_notifications_enabled),
    notify_on_comments: Boolean(s.notify_on_comments),
    notify_on_friend_links: Boolean(s.notify_on_friend_links),
    notify_on_likes: Boolean(s.notify_on_likes),
    notify_on_system_alerts: s.notify_on_system_alerts !== false,
    notification_frequency: s.notification_frequency || 'immediate',
  });
}

export function renderNotificationSettingsPane(isActive) {
  const c = ADMIN_COPY.notifications;
  return html`
    <section class="settings-pane ${isActive ? '' : 'is-hidden'}" id="settings-pane">
      <div class="mail-panel">
        <header class="mail-head">
          <div class="mail-title-wrap">
            <span class="mail-icon" aria-hidden="true">
              <yukilog-icon name="mail" size="17"></yukilog-icon>
            </span>
            <h2>${c.tabSettings}</h2>
          </div>
          <yukilog-badge id="mail-panel-badge" tone="default" size="sm">${c.emailEnabledOff}</yukilog-badge>
        </header>

        <div class="mail-body">
          <div class="mail-global-banner is-hidden" id="mail-global-off-banner" role="status">
            <span class="mail-global-banner-icon" aria-hidden="true">
              <yukilog-icon name="bolt" size="15"></yukilog-icon>
            </span>
            <p class="mail-global-banner-text">${c.emailGlobalOffBanner}</p>
            <yukilog-button id="btn-go-mail-center" size="xs" tone="secondary" pill>
              <span>${c.emailGlobalOffLink}</span>
              <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
            </yukilog-button>
          </div>

          <div class="mail-master-row">
            <yukilog-toggle label="${c.fieldEnabled}" data-sf="enabled"></yukilog-toggle>
          </div>

          <div class="mail-fields" id="mail-fields">
            <div class="mail-fields-grid">
              <yukilog-input
                label="${c.fieldEmail}"
                type="email"
                placeholder="${c.fieldEmailPlaceholder}"
                data-sf="email"
              ></yukilog-input>

              <yukilog-select label="${c.fieldFrequency}" data-sf="frequency"></yukilog-select>
            </div>

            <div class="trigger-group">
              <span class="trigger-label">${c.fieldTriggers}</span>
              <div class="trigger-list">
                <yukilog-checkbox label="${c.fieldOnComments}" data-sf="comments"></yukilog-checkbox>
                <yukilog-checkbox label="${c.fieldOnFriends}" data-sf="friends"></yukilog-checkbox>
                <yukilog-checkbox label="${c.fieldOnLikes}" data-sf="likes"></yukilog-checkbox>
                <yukilog-checkbox label="${c.fieldOnSystemAlerts}" data-sf="systemAlerts"></yukilog-checkbox>
              </div>
            </div>
          </div>
        </div>

        <footer class="mail-foot">
          <yukilog-button id="btn-save-settings" tone="ink" pill>
            ${c.saveSettings}
          </yukilog-button>
        </footer>
      </div>
    </section>
  `;
}

export function createNotificationSettingsController({ root, onDirtyChange }) {
  let draft = null;
  let savedSnapshot = '';
  let saving = false;

  function hasUnsavedChanges() {
    if (!draft || !savedSnapshot) return false;
    return snapshotNotificationSettings(draft) !== savedSnapshot;
  }

  function syncHeader() {
    if (!draft) return;
    const c = ADMIN_COPY.notifications;
    const globalOff = draft.mail_enabled === false;
    const enabled = Boolean(draft.email_notifications_enabled);
    const tone = globalOff ? 'warn' : enabled ? 'success' : 'default';
    const label = globalOff ? c.emailEnabledGlobalOff : enabled ? c.emailEnabledOn : c.emailEnabledOff;

    const topBadge = root.$('#mail-state-badge');
    const topText = root.$('#mail-state-text');
    if (topBadge) {
      topBadge.setAttribute('tone', tone);
      topBadge.setAttribute('data-tip', globalOff ? c.emailGlobalOffTip : c.tabSettings);
    }
    if (topText) topText.textContent = label;

    const panelBadge = root.$('#mail-panel-badge');
    if (panelBadge) {
      panelBadge.setAttribute('tone', tone);
      panelBadge.textContent = label;
    }

    root.$('#mail-global-off-banner')?.classList.toggle('is-hidden', !globalOff);
    root.$('#mail-fields')?.classList.toggle('is-dimmed', !enabled);
  }

  function syncForm() {
    const c = ADMIN_COPY.notifications;
    if (!draft) return;

    const emailEl = root.$('[data-sf="email"]');
    if (emailEl) emailEl.value = draft.notification_email || '';

    const enabledEl = root.$('[data-sf="enabled"]');
    if (enabledEl) {
      if (draft.email_notifications_enabled) enabledEl.setAttribute('checked', '');
      else enabledEl.removeAttribute('checked');
    }

    const freqSel = root.$('[data-sf="frequency"]');
    if (freqSel) {
      freqSel.options = [
        { value: 'immediate', label: c.freqImmediate },
        { value: 'hourly', label: c.freqHourly },
        { value: 'daily', label: c.freqDaily },
      ];
      freqSel.value = draft.notification_frequency || 'immediate';
    }

    const syncCheck = (selector, checked) => {
      const el = root.$(selector);
      if (!el) return;
      if (checked) el.setAttribute('checked', '');
      else el.removeAttribute('checked');
    };
    syncCheck('[data-sf="comments"]', draft.notify_on_comments);
    syncCheck('[data-sf="friends"]', draft.notify_on_friend_links);
    syncCheck('[data-sf="likes"]', draft.notify_on_likes);
    syncCheck('[data-sf="systemAlerts"]', draft.notify_on_system_alerts !== false);

    syncHeader();
  }

  async function save() {
    if (saving || !draft) return;
    const btn = root.$('#btn-save-settings');
    saving = true;
    btn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const payload = {
          notification_email: draft.notification_email || null,
          email_notifications_enabled: Boolean(draft.email_notifications_enabled),
          notify_on_comments: Boolean(draft.notify_on_comments),
          notify_on_friend_links: Boolean(draft.notify_on_friend_links),
          notify_on_likes: Boolean(draft.notify_on_likes),
          notify_on_system_alerts: draft.notify_on_system_alerts !== false,
          notification_frequency: draft.notification_frequency || 'immediate',
        };
        const updated = await adminApi.putNotificationSettings(payload);
        draft = structuredClone(updated);
        savedSnapshot = snapshotNotificationSettings(draft);
        adminStore.setNotificationSettings(updated);
        syncForm();
        onDirtyChange?.();
      }, COMMON_COPY.status.saved);
    } finally {
      saving = false;
      btn?.removeAttribute('loading');
    }
  }

  function syncFromStore(isMounted) {
    if (!adminStore.notificationSettings) return;
    if (!draft || !hasUnsavedChanges()) {
      draft = structuredClone(adminStore.notificationSettings);
      savedSnapshot = snapshotNotificationSettings(draft);
      if (isMounted) syncForm();
    }
  }

  function bind(signal) {
    const opts = { signal };
    root.$('[data-sf="enabled"]')?.addEventListener(
      'change',
      (e) => {
        if (!draft) return;
        draft.email_notifications_enabled = Boolean(e.detail?.checked);
        syncHeader();
        onDirtyChange?.();
      },
      opts,
    );
    root.$('[data-sf="email"]')?.addEventListener(
      'input',
      (e) => {
        if (!draft) return;
        draft.notification_email = (e.detail?.value || '').trim() || null;
        onDirtyChange?.();
      },
      opts,
    );
    root.$('[data-sf="frequency"]')?.addEventListener(
      'change',
      (e) => {
        if (!draft) return;
        draft.notification_frequency = e.detail?.value || 'immediate';
        onDirtyChange?.();
      },
      opts,
    );
    const checkFields = [
      ['comments', 'notify_on_comments'],
      ['friends', 'notify_on_friend_links'],
      ['likes', 'notify_on_likes'],
      ['systemAlerts', 'notify_on_system_alerts'],
    ];
    for (const [sf, prop] of checkFields) {
      root.$(`[data-sf="${sf}"]`)?.addEventListener(
        'change',
        (e) => {
          if (!draft) return;
          draft[prop] = Boolean(e.detail?.checked);
          onDirtyChange?.();
        },
        opts,
      );
    }
    root.$('#btn-save-settings')?.addEventListener('click', () => void save(), opts);
    root.$('#btn-go-mail-center')?.addEventListener('click', () => navigateHash('#/mail'), opts);
  }

  return {
    hasUnsavedChanges,
    syncFromStore,
    syncHeader,
    syncForm,
    save,
    bind,
  };
}
