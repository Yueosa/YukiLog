/**
 * <yukilog-comment-preview>：评论区实时名片预览卡。
 * - 持久化 Shadow DOM 外壳 + 轻量局部属性更新，输入昵称/邮箱/网站绝不重建或闪烁；
 * - 防抖（240ms）解析 QQ / Cravatar / WeAvatar / Gravatar / GitHub / Favicon 头像候选链，
 *   并同步展示站长标识、站点域名与公开邮箱提示。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';
import { hostOfUrl } from '../core/avatar.js';
import { resolveCommentAvatarCandidates } from '../core/comment-avatar.js';
import { PUBLIC_COPY } from '../copy/public.js';
import '../ui/avatar.js';
import '../ui/badge.js';
import '../ui/icon.js';

const AVATAR_DEBOUNCE_MS = 240;
const sheet = await loadStyleSheet(new URL('./comment-preview.css', import.meta.url));

export class YukilogCommentPreview extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = [
    'display-name',
    'email',
    'website',
    'is-owner',
    'owner-avatar-url',
  ];

  #mounted = false;
  #data = {
    displayName: '',
    email: '',
    website: '',
    isOwner: false,
    ownerAvatarUrl: '',
  };
  #avatarTimer = 0;
  #avatarReqId = 0;
  #lastQueryKey = '';
  #lastUrlsKey = '';
  #hasResolvedOnce = false;

  get data() {
    return { ...this.#data };
  }

  set data(val) {
    const next = val && typeof val === 'object' ? val : {};
    this.#data = {
      displayName: String(next.displayName ?? ''),
      email: String(next.email ?? ''),
      website: String(next.website ?? ''),
      isOwner: Boolean(next.isOwner),
      ownerAvatarUrl: String(next.ownerAvatarUrl ?? ''),
    };
    this.#syncDom();
  }

  onConnect() {
    if (this.hasAttribute('display-name')) this.#data.displayName = this.getAttribute('display-name') || '';
    if (this.hasAttribute('email')) this.#data.email = this.getAttribute('email') || '';
    if (this.hasAttribute('website')) this.#data.website = this.getAttribute('website') || '';
    if (this.hasAttribute('is-owner')) this.#data.isOwner = true;
    if (this.hasAttribute('owner-avatar-url')) this.#data.ownerAvatarUrl = this.getAttribute('owner-avatar-url') || '';
  }

  onDisconnect() {
    clearTimeout(this.#avatarTimer);
    this.#avatarTimer = 0;
    this.#avatarReqId += 1;
  }

  attributeChangedCallback(name, _oldVal, nextVal) {
    switch (name) {
      case 'display-name':
        this.#data.displayName = nextVal ?? '';
        break;
      case 'email':
        this.#data.email = nextVal ?? '';
        break;
      case 'website':
        this.#data.website = nextVal ?? '';
        break;
      case 'is-owner':
        this.#data.isOwner = nextVal !== null;
        break;
      case 'owner-avatar-url':
        this.#data.ownerAvatarUrl = nextVal ?? '';
        break;
      default:
        super.attributeChangedCallback(name, _oldVal, nextVal);
        return;
    }
    this.#syncDom();
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const cm = PUBLIC_COPY.comments;

    return html`
      <div class="preview-card" aria-live="polite">
        <div class="preview-head">
          <yukilog-badge size="xs" tone="primary">${cm.previewBadge}</yukilog-badge>
          <span class="preview-note">${cm.previewPrivacyNote}</span>
        </div>
        <div class="preview-row">
          <yukilog-avatar id="preview-avatar" size="sm"></yukilog-avatar>
          <div class="preview-info">
            <div class="preview-name-line">
              <span class="preview-name is-placeholder" id="preview-name">${cm.previewNamePlaceholder}</span>
              <yukilog-badge id="preview-owner" size="xs" tone="secondary" hidden>${PUBLIC_COPY.articles.ownerBadge}</yukilog-badge>
            </div>
            <div class="preview-chips" id="preview-chips" hidden>
              <span class="preview-chip is-site" id="preview-site-chip" hidden>
                <yukilog-icon name="globe" size="11"></yukilog-icon>
                <span id="preview-site-text"></span>
              </span>
              <span class="preview-chip is-email" id="preview-email-chip" hidden>
                <yukilog-icon name="mail" size="11"></yukilog-icon>
                <span id="preview-email-text"></span>
              </span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  onRendered() {
    this.#syncDom();
  }

  #syncDom() {
    if (!this.#mounted) return;
    const cm = PUBLIC_COPY.comments;
    const displayName = this.#data.displayName.trim();
    const email = this.#data.email.trim();
    const website = this.#data.website.trim();
    const isOwner = Boolean(this.#data.isOwner);
    const ownerAvatarUrl = this.#data.ownerAvatarUrl.trim();

    const nameEl = this.$('#preview-name');
    if (nameEl) {
      nameEl.textContent = displayName || cm.previewNamePlaceholder;
      nameEl.classList.toggle('is-placeholder', !displayName);
    }

    const ownerBadge = this.$('#preview-owner');
    if (ownerBadge) {
      ownerBadge.hidden = !isOwner;
    }

    const avatarEl = this.$('#preview-avatar');
    const avatarLabel = displayName || cm.previewNamePlaceholder;
    if (avatarEl && avatarEl.name !== avatarLabel) {
      avatarEl.name = avatarLabel;
    }

    const siteHost = hostOfUrl(website);
    const siteChip = this.$('#preview-site-chip');
    const siteText = this.$('#preview-site-text');
    const showSite = Boolean(siteHost);
    if (siteChip && siteText) {
      siteChip.hidden = !showSite;
      if (showSite) siteText.textContent = siteHost;
    }

    const emailChip = this.$('#preview-email-chip');
    const emailText = this.$('#preview-email-text');
    const showEmail = Boolean(email);
    if (emailChip && emailText) {
      emailChip.hidden = !showEmail;
      if (showEmail) emailText.textContent = email;
    }

    const chipsRow = this.$('#preview-chips');
    if (chipsRow) {
      chipsRow.hidden = !showSite && !showEmail;
    }

    const queryKey = `${email.toLowerCase()}|${website}|${isOwner ? 1 : 0}|${ownerAvatarUrl}`;
    if (queryKey === this.#lastQueryKey && this.#hasResolvedOnce) {
      return;
    }
    this.#lastQueryKey = queryKey;
    this.#scheduleAvatarResolve({ email, website, isOwner, ownerAvatarUrl });
  }

  #scheduleAvatarResolve(params) {
    clearTimeout(this.#avatarTimer);
    const delay = this.#hasResolvedOnce ? AVATAR_DEBOUNCE_MS : 0;
    const reqId = ++this.#avatarReqId;

    const run = async () => {
      this.#avatarTimer = 0;
      const urls = await resolveCommentAvatarCandidates(params);
      if (reqId !== this.#avatarReqId || !this.isConnected) return;
      this.#hasResolvedOnce = true;
      const urlsKey = urls.join('\u0000');
      if (urlsKey === this.#lastUrlsKey) return;
      this.#lastUrlsKey = urlsKey;
      const avatarEl = this.$('#preview-avatar');
      if (avatarEl) {
        avatarEl.urls = urls;
      }
    };

    if (delay === 0) {
      void run();
    } else {
      this.#avatarTimer = setTimeout(() => void run(), delay);
    }
  }
}

defineElement('yukilog-comment-preview', YukilogCommentPreview);
