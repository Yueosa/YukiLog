/**
 * 系列编辑页 · 批量收录文章选择弹窗控制器：
 * - 持久化弹窗外壳 + 局部列表重绘，搜索输入零丢焦；
 * - 自动过滤已在本系列中的文章，提示已在其他系列中的文章，支持多选一次性加入指定章或未分章。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';

export function renderArticlePickerModal() {
  const c = ADMIN_COPY.series;
  return html`
    <yukilog-modal id="art-picker-modal" size="lg" heading="${c.pickerTitle}">
      <div class="art-picker-bar">
        <yukilog-input
          id="art-picker-search"
          placeholder="${c.pickerSearchPlaceholder}"
        ></yukilog-input>
      </div>
      <div id="art-picker-list"></div>
      <div slot="footer" class="modal-ops">
        <yukilog-button tone="ghost" pill data-act="close-art-picker">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button id="art-picker-confirm" tone="ink" pill disabled>${c.pickerConfirm(0)}</yukilog-button>
      </div>
    </yukilog-modal>
  `;
}

export function appendPickedArticles({ groups, unassignedIds, seriesTitles, articles, picked, targetGroupId }) {
  const artMap = new Map(articles.map((a) => [a.id, a]));
  for (const aid of picked) {
    if (!seriesTitles.has(aid)) {
      seriesTitles.set(aid, artMap.get(aid)?.series_title || '');
    }
  }
  if (targetGroupId) {
    const target = groups.find((g) => g.id === targetGroupId);
    if (target) {
      target.articleIds = [...target.articleIds, ...picked.filter((id) => !target.articleIds.includes(id))];
    }
    return { groups, unassignedIds };
  }
  return {
    groups,
    unassignedIds: [...unassignedIds, ...picked.filter((id) => !unassignedIds.includes(id))],
  };
}

export function createArticlePicker({ getDraftId, getMemberIds, getStore, onConfirm }) {
  let root = null;
  let targetGroupId = null;
  let query = '';
  let selected = new Set();

  const renderList = () => {
    if (!root) return;
    const host = root.$('#art-picker-list');
    const confirmBtn = root.$('#art-picker-confirm');
    if (!host) return;

    const store = getStore();
    const draftId = getDraftId();
    const c = ADMIN_COPY.series;
    const existingSet = new Set(getMemberIds());
    const seriesNameMap = new Map(store.series.map((s) => [s.id, s.name]));
    const catMap = new Map(store.categories.map((cat) => [cat.id, cat.name]));
    const q = query.trim().toLowerCase();

    const candidates = store.articles.filter((art) => {
      if (existingSet.has(art.id)) return false;
      if (q && !`${art.title} ${art.slug}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (confirmBtn) {
      confirmBtn.textContent = c.pickerConfirm(selected.size);
      if (selected.size) confirmBtn.removeAttribute('disabled');
      else confirmBtn.setAttribute('disabled', '');
    }

    if (!candidates.length) {
      renderInto(host, html`<yukilog-empty text="${c.pickerEmpty}"></yukilog-empty>`);
      return;
    }

    // 未被任何系列收录的文章优先排在最前，已属于其他系列的排在后面并标明将迁出原系列
    const unassigned = [];
    const inOtherSeries = [];
    for (const art of candidates) {
      if (art.series_id && art.series_id !== draftId) {
        inOtherSeries.push(art);
      } else {
        unassigned.push(art);
      }
    }
    const showGroupHeaders = unassigned.length > 0 && inOtherSeries.length > 0;

    const renderRow = (art, isOther) => {
      const checked = selected.has(art.id);
      const otherSeries = isOther ? seriesNameMap.get(art.series_id) || '' : '';
      return html`
        <button
          class="picker-row ${checked ? 'is-checked' : ''} ${isOther ? 'is-other-series' : ''}"
          type="button"
          data-pick-id="${art.id}"
        >
          <span class="pick-check ${checked ? 'is-checked' : ''}" aria-hidden="true">
            ${checked ? html`<yukilog-icon name="check" size="12"></yukilog-icon>` : ''}
          </span>
          <div class="pick-main">
            <div class="pick-title">${art.title}</div>
            <div class="pick-meta">
              <span>${catMap.get(art.category_id) || ADMIN_COPY.articles.uncategorized}</span>
              <span>/${art.slug}</span>
              ${otherSeries ? html`<span class="pick-warn">${c.pickerInOtherSeries(otherSeries)}</span>` : ''}
            </div>
          </div>
          <yukilog-badge tone="${art.status === 'published' ? 'success' : 'warn'}">
            ${COMMON_COPY.status[art.status] || art.status}
          </yukilog-badge>
        </button>
      `;
    };

    renderInto(
      host,
      html`
        <div class="picker-list">
          ${showGroupHeaders
            ? html`<div class="picker-group-head">${c.pickerUnassignedGroup(unassigned.length)}</div>`
            : ''}
          ${unassigned.map((art) => renderRow(art, false))}
          ${showGroupHeaders
            ? html`<div class="picker-group-head is-warn">${c.pickerOtherSeriesGroup(inOtherSeries.length)}</div>`
            : ''}
          ${inOtherSeries.map((art) => renderRow(art, true))}
        </div>
      `,
    );

    for (const row of host.querySelectorAll('[data-pick-id]')) {
      row.addEventListener('click', () => {
        const aid = row.dataset.pickId;
        if (!aid) return;
        if (selected.has(aid)) selected.delete(aid);
        else selected.add(aid);
        renderList();
      });
    }
  };

  const open = (groupId = null) => {
    targetGroupId = groupId;
    query = '';
    selected = new Set();
    const search = root?.$('#art-picker-search');
    if (search) search.value = '';
    renderList();
    const modal = root?.$('#art-picker-modal');
    if (modal) modal.open = true;
  };

  const close = () => {
    const modal = root?.$('#art-picker-modal');
    if (modal) modal.open = false;
  };

  const confirm = () => {
    const picked = [...selected];
    close();
    if (!picked.length) return;
    selected.clear();
    onConfirm(picked, targetGroupId);
  };

  const bind = (hostEl, signal) => {
    root = hostEl;
    root.$('#art-picker-search')?.addEventListener(
      'input',
      (e) => {
        query = e.detail?.value ?? '';
        renderList();
      },
      { signal },
    );
    root.$('[data-act="close-art-picker"]')?.addEventListener('click', () => close(), { signal });
    root.$('#art-picker-confirm')?.addEventListener('click', () => confirm(), { signal });
  };

  return { open, close, bind, render: renderList };
}
