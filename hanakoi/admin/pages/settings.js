/**
 * 管理端站点设置中枢：<yukilog-admin-settings>
 * - 顶栏：标题提示 + 修改密码 + 访问公开站 + 保存站点设置（支持 Ctrl+S）；
 * - 全宽 44 : 56 双栏桌面 100dvh 布局：
 *   左栏：站点名片与身份（实时头像预览 + 站点基础信息）+ 社交链接（自动图标识别 + 上下调序）；
 *   右栏：沉浸式首屏实时微缩预览 + 清晰操作的首屏背景图画廊（‹ / › / 焦点 / 移除 + 灯箱）+ 内页刊头背景预览。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { resolveSocialIcon } from '../../shared/ui/icon.js';
import { openImageViewer } from '../../shared/ui/image-viewer.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';
import { classifyMediaList } from '../state/media-usage.js';
import { heroIdOf, renderHeroGrid, renderHeroLivePreview } from './settings/hero-gallery.js';
import { createPasswordModalController } from './settings/password-modal.js';

const sheet = await loadStyleSheet(new URL('./settings.css', import.meta.url));

export class YukilogAdminSettings extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #draft = null;
  #savedSnapshot = '';
  #avatarMode = 'media'; // media | external
  #pickerTarget = null; // avatar | masthead | hero
  #focalIndex = -1;
  #saving = false;

  onConnect() {
    if (adminStore.settings) {
      this.#draft = structuredClone(adminStore.settings);
      this.#avatarMode = this.#inferAvatarMode(this.#draft);
      this.#markClean();
    }

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity' || kind === 'dispatches-changed') return;
        const scopes = kind === 'sse-sync' ? (event?.detail?.scopes || []) : [];
        const settingsTouched =
          kind === 'full' ||
          kind === 'session' ||
          kind === 'settings' ||
          (kind === 'sse-sync' && scopes.includes('settings'));
        const mediaTouched =
          kind === 'media-patch' ||
          kind === 'media-remove' ||
          kind === 'media-sync' ||
          (kind === 'sse-sync' && scopes.includes('media'));

        if (settingsTouched && adminStore.settings && (!this.#draft || !this.hasUnsavedChanges())) {
          this.#draft = structuredClone(adminStore.settings);
          this.#avatarMode = this.#inferAvatarMode(this.#draft);
          this.#markClean();
          if (this.#mounted) this.#syncAllViews();
          return;
        }
        if (mediaTouched && this.#mounted && this.#draft) {
          this.#renderAvatarBox();
          this.#renderMastheadBox();
          this.#renderHeroGrid();
          this.#renderHeroLivePreview();
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void this.#save();
        }
      },
      { signal: this.signal },
    );
  }

  #inferAvatarMode(d) {
    if (!d) return 'media';
    if (d.avatarMediaId) return 'media';
    if ((d.avatarExternalUrl || '').trim()) return 'external';
    return 'media';
  }

  #snapshotDraft() {
    if (!this.#draft) return '';
    const d = this.#draft;
    return JSON.stringify({
      siteTitle: String(d.siteTitle ?? ''),
      siteDescription: String(d.siteDescription ?? ''),
      ownerName: String(d.ownerName ?? ''),
      avatarMediaId: this.#avatarMode === 'media' ? (d.avatarMediaId || null) : null,
      avatarExternalUrl: this.#avatarMode === 'external' ? String(d.avatarExternalUrl ?? '').trim() : '',
      mastheadMediaId: d.mastheadMediaId || null,
      heroBackgroundMediaIds: (d.heroBackgroundMediaIds || []).map((item) =>
        typeof item === 'string'
          ? { mediaId: item, position: null, size: null }
          : {
              mediaId: item?.mediaId || '',
              position: item?.position || null,
              size: item?.size || null,
            },
      ),
      heroTitle: String(d.heroTitle ?? ''),
      heroTitleAccent: String(d.heroTitleAccent ?? ''),
      heroQuote: String(d.heroQuote ?? ''),
      socialLinks: (d.socialLinks || []).map((l) => ({
        label: String(l?.label ?? ''),
        url: String(l?.url ?? ''),
      })),
    });
  }

  #markClean() {
    this.#savedSnapshot = this.#snapshotDraft();
    window.dispatchEvent(new Event('yukilog:dirty-change'));
  }

  #notifyDirty() {
    window.dispatchEvent(new Event('yukilog:dirty-change'));
  }

  hasUnsavedChanges() {
    if (!this.#savedSnapshot || !this.#draft) return false;
    return this.#snapshotDraft() !== this.#savedSnapshot;
  }

  #mediaMap() {
    return new Map(adminStore.media.map((m) => [m.id, m]));
  }

  #syncAllViews() {
    if (!this.#draft) return;
    this.$('#settings-loading')?.classList.add('is-hidden');
    this.$('#settings-grid')?.classList.remove('is-hidden');

    const d = this.#draft;
    const setVal = (sel, val) => {
      const el = this.$(sel);
      if (el && el.value !== String(val ?? '')) el.value = String(val ?? '');
    };
    setVal('[data-f="siteTitle"]', d.siteTitle);
    setVal('[data-f="ownerName"]', d.ownerName);
    setVal('[data-f="siteDescription"]', d.siteDescription || '');
    setVal('[data-f="avatarExternalUrl"]', d.avatarExternalUrl || '');
    setVal('[data-f="heroTitle"]', d.heroTitle);
    setVal('[data-f="heroTitleAccent"]', d.heroTitleAccent || '');
    setVal('[data-f="heroQuote"]', d.heroQuote || '');

    this.#syncAvatarMode();
    this.#renderHeroLivePreview();
    this.#renderHeroGrid();
    this.#renderMastheadBox();
    this.#renderSocialList();
  }

  #syncAvatarMode() {
    const seg = this.$('#avatar-mode-seg');
    if (seg && seg.value !== this.#avatarMode) seg.value = this.#avatarMode;
    this.$('#avatar-media-panel')?.classList.toggle('is-hidden', this.#avatarMode !== 'media');
    this.$('#avatar-external-panel')?.classList.toggle('is-hidden', this.#avatarMode !== 'external');
    this.#renderAvatarBox();
  }

  #renderAvatarBox() {
    const previewHost = this.$('#avatar-preview-host');
    const opsHost = this.$('#avatar-media-ops');
    if (!previewHost || !this.#draft) return;
    const d = this.#draft;
    const c = ADMIN_COPY.settings;
    const media = this.#avatarMode === 'media' && d.avatarMediaId ? this.#mediaMap().get(d.avatarMediaId) : null;
    const avatarUrl = this.#avatarMode === 'media' ? (media?.url || '') : (d.avatarExternalUrl?.trim() || '');
    const initial = (d.ownerName || d.siteTitle || 'Y').slice(0, 1);

    renderInto(
      previewHost,
      avatarUrl
        ? html`<button class="avatar-btn" type="button" data-zoom-avatar aria-label="${c.avatarZoomAria}">
            <img class="avatar-img" src="${avatarUrl}" alt="${c.avatarAlt}" referrerpolicy="no-referrer">
          </button>`
        : html`<span class="avatar-img is-fallback">${initial}</span>`,
    );

    const img = previewHost.querySelector('img.avatar-img');
    img?.addEventListener('error', () => {
      const btn = img.closest('.avatar-btn');
      const span = document.createElement('span');
      span.className = 'avatar-img is-fallback';
      span.textContent = initial;
      if (btn) btn.replaceWith(span);
      else img.replaceWith(span);
    });
    previewHost.querySelector('[data-zoom-avatar]')?.addEventListener('click', () => {
      if (avatarUrl) openImageViewer([{ src: avatarUrl, alt: d.ownerName || c.avatarAlt }], 0);
    });

    if (!opsHost) return;
    renderInto(
      opsHost,
      html`
        <yukilog-button size="sm" tone="secondary" pill data-pick="avatar">
          ${d.avatarMediaId ? c.changeImage : c.pickFromLibrary}
        </yukilog-button>
        ${d.avatarMediaId
          ? html`<yukilog-button size="sm" tone="ghost" pill data-clear="avatar">${c.clearSelection}</yukilog-button>`
          : ''}
      `,
    );
    opsHost.querySelector('[data-pick="avatar"]')?.addEventListener('click', () => this.#openMediaPicker('avatar'));
    opsHost.querySelector('[data-clear="avatar"]')?.addEventListener('click', () => {
      this.#draft.avatarMediaId = null;
      this.#renderAvatarBox();
      this.#notifyDirty();
    });
  }

  #renderHeroLivePreview() {
    renderHeroLivePreview(this.$('#hero-live-preview'), {
      draft: this.#draft,
      mediaMap: this.#mediaMap(),
    });
  }

  #renderHeroGrid() {
    renderHeroGrid({
      host: this.$('#hero-grid-host'),
      countEl: this.$('#hero-count'),
      addBtn: this.$('#btn-add-hero'),
      draft: this.#draft,
      mediaMap: this.#mediaMap(),
      onMove: (i, dir) => {
        const j = i + dir;
        const arr = [...(this.#draft.heroBackgroundMediaIds || [])];
        if (j < 0 || j >= arr.length) return;
        [arr[i], arr[j]] = [arr[j], arr[i]];
        this.#draft.heroBackgroundMediaIds = arr;
        this.#renderHeroGrid();
        this.#renderHeroLivePreview();
        this.#notifyDirty();
      },
      onFocal: (idx) => {
        const item = (this.#draft.heroBackgroundMediaIds || [])[idx];
        const media = this.#mediaMap().get(heroIdOf(item));
        const focalPicker = this.$('yukilog-focal-picker');
        if (!media || !focalPicker) return;
        this.#focalIndex = idx;
        focalPicker.configure({
          src: media.url,
          position: typeof item === 'object' ? item.position : null,
          size: typeof item === 'object' ? item.size : null,
        });
      },
      onDelete: (i) => {
        this.#draft.heroBackgroundMediaIds = (this.#draft.heroBackgroundMediaIds || []).filter((_, idx) => idx !== i);
        this.#renderHeroGrid();
        this.#renderHeroLivePreview();
        this.#notifyDirty();
      },
    });
  }

  #renderMastheadBox() {
    const host = this.$('#masthead-box-host');
    if (!host || !this.#draft) return;
    const c = ADMIN_COPY.settings;
    const media = this.#draft.mastheadMediaId ? this.#mediaMap().get(this.#draft.mastheadMediaId) : null;
    const imgUrl = media ? (media.card_url || media.url) : '';

    renderInto(
      host,
      html`
        ${imgUrl
          ? html`<button class="masthead-thumb-btn" type="button" data-zoom-masthead aria-label="${c.mastheadZoomAria}">
              <img src="${imgUrl}" alt="${c.mastheadPreviewAlt}">
              ${media?.media_type === 'image/gif' ? html`<span class="gif-tag">GIF</span>` : ''}
            </button>`
          : html`<div class="masthead-empty">${c.mastheadEmpty}</div>`}

        <div class="masthead-side">
          <p class="masthead-hint">${c.mastheadHint}</p>
          <div class="masthead-ops">
            <yukilog-button size="sm" tone="secondary" pill data-pick="masthead">
              ${media ? c.changeImage : c.pickFromLibrary}
            </yukilog-button>
            ${media
              ? html`<yukilog-button size="sm" tone="ghost" pill data-clear="masthead">${c.clearSelection}</yukilog-button>`
              : ''}
          </div>
        </div>
      `,
    );

    host.querySelector('[data-zoom-masthead]')?.addEventListener('click', () => {
      if (media?.url) openImageViewer([{ src: media.url, alt: media.original_name || c.mastheadAlt }], 0);
    });
    host.querySelector('[data-pick="masthead"]')?.addEventListener('click', () => this.#openMediaPicker('masthead'));
    host.querySelector('[data-clear="masthead"]')?.addEventListener('click', () => {
      this.#draft.mastheadMediaId = null;
      this.#renderMastheadBox();
      this.#notifyDirty();
    });
  }

  #renderSocialList() {
    const host = this.$('#social-list-host');
    const countEl = this.$('#social-count');
    const addBtn = this.$('#btn-add-social');
    if (!host || !this.#draft) return;

    const c = ADMIN_COPY.settings;
    const links = this.#draft.socialLinks || [];
    if (countEl) countEl.textContent = `${links.length} / 12`;
    if (addBtn) {
      if (links.length >= 12) addBtn.setAttribute('disabled', '');
      else addBtn.removeAttribute('disabled');
    }

    if (!links.length) {
      renderInto(host, html`<div class="social-empty">${c.socialEmpty}</div>`);
      return;
    }

    renderInto(
      host,
      html`
        <div class="social-list">
          ${links.map(
            (link, idx) => html`
              <div class="social-row">
                <span class="social-icon-preview" data-sl-icon="${idx}">
                  <yukilog-icon name="${resolveSocialIcon(link.label)}" size="16"></yukilog-icon>
                </span>
                <yukilog-input
                  class="social-label-input"
                  placeholder="${c.socialLabelPlaceholder}"
                  data-sl-label="${idx}"
                  value="${link.label}"
                ></yukilog-input>
                <yukilog-input
                  class="social-url-input"
                  placeholder="${c.socialUrlPlaceholder}"
                  data-sl-url="${idx}"
                  value="${link.url}"
                ></yukilog-input>
                <div class="social-ops">
                  <button class="mini-btn" type="button" data-sl-move="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} aria-label="${COMMON_COPY.order.moveUp}">↑</button>
                  <button class="mini-btn" type="button" data-sl-move="${idx}" data-dir="1" ${idx === links.length - 1 ? 'disabled' : ''} aria-label="${COMMON_COPY.order.moveDown}">↓</button>
                  <button class="mini-btn is-danger" type="button" data-sl-del="${idx}" aria-label="${COMMON_COPY.actions.delete}">
                    <yukilog-icon name="trash" size="13"></yukilog-icon>
                  </button>
                </div>
              </div>
            `,
          )}
        </div>
      `,
    );

    for (const input of host.querySelectorAll('[data-sl-label]')) {
      input.addEventListener('input', (e) => {
        const idx = Number(input.dataset.slLabel);
        const val = e.detail?.value ?? '';
        this.#draft.socialLinks[idx].label = val;
        const iconSlot = host.querySelector(`[data-sl-icon="${idx}"] yukilog-icon`);
        if (iconSlot) iconSlot.setAttribute('name', resolveSocialIcon(val));
        this.#notifyDirty();
      });
    }
    for (const input of host.querySelectorAll('[data-sl-url]')) {
      input.addEventListener('input', (e) => {
        const idx = Number(input.dataset.slUrl);
        this.#draft.socialLinks[idx].url = e.detail?.value ?? '';
        this.#notifyDirty();
      });
    }
    for (const btn of host.querySelectorAll('[data-sl-move]')) {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.slMove);
        const j = i + Number(btn.dataset.dir);
        const arr = [...(this.#draft.socialLinks || [])];
        if (j < 0 || j >= arr.length) return;
        [arr[i], arr[j]] = [arr[j], arr[i]];
        this.#draft.socialLinks = arr;
        this.#renderSocialList();
        this.#notifyDirty();
      });
    }
    for (const btn of host.querySelectorAll('[data-sl-del]')) {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.slDel);
        this.#draft.socialLinks = this.#draft.socialLinks.filter((_, i) => i !== idx);
        this.#renderSocialList();
        this.#notifyDirty();
      });
    }
  }

  #openMediaPicker(target) {
    const picker = this.$('yukilog-media-picker');
    if (!picker || !this.#draft) return;
    this.#pickerTarget = target;
    picker.media = classifyMediaList(adminStore.media, adminStore);
    picker.toggleAttribute('multiple', target === 'hero');
    picker.setSelected(
      target === 'avatar'
        ? this.#draft.avatarMediaId
        : target === 'masthead'
          ? this.#draft.mastheadMediaId
          : [],
    );
    picker.open = true;
  }

  async #save() {
    if (this.#saving || !this.#draft) return;
    const d = this.#draft;
    const body = {
      siteTitle: (d.siteTitle || '').trim(),
      siteDescription: d.siteDescription?.trim() || null,
      ownerName: (d.ownerName || '').trim(),
      avatarMediaId: this.#avatarMode === 'media' ? (d.avatarMediaId || null) : null,
      avatarExternalUrl: this.#avatarMode === 'external' ? (d.avatarExternalUrl?.trim() || null) : null,
      mastheadMediaId: d.mastheadMediaId || null,
      heroBackgroundMediaIds: d.heroBackgroundMediaIds || [],
      heroTitle: (d.heroTitle || '').trim(),
      heroTitleAccent: d.heroTitleAccent ?? '',
      heroQuote: d.heroQuote?.trim() || null,
      socialLinks: (d.socialLinks || [])
        .map((l) => ({ label: (l.label || '').trim(), url: (l.url || '').trim() }))
        .filter((l) => l.label || l.url),
    };

    const saveBtn = this.$('#btn-save-settings');
    this.#saving = true;
    saveBtn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.putSettings(body);
        this.#draft = structuredClone(updated);
        this.#avatarMode = this.#inferAvatarMode(this.#draft);
        this.#markClean();
        adminStore.setSettings(updated);
        await adminStore.loadPublicIdentity();
        this.#syncAllViews();
      }, ADMIN_COPY.settings.savedToast);
    } finally {
      this.#saving = false;
      saveBtn?.removeAttribute('loading');
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.settings;

    return html`
      <header class="settings-head">
        <div class="head-titles">
          <h1>${c.pageTitle}</h1>
          <p>${c.pageHint}</p>
        </div>
        <div class="head-ops">
          <yukilog-button size="sm" tone="ghost" pill data-act="open-pw">${ADMIN_COPY.auth.changePassword}</yukilog-button>
          <a class="visit-pill" href="/" target="_blank" rel="noopener">
            <span>${c.visitSite}</span>
            <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
          </a>
          <yukilog-button id="btn-save-settings" tone="ink" size="sm" pill>
            ${c.saveSettings}
          </yukilog-button>
        </div>
      </header>

      <div class="loading-box" id="settings-loading">
        <yukilog-skeleton lines="6" height="28"></yukilog-skeleton>
      </div>

      <div class="settings-grid is-hidden" id="settings-grid">
        <!-- 左栏（44%）：站点名片与身份 + 社交链接 -->
        <div class="col-scroll">
          <section class="panel-card">
            <header class="panel-head">
              <h2>${c.sectionBasic}</h2>
            </header>
            <div class="panel-body">
              <div class="avatar-strip">
                <div class="avatar-ring" id="avatar-preview-host"></div>
                <div class="avatar-side">
                  <div class="avatar-mode-bar">
                    <span class="avatar-mode-label">${c.avatarModeLabel}</span>
                    <yukilog-segmented id="avatar-mode-seg" value="${this.#avatarMode}" memory-key="admin:settings-avatar-mode"></yukilog-segmented>
                  </div>
                  <div class="avatar-media-panel" id="avatar-media-panel">
                    <div class="avatar-hint">${c.fieldAvatarMedia}</div>
                    <div class="avatar-ops" id="avatar-media-ops"></div>
                  </div>
                  <div class="avatar-external-panel is-hidden" id="avatar-external-panel">
                    <yukilog-input label="${c.fieldAvatarUrl}" type="url" autocomplete="off" data-f="avatarExternalUrl"></yukilog-input>
                  </div>
                </div>
              </div>
              <div class="field-pair">
                <yukilog-input label="${c.fieldSiteTitle}" autocomplete="off" data-f="siteTitle"></yukilog-input>
                <yukilog-input label="${c.fieldOwnerName}" autocomplete="off" data-f="ownerName"></yukilog-input>
              </div>
              <yukilog-input label="${c.fieldSiteDesc}" maxlength="300" autocomplete="off" data-f="siteDescription"></yukilog-input>
            </div>
          </section>

          <section class="panel-card">
            <header class="panel-head">
              <div class="panel-title-group">
                <h2>${c.sectionSocial}</h2>
                <span class="count-pill" id="social-count">0 / 12</span>
              </div>
              <yukilog-button id="btn-add-social" size="sm" tone="secondary" pill>
                <yukilog-icon name="plus" size="13"></yukilog-icon>
                ${c.addSocial}
              </yukilog-button>
            </header>
            <div class="panel-body" id="social-list-host"></div>
          </section>
        </div>

        <!-- 右栏（56%）：沉浸式首屏实时预览 + 背景图画廊 + 内页刊头 -->
        <div class="col-scroll">
          <section class="panel-card">
            <header class="panel-head">
              <div class="panel-title-group">
                <h2>${c.sectionHero}</h2>
                <span class="count-pill" id="hero-count">0 / 12</span>
              </div>
              <yukilog-button id="btn-add-hero" size="sm" tone="secondary" pill>
                <yukilog-icon name="plus" size="13"></yukilog-icon>
                ${c.addHeroBg}
              </yukilog-button>
            </header>
            <div class="panel-body">
              <div id="hero-live-preview"></div>
              <div class="field-pair">
                <yukilog-input label="${c.fieldHeroTitle}" maxlength="40" autocomplete="off" data-f="heroTitle"></yukilog-input>
                <yukilog-input label="${c.fieldHeroAccent}" maxlength="8" autocomplete="off" data-f="heroTitleAccent"></yukilog-input>
              </div>
              <yukilog-input label="${c.fieldHeroQuote}" maxlength="120" autocomplete="off" data-f="heroQuote"></yukilog-input>
              <div id="hero-grid-host"></div>
            </div>
          </section>

          <section class="panel-card">
            <header class="panel-head">
              <h2>${c.sectionMasthead}</h2>
            </header>
            <div class="panel-body">
              <div class="masthead-strip" id="masthead-box-host"></div>
            </div>
          </section>
        </div>
      </div>

      <yukilog-media-picker images-only></yukilog-media-picker>
      <yukilog-focal-picker></yukilog-focal-picker>

      <!-- 改密弹窗内部表单仅在打开时按需挂载，彻底防止浏览器把前面的“首屏语录”误认成登录用户名自动填入 -->
      <yukilog-modal id="pw-modal" heading="${ADMIN_COPY.auth.changePassword}" size="sm">
        <div id="pw-form-host"></div>
        <yukilog-button slot="footer" tone="ghost" pill data-act="close-pw">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" id="btn-do-pw" tone="ink" pill>${COMMON_COPY.actions.confirm}</yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const avatarSeg = this.$('#avatar-mode-seg');
    if (avatarSeg) {
      avatarSeg.options = [
        { value: 'media', label: ADMIN_COPY.settings.avatarModeMedia },
        { value: 'external', label: ADMIN_COPY.settings.avatarModeExternal },
      ];
      avatarSeg.value = this.#avatarMode;
      avatarSeg.addEventListener(
        'change',
        (e) => {
          this.#avatarMode = e.detail?.value === 'external' ? 'external' : 'media';
          this.#syncAvatarMode();
          this.#notifyDirty();
        },
        { signal: this.signal },
      );
    }

    if (this.#draft) this.#syncAllViews();

    for (const key of ['siteTitle', 'ownerName', 'siteDescription', 'avatarExternalUrl', 'heroTitle', 'heroTitleAccent', 'heroQuote']) {
      this.$(`[data-f="${key}"]`)?.addEventListener(
        'input',
        (e) => {
          if (!this.#draft) return;
          this.#draft[key] = e.detail?.value ?? '';
          if (key === 'avatarExternalUrl' || key === 'ownerName' || key === 'siteTitle') this.#renderAvatarBox();
          if (key === 'heroTitle' || key === 'heroTitleAccent' || key === 'heroQuote' || key === 'siteDescription' || key === 'siteTitle') {
            this.#renderHeroLivePreview();
          }
          this.#notifyDirty();
        },
        { signal: this.signal },
      );
    }

    const picker = this.$('yukilog-media-picker');
    picker?.addEventListener(
      'pick',
      (e) => {
        if (!this.#draft) return;
        if (this.#pickerTarget === 'avatar') {
          this.#draft.avatarMediaId = e.detail?.media?.id || null;
          this.#renderAvatarBox();
        } else if (this.#pickerTarget === 'masthead') {
          this.#draft.mastheadMediaId = e.detail?.media?.id || null;
          this.#renderMastheadBox();
        } else if (this.#pickerTarget === 'hero') {
          const next = [...(this.#draft.heroBackgroundMediaIds || [])];
          for (const m of e.detail?.mediaList || []) {
            if (next.length >= 12) break;
            if (!next.some((item) => heroIdOf(item) === m.id)) next.push(m.id);
          }
          this.#draft.heroBackgroundMediaIds = next;
          this.#renderHeroGrid();
          this.#renderHeroLivePreview();
        }
        this.#pickerTarget = null;
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    const focalPicker = this.$('yukilog-focal-picker');
    focalPicker?.addEventListener(
      'focal-save',
      (e) => {
        if (!this.#draft) return;
        const idx = this.#focalIndex;
        const list = [...(this.#draft.heroBackgroundMediaIds || [])];
        if (!list[idx]) return;
        const mediaId = heroIdOf(list[idx]);
        list[idx] = e.detail.size
          ? { mediaId, position: e.detail.position, size: e.detail.size }
          : { mediaId, position: e.detail.position };
        this.#draft.heroBackgroundMediaIds = list;
        this.#renderHeroGrid();
        this.#renderHeroLivePreview();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );
    focalPicker?.addEventListener(
      'focal-clear',
      () => {
        if (!this.#draft) return;
        const idx = this.#focalIndex;
        const list = [...(this.#draft.heroBackgroundMediaIds || [])];
        if (!list[idx]) return;
        list[idx] = heroIdOf(list[idx]);
        this.#draft.heroBackgroundMediaIds = list;
        this.#renderHeroGrid();
        this.#renderHeroLivePreview();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('#btn-add-hero')?.addEventListener('click', () => this.#openMediaPicker('hero'), { signal: this.signal });
    this.$('#btn-add-social')?.addEventListener(
      'click',
      () => {
        if (!this.#draft) return;
        const cur = this.#draft.socialLinks || [];
        if (cur.length >= 12) return;
        this.#draft.socialLinks = [...cur, { label: '', url: '' }];
        this.#renderSocialList();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );
    this.$('#btn-save-settings')?.addEventListener('click', () => void this.#save(), { signal: this.signal });

    createPasswordModalController({ root: this, signal: this.signal });
  }
}

defineElement('yukilog-admin-settings', YukilogAdminSettings);
