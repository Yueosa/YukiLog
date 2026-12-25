/**
 * 管理端媒体库页：<yukilog-admin-media>
 * - 顶栏：毛玻璃胶囊滑块 <yukilog-tabs>（媒体库 / 正文外链扫描）+ 双 Tab 通用实时搜索；
 * - 媒体库：等高双联入库舱（左点击/拖拽/粘贴多文件上传、右 URL 悬浮完整无裁切预览框）+ 用途分类 + 100dvh 6×3 网格与共享翻页；
 * - 正文外链扫描：自动按后缀区分图片/视频/音频做预览退避（零破图）、合并去重引用出处（支持点击直达编辑）、
 *   支持类型与来源筛选 + 2×4 网格与共享 <yukilog-pager> 翻页，桌面 100dvh 无多余横纵滚动条。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatBytes } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';
import { uploadMediaBatch } from '../state/upload-batch.js';
import {
  MEDIA_GROUP_ORDER,
  buildMediaCategoryOptions,
  classifyMediaList,
  describeMediaRefs,
  matchesMediaCategory,
} from '../state/media-usage.js';

const PAGE_SIZE = 18;
const EXT_PAGE_SIZE = 8;

const GROUP_RANK = Object.freeze(
  Object.fromEntries(MEDIA_GROUP_ORDER.map((key, idx) => [key, idx])),
);

const EXT_FILTER_ORDER = Object.freeze(['all', 'image', 'gif', 'video', 'audio', 'article', 'dynamic']);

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

function detectMediaKindFromUrl(url) {
  let pathname = '';
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    pathname = String(url || '').toLowerCase();
  }
  if (/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/.test(pathname)) return 'audio';
  if (/\.(mp4|webm|mov|m4v)$/.test(pathname)) return 'video';
  if (/\.gif$/.test(pathname)) return 'gif';
  return 'image';
}

function isImageLikeKind(kind) {
  return kind === 'image' || kind === 'gif';
}

function canFetchExternalKind(url, kind) {
  if (kind === 'audio') return false;
  if (kind === 'video') {
    let pathname = '';
    try {
      pathname = new URL(url).pathname.toLowerCase();
    } catch {
      pathname = '';
    }
    return /\.(mp4|webm)$/.test(pathname);
  }
  return true;
}

/** 对同一 URL 下的重复引用（例如文章内源码示例+渲染各出现一次）按 (kind, id) 合并去重并累计次数。 */
function dedupeUsages(usages) {
  const map = new Map();
  for (const u of usages || []) {
    const key = `${u.kind}:${u.id}`;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, { ...u, count: 1 });
    }
  }
  return [...map.values()];
}

function buildLySnippet(item) {
  const alt = (item.original_name || ADMIN_COPY.media.defaultAlt).replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '');
  if (item.media_type?.startsWith('video/')) {
    return `![${alt}](${item.url}){type=video}`;
  }
  return `![${alt}](${item.url})`;
}

