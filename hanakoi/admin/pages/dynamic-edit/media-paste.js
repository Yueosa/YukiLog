/**
 * 动态编辑工作台：配图九宫格、剪贴板粘贴/拖拽上传队列与媒体库选图控制器（DynamicMediaController）。
 * - 统一管理最多 9 张配图的上传进度、离线/失败重试、去重/视觉相似提示、拖拽调序与灯箱放大。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatBytes } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { openImageViewer } from '../../../shared/ui/image-viewer.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminStore } from '../../state/store.js';
import { createMediaUploadQueue, normalizePastedMediaFile } from '../../state/upload-batch.js';
import { classifyMediaList, describeMediaRefs } from '../../state/media-usage.js';

export const MAX_DYNAMIC_MEDIA = 9;

export function createDynamicMediaController({
  root,
  getDraft,
  getCurrentMediaContext,
  isPreviewMode,
  onPreviewRefresh,
  onCountersSync,
  onDirty,
}) {
  let uploadState = null;
  let uploadQueue = null;
  let runDupCount = 0;
  let runFirstSimilar = null;

  function remainingSlots() {
    const inFlight = uploadQueue?.getPendingCount() || 0;
    return Math.max(0, MAX_DYNAMIC_MEDIA - getDraft().media_ids.length - inFlight);
  }

  function syncDropStatus() {
    const c = ADMIN_COPY.dynamics;
    const zone = root.$('#upload-zone');
    const titleEl = root.$('#upload-title');
    const hintEl = root.$('#upload-hint');
    const statsEl = root.$('#upload-stats');
    const bar = root.$('#upload-progress');
    const cancelBtn = root.$('#upload-cancel-btn');
    const retryBtn = root.$('#upload-retry-btn');
    const retryLabel = root.$('#upload-retry-label');
    const clearBtn = root.$('#upload-clear-failed-btn');
    const st = uploadState;

    const isActive = Boolean(st?.active);
    const hasFailed = !isActive && Number(st?.failedCount) > 0;
    const isOffline = isActive && Boolean(st.offlineWaiting);
    const isRetrying = isActive && !isOffline && Boolean(st.retrying);

    zone?.classList.toggle('is-uploading', isActive);
    zone?.classList.toggle('is-offline', isOffline);
    zone?.classList.toggle('is-retrying', isRetrying);
    zone?.classList.toggle('is-has-failed', hasFailed);

    if (!isActive) {
      if (bar) {
        bar.value = 0;
        bar.removeAttribute('processing');
        bar.removeAttribute('indeterminate');
        bar.removeAttribute('tone');
      }
      if (statsEl) {
        statsEl.textContent = '';
        statsEl.classList.add('is-hidden');
      }
      cancelBtn?.classList.add('is-hidden');

      if (hasFailed) {
        if (titleEl) titleEl.textContent = c.uploadFailedBannerTitle(st.failedCount);
        if (hintEl) hintEl.textContent = c.uploadFailedBannerHint(st.lastFailedName, st.lastFailedMessage);
        if (retryLabel) retryLabel.textContent = c.retryFailedAction(st.failedCount);
        retryBtn?.classList.remove('is-hidden');
        clearBtn?.classList.remove('is-hidden');
      } else {
        if (titleEl) titleEl.textContent = c.dropUploadTitle;
        if (hintEl) hintEl.textContent = c.dropUploadHint;
        retryBtn?.classList.add('is-hidden');
        clearBtn?.classList.add('is-hidden');
      }
      return;
    }

    retryBtn?.classList.add('is-hidden');
    clearBtn?.classList.add('is-hidden');
    cancelBtn?.classList.remove('is-hidden');

    if (titleEl) {
      if (isOffline) titleEl.textContent = c.uploadingOfflineTitle(st.done, st.total);
      else if (isRetrying && st.retryInfo) {
        titleEl.textContent = c.uploadingRetryingTitle(st.retryInfo.attempt, st.retryInfo.max, st.done, st.total);
      } else if (st.processing) titleEl.textContent = c.uploadingProcessing(st.done, st.total);
      else titleEl.textContent = c.uploadingPercent(st.done, st.total, st.percent);
    }

    if (statsEl) {
      const speedText = st.bytesPerSec >= 1024 ? `${formatBytes(st.bytesPerSec)}/s` : '';
      statsEl.textContent = c.uploadingTransferMeta(
        formatBytes(st.loadedBytes),
        formatBytes(st.totalBytes),
        speedText,
      );
      statsEl.classList.remove('is-hidden');
    }

    if (hintEl) {
      if (isOffline) hintEl.textContent = c.uploadingOfflineHint;
      else if (isRetrying && st.retryInfo) hintEl.textContent = c.uploadingRetryingHint(st.retryInfo.name);
      else if (st.processing) hintEl.textContent = c.uploadingProcessingHint;
      else if (st.activeNames.length) hintEl.textContent = c.uploadingActiveFiles(st.activeNames);
      else hintEl.textContent = c.uploadingAppendHint;
    }

    if (bar) {
      bar.value = st.percent;
      bar.toggleAttribute('processing', Boolean(st.processing));
      bar.toggleAttribute('indeterminate', isOffline);
      if (isOffline || isRetrying) bar.setAttribute('tone', 'warn');
      else bar.removeAttribute('tone');
    }
  }

  function renderGallery() {
    const host = root.$('#media-gallery');
    if (!host) return;
    const c = ADMIN_COPY.dynamics;
    const draft = getDraft();
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const items = draft.media_ids
      .map((id) => {
        const m = mediaMap.get(id);
        return m ? { id, url: m.url, thumb: m.thumb_url || m.card_url || m.url, name: m.original_name || '' } : null;
      })
      .filter(Boolean);

    onCountersSync?.();

    if (!items.length) {
      renderInto(host, html`<div class="gallery-empty">${c.noMediaHint}</div>`);
      return;
    }

    const gallery = items.map((item) => ({ src: item.url, alt: item.name }));

    renderInto(
      host,
      html`
        <div class="gallery-grid">
          ${items.map(
            (item, idx) => html`
              <div class="gallery-item">
                <button
                  class="gallery-thumb-btn"
                  type="button"
                  data-zoom-idx="${idx}"
                  aria-label="${c.zoomMediaAria(item.name)}"
                >
                  <img src="${item.thumb}" alt="${item.name}" loading="lazy">
                </button>
                <span class="gallery-idx">${idx + 1}</span>
                <button
                  class="gallery-rm"
                  type="button"
                  data-rm-idx="${idx}"
                  aria-label="${c.removeMediaAria}"
                >
                  <yukilog-icon name="close" size="12"></yukilog-icon>
                </button>
                <div class="gallery-order">
                  <button
                    type="button"
                    data-move-idx="${idx}"
                    data-dir="-1"
                    ${idx === 0 ? 'disabled' : ''}
                    aria-label="${COMMON_COPY.order.moveLeft}"
                  >‹</button>
                  <button
                    type="button"
                    data-move-idx="${idx}"
                    data-dir="1"
                    ${idx === items.length - 1 ? 'disabled' : ''}
                    aria-label="${COMMON_COPY.order.moveRight}"
                  >›</button>
                </div>
              </div>
            `,
          )}
        </div>
      `,
    );

    for (const btn of host.querySelectorAll('[data-zoom-idx]')) {
      btn.addEventListener('click', () => openImageViewer(gallery, Number(btn.dataset.zoomIdx) || 0));
    }

    for (const btn of host.querySelectorAll('[data-rm-idx]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.rmIdx);
        draft.media_ids = draft.media_ids.filter((_, i) => i !== idx);
        renderGallery();
        if (isPreviewMode()) onPreviewRefresh?.();
        onDirty?.();
      });
    }

    for (const btn of host.querySelectorAll('[data-move-idx]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const i = Number(btn.dataset.moveIdx);
        const j = i + Number(btn.dataset.dir);
        if (j < 0 || j >= draft.media_ids.length) return;
        const next = [...draft.media_ids];
        [next[i], next[j]] = [next[j], next[i]];
        draft.media_ids = next;
        renderGallery();
        if (isPreviewMode()) onPreviewRefresh?.();
        onDirty?.();
      });
    }
  }

  function ensureQueue() {
    if (uploadQueue) return uploadQueue;
    const c = ADMIN_COPY.dynamics;
    uploadQueue = createMediaUploadQueue({
      onProgress: (snapshot) => {
        uploadState = snapshot;
        syncDropStatus();
      },
      onItemDone: (res) => {
        const { duplicated, similar_media: similarMedia, ...created } = res;
        if (duplicated) runDupCount += 1;
        else if (!runFirstSimilar && similarMedia?.length) runFirstSimilar = similarMedia[0];
        adminStore.addMedia(created, { skipOverview: true });
        const draft = getDraft();
        if (!draft.media_ids.includes(created.id) && draft.media_ids.length < MAX_DYNAMIC_MEDIA) {
          draft.media_ids = [...draft.media_ids, created.id];
          onDirty?.();
        }
        renderGallery();
      },
      filterAutoResume: (files) => files.slice(0, remainingSlots()),
      onAutoResume: (count) => {
        toast.info(c.uploadAutoResumedToast(count));
      },
      onSettled: (summary) => {
        const dupCount = runDupCount;
        const firstSimilar = runFirstSimilar;
        runDupCount = 0;
        runFirstSimilar = null;

        if (isPreviewMode()) onPreviewRefresh?.();
        if (summary.aborted) {
          toast.info(c.uploadingCancelled(summary.succeeded));
        } else if (summary.failed > 0) {
          const firstErr = summary.errors[0]?.error?.message || '';
          toast.error(c.uploadPartialFailed(summary.succeeded, summary.failed, firstErr));
        } else if (dupCount > 0) {
          toast.info(ADMIN_COPY.media.uploadedBatchSummary(summary.succeeded - dupCount, dupCount));
        } else if (summary.succeeded > 0) {
          toast.success(c.uploadedMediaToast(summary.succeeded));
        }

        if (firstSimilar && !summary.aborted) {
          const classified = classifyMediaList(adminStore.media, adminStore, getCurrentMediaContext());
          const refsText = describeMediaRefs(classified.find((item) => item.id === firstSimilar.id));
          toast.info(ADMIN_COPY.media.similarDynamicToast(firstSimilar.similarity, refsText));
        }

        uploadState = uploadQueue?.getSnapshot() || null;
        syncDropStatus();
      },
    });
    return uploadQueue;
  }

  function uploadImages(rawFiles) {
    const c = ADMIN_COPY.dynamics;
    const imageFiles = [...(rawFiles || [])].filter((f) => f?.type?.startsWith('image/'));
    if (!imageFiles.length) return;

    const remaining = remainingSlots();
    if (remaining <= 0) {
      toast.error(c.mediaLimitToast);
      return;
    }

    const accepted = imageFiles.slice(0, remaining);
    if (imageFiles.length > remaining) toast.error(c.mediaLimitToast);

    const queue = ensureQueue();
    const { added, appended } = queue.enqueue(accepted);
    if (appended && added > 0) toast.info(c.uploadingAppendedToast(added));
  }

  function retryFailed() {
    if (!uploadQueue) return;
    const c = ADMIN_COPY.dynamics;
    const remaining = remainingSlots();
    if (remaining <= 0) {
      toast.error(c.mediaLimitToast);
      uploadQueue.clearFailed();
      return;
    }
    const failedTotal = uploadQueue.getFailedCount();
    uploadQueue.retryFailed(remaining);
    if (failedTotal > remaining) {
      toast.error(c.mediaLimitToast);
      uploadQueue.clearFailed();
    }
  }

  function handlePasteEvent(event) {
    const draft = getDraft();
    const prefix = draft.short_id ? `dynamic-${draft.short_id}` : 'dynamic';
    const files = [...(event.clipboardData?.files || [])]
      .filter((f) => f.type.startsWith('image/'))
      .map((f, idx) => normalizePastedMediaFile(f, prefix, idx));
    if (!files.length) return;
    event.preventDefault();
    uploadImages(files);
  }

  function bindControls(signal) {
    const c = ADMIN_COPY.dynamics;
    const opts = { signal };
    const uploadZone = root.$('#upload-zone');
    const fileInput = root.$('#upload-file-input');

    root.$('#upload-cancel-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        uploadQueue?.abort();
      },
      opts,
    );
    root.$('#upload-retry-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        retryFailed();
      },
      opts,
    );
    root.$('#upload-clear-failed-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        uploadQueue?.clearFailed();
      },
      opts,
    );

    uploadZone?.addEventListener(
      'click',
      (e) => {
        if (e.target?.closest?.('.upload-actions')) return;
        fileInput?.click();
      },
      opts,
    );
    uploadZone?.addEventListener(
      'keydown',
      (e) => {
        if (e.target?.closest?.('.upload-actions')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput?.click();
        }
      },
      opts,
    );
    uploadZone?.addEventListener(
      'dragover',
      (e) => {
        e.preventDefault();
        uploadZone.classList.add('is-dragover');
      },
      opts,
    );
    uploadZone?.addEventListener(
      'dragleave',
      (e) => {
        if (!uploadZone.contains(e.relatedTarget)) uploadZone.classList.remove('is-dragover');
      },
      opts,
    );
    uploadZone?.addEventListener(
      'drop',
      (e) => {
        e.preventDefault();
        uploadZone.classList.remove('is-dragover');
        if (e.dataTransfer?.files?.length) uploadImages(e.dataTransfer.files);
      },
      opts,
    );
    fileInput?.addEventListener(
      'change',
      () => {
        const files = [...(fileInput.files || [])];
        fileInput.value = '';
        if (files.length) uploadImages(files);
      },
      opts,
    );

    const picker = root.$('yukilog-media-picker');
    picker?.addEventListener(
      'pick',
      (e) => {
        const rawList = e.detail?.mediaList || [];
        const next = [];
        for (const m of rawList) {
          if (next.length >= MAX_DYNAMIC_MEDIA) break;
          if (m?.id && !next.includes(m.id)) next.push(m.id);
        }
        if (rawList.length > MAX_DYNAMIC_MEDIA) {
          toast.info(c.mediaLimitTrimmedToast(MAX_DYNAMIC_MEDIA));
        }
        getDraft().media_ids = next;
        renderGallery();
        if (isPreviewMode()) onPreviewRefresh?.();
        onDirty?.();
      },
      opts,
    );

    root.$('[data-act="pick-media"]')?.addEventListener(
      'click',
      () => {
        if (!picker) return;
        picker.media = classifyMediaList(adminStore.media, adminStore, getCurrentMediaContext());
        picker.setSelected(getDraft().media_ids);
        picker.open = true;
      },
      opts,
    );
  }

  function reset() {
    uploadQueue?.destroy();
    uploadQueue = null;
    uploadState = null;
    runDupCount = 0;
    runFirstSimilar = null;
  }

  return {
    reset,
    destroy: reset,
    syncDropStatus,
    renderGallery,
    uploadImages,
    handlePasteEvent,
    bindControls,
  };
}
