/**
 * 管理端媒体库页：<yukilog-admin-media>
 * - 顶栏：毛玻璃胶囊滑块 <yukilog-tabs>（媒体库 / 正文外链扫描）+ 双 Tab 通用实时搜索；
 * - 媒体库：双联入库舱（./media/upload-dock.js）+ 用途分类 / 格式分段 / 排序 / 适配切换 +
 *   视口自适应 4:3 画框网格与未使用批量操作条（./media/media-card.js）+ 视觉查重裁决弹窗（./media/pair-review.js）；
 * - 正文外链扫描：去重引用巡检、类型/来源筛选与一键拉取替换正文闭环（./media/external-scan.js）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';
import { buildMediaCategoryOptions, classifyMediaList } from '../state/media-usage.js';
import {
  QUERY_DEFAULTS,
  filterAndSortLibraryItems,
  parseMediaQueryState,
  readStoredFitMode,
  resolveMediaUrl,
  writeStoredFitMode,
} from './media/helpers.js';
import {
  bindMediaGridEvents,
  executeBulkDeleteUnused,
  openAudioPreviewModal,
  openDeleteMediaModal,
  openVideoPreviewModal,
  renderBulkBar,
  renderCategoryBar,
  renderMediaCard,
  stopPreviewMedia,
  syncVisibleUnusedCheckboxes,
} from './media/media-card.js';
import { createUploadDockController, renderIngestDock } from './media/upload-dock.js';
import {
  pullAndReplaceExternal,
  renderExternalPane,
  scanExternalMediaRefs,
  syncExtRescanButton,
} from './media/external-scan.js';
import {
  createPairReviewController,
  renderPairReviewModal,
} from './media/pair-review.js';

const DEFAULT_LIB_PAGE_SIZE = 12;
const DEFAULT_EXT_PAGE_SIZE = 8;

const sheet = await loadStyleSheet(new URL('./media.css', import.meta.url));

export class YukilogAdminMedia extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['tab'];

  #mounted = false;
  #tab = 'library';
  #category = 'all';
  #mediaKind = 'all';
  #sort = 'newest';
  #fitMode = readStoredFitMode();
  #query = '';
  #page = 1;
  #totalPages = 1;
  #libPageSize = DEFAULT_LIB_PAGE_SIZE;

  #selectedUnused = new Set();
  #bulkDeleting = false;
  #lastPageItems = [];

  #extFilter = 'all';
  #extQuery = '';
  #extPage = 1;
  #extTotalPages = 1;
  #extPageSize = DEFAULT_EXT_PAGE_SIZE;
  #replacingUrls = new Set();

  #libFit = null;
  #extFit = null;
  #libFitReady = false;
  #extFitReady = false;
  #pinnedLibPage = 0;
  #pinnedExtPage = 0;

  #freshIds = new Set();
  #externalRefs = null;
  #loadingExternal = false;

  #pairReview = createPairReviewController({
    findClassifiedById: (id) => this.#findClassifiedById(id),
    onReusedExisting: (existingId) => {
      this.#markFresh(existingId);
      this.#pinnedLibPage = 0;
      this.#category = 'all';
      this.#page = 1;
      this.#syncHash();
      this.#renderLibrary(0, false);
    },
    onConfirmedGroup: () => {
      this.#pinnedLibPage = 0;
      this.#category = 'confirmed';
      this.#page = 1;
      this.#syncHash();
      this.#renderLibrary(0, false);
    },
  });

  #uploadDock = createUploadDockController({
    findClassifiedById: (id) => this.#findClassifiedById(id),
    onMediaAdded: (media, opts) => {
      this.#markFresh(media.id);
      this.#pinnedLibPage = 0;
      this.#category = 'all';
      this.#page = 1;
      this.#syncHash();
      adminStore.addMedia(media, opts);
    },
    onOpenSimilar: (uploaded, similarList) => {
      this.#pairReview.openSimilar(uploaded, similarList);
    },
  });

  #applyParams(params, { fallbackTab = 'library', pinPages = false } = {}) {
    const next = parseMediaQueryState(params, fallbackTab);
    const tabChanged = next.tab !== this.#tab;
    const libChanged =
      next.category !== this.#category ||
      next.mediaKind !== this.#mediaKind ||
      next.sort !== this.#sort ||
      next.query !== this.#query ||
      next.page !== this.#page;
    const extChanged =
      next.extFilter !== this.#extFilter ||
      next.extQuery !== this.#extQuery ||
      next.extPage !== this.#extPage;

    this.#tab = next.tab;
    this.#category = next.category;
    this.#mediaKind = next.mediaKind;
    this.#sort = next.sort;
    this.#query = next.query;
    this.#page = next.page;
    this.#extFilter = next.extFilter;
    this.#extQuery = next.extQuery;
    this.#extPage = next.extPage;
    this.#pinnedLibPage = pinPages && next.page > 1 ? next.page : 0;
    this.#pinnedExtPage = pinPages && next.extPage > 1 ? next.extPage : 0;

    return { tabChanged, libChanged, extChanged };
  }

  #syncHash() {
    writeHashParams(
      '#/media',
      {
        tab: this.#tab,
        cat: this.#category,
        kind: this.#mediaKind,
        sort: this.#sort,
        q: this.#query,
        page: this.#page,
        extFilter: this.#extFilter,
        extQ: this.#extQuery,
        extPage: this.#extPage,
      },
      QUERY_DEFAULTS,
    );
  }

  #syncLibraryControls() {
    const sortSelect = this.$('#media-sort');
    if (sortSelect && sortSelect.value !== this.#sort) sortSelect.value = this.#sort;
    const kindSeg = this.$('#media-kind-seg');
    if (kindSeg && kindSeg.value !== this.#mediaKind) kindSeg.value = this.#mediaKind;
    const search = this.$('#media-search');
    if (this.#tab === 'library' && search && search.value !== this.#query) {
      search.value = this.#query;
    }
  }

  onRouteQueryChange(params) {
    const diff = this.#applyParams(params);
    if (!this.#mounted) return;
    if (!diff.tabChanged && !diff.libChanged && !diff.extChanged) return;

    if (diff.tabChanged) {
      this.#uploadDock.closePreview();
      this.#syncTabs();
      this.#syncTabPanes();
      this.#syncLibraryControls();
      if (this.#tab === 'external') void this.#loadExternalRefs();
      else this.#renderLibrary(0, false);
      this.#remeasureActiveTab();
      return;
    }

    if (this.#tab === 'library' && diff.libChanged) {
      this.#syncLibraryControls();
      this.#renderLibrary(0, true);
    } else if (this.#tab === 'external' && diff.extChanged) {
      this.#syncTabPanes();
      this.#renderExternal(0, true);
    }
  }

  onConnect() {
    const initTab = this.getAttribute('tab') === 'external' ? 'external' : 'library';
    this.#applyParams(readHashParams(), { fallbackTab: initTab, pinPages: true });

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity' || kind === 'dispatches-changed') return;
        if (kind === 'sse-sync') {
          const scopes = event?.detail?.scopes || [];
          const libHit = scopes.some((s) =>
            ['media', 'articles', 'dynamics', 'series', 'friends', 'settings'].includes(s),
          );
          const extHit = scopes.some((s) => ['articles', 'dynamics'].includes(s));
          if (!libHit && !extHit) return;
          if (this.#mounted) {
            if (libHit) this.#syncTabs();
            if (this.#tab === 'library' && libHit) this.#renderLibrary(0, false);
            else if (this.#tab === 'external' && extHit) void this.#loadExternalRefs(true);
          }
          return;
        }
        if (this.#mounted) {
          this.#syncTabs();
          if (this.#tab === 'library') this.#renderLibrary(0, false);
        }
      },
      { signal: this.signal },
    );

    document.addEventListener(
      'mousedown',
      (event) => {
        if (!this.#uploadDock.isPreviewOpen()) return;
        const zone = this.$('#fetch-zone');
        if (zone && !event.composedPath().includes(zone)) {
          this.#uploadDock.closePreview();
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.#uploadDock.isPreviewOpen()) {
          this.#uploadDock.closePreview();
          return;
        }
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (
          document.querySelector('yukilog-confirm-modal[open]') ||
          this.$('#media-similar-modal')?.open ||
          this.$('#media-video-modal')?.open
        ) {
          return;
        }
        const target = e.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;

        if (this.#tab === 'library') {
          if (e.key === 'ArrowLeft' && this.#page > 1) {
            e.preventDefault();
            this.#goPage(this.#page - 1);
          } else if (e.key === 'ArrowRight' && this.#page < this.#totalPages) {
            e.preventDefault();
            this.#goPage(this.#page + 1);
          }
        } else if (this.#tab === 'external') {
          if (e.key === 'ArrowLeft' && this.#extPage > 1) {
            e.preventDefault();
            this.#goExtPage(this.#extPage - 1);
          } else if (e.key === 'ArrowRight' && this.#extPage < this.#extTotalPages) {
            e.preventDefault();
            this.#goExtPage(this.#extPage + 1);
          }
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'paste',
      (event) => {
        if (this.#tab !== 'library') return;
        const target = event.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
        const files = [...(event.clipboardData?.files || [])].filter(
          (f) => f.type.startsWith('image/') || f.type.startsWith('video/') || f.type.startsWith('audio/'),
        );
        if (files.length) {
          event.preventDefault();
          this.#uploadDock.uploadFiles(files);
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#uploadDock.destroy();
    stopPreviewMedia(this);
    this.#libFit?.disconnect();
    this.#libFit = null;
    this.#extFit?.disconnect();
    this.#extFit = null;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'tab') {
      const normalized = next === 'external' ? 'external' : 'library';
      if (normalized !== this.#tab) {
        this.#tab = normalized;
        if (this.#mounted) {
          this.#uploadDock.closePreview();
          this.#syncTabs();
          this.#syncTabPanes();
          if (this.#tab === 'external') void this.#loadExternalRefs();
          else this.#renderLibrary(0, false);
          this.#remeasureActiveTab();
        }
      }
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  #remeasureActiveTab() {
    requestAnimationFrame(() => {
      if (!this.isConnected) return;
      if (this.#tab === 'external') {
        this.#extFit?.measure();
        this.#extFitReady = true;
        if (this.#externalRefs !== null) this.#pinnedExtPage = 0;
      } else {
        this.#libFit?.measure();
        this.#libFitReady = true;
        this.#pinnedLibPage = 0;
      }
    });
  }

  #goPage(next) {
    this.#pinnedLibPage = 0;
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#syncHash();
    this.#renderLibrary(dir, true);
  }

  #goExtPage(next) {
    this.#pinnedExtPage = 0;
    const clamped = Math.max(1, Math.min(this.#extTotalPages, next));
    if (clamped === this.#extPage) return;
    const dir = clamped > this.#extPage ? 1 : -1;
    this.#extPage = clamped;
    this.#syncHash();
    this.#renderExternal(dir, true);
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

  #findClassifiedById(id) {
    if (!id) return null;
    const classified = classifyMediaList(adminStore.media, adminStore);
    return classified.find((item) => item.id === id) || null;
  }

  #syncFitMode() {
    const stage = this.$('#media-library-body');
    stage?.classList.toggle('is-fit-cover', this.#fitMode === 'cover');
    const seg = this.$('#media-fit-seg');
    if (seg && seg.value !== this.#fitMode) seg.value = this.#fitMode;
  }

  async #loadExternalRefs(force = false) {
    if (this.#loadingExternal) return;
    if (!force && this.#externalRefs !== null) {
      syncExtRescanButton(this, false);
      this.#renderExternal(0, false);
      return;
    }
    this.#loadingExternal = true;
    syncExtRescanButton(this, true);
    this.#renderExternal(0, false);
    try {
      this.#externalRefs = await scanExternalMediaRefs();
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.media.scanExternalFailed);
      this.#externalRefs = [];
    } finally {
      this.#loadingExternal = false;
      syncExtRescanButton(this, false);
      this.#syncTabs();
      if (this.#tab === 'external') {
        this.#renderExternal(0, false);
        this.#remeasureActiveTab();
      }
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
    const c = ADMIN_COPY.media;
    const search = this.$('#media-search');
    if (search) {
      search.setAttribute('placeholder', isLib ? c.searchPlaceholder : c.extSearchPlaceholder);
      search.value = isLib ? this.#query : this.#extQuery;
    }
    this.$('#library-pane')?.classList.toggle('is-hidden', !isLib);
    this.$('#external-pane')?.classList.toggle('is-hidden', isLib);
  }

  #renderBulkBar(pageItems) {
    renderBulkBar(this.$('#media-bulk-bar'), {
      category: this.#category,
      pageItems,
      selectedUnused: this.#selectedUnused,
      bulkDeleting: this.#bulkDeleting,
      onSelectionUpdated: () => {
        syncVisibleUnusedCheckboxes(this.$('#media-library-body'), this.#selectedUnused);
        this.#renderBulkBar(pageItems);
      },
      onRequestBulkDelete: () => void this.#bulkDeleteUnused(),
    });
  }

  async #bulkDeleteUnused() {
    if (this.#bulkDeleting || !this.#selectedUnused.size) return;
    await executeBulkDeleteUnused({
      selectedUnused: this.#selectedUnused,
      onStart: () => {
        this.#bulkDeleting = true;
        this.#renderBulkBar(this.#lastPageItems);
      },
      onDone: () => {
        this.#bulkDeleting = false;
        if (this.#mounted && this.#tab === 'library') {
          this.#renderLibrary(0, false);
        }
      },
    });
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

    if (this.#category !== 'unused') {
      this.#selectedUnused.clear();
    } else if (this.#selectedUnused.size > 0) {
      const validUnused = new Set(classified.filter((i) => !i._isUsed).map((i) => i.id));
      for (const id of [...this.#selectedUnused]) {
        if (!validUnused.has(id)) this.#selectedUnused.delete(id);
      }
    }

    renderCategoryBar(catHost, {
      catOpts,
      category: this.#category,
      onSelectCategory: (next) => {
        if (next === this.#category) return;
        this.#pinnedLibPage = 0;
        this.#category = next;
        this.#page = 1;
        this.#syncHash();
        this.#renderLibrary(0, true);
      },
    });

    const { counts, filtered } = filterAndSortLibraryItems(classified, {
      category: this.#category,
      query: this.#query,
      mediaKind: this.#mediaKind,
      sort: this.#sort,
      freshIds: this.#freshIds,
    });

    const kindSeg = this.$('#media-kind-seg');
    if (kindSeg) {
      kindSeg.options = [
        { value: 'all', label: c.kindFilter.all, count: counts.all },
        { value: 'image', label: c.kindFilter.image, count: counts.image },
        { value: 'video', label: c.kindFilter.video, count: counts.video },
        { value: 'audio', label: c.kindFilter.audio, count: counts.audio },
      ];
      kindSeg.value = this.#mediaKind;
    }

    const pageSize = Math.max(1, this.#libPageSize || DEFAULT_LIB_PAGE_SIZE);
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    this.#totalPages = totalPages;
    const prevPage = this.#page;
    if (this.#page > totalPages) this.#page = totalPages;
    if (this.#libFitReady && !this.#pinnedLibPage && this.#page !== prevPage) {
      this.#syncHash();
    }

    if (!total) {
      this.#lastPageItems = [];
      this.#renderBulkBar([]);
      renderInto(
        bodyHost,
        html`<yukilog-empty variant="surface" text="${c.emptyCategory}"></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      return;
    }

    const start = (this.#page - 1) * pageSize;
    const pageItems = filtered.slice(start, start + pageSize);
    this.#lastPageItems = pageItems;

    this.#renderBulkBar(pageItems);

    const gallery = [];
    const galleryIndexById = new Map();
    for (const item of filtered) {
      const mime = String(item.media_type || '');
      if (!mime.startsWith('video/') && !mime.startsWith('audio/')) {
        galleryIndexById.set(item.id, gallery.length);
        gallery.push({ src: resolveMediaUrl(item), alt: item.original_name || '' });
      }
    }

    renderInto(
      bodyHost,
      html`
        <div class="media-grid">
          ${pageItems.map((item) =>
            renderMediaCard(item, galleryIndexById.get(item.id) ?? 0, {
              category: this.#category,
              selectedUnused: this.#selectedUnused,
              freshIds: this.#freshIds,
            }),
          )}
        </div>
      `,
    );
    this.#syncFitMode();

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

    bindMediaGridEvents(bodyHost, {
      pageItems,
      classified,
      gallery,
      category: this.#category,
      selectedUnused: this.#selectedUnused,
      onCheckboxChange: () => this.#renderBulkBar(pageItems),
      onOpenVideo: (item) => openVideoPreviewModal(this, item),
      onOpenAudio: (item) => openAudioPreviewModal(this, item),
      onReviewSimilar: (item, peerItem, similarity) =>
        this.#pairReview.openPairReview(item, peerItem, { mode: 'similar', similarity }),
      onReviewConfirmed: (item, peerItem, groupNo) =>
        this.#pairReview.openPairReview(item, peerItem, { mode: 'confirmed', groupNo }),
      onSwitchConfirmedCategory: () => {
        this.#pinnedLibPage = 0;
        this.#category = 'confirmed';
        this.#page = 1;
        this.#syncHash();
        this.#renderLibrary(0, true);
      },
      onRenameItem: (item) => this.#openRenameModal(item),
      onDeleteItem: (item) => void openDeleteMediaModal(item, this.#selectedUnused),
    });

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(bodyHost.querySelectorAll('.media-card'), { direction, stagger: 16, distance: 12, duration: 240 });
    }
  }

  #renamingItem = null;
  #renamingBusy = false;

  #openRenameModal(item) {
    if (!item) return;
    this.#renamingItem = item;
    const modal = this.$('#media-rename-modal');
    const input = this.$('#media-rename-input');
    const saveBtn = this.$('#media-rename-save');
    if (input) input.value = item.original_name || '';
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.loading = false;
    }
    if (modal) modal.open = true;
    requestAnimationFrame(() => {
      input?.focus();
    });
  }

  async #submitRename(event) {
    event?.preventDefault();
    if (this.#renamingBusy || !this.#renamingItem) return;
    const c = ADMIN_COPY.media;
    const input = this.$('#media-rename-input');
    const raw = String(input?.value ?? '').trim();
    if (!raw) {
      toast.error(c.renameRequired);
      input?.focus();
      return;
    }
    // 若用户只输入了主文件名未带扩展名，自动沿用原扩展名防误删后缀
    let nextName = raw;
    const oldName = String(this.#renamingItem.original_name || '');
    const oldDot = oldName.lastIndexOf('.');
    const oldExt = oldDot > 0 ? oldName.slice(oldDot) : '';
    if (oldExt && !raw.includes('.') && raw.length + oldExt.length <= 255) {
      nextName = `${raw}${oldExt}`;
    }
    if (nextName.length > 255) {
      toast.error(c.renameTooLong);
      return;
    }

    const saveBtn = this.$('#media-rename-save');
    this.#renamingBusy = true;
    if (saveBtn) {
      saveBtn.loading = true;
      saveBtn.disabled = true;
    }
    try {
      const updated = await adminApi.renameMedia(this.#renamingItem.id, nextName);
      // 保留列表已有的视觉相似/分组元数据，原地无闪更新展示文件名
      const merged = {
        ...this.#renamingItem,
        ...updated,
        similar_peers: updated.similar_peers?.length
          ? updated.similar_peers
          : this.#renamingItem.similar_peers || [],
        confirmed_peers: updated.confirmed_peers?.length
          ? updated.confirmed_peers
          : this.#renamingItem.confirmed_peers || [],
      };
      adminStore.addMedia(merged, { skipOverview: true });
      const modal = this.$('#media-rename-modal');
      if (modal) modal.open = false;
      this.#renamingItem = null;
      toast.success(c.renamedToast(merged.original_name));
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#renamingBusy = false;
      if (saveBtn) {
        saveBtn.loading = false;
        saveBtn.disabled = false;
      }
    }
  }

  #renderExternal(direction = 0, animate = false) {
    const prevPage = this.#extPage;
    const res = renderExternalPane({
      catHost: this.$('#ext-filter-bar'),
      bodyHost: this.$('#ext-body-host'),
      footHost: this.$('#ext-foot-host'),
      loadingExternal: this.#loadingExternal,
      externalRefs: this.#externalRefs,
      extFilter: this.#extFilter,
      extQuery: this.#extQuery,
      extPage: this.#extPage,
      extPageSize: this.#extPageSize || DEFAULT_EXT_PAGE_SIZE,
      replacingUrls: this.#replacingUrls,
      direction,
      animate,
      onSelectFilter: (next) => {
        if (next === this.#extFilter) return;
        this.#pinnedExtPage = 0;
        this.#extFilter = next;
        this.#extPage = 1;
        this.#syncHash();
        this.#renderExternal(0, true);
      },
      onPageChange: (nextPage) => this.#goExtPage(nextPage),
      onPullReplace: (ref, btn) =>
        void pullAndReplaceExternal(ref, {
          triggerBtn: btn,
          replacingUrls: this.#replacingUrls,
          onMarkFresh: (id) => this.#markFresh(id),
          onReloadExternal: () => this.#loadExternalRefs(true),
        }),
      onMarkFresh: (id) => this.#markFresh(id),
    });

    this.#extFilter = res.extFilter;
    this.#extPage = res.extPage;
    this.#extTotalPages = res.extTotalPages;
    if (this.#extFitReady && !this.#pinnedExtPage && this.#extPage !== prevPage) {
      this.#syncHash();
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
        ${renderIngestDock(this.#uploadDock.getFetchUrl())}

        <div class="library-controls">
          <div class="cat-bar-host" id="media-cat-bar"></div>
          <div class="library-subbar">
            <yukilog-segmented
              class="kind-seg"
              id="media-kind-seg"
              value="${this.#mediaKind}"
              memory-key="admin:media-kind"
            ></yukilog-segmented>
            <div class="library-tools">
              <yukilog-select class="sort-select" id="media-sort" align="right"></yukilog-select>
              <yukilog-segmented
                class="fit-seg"
                id="media-fit-seg"
                value="${this.#fitMode}"
                memory-key="admin:media-fit"
                data-tip="${c.fitToggleTip}"
              ></yukilog-segmented>
            </div>
          </div>
        </div>

        <div class="bulk-bar is-hidden" id="media-bulk-bar"></div>
        <div class="library-stage" id="media-library-body"></div>
        <footer class="media-foot" id="media-foot-host"></footer>
      </section>

      <section class="external-pane is-hidden" id="external-pane">
        <div class="ext-controls">
          <div class="cat-bar-host" id="ext-filter-bar"></div>
          <div class="ext-tools">
            <yukilog-button id="ext-rescan-btn" size="sm" tone="secondary" pill>
              <yukilog-icon id="ext-rescan-icon" name="refresh" size="13"></yukilog-icon>
              <span id="ext-rescan-label">${c.extRescan}</span>
            </yukilog-button>
          </div>
        </div>
        <div class="ext-stage" id="ext-body-host"></div>
        <footer class="media-foot ext-foot" id="ext-foot-host"></footer>
      </section>

      ${renderPairReviewModal()}

      <yukilog-modal id="media-video-modal" size="md" heading="${c.videoPreviewTitle}">
        <div id="media-video-body"></div>
      </yukilog-modal>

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

  onRendered() {
    const c = ADMIN_COPY.media;

    const kindSeg = this.$('#media-kind-seg');
    kindSeg?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'all';
        if (next === this.#mediaKind) return;
        this.#pinnedLibPage = 0;
        this.#mediaKind = next;
        this.#page = 1;
        this.#syncHash();
        this.#renderLibrary(0, true);
      },
      { signal: this.signal },
    );

    const sortSelect = this.$('#media-sort');
    if (sortSelect) {
      sortSelect.options = [
        { value: 'newest', label: c.sortNewest },
        { value: 'size_desc', label: c.sortSizeDesc },
        { value: 'size_asc', label: c.sortSizeAsc },
      ];
      sortSelect.value = this.#sort;
      sortSelect.addEventListener(
        'change',
        (e) => {
          const next = e.detail?.value || 'newest';
          if (next === this.#sort) return;
          this.#pinnedLibPage = 0;
          this.#sort = next;
          this.#page = 1;
          this.#syncHash();
          this.#renderLibrary(0, true);
        },
        { signal: this.signal },
      );
    }

    const fitSeg = this.$('#media-fit-seg');
    if (fitSeg) {
      fitSeg.options = [
        { value: 'contain', label: c.fitContain },
        { value: 'cover', label: c.fitCover },
      ];
      fitSeg.value = this.#fitMode;
      fitSeg.addEventListener(
        'change',
        (e) => {
          const next = e.detail?.value === 'cover' ? 'cover' : 'contain';
          if (next === this.#fitMode) return;
          this.#fitMode = next;
          writeStoredFitMode(next);
          this.#syncFitMode();
        },
        { signal: this.signal },
      );
    }
    this.#syncFitMode();

    this.$('#ext-rescan-btn')?.addEventListener(
      'click',
      () => void this.#loadExternalRefs(true),
      { signal: this.signal },
    );

    this.#pairReview.bind(this, this.signal);
    this.#uploadDock.bind(this, this.signal);

    this.#syncTabs();
    this.#syncTabPanes();
    syncExtRescanButton(this, this.#loadingExternal);

    // 动态视口容量计算：优先读取首张真实 .media-card 像素高度，精准吃满各类屏幕 100dvh 且不溢出截断
    this.#libFitReady = false;
    this.#extFitReady = false;
    this.#libFit?.disconnect();
    this.#libFit = observePageFit(
      this.$('#media-library-body'),
      {
        getColumns: (w) => (window.innerWidth <= 640 ? 2 : Math.max(2, Math.floor((w + 14) / (210 + 14)))),
        getRowHeight: (w, cols) => Math.round(((w - (cols - 1) * 14) / cols) * 0.75 + 90),
        itemSelector: '.media-card',
        rowGap: 14,
        footReserve: 74,
        minRows: 2,
        min: 6,
        max: 48,
        fallback: DEFAULT_LIB_PAGE_SIZE,
        signal: this.signal,
      },
      (next) => {
        const oldSize = this.#libPageSize || DEFAULT_LIB_PAGE_SIZE;
        if (next === oldSize) return;
        this.#libPageSize = next;
        if (!this.#libFitReady) return;
        if (this.#pinnedLibPage > 0) {
          this.#page = this.#pinnedLibPage;
          this.#pinnedLibPage = 0;
        } else {
          const anchorIdx = Math.max(0, (this.#page - 1) * oldSize);
          this.#page = Math.floor(anchorIdx / next) + 1;
          if (this.#tab === 'library') this.#syncHash();
        }
        if (this.#mounted && this.#tab === 'library') {
          this.#renderLibrary(0, false);
        }
      },
    );

    this.#extFit?.disconnect();
    this.#extFit = observePageFit(
      this.$('#ext-body-host'),
      {
        getColumns: () => (window.innerWidth <= 1180 ? 1 : 2),
        rowHeight: 102,
        rowGap: 12,
        minRows: 3,
        min: 4,
        max: 24,
        fallback: DEFAULT_EXT_PAGE_SIZE,
        signal: this.signal,
      },
      (next) => {
        const oldSize = this.#extPageSize || DEFAULT_EXT_PAGE_SIZE;
        if (next === oldSize) return;
        this.#extPageSize = next;
        if (!this.#extFitReady) return;
        if (this.#pinnedExtPage > 0) {
          this.#extPage = this.#pinnedExtPage;
          this.#pinnedExtPage = 0;
        } else {
          const anchorIdx = Math.max(0, (this.#extPage - 1) * oldSize);
          this.#extPage = Math.floor(anchorIdx / next) + 1;
          if (this.#tab === 'external') this.#syncHash();
        }
        if (this.#mounted && this.#tab === 'external') {
          this.#renderExternal(0, false);
        }
      },
    );

    if (this.#tab === 'external') {
      this.#extFit.measure();
      this.#extFitReady = true;
      void this.#loadExternalRefs();
    } else {
      this.#libFit.measure();
      this.#libFitReady = true;
      this.#renderLibrary(0, false);
      requestAnimationFrame(() => {
        if (this.isConnected && this.#tab === 'library') {
          this.#libFit?.measure();
          this.#pinnedLibPage = 0;
        }
      });
    }

    this.$('#media-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'library';
        if (next === this.#tab) return;
        this.#tab = next;
        this.#uploadDock.closePreview();
        this.#syncTabPanes();
        this.#syncHash();
        if (this.#tab === 'external') void this.#loadExternalRefs();
        else this.#renderLibrary(0, false);
        this.#remeasureActiveTab();
      },
      { signal: this.signal },
    );

    this.$('#media-search')?.addEventListener(
      'input',
      (e) => {
        const val = e.detail?.value ?? '';
        if (this.#tab === 'library') {
          this.#pinnedLibPage = 0;
          this.#query = val;
          this.#page = 1;
          this.#syncHash();
          this.#renderLibrary(0, false);
        } else {
          this.#pinnedExtPage = 0;
          this.#extQuery = val;
          this.#extPage = 1;
          this.#syncHash();
          this.#renderExternal(0, false);
        }
      },
      { signal: this.signal },
    );

    this.$('#media-video-modal')?.addEventListener(
      'close',
      () => stopPreviewMedia(this),
      { signal: this.signal },
    );

    this.$('#media-rename-form')?.addEventListener(
      'submit',
      (e) => void this.#submitRename(e),
      { signal: this.signal },
    );
    this.$('#media-rename-save')?.addEventListener(
      'click',
      () => void this.#submitRename(),
      { signal: this.signal },
    );
    this.$('#media-rename-cancel')?.addEventListener(
      'click',
      () => {
        const modal = this.$('#media-rename-modal');
        if (modal) modal.open = false;
      },
      { signal: this.signal },
    );
    this.$('#media-rename-modal')?.addEventListener(
      'close',
      () => {
        this.#renamingItem = null;
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-media', YukilogAdminMedia);
