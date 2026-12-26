/**
 * 管理端评论审核页：<yukilog-admin-comments>
 * - 左栏：自动汇总全站「有评论的文章与动态」索引（含评论数、待审提醒与一键直达公开页评论区 ↗）；
 * - 右栏：单栏控制条（搜索 / 状态分段 / 来源类型 / 时间排序 / 重置）+ 分页评论流 + 共享 <yukilog-pager>（键盘 ←/→）；
 * - 支持一键跳转至公开文章 `#comments` 或公开动态 `#dynamic-<id>` 评论区，审核操作走单卡原地无重绘更新。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import {
  bindAvatarFallbacks,
  buildCommentAvatarChain,
  hostOfUrl,
  renderAvatarImg,
} from '../../shared/core/avatar.js';
import {
  bindCommentImageLightboxes,
  renderCommentImagesHtml,
} from '../../shared/core/comment-media.js';
import { dynamicSharePath } from '../../shared/core/dynamic-share.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { paletteFor } from '../../shared/components/cover.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { adminApi } from '../api/client.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

const QUERY_DEFAULTS = Object.freeze({
  status: 'all',
  kind: 'all',
  target: '',
  sort: 'newest',
  q: '',
  page: 1,
});
const VALID_STATUS = new Set(['all', 'pending', 'visible', 'hidden']);
const VALID_KIND = new Set(['all', 'article', 'dynamic']);
const VALID_SORT = new Set(['newest', 'oldest']);

const sheet = await loadStyleSheet(new URL('./comments.css', import.meta.url));
const commentMediaSheet = await loadStyleSheet(
  new URL('../../shared/components/comment-media.css', import.meta.url),
);

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function tsOf(val) {
  if (!val) return 0;
  const t = Date.parse(val);
  return Number.isNaN(t) ? 0 : t;
}

function cleanSnippet(raw) {
  return String(raw || '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, COMMON_COPY.mediaToken.imagePlaceholder)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 34);
}

export class YukilogAdminComments extends YukilogElement {
  static styles = [sheet, commentMediaSheet];

  #mounted = false;
  #status = 'all'; // all | pending | visible | hidden
  #kind = 'all'; // all | article | dynamic
  #targetKey = ''; // '' | 'article:<id>' | 'dynamic:<id>'
  #sort = 'newest'; // newest | oldest
  #query = '';
  #page = 1;
  #pageSize = 6;
  #pageFit = null;
  #fitReady = false;
  #pinnedPage = 0;
  #totalPages = 1;
  #pendingDeleteId = null;

  #applyParams(params, { pinPage = false } = {}) {
    const rawStatus = params.get('status') || '';
    const nextStatus = VALID_STATUS.has(rawStatus) ? rawStatus : QUERY_DEFAULTS.status;
    const rawKind = params.get('kind') || '';
    const nextKind = VALID_KIND.has(rawKind) ? rawKind : QUERY_DEFAULTS.kind;
    const nextTarget = params.get('target') || QUERY_DEFAULTS.target;
    const rawSort = params.get('sort') || '';
    const nextSort = VALID_SORT.has(rawSort) ? rawSort : QUERY_DEFAULTS.sort;
    const nextQuery = params.get('q') || QUERY_DEFAULTS.q;
    const nextPage = parsePageParam(params.get('page'));

    const changed =
      nextStatus !== this.#status ||
      nextKind !== this.#kind ||
      nextTarget !== this.#targetKey ||
      nextSort !== this.#sort ||
      nextQuery !== this.#query ||
      nextPage !== this.#page;

    this.#status = nextStatus;
    this.#kind = nextKind;
    this.#targetKey = nextTarget;
    this.#sort = nextSort;
    this.#query = nextQuery;
    this.#page = nextPage;
    this.#pinnedPage = pinPage && nextPage > 1 ? nextPage : 0;
    return changed;
  }

  #syncHash() {
    writeHashParams(
      '#/comments',
      {
        status: this.#status,
        kind: this.#kind,
        target: this.#targetKey,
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
    this.#renderTargets();
    this.#renderList(0, true);
  }

  onConnect() {
    this.#applyParams(readHashParams(), { pinPage: true });

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview') return;
        if (kind === 'identity') {
          if (this.#mounted) this.#renderList(0, false);
          return;
        }
        if (!this.#mounted) {
          this.requestRender();
          return;
        }
        if (kind === 'comment-patch') {
          this.#handleCommentPatch(event.detail.comment);
          return;
        }
        this.#syncControls();
        this.#renderTargets();
        this.#renderList(0, false);
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (this.$('#cm-delete-modal')?.open) return;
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
    this.#renderList(dir, true);
  }

  #buildLookups() {
    const artMap = new Map(adminStore.articles.map((a) => [a.id, a]));
    const dynMap = new Map(adminStore.dynamics.map((d) => [d.id, d]));
    const cmMap = new Map(adminStore.comments.map((c) => [c.id, c]));
    return { artMap, dynMap, cmMap };
  }

  #resolveTarget(item, artMap, dynMap) {
    const c = ADMIN_COPY.comments;
    if (item.article_id) {
      const art = artMap.get(item.article_id);
      return {
        key: `article:${item.article_id}`,
        kind: 'article',
        label: art ? art.title : c.deletedTarget,
        publicHref: art?.status === 'published' && art.slug
          ? `/articles/${encodeURIComponent(art.slug)}#comments`
          : '',
      };
    }
    if (item.dynamic_id) {
      const dyn = dynMap.get(item.dynamic_id);
      return {
        key: `dynamic:${item.dynamic_id}`,
        kind: 'dynamic',
        label: dyn ? (cleanSnippet(dyn.content_markdown) || c.tagDynamic) : c.deletedTarget,
        publicHref: dyn?.status === 'published'
          ? dynamicSharePath(dyn)
          : '',
      };
    }
    return { key: 'unknown', kind: 'dynamic', label: c.deletedTarget, publicHref: '' };
  }

  #matchesFilters(item, artMap, dynMap) {
    if (this.#status !== 'all' && item.status !== this.#status) return false;
    if (this.#kind === 'article' && !item.article_id) return false;
    if (this.#kind === 'dynamic' && !item.dynamic_id) return false;
    const target = this.#resolveTarget(item, artMap, dynMap);
    if (this.#targetKey && target.key !== this.#targetKey) return false;
    const q = this.#query.trim().toLowerCase();
    if (q) {
      const hay = `${item.content || ''} ${item.display_name || ''} ${item.email || ''} ${item.website || ''} ${target.label}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  #hasActiveFilters() {
    return Boolean(
      this.#query.trim() ||
        this.#status !== 'all' ||
        this.#kind !== 'all' ||
        this.#targetKey ||
        this.#sort !== 'newest',
    );
  }

  #filteredSorted(artMap, dynMap) {
    const list = adminStore.comments.filter((item) => this.#matchesFilters(item, artMap, dynMap));
    const sorted = [...list];
    sorted.sort((a, b) =>
      this.#sort === 'oldest'
        ? tsOf(a.created_at) - tsOf(b.created_at)
        : tsOf(b.created_at) - tsOf(a.created_at),
    );
    return sorted;
  }

  #handleCommentPatch(item) {
    const { artMap, dynMap } = this.#buildLookups();
    this.#syncControls();
    this.#renderTargets();
    const card = this.$(`article.cm-card[data-cm-id="${item.id}"]`);
    if (card && this.#matchesFilters(item, artMap, dynMap)) {
      this.#patchCardDom(card, item);
      return;
    }
    this.#renderList(0, false);
  }

  #renderStatusBadge(item) {
    const cls = item.status === 'visible' ? 'is-pub' : item.status === 'pending' ? 'is-warn' : 'is-muted';
    return html`<span class="cm-badge ${cls}">${COMMON_COPY.status[item.status] || item.status}</span>`;
  }

  #renderCardOps(item) {
    const c = ADMIN_COPY.comments;
    return html`
      ${item.status !== 'visible'
        ? html`<yukilog-button size="sm" tone="primary" data-status="${item.id}" data-next="visible">${c.approve}</yukilog-button>`
        : ''}
      ${item.status !== 'hidden'
        ? html`<yukilog-button size="sm" tone="ghost" data-status="${item.id}" data-next="hidden">${c.hide}</yukilog-button>`
        : ''}
      <button
        class="icon-del-btn"
        type="button"
        data-del="${item.id}"
        data-tip="${COMMON_COPY.actions.delete}"
        aria-label="${COMMON_COPY.actions.delete}"
      >
        <yukilog-icon name="trash" size="14"></yukilog-icon>
      </button>
    `;
  }

  #patchCardDom(card, item) {
    card.classList.toggle('is-pending', item.status === 'pending');
    card.classList.toggle('is-hidden-cm', item.status === 'hidden');

    const statusHost = card.querySelector('.cm-status-slot');
    if (statusHost) renderInto(statusHost, this.#renderStatusBadge(item));

    const opsHost = card.querySelector('.cm-ops');
    if (opsHost) {
      renderInto(opsHost, this.#renderCardOps(item));
      this.#bindOpsEvents(opsHost);
    }
  }

  #syncControls() {
    const c = ADMIN_COPY.comments;
    const all = adminStore.comments;

    const seg = this.$('#cm-status');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.filterAll, count: all.length },
        { value: 'pending', label: c.filterPending, count: all.filter((x) => x.status === 'pending').length },
        { value: 'visible', label: c.filterVisible, count: all.filter((x) => x.status === 'visible').length },
        { value: 'hidden', label: c.filterHidden, count: all.filter((x) => x.status === 'hidden').length },
      ];
      seg.value = this.#status;
    }

    const kindSel = this.$('#cm-kind');
    if (kindSel) {
      kindSel.options = [
        { value: 'all', label: c.kindAll, meta: String(all.length) },
        { value: 'article', label: c.kindArticle, meta: String(all.filter((x) => Boolean(x.article_id)).length) },
        { value: 'dynamic', label: c.kindDynamic, meta: String(all.filter((x) => Boolean(x.dynamic_id)).length) },
      ];
      kindSel.value = this.#kind;
    }

    const sortSel = this.$('#cm-sort');
    if (sortSel) {
      sortSel.options = [
        { value: 'newest', label: c.sortNewest },
        { value: 'oldest', label: c.sortOldest },
      ];
      sortSel.value = this.#sort;
    }

    const search = this.$('#cm-search');
    if (search && search.value !== this.#query) search.value = this.#query;

    const resetBtn = this.$('#cm-reset');
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());
  }

  #renderTargets() {
    const host = this.$('#targets-list');
    const countBadge = this.$('#targets-total');
    if (!host) return;

    const c = ADMIN_COPY.comments;
    const { artMap, dynMap } = this.#buildLookups();
    const groups = new Map();

    for (const item of adminStore.comments) {
      const t = this.#resolveTarget(item, artMap, dynMap);
      let g = groups.get(t.key);
      if (!g) {
        g = { ...t, count: 0, pending: 0, latestAt: 0 };
        groups.set(t.key, g);
      }
      g.count += 1;
      if (item.status === 'pending') g.pending += 1;
      g.latestAt = Math.max(g.latestAt, tsOf(item.created_at));
    }

    const sortedTargets = [...groups.values()].sort(
      (a, b) => b.pending - a.pending || b.latestAt - a.latestAt,
    );

    if (countBadge) countBadge.textContent = String(sortedTargets.length);

    if (!sortedTargets.length) {
      renderInto(host, html`<div class="targets-empty">${c.targetsEmpty}</div>`);
      return;
    }

    renderInto(
      host,
      html`
        <div class="target-items">
          <button
            class="target-item ${!this.#targetKey ? 'is-active' : ''}"
            type="button"
            data-target-key=""
          >
            <span class="target-name">${c.targetsAll}</span>
            <span class="target-counts">
              <span class="t-count">${adminStore.comments.length}</span>
            </span>
          </button>

          ${sortedTargets.map(
            (t) => html`
              <div class="target-row ${this.#targetKey === t.key ? 'is-active' : ''}">
                <button
                  class="target-item-main"
                  type="button"
                  data-target-key="${t.key}"
                >
                  <span class="target-kind is-${t.kind}">${t.kind === 'article' ? c.tagArticle : c.tagDynamic}</span>
                  <span class="target-name">${t.label}</span>
                  <span class="target-counts">
                    ${t.pending ? html`<span class="t-pending">${t.pending}</span>` : ''}
                    <span class="t-count">${t.count}</span>
                  </span>
                </button>
                ${t.publicHref
                  ? html`<a
                      class="target-jump"
                      href="${t.publicHref}"
                      target="_blank"
                      rel="noopener"
                      data-tip="${c.goPublicComments}"
                      aria-label="${c.goPublicComments}"
                    ><yukilog-icon name="arrow-up-right" size="13"></yukilog-icon></a>`
                  : ''}
              </div>
            `,
          )}
        </div>
      `,
    );

    for (const btn of host.querySelectorAll('[data-target-key]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.targetKey || '';
        this.#pinnedPage = 0;
        this.#targetKey = this.#targetKey === next && next !== '' ? '' : next;
        this.#page = 1;
        this.#syncHash();
        this.#renderTargets();
        this.#renderList(0, true);
      });
    }
  }

  #bindOpsEvents(scope) {
    const c = ADMIN_COPY.comments;
    for (const btn of scope.querySelectorAll('[data-status]')) {
      btn.addEventListener('click', () => {
        const nextStatus = btn.dataset.next;
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const updated = await adminApi.updateCommentStatus(btn.dataset.status, nextStatus);
            adminStore.patchComment(updated);
          }, nextStatus === 'visible' ? c.approvedToast : c.hiddenToast)
          .catch(() => btn.removeAttribute('loading'));
      });
    }

    for (const btn of scope.querySelectorAll('[data-del]')) {
      btn.addEventListener('click', () => {
        this.#pendingDeleteId = btn.dataset.del;
        const modal = this.$('#cm-delete-modal');
        if (modal) modal.open = true;
      });
    }
  }

  #renderList(direction = 0, animate = true) {
    const listHost = this.$('#cm-list-host');
    const footHost = this.$('#cm-foot-host');
    if (!listHost || !footHost) return;

    const c = ADMIN_COPY.comments;
    const { artMap, dynMap, cmMap } = this.#buildLookups();
    const filtered = this.#filteredSorted(artMap, dynMap);
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.#pageSize));
    this.#totalPages = totalPages;
    const prevPage = this.#page;
    if (this.#page > totalPages) this.#page = totalPages;
    if (this.#fitReady && !this.#pinnedPage && this.#page !== prevPage) {
      this.#syncHash();
    }

    const resetBtn = this.$('#cm-reset');
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());

    if (!total) {
      renderInto(
        listHost,
        html`
          <yukilog-empty
            class="stage-empty"
            variant="surface"
            text="${this.#hasActiveFilters() ? c.emptyFiltered : COMMON_COPY.status.empty}"
          >
            ${this.#hasActiveFilters()
              ? html`<yukilog-button size="sm" pill data-act="empty-reset">${c.resetFilters}</yukilog-button>`
              : ''}
          </yukilog-empty>
        `,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      listHost.querySelector('[data-act="empty-reset"]')?.addEventListener('click', () => this.#resetFilters());
      return;
    }

    const start = (this.#page - 1) * this.#pageSize;
    const pageItems = filtered.slice(start, start + this.#pageSize);
    const ownerAvatarUrl = adminStore.publicSite?.avatarUrl || '/api/public/avatar';

    renderInto(
      listHost,
      html`
        <div class="cm-list">
          ${pageItems.map((item) => {
            const target = this.#resolveTarget(item, artMap, dynMap);
            const parent = item.parent_id ? cmMap.get(item.parent_id) : null;
            const initial = String(item.display_name || '?').trim().slice(0, 1).toUpperCase();
            const avatarBg = paletteFor(item.display_name || item.id);
            const avatarChain = buildCommentAvatarChain(item, { ownerAvatarUrl });
            const siteHost = hostOfUrl(item.website);

            return html`
              <article
                class="cm-card ${item.status === 'pending' ? 'is-pending' : ''} ${item.status === 'hidden' ? 'is-hidden-cm' : ''}"
                data-cm-id="${item.id}"
              >
                <span class="cm-avatar" style="background:${avatarBg}" aria-hidden="true">
                  ${initial}
                  ${renderAvatarImg(avatarChain)}
                </span>

                <div class="cm-main">
                  <header class="cm-head">
                    <div class="cm-who">
                      ${item.website
                        ? html`<a class="cm-author is-link" href="${item.website}" target="_blank" rel="noopener nofollow">${item.display_name}</a>`
                        : html`<strong class="cm-author">${item.display_name}</strong>`}
                      ${item.is_owner ? html`<span class="cm-owner-badge">${c.ownerBadge}</span>` : ''}
                      ${parent ? html`<span class="cm-reply-to">${c.replyTo(parent.display_name)}</span>` : ''}
                      <span class="cm-status-slot">${this.#renderStatusBadge(item)}</span>
                      ${item.website
                        ? html`
                            <a class="cm-site" href="${item.website}" target="_blank" rel="noopener nofollow">
                              <yukilog-icon name="globe" size="11"></yukilog-icon>
                              <span>${siteHost || item.website}</span>
                            </a>
                          `
                        : ''}
                      ${item.email
                        ? html`
                            <span class="cm-email">
                              <yukilog-icon name="mail" size="11"></yukilog-icon>
                              <span>${item.email}</span>
                            </span>
                          `
                        : ''}
                    </div>
                    <span class="cm-time">${formatDate(item.created_at, { withTime: true })}</span>
                  </header>

                  ${item.content ? html`<p class="cm-content">${item.content}</p>` : ''}
                  ${renderCommentImagesHtml(item.images, c.imageAlt)}

                  <footer class="cm-foot">
                    <div class="cm-source">
                      <button
                        class="source-chip is-${target.kind} ${this.#targetKey === target.key ? 'is-active' : ''}"
                        type="button"
                        data-filter-target="${target.key}"
                      >
                        <span class="source-tag">${target.kind === 'article' ? c.tagArticle : c.tagDynamic}</span>
                        <span class="source-title">${target.label}</span>
                      </button>

                      ${target.publicHref
                        ? html`<a
                            class="public-jump"
                            href="${target.publicHref}"
                            target="_blank"
                            rel="noopener"
                          >
                            <span>${c.goPublicComments}</span>
                            <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                          </a>`
                        : ''}
                    </div>

                    <div class="cm-ops">${this.#renderCardOps(item)}</div>
                  </footer>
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
        <span class="foot-count">${c.resultSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-comments" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    bindAvatarFallbacks(listHost, { signal: this.signal });
    bindCommentImageLightboxes(listHost, openImageViewer, { signal: this.signal });

    for (const btn of listHost.querySelectorAll('[data-filter-target]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.filterTarget || '';
        this.#pinnedPage = 0;
        this.#targetKey = this.#targetKey === next ? '' : next;
        this.#page = 1;
        this.#syncHash();
        this.#renderTargets();
        this.#renderList(0, true);
      });
    }

    for (const ops of listHost.querySelectorAll('.cm-ops')) {
      this.#bindOpsEvents(ops);
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(listHost.querySelectorAll('.cm-card'), { direction, stagger: 22, distance: 10, duration: 220 });
    }
  }

  #resetFilters() {
    this.#pinnedPage = 0;
    this.#query = '';
    this.#status = 'all';
    this.#kind = 'all';
    this.#targetKey = '';
    this.#sort = 'newest';
    this.#page = 1;
    this.#syncHash();
    this.#syncControls();
    this.#renderTargets();
    this.#renderList(0, true);
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.comments;

    return html`
      <div class="cm-layout">
        <aside class="targets-panel">
          <header class="targets-head">
            <h2>${c.targetsTitle}</h2>
            <span class="targets-total" id="targets-total">0</span>
          </header>
          <div class="targets-scroll" id="targets-list"></div>
        </aside>

        <section class="cm-stage">
          <div class="toolbar-row">
            <yukilog-input
              class="ctrl-search"
              id="cm-search"
              placeholder="${c.searchPlaceholder}"
              value="${this.#query}"
            ></yukilog-input>

            <yukilog-segmented
              class="ctrl-status"
              id="cm-status"
              value="${this.#status}"
              memory-key="admin:comments-status"
            ></yukilog-segmented>

            <div class="ctrl-selects">
              <yukilog-select id="cm-kind" placeholder="${c.kindAll}"></yukilog-select>
              <yukilog-select id="cm-sort" align="right" placeholder="${c.sortNewest}"></yukilog-select>
            </div>

            <button
              class="reset-icon-btn is-hidden"
              id="cm-reset"
              type="button"
              data-tip="${c.resetFilters}"
              data-tip-pos="bottom"
              aria-label="${c.resetFilters}"
            >
              <yukilog-icon name="close" size="14"></yukilog-icon>
            </button>
          </div>

          <div class="cm-scroll" id="cm-list-host"></div>
          <footer class="showcase-foot" id="cm-foot-host"></footer>
        </section>
      </div>

      <yukilog-modal id="cm-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg">${c.deleteConfirm}</p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#syncControls();
    this.#renderTargets();

    this.#fitReady = false;
    this.#pageFit = observePageFit(
      this.$('#cm-list-host'),
      {
        getColumns: () => 1,
        rowHeight: 152,
        rowGap: 12,
        footReserve: 80,
        minRows: 3,
        min: 4,
        max: 20,
        fallback: 6,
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
        this.#renderList(0, false);
      },
    );
    this.#pageFit.measure();
    this.#fitReady = true;
    requestAnimationFrame(() => {
      this.#pinnedPage = 0;
    });
    this.#renderList(0, true);

    this.$('#cm-search')?.addEventListener(
      'input',
      (e) => {
        this.#pinnedPage = 0;
        this.#query = e.detail?.value ?? '';
        this.#page = 1;
        this.#syncHash();
        this.#renderList(0, false);
      },
      { signal: this.signal },
    );

    this.$('#cm-status')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#status = e.detail?.value || 'all';
        this.#page = 1;
        this.#syncHash();
        this.#renderList(0, true);
      },
      { signal: this.signal },
    );

    this.$('#cm-kind')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#kind = e.detail?.value || 'all';
        this.#page = 1;
        this.#syncHash();
        this.#renderList(0, true);
      },
      { signal: this.signal },
    );

    this.$('#cm-sort')?.addEventListener(
      'change',
      (e) => {
        this.#pinnedPage = 0;
        this.#sort = e.detail?.value || 'newest';
        this.#page = 1;
        this.#syncHash();
        this.#renderList(0, true);
      },
      { signal: this.signal },
    );

    this.$('#cm-reset')?.addEventListener('click', () => this.#resetFilters(), { signal: this.signal });

    const modal = this.$('#cm-delete-modal');
    this.$('[data-act="cancel-delete"]')?.addEventListener(
      'click',
      () => {
        this.#pendingDeleteId = null;
        if (modal) modal.open = false;
      },
      { signal: this.signal },
    );
    this.$('[data-act="confirm-delete"]')?.addEventListener(
      'click',
      () => {
        const id = this.#pendingDeleteId;
        this.#pendingDeleteId = null;
        if (modal) modal.open = false;
        if (!id) return;
        void adminStore.runQuiet(async () => {
          await adminApi.deleteComment(id);
          adminStore.removeComment(id);
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-comments', YukilogAdminComments);