export class YukilogAdminMedia extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['tab'];

  #mounted = false;
  #tab = 'library';
  #category = 'all';
  #query = '';
  #page = 1;
  #totalPages = 1;

  #extFilter = 'all';
  #extQuery = '';
  #extPage = 1;
  #extTotalPages = 1;

  #fetchUrl = '';
  #fetchPreviewOpen = false;
  #fetching = false;
  #uploadState = null;
  #uploadAbort = null;
  #freshIds = new Set();
  #externalRefs = null;
  #loadingExternal = false;
  #pendingDelete = null;
  #pendingSimilar = null;
  #previewTimer = 0;

  onConnect() {
    const initTab = this.getAttribute('tab');
    if (initTab === 'external') this.#tab = 'external';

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
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (this.$('#media-delete-modal')?.open || this.$('#media-similar-modal')?.open) return;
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
    this.#uploadAbort?.abort();
    this.#uploadAbort = null;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'tab') {
      const normalized = next === 'external' ? 'external' : 'library';
      if (normalized !== this.#tab) {
        this.#tab = normalized;
        if (this.#mounted) {
          this.#closeFetchPreview();
          this.#syncTabs();
          this.#syncTabPanes();
          if (this.#tab === 'external') void this.#loadExternalRefs();
          else this.#renderLibrary(0, false);
        }
      }
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  #goPage(next) {
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#renderLibrary(dir, true);
  }

  #goExtPage(next) {
    const clamped = Math.max(1, Math.min(this.#extTotalPages, next));
    if (clamped === this.#extPage) return;
    const dir = clamped > this.#extPage ? 1 : -1;
    this.#extPage = clamped;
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

  #stripUploadMeta(res) {
    const { duplicated: _d, similar_media: _s, ...media } = res || {};
    return media;
  }

  #openSimilarModal(uploadedItem, similarList) {
    const best = Array.isArray(similarList) ? similarList[0] : null;
    if (!uploadedItem || !best) return;
    this.#openPairReviewModal(uploadedItem, best, {
      mode: 'upload',
      similarity: Number(best.similarity) || 0,
    });
  }

  #openPairReviewModal(leftItem, rightItem, { mode = 'similar', similarity = 0, groupNo = 0 } = {}) {
    if (!leftItem || !rightItem) return;
    this.#pendingSimilar = { left: leftItem, right: rightItem, mode, groupNo };

    const host = this.$('#media-similar-body');
    const modal = this.$('#media-similar-modal');
    const footer = this.$('#media-similar-footer');
    if (!host || !modal || !footer) return;
    const c = ADMIN_COPY.media;

    const classifiedLeft = this.#findClassifiedById(leftItem.id) || leftItem;
    const classifiedRight = this.#findClassifiedById(rightItem.id) || rightItem;
    const leftRefs = describeMediaRefs(classifiedLeft);
    const rightRefs = describeMediaRefs(classifiedRight);
    const leftSrc = leftItem.card_url || leftItem.thumb_url || leftItem.url;
    const rightSrc = rightItem.card_url || rightItem.thumb_url || rightItem.url;

    const title = mode === 'confirmed'
      ? c.confirmedGroupTitle(groupNo || 1)
      : mode === 'upload'
        ? c.similarModalTitle
        : c.similarReviewTitle;
    const lead = mode === 'confirmed' ? c.confirmedGroupLead : c.similarModalLead;
    const leftHead = mode === 'upload' ? c.similarNewLabel : c.similarLeftLabel;
    const rightHead = mode === 'confirmed'
      ? c.similarRightLabel
      : c.similarExistingLabel(similarity);

    modal.setAttribute('title', title);

    renderInto(
      host,
      html`
        <p class="similar-lead">${lead}</p>
        <div class="similar-compare">
          <div class="similar-pane">
            <div class="similar-pane-head"><span>${leftHead}</span></div>
            <img class="similar-thumb" src="${leftSrc}" alt="${leftItem.original_name}" data-sim-zoom="left">
            <div class="similar-name" data-tip="${leftItem.original_name}">${leftItem.original_name}</div>
            <div class="similar-meta">
              ${leftItem.width && leftItem.height ? `${leftItem.width}×${leftItem.height} · ` : ''}${formatBytes(leftItem.byte_size)}
            </div>
            <div class="similar-ref ${leftRefs ? '' : 'is-unused'}">
              ${leftRefs ? c.similarUsedNote(leftRefs) : c.similarUnusedNote}
            </div>
          </div>
          <div class="similar-pane is-match">
            <div class="similar-pane-head"><span>${rightHead}</span></div>
            <img class="similar-thumb" src="${rightSrc}" alt="${rightItem.original_name}" data-sim-zoom="right">
            <div class="similar-name" data-tip="${rightItem.original_name}">${rightItem.original_name}</div>
            <div class="similar-meta">
              ${rightItem.width && rightItem.height ? `${rightItem.width}×${rightItem.height} · ` : ''}${formatBytes(rightItem.byte_size)}
            </div>
            <div class="similar-ref ${rightRefs ? '' : 'is-unused'}">
              ${rightRefs ? c.similarUsedNote(rightRefs) : c.similarUnusedNote}
            </div>
          </div>
        </div>
      `,
    );

    if (mode === 'confirmed') {
      renderInto(
        footer,
        html`
          <yukilog-button tone="ghost" data-pair-act="close">${COMMON_COPY.actions.close}</yukilog-button>
          <yukilog-button tone="danger" data-pair-act="clear">${c.similarUngroup}</yukilog-button>
        `,
      );
    } else if (mode === 'upload') {
      renderInto(
        footer,
        html`
          <yukilog-button tone="ghost" data-pair-act="ignore">${c.similarMarkNotDup}</yukilog-button>
          <yukilog-button tone="secondary" data-pair-act="confirm">${c.similarMarkConfirmed}</yukilog-button>
          <yukilog-button tone="danger" data-pair-act="reuse">${c.similarUseExisting}</yukilog-button>
        `,
      );
    } else {
      renderInto(
        footer,
        html`
          <yukilog-button tone="ghost" data-pair-act="close">${COMMON_COPY.actions.close}</yukilog-button>
          <yukilog-button tone="secondary" data-pair-act="ignore">${c.similarMarkNotDup}</yukilog-button>
          <yukilog-button tone="ink" data-pair-act="confirm">${c.similarMarkConfirmed}</yukilog-button>
        `,
      );
    }

    const gallery = [
      { src: leftItem.url, alt: leftItem.original_name || '' },
      { src: rightItem.url, alt: rightItem.original_name || '' },
    ];
    host.querySelector('[data-sim-zoom="left"]')?.addEventListener('click', () => openImageViewer(gallery, 0));
    host.querySelector('[data-sim-zoom="right"]')?.addEventListener('click', () => openImageViewer(gallery, 1));

    for (const btn of footer.querySelectorAll('[data-pair-act]')) {
      btn.addEventListener('click', () => void this.#handlePairModalAction(btn.dataset.pairAct, btn));
    }

    modal.open = true;
  }

  async #handlePairModalAction(action, triggerBtn) {
    const pair = this.#pendingSimilar;
    const modal = this.$('#media-similar-modal');
    if (!pair) return;
    if (action === 'close') {
      this.#pendingSimilar = null;
      if (modal) modal.open = false;
      return;
    }

    const c = ADMIN_COPY.media;
    triggerBtn?.setAttribute('loading', '');
    try {
      if (action === 'reuse') {
        await adminStore.runQuiet(async () => {
          await adminApi.deleteMedia(pair.left.id);
          adminStore.removeMedia(pair.left.id);
          this.#pendingSimilar = null;
          if (modal) modal.open = false;
          this.#markFresh(pair.right.id);
          this.#category = 'all';
          this.#page = 1;
          this.#renderLibrary(0, false);
        }, c.similarReusedToast);
        return;
      }

      const decision = action === 'confirm' ? 'confirmed' : action === 'ignore' ? 'ignored' : 'clear';
      const toastMsg = decision === 'confirmed'
        ? c.similarConfirmedToast
        : decision === 'ignored'
          ? c.similarIgnoredToast
          : c.similarClearedToast;

      await adminStore.runQuiet(async () => {
        await adminApi.reviewMediaDuplicate(pair.left.id, pair.right.id, decision);
        const refreshed = await adminApi.listMedia();
        this.#pendingSimilar = null;
        if (modal) modal.open = false;
        adminStore.setMedia(refreshed);
        if (decision === 'confirmed') {
          this.#category = 'confirmed';
          this.#page = 1;
          this.#renderLibrary(0, false);
        }
      }, toastMsg);
    } finally {
      triggerBtn?.removeAttribute('loading');
    }
  }

  #openVideoPreviewModal(item) {
    const modal = this.$('#media-video-modal');
    const body = this.$('#media-video-body');
    if (!modal || !body || !item) return;
    modal.setAttribute('title', item.original_name || ADMIN_COPY.media.videoPreviewTitle);
    const poster = item.card_url || item.thumb_url || '';
    renderInto(
      body,
      html`
        <video
          class="video-preview-player"
          src="${item.url}"
          ${poster ? html`poster="${poster}"` : ''}
          controls
          autoplay
          playsinline
          preload="metadata"
        ></video>
      `,
    );
    modal.open = true;
  }

  async #uploadFiles(files) {
    if (!files.length || this.#uploadState) return;
    const c = ADMIN_COPY.media;
    let freshCount = 0;
    let dupCount = 0;
    let singleDupItem = null;
    let firstSimilar = null;

    this.#uploadAbort = new AbortController();
    const signal = this.#uploadAbort.signal;

    try {
      const summary = await uploadMediaBatch(files, {
        signal,
        onProgress: (snapshot) => {
          this.#uploadState = snapshot;
          this.#syncDropStatus();
        },
        onItemDone: (res) => {
          const media = this.#stripUploadMeta(res);
          if (res.duplicated) {
            dupCount += 1;
            singleDupItem = media;
          } else {
            freshCount += 1;
            if (!firstSimilar && res.similar_media?.length) {
              firstSimilar = { uploaded: media, similar: res.similar_media };
            }
          }
          this.#markFresh(media.id);
          this.#category = 'all';
          this.#page = 1;
          adminStore.addMedia(media, { skipOverview: true });
        },
      });

      if (summary.aborted) {
        toast.info(c.uploadingCancelled(summary.succeeded));
      } else if (summary.failed > 0) {
        const firstErr = summary.errors[0]?.error?.message || '';
        toast.error(c.uploadPartialFailed(summary.succeeded, summary.failed, firstErr));
      } else if (files.length === 1 && dupCount === 1 && singleDupItem) {
        const refsText = describeMediaRefs(this.#findClassifiedById(singleDupItem.id));
        toast.info(c.duplicatedToast(refsText));
      } else {
        const msg = c.uploadedBatchSummary(freshCount, dupCount);
        if (dupCount > 0) toast.info(msg);
        else toast.success(msg);
      }

      if (firstSimilar && !summary.aborted) {
        this.#openSimilarModal(firstSimilar.uploaded, firstSimilar.similar);
      }
    } catch (error) {
      toast.error(error?.message || c.uploadFailed);
    } finally {
      this.#uploadState = null;
      this.#uploadAbort = null;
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
      const res = await adminApi.fetchMediaUrl(parsed.href);
      const media = this.#stripUploadMeta(res);
      this.#fetchUrl = '';
      const urlInput = this.$('#fetch-url-input');
      if (urlInput) urlInput.value = '';
      this.#closeFetchPreview();
      this.#markFresh(media.id);
      this.#category = 'all';
      this.#page = 1;
      adminStore.addMedia(media);
      if (res.duplicated) {
        const refsText = describeMediaRefs(this.#findClassifiedById(media.id));
        toast.info(c.fetchedDupToast(refsText));
      } else {
        toast.success(c.fetchedToast);
        if (res.similar_media?.length) {
          this.#openSimilarModal(media, res.similar_media);
        }
      }
    } catch (error) {
      toast.error(error?.message || c.fetchFailed);
    } finally {
      this.#fetching = false;
      this.#syncFetchButton();
    }
  }

  async #loadExternalRefs(force = false) {
    if (this.#loadingExternal) return;
    if (!force && this.#externalRefs !== null) {
      this.#renderExternal(0, false);
      return;
    }
    this.#loadingExternal = true;
    this.#renderExternal(0, false);
    try {
      const raw = await adminApi.externalMediaRefs();
      this.#externalRefs = (raw || []).map((item) => {
        const kind = detectMediaKindFromUrl(item.url);
        const usages = dedupeUsages(item.usages);
        return {
          url: item.url,
          kind,
          usages,
          hasArticle: usages.some((u) => u.kind === 'article'),
          hasDynamic: usages.some((u) => u.kind === 'dynamic'),
          fetchable: canFetchExternalKind(item.url, kind),
        };
      });
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.media.scanExternalFailed);
      this.#externalRefs = [];
    } finally {
      this.#loadingExternal = false;
      this.#syncTabs();
      if (this.#tab === 'external') this.#renderExternal(0, false);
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

  #syncDropStatus() {
    const c = ADMIN_COPY.media;
    const zone = this.$('#drop-zone');
    const titleEl = this.$('#drop-title');
    const hintEl = this.$('#drop-hint');
    const statsEl = this.$('#drop-stats');
    const bar = this.$('#drop-progress');
    const cancelBtn = this.$('#drop-cancel-btn');
    const st = this.#uploadState;

    zone?.classList.toggle('is-uploading', Boolean(st));
    if (!st) {
      if (titleEl) titleEl.textContent = c.dropTitle;
      if (hintEl) hintEl.textContent = c.dropHint;
      if (statsEl) statsEl.textContent = '';
      if (bar) {
        bar.value = 0;
        bar.removeAttribute('processing');
      }
      cancelBtn?.classList.add('is-hidden');
      return;
    }

    if (titleEl) {
      titleEl.textContent = st.processing
        ? c.uploadingProcessing(st.done, st.total)
        : c.uploadingPercent(st.done, st.total, st.percent);
    }
    if (statsEl) {
      const speedText = st.bytesPerSec >= 1024 ? `${formatBytes(st.bytesPerSec)}/s` : '';
      statsEl.textContent = c.uploadingTransferMeta(
        formatBytes(st.loadedBytes),
        formatBytes(st.totalBytes),
        speedText,
      );
    }
    if (hintEl) {
      hintEl.textContent = st.processing
        ? c.uploadingProcessingHint
        : st.activeNames.length
          ? c.uploadingActiveFiles(st.activeNames)
          : c.dropHint;
    }
    if (bar) {
      bar.value = st.percent;
      bar.toggleAttribute('processing', Boolean(st.processing));
    }
    cancelBtn?.classList.remove('is-hidden');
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
    const kind = detectMediaKindFromUrl(href);
    const imgLike = isImageLikeKind(kind);

    renderInto(
      pop,
      html`
        <div class="fetch-popover-card">
          <div class="fetch-thumb-box ${!imgLike ? `is-kind-${kind}` : ''}" id="fetch-thumb-box">
            ${kind === 'video'
              ? html`<video class="fetch-thumb-media" src="${href}" muted controls preload="metadata"></video>`
              : kind === 'audio'
                ? html`<span class="kind-fallback is-audio"><yukilog-icon name="music" size="24"></yukilog-icon><span>AUDIO</span></span>`
                : html`<img class="fetch-thumb-media is-loading" id="fetch-preview-img" src="${href}" referrerpolicy="no-referrer" alt="${c.previewAlt}">`}
          </div>
          <div class="fetch-preview-info">
            <div class="fetch-host">${parsed.hostname}${kind === 'gif' ? ' · GIF' : ''}</div>
            <div class="fetch-status" id="fetch-status-text">${imgLike ? c.fetchPreviewLoading : c.fetchPreviewReady(0, 0)}</div>
          </div>
          <button class="pop-close" type="button" data-close-pop aria-label="${COMMON_COPY.actions.close}">
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </button>
        </div>
      `,
    );

    pop.querySelector('[data-close-pop]')?.addEventListener('click', () => this.#closeFetchPreview());
    if (!imgLike) return;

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
    const isGif = item.media_type === 'image/gif';
    const hasVideoPoster = isVideo && Boolean(item.thumb_url || item.card_url);
    const src = item.thumb_url || item.card_url || item.url;
    const extraUsageCount = Math.max(0, (item._usages?.length || 1) - 1);
    const isUnused = item._primaryCategory === 'unused';
    const isFresh = this.#freshIds.has(item.id);
    const usageTip = item._refs?.length ? item._refs.join(' · ') : '';
    const isConfirmedView = this.#category === 'confirmed' && item._confirmedGroup > 0;

    return html`
      <article class="media-card ${isFresh ? 'is-fresh' : ''} ${isConfirmedView ? 'is-confirmed-group' : ''}" data-media-id="${item.id}">
        <div
          class="thumb-box ${isVideo ? (hasVideoPoster ? 'is-video-poster' : 'is-video') : ''}"
          ${!isVideo ? html`data-gallery-idx="${galleryIdx}"` : hasVideoPoster ? html`data-video-id="${item.id}"` : ''}
        >
          ${isVideo
            ? hasVideoPoster
              ? html`
                  <img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">
                  <span class="video-play-chip" aria-hidden="true">▶</span>
                `
              : html`<video class="thumb" src="${item.url}" muted controls preload="metadata"></video>`
            : html`<img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">`}

          <span
            class="usage-pill ${isUnused ? 'is-unused' : ''}"
            ${usageTip ? html`data-tip="${usageTip}" data-tip-pos="bottom"` : ''}
          >
            ${item._primaryLabel}${extraUsageCount ? ` +${extraUsageCount}` : ''}
          </span>

          <div class="corner-tags">
            ${item._bestSimilarity
              ? html`<button
                  type="button"
                  class="similar-pill"
                  data-review-similar="${item.id}"
                  data-tip="${c.similarBadgeTip}"
                  data-tip-pos="bottom"
                >${c.similarBadge(item._bestSimilarity)}</button>`
              : ''}
            ${item._confirmedGroup
              ? html`<button
                  type="button"
                  class="group-pill"
                  data-review-confirmed="${item.id}"
                  data-tip="${c.confirmedGroupTip}"
                  data-tip-pos="bottom"
                >${c.confirmedGroupBadge(item._confirmedGroup)}</button>`
              : ''}
            ${isVideo ? html`<span class="video-pill">${c.videoBadge}</span>` : ''}
            ${isGif ? html`<span class="gif-pill">${c.gifBadge}</span>` : ''}
            ${item.origin === 'fetched'
              ? html`<span class="origin-pill">${c.originFetched}</span>`
              : ''}
          </div>
        </div>

        <div class="card-meta">
          <div class="card-name-wrap" data-tip="${item.original_name}">
            <div class="card-name">${item.original_name}</div>
          </div>
          <div class="card-sub">
            ${item.width && item.height ? `${item.width}×${item.height} · ` : ''}${formatBytes(item.byte_size)}
          </div>
          <div class="card-ops">
            <button type="button" class="card-op-btn" data-copy-url="${item.url}" data-tip="${c.copyUrl}">
              <yukilog-icon name="link" size="11"></yukilog-icon>
              <span>${c.copyUrlShort}</span>
            </button>
            <button type="button" class="card-op-btn is-ghost" data-copy-ly="${item.id}" data-tip="${c.copyMarkup}">
              <yukilog-icon name="copy" size="11"></yukilog-icon>
              <span>${c.copyMarkupShort}</span>
            </button>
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
                class="cat-pill ${this.#category === opt.key ? 'is-active' : ''} ${opt.key === 'unused' ? 'is-unused' : ''} ${opt.key === 'used' ? 'is-used' : ''} ${opt.key === 'similar' ? 'is-similar' : ''} ${opt.key === 'confirmed' ? 'is-confirmed' : ''}"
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
      if (!matchesMediaCategory(item, this.#category)) return false;
      if (q) {
        const hay = `${item.original_name || ''} ${item.source_url || ''} ${(item._refs || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (this.#category === 'similar') {
      filtered = [...filtered].sort((a, b) => {
        if (a._similarCluster !== b._similarCluster) return a._similarCluster - b._similarCluster;
        return (b._isUsed ? 1 : 0) - (a._isUsed ? 1 : 0);
      });
    } else if (this.#category === 'confirmed') {
      filtered = [...filtered].sort((a, b) => {
        if (a._confirmedGroup !== b._confirmedGroup) return a._confirmedGroup - b._confirmedGroup;
        return (Number(b.byte_size) || 0) - (Number(a.byte_size) || 0);
      });
    } else if (this.#category === 'all') {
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

    const allById = new Map(classified.map((item) => [item.id, item]));

    for (const box of bodyHost.querySelectorAll('[data-gallery-idx]')) {
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-review-similar], [data-review-confirmed]')) return;
        openImageViewer(gallery, Number(box.dataset.galleryIdx) || 0);
      });
    }

    for (const box of bodyHost.querySelectorAll('[data-video-id]')) {
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-review-similar], [data-review-confirmed]')) return;
        const item = byId.get(box.dataset.videoId);
        if (item) this.#openVideoPreviewModal(item);
      });
    }

    for (const pill of bodyHost.querySelectorAll('[data-review-similar]')) {
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = allById.get(pill.dataset.reviewSimilar);
        const topPeer = item?._similarPeers?.[0];
        const peerItem = topPeer ? allById.get(topPeer.id) : null;
        if (item && peerItem) {
          this.#openPairReviewModal(item, peerItem, {
            mode: 'similar',
            similarity: topPeer.similarity,
          });
        }
      });
    }

    for (const pill of bodyHost.querySelectorAll('[data-review-confirmed]')) {
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.#category !== 'confirmed') {
          this.#category = 'confirmed';
          this.#page = 1;
          this.#renderLibrary(0, true);
          return;
        }
        const item = allById.get(pill.dataset.reviewConfirmed);
        const peerId = item?._confirmedPeers?.[0];
        const peerItem = peerId ? allById.get(peerId) : null;
        if (item && peerItem) {
          this.#openPairReviewModal(item, peerItem, {
            mode: 'confirmed',
            groupNo: item._confirmedGroup,
          });
        }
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

  #buildExtFilterOptions(all) {
    const labels = ADMIN_COPY.media.extFilters;
    const counts = {
      all: all.length,
      image: all.filter((r) => isImageLikeKind(r.kind)).length,
      gif: all.filter((r) => r.kind === 'gif').length,
      video: all.filter((r) => r.kind === 'video').length,
      audio: all.filter((r) => r.kind === 'audio').length,
      article: all.filter((r) => r.hasArticle).length,
      dynamic: all.filter((r) => r.hasDynamic).length,
    };
    return EXT_FILTER_ORDER.map((key) => ({
      key,
      label: labels[key] || key,
      count: counts[key] || 0,
    })).filter((opt) => opt.key === 'all' || opt.count > 0);
  }

  #renderExternal(direction = 0, animate = false) {
    const catHost = this.$('#ext-filter-bar');
    const bodyHost = this.$('#ext-body-host');
    const footHost = this.$('#ext-foot-host');
    if (!catHost || !bodyHost || !footHost) return;
    const c = ADMIN_COPY.media;

    if (this.#loadingExternal || this.#externalRefs === null) {
      catHost.replaceChildren();
      renderInto(
        bodyHost,
        html`<div class="empty-card"><yukilog-skeleton lines="4" height="24"></yukilog-skeleton></div>`,
      );
      footHost.replaceChildren();
      return;
    }

    const all = this.#externalRefs;
    if (!all.length) {
      catHost.replaceChildren();
      renderInto(
        bodyHost,
        html`<div class="empty-card"><yukilog-empty text="${c.emptyExternal}"></yukilog-empty></div>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.extResultSummary(0, 1, 1)}</span>`);
      return;
    }

    const filterOpts = this.#buildExtFilterOptions(all);
    if (!filterOpts.some((opt) => opt.key === this.#extFilter)) {
      this.#extFilter = 'all';
      this.#extPage = 1;
    }

    renderInto(
      catHost,
      html`
        <div class="cat-bar" role="group">
          ${filterOpts.map(
            (opt) => html`
              <button
                class="cat-pill ${this.#extFilter === opt.key ? 'is-active' : ''}"
                type="button"
                data-ext-filter="${opt.key}"
              >
                <span>${opt.label}</span>
                <span class="cat-count">${opt.count}</span>
              </button>
            `,
          )}
        </div>
      `,
    );

    for (const btn of catHost.querySelectorAll('[data-ext-filter]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.extFilter || 'all';
        if (next === this.#extFilter) return;
        this.#extFilter = next;
        this.#extPage = 1;
        this.#renderExternal(0, true);
      });
    }

    const q = this.#extQuery.trim().toLowerCase();
    const filtered = all.filter((ref) => {
      if (this.#extFilter === 'image' && !isImageLikeKind(ref.kind)) return false;
      if (this.#extFilter === 'gif' && ref.kind !== 'gif') return false;
      if (this.#extFilter === 'video' && ref.kind !== 'video') return false;
      if (this.#extFilter === 'audio' && ref.kind !== 'audio') return false;
      if (this.#extFilter === 'article' && !ref.hasArticle) return false;
      if (this.#extFilter === 'dynamic' && !ref.hasDynamic) return false;
      if (q) {
        const hay = `${ref.url} ${ref.usages.map((u) => u.label).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / EXT_PAGE_SIZE));
    this.#extTotalPages = totalPages;
    if (this.#extPage > totalPages) this.#extPage = totalPages;

    if (!total) {
      renderInto(
        bodyHost,
        html`<div class="empty-card"><yukilog-empty text="${c.extEmptyFiltered}"></yukilog-empty></div>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.extResultSummary(0, 1, 1)}</span>`);
      return;
    }

    const start = (this.#extPage - 1) * EXT_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + EXT_PAGE_SIZE);

    // 灯箱画廊收录图片与 GIF 动图，音视频不进图片灯箱
    const imageGallery = [];
    const imageIdxByUrl = new Map();
    for (const r of filtered) {
      if (isImageLikeKind(r.kind)) {
        imageIdxByUrl.set(r.url, imageGallery.length);
        imageGallery.push({ src: r.url, alt: r.url });
      }
    }

    renderInto(
      bodyHost,
      html`
        <div class="ext-grid">
          ${pageItems.map((ref) => {
            const imgIdx = imageIdxByUrl.get(ref.url);
            return html`
              <article class="ext-card">
                ${ref.kind === 'audio'
                  ? html`<a class="ext-thumb-fallback is-audio" href="${ref.url}" target="_blank" rel="noopener" aria-label="${c.extOpenLink}">
                      <yukilog-icon name="music" size="22"></yukilog-icon>
                      <span>${c.extKindAudio}</span>
                    </a>`
                  : ref.kind === 'video'
                    ? html`<a class="ext-thumb-fallback is-video" href="${ref.url}" target="_blank" rel="noopener" aria-label="${c.extOpenLink}">
                        <yukilog-icon name="media" size="22"></yukilog-icon>
                        <span>${c.extKindVideo}</span>
                      </a>`
                    : html`<button class="ext-thumb-btn" type="button" data-ext-zoom="${imgIdx ?? 0}" aria-label="${COMMON_COPY.picker.previewLargeAria}">
                        <img class="ext-thumb" src="${ref.url}" referrerpolicy="no-referrer" alt="" loading="lazy">
                        ${ref.kind === 'gif' ? html`<span class="ext-gif-tag">${c.gifBadge}</span>` : ''}
                      </button>`}

                <div class="ext-info">
                  <div class="ext-url-wrap" data-tip="${ref.url}">
                    <a class="ext-url" href="${ref.url}" target="_blank" rel="noopener">${ref.url}</a>
                  </div>
                  <div class="ext-usages">
                    ${ref.usages.map((u) => {
                      const href = u.kind === 'article' ? `#/articles/${u.id}` : '#/dynamics';
                      return html`<a class="ext-usage-link is-${u.kind}" href="${href}">
                        ${u.kind === 'article' ? c.refKindArticle : c.refKindDynamic} · ${u.label}
                      </a>`;
                    })}
                  </div>
                </div>

                <div class="ext-ops">
                  ${ref.fetchable
                    ? html`<yukilog-button size="sm" tone="secondary" data-ext-fetch="${ref.url}">
                        ${c.fetchExternalOne}
                      </yukilog-button>`
                    : html`<a class="ext-open-pill" href="${ref.url}" target="_blank" rel="noopener">
                        <span>${c.extOpenLink}</span>
                        <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
                      </a>`}
                </div>
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.extResultSummary(total, this.#extPage, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-media-ext" page="${this.#extPage}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    // 图片外链加载失败时平滑退避为干净占位，彻底杜绝破图图标
    for (const img of bodyHost.querySelectorAll('img.ext-thumb')) {
      img.addEventListener('error', () => {
        const btn = img.closest('.ext-thumb-btn');
        if (!btn) return;
        btn.classList.add('is-broken');
        renderInto(
          btn,
          html`<span class="kind-fallback is-broken"><yukilog-icon name="globe" size="20"></yukilog-icon><span>${c.extPreviewFallback}</span></span>`,
        );
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-ext-zoom]')) {
      btn.addEventListener('click', () => {
        if (btn.classList.contains('is-broken')) return;
        openImageViewer(imageGallery, Number(btn.dataset.extZoom) || 0);
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-ext-fetch]')) {
      btn.addEventListener('click', () => {
        const url = btn.dataset.extFetch;
        if (!url) return;
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const res = await adminApi.fetchMediaUrl(url);
            const media = this.#stripUploadMeta(res);
            this.#markFresh(media.id);
            adminStore.addMedia(media);
            try {
              await navigator.clipboard.writeText(media.url);
            } catch {
              // 剪贴板不可用时忽略
            }
          }, c.fetchedExternalCopy)
          .finally(() => btn.removeAttribute('loading'));
      });
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goExtPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(bodyHost.querySelectorAll('.ext-card'), { direction, stagger: 20, distance: 12, duration: 240 });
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
              <div class="drop-head-row">
                <strong id="drop-title">${c.dropTitle}</strong>
                <span class="drop-stats" id="drop-stats"></span>
                <yukilog-button class="drop-cancel is-hidden" id="drop-cancel-btn" tone="ghost" size="sm" pill>
                  ${COMMON_COPY.actions.cancel}
                </yukilog-button>
              </div>
              <yukilog-progress class="drop-progress" id="drop-progress" size="sm" value="0"></yukilog-progress>
              <span class="drop-hint" id="drop-hint">${c.dropHint}</span>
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

      <section class="external-pane is-hidden" id="external-pane">
        <div id="ext-filter-bar"></div>
        <div class="ext-stage" id="ext-body-host"></div>
        <footer class="media-foot" id="ext-foot-host"></footer>
      </section>

      <yukilog-modal id="media-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg" id="media-delete-msg"></p>
        <div id="media-delete-refs"></div>
        <div slot="footer" class="modal-ops">
          <yukilog-button tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
        </div>
      </yukilog-modal>

      <yukilog-modal id="media-similar-modal" size="md" title="${c.similarModalTitle}">
        <div id="media-similar-body"></div>
        <div slot="footer" class="modal-ops" id="media-similar-footer"></div>
      </yukilog-modal>

      <yukilog-modal id="media-video-modal" size="md" title="${c.videoPreviewTitle}">
        <div id="media-video-body"></div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncTabs();
    this.#syncTabPanes();
    if (this.#tab === 'external') void this.#loadExternalRefs();
    else this.#renderLibrary(0, false);

    this.$('#media-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'library';
        if (next === this.#tab) return;
        this.#tab = next;
        this.#closeFetchPreview();
        this.#syncTabPanes();
        navigateHash(this.#tab === 'external' ? '#/media?tab=external' : '#/media', { replace: true });
        if (this.#tab === 'external') void this.#loadExternalRefs();
        else this.#renderLibrary(0, false);
      },
      { signal: this.signal },
    );

    this.$('#media-search')?.addEventListener(
      'input',
      (e) => {
        const val = e.detail?.value ?? '';
        if (this.#tab === 'library') {
          this.#query = val;
          this.#page = 1;
          this.#renderLibrary(0, false);
        } else {
          this.#extQuery = val;
          this.#extPage = 1;
          this.#renderExternal(0, false);
        }
      },
      { signal: this.signal },
    );

    // 拖拽 & 点击上传舱
    const dropZone = this.$('#drop-zone');
    const fileInput = this.$('#file-input');
    this.$('#drop-cancel-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        this.#uploadAbort?.abort();
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'click',
      (e) => {
        if (this.#uploadState || e.target?.closest?.('#drop-cancel-btn')) return;
        fileInput?.click();
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'keydown',
      (e) => {
        if (this.#uploadState) return;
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
        if (!this.#uploadState) dropZone.classList.add('is-dragover');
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
        if (this.#uploadState) return;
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

    // 关闭视频预览窗时立即停止播放，防止音频后台继续响
    const videoModal = this.$('#media-video-modal');
    videoModal?.addEventListener(
      'close',
      () => {
        const video = this.$('#media-video-body video');
        if (video) {
          video.pause();
          video.removeAttribute('src');
          video.load();
        }
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-media', YukilogAdminMedia);
