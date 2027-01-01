/**
 * 媒体资产工作台 · 媒体网格卡、未使用批量操作条与删除保护模块：
 * - 统一采用共享 <yukilog-button size="xs"> 与 <yukilog-badge clickable>，保持首张 .media-card 高度恒定以适配 observePageFit；
 * - 支持引用保护单删弹窗与未使用媒体 3 并发批量删除（接入 adminStore.holdLocalMutation('media')）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatBytes } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { openImageViewer } from '../../../shared/ui/image-viewer.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import {
  buildLySnippet,
  collectMediaRefLinks,
  resolveAspectHint,
  resolveAudioFormatLabel,
  resolveMediaUrl,
} from './helpers.js';

const BULK_DELETE_CONCURRENCY = 3;

export function syncVisibleUnusedCheckboxes(bodyHost, selectedUnused) {
  if (!bodyHost) return;
  for (const box of bodyHost.querySelectorAll('yukilog-checkbox[data-select-id]')) {
    const id = box.dataset.selectId;
    const checked = selectedUnused.has(id);
    if (box.checked !== checked) box.checked = checked;
    box.closest('.media-card')?.classList.toggle('is-selected', checked);
  }
}

export function renderBulkBar(
  bar,
  { category, pageItems, selectedUnused, bulkDeleting, onSelectionUpdated, onRequestBulkDelete },
) {
  if (!bar) return;
  const show = category === 'unused' && pageItems.length > 0;
  bar.classList.toggle('is-hidden', !show);
  if (!show) {
    bar.replaceChildren();
    return;
  }

  const c = ADMIN_COPY.media;
  const selectedCount = selectedUnused.size;
  const allPageSelected = pageItems.every((item) => selectedUnused.has(item.id));

  renderInto(
    bar,
    html`
      <div class="bulk-bar-left">
        <yukilog-button
          size="sm"
          tone="secondary"
          pill
          data-bulk-act="toggle-page"
          ${bulkDeleting ? 'disabled' : ''}
        >
          ${allPageSelected ? c.clearSelectUnused : c.selectAllUnused}
        </yukilog-button>
        ${selectedCount > 0 && !allPageSelected
          ? html`<yukilog-button
              size="sm"
              tone="ghost"
              pill
              data-bulk-act="clear-all"
              ${bulkDeleting ? 'disabled' : ''}
            >
              ${c.clearSelectUnused}
            </yukilog-button>`
          : ''}
      </div>
      <div class="bulk-bar-right">
        <yukilog-button
          size="sm"
          tone="danger"
          pill
          data-bulk-act="delete"
          ${selectedCount === 0 || bulkDeleting ? 'disabled' : ''}
          ${bulkDeleting ? 'loading' : ''}
        >
          ${c.bulkDeleteUnused(selectedCount)}
        </yukilog-button>
      </div>
    `,
  );

  bar.querySelector('[data-bulk-act="toggle-page"]')?.addEventListener('click', () => {
    if (allPageSelected) {
      selectedUnused.clear();
    } else {
      for (const item of pageItems) selectedUnused.add(item.id);
    }
    onSelectionUpdated();
  });

  bar.querySelector('[data-bulk-act="clear-all"]')?.addEventListener('click', () => {
    selectedUnused.clear();
    onSelectionUpdated();
  });

  bar.querySelector('[data-bulk-act="delete"]')?.addEventListener('click', () => {
    onRequestBulkDelete();
  });
}

export function renderCategoryBar(catHost, { catOpts, category, onSelectCategory }) {
  if (!catHost) return;
  renderInto(
    catHost,
    html`
      <div class="cat-bar" role="group">
        ${catOpts.map(
          (opt) => html`
            <button
              class="cat-pill ${category === opt.key ? 'is-active' : ''} ${opt.key === 'unused' ? 'is-unused' : ''} ${opt.key === 'used' ? 'is-used' : ''} ${opt.key === 'local_draft' ? 'is-local-draft' : ''} ${opt.key === 'similar' ? 'is-similar' : ''} ${opt.key === 'confirmed' ? 'is-confirmed' : ''}"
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
      onSelectCategory(btn.dataset.cat || 'all');
    });
  }
}

export function renderMediaCard(item, galleryIdx, { category, selectedUnused, freshIds }) {
  const c = ADMIN_COPY.media;
  const mime = String(item.media_type || '');
  const isVideo = mime.startsWith('video/');
  const isAudio = mime.startsWith('audio/');
  const isGif = mime === 'image/gif';
  const hasVideoPoster = isVideo && Boolean(item.thumb_url || item.card_url);
  const mediaUrl = resolveMediaUrl(item);
  const src = item.thumb_url || item.card_url || mediaUrl;
  const extraUsageCount = Math.max(0, (item._usages?.length || 1) - 1);
  const isUnused = item._primaryCategory === 'unused';
  const isLocalDraft = item._primaryCategory === 'local_draft';
  const isUnusedBulkMode = category === 'unused';
  const isSelected = isUnusedBulkMode && selectedUnused.has(item.id);
  const isFresh = freshIds.has(item.id);
  const usageTip = item._refs?.length ? item._refs.join(' · ') : '';
  const isConfirmedView = category === 'confirmed' && item._confirmedGroup > 0;
  const audioFormat = isAudio ? resolveAudioFormatLabel(item) : '';
  const aspect = isAudio ? null : resolveAspectHint(item.width, item.height);
  const thumbClass = isAudio
    ? 'is-audio'
    : isVideo
      ? hasVideoPoster
        ? 'is-video-poster'
        : 'is-video'
      : '';

  return html`
    <article
      class="media-card ${isFresh ? 'is-fresh' : ''} ${isSelected ? 'is-selected' : ''} ${isConfirmedView ? 'is-confirmed-group' : ''}"
      data-media-id="${item.id}"
    >
      <div
        class="thumb-box ${thumbClass}"
        ${isAudio
          ? html`data-audio-id="${item.id}"`
          : isVideo
            ? hasVideoPoster
              ? html`data-video-id="${item.id}"`
              : ''
            : html`data-gallery-idx="${galleryIdx}"`}
      >
        ${isAudio
          ? html`
              <div class="audio-thumb-frame kind-fallback is-audio">
                <span class="audio-thumb-disc" aria-hidden="true">
                  <yukilog-icon name="music" size="28"></yukilog-icon>
                </span>
                <span class="audio-thumb-ext">${audioFormat}</span>
              </div>
            `
          : isVideo
            ? hasVideoPoster
              ? html`
                  <img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">
                  <span class="video-play-chip" aria-hidden="true">▶</span>
                `
              : html`<video class="thumb" src="${mediaUrl}" muted controls preload="metadata"></video>`
            : html`<img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">`}

        ${isUnusedBulkMode
          ? html`
              <div class="card-select-wrap" data-select-stop>
                <yukilog-checkbox
                  data-select-id="${item.id}"
                  ${isSelected ? 'checked' : ''}
                ></yukilog-checkbox>
              </div>
            `
          : html`
              <span
                class="usage-pill ${isUnused ? 'is-unused' : isLocalDraft ? 'is-local-draft' : ''}"
                ${usageTip ? html`data-tip="${usageTip}" data-tip-pos="bottom"` : ''}
              >
                ${item._primaryLabel}${extraUsageCount ? ` +${extraUsageCount}` : ''}
              </span>
            `}

        <div class="corner-tags">
          ${item._bestSimilarity
            ? html`<yukilog-badge
                class="similar-pill"
                tone="warn"
                size="xs"
                variant="solid"
                clickable
                data-review-similar="${item.id}"
                data-tip="${c.similarBadgeTip}"
                data-tip-pos="bottom"
              >${c.similarBadge(item._bestSimilarity)}</yukilog-badge>`
            : ''}
          ${item._confirmedGroup
            ? html`<yukilog-badge
                class="group-pill"
                tone="primary"
                size="xs"
                variant="solid"
                clickable
                data-review-confirmed="${item.id}"
                data-tip="${c.confirmedGroupTip}"
                data-tip-pos="bottom"
              >${c.confirmedGroupBadge(item._confirmedGroup)}</yukilog-badge>`
            : ''}
          ${isAudio ? html`<span class="audio-pill">${c.audioBadge}</span>` : ''}
          ${isVideo ? html`<span class="video-pill">${c.videoBadge}</span>` : ''}
          ${isGif ? html`<span class="gif-pill">${c.gifBadge}</span>` : ''}
          ${item.origin === 'fetched'
            ? html`<span class="origin-pill">${c.originFetched}</span>`
            : ''}
        </div>
      </div>

      <div class="card-meta">
        <div class="card-name-row">
          <div class="card-name-wrap" data-tip="${item.original_name}">
            <div class="card-name">${item.original_name}</div>
          </div>
          <yukilog-button
            class="card-rename-btn"
            size="xs"
            icon
            tone="ghost"
            data-rename-id="${item.id}"
            data-tip="${c.renameTip}"
            aria-label="${c.renameTip}"
          >
            <yukilog-icon name="edit" size="12"></yukilog-icon>
          </yukilog-button>
        </div>
        <div class="card-sub">
          <span class="card-sub-text">
            ${isAudio
              ? `${audioFormat} · ${formatBytes(item.byte_size)}`
              : `${item.width && item.height ? `${item.width}×${item.height} · ` : ''}${formatBytes(item.byte_size)}`}
          </span>
          ${aspect ? html`<span class="ratio-chip is-${aspect.key}">${aspect.label}</span>` : ''}
        </div>
        <div class="card-ops">
          <yukilog-button
            class="card-op-btn"
            size="xs"
            tone="secondary"
            full
            data-copy-url="${mediaUrl}"
            data-tip="${c.copyUrl}"
          >
            <yukilog-icon name="link" size="11"></yukilog-icon>
            <span>${c.copyUrlShort}</span>
          </yukilog-button>
          <yukilog-button
            class="card-op-btn"
            size="xs"
            tone="ghost"
            full
            data-copy-ly="${item.id}"
            data-tip="${c.copyMarkup}"
          >
            <yukilog-icon name="copy" size="11"></yukilog-icon>
            <span>${c.copyMarkupShort}</span>
          </yukilog-button>
          <yukilog-button
            class="icon-del-btn"
            size="xs"
            icon
            tone="ghost"
            data-del-id="${item.id}"
            data-tip="${COMMON_COPY.actions.delete}"
            aria-label="${COMMON_COPY.actions.delete}"
          >
            <yukilog-icon name="trash" size="14"></yukilog-icon>
          </yukilog-button>
        </div>
      </div>
    </article>
  `;
}

export function bindMediaGridEvents(
  bodyHost,
  {
    pageItems,
    classified,
    gallery,
    category,
    selectedUnused,
    onCheckboxChange,
    onOpenVideo,
    onOpenAudio,
    onReviewSimilar,
    onReviewConfirmed,
    onSwitchConfirmedCategory,
    onRenameItem,
    onDeleteItem,
  },
) {
  const c = ADMIN_COPY.media;
  const byId = new Map(pageItems.map((item) => [item.id, item]));
  const allById = new Map(classified.map((item) => [item.id, item]));

  for (const wrap of bodyHost.querySelectorAll('[data-select-stop]')) {
    wrap.addEventListener('click', (e) => e.stopPropagation());
  }

  for (const box of bodyHost.querySelectorAll('yukilog-checkbox[data-select-id]')) {
    box.addEventListener('change', (e) => {
      e.stopPropagation();
      const id = box.dataset.selectId;
      if (!id) return;
      const checked = Boolean(e.detail?.checked);
      if (checked) selectedUnused.add(id);
      else selectedUnused.delete(id);
      box.closest('.media-card')?.classList.toggle('is-selected', checked);
      onCheckboxChange();
    });
  }

  for (const box of bodyHost.querySelectorAll('[data-gallery-idx]')) {
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-review-similar], [data-review-confirmed], [data-select-stop]')) return;
      openImageViewer(gallery, Number(box.dataset.galleryIdx) || 0);
    });
  }

  for (const box of bodyHost.querySelectorAll('[data-video-id]')) {
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-review-similar], [data-review-confirmed], [data-select-stop]')) return;
      const item = byId.get(box.dataset.videoId);
      if (item) onOpenVideo(item);
    });
  }

  for (const box of bodyHost.querySelectorAll('[data-audio-id]')) {
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-review-similar], [data-review-confirmed], [data-select-stop]')) return;
      const item = byId.get(box.dataset.audioId);
      if (item) onOpenAudio(item);
    });
  }

  for (const pill of bodyHost.querySelectorAll('[data-review-similar]')) {
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = allById.get(pill.dataset.reviewSimilar);
      const topPeer = item?._similarPeers?.[0];
      const peerItem = topPeer ? allById.get(topPeer.id) : null;
      if (item && peerItem) {
        onReviewSimilar(item, peerItem, topPeer.similarity);
      }
    });
  }

  for (const pill of bodyHost.querySelectorAll('[data-review-confirmed]')) {
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      if (category !== 'confirmed') {
        onSwitchConfirmedCategory();
        return;
      }
      const item = allById.get(pill.dataset.reviewConfirmed);
      const peerId = item?._confirmedPeers?.[0];
      const peerItem = peerId ? allById.get(peerId) : null;
      if (item && peerItem) {
        onReviewConfirmed(item, peerItem, item._confirmedGroup);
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

  for (const btn of bodyHost.querySelectorAll('[data-rename-id]')) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = byId.get(btn.dataset.renameId);
      if (item) onRenameItem?.(item);
    });
  }

  for (const btn of bodyHost.querySelectorAll('[data-del-id]')) {
    btn.addEventListener('click', () => {
      const item = byId.get(btn.dataset.delId);
      if (item) onDeleteItem(item);
    });
  }
}

export async function openDeleteMediaModal(item, selectedUnused) {
  if (!item) return;
  const c = ADMIN_COPY.media;
  const refLinks = collectMediaRefLinks(item, adminStore);
  const fallbackLinks = !refLinks.length && item._refs?.length
    ? item._refs.map((label) => ({ label, href: '' }))
    : [];
  const links = refLinks.length ? refLinks : fallbackLinks;
  const inUse = links.length > 0 || Boolean(item._isUsed);

  const confirmed = await confirmModal({
    title: c.deleteTitle,
    message: inUse ? c.inUseTitle : c.deleteConfirm(item.original_name),
    detail: inUse ? c.inUseHint : '',
    links: inUse ? links : [],
    confirmText: COMMON_COPY.actions.delete,
    cancelText: COMMON_COPY.actions.cancel,
    tone: 'danger',
    confirmDisabled: inUse,
  });

  if (inUse || !confirmed) return;

  await adminStore.runQuiet(async () => {
    await adminApi.deleteMedia(item.id);
    selectedUnused?.delete(item.id);
    adminStore.removeMedia(item.id);
  }, COMMON_COPY.status.deleted);
}

export function stopPreviewMedia(root) {
  if (!root) return;
  for (const el of root.$$('#media-video-body video, #media-video-body audio')) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  root.$('#media-video-body')?.replaceChildren();
}

export function openVideoPreviewModal(root, item) {
  const modal = root?.$('#media-video-modal');
  const body = root?.$('#media-video-body');
  if (!modal || !body || !item) return;
  stopPreviewMedia(root);
  modal.heading = item.original_name || ADMIN_COPY.media.videoPreviewTitle;
  const poster = item.card_url || item.thumb_url || '';
  const mediaUrl = resolveMediaUrl(item);
  renderInto(
    body,
    html`
      <video
        class="video-preview-player"
        src="${mediaUrl}"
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

export function openAudioPreviewModal(root, item) {
  const modal = root?.$('#media-video-modal');
  const body = root?.$('#media-video-body');
  if (!modal || !body || !item) return;
  stopPreviewMedia(root);
  const mediaUrl = resolveMediaUrl(item);
  const audioFormat = resolveAudioFormatLabel(item);
  modal.heading = ADMIN_COPY.media.audioPreviewTitle;
  renderInto(
    body,
    html`
      <div class="audio-preview-shell">
        <div class="audio-preview-head">
          <span class="audio-preview-disc" aria-hidden="true">
            <yukilog-icon name="music" size="28"></yukilog-icon>
          </span>
          <div class="audio-preview-meta">
            <div class="audio-preview-name">${item.original_name || ADMIN_COPY.media.audioBadge}</div>
            <div class="audio-preview-sub">${audioFormat} · ${formatBytes(item.byte_size)}</div>
          </div>
        </div>
        <audio
          class="audio-preview-player"
          src="${mediaUrl}"
          controls
          autoplay
          preload="metadata"
        ></audio>
      </div>
    `,
  );
  modal.open = true;
}

export async function executeBulkDeleteUnused({ selectedUnused, onStart, onDone }) {
  if (!selectedUnused.size) return;
  const c = ADMIN_COPY.media;
  const ids = [...selectedUnused];

  const confirmed = await confirmModal({
    title: c.bulkDeleteTitle,
    message: c.bulkDeleteConfirm(ids.length),
    confirmText: COMMON_COPY.actions.delete,
    cancelText: COMMON_COPY.actions.cancel,
    tone: 'danger',
  });
  if (!confirmed) return;

  onStart?.();
  const releaseLock = adminStore.holdLocalMutation('media');
  let ok = 0;
  let fail = 0;
  const deletedIds = new Set();

  try {
    let cursor = 0;
    const runWorker = async () => {
      while (cursor < ids.length) {
        const id = ids[cursor++];
        try {
          await adminApi.deleteMedia(id);
          ok += 1;
          deletedIds.add(id);
          selectedUnused.delete(id);
        } catch {
          fail += 1;
        }
      }
    };

    const workerCount = Math.min(BULK_DELETE_CONCURRENCY, ids.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    if (deletedIds.size > 0) {
      try {
        const refreshed = await adminApi.listMedia();
        adminStore.setMedia(refreshed);
      } catch {
        for (const id of deletedIds) adminStore.removeMedia(id);
      }
      void adminStore.refreshOverviewQuiet();
    }

    const msg = c.bulkDeletedToast(ok, fail);
    if (fail > 0 && ok === 0) toast.error(msg);
    else if (fail > 0) toast.info(msg);
    else toast.success(msg);
  } finally {
    releaseLock();
    onDone?.();
  }
}
