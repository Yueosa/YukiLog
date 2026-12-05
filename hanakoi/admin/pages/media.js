/**
 * 管理端媒体库页：<yukilog-admin-media>
 * - 顶栏：毛玻璃胶囊滑块 <yukilog-tabs>（媒体库 / 正文外链扫描）+ 实时搜索；
 * - 双联入库工作舱：左侧点击/拖拽/粘贴多文件上传，右侧 URL 输入即实时预览图 + 服务端拉取入库；
 * - 按真实用途自动分类（全部 / 未使用 / 首屏背景 / 刊头背景 / 文章封面 / 系列封面 / 动态配图 / 正文插图 / 头像），
 *   「全部」模式下自动按用途分组展示；卡片支持画廊灯箱、一键复制 URL / .ly 引用与自定义删除确认弹窗。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatBytes } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';
import {
  MEDIA_GROUP_ORDER,
  buildMediaCategoryOptions,
  categoryLabel,
  classifyMediaList,
} from '../state/media-usage.js';

const sheet = await loadStyleSheet(new URL('./media.css', import.meta.url));

function parseHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u;
  } catch {
    return null;
  }
  return null;
}

function isVideoUrl(url) {
  return /\.(mp4|webm)(\?.*)?$/i.test(url);
}

function buildLySnippet(item) {
  const alt = (item.original_name || '媒体').replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '');
  if (item.media_type?.startsWith('video/')) {
    return `![${alt}](${item.url}){type=video}`;
  }
  return `![${alt}](${item.url})`;
}

export class YukilogAdminMedia extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #tab = 'library';
  #category = 'all';
  #query = '';
  #fetchUrl = '';
  #fetching = false;
  #uploadingText = '';
  #freshIds = new Set();
  #externalRefs = null;
  #loadingExternal = false;
  #pendingDelete = null;
  #previewTimer = 0;

  onConnect() {
    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;
        if (this.#mounted) {
          this.#syncTabs();
          if (this.#tab === 'library') this.#renderLibrary();
        }
      },
      { signal: this.signal },
    );

    // 支持页面内直接 Ctrl+V 粘贴剪贴板图片快速上传
    window.addEventListener(
      'paste',
      (event) => {
        if (this.#tab !== 'library') return;
        const target = event.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
        const files = [...(event.clipboardData?.files || [])].filter(
          (f) => f.type.startsWith('image/') || f.type.startsWith('video/'),
        );
        if (files.length) {
          event.preventDefault();
          void this.#uploadFiles(files);
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    if (this.#previewTimer) clearTimeout(this.#previewTimer);
  }

  #markFresh(id) {
    if (!id) return;
    this.#freshIds.add(id);
    setTimeout(() => {
      this.#freshIds.delete(id);
      const card = this.$(`[data-media-id="${id}"]`);
      card?.classList.remove('is-fresh');
    }, 2600);
  }

  async #uploadFiles(files) {
    if (!files.length || this.#uploadingText) return;
    const c = ADMIN_COPY.media;
    let done = 0;
    const uploaded = [];
    this.#uploadingText = c.uploadingProgress(0, files.length);
    this.#syncDropStatus();
    try {
      for (const file of files) {
        const created = await adminApi.uploadMedia(file);
        done += 1;
        uploaded.push(created);
        this.#markFresh(created.id);
        adminStore.addMedia(created);
        this.#uploadingText = c.uploadingProgress(done, files.length);
        this.#syncDropStatus();
      }
      toast.success(c.uploadedToast(uploaded.length));
    } catch (error) {
      toast.error(error?.message || '上传失败');
    } finally {
      this.#uploadingText = '';
      this.#syncDropStatus();
      const input = this.$('#file-input');
      if (input) input.value = '';
    }
  }

  async #doFetchUrl() {
    if (this.#fetching) return;
    const c = ADMIN_COPY.media;
    const parsed = parseHttpUrl(this.#fetchUrl);
    if (!parsed) {
      toast.error(c.fetchPreviewInvalid);
      return;
    }
    this.#fetching = true;
    this.#syncFetchButton();
    try {
      const created = await adminApi.fetchMediaUrl(parsed.href);
      this.#fetchUrl = '';
      const urlInput = this.$('#fetch-url-input');
      if (urlInput) urlInput.value = '';
      this.#renderFetchPreview();
      this.#markFresh(created.id);
      adminStore.addMedia(created);
      toast.success(c.fetchedToast);
    } catch (error) {
      toast.error(error?.message || '拉取失败');
    } finally {
      this.#fetching = false;
      this.#syncFetchButton();
    }
  }

  async #loadExternalRefs(force = false) {
    if (this.#loadingExternal) return;
    if (!force && this.#externalRefs !== null) {
      this.#renderExternal();
      return;
    }
    this.#loadingExternal = true;
    this.#renderExternal();
    try {
      this.#externalRefs = await adminApi.externalMediaRefs();
    } catch (error) {
      toast.error(error?.message || '扫描外链失败');
      this.#externalRefs = [];
    } finally {
      this.#loadingExternal = false;
      this.#syncTabs();
      if (this.#tab === 'external') this.#renderExternal();
    }
  }

  #syncTabs() {
    const tabs = this.$('#media-tabs');
    if (!tabs) return;
    const c = ADMIN_COPY.media;
    tabs.items = [
      { value: 'library', label: c.tabLibrary, count: adminStore.media.length },
      {
        value: 'external',
        label: c.tabExternal,
        count: this.#externalRefs !== null ? this.#externalRefs.length : undefined,
      },
    ];
    tabs.value = this.#tab;
  }

  #syncTabPanes() {
    const isLib = this.#tab === 'library';
    this.$('#media-search')?.classList.toggle('is-hidden', !isLib);
    this.$('#library-pane')?.classList.toggle('is-hidden', !isLib);
    this.$('#external-pane')?.classList.toggle('is-hidden', isLib);
  }

  #syncDropStatus() {
    const titleEl = this.$('#drop-title');
    const zone = this.$('#drop-zone');
    if (titleEl) {
      titleEl.textContent = this.#uploadingText || ADMIN_COPY.media.dropTitle;
    }
    zone?.classList.toggle('is-busy', Boolean(this.#uploadingText));
  }

  #syncFetchButton() {
    const btn = this.$('#fetch-submit');
    if (!btn) return;
    const c = ADMIN_COPY.media;
    btn.textContent = this.#fetching ? c.fetchingAction : c.fetchAction;
    if (this.#fetching) btn.setAttribute('loading', '');
    else btn.removeAttribute('loading');
  }

  #scheduleFetchPreview() {
    if (this.#previewTimer) clearTimeout(this.#previewTimer);
    this.#previewTimer = setTimeout(() => {
      this.#previewTimer = 0;
      this.#renderFetchPreview();
    }, 220);
  }

  #renderFetchPreview() {
    const host = this.$('#fetch-preview-host');
    if (!host) return;
    const raw = this.#fetchUrl.trim();
    if (!raw) {
      host.replaceChildren();
      host.classList.remove('is-visible');
      return;
    }

    const c = ADMIN_COPY.media;
    const parsed = parseHttpUrl(raw);
    host.classList.add('is-visible');

    if (!parsed) {
      renderInto(
        host,
        html`<div class="fetch-preview-note is-warn">${c.fetchPreviewInvalid}</div>`,
      );
      return;
    }

    const href = parsed.href;
    const video = isVideoUrl(href);

    renderInto(
      host,
      html`
        <div class="fetch-preview-card">
          <div class="fetch-thumb-box" id="fetch-thumb-box">
            ${video
              ? html`<video class="fetch-thumb-media" src="${href}" muted controls preload="metadata"></video>`
              : html`<img class="fetch-thumb-media is-loading" id="fetch-preview-img" src="${href}" referrerpolicy="no-referrer" alt="预览">`}
          </div>
          <div class="fetch-preview-info">
            <div class="fetch-host">${parsed.hostname}</div>
            <div class="fetch-status" id="fetch-status-text">${c.fetchPreviewLoading}</div>
          </div>
        </div>
      `,
    );

    if (video) {
      const status = host.querySelector('#fetch-status-text');
      if (status) status.textContent = c.fetchPreviewReady(0, 0);
      return;
    }

    const img = host.querySelector('#fetch-preview-img');
    const status = host.querySelector('#fetch-status-text');
    const box = host.querySelector('#fetch-thumb-box');
    if (!img) return;

    img.addEventListener('load', () => {
      img.classList.remove('is-loading');
      if (status) {
        status.textContent = c.fetchPreviewReady(img.naturalWidth, img.naturalHeight);
        status.classList.add('is-ok');
      }
      box?.classList.add('is-zoomable');
      box?.addEventListener('click', () => openImageViewer([{ src: href, alt: parsed.hostname }], 0));
    });

    img.addEventListener('error', () => {
      img.remove();
      box?.classList.add('is-blocked');
      if (box) {
        renderInto(box, html`<yukilog-icon name="globe" size="22"></yukilog-icon>`);
      }
      if (status) {
        status.textContent = c.fetchPreviewBlocked;
        status.classList.add('is-warn');
      }
    });
  }

  #openDeleteModal(item) {
    this.#pendingDelete = item;
    const modal = this.$('#media-delete-modal');
    const msg = this.$('#media-delete-msg');
    const refsHost = this.$('#media-delete-refs');
    const confirmBtn = this.$('[data-act="confirm-delete"]');
    if (msg) msg.textContent = ADMIN_COPY.media.deleteConfirm(item.original_name);
    if (refsHost) {
      if (item._refs?.length) {
        renderInto(
          refsHost,
          html`
            <div class="in-use-box">
              <div class="in-use-title">${ADMIN_COPY.media.inUseTitle}</div>
              <ul class="in-use-list">
                ${item._refs.map((r) => html`<li>${r}</li>`)}
              </ul>
            </div>
          `,
        );
      } else {
        refsHost.replaceChildren();
      }
    }
    if (confirmBtn) confirmBtn.removeAttribute('disabled');
    if (modal) modal.open = true;
  }

  #renderCard(item, galleryIdx) {
    const c = ADMIN_COPY.media;
    const isVideo = item.media_type?.startsWith('video/');
    const src = item.thumb_url || item.card_url || item.url;
    const extraUsageCount = Math.max(0, (item._usages?.length || 1) - 1);
    const isUnused = item._primaryCategory === 'unused';
    const isFresh = this.#freshIds.has(item.id);
    const usageTip = item._refs?.length ? item._refs.join(' · ') : '';

    return html`
      <article class="media-card ${isFresh ? 'is-fresh' : ''}" data-media-id="${item.id}">
        <div class="thumb-box ${isVideo ? 'is-video' : ''}" ${!isVideo ? html`data-gallery-idx="${galleryIdx}"` : ''}>
          ${isVideo
            ? html`<video class="thumb" src="${item.url}" muted controls preload="metadata"></video>`
            : html`<img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">`}

          <span
            class="usage-pill ${isUnused ? 'is-unused' : ''}"
            ${usageTip ? html`data-tip="${usageTip}" data-tip-pos="bottom"` : ''}
          >
            ${item._primaryLabel}${extraUsageCount ? ` +${extraUsageCount}` : ''}
          </span>

          ${item.origin === 'fetched'
            ? html`<span class="origin-pill">${c.originFetched}</span>`
            : ''}
        </div>

        <div class="card-meta">
          <div class="card-name-wrap" data-tip="${item.original_name}">
            <div class="card-name">${item.original_name}</div>
          </div>
          <div class="card-sub">
            ${item.width && item.height ? `${item.width}×${item.height} · ` : ''}${formatBytes(item.byte_size)}
          </div>
          <div class="card-ops">
            <yukilog-button size="sm" tone="secondary" data-copy-url="${item.url}">${c.copyUrl}</yukilog-button>
            <yukilog-button size="sm" tone="ghost" data-copy-ly="${item.id}">${c.copyMarkup}</yukilog-button>
            <button
              class="icon-del-btn"
              type="button"
              data-del-id="${item.id}"
              data-tip="${COMMON_COPY.actions.delete}"
              aria-label="${COMMON_COPY.actions.delete}"
            >
              <yukilog-icon name="trash" size="14"></yukilog-icon>
            </button>
          </div>
        </div>
      </article>
    `;
  }

  #renderLibrary() {
    const catHost = this.$('#media-cat-bar');
    const bodyHost = this.$('#media-library-body');
    if (!catHost || !bodyHost) return;

    const c = ADMIN_COPY.media;
    const classified = classifyMediaList(adminStore.media, adminStore);
    const catOpts = buildMediaCategoryOptions(classified);
    if (!catOpts.some((opt) => opt.key === this.#category)) this.#category = 'all';

    renderInto(
      catHost,
      html`
        <div class="cat-bar" role="group">
          ${catOpts.map(
            (opt) => html`
              <button
                class="cat-pill ${this.#category === opt.key ? 'is-active' : ''} ${opt.key === 'unused' ? 'is-unused' : ''}"
                type="button"
                data-cat="${opt.key}"
              >
                <span>${opt.label}</span>
                <span class="cat-count">${opt.count}</span>
              </button>
            `,
          )}
        </div>
      `,
    );

    for (const btn of catHost.querySelectorAll('[data-cat]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.cat || 'all';
        if (next === this.#category) return;
        this.#category = next;
        this.#renderLibrary();
      });
    }

    const q = this.#query.trim().toLowerCase();
    const filtered = classified.filter((item) => {
      if (this.#category !== 'all' && !item._usages.includes(this.#category)) return false;
      if (q) {
        const hay = `${item.original_name || ''} ${item.source_url || ''} ${(item._refs || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      renderInto(
        bodyHost,
        html`<div class="empty-card"><yukilog-empty text="${c.emptyCategory}"></yukilog-empty></div>`,
      );
      return;
    }

    const byId = new Map(filtered.map((item) => [item.id, item]));
    const gallery = [];
    const galleryIndexById = new Map();
    for (const item of filtered) {
      if (!item.media_type?.startsWith('video/')) {
        galleryIndexById.set(item.id, gallery.length);
        gallery.push({ src: item.url, alt: item.original_name || '' });
      }
    }

    const showGrouped = this.#category === 'all' && !q;
    if (showGrouped) {
      const groups = [];
      for (const key of MEDIA_GROUP_ORDER) {
        const items = filtered.filter((item) => item._primaryCategory === key);
        if (items.length) groups.push({ key, label: categoryLabel(key), items });
      }

      renderInto(
        bodyHost,
        html`
          <div class="group-stack">
            ${groups.map(
              (group) => html`
                <section class="media-group">
                  <header class="group-head">
                    <h2 class="group-title ${group.key === 'unused' ? 'is-unused' : ''}">${group.label}</h2>
                    <span class="group-count">${c.groupCount(group.items.length)}</span>
                  </header>
                  <div class="media-grid">
                    ${group.items.map((item) => this.#renderCard(item, galleryIndexById.get(item.id) ?? 0))}
                  </div>
                </section>
              `,
            )}
          </div>
        `,
      );
    } else {
      renderInto(
        bodyHost,
        html`
          <div class="media-grid">
            ${filtered.map((item) => this.#renderCard(item, galleryIndexById.get(item.id) ?? 0))}
          </div>
        `,
      );
    }

    for (const box of bodyHost.querySelectorAll('[data-gallery-idx]')) {
      box.addEventListener('click', () => {
        openImageViewer(gallery, Number(box.dataset.galleryIdx) || 0);
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-copy-url]')) {
      btn.addEventListener('click', () => {
        void navigator.clipboard.writeText(btn.dataset.copyUrl).then(() => toast.success(COMMON_COPY.actions.copied));
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-copy-ly]')) {
      btn.addEventListener('click', () => {
        const item = byId.get(btn.dataset.copyLy);
        if (!item) return;
        void navigator.clipboard.writeText(buildLySnippet(item)).then(() => toast.success(c.copiedMarkup));
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-del-id]')) {
      btn.addEventListener('click', () => {
        const item = byId.get(btn.dataset.delId);
        if (item) this.#openDeleteModal(item);
      });
    }
  }

  #renderExternal() {
    const host = this.$('#external-pane');
    if (!host) return;
    const c = ADMIN_COPY.media;

    if (this.#loadingExternal || this.#externalRefs === null) {
      renderInto(
        host,
        html`<div class="empty-card"><yukilog-skeleton lines="4" height="24"></yukilog-skeleton></div>`,
      );
      return;
    }

    if (!this.#externalRefs.length) {
      renderInto(
        host,
        html`<div class="empty-card"><yukilog-empty text="${c.emptyExternal}"></yukilog-empty></div>`,
      );
      return;
    }

    const gallery = this.#externalRefs.map((r) => ({ src: r.url, alt: r.url }));

    renderInto(
      host,
      html`
        <div class="ext-list">
          ${this.#externalRefs.map(
            (ref, idx) => html`
              <article class="ext-card">
                <button class="ext-thumb-btn" type="button" data-ext-zoom="${idx}" aria-label="大图预览">
                  <img class="ext-thumb" src="${ref.url}" referrerpolicy="no-referrer" alt="" loading="lazy">
                </button>
                <div class="ext-info">
                  <div class="ext-url">${ref.url}</div>
                  <div class="ext-usages">
                    ${ref.usages.map(
                      (u) => html`<yukilog-badge tone="${u.kind === 'article' ? 'primary' : 'secondary'}">
                        ${u.kind === 'article' ? '文章' : '动态'} · ${u.label}
                      </yukilog-badge>`,
                    )}
                  </div>
                </div>
                <div class="ext-ops">
                  <yukilog-button size="sm" tone="secondary" data-ext-fetch="${ref.url}">
                    ${c.fetchExternalOne}
                  </yukilog-button>
                </div>
              </article>
            `,
          )}
        </div>
      `,
    );

    for (const btn of host.querySelectorAll('[data-ext-zoom]')) {
      btn.addEventListener('click', () => {
        openImageViewer(gallery, Number(btn.dataset.extZoom) || 0);
      });
    }

    for (const btn of host.querySelectorAll('[data-ext-fetch]')) {
      btn.addEventListener('click', () => {
        const url = btn.dataset.extFetch;
        if (!url) return;
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const created = await adminApi.fetchMediaUrl(url);
            this.#markFresh(created.id);
            adminStore.addMedia(created);
            try {
              await navigator.clipboard.writeText(created.url);
            } catch {
              // 剪贴板不可用时忽略
            }
          }, c.fetchedExternalCopy)
          .finally(() => btn.removeAttribute('loading'));
      });
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.media;

    return html`
      <header class="media-head">
        <yukilog-tabs id="media-tabs" value="${this.#tab}" memory-key="admin:media-tabs"></yukilog-tabs>
        <yukilog-input
          class="media-search"
          id="media-search"
          placeholder="${c.searchPlaceholder}"
          value="${this.#query}"
        ></yukilog-input>
      </header>

      <section class="library-pane" id="library-pane">
        <div class="ingest-grid">
          <div class="drop-zone" id="drop-zone" role="button" tabindex="0">
            <input type="file" id="file-input" multiple accept="image/*,video/mp4,video/webm">
            <span class="drop-icon"><yukilog-icon name="upload" size="20"></yukilog-icon></span>
            <div class="drop-text">
              <strong id="drop-title">${c.dropTitle}</strong>
              <span>${c.dropHint}</span>
            </div>
          </div>

          <div class="fetch-zone">
            <div class="fetch-row">
              <yukilog-input
                id="fetch-url-input"
                type="url"
                placeholder="${c.fetchUrlPlaceholder}"
                value="${this.#fetchUrl}"
              ></yukilog-input>
              <yukilog-button id="fetch-submit" tone="ink" pill>${c.fetchAction}</yukilog-button>
            </div>
            <div class="fetch-preview-host" id="fetch-preview-host"></div>
          </div>
        </div>

        <div id="media-cat-bar"></div>
        <div id="media-library-body"></div>
      </section>

      <section class="external-pane is-hidden" id="external-pane"></section>

      <yukilog-modal id="media-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg" id="media-delete-msg"></p>
        <div id="media-delete-refs"></div>
        <div slot="footer" class="modal-ops">
          <yukilog-button tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncTabs();
    this.#syncTabPanes();
    this.#renderLibrary();

    this.$('#media-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'library';
        if (next === this.#tab) return;
        this.#tab = next;
        this.#syncTabPanes();
        if (this.#tab === 'external') void this.#loadExternalRefs();
        else this.#renderLibrary();
      },
      { signal: this.signal },
    );

    this.$('#media-search')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.#renderLibrary();
      },
      { signal: this.signal },
    );

    // 拖拽 & 点击上传舱
    const dropZone = this.$('#drop-zone');
    const fileInput = this.$('#file-input');
    dropZone?.addEventListener('click', () => fileInput?.click(), { signal: this.signal });
    dropZone?.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput?.click();
        }
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'dragover',
      (e) => {
        e.preventDefault();
        dropZone.classList.add('is-dragover');
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'dragleave',
      (e) => {
        if (!dropZone.contains(e.relatedTarget)) dropZone.classList.remove('is-dragover');
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'drop',
      (e) => {
        e.preventDefault();
        dropZone.classList.remove('is-dragover');
        const files = [...(e.dataTransfer?.files || [])];
        if (files.length) void this.#uploadFiles(files);
      },
      { signal: this.signal },
    );

    fileInput?.addEventListener(
      'change',
      () => {
        const files = [...(fileInput.files || [])];
        if (files.length) void this.#uploadFiles(files);
      },
      { signal: this.signal },
    );

    // URL 实时预览与拉取
    const fetchInput = this.$('#fetch-url-input');
    fetchInput?.addEventListener(
      'input',
      (e) => {
        this.#fetchUrl = e.detail?.value ?? '';
        this.#scheduleFetchPreview();
      },
      { signal: this.signal },
    );
    fetchInput?.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          void this.#doFetchUrl();
        }
      },
      { signal: this.signal },
    );
    this.$('#fetch-submit')?.addEventListener('click', () => void this.#doFetchUrl(), { signal: this.signal });

    // 删除确认弹窗
    const modal = this.$('#media-delete-modal');
    this.$('[data-act="cancel-delete"]')?.addEventListener(
      'click',
      () => {
        this.#pendingDelete = null;
        if (modal) modal.open = false;
      },
      { signal: this.signal },
    );
    this.$('[data-act="confirm-delete"]')?.addEventListener(
      'click',
      () => {
        const target = this.#pendingDelete;
        if (!target) return;
        const confirmBtn = this.$('[data-act="confirm-delete"]');
        confirmBtn?.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            await adminApi.deleteMedia(target.id);
            this.#pendingDelete = null;
            if (modal) modal.open = false;
            adminStore.removeMedia(target.id);
          }, COMMON_COPY.status.deleted)
          .finally(() => confirmBtn?.removeAttribute('loading'));
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-media', YukilogAdminMedia);
