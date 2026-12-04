/** 管理端站点设置页：<yukilog-admin-settings>
 * 彻底移除了过时的 admin#/appearance（色板/字体/圆角/导航布局/部件旋钮/一言源），
 * 仅保留站点基础信息、站点头像、沉浸式首屏（大标题/高亮字/语录/轮换背景+焦点缩放）、内页刊头与社交链接。 */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { resolveSocialIcon } from '../../shared/components/icon.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-5); max-width: 920px; }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--yk-space-4); }
.stack { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.avatar-row { display: flex; align-items: center; gap: var(--yk-space-4); }
.avatar-box {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  overflow: hidden;
  border: 2px solid var(--yk-color-border);
  background: var(--yk-color-surface-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.avatar-box img { width: 100%; height: 100%; object-fit: cover; }
.masthead-preview {
  width: 220px;
  aspect-ratio: 16 / 9;
  border-radius: var(--yk-radius-sm);
  overflow: hidden;
  border: 1px solid var(--yk-color-border);
  background: var(--yk-color-surface-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--yk-color-ink-faint);
  font-size: var(--yk-text-xs);
}
.masthead-preview img { width: 100%; height: 100%; object-fit: cover; }
.ops { display: flex; flex-wrap: wrap; align-items: center; gap: var(--yk-space-2); }
.hero-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: var(--yk-space-3); }
.hero-tile {
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-sm);
  overflow: hidden;
  background: var(--yk-color-surface-subtle);
}
.hero-tile img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; }
.hero-tile-bar { display: flex; align-items: center; justify-content: space-between; padding: 6px; gap: 4px; }
.social-row { display: grid; grid-template-columns: 32px 160px minmax(0, 1fr) auto; align-items: center; gap: var(--yk-space-2); }
.social-icon-preview {
  width: 32px;
  height: 32px;
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface-muted);
  color: var(--yk-color-primary-strong);
  display: flex;
  align-items: center;
  justify-content: center;
}
.save-bar {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--yk-space-4) var(--yk-space-5);
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-card);
  background: var(--yk-color-surface-glass);
  backdrop-filter: blur(10px);
}
@media (max-width: 720px) {
  .grid-2 { grid-template-columns: 1fr; }
  .social-row { grid-template-columns: 1fr; }
}
`;

export class YukilogAdminSettings extends YukilogElement {
  static styles = [STYLES];

  #draft = null;
  #pickerTarget = null; // avatar | masthead | hero
  #focalIndex = -1;
  #pwOpen = false;
  #pwCurrent = '';
  #pwNext = '';

  onConnect() {
    if (adminStore.settings) this.#draft = structuredClone(adminStore.settings);
    adminStore.addEventListener(
      'change',
      () => {
        if (!this.#draft && adminStore.settings) {
          this.#draft = structuredClone(adminStore.settings);
          this.requestRender();
        }
      },
      { signal: this.signal },
    );
  }

  #heroId(item) {
    return typeof item === 'string' ? item : item.mediaId;
  }

  async #save() {
    const d = this.#draft;
    if (!d) return;
    const body = {
      siteTitle: d.siteTitle.trim(),
      siteDescription: d.siteDescription?.trim() || null,
      ownerName: d.ownerName.trim(),
      ownerBio: d.ownerBio ?? '',
      avatarMediaId: d.avatarMediaId || null,
      avatarExternalUrl: d.avatarExternalUrl?.trim() || null,
      mastheadMediaId: d.mastheadMediaId || null,
      heroBackgroundMediaIds: d.heroBackgroundMediaIds || [],
      heroTitle: d.heroTitle.trim(),
      heroTitleAccent: d.heroTitleAccent ?? '',
      heroQuote: d.heroQuote?.trim() || null,
      socialLinks: (d.socialLinks || [])
        .map((l) => ({ label: l.label.trim(), url: l.url.trim() }))
        .filter((l) => l.label || l.url),
    };
    await adminStore.run(async () => {
      const updated = await adminApi.putSettings(body);
      this.#draft = structuredClone(updated);
      await adminStore.refreshAll();
    }, '站点设置已保存');
  }

  async #changePassword() {
    if (this.#pwNext.length < 12) return toast.error('新密码至少 12 位');
    await adminStore.run(async () => {
      await adminApi.changePassword(this.#pwCurrent, this.#pwNext);
      this.#pwOpen = false;
      this.#pwCurrent = '';
      this.#pwNext = '';
      await adminStore.logout();
    }, ADMIN_COPY.auth.passwordChanged);
  }

  template() {
    const d = this.#draft;
    if (!d) return html`<yukilog-skeleton lines="6" height="28"></yukilog-skeleton>`;
    const c = ADMIN_COPY.settings;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const avatarMedia = d.avatarMediaId ? mediaMap.get(d.avatarMediaId) : null;
    const avatarUrl = avatarMedia?.url || d.avatarExternalUrl || '';
    const mastheadMedia = d.mastheadMediaId ? mediaMap.get(d.mastheadMediaId) : null;
    const heroBgs = d.heroBackgroundMediaIds || [];

    return html`
      <yukilog-panel title="${c.sectionBasic}">
        <div class="stack">
          <div class="grid-2">
            <yukilog-input label="${c.fieldSiteTitle}" data-f="siteTitle" value="${d.siteTitle}"></yukilog-input>
            <yukilog-input label="${c.fieldOwnerName}" data-f="ownerName" value="${d.ownerName}"></yukilog-input>
          </div>
          <yukilog-input label="${c.fieldSiteDesc}" maxlength="300" data-f="siteDescription" value="${d.siteDescription || ''}"></yukilog-input>
          <yukilog-textarea label="${c.fieldOwnerBio}" rows="3" data-f="ownerBio" value="${d.ownerBio || ''}"></yukilog-textarea>
        </div>
      </yukilog-panel>

      <yukilog-panel title="${c.sectionIdentity}">
        <div class="avatar-row">
          <div class="avatar-box">${avatarUrl ? html`<img src="${avatarUrl}" alt="头像">` : '无'}</div>
          <div class="stack" style="flex:1">
            <div class="ops">
              <yukilog-button size="sm" data-pick="avatar">${c.pickFromLibrary}</yukilog-button>
              ${d.avatarMediaId ? html`<yukilog-button size="sm" tone="ghost" data-clear="avatar">${c.clearSelection}</yukilog-button>` : ''}
            </div>
            <yukilog-input label="${c.fieldAvatarUrl}" type="url" data-f="avatarExternalUrl" value="${d.avatarExternalUrl || ''}"></yukilog-input>
          </div>
        </div>
      </yukilog-panel>

      <yukilog-panel title="${c.sectionHero}">
        <div class="stack">
          <div class="grid-2">
            <yukilog-input label="${c.fieldHeroTitle}" maxlength="40" data-f="heroTitle" value="${d.heroTitle}"></yukilog-input>
            <yukilog-input label="${c.fieldHeroAccent}" maxlength="8" data-f="heroTitleAccent" value="${d.heroTitleAccent}"></yukilog-input>
          </div>
          <yukilog-input label="${c.fieldHeroQuote}" maxlength="120" data-f="heroQuote" value="${d.heroQuote || ''}"></yukilog-input>

          <div>
            <div class="ops" style="margin-bottom:10px">
              <strong style="font-size:var(--yk-text-sm)">${c.fieldHeroBgs}（${heroBgs.length}/12）</strong>
              <yukilog-button size="sm" data-pick="hero" ${heroBgs.length >= 12 ? 'disabled' : ''}>${c.addHeroBg}</yukilog-button>
            </div>
            ${heroBgs.length
              ? html`<div class="hero-grid">
                  ${heroBgs.map((item, idx) => {
                    const id = this.#heroId(item);
                    const media = mediaMap.get(id);
                    const focal = typeof item === 'object' ? item.position : null;
                    return html`
                      <div class="hero-tile">
                        ${media ? html`<img src="${media.thumb_url || media.url}" alt="">` : ''}
                        <div class="hero-tile-bar">
                          <div class="ops">
                            <yukilog-button size="sm" tone="ghost" data-hmove="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>↑</yukilog-button>
                            <yukilog-button size="sm" tone="ghost" data-hmove="${idx}" data-dir="1" ${idx === heroBgs.length - 1 ? 'disabled' : ''}>↓</yukilog-button>
                            <yukilog-button size="sm" tone="ghost" data-hfocal="${idx}" title="${focal || c.pickFocal}">⌖</yukilog-button>
                          </div>
                          <yukilog-button size="sm" tone="danger" data-hdel="${idx}">×</yukilog-button>
                        </div>
                      </div>
                    `;
                  })}
                </div>`
              : html`<yukilog-empty text="尚未配置首屏背景图"></yukilog-empty>`}
          </div>

          <div>
            <div class="ops" style="margin-bottom:8px">
              <strong style="font-size:var(--yk-text-sm)">${c.fieldMasthead}</strong>
              <yukilog-button size="sm" data-pick="masthead">${c.pickFromLibrary}</yukilog-button>
              ${d.mastheadMediaId ? html`<yukilog-button size="sm" tone="ghost" data-clear="masthead">${c.clearSelection}</yukilog-button>` : ''}
            </div>
            <div class="masthead-preview">
              ${mastheadMedia ? html`<img src="${mastheadMedia.card_url || mastheadMedia.url}" alt="">` : '未设置'}
            </div>
          </div>
        </div>
      </yukilog-panel>

      <yukilog-panel title="${c.sectionSocial}" count="${(d.socialLinks || []).length}/12">
        <yukilog-button slot="actions" size="sm" data-act="add-social">
          <yukilog-icon name="plus" size="14"></yukilog-icon>${c.addSocial}
        </yukilog-button>
        <div class="stack">
          ${(d.socialLinks || []).map(
            (link, idx) => html`
              <div class="social-row">
                <div class="social-icon-preview">
                  <yukilog-icon name="${resolveSocialIcon(link.label)}" size="16"></yukilog-icon>
                </div>
                <yukilog-input placeholder="${c.socialLabelPlaceholder}" data-sl-label="${idx}" value="${link.label}"></yukilog-input>
                <yukilog-input placeholder="${c.socialUrlPlaceholder}" data-sl-url="${idx}" value="${link.url}"></yukilog-input>
                <yukilog-button size="sm" tone="danger" data-sl-del="${idx}">${COMMON_COPY.actions.delete}</yukilog-button>
              </div>
            `,
          )}
        </div>
      </yukilog-panel>

      <div class="save-bar">
        <yukilog-button size="sm" tone="ghost" data-act="open-pw">${ADMIN_COPY.auth.changePassword}</yukilog-button>
        <yukilog-button tone="primary" data-act="save" ${adminStore.busy ? 'loading' : ''}>${c.saveSettings}</yukilog-button>
      </div>

      <yukilog-media-picker images-only></yukilog-media-picker>
      <yukilog-focal-picker></yukilog-focal-picker>

      <yukilog-modal title="${ADMIN_COPY.auth.changePassword}" size="sm" ${this.#pwOpen ? 'open' : ''}>
        <div class="stack">
          <yukilog-input label="${ADMIN_COPY.auth.currentPassword}" type="password" data-pw="current" value="${this.#pwCurrent}"></yukilog-input>
          <yukilog-input label="${ADMIN_COPY.auth.newPassword}" type="password" data-pw="next" value="${this.#pwNext}"></yukilog-input>
        </div>
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="close-pw">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="do-pw">${COMMON_COPY.actions.confirm}</yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const d = this.#draft;
    if (!d) return;

    for (const key of ['siteTitle', 'ownerName', 'siteDescription', 'ownerBio', 'avatarExternalUrl', 'heroTitle', 'heroTitleAccent', 'heroQuote']) {
      this.$(`[data-f="${key}"]`)?.addEventListener('input', (e) => { d[key] = e.detail.value; }, { signal: this.signal });
    }

    const picker = this.$('yukilog-media-picker');
    if (picker) {
      picker.media = adminStore.media;
      picker.addEventListener(
        'pick',
        (e) => {
          if (this.#pickerTarget === 'avatar') d.avatarMediaId = e.detail.media?.id || null;
          else if (this.#pickerTarget === 'masthead') d.mastheadMediaId = e.detail.media?.id || null;
          else if (this.#pickerTarget === 'hero') {
            const next = [...(d.heroBackgroundMediaIds || [])];
            for (const m of e.detail.mediaList || []) {
              if (next.length >= 12) break;
              if (!next.some((item) => this.#heroId(item) === m.id)) next.push(m.id);
            }
            d.heroBackgroundMediaIds = next;
          }
          this.#pickerTarget = null;
          this.requestRender();
        },
        { signal: this.signal },
      );
    }

    for (const btn of this.$$('[data-pick]')) {
      btn.addEventListener('click', () => {
        this.#pickerTarget = btn.dataset.pick;
        picker.toggleAttribute('multiple', this.#pickerTarget === 'hero');
        picker.setSelected(
          this.#pickerTarget === 'avatar'
            ? d.avatarMediaId
            : this.#pickerTarget === 'masthead'
              ? d.mastheadMediaId
              : [],
        );
        picker.open = true;
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-clear]')) {
      btn.addEventListener('click', () => {
        if (btn.dataset.clear === 'avatar') d.avatarMediaId = null;
        if (btn.dataset.clear === 'masthead') d.mastheadMediaId = null;
        this.requestRender();
      }, { signal: this.signal });
    }

    for (const btn of this.$$('[data-hmove]')) {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.hmove);
        const j = i + Number(btn.dataset.dir);
        const list = [...(d.heroBackgroundMediaIds || [])];
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        d.heroBackgroundMediaIds = list;
        this.requestRender();
      }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-hdel]')) {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.hdel);
        d.heroBackgroundMediaIds = (d.heroBackgroundMediaIds || []).filter((_, idx) => idx !== i);
        this.requestRender();
      }, { signal: this.signal });
    }

    const focalPicker = this.$('yukilog-focal-picker');
    for (const btn of this.$$('[data-hfocal]')) {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.hfocal);
        const item = (d.heroBackgroundMediaIds || [])[idx];
        const media = adminStore.media.find((m) => m.id === this.#heroId(item));
        if (!media || !focalPicker) return;
        this.#focalIndex = idx;
        focalPicker.configure({
          src: media.url,
          position: typeof item === 'object' ? item.position : null,
          size: typeof item === 'object' ? item.size : null,
        });
      }, { signal: this.signal });
    }
    focalPicker?.addEventListener(
      'focal-save',
      (e) => {
        const idx = this.#focalIndex;
        const list = [...(d.heroBackgroundMediaIds || [])];
        if (!list[idx]) return;
        const mediaId = this.#heroId(list[idx]);
        list[idx] = e.detail.size
          ? { mediaId, position: e.detail.position, size: e.detail.size }
          : { mediaId, position: e.detail.position };
        d.heroBackgroundMediaIds = list;
        this.requestRender();
      },
      { signal: this.signal },
    );
    focalPicker?.addEventListener(
      'focal-clear',
      () => {
        const idx = this.#focalIndex;
        const list = [...(d.heroBackgroundMediaIds || [])];
        if (!list[idx]) return;
        list[idx] = this.#heroId(list[idx]);
        d.heroBackgroundMediaIds = list;
        this.requestRender();
      },
      { signal: this.signal },
    );

    this.$('[data-act="add-social"]')?.addEventListener('click', () => {
      d.socialLinks = [...(d.socialLinks || []), { label: '', url: '' }];
      this.requestRender();
    }, { signal: this.signal });
    for (const input of this.$$('[data-sl-label]')) {
      input.addEventListener('input', (e) => { d.socialLinks[Number(input.dataset.slLabel)].label = e.detail.value; }, { signal: this.signal });
    }
    for (const input of this.$$('[data-sl-url]')) {
      input.addEventListener('input', (e) => { d.socialLinks[Number(input.dataset.slUrl)].url = e.detail.value; }, { signal: this.signal });
    }
    for (const btn of this.$$('[data-sl-del]')) {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.slDel);
        d.socialLinks = d.socialLinks.filter((_, i) => i !== idx);
        this.requestRender();
      }, { signal: this.signal });
    }

    this.$('[data-act="save"]')?.addEventListener('click', () => void this.#save(), { signal: this.signal });
    this.$('[data-act="open-pw"]')?.addEventListener('click', () => { this.#pwOpen = true; this.requestRender(); }, { signal: this.signal });
    this.$('yukilog-modal')?.addEventListener('close', () => { this.#pwOpen = false; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close-pw"]')?.addEventListener('click', () => { this.#pwOpen = false; this.requestRender(); }, { signal: this.signal });
    this.$('[data-pw="current"]')?.addEventListener('input', (e) => { this.#pwCurrent = e.detail.value; }, { signal: this.signal });
    this.$('[data-pw="next"]')?.addEventListener('input', (e) => { this.#pwNext = e.detail.value; }, { signal: this.signal });
    this.$('[data-act="do-pw"]')?.addEventListener('click', () => void this.#changePassword(), { signal: this.signal });
  }
}

defineElement('yukilog-admin-settings', YukilogAdminSettings);
