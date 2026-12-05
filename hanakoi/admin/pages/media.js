/**
 * 管理端媒体库页：<yukilog-admin-media>
 * - 顶栏：毛玻璃胶囊滑块 <yukilog-tabs>（媒体库 / 正文外链扫描）+ 实时搜索；
 * - 双联入库工作舱：左侧点击/拖拽/粘贴多文件上传，右侧 URL 输入即弹出悬浮毛玻璃实时预览框（零挤压下方列表）；
 * - 按真实用途自动分类（全部 / 未使用 / 首屏背景 / 刊头背景 / 文章封面 / 系列封面 / 动态配图 / 正文插图 / 头像），
 *   采用 6×2 卡片网格 + 全站共享 <yukilog-pager> 毛玻璃翻页与键盘 ←/→ 翻页；支持画廊灯箱与引用保护删除。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatBytes } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';
import {
  MEDIA_GROUP_ORDER,
  buildMediaCategoryOptions,
  classifyMediaList,
} from '../state/media-usage.js';

const PAGE_SIZE = 18;
const GROUP_RANK = Object.freeze(
  Object.fromEntries(MEDIA_GROUP_ORDER.map((key, idx) => [key, idx])),
);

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
  #page = 1;
  #totalPages = 1;
  #fetchUrl = '';
  #fetchPreviewOpen = false;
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
          if (this.#tab === 'library') this.#renderLibrary(0, false);
        }
      },
      { signal: this.signal },
    );

    // 点击 URL 拉取区外部自动收起悬浮预览框
    document.addEventListener(
      'mousedown',
      (event) => {
        if (!this.#fetchPreviewOpen) return;
        const zone = this.$('#fetch-zone');
        if (zone && !event.composedPath().includes(zone)) {
          this.#closeFetchPreview();
        }
      },
      { signal: this.signal },
    );

    // 键盘 ← / → 翻页 + ESC 收起 URL 预览浮窗
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.#fetchPreviewOpen) {
          this.#closeFetchPreview();
          return;
        }
        if (this.#tab !== 'library' || e.metaKey || e.ctrlKey || e.altKey) return;
        if (this.$('#media-delete-modal')?.open) return;
        const target = e.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
        if (e.key === 'ArrowLeft' && this.#page > 1) {
          e.preventDefault();
          this.#goPage(this.#page - 1);
        } else if (e.key === 'ArrowRight' && this.#page < this.#totalPages) {
          e.preventDefault();
          this.#goPage(this.#page + 1);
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

  #goPage(next) {
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#renderLibrary(dir, true);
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
        this.#page = 1;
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
      this.#closeFetchPreview();
      this.#markFresh(created.id);
      this.#page = 1;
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
    this.classList.toggle('is-external-tab', !isLib);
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

  #closeFetchPreview() {
    this.#fetchPreviewOpen = false;
    const pop = this.$('#fetch-preview-popover');
    if (pop) {
      pop.classList.remove('is-visible');
      pop.replaceChildren();
    }
  }

  #scheduleFetchPreview() {
    if (this.#previewTimer) clearTimeout(this.#previewTimer);
    this.#previewTimer = setTimeout(() => {
      this.#previewTimer = 0;
      this.#renderFetchPreview();
    }, 200);
  }

  #renderFetchPreview() {
    const pop = this.$('#fetch-preview-popover');
    if (!pop) return;
    const raw = this.#fetchUrl.trim();
    if (!raw) {
      this.#closeFetchPreview();
      return;
    }

    this.#fetchPreviewOpen = true;
    const c = ADMIN_COPY.media;
    const parsed = parseHttpUrl(raw);
    pop.classList.add('is-visible');

    if (!parsed) {
      renderInto(
        pop,
        html`
          <div class="fetch-popover-card">
            <div class="fetch-preview-note is-warn">${c.fetchPreviewInvalid}</div>
            <button class="pop-close" type="button" data-close-pop aria-label="${COMMON_COPY.actions.close}">
              <yukilog-icon name="close" size="14"></yukilog-icon>
            </button>
          </div>
        `,
      );
      pop.querySelector('[data-close-pop]')?.addEventListener('click', () => this.#closeFetchPreview());
      return;
    }

    const href = parsed.href;
    const video = isVideoUrl(href);

    renderInto(
      pop,
      html`
        <div class="fetch-popover-card">
          <div class="fetch-thumb-box" id="fetch-thumb-box">
            ${video
              ? html`<video class="fetch-thumb-media" src="${href}" muted controls preload="metadata"></video>`
              : html`<img class="fetch-thumb-media is-loading" id="fetch-preview-img" src="${href}" referrerpolicy="no-referrer" alt="预览">`}
          </div>
          <div class="fetch-preview-info">
            <div class="fetch-host">${parsed.hostname}</div>
            <div class="fetch-status" id="fetch-status-text">${c.fetchPreviewLoading}</div>
          </div>
          <button class="pop-close" type="button" data-close-pop aria-label="${COMMON_COPY.actions.close}">
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </button>
        </div>
      `,
    );

    pop.querySelector('[data-close-pop]')?.addEventListener('click', () => this.#closeFetchPreview());

    if (video) {
      const status = pop.querySelector('#fetch-status-text');
      if (status) status.textContent = c.fetchPreviewReady(0, 0);
      return;
    }

    const img = pop.querySelector('#fetch-preview-img');
    const status = pop.querySelector('#fetch-status-text');
    const box = pop.querySelector('#fetch-thumb-box');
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

  #renderLibrary(direction = 0, animate = false) {
    const catHost = this.$('#media-cat-bar');
    const bodyHost = this.$('#media-library-body');
    const footHost = this.$('#media-foot-host');
    if (!catHost || !bodyHost || !footHost) return;

    const c = ADMIN_COPY.media;
    const classified = classifyMediaList(adminStore.media, adminStore);
    const catOpts = buildMediaCategoryOptions(classified);
    if (!catOpts.some((opt) => opt.key === this.#category)) {
      this.#category = 'all';
      this.#page = 1;
    }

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
        this.#page = 1;
        this.#renderLibrary(0, true);
      });
    }

    const q = this.#query.trim().toLowerCase();
    let filtered = classified.filter((item) => {
      if (this.#category !== 'all' && !item._usages.includes(this.#category)) return false;
      if (q) {
        const hay = `${item.original_name || ''} ${item.source_url || ''} ${(item._refs || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // 「全部」视图下按用途优先级（未使用 → 首屏 → 刊头 → 文章封面 → 系列封面 → 动态 → 正文 → 头像）有序排列
    if (this.#category === 'all') {
      filtered = [...filtered].sort((a, b) => {
        const freshDiff = (this.#freshIds.has(b.id) ? 1 : 0) - (this.#freshIds.has(a.id) ? 1 : 0);
        if (freshDiff) return freshDiff;
        const ra = GROUP_RANK[a._primaryCategory] ?? 99;
        const rb = GROUP_RANK[b._primaryCategory] ?? 99;
        return ra - rb;
      });
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    this.#totalPages = totalPages;
    if (this.#page > totalPages) this.#page = totalPages;

    if (!total) {
      renderInto(
        bodyHost,
        html`<div class="empty-card"><yukilog-empty text="${c.emptyCategory}"></yukilog-empty></div>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      return;
    }

    const start = (this.#page - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);
    const byId = new Map(pageItems.map((item) => [item.id, item]));

    // 灯箱画廊涵盖当前筛选全集，允许跨页连贯左右浏览
    const gallery = [];
    const galleryIndexById = new Map();
    for (const item of filtered) {
      if (!item.media_type?.startsWith('video/')) {
        galleryIndexById.set(item.id, gallery.length);
        gallery.push({ src: item.url, alt: item.original_name || '' });
      }
    }

    renderInto(
      bodyHost,
      html`
        <div class="media-grid">
          ${pageItems.map((item) => this.#renderCard(item, galleryIndexById.get(item.id) ?? 0))}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.resultSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-media" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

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

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(bodyHost.querySelectorAll('.media-card'), { direction, stagger: 16, distance: 12, duration: 240 });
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

          <div class="fetch-zone" id="fetch-zone">
            <div class="fetch-row">
              <yukilog-input
                id="fetch-url-input"
                type="url"
                placeholder="${c.fetchUrlPlaceholder}"
                value="${this.#fetchUrl}"
              ></yukilog-input>
              <yukilog-button id="fetch-submit" tone="ink" pill>${c.fetchAction}</yukilog-button>
            </div>
            <!-- 悬浮毛玻璃预览浮窗：绝对定位漂浮在下方列表上方，绝不挤压页面布局 -->
            <div class="fetch-preview-popover" id="fetch-preview-popover"></div>
          </div>
        </div>

        <div id="media-cat-bar"></div>
        <div class="library-stage" id="media-library-body"></div>
        <footer class="media-foot" id="media-foot-host"></footer>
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
    this.#renderLibrary(0, false);

    this.$('#media-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'library';
        if (next === this.#tab) return;
        this.#tab = next;
        this.#closeFetchPreview();
        this.#syncTabPanes();
        if (this.#tab === 'external') void this.#loadExternalRefs();
        else this.#renderLibrary(0, false);
      },
      { signal: this.signal },
    );

    this.$('#media-search')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.#page = 1;
        this.#renderLibrary(0, false);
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

    // URL 悬浮实时预览与拉取
    const fetchInput = this.$('#fetch-url-input');
    fetchInput?.addEventListener(
      'focusin',
      () => {
        if (this.#fetchUrl.trim() && !this.#fetchPreviewOpen) {
          this.#renderFetchPreview();
        }
      },
      { signal: this.signal },
    );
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
