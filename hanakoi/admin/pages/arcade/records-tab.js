/**
 * 游戏厅管理 Tab 2：榜单与游玩记录筛选、批量删除与服务端分页控制器（records-tab.js）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatDate } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import { fmtArcadeNumber } from './games-tab.js';

export const VALID_SCORE_SORTS = new Set(['newest', 'score_desc', 'oldest']);
const PAGE_SIZE = 15;

function parsePage(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function fmtDuration(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return '';
  const totalSec = Math.round(num / 1000);
  const c = ADMIN_COPY.arcade;
  if (totalSec < 60) return c.durationSec(totalSec);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return c.durationMinSec(m, s);
}

function fmtScoreMeta(item) {
  const m = item?.meta && typeof item.meta === 'object' ? item.meta : {};
  const c = ADMIN_COPY.arcade;
  if (item.game === '2048') {
    const tile = Number(m.maxTile || 0);
    const moves = Number(m.moves || 0);
    return tile || moves ? c.meta2048(tile || '-', fmtArcadeNumber(moves)) : '';
  }
  if (item.game === '2099') {
    const wave = Number(m.wave || 0);
    const kills = Number(m.kills || 0);
    const wName = c.weapons2099[m.weapon] || '';
    return wave || kills ? c.meta2099(wave || 1, fmtArcadeNumber(kills), wName) : '';
  }
  if (item.game === '1999') {
    if ('floor' in m || 'kills' in m) {
      const floor = Number(m.floor || 1);
      const kills = Number(m.kills || 0);
      return c.meta1999(floor, fmtArcadeNumber(kills), Boolean(m.cleared));
    }
    const lv = Number(m.level || 1);
    const killed = Number(m.killed ?? m.defeated ?? 0);
    return c.meta1999Legacy(lv, fmtArcadeNumber(killed), Boolean(m.cleared));
  }
  if (item.game === '2002') {
    return c.meta2002(Number(m.wpm || 0), Number(m.accuracy || 0), Number(m.wave || 1));
  }
  if (item.game === '2067') {
    return c.meta2067(
      fmtArcadeNumber(Number(m.maxDistance || 0)),
      fmtArcadeNumber(Number(m.sixCount || 0)),
      fmtArcadeNumber(Number(m.sevenCount || 0)),
    );
  }
  return '';
}

function rankTone(rank) {
  if (rank === 1) return 'warn';
  if (rank === 2) return 'primary';
  if (rank === 3) return 'secondary';
  return 'default';
}

export function renderRecordsPane(hidden) {
  const c = ADMIN_COPY.arcade;
  return html`
    <section class="arcade-scores-pane" id="pane-scores" ${hidden ? 'hidden' : ''}>
      <yukilog-filter-bar>
        <yukilog-input
          slot="start"
          class="scores-search"
          id="sc-search"
          size="sm"
          placeholder="${c.searchPlaceholder}"
        ></yukilog-input>
        <div class="scores-filters-left">
          <yukilog-select class="filter-select" id="sc-game" value="all"></yukilog-select>
          <yukilog-select class="filter-select" id="sc-variant" value="all"></yukilog-select>
          <yukilog-select class="filter-select" id="sc-sort" value="newest"></yukilog-select>
        </div>
        <div class="scores-filters-right" slot="end">
          <yukilog-button
            id="btn-sc-refresh"
            size="sm"
            tone="secondary"
            icon
            pill
            data-tip="${c.refreshBtn}"
            aria-label="${c.refreshBtn}"
          >
            <yukilog-icon name="refresh" size="14"></yukilog-icon>
          </yukilog-button>
          <yukilog-button
            id="btn-sc-reset"
            size="sm"
            tone="ghost"
            icon
            pill
            data-tip="${c.resetFilterTip}"
            aria-label="${c.resetFilterTip}"
          >
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </yukilog-button>
        </div>
      </yukilog-filter-bar>

      <div class="scores-batch-bar" id="sc-batch-bar" hidden>
        <label class="batch-select-all">
          <yukilog-checkbox id="sc-select-all"></yukilog-checkbox>
          <span>${c.selectAllLabel}</span>
        </label>
        <span class="batch-count" id="sc-selected-count"></span>
        <yukilog-button id="btn-sc-batch-del" size="xs" tone="danger" pill>
          <yukilog-icon name="trash" size="12"></yukilog-icon>
          <span>${c.batchDeleteBtn}</span>
        </yukilog-button>
      </div>

      <div class="scores-body" id="scores-list-host"></div>

      <footer class="scores-foot">
        <span class="scores-pager-info" id="scores-pager-info"></span>
        <div id="scores-pager-host"></div>
      </footer>
    </section>
  `;
}

export function createRecordsTabController({
  root,
  isConnected,
  getSignal,
  getOverview,
  onSyncHash,
  onReloadOverview,
}) {
  let filterGame = 'all';
  let filterVariant = 'all';
  let filterSort = 'newest';
  let filterQ = '';
  let page = 1;
  let loading = false;
  let error = false;
  let scoresData = null;
  let reqSeq = 0;
  const selectedIds = new Set();
  let searchTimer = 0;

  function hydrateFromQuery(params, defaults) {
    filterGame = params.get('game') || defaults.game;
    filterVariant = params.get('variant') || defaults.variant;
    const sort = params.get('sort') || defaults.sort;
    filterSort = VALID_SCORE_SORTS.has(sort) ? sort : defaults.sort;
    filterQ = params.get('q') || defaults.q;
    page = parsePage(params.get('page'));
  }

  function getQueryFields() {
    return { game: filterGame, variant: filterVariant, sort: filterSort, q: filterQ, page };
  }

  function getQuerySig() {
    return `${filterGame}|${filterVariant}|${filterSort}|${filterQ}|${page}`;
  }

  function syncFiltersUi() {
    const c = ADMIN_COPY.arcade;
    const games = getOverview()?.games || [];
    const gameSel = root.$('#sc-game');
    if (gameSel) {
      gameSel.options = [
        { value: 'all', label: c.filterAllGames },
        ...games.map((g) => ({ value: g.id, label: g.name })),
      ];
      gameSel.value = filterGame;
    }

    const varSel = root.$('#sc-variant');
    if (varSel) {
      const targetGame = games.find((g) => g.id === filterGame) || null;
      const opts = [{ value: 'all', label: c.filterAllVariants }];
      if (targetGame) {
        for (const v of targetGame.variants || []) {
          opts.push({ value: v.id, label: v.label || v.id });
        }
      }
      varSel.options = opts;
      if (!opts.some((o) => o.value === filterVariant)) filterVariant = 'all';
      varSel.value = filterVariant;
      if (opts.length <= 1) varSel.setAttribute('disabled', '');
      else varSel.removeAttribute('disabled');
    }

    const sortSel = root.$('#sc-sort');
    if (sortSel) sortSel.value = filterSort;

    const searchInp = root.$('#sc-search');
    if (searchInp && searchInp.value !== filterQ) searchInp.value = filterQ;
  }

  function syncBatchBar() {
    const bar = root.$('#sc-batch-bar');
    const countEl = root.$('#sc-selected-count');
    const selectAll = root.$('#sc-select-all');
    const items = scoresData?.items || [];
    const selected = selectedIds.size;

    if (bar) bar.hidden = selected === 0;
    if (countEl) countEl.textContent = ADMIN_COPY.arcade.selectedCount(selected);
    if (selectAll) {
      selectAll.checked = items.length > 0 && items.every((i) => selectedIds.has(i.id));
    }
  }

  async function load({ silent = false } = {}) {
    const seq = ++reqSeq;
    if (!silent) {
      loading = true;
      error = false;
      renderTable();
    }
    try {
      const data = await adminApi.listArcadeScores({
        game: filterGame,
        variant: filterVariant,
        q: filterQ,
        sort: filterSort,
        page,
        pageSize: PAGE_SIZE,
      });
      if (seq !== reqSeq || !isConnected()) return;
      scoresData = data;
      error = false;
      if (data.page && data.page !== page) page = data.page;
      const validIds = new Set((data.items || []).map((i) => i.id));
      for (const id of [...selectedIds]) {
        if (!validIds.has(id)) selectedIds.delete(id);
      }
    } catch {
      if (seq !== reqSeq || !isConnected()) return;
      if (!silent) error = true;
    } finally {
      if (seq === reqSeq && isConnected()) {
        loading = false;
        renderTable();
        syncBatchBar();
      }
    }
  }

  async function deleteSingle(item) {
    if (!item?.id) return;
    const c = ADMIN_COPY.arcade;
    const ok = await confirmModal({
      title: c.deleteOneTitle,
      message: c.deleteOneMsg(item.nickname, item.gameName, fmtArcadeNumber(item.score), item.scoreUnit),
      confirmText: c.deleteBtn,
      tone: 'danger',
    });
    if (!ok) return;

    adminStore.markLocal('arcade');
    try {
      await adminApi.deleteArcadeScore(item.id);
      selectedIds.delete(item.id);
      toast.success(c.deletedOneToast);
      await Promise.allSettled([load({ silent: true }), onReloadOverview?.()]);
    } catch (err) {
      toast.error(err?.message || c.loadFailed);
    }
  }

  async function batchDelete() {
    const ids = [...selectedIds];
    if (!ids.length) return;
    const c = ADMIN_COPY.arcade;
    const ok = await confirmModal({
      title: c.batchDeleteTitle(ids.length),
      message: c.batchDeleteMsg,
      confirmText: c.batchDeleteBtn,
      tone: 'danger',
    });
    if (!ok) return;

    adminStore.markLocal('arcade');
    try {
      const res = await adminApi.batchDeleteArcadeScores(ids);
      selectedIds.clear();
      toast.success(c.batchDeletedToast(res?.deleted ?? ids.length));
      await Promise.allSettled([load({ silent: true }), onReloadOverview?.()]);
    } catch (err) {
      toast.error(err?.message || c.loadFailed);
    }
  }

  function renderTable() {
    const host = root.$('#scores-list-host');
    const footHost = root.$('#scores-pager-host');
    const infoEl = root.$('#scores-pager-info');
    if (!host) return;
    const c = ADMIN_COPY.arcade;
    const signal = getSignal();

    if (loading && !scoresData) {
      renderInto(host, html`<yukilog-skeleton lines="6" height="52"></yukilog-skeleton>`);
      return;
    }
    if (error) {
      renderInto(
        host,
        html`
          <yukilog-empty text="${c.loadFailed}" variant="surface">
            <yukilog-button id="btn-retry-scores" size="sm" tone="primary" pill>
              <span>${c.retryBtn}</span>
            </yukilog-button>
          </yukilog-empty>
        `,
      );
      host.querySelector('#btn-retry-scores')?.addEventListener('click', () => void load(), { signal });
      return;
    }

    const items = scoresData?.items || [];
    const total = Number(scoresData?.total || 0);
    const totalPages = Math.max(1, Number(scoresData?.totalPages || 1));

    if (infoEl) infoEl.textContent = c.totalPagerInfo(fmtArcadeNumber(total), page, totalPages);

    if (!items.length) {
      renderInto(host, html`<yukilog-empty text="${c.emptyScores}" variant="surface"></yukilog-empty>`);
      footHost?.replaceChildren();
      return;
    }

    renderInto(
      host,
      html`
        <div class="score-list">
          ${items.map((item) => {
            const checked = selectedIds.has(item.id);
            const metaText = fmtScoreMeta(item);
            const durText = fmtDuration(item.durationMs);
            return html`
              <article class="score-row ${checked ? 'is-selected' : ''}">
                <div class="score-row-check">
                  <yukilog-checkbox
                    data-check-id="${item.id}"
                    ${checked ? 'checked' : ''}
                    aria-label="${item.nickname}"
                  ></yukilog-checkbox>
                </div>

                <div class="score-row-rank">
                  <yukilog-badge size="xs" tone="${rankTone(item.rank)}">#${item.rank}</yukilog-badge>
                </div>

                <div class="score-row-main">
                  <div class="score-row-top">
                    <strong class="score-nick">${item.nickname}</strong>
                    <yukilog-badge size="xs" tone="primary">${item.gameName}</yukilog-badge>
                    <yukilog-badge size="xs" tone="default">${item.variantLabel}</yukilog-badge>
                    ${item.ipHashShort ? html`<span class="score-ip">#${item.ipHashShort}</span>` : ''}
                  </div>
                  <div class="score-row-sub">
                    ${metaText ? html`<span>${metaText}</span>` : ''}
                    ${durText ? html`<span>${durText}</span>` : ''}
                    <span>${formatDate(item.createdAt, true)}</span>
                  </div>
                </div>

                <div class="score-row-value">
                  <strong class="score-num">${fmtArcadeNumber(item.score)}</strong>
                  <span class="score-unit">${item.scoreUnit}</span>
                </div>

                <div class="score-row-actions">
                  <yukilog-button
                    size="xs"
                    tone="ghost"
                    icon
                    pill
                    data-del-score="${item.id}"
                    data-tip="${c.deleteBtn}"
                    aria-label="${c.deleteBtn}"
                  >
                    <yukilog-icon name="trash" size="14"></yukilog-icon>
                  </yukilog-button>
                </div>
              </article>
            `;
          })}
        </div>
      `,
    );

    const opts = { signal };
    for (const cb of host.querySelectorAll('[data-check-id]')) {
      cb.checked = selectedIds.has(cb.dataset.checkId);
      cb.addEventListener(
        'change',
        (event) => {
          const id = cb.dataset.checkId;
          const isChecked = Boolean(event.detail?.checked ?? cb.checked);
          if (isChecked) selectedIds.add(id);
          else selectedIds.delete(id);
          cb.closest('.score-row')?.classList.toggle('is-selected', isChecked);
          syncBatchBar();
        },
        opts,
      );
    }
    for (const btn of host.querySelectorAll('[data-del-score]')) {
      btn.addEventListener(
        'click',
        () => {
          const target = items.find((i) => i.id === btn.dataset.delScore);
          if (target) void deleteSingle(target);
        },
        opts,
      );
    }

    if (footHost) {
      if (totalPages > 1) {
        renderInto(
          footHost,
          html`<yukilog-pager page="${page}" total-pages="${totalPages}" scope="admin-arcade-scores"></yukilog-pager>`,
        );
        footHost.querySelector('yukilog-pager')?.addEventListener(
          'page-change',
          (event) => {
            const next = Number(event.detail?.page);
            if (next && next !== page) {
              page = next;
              selectedIds.clear();
              onSyncHash?.();
              void load();
            }
          },
          opts,
        );
      } else {
        footHost.replaceChildren();
      }
    }
  }

  function bind(signal) {
    const c = ADMIN_COPY.arcade;
    const opts = { signal };

    const sortSel = root.$('#sc-sort');
    if (sortSel) {
      sortSel.options = [
        { value: 'newest', label: c.sortNewest },
        { value: 'score_desc', label: c.sortScoreDesc },
        { value: 'oldest', label: c.sortOldest },
      ];
      sortSel.value = filterSort;
    }
    syncFiltersUi();

    root.$('#sc-game')?.addEventListener(
      'change',
      (e) => {
        filterGame = String(e.detail?.value || 'all');
        filterVariant = 'all';
        page = 1;
        selectedIds.clear();
        syncFiltersUi();
        onSyncHash?.();
        void load();
      },
      opts,
    );
    root.$('#sc-variant')?.addEventListener(
      'change',
      (e) => {
        filterVariant = String(e.detail?.value || 'all');
        page = 1;
        selectedIds.clear();
        onSyncHash?.();
        void load();
      },
      opts,
    );
    root.$('#sc-sort')?.addEventListener(
      'change',
      (e) => {
        const val = String(e.detail?.value || 'newest');
        filterSort = VALID_SCORE_SORTS.has(val) ? val : 'newest';
        page = 1;
        selectedIds.clear();
        onSyncHash?.();
        void load();
      },
      opts,
    );

    const searchInp = root.$('#sc-search');
    searchInp?.addEventListener(
      'input',
      (e) => {
        filterQ = String(e.detail?.value ?? searchInp.value ?? '');
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          page = 1;
          selectedIds.clear();
          onSyncHash?.();
          void load();
        }, 240);
      },
      opts,
    );

    root.$('#btn-sc-refresh')?.addEventListener('click', () => void load(), opts);
    root.$('#btn-sc-reset')?.addEventListener(
      'click',
      () => {
        filterGame = 'all';
        filterVariant = 'all';
        filterSort = 'newest';
        filterQ = '';
        page = 1;
        selectedIds.clear();
        syncFiltersUi();
        onSyncHash?.();
        void load();
      },
      opts,
    );

    const selectAll = root.$('#sc-select-all');
    selectAll?.addEventListener(
      'change',
      (e) => {
        const checked = Boolean(e.detail?.checked ?? selectAll.checked);
        const items = scoresData?.items || [];
        if (checked) {
          for (const item of items) selectedIds.add(item.id);
        } else {
          selectedIds.clear();
        }
        renderTable();
        syncBatchBar();
      },
      opts,
    );
    root.$('#btn-sc-batch-del')?.addEventListener('click', () => void batchDelete(), opts);

    if (scoresData) {
      renderTable();
      syncBatchBar();
    }
  }

  function handleKeyDown(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    for (const n of path) {
      const tag = n?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'YUKILOG-INPUT' || n?.isContentEditable) return;
    }
    const totalPages = scoresData?.totalPages || 1;
    if (totalPages <= 1) return;
    const next = event.key === 'ArrowLeft' ? page - 1 : page + 1;
    if (next >= 1 && next <= totalPages) {
      event.preventDefault();
      page = next;
      selectedIds.clear();
      onSyncHash?.();
      void load();
    }
  }

  return {
    get loaded() {
      return Boolean(scoresData);
    },
    hydrateFromQuery,
    getQueryFields,
    getQuerySig,
    clearSelection: () => selectedIds.clear(),
    applyJump(gameId = 'all', variant = 'all') {
      filterGame = gameId || 'all';
      filterVariant = variant || 'all';
      page = 1;
      selectedIds.clear();
      syncFiltersUi();
    },
    syncFiltersUi,
    load,
    bind,
    handleKeyDown,
    dispose() {
      clearTimeout(searchTimer);
      searchTimer = 0;
    },
  };
}
