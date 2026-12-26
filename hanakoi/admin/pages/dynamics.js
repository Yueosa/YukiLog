/**
 * 管理端动态列表页：<yukilog-admin-dynamics>
 * - 单栏紧凑控制条（搜索 / 状态分段 / 心情筛选 / 4 档时间排序 / 重置 / 发新动态），持久化不丢焦；
 * - 全分辨率自适应弹性展柜（按视口高度动态计算每页条数，3/2/1 列卡片 + 吸底分页，支持键盘 ←/→ 翻页）；
 * - 已发布卡片右上直达公开动态页（/dynamics/<短ID>），配图点击进全屏灯箱画廊，发布/撤回走单卡原地 DOM 更新。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import {
  DYNAMIC_SHARE_ITEMS,
  dynamicSharePath,
  handleDynamicShareAction,
} from '../../shared/core/dynamic-share.js';
import { animateStagger } from '../../shared/core/motion.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../components/dispatch-modal.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

const QUERY_DEFAULTS = Object.freeze({
  status: 'all',
  mood: '',
  sort: 'published_desc',
  q: '',
  page: 1,
});
const VALID_STATUS = new Set(['all', 'published', 'draft']);
const VALID_SORT = new Set(['published_desc', 'published_asc', 'updated_desc', 'created_desc']);

const sheet = await loadStyleSheet(new URL('./dynamics.css', import.meta.url));

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function tsOf(val) {
  if (!val) return 0;
  const t = Date.parse(val);
  return Number.isNaN(t) ? 0 : t;
}

/** 轻量剥离常见标记符号，让卡片摘要更清爽易读。 */
function cleanExcerpt(raw) {
  return String(raw || '')
    .replace(/!\[([^\]]*)\]\([^)]+\)(\{[^}]*\})?/g, ` ${COMMON_COPY.mediaToken.imagePlaceholder} `)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^[#>*\-\s]+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export class YukilogAdminDynamics extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #status = 'all'; // all | published | draft
  #mood = '';
  #sort = 'published_desc'; // published_desc | published_asc | updated_desc | created_desc
  #query = '';
  #page = 1;
  #pageSize = 9;
  #pageFit = null;
  #fitReady = false;
  #pinnedPage = 0;
  #totalPages = 1;
  #pendingDelete = null;

  #applyParams(params, { pinPage = false } = {}) {
    const rawStatus = params.get('status') || '';
    const nextStatus = VALID_STATUS.has(rawStatus) ? rawStatus : QUERY_DEFAULTS.status;
    const nextMood = params.get('mood') || QUERY_DEFAULTS.mood;
    const rawSort = params.get('sort') || '';
    const nextSort = VALID_SORT.has(rawSort) ? rawSort : QUERY_DEFAULTS.sort;
    const nextQuery = params.get('q') || QUERY_DEFAULTS.q;
    const nextPage = parsePageParam(params.get('page'));

    const changed =
      nextStatus !== this.#status ||
      nextMood !== this.#mood ||
      nextSort !== this.#sort ||
      nextQuery !== this.#query ||
      nextPage !== this.#page;

    this.#status = nextStatus;
    this.#mood = nextMood;
    this.#sort = nextSort;
    this.#query = nextQuery;
    this.#page = nextPage;
    this.#pinnedPage = pinPage && nextPage > 1 ? nextPage : 0;
    return changed;
  }

  #syncHash() {
    writeHashParams(
      '#/dynamics',
      {
        status: this.#status,
        mood: this.#mood,
        sort: this.#sort,
        q: this.#query,
        page: this.#page,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const changed = this.#applyParams(params);
    if (!changed || !this.#mounted) return;
    this.#syncControls();
    this.#renderContent(0, true);
  }

  onConnect() {
    this.#applyParams(readHashParams(), { pinPage: true });

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity' || kind === 'dispatches-changed') return;
        if (!this.#mounted) {
          this.requestRender();
          return;
        }
        if (kind === 'dynamic-patch') {
          this.#handleDynamicPatch(event.detail.dynamic);
          return;
        }
        this.#syncControls();
        this.#renderContent(0, false);
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (this.$('#dyn-delete-modal')?.open) return;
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
  }

  #goPage(next) {
    this.#pinnedPage = 0;
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#syncHash();
    this.#renderContent(dir, true);
  }

  #matchesFilters(item) {
    if (this.#status === 'published' && item.status !== 'published') return false;
    if (this.#status === 'draft' && item.status !== 'draft') return false;
    if (this.#mood && (item.mood || '') !== this.#mood) return false;
    const q = this.#query.trim().toLowerCase();
    if (q && !`${item.content_markdown || ''} ${item.mood || ''}`.toLowerCase().includes(q)) return false;
    return true;
  }

  #hasActiveFilters() {
    return Boolean(
      this.#query.trim() ||
        this.#status !== 'all' ||
        this.#mood ||
        this.#sort !== 'published_desc',
    );
  }

  #filteredSorted() {
    const list = adminStore.dynamics.filter((item) => this.#matchesFilters(item));
    const sorted = [...list];
    switch (this.#sort) {
      case 'published_asc':
        sorted.sort((a, b) => (tsOf(a.published_at) || tsOf(a.created_at)) - (tsOf(b.published_at) || tsOf(b.created_at)));
        break;
      case 'updated_desc':
        sorted.sort((a, b) => tsOf(b.updated_at) - tsOf(a.updated_at));
        break;
      case 'created_desc':
        sorted.sort((a, b) => tsOf(b.created_at) - tsOf(a.created_at));
        break;
      case 'published_desc':
      default:
        sorted.sort((a, b) => (tsOf(b.published_at) || tsOf(b.created_at)) - (tsOf(a.published_at) || tsOf(a.created_at)));
        break;
    }
    return sorted;
  }

  #timeBadge(item) {
    const c = ADMIN_COPY.dynamics;
    if (this.#sort === 'updated_desc') {
      return {
        short: `${c.updatedLabel} ${formatDate(item.updated_at)}`,
        full: c.timeAt(c.updatedLabel, formatDate(item.updated_at, { withTime: true })),
      };
    }
    if (this.#sort === 'created_desc') {
      return {
        short: `${c.createdLabel} ${formatDate(item.created_at)}`,
        full: c.timeAt(c.createdLabel, formatDate(item.created_at, { withTime: true })),
      };
    }
    return item.published_at
      ? {
          short: formatDate(item.published_at),
          full: c.timeAt(c.publishedLabel, formatDate(item.published_at, { withTime: true })),
        }
      : {
          short: c.draftUnpublished,
          full: c.timeAt(c.updatedLabel, formatDate(item.updated_at, { withTime: true })),
        };
  }

  #handleDynamicPatch(item) {
    this.#syncControls();
    const card = this.$(`article.dyn-card[data-dyn-id="${item.id}"]`);
    if (card && this.#matchesFilters(item)) {
      this.#patchCardDom(card, item);
      return;
    }
    this.#renderContent(0, false);
  }

  #renderStatusPill(item) {
    const isPub = item.status === 'published';
    return html`
      <span class="status-pill ${isPub ? 'is-pub' : 'is-draft'}">
        <span class="status-dot" aria-hidden="true"></span>
        <span>${COMMON_COPY.status[item.status] || item.status}</span>
      </span>
    `;
  }

  #renderCardPublicLink(item) {
    if (item.status !== 'published') return '';
    const c = ADMIN_COPY.dynamics;
    return html`<a
      class="card-public-link"
      href="${dynamicSharePath(item)}"
      target="_blank"
      rel="noopener"
      data-tip="${c.viewPublic}"
      data-tip-pos="bottom"
      aria-label="${c.viewPublic}"
    ><yukilog-icon name="arrow-up-right" size="13"></yukilog-icon></a>`;
  }

  #renderCardOps(item) {
    const c = ADMIN_COPY.dynamics;
    const isPub = item.status === 'published';
    return html`
      <yukilog-button size="sm" tone="secondary" data-edit="${item.id}">
        ${COMMON_COPY.actions.edit}
      </yukilog-button>
      <div class="card-ops-right">
        ${isPub
          ? html`
              <yukilog-action-menu
                variant="ghost"
                align="right"
                icon="share"
                label="${COMMON_COPY.share.button}"
                aria-label="${COMMON_COPY.share.ariaLabel}"
                data-share="${item.id}"
              ></yukilog-action-menu>
              <yukilog-button
                size="sm"
                tone="ghost"
                icon
                data-push="${item.id}"
                data-tip="${ADMIN_COPY.dispatch.triggerTip}"
                aria-label="${ADMIN_COPY.dispatch.triggerBtnLong}"
              >
                <yukilog-icon name="bell" size="14"></yukilog-icon>
              </yukilog-button>
              <yukilog-button size="sm" tone="ghost" data-withdraw="${item.id}">${c.withdraw}</yukilog-button>
            `
          : html`<yukilog-button size="sm" tone="primary" data-publish="${item.id}">${c.publish}</yukilog-button>`}
        <button
          class="icon-del-btn"
          type="button"
          data-del="${item.id}"
          data-tip="${COMMON_COPY.actions.delete}"
          aria-label="${COMMON_COPY.actions.delete}"
        >
          <yukilog-icon name="trash" size="14"></yukilog-icon>
        </button>
      </div>
    `;
  }

  #patchCardDom(card, item) {
    card.classList.toggle('is-draft', item.status !== 'published');

    const statusHost = card.querySelector('.card-status-slot');
    if (statusHost) renderInto(statusHost, this.#renderStatusPill(item));

    const pubHost = card.querySelector('.card-public-slot');
    if (pubHost) renderInto(pubHost, this.#renderCardPublicLink(item));

    const timeEl = card.querySelector('.card-time');
    if (timeEl) {
      const info = this.#timeBadge(item);
      timeEl.textContent = info.short;
      timeEl.setAttribute('data-tip', info.full);
    }

    const opsHost = card.querySelector('.card-ops');
    if (opsHost) {
      renderInto(opsHost, this.#renderCardOps(item));
      this.#bindOpsEvents(opsHost);
    }
  }

  #syncControls() {
    const c = ADMIN_COPY.dynamics;
    const all = adminStore.dynamics;

    const seg = this.$('#dyn-status');
    if (seg) {
      const pubCount = all.filter((d) => d.status === 'published').length;
      seg.options = [
        { value: 'all', label: c.filterAll, count: all.length },
        { value: 'published', label: c.filterPublished, count: pubCount },
        { value: 'draft', label: c.filterDraft, count: all.length - pubCount },
      ];
      seg.value = this.#status;
    }

    const moodCounts = new Map();
    for (const d of all) {
      if (d.mood) moodCounts.set(d.mood, (moodCounts.get(d.mood) || 0) + 1);
    }
    const moodSel = this.$('#dyn-mood');
    if (moodSel) {
      moodSel.options = [
        { value: '', label: c.filterMoodAll, meta: String(all.length) },
        ...[...moodCounts.entries()].map(([mood, count]) => ({
          value: mood,
          label: mood,
          meta: String(count),
        })),
      ];
      moodSel.value = this.#mood;
    }

    const sortSel = this.$('#dyn-sort');
    if (sortSel) {
      sortSel.options = [
        { value: 'published_desc', label: c.sortPublishedDesc },
        { value: 'published_asc', label: c.sortPublishedAsc },
        { value: 'updated_desc', label: c.sortUpdatedDesc },
        { value: 'created_desc', label: c.sortCreatedDesc },
      ];
      sortSel.value = this.#sort;
    }

    const search = this.$('#dyn-search');
    if (search && search.value !== this.#query) search.value = this.#query;

    const resetBtn = this.$('#dyn-reset');
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());
  }

  #openDeleteModal(id) {
    this.#pendingDelete = id;
    const modal = this.$('#dyn-delete-modal');
    if (modal) modal.open = true;
  }

  #bindOpsEvents(scope) {
    const c = ADMIN_COPY.dynamics;

    for (const el of scope.querySelectorAll('[data-edit]')) {
      el.addEventListener('click', () => navigateHash(`#/dynamics/${el.dataset.edit}`));
    }

    for (const el of scope.querySelectorAll('[data-publish]')) {
      el.addEventListener('click', () => {
        el.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const updated = await adminApi.publishDynamic(el.dataset.publish);
            adminStore.patchDynamic(updated);
          }, c.publishedToast)
          .catch(() => el.removeAttribute('loading'));
      });
    }

    for (const el of scope.querySelectorAll('[data-withdraw]')) {
      el.addEventListener('click', () => {
        el.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const updated = await adminApi.withdrawDynamic(el.dataset.withdraw);
            adminStore.patchDynamic(updated);
          }, c.withdrawnToast)
          .catch(() => el.removeAttribute('loading'));
      });
    }

    for (const el of scope.querySelectorAll('[data-push]')) {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = el.dataset.push;
        if (!id) return;
        openDispatchModal({ targetType: 'dynamic', targetId: id });
      });
    }

    for (const el of scope.querySelectorAll('[data-del]')) {
      el.addEventListener('click', () => this.#openDeleteModal(el.dataset.del));
    }

    for (const menu of scope.querySelectorAll('yukilog-action-menu[data-share]')) {
      menu.items = DYNAMIC_SHARE_ITEMS;
      menu.addEventListener('select', async (e) => {
        const item = adminStore.dynamics.find((d) => d.id === menu.dataset.share);
        if (!item) return;
        menu.setAttribute('busy', '');
        try {
          await handleDynamicShareAction(e.detail?.id, {
            dynamic: item,
            site: adminStore.publicSite || adminStore.settings || {},
            resolveHtml: async () => (await adminApi.previewMarkup(item.content_markdown)).html,
            onToast: (msg, kind) =>
              kind === 'success'
                ? toast.success(msg)
                : kind === 'error'
                  ? toast.error(msg)
                  : toast.info(msg),
          });
        } finally {
          menu.removeAttribute('busy');
        }
      });
    }
  }

  #renderContent(direction = 0, animate = true) {
    const gridHost = this.$('#dyn-grid-host');
    const footHost = this.$('#dyn-foot-host');
    if (!gridHost || !footHost) return;

    const c = ADMIN_COPY.dynamics;
    const filtered = this.#filteredSorted();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.#pageSize));
    this.#totalPages = totalPages;
    const prevPage = this.#page;
    if (this.#page > totalPages) this.#page = totalPages;
    if (this.#fitReady && !this.#pinnedPage && this.#page !== prevPage) {
      this.#syncHash();
    }

    const resetBtn = this.$('#dyn-reset');
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());

    if (!total) {
      renderInto(
        gridHost,
        html`
          <yukilog-empty
            class="stage-empty"
            variant="surface"
            text="${this.#hasActiveFilters() ? c.emptyFiltered : COMMON_COPY.status.empty}"
          >
            ${this.#hasActiveFilters()
              ? html`<yukilog-button size="sm" pill data-act="empty-reset">${c.resetFilters}</yukilog-button>`
              : html`<yukilog-button tone="ink" size="sm" pill data-act="empty-new">
                  <yukilog-icon name="plus" size="14"></yukilog-icon>
                  ${c.newDynamic}
                </yukilog-button>`}
          </yukilog-empty>
        `,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      gridHost.querySelector('[data-act="empty-reset"]')?.addEventListener('click', () => this.#resetFilters());
      gridHost.querySelector('[data-act="empty-new"]')?.addEventListener('click', () => navigateHash('#/dynamics/new'));
      return;
    }

    const start = (this.#page - 1) * this.#pageSize;
    const pageItems = filtered.slice(start, start + this.#pageSize);
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const byId = new Map(pageItems.map((d) => [d.id, d]));

    renderInto(
      gridHost,
      html`
        <div class="card-grid">
          ${pageItems.map((item) => {
            const timeInfo = this.#timeBadge(item);
            const mediaList = item.media || [];
            const shownMedia = mediaList.slice(0, 4);
            const extraCount = Math.max(0, mediaList.length - shownMedia.length);
            const isPub = item.status === 'published';

            return html`
              <article class="dyn-card ${isPub ? '' : 'is-draft'}" data-dyn-id="${item.id}">
                <header class="card-head">
                  <div class="card-head-left">
                    <span class="card-status-slot">${this.#renderStatusPill(item)}</span>
                    ${item.mood
                      ? html`<button
                          class="mood-pill ${this.#mood === item.mood ? 'is-active' : ''}"
                          type="button"
                          data-filter-mood="${item.mood}"
                        >${item.mood}</button>`
                      : ''}
                  </div>
                  <div class="card-head-right">
                    <span class="card-time" data-tip="${timeInfo.full}" data-tip-pos="bottom">${timeInfo.short}</span>
                    <span class="card-public-slot">${this.#renderCardPublicLink(item)}</span>
                  </div>
                </header>

                <div class="card-body" data-edit="${item.id}">
                  <p class="card-excerpt">${cleanExcerpt(item.content_markdown)}</p>
                </div>

                <div class="card-media-strip ${mediaList.length ? '' : 'is-empty'}">
                  ${mediaList.length
                    ? html`<div class="thumb-row">
                        ${shownMedia.map((m, idx) => {
                          const full = mediaMap.get(m.id);
                          const src = full?.thumb_url || full?.card_url || m.url;
                          const isLastWithMore = extraCount > 0 && idx === shownMedia.length - 1;
                          return html`
                            <button
                              class="thumb-btn"
                              type="button"
                              data-dyn-zoom="${item.id}"
                              data-zoom-idx="${idx}"
                              aria-label="${c.zoomThumbAria}"
                            >
                              <img src="${src}" alt="${m.original_name || ''}" loading="lazy">
                              ${isLastWithMore ? html`<span class="thumb-more">+${extraCount}</span>` : ''}
                            </button>
                          `;
                        })}
                      </div>`
                    : html`<span class="no-media-dot">${c.textOnlyBadge}</span>`}
                </div>

                <footer class="card-foot">
                  <div class="card-ops">${this.#renderCardOps(item)}</div>
                </footer>
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.resultSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-dynamics" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    for (const body of gridHost.querySelectorAll('.card-body[data-edit]')) {
      body.addEventListener('click', () => navigateHash(`#/dynamics/${body.dataset.edit}`));
    }

    for (const btn of gridHost.querySelectorAll('[data-filter-mood]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.filterMood || '';
        this.#pinnedPage = 0;
        this.#mood = this.#mood === next ? '' : next;
        this.#page = 1;
        this.#syncHash();
        this.#syncControls();
        this.#renderContent(0, true);
      });
    }

    for (const btn of gridHost.querySelectorAll('[data-dyn-zoom]')) {
      btn.addEventListener('click', () => {
        const item = byId.get(btn.dataset.dynZoom);
        if (!item?.media?.length) return;
        const gallery = item.media.map((m) => ({ src: m.url, alt: m.original_name || '' }));
        openImageViewer(gallery, Number(btn.dataset.zoomIdx) || 0);
      });
    }

    for (const ops of gridHost.querySelectorAll('.card-ops')) {
      this.#bindOpsEvents(ops);
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(gridHost.querySelectorAll('.dyn-card'), { direction, stagger: 20, distance: 12, duration: 240 });
    }
  }

  #resetFilters() {
    this.#pinnedPage = 0;
    this.#query = '';
    this.#status = 'all';
    this.#mood = '';
    this.#sort = 'published_desc';
    this.#page = 1;
    this.#syncHash();
    this.#syncControls();
    this.#renderContent(0, true);
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.dynamics;

    return html`
      <section class="toolbar-row">
        <yukilog-input
          class="ctrl-search"
          id="dyn-search"
          placeholder="${c.searchPlaceholder}"
          value="${this.#query}"
        ></yukilog-input>

        <yukilog-segmented
          class="ctrl-status"
          id="dyn-status"
          value="${this.#status}"
          memory-key="admin:dynamics-status"
        ></yukilog-segmented>

        <div class="ctrl-selects">
          <yukilog-select id="dyn-mood" placeholder="${c.filterMoodAll}"></yukilog-select>
          <yukilog-select id="dyn-sort" placeholder="${c.sortPublishedDesc}"></yukilog-select>
        </div>

        <div class="ctrl-right">
          <button
            class="reset-icon-btn is-hidden"
            id="dyn-reset"
            type="button"
            data-tip="${c.resetFilters}"
            data-tip-pos="bottom"
            aria-label="${c.resetFilters}"
          >
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </button>
          <yukilog-button tone="ink" pill data-act="new">
            <yukilog-icon name="plus" size="14"></yukilog-icon>
            ${c.newDynamic}
          </yukilog-button>
        </div>
      </section>

      <div class="stage-host" id="dyn-grid-host"></div>
      <footer class="showcase-foot" id="dyn-foot-host"></footer>

      <yukilog-modal id="dyn-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg">${c.deleteConfirm}</p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncControls();

    this.#fitReady = false;
    this.#pageFit = observePageFit(
      this.$('#dyn-grid-host'),
      {
        getColumns: () => {
          const w = window.innerWidth;
          return w >= 1040 ? 3 : w >= 640 ? 2 : 1;
        },
        rowHeight: 236,
        rowGap: 14,
        footReserve: 80,
        minRows: 2,
        min: 4,
        max: 24,
        fallback: 9,
        signal: this.signal,
      },
      (nextSize) => {
        if (nextSize === this.#pageSize) return;
        if (!this.#fitReady) {
          this.#pageSize = nextSize;
          return;
        }
        if (this.#pinnedPage > 0) {
          this.#pageSize = nextSize;
          this.#page = this.#pinnedPage;
          this.#pinnedPage = 0;
        } else {
          const anchor = (this.#page - 1) * this.#pageSize;
          this.#pageSize = nextSize;
          this.#page = Math.floor(anchor / nextSize) + 1;
          this.#syncHash();
        }
        this.#renderContent(0, false);
      },
    );
    this.#pageFit.measure();
    this.#fitReady = true;
    requestAnimationFrame(() => {
      this.#pinnedPage = 0;
    });
    this.#renderContent(0, true);

    this.$('#dyn-search')?.addEventListener(
      'input',
      (e) => {
        this.#pinnedPage = 0;
        this.#query = e.detail?.value ?? '';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, false);
      },
      { signal: this.signal },
    );

    this.$('#dyn-status')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#status = e.detail?.value || 'all';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#dyn-mood')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#mood = e.detail?.value || '';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#dyn-sort')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#sort = e.detail?.value || 'published_desc';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#dyn-reset')?.addEventListener('click', () => this.#resetFilters(), { signal: this.signal });
    this.$('[data-act="new"]')?.addEventListener('click', () => navigateHash('#/dynamics/new'), { signal: this.signal });

    const modal = this.$('#dyn-delete-modal');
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
        const id = this.#pendingDelete;
        this.#pendingDelete = null;
        if (modal) modal.open = false;
        if (!id) return;
        void adminStore.runQuiet(async () => {
          await adminApi.deleteDynamic(id);
          adminStore.removeDynamic(id);
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-dynamics', YukilogAdminDynamics);
