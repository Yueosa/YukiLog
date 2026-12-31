/**
 * 站点设置页：修改管理员密码弹窗控制器（PasswordModalController）。
 * - 密码表单仅在打开弹窗时按需挂载、关闭时彻底销毁，杜绝浏览器把前文站点设置表单误判为登录用户名自动填充。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

export function createPasswordModalController({ root, signal }) {
  let pwCurrent = '';
  let pwNext = '';
  let pwConfirm = '';
  let pwShow = { current: false, next: false, confirm: false };
  let changing = false;

  const getModal = () => root.$('#pw-modal');
  const getHost = () => root.$('#pw-form-host');

  const resetState = () => {
    pwCurrent = '';
    pwNext = '';
    pwConfirm = '';
    pwShow = { current: false, next: false, confirm: false };
  };

  const unmountForm = () => {
    resetState();
    getHost()?.replaceChildren();
  };

  const syncMismatchHint = () => {
    const hint = getHost()?.querySelector('#pw-mismatch-hint');
    if (!hint) return;
    const mismatch = Boolean(pwConfirm && pwNext !== pwConfirm);
    hint.classList.toggle('is-hidden', !mismatch);
  };

  async function submitChange() {
    if (changing) return;
    if (pwNext.length < 12) return toast.error(ADMIN_COPY.settings.passwordTooShort);
    if (pwNext !== pwConfirm) return toast.error(ADMIN_COPY.auth.passwordMismatch);
    const btn = root.$('#btn-do-pw');
    changing = true;
    btn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        await adminApi.changePassword(pwCurrent, pwNext);
        unmountForm();
        const modal = getModal();
        if (modal) modal.open = false;
        await adminStore.logout();
      }, ADMIN_COPY.auth.passwordChanged);
    } finally {
      changing = false;
      btn?.removeAttribute('loading');
    }
  }

  const renderPwRow = (fieldKey, label, autocomplete) => {
    const auth = ADMIN_COPY.auth;
    return html`
      <div class="pw-field-row">
        <yukilog-input
          label="${label}"
          type="password"
          autocomplete="${autocomplete}"
          data-pw="${fieldKey}"
        ></yukilog-input>
        <div class="pw-eye-cell">
          <yukilog-button
            class="pw-eye-btn"
            icon
            size="xs"
            tone="ghost"
            data-pw-toggle="${fieldKey}"
            data-tip="${auth.showPasswordAria}"
            aria-label="${auth.showPasswordAria}"
            aria-pressed="false"
          >
            <yukilog-icon name="eye" size="15"></yukilog-icon>
          </yukilog-button>
        </div>
      </div>
    `;
  };

  const mountForm = () => {
    const host = getHost();
    if (!host) return;
    const auth = ADMIN_COPY.auth;
    resetState();
    renderInto(
      host,
      html`
        <form class="pw-stack" id="pw-form">
          <input type="text" autocomplete="username" value="${adminStore.admin?.username || ''}" hidden>
          ${renderPwRow('current', auth.currentPassword, 'current-password')}
          ${renderPwRow('next', auth.newPassword, 'new-password')}
          ${renderPwRow('confirm', auth.confirmNewPassword, 'new-password')}
          <p class="pw-mismatch is-hidden" id="pw-mismatch-hint" role="alert">${auth.passwordMismatch}</p>
        </form>
      `,
    );

    host.querySelector('[data-pw="current"]')?.addEventListener('input', (e) => {
      pwCurrent = e.detail?.value ?? '';
    });
    host.querySelector('[data-pw="next"]')?.addEventListener('input', (e) => {
      pwNext = e.detail?.value ?? '';
      syncMismatchHint();
    });
    host.querySelector('[data-pw="confirm"]')?.addEventListener('input', (e) => {
      pwConfirm = e.detail?.value ?? '';
      syncMismatchHint();
    });

    for (const toggleBtn of host.querySelectorAll('[data-pw-toggle]')) {
      toggleBtn.addEventListener('click', () => {
        const key = toggleBtn.dataset.pwToggle;
        if (!key) return;
        const visible = !pwShow[key];
        pwShow[key] = visible;
        const input = host.querySelector(`[data-pw="${key}"]`);
        if (input) input.setAttribute('type', visible ? 'text' : 'password');
        const tip = visible ? auth.hidePasswordAria : auth.showPasswordAria;
        toggleBtn.setAttribute('tone', visible ? 'primary' : 'ghost');
        toggleBtn.setAttribute('data-tip', tip);
        toggleBtn.setAttribute('aria-label', tip);
        toggleBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
      });
    }

    host.querySelector('#pw-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      void submitChange();
    });
  };

  const opts = { signal };
  getModal()?.addEventListener('close', unmountForm, opts);
  root.$('[data-act="open-pw"]')?.addEventListener(
    'click',
    () => {
      mountForm();
      const modal = getModal();
      if (modal) modal.open = true;
    },
    opts,
  );
  root.$('[data-act="close-pw"]')?.addEventListener(
    'click',
    () => {
      unmountForm();
      const modal = getModal();
      if (modal) modal.open = false;
    },
    opts,
  );
  root.$('#btn-do-pw')?.addEventListener('click', () => void submitChange(), opts);

  return { unmountForm };
}
