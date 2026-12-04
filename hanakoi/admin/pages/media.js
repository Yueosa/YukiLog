/** 管理端媒体库页：<yukilog-admin-media>（图库 + 文件上传 + URL 抓取 + 外链扫描） */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatBytes } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host { display: flex; flex-direction: column; gap: var(--yk-space-4); }
.bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--yk-space-3); }
.ops { display: flex; flex-wrap: wrap; gap: var(--yk-space-2); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: var(--yk-space-4); }
.thumb { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; display: block; background: var(--yk-color-surface-muted); cursor: zoom-in; }
.meta { padding: var(--yk-space-3); display: flex; flex-direction: column; gap: 6px; }
.name { font-size: var(--yk-text-xs); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sub { font-family: var(--yk-font-mono); font-size: 11px; color: var(--yk-color-ink-faint); }
.ext-list { display: flex; flex-direction: column; gap: var(--yk-space-3); }
.ext-url { font-family: var(--yk-font-mono); font-size: var(--yk-text-xs); word-break: break-all; color: var(--yk-color-primary-strong); }
.ext-usages { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
input[type='file'] { display: none; }
`;

export class YukilogAdminMedia extends YukilogElement {
  static styles = [STYLES];

  #tab = 'library';
  #fetchOpen = false;
  #fetchUrl = '';
  #externalRefs = null;

  onConnect() {
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
  }

  async #loadExternalRefs() {
    try {
      this.#externalRefs = await adminApi.externalMediaRefs();
      this.requestRender();
    } catch (error) {
      toast.error(error?.message || '扫描外链失败');
    }
  }

  template() {
    const c = ADMIN_COPY.media;
    return html`
      <div class="bar">
        <yukilog-tabs value="${this.#tab}"></yukilog-tabs>
        <div class="ops">
          <input type="file" id="file-input" multiple>
          <yukilog-button tone="primary" size="sm" data-act="upload">${c.uploadFile}</yukilog-button>
          <yukilog-button tone="secondary" size="sm" data-act="open-fetch">${c.fetchUrl}</yukilog-button>
        </div>
      </div>

      ${this.#tab === 'library'
        ? adminStore.media.length
          ? html`<div class="grid">
              ${adminStore.media.map(
                (item) => html`
                  <yukilog-card padding="none">
                    <img class="thumb" src="${item.thumb_url || item.card_url || item.url}" data-preview="${item.url}" alt="${item.original_name}" loading="lazy">
                    <div class="meta">
                      <div class="name" title="${item.original_name}">${item.original_name}</div>
                      <div class="sub">${item.media_type} · ${formatBytes(item.byte_size)}${item.width ? ` · ${item.width}×${item.height}` : ''}</div>
                      <div class="ops">
                        <yukilog-button size="sm" data-copy="${item.url}">${c.copyUrl}</yukilog-button>
                        <yukilog-button size="sm" tone="danger" data-del="${item.id}" data-name="${item.original_name}">${COMMON_COPY.actions.delete}</yukilog-button>
                      </div>
                    </div>
                  </yukilog-card>
                `,
              )}
            </div>`
          : html`<yukilog-empty text="${COMMON_COPY.status.empty}"></yukilog-empty>`
        : this.#externalRefs === null
          ? html`<yukilog-skeleton lines="4" height="24"></yukilog-skeleton>`
          : this.#externalRefs.length
            ? html`<div class="ext-list">
                ${this.#externalRefs.map(
                  (ref) => html`
                    <yukilog-card padding="md">
                      <div class="ext-url">${ref.url}</div>
                      <div class="ext-usages">
                        ${ref.usages.map((u) => html`<yukilog-badge>${u.kind === 'article' ? '文章' : '动态'} · ${u.label}</yukilog-badge>`)}
                      </div>
                    </yukilog-card>
                  `,
                )}
              </div>`
            : html`<yukilog-empty text="正文中没有外链图片引用"></yukilog-empty>`}

      <yukilog-modal title="${c.fetchUrl}" ${this.#fetchOpen ? 'open' : ''}>
        <yukilog-input label="媒体 URL" type="url" placeholder="${c.fetchUrlPlaceholder}" value="${this.#fetchUrl}"></yukilog-input>
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="close-fetch">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="do-fetch">拉取入库</yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.media;
    const tabs = this.$('yukilog-tabs');
    if (tabs) {
      tabs.items = [
        { value: 'library', label: c.tabLibrary, count: adminStore.media.length },
        { value: 'external', label: c.tabExternal },
      ];
      tabs.value = this.#tab;
      tabs.addEventListener(
        'change',
        (e) => {
          this.#tab = e.detail.value;
          if (this.#tab === 'external' && this.#externalRefs === null) void this.#loadExternalRefs();
          this.requestRender();
        },
        { signal: this.signal },
      );
    }

    const fileInput = this.$('#file-input');
    this.$('[data-act="upload"]')?.addEventListener('click', () => fileInput?.click(), { signal: this.signal });
    fileInput?.addEventListener(
      'change',
      () => {
        const files = [...(fileInput.files || [])];
        if (!files.length) return;
        void adminStore.run(async () => {
          for (const file of files) await adminApi.uploadMedia(file);
          await adminStore.refreshAll();
        }, `已上传 ${files.length} 个媒体文件`);
      },
      { signal: this.signal },
    );

    this.$('[data-act="open-fetch"]')?.addEventListener('click', () => { this.#fetchOpen = true; this.requestRender(); }, { signal: this.signal });
    this.$('yukilog-modal')?.addEventListener('close', () => { this.#fetchOpen = false; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close-fetch"]')?.addEventListener('click', () => { this.#fetchOpen = false; this.requestRender(); }, { signal: this.signal });
    this.$('yukilog-input')?.addEventListener('input', (e) => { this.#fetchUrl = e.detail.value; }, { signal: this.signal });
    this.$('[data-act="do-fetch"]')?.addEventListener(
      'click',
      () => {
        if (!this.#fetchUrl.trim()) return toast.error('请输入媒体 URL');
        void adminStore.run(async () => {
          await adminApi.fetchMediaUrl(this.#fetchUrl.trim());
          this.#fetchUrl = '';
          this.#fetchOpen = false;
          await adminStore.refreshAll();
        }, '外链媒体已拉取入库');
      },
      { signal: this.signal },
    );

    for (const img of this.$$('[data-preview]')) {
      img.addEventListener('click', () => openImageViewer([{ src: img.dataset.preview, alt: img.alt }], 0), { signal: this.signal });
    }
    for (const btn of this.$$('[data-copy]')) {
      btn.addEventListener(
        'click',
        () => void navigator.clipboard.writeText(btn.dataset.copy).then(() => toast.success(COMMON_COPY.actions.copied)),
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-del]')) {
      btn.addEventListener(
        'click',
        () => {
          if (!confirm(c.deleteConfirm(btn.dataset.name))) return;
          void adminStore.run(async () => {
            await adminApi.deleteMedia(btn.dataset.del);
            await adminStore.refreshAll();
          }, COMMON_COPY.status.deleted);
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-admin-media', YukilogAdminMedia);
