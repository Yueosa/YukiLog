/**
 * 系列编辑页 · 可视化章节与篇目大纲模块：
 * - 章节增删改、篇目上下移、跨章归属转移与移出系列；
 * - 章卷目录 / 无章纯篇双形态自适应渲染与原位零丢焦编辑；
 * - HTML5 / 指针交互守卫拖拽排序（章排序、章内重排、跨章及未分章拖放）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';

const DND_INTERACTIVE_SEL = 'input, textarea, button, a, yukilog-select, yukilog-input, yukilog-button';

function renderGrip(tip) {
  return html`
    <span class="drag-handle" data-tip="${tip}" aria-label="${tip}">
      <i aria-hidden="true"></i><i aria-hidden="true"></i>
      <i aria-hidden="true"></i><i aria-hidden="true"></i>
      <i aria-hidden="true"></i><i aria-hidden="true"></i>
    </span>
  `;
}

export function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function collectOrderedMemberIds(groups, unassignedIds) {
  const ordered = [];
  const seen = new Set();
  for (const g of groups) {
    for (const aid of g.articleIds) {
      if (!seen.has(aid)) {
        seen.add(aid);
        ordered.push(aid);
      }
    }
  }
  for (const aid of unassignedIds) {
    if (!seen.has(aid)) {
      seen.add(aid);
      ordered.push(aid);
    }
  }
  return ordered;
}

export function createChapterGroup(groups) {
  const c = ADMIN_COPY.series;
  const newId = generateUuid();
  const nextGroups = [
    ...groups,
    {
      id: newId,
      title: c.newChapterDefaultTitle(groups.length + 1),
      articleIds: [],
    },
  ];
  return { groups: nextGroups, newId };
}

export function moveChapterByDelta(groups, index, delta) {
  const next = index + delta;
  if (next < 0 || next >= groups.length) return null;
  const list = [...groups];
  [list[index], list[next]] = [list[next], list[index]];
  return list;
}

export function repositionChapter(groups, sourceGroupId, targetGroupId, position = 'after') {
  if (!sourceGroupId || !targetGroupId || sourceGroupId === targetGroupId) return null;
  const source = groups.find((g) => g.id === sourceGroupId);
  if (!source) return null;
  const rest = groups.filter((g) => g.id !== sourceGroupId);
  const idx = rest.findIndex((g) => g.id === targetGroupId);
  if (idx < 0) return null;
  rest.splice(position === 'before' ? idx : idx + 1, 0, source);
  return rest;
}

export function dissolveChapterGroup(groups, unassignedIds, groupId) {
  const target = groups.find((g) => g.id === groupId);
  if (!target) return null;
  let nextUnassigned = unassignedIds;
  if (target.articleIds.length) {
    const merged = [...unassignedIds];
    for (const aid of target.articleIds) {
      if (!merged.includes(aid)) merged.push(aid);
    }
    nextUnassigned = merged;
  }
  return {
    groups: groups.filter((g) => g.id !== groupId),
    unassignedIds: nextUnassigned,
  };
}

export function moveArticleByDelta(groups, unassignedIds, groupId, index, delta) {
  if (groupId) {
    const g = groups.find((item) => item.id === groupId);
    if (!g) return null;
    const next = index + delta;
    if (next < 0 || next >= g.articleIds.length) return null;
    const arr = [...g.articleIds];
    [arr[index], arr[next]] = [arr[next], arr[index]];
    g.articleIds = arr;
    return { groups, unassignedIds };
  }
  const next = index + delta;
  if (next < 0 || next >= unassignedIds.length) return null;
  const arr = [...unassignedIds];
  [arr[index], arr[next]] = [arr[next], arr[index]];
  return { groups, unassignedIds: arr };
}

export function repositionArticle(groups, unassignedIds, articleId, targetGroupId, targetArticleId = null, position = 'after') {
  if (!articleId) return null;
  if (targetArticleId && targetArticleId === articleId) return null;

  for (const g of groups) {
    g.articleIds = g.articleIds.filter((id) => id !== articleId);
  }
  let nextUnassigned = unassignedIds.filter((id) => id !== articleId);

  const targetGroup = targetGroupId ? groups.find((g) => g.id === targetGroupId) : null;
  const list = targetGroup ? [...targetGroup.articleIds] : [...nextUnassigned];

  if (targetArticleId) {
    const idx = list.indexOf(targetArticleId);
    if (idx >= 0) {
      list.splice(position === 'before' ? idx : idx + 1, 0, articleId);
    } else {
      list.push(articleId);
    }
  } else {
    list.push(articleId);
  }

  if (targetGroup) targetGroup.articleIds = list;
  else nextUnassigned = list;

  return { groups, unassignedIds: nextUnassigned };
}

export function transferArticleGroup(groups, unassignedIds, articleId, targetGroupId) {
  for (const g of groups) {
    g.articleIds = g.articleIds.filter((id) => id !== articleId);
  }
  let nextUnassigned = unassignedIds.filter((id) => id !== articleId);

  if (targetGroupId) {
    const target = groups.find((g) => g.id === targetGroupId);
    if (target) target.articleIds = [...target.articleIds, articleId];
    else nextUnassigned = [...nextUnassigned, articleId];
  } else {
    nextUnassigned = [...nextUnassigned, articleId];
  }
  return { groups, unassignedIds: nextUnassigned };
}

export function removeArticleFromOutline(groups, unassignedIds, articleId) {
  for (const g of groups) {
    g.articleIds = g.articleIds.filter((id) => id !== articleId);
  }
  return {
    groups,
    unassignedIds: unassignedIds.filter((id) => id !== articleId),
  };
}

function renderArticleRow(articleId, index, total, groupId, artMap, hasChapters, seriesTitles) {
  const c = ADMIN_COPY.series;
  const art = artMap.get(articleId);
  const title = art?.title || articleId;
  const isPublished = art?.status === 'published';
  const shortTitle = seriesTitles.get(articleId) ?? (art?.series_title || '');
  const badgeText = groupId ? c.sectionBadge(index + 1) : `#${String(index + 1).padStart(2, '0')}`;

  return html`
    <div class="sec-row" draggable="true" data-article-id="${articleId}" data-group-id="${groupId || ''}">
      ${renderGrip(c.dragArticleTip)}
      <span class="sec-badge ${groupId ? 'is-section' : 'is-flat'}">${badgeText}</span>

      <div class="sec-main">
        <div class="sec-top">
          <span class="sec-dot ${isPublished ? 'is-pub' : 'is-draft'}" aria-hidden="true"></span>
          <a class="sec-title" draggable="false" href="#/articles/${articleId}">${title}</a>
          <a
            class="sec-edit-link"
            draggable="false"
            href="#/articles/${articleId}"
            data-tip="${c.editArticleTip}"
            aria-label="${c.editArticleTip}"
          ><yukilog-icon name="arrow-up-right" size="13"></yukilog-icon></a>
        </div>
        <input
          class="sec-short-input"
          type="text"
          maxlength="120"
          placeholder="${c.seriesTitlePlaceholder}"
          value="${shortTitle}"
          data-short-for="${articleId}"
        >
      </div>

      <div class="sec-ops">
        ${hasChapters
          ? html`<yukilog-select
              class="sec-move-select"
              align="right"
              data-transfer-article="${articleId}"
              value="${groupId || ''}"
            ></yukilog-select>`
          : ''}
        <button
          class="mini-btn"
          type="button"
          data-sec-move="${articleId}"
          data-group-id="${groupId || ''}"
          data-idx="${index}"
          data-dir="-1"
          ${index === 0 ? 'disabled' : ''}
          aria-label="${COMMON_COPY.order.moveUp}"
        >↑</button>
        <button
          class="mini-btn"
          type="button"
          data-sec-move="${articleId}"
          data-group-id="${groupId || ''}"
          data-idx="${index}"
          data-dir="1"
          ${index === total - 1 ? 'disabled' : ''}
          aria-label="${COMMON_COPY.order.moveDown}"
        >↓</button>
        <button
          class="mini-btn is-danger"
          type="button"
          data-sec-remove="${articleId}"
          data-tip="${c.removeFromSeries}"
          aria-label="${c.removeFromSeries}"
        >
          <yukilog-icon name="close" size="13"></yukilog-icon>
        </button>
      </div>
    </div>
  `;
}

function clearDropIndicators(host) {
  if (!host) return;
  for (const el of host.querySelectorAll('.is-drag-over, .is-drop-before, .is-drop-after')) {
    el.classList.remove('is-drag-over', 'is-drop-before', 'is-drop-after');
  }
}

function clearDragState(host, dragStateRef) {
  dragStateRef.current = null;
  if (!host) return;
  host.querySelector('.outline-stack')?.classList.remove('is-dragging-article');
  for (const el of host.querySelectorAll('.is-dragging')) {
    el.classList.remove('is-dragging');
  }
  clearDropIndicators(host);
}

function bindOutlineDnd(host, dragStateRef, { onMoveChapterTo, onMoveArticleTo }) {
  const stack = host.querySelector('.outline-stack');
  const bindInteractiveGuard = (el) => {
    el.addEventListener('pointerdown', (e) => {
      if (e.target?.closest?.(DND_INTERACTIVE_SEL)) {
        el.setAttribute('draggable', 'false');
        const restore = () => el.setAttribute('draggable', 'true');
        window.addEventListener('pointerup', restore, { once: true });
        window.addEventListener('pointercancel', restore, { once: true });
      } else {
        el.setAttribute('draggable', 'true');
      }
    });
  };

  stack?.addEventListener('dragleave', (e) => {
    if (!stack.contains(e.relatedTarget)) {
      clearDropIndicators(host);
    }
  });

  // 分章头部拖动手柄 + 卡片落点
  for (const head of host.querySelectorAll('[data-chapter-drag]')) {
    bindInteractiveGuard(head);
    head.addEventListener('dragstart', (e) => {
      if (head.getAttribute('draggable') === 'false' || e.target?.closest?.(DND_INTERACTIVE_SEL)) {
        e.preventDefault();
        return;
      }
      const groupId = head.dataset.chapterDrag || '';
      const card = head.closest('[data-chapter-card]');
      if (!groupId || !card) return;
      dragStateRef.current = { kind: 'chapter', groupId };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `chapter:${groupId}`);
      if (typeof e.dataTransfer.setDragImage === 'function') {
        e.dataTransfer.setDragImage(card, 28, 24);
      }
      requestAnimationFrame(() => card.classList.add('is-dragging'));
    });
    head.addEventListener('dragend', () => clearDragState(host, dragStateRef));
  }

  for (const card of host.querySelectorAll('[data-chapter-card]')) {
    card.addEventListener('dragover', (e) => {
      const state = dragStateRef.current;
      if (!state) return;
      const targetGroupId = card.dataset.chapterCard || '';
      if (state.kind === 'chapter') {
        if (!targetGroupId || targetGroupId === state.groupId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rect = card.getBoundingClientRect();
        const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        clearDropIndicators(host);
        card.classList.add('is-drag-over', pos === 'before' ? 'is-drop-before' : 'is-drop-after');
        return;
      }
      if (state.kind === 'article') {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        clearDropIndicators(host);
        card.classList.add('is-drag-over');
      }
    });

    card.addEventListener('drop', (e) => {
      const state = dragStateRef.current;
      if (!state) return;
      const targetGroupId = card.dataset.chapterCard || '';
      if (state.kind === 'chapter') {
        e.preventDefault();
        const rect = card.getBoundingClientRect();
        const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        clearDragState(host, dragStateRef);
        if (targetGroupId && targetGroupId !== state.groupId) {
          onMoveChapterTo(state.groupId, targetGroupId, pos);
        }
        return;
      }
      if (state.kind === 'article') {
        e.preventDefault();
        clearDragState(host, dragStateRef);
        if (targetGroupId && (state.fromGroupId !== targetGroupId || !e.target?.closest?.('.chapter-head'))) {
          onMoveArticleTo(state.articleId, targetGroupId, null, 'after');
        }
      }
    });
  }

  // 文章行拖动与精确落点（章内重排、跨章移动、进出未分章）
  for (const row of host.querySelectorAll('.sec-row[data-article-id]')) {
    bindInteractiveGuard(row);
    row.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      if (row.getAttribute('draggable') === 'false' || e.target?.closest?.(DND_INTERACTIVE_SEL)) {
        e.preventDefault();
        return;
      }
      const articleId = row.dataset.articleId || '';
      const fromGroupId = row.dataset.groupId || '';
      if (!articleId) return;
      dragStateRef.current = { kind: 'article', articleId, fromGroupId };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `article:${articleId}`);
      requestAnimationFrame(() => {
        row.classList.add('is-dragging');
        if (fromGroupId) stack?.classList.add('is-dragging-article');
      });
    });

    row.addEventListener('dragend', () => clearDragState(host, dragStateRef));

    row.addEventListener('dragover', (e) => {
      const state = dragStateRef.current;
      if (state?.kind !== 'article') return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      const targetArticleId = row.dataset.articleId || '';
      if (!targetArticleId || targetArticleId === state.articleId) {
        clearDropIndicators(host);
        return;
      }
      const rect = row.getBoundingClientRect();
      const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      clearDropIndicators(host);
      row.classList.add('is-drag-over', pos === 'before' ? 'is-drop-before' : 'is-drop-after');
    });

    row.addEventListener('drop', (e) => {
      const state = dragStateRef.current;
      if (state?.kind !== 'article') return;
      e.preventDefault();
      e.stopPropagation();
      const targetArticleId = row.dataset.articleId || '';
      const targetGroupId = row.dataset.groupId || '';
      const rect = row.getBoundingClientRect();
      const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      clearDragState(host, dragStateRef);
      if (targetArticleId && targetArticleId !== state.articleId) {
        onMoveArticleTo(state.articleId, targetGroupId, targetArticleId, pos);
      }
    });
  }

  // 未分章区域落点（拖入未分章或未分章末尾）
  const unassignedCard = host.querySelector('[data-unassigned-card]');
  if (unassignedCard) {
    unassignedCard.addEventListener('dragover', (e) => {
      const state = dragStateRef.current;
      if (state?.kind !== 'article') return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      clearDropIndicators(host);
      unassignedCard.classList.add('is-drag-over');
    });

    unassignedCard.addEventListener('drop', (e) => {
      const state = dragStateRef.current;
      if (state?.kind !== 'article') return;
      e.preventDefault();
      clearDragState(host, dragStateRef);
      if (state.fromGroupId !== '' || !e.target?.closest?.('.unassigned-head')) {
        onMoveArticleTo(state.articleId, '', null, 'after');
      }
    });
  }
}

export function renderOutlineTree(
  host,
  {
    loadingOutline,
    groups,
    unassignedIds,
    seriesTitles,
    articles,
    dragStateRef,
    onAddChapter,
    onOpenPicker,
    onChapterTitleInput,
    onShortTitleInput,
    onMoveChapter,
    onMoveChapterTo,
    onDissolveChapter,
    onMoveArticle,
    onMoveArticleTo,
    onTransferArticle,
    onRemoveArticle,
  },
) {
  if (!host) return;
  const c = ADMIN_COPY.series;

  if (loadingOutline) {
    renderInto(host, html`<div class="outline-empty"><yukilog-skeleton lines="5" height="28"></yukilog-skeleton></div>`);
    return;
  }

  const totalArticles = collectOrderedMemberIds(groups, unassignedIds).length;
  if (!groups.length && !totalArticles) {
    renderInto(
      host,
      html`
        <div class="outline-empty">
          <yukilog-empty text="${c.emptyOutline}"></yukilog-empty>
          <div class="empty-actions">
            <yukilog-button size="sm" tone="secondary" pill data-empty-add-chapter>
              <yukilog-icon name="plus" size="14"></yukilog-icon>
              ${c.addChapterGroup}
            </yukilog-button>
            <yukilog-button size="sm" tone="ink" pill data-empty-add-article>
              <yukilog-icon name="plus" size="14"></yukilog-icon>
              ${c.addArticle}
            </yukilog-button>
          </div>
        </div>
      `,
    );
    host.querySelector('[data-empty-add-chapter]')?.addEventListener('click', () => onAddChapter());
    host.querySelector('[data-empty-add-article]')?.addEventListener('click', () => onOpenPicker(null));
    return;
  }

  const artMap = new Map(articles.map((a) => [a.id, a]));
  const hasChapters = groups.length > 0;

  renderInto(
    host,
    html`
      <div class="outline-stack">
        ${groups.map(
          (group, gIdx) => html`
            <section class="chapter-card" data-chapter-card="${group.id}">
              <header class="chapter-head" draggable="true" data-chapter-drag="${group.id}">
                ${renderGrip(c.dragChapterTip)}
                <span class="chapter-no">${String(gIdx + 1).padStart(2, '0')}</span>
                <input
                  class="chapter-title-input"
                  type="text"
                  maxlength="120"
                  placeholder="${c.chapterTitlePlaceholder}"
                  value="${group.title}"
                  data-group-id="${group.id}"
                >
                <span class="chapter-count">${c.chapterCount(group.articleIds.length)}</span>
                <div class="chapter-ops">
                  <button
                    class="mini-btn"
                    type="button"
                    data-add-to-group="${group.id}"
                    data-tip="${c.addToChapter}"
                    aria-label="${c.addToChapter}"
                  >
                    <yukilog-icon name="plus" size="13"></yukilog-icon>
                  </button>
                  <button
                    class="mini-btn"
                    type="button"
                    data-ch-move="${gIdx}"
                    data-dir="-1"
                    ${gIdx === 0 ? 'disabled' : ''}
                    aria-label="${c.chapterMoveUp}"
                  >↑</button>
                  <button
                    class="mini-btn"
                    type="button"
                    data-ch-move="${gIdx}"
                    data-dir="1"
                    ${gIdx === groups.length - 1 ? 'disabled' : ''}
                    aria-label="${c.chapterMoveDown}"
                  >↓</button>
                  <button
                    class="mini-btn is-danger"
                    type="button"
                    data-ch-dissolve="${group.id}"
                    data-tip="${c.dissolveChapterTip}"
                    aria-label="${c.dissolveChapter}"
                  >
                    <yukilog-icon name="trash" size="13"></yukilog-icon>
                  </button>
                </div>
              </header>

              <div class="section-list">
                ${group.articleIds.length
                  ? group.articleIds.map((aid, sIdx) =>
                      renderArticleRow(aid, sIdx, group.articleIds.length, group.id, artMap, hasChapters, seriesTitles),
                    )
                  : html`<div class="chapter-empty">${c.emptyChapter}</div>`}
              </div>
            </section>
          `,
        )}

        ${!hasChapters || unassignedIds.length
          ? html`
              <section class="unassigned-card" data-unassigned-card>
                <header class="unassigned-head">
                  <div class="unassigned-titles">
                    <h3>${c.unassignedArticles}</h3>
                    <span class="chapter-count">${c.chapterCount(unassignedIds.length)}</span>
                  </div>
                  <p class="unassigned-hint">${hasChapters ? c.unassignedMixedHint : c.unassignedFlatHint}</p>
                </header>
                <div class="section-list">
                  ${unassignedIds.map((aid, idx) =>
                    renderArticleRow(aid, idx, unassignedIds.length, '', artMap, hasChapters, seriesTitles),
                  )}
                </div>
              </section>
            `
          : html`
              <section class="unassigned-card is-empty-drop" data-unassigned-card>
                <header class="unassigned-head">
                  <div class="unassigned-titles">
                    <h3>${c.unassignedArticles}</h3>
                    <span class="chapter-count">${c.chapterCount(0)}</span>
                  </div>
                </header>
              </section>
            `}
      </div>
    `,
  );

  // 绑定章标题原位编辑（不触发重渲染，0 丢焦；失焦时同步转移下拉里的章名）
  for (const input of host.querySelectorAll('input.chapter-title-input')) {
    input.addEventListener('input', () => {
      onChapterTitleInput(input.dataset.groupId, input.value);
    });
    input.addEventListener('blur', () => {
      const nextOpts = [
        { value: '', label: c.moveToUnassigned },
        ...groups.map((g, i) => ({
          value: g.id,
          label: g.title.trim() || c.newChapterDefaultTitle(i + 1),
        })),
      ];
      for (const sel of host.querySelectorAll('yukilog-select[data-transfer-article]')) {
        sel.options = nextOpts;
      }
    });
  }

  // 绑定系列短标题原位编辑
  for (const input of host.querySelectorAll('input.sec-short-input')) {
    input.addEventListener('input', () => {
      onShortTitleInput(input.dataset.shortFor, input.value);
    });
  }

  // 绑定转移归属下拉选项
  const transferOptions = [
    { value: '', label: c.moveToUnassigned },
    ...groups.map((g, i) => ({
      value: g.id,
      label: g.title.trim() || c.newChapterDefaultTitle(i + 1),
    })),
  ];
  for (const sel of host.querySelectorAll('yukilog-select[data-transfer-article]')) {
    sel.options = transferOptions;
    sel.value = sel.getAttribute('value') || '';
    sel.addEventListener('change', (e) => {
      onTransferArticle(sel.dataset.transferArticle, e.detail?.value || '');
    });
  }

  // 绑定章操作
  for (const btn of host.querySelectorAll('[data-add-to-group]')) {
    btn.addEventListener('click', () => onOpenPicker(btn.dataset.addToGroup));
  }
  for (const btn of host.querySelectorAll('[data-ch-move]')) {
    btn.addEventListener('click', () => {
      onMoveChapter(Number(btn.dataset.chMove), Number(btn.dataset.dir));
    });
  }
  for (const btn of host.querySelectorAll('[data-ch-dissolve]')) {
    btn.addEventListener('click', () => onDissolveChapter(btn.dataset.chDissolve));
  }

  // 绑定文章排序与移出
  for (const btn of host.querySelectorAll('[data-sec-move]')) {
    btn.addEventListener('click', () => {
      onMoveArticle(
        btn.dataset.groupId || '',
        Number(btn.dataset.idx),
        Number(btn.dataset.dir),
      );
    });
  }
  for (const btn of host.querySelectorAll('[data-sec-remove]')) {
    btn.addEventListener('click', () => onRemoveArticle(btn.dataset.secRemove));
  }

  bindOutlineDnd(host, dragStateRef, { onMoveChapterTo, onMoveArticleTo });
}
