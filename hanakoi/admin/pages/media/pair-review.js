/**
 * 媒体资产工作台 · 上传后相似图提醒与左右双图视觉查重人工裁决弹窗：
 * - 支持三种模式：上传后即时发现相似图（upload）、疑似重复分类复核（similar）、同图多版本分组管理（confirmed）；
 * - 支持双图点击直达灯箱高清缩放对比、删除新图复用旧图、标为非重复、确认同图归入分组及移出分组。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatBytes } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { openImageViewer } from '../../../shared/components/image-viewer.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import { describeMediaRefs } from '../../state/media-usage.js';

export function renderPairReviewModal() {
  const c = ADMIN_COPY.media;
  return html`
    <yukilog-modal id="media-similar-modal" size="md" heading="${c.similarModalTitle}">
      <div id="media-similar-body"></div>
      <yukilog-button slot="footer" id="pair-btn-1" tone="ghost"></yukilog-button>
      <yukilog-button slot="footer" id="pair-btn-2" tone="secondary"></yukilog-button>
      <yukilog-button slot="footer" id="pair-btn-3" tone="danger"></yukilog-button>
    </yukilog-modal>
  `;
}

export function createPairReviewController({ findClassifiedById, onReusedExisting, onConfirmedGroup }) {
  let root = null;
  let pendingSimilar = null;

  const configureFooterButtons = (specs) => {
    if (!root) return;
    const btns = [root.$('#pair-btn-1'), root.$('#pair-btn-2'), root.$('#pair-btn-3')];
    btns.forEach((btn, idx) => {
      if (!btn) return;
      const spec = specs[idx];
      if (!spec) {
        btn.classList.add('is-hidden');
        btn.dataset.pairAct = '';
        btn.removeAttribute('loading');
        return;
      }
      btn.classList.remove('is-hidden');
      btn.setAttribute('tone', spec.tone);
      btn.textContent = spec.label;
      btn.dataset.pairAct = spec.act;
      btn.removeAttribute('loading');
    });
  };

  const openPairReview = (leftItem, rightItem, { mode = 'similar', similarity = 0, groupNo = 0 } = {}) => {
    if (!root || !leftItem || !rightItem) return;
    pendingSimilar = { left: leftItem, right: rightItem, mode, groupNo };

    const host = root.$('#media-similar-body');
    const modal = root.$('#media-similar-modal');
    if (!host || !modal) return;
    const c = ADMIN_COPY.media;

    const classifiedLeft = findClassifiedById(leftItem.id) || leftItem;
    const classifiedRight = findClassifiedById(rightItem.id) || rightItem;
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

    modal.heading = title;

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
      configureFooterButtons([
        { act: 'close', tone: 'ghost', label: COMMON_COPY.actions.close },
        { act: 'clear', tone: 'danger', label: c.similarUngroup },
      ]);
    } else if (mode === 'upload') {
      configureFooterButtons([
        { act: 'ignore', tone: 'ghost', label: c.similarMarkNotDup },
        { act: 'confirm', tone: 'secondary', label: c.similarMarkConfirmed },
        { act: 'reuse', tone: 'danger', label: c.similarUseExisting },
      ]);
    } else {
      configureFooterButtons([
        { act: 'close', tone: 'ghost', label: COMMON_COPY.actions.close },
        { act: 'ignore', tone: 'secondary', label: c.similarMarkNotDup },
        { act: 'confirm', tone: 'ink', label: c.similarMarkConfirmed },
      ]);
    }

    const gallery = [
      { src: leftItem.url, alt: leftItem.original_name || '' },
      { src: rightItem.url, alt: rightItem.original_name || '' },
    ];
    host.querySelector('[data-sim-zoom="left"]')?.addEventListener('click', () => openImageViewer(gallery, 0));
    host.querySelector('[data-sim-zoom="right"]')?.addEventListener('click', () => openImageViewer(gallery, 1));

    modal.open = true;
  };

  const openSimilar = (uploadedItem, similarList) => {
    const best = Array.isArray(similarList) ? similarList[0] : null;
    if (!uploadedItem || !best) return;
    openPairReview(uploadedItem, best, {
      mode: 'upload',
      similarity: Number(best.similarity) || 0,
    });
  };

  const handleAction = async (action, triggerBtn) => {
    const pair = pendingSimilar;
    const modal = root?.$('#media-similar-modal');
    if (!pair || !action) return;
    if (action === 'close') {
      pendingSimilar = null;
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
          pendingSimilar = null;
          if (modal) modal.open = false;
          onReusedExisting(pair.right.id);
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
        pendingSimilar = null;
        if (modal) modal.open = false;
        adminStore.setMedia(refreshed);
        if (decision === 'confirmed') {
          onConfirmedGroup();
        }
      }, toastMsg);
    } finally {
      triggerBtn?.removeAttribute('loading');
    }
  };

  const bind = (hostEl, signal) => {
    root = hostEl;
    for (const id of ['#pair-btn-1', '#pair-btn-2', '#pair-btn-3']) {
      const btn = root.$(id);
      btn?.addEventListener(
        'click',
        () => void handleAction(btn.dataset.pairAct, btn),
        { signal },
      );
    }
  };

  return { openSimilar, openPairReview, handleAction, bind };
}
