/**
 * 媒体资产工作台 · 双联入库舱（持久化上传队列状态条 & 外链拉取实时预览浮层）：
 * - 左舱支持点击 / 拖拽 / 粘贴并发上传、断网等待恢复、失败一键重试与进行中追加；
 * - 右舱支持粘贴 http(s) URL 悬浮毛玻璃实时预览（图片 / GIF / 视频 / 音频退避）与回车一键拉取入库。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatBytes } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/components/toast.js';
import { openImageViewer } from '../../../shared/components/image-viewer.js';
import { adminApi } from '../../api/client.js';
import { describeMediaRefs } from '../../state/media-usage.js';
import { createMediaUploadQueue } from '../../state/upload-batch.js';
import {
  detectMediaKindFromUrl,
  isImageLikeKind,
  parseHttpUrl,
  stripUploadMeta,
} from './helpers.js';

export function renderIngestDock(fetchUrl = '') {
  const c = ADMIN_COPY.media;
  return html`
    <div class="ingest-grid">
      <div class="drop-zone" id="drop-zone" role="button" tabindex="0">
        <input
          type="file"
          id="file-input"
          multiple
          accept="image/*,video/mp4,video/webm,audio/*,.mp3,.ogg,.wav,.flac,.m4a,.aac"
        >
        <span class="drop-icon"><yukilog-icon name="upload" size="20"></yukilog-icon></span>
        <div class="drop-text">
          <div class="drop-head-row">
            <strong id="drop-title">${c.dropTitle}</strong>
            <div class="drop-tail">
              <span class="drop-stats is-hidden" id="drop-stats"></span>
              <div class="drop-actions">
                <yukilog-button class="drop-retry is-hidden" id="drop-retry-btn" tone="primary" size="xs" pill>
                  <yukilog-icon name="refresh" size="12"></yukilog-icon>
                  <span id="drop-retry-label"></span>
                </yukilog-button>
                <yukilog-button class="drop-clear is-hidden" id="drop-clear-failed-btn" tone="ghost" size="xs" pill>
                  ${c.clearFailedAction}
                </yukilog-button>
                <yukilog-button class="drop-cancel is-hidden" id="drop-cancel-btn" tone="ghost" size="xs" pill>
                  ${COMMON_COPY.actions.cancel}
                </yukilog-button>
              </div>
            </div>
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
            value="${fetchUrl}"
          ></yukilog-input>
          <yukilog-button id="fetch-submit" tone="ink" pill>${c.fetchAction}</yukilog-button>
        </div>
        <div class="fetch-preview-popover" id="fetch-preview-popover"></div>
      </div>
    </div>
  `;
}

export function syncDropStatus(root, st) {
  const c = ADMIN_COPY.media;
  const zone = root.$('#drop-zone');
  const titleEl = root.$('#drop-title');
  const hintEl = root.$('#drop-hint');
  const statsEl = root.$('#drop-stats');
  const bar = root.$('#drop-progress');
  const cancelBtn = root.$('#drop-cancel-btn');
  const retryBtn = root.$('#drop-retry-btn');
  const retryLabel = root.$('#drop-retry-label');
  const clearBtn = root.$('#drop-clear-failed-btn');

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
      if (titleEl) titleEl.textContent = c.dropTitle;
      if (hintEl) hintEl.textContent = c.dropHint;
      retryBtn?.classList.add('is-hidden');
      clearBtn?.classList.add('is-hidden');
    }
    return;
  }

  retryBtn?.classList.add('is-hidden');
  clearBtn?.classList.add('is-hidden');
  cancelBtn?.classList.remove('is-hidden');

  if (titleEl) {
    if (isOffline) {
      titleEl.textContent = c.uploadingOfflineTitle(st.done, st.total);
    } else if (isRetrying && st.retryInfo) {
      titleEl.textContent = c.uploadingRetryingTitle(st.retryInfo.attempt, st.retryInfo.max, st.done, st.total);
    } else if (st.processing) {
      titleEl.textContent = c.uploadingProcessing(st.done, st.total);
    } else {
      titleEl.textContent = c.uploadingPercent(st.done, st.total, st.percent);
    }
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
    if (isOffline) {
      hintEl.textContent = c.uploadingOfflineHint;
    } else if (isRetrying && st.retryInfo) {
      hintEl.textContent = c.uploadingRetryingHint(st.retryInfo.name);
    } else if (st.processing) {
      hintEl.textContent = c.uploadingProcessingHint;
    } else if (st.activeNames.length) {
      hintEl.textContent = c.uploadingActiveFiles(st.activeNames);
    } else {
      hintEl.textContent = c.uploadingAppendHint;
    }
  }

  if (bar) {
    bar.value = st.percent;
    bar.toggleAttribute('processing', Boolean(st.processing));
    bar.toggleAttribute('indeterminate', isOffline);
    if (isOffline || isRetrying) bar.setAttribute('tone', 'warn');
    else bar.removeAttribute('tone');
  }
}

export function syncFetchButton(root, fetching) {
  const btn = root.$('#fetch-submit');
  if (!btn) return;
  const c = ADMIN_COPY.media;
  btn.textContent = fetching ? c.fetchingAction : c.fetchAction;
  if (fetching) btn.setAttribute('loading', '');
  else btn.removeAttribute('loading');
}

export function closeFetchPreview(root) {
  const pop = root.$('#fetch-preview-popover');
  if (pop) {
    pop.classList.remove('is-visible');
    pop.replaceChildren();
  }
}

export function renderFetchPreview(root, fetchUrl, { onClose }) {
  const pop = root.$('#fetch-preview-popover');
  if (!pop) return false;
  const raw = String(fetchUrl || '').trim();
  if (!raw) {
    onClose();
    return false;
  }

  const c = ADMIN_COPY.media;
  const parsed = parseHttpUrl(raw);
  pop.classList.add('is-visible');

  if (!parsed) {
    renderInto(
      pop,
      html`
        <div class="fetch-popover-card">
          <div class="fetch-preview-note is-warn">${c.fetchPreviewInvalid}</div>
          <yukilog-button
            class="pop-close"
            tone="ghost"
            size="xs"
            icon
            pill
            data-close-pop
            aria-label="${COMMON_COPY.actions.close}"
          >
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </yukilog-button>
        </div>
      `,
    );
    pop.querySelector('[data-close-pop]')?.addEventListener('click', () => onClose());
    return true;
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
              ? html`<span class="kind-fallback is-audio"><yukilog-icon name="music" size="24"></yukilog-icon><span>${c.extKindAudio}</span></span>`
              : html`<img class="fetch-thumb-media is-loading" id="fetch-preview-img" src="${href}" referrerpolicy="no-referrer" alt="${c.previewAlt}">`}
        </div>
        <div class="fetch-preview-info">
          <div class="fetch-host">${parsed.hostname}${kind === 'gif' ? ` · ${c.gifBadge}` : ''}</div>
          <div class="fetch-status" id="fetch-status-text">${imgLike ? c.fetchPreviewLoading : c.fetchPreviewReady(0, 0)}</div>
        </div>
        <yukilog-button
          class="pop-close"
          tone="ghost"
          size="xs"
          icon
          pill
          data-close-pop
          aria-label="${COMMON_COPY.actions.close}"
        >
          <yukilog-icon name="close" size="14"></yukilog-icon>
        </yukilog-button>
      </div>
    `,
  );

  pop.querySelector('[data-close-pop]')?.addEventListener('click', () => onClose());
  if (!imgLike) return true;

  const img = pop.querySelector('#fetch-preview-img');
  const status = pop.querySelector('#fetch-status-text');
  const box = pop.querySelector('#fetch-thumb-box');
  if (!img) return true;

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

  return true;
}

export function bindIngestDockEvents(
  root,
  {
    signal,
    onCancelUpload,
    onRetryFailed,
    onClearFailed,
    onUploadFiles,
    onFetchFocus,
    onFetchInput,
    onFetchSubmit,
  },
) {
  const dropZone = root.$('#drop-zone');
  const fileInput = root.$('#file-input');

  root.$('#drop-cancel-btn')?.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      onCancelUpload();
    },
    { signal },
  );
  root.$('#drop-retry-btn')?.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      onRetryFailed();
    },
    { signal },
  );
  root.$('#drop-clear-failed-btn')?.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      onClearFailed();
    },
    { signal },
  );

  dropZone?.addEventListener(
    'click',
    (e) => {
      if (e.target?.closest?.('.drop-actions')) return;
      fileInput?.click();
    },
    { signal },
  );
  dropZone?.addEventListener(
    'keydown',
    (e) => {
      if (e.target?.closest?.('.drop-actions')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput?.click();
      }
    },
    { signal },
  );
  dropZone?.addEventListener(
    'dragover',
    (e) => {
      e.preventDefault();
      dropZone.classList.add('is-dragover');
    },
    { signal },
  );
  dropZone?.addEventListener(
    'dragleave',
    (e) => {
      if (!dropZone.contains(e.relatedTarget)) dropZone.classList.remove('is-dragover');
    },
    { signal },
  );
  dropZone?.addEventListener(
    'drop',
    (e) => {
      e.preventDefault();
      dropZone.classList.remove('is-dragover');
      const files = [...(e.dataTransfer?.files || [])];
      if (files.length) onUploadFiles(files);
    },
    { signal },
  );

  fileInput?.addEventListener(
    'change',
    () => {
      const files = [...(fileInput.files || [])];
      fileInput.value = '';
      if (files.length) onUploadFiles(files);
    },
    { signal },
  );

  const fetchInput = root.$('#fetch-url-input');
  fetchInput?.addEventListener('focusin', () => onFetchFocus(), { signal });
  fetchInput?.addEventListener('input', (e) => onFetchInput(e.detail?.value ?? ''), { signal });
  fetchInput?.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onFetchSubmit();
      }
    },
    { signal },
  );
  root.$('#fetch-submit')?.addEventListener('click', () => onFetchSubmit(), { signal });
}

export function createUploadDockController({ findClassifiedById, onMediaAdded, onOpenSimilar }) {
  let root = null;
  let fetchUrl = '';
  let fetchPreviewOpen = false;
  let fetching = false;
  let uploadQueue = null;
  let runFreshCount = 0;
  let runDupCount = 0;
  let runSingleDupItem = null;
  let runSimilarMatches = [];
  let previewTimer = 0;

  const closePreview = () => {
    fetchPreviewOpen = false;
    if (root) closeFetchPreview(root);
  };

  const schedulePreview = () => {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewTimer = 0;
      if (!root) return;
      fetchPreviewOpen = renderFetchPreview(root, fetchUrl, { onClose: closePreview });
    }, 200);
  };

  const ensureQueue = () => {
    if (uploadQueue) return uploadQueue;
    const c = ADMIN_COPY.media;
    uploadQueue = createMediaUploadQueue({
      onProgress: (snapshot) => {
        if (root) syncDropStatus(root, snapshot);
      },
      onItemDone: (res) => {
        const media = stripUploadMeta(res);
        if (res.duplicated) {
          runDupCount += 1;
          runSingleDupItem = media;
        } else {
          runFreshCount += 1;
          if (res.similar_media?.length) {
            runSimilarMatches.push({ uploaded: media, similar: res.similar_media });
          }
        }
        onMediaAdded(media, { skipOverview: true });
      },
      onAutoResume: (count) => {
        toast.info(c.uploadAutoResumedToast(count));
      },
      onSettled: (summary) => {
        const freshCount = runFreshCount;
        const dupCount = runDupCount;
        const singleDupItem = runSingleDupItem;
        const similarMatches = runSimilarMatches;
        runFreshCount = 0;
        runDupCount = 0;
        runSingleDupItem = null;
        runSimilarMatches = [];

        if (summary.aborted) {
          toast.info(c.uploadingCancelled(summary.succeeded));
        } else if (summary.failed > 0) {
          const firstErr = summary.errors[0]?.error?.message || '';
          toast.error(c.uploadPartialFailed(summary.succeeded, summary.failed, firstErr));
        } else if (summary.total === 1 && dupCount === 1 && singleDupItem) {
          const refsText = describeMediaRefs(findClassifiedById(singleDupItem.id));
          toast.info(c.duplicatedToast(refsText));
        } else if (summary.succeeded > 0) {
          const msg = c.uploadedBatchSummary(freshCount, dupCount);
          if (dupCount > 0) toast.info(msg);
          else toast.success(msg);
        }

        if (similarMatches.length > 0 && !summary.aborted) {
          const first = similarMatches[0];
          onOpenSimilar(first.uploaded, first.similar);
          if (similarMatches.length > 1) {
            let maxPct = 0;
            for (const match of similarMatches) {
              for (const peer of match.similar || []) {
                const pct = Number(peer?.similarity) || 0;
                if (pct > maxPct) maxPct = pct;
              }
            }
            toast.info(c.similarBatchNotice(similarMatches.length, maxPct));
          }
        }
        if (root) syncDropStatus(root, uploadQueue?.getSnapshot() || null);
      },
    });
    return uploadQueue;
  };

  const uploadFiles = (files) => {
    const list = [...(files || [])].filter(Boolean);
    if (!list.length) return;
    const { added, appended } = ensureQueue().enqueue(list);
    if (appended && added > 0) {
      toast.info(ADMIN_COPY.media.uploadingAppendedToast(added));
    }
  };

  const submitFetchUrl = async () => {
    if (fetching || !root) return;
    const c = ADMIN_COPY.media;
    const parsed = parseHttpUrl(fetchUrl);
    if (!parsed) {
      toast.error(c.fetchPreviewInvalid);
      return;
    }
    fetching = true;
    syncFetchButton(root, true);
    try {
      const res = await adminApi.fetchMediaUrl(parsed.href);
      const media = stripUploadMeta(res);
      fetchUrl = '';
      const urlInput = root.$('#fetch-url-input');
      if (urlInput) urlInput.value = '';
      closePreview();
      onMediaAdded(media);
      if (res.duplicated) {
        const refsText = describeMediaRefs(findClassifiedById(media.id));
        toast.info(c.fetchedDupToast(refsText));
      } else {
        toast.success(c.fetchedToast);
        if (res.similar_media?.length) {
          onOpenSimilar(media, res.similar_media);
        }
      }
    } catch (error) {
      toast.error(error?.message || c.fetchFailed);
    } finally {
      fetching = false;
      if (root) syncFetchButton(root, false);
    }
  };

  const bind = (hostEl, signal) => {
    root = hostEl;
    bindIngestDockEvents(root, {
      signal,
      onCancelUpload: () => uploadQueue?.abort(),
      onRetryFailed: () => uploadQueue?.retryFailed(),
      onClearFailed: () => uploadQueue?.clearFailed(),
      onUploadFiles: (files) => uploadFiles(files),
      onFetchFocus: () => {
        if (fetchUrl.trim() && !fetchPreviewOpen && root) {
          fetchPreviewOpen = renderFetchPreview(root, fetchUrl, { onClose: closePreview });
        }
      },
      onFetchInput: (val) => {
        fetchUrl = val;
        schedulePreview();
      },
      onFetchSubmit: () => void submitFetchUrl(),
    });
  };

  const destroy = () => {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = 0;
    }
    uploadQueue?.destroy();
    uploadQueue = null;
  };

  return {
    getFetchUrl: () => fetchUrl,
    isPreviewOpen: () => fetchPreviewOpen,
    closePreview,
    uploadFiles,
    bind,
    destroy,
  };
}
