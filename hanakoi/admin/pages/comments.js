/**
 * 管理端评论审核页：<yukilog-admin-comments>
 * - 左栏：自动汇总全站「有评论的文章与动态」索引（含评论数、待审提醒与一键直达公开页评论区 ↗）；
 * - 右栏：单栏控制条（搜索 / 状态分段 / 来源类型 / 时间排序 / 重置）+ 批量多选操作栏 + 分页评论流 + 共享 <yukilog-pager>（键盘 ←/→）；
 * - 支持父评论引用上下文、卡片内展开站长直回、多选批量通过/隐藏/删除、父评论级联删除提醒与精准 `#comment-<id>` 公开定位。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { buildCommentAvatarChain, hostOfUrl } from '../../shared/core/avatar.js';
import { dynamicSharePath } from '../../shared/core/yukilog-share.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { toast } from '../../shared/components/toast.js';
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

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function tsOf(val) {
  if (!val) return 0;
  const t = Date.parse(val);
  return Number.isNaN(t) ? 0 : t;
}

function cleanSnippet(raw, maxLen = 34) {
  return String(raw || '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, COMMON_COPY.mediaToken.imagePlaceholder)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function statusBadgeTone(status) {
  if (status === 'visible') return 'success';
  if (status === 'pending') return 'warn';
  return 'default';
}

export class YukilogAdminComments extends YukilogElement {
  static styles = [sheet];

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

  #selectedIds = new Set();
  #currentPageIds = [];
  #batchBusy = false;
  #openReplyId = null;
  #replySubmittingId = null;
  #replyDrafts = new Map();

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
        if (kind === 'busy' || kind === 'overview' || kind === 'dispatches-changed') return;
        if (kind === 'sse-sync') {
          const scopes = event?.detail?.scopes || [];
          if (!scopes.some((s) => ['comments', 'articles', 'dynamics'].includes(s))) return;
        }
        this.#pruneSelectedIds();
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
        if (document.querySelector('yukilog-confirm-modal[open]')) return;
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

  #pruneSelectedIds() {
    if (!this.#selectedIds.size) return;
    const valid = new Set(adminStore.comments.map((x) => x.id));
    for (const id of this.#selectedIds) {
      if (!valid.has(id)) this.#selectedIds.delete(id);
    }
    if (this.#openReplyId && !valid.has(this.#openReplyId)) {
      this.#openReplyId = null;
    }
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
      const publishedHref =
        art?.status === 'published' && art.slug
          ? `/articles/${encodeURIComponent(art.slug)}`
          : '';
      return {
        key: `article:${item.article_id}`,
        kind: 'article',
        label: art ? art.title : c.deletedTarget,
        publicHref: publishedHref ? `${publishedHref}#comments` : '',
        commentHref: publishedHref ? `${publishedHref}#comment-${encodeURIComponent(item.id)}` : '',
      };
    }
    if (item.dynamic_id) {
      const dyn = dynMap.get(item.dynamic_id);
      const publishedHref = dyn?.status === 'published' ? dynamicSharePath(dyn) : '';
      return {
        key: `dynamic:${item.dynamic_id}`,
        kind: 'dynamic',
        label: dyn ? (cleanSnippet(dyn.content_markdown) || c.tagDynamic) : c.deletedTarget,
        publicHref: publishedHref,
        commentHref: publishedHref ? `${publishedHref}#comment-${encodeURIComponent(item.id)}` : '',
      };
    }
    return {
      key: 'unknown',
      kind: 'dynamic',
      label: c.deletedTarget,
      publicHref: '',
      commentHref: '',
    };
  }

  #resolveReplyContext(item, cmMap) {
    if (!item.parent_id && !item.reply_to_comment_id) {
      return { replyToName: '', parentAuthor: '', parentExcerpt: '' };
    }
    const fallbackTarget =
      (item.reply_to_comment_id && cmMap.get(item.reply_to_comment_id)) ||
      (item.parent_id && cmMap.get(item.parent_id)) ||
      null;
    const replyToName = item.reply_to_name || item.parent_author || fallbackTarget?.display_name || '';
    const parentAuthor = item.parent_author || replyToName;
    const parentExcerpt =
      item.parent_excerpt ||
      (fallbackTarget
        ? cleanSnippet(fallbackTarget.content, 120) || COMMON_COPY.mediaToken.imagePlaceholder
        : '');
    return { replyToName, parentAuthor, parentExcerpt };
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
    const card = this.$(`article.cm-card[data-cm-id="${CSS.escape(item.id)}"]`);
    if (card && this.#matchesFilters(item, artMap, dynMap)) {
      this.#patchCardDom(card, item);
      this.#syncBatchBar();
      return;
    }
    this.#renderList(0, false);
  }

  #renderStatusBadge(item) {
    return html`<yukilog-badge size="xs" tone="${statusBadgeTone(item.status)}">${COMMON_COPY.status[item.status] || item.status}</yukilog-badge>`;
  }

  #renderCardOps(item) {
    const c = ADMIN_COPY.comments;
    const replyOpen = this.#openReplyId === item.id;
    return html`
      <div class="cm-ops-text">
        ${item.status !== 'visible'
          ? html`<yukilog-button size="sm" tone="primary" data-status="${item.id}" data-next="visible">${c.approve}</yukilog-button>`
          : ''}
        ${item.status !== 'hidden'
          ? html`<yukilog-button size="sm" tone="ghost" data-status="${item.id}" data-next="hidden">${c.hide}</yukilog-button>`
          : ''}
        <yukilog-button
          size="sm"
          tone="${replyOpen ? 'primary' : 'secondary'}"
          data-reply-toggle="${item.id}"
        >${c.replyBtn}</yukilog-button>
      </div>
      <yukilog-button
        icon
        size="xs"
        tone="danger"
        data-del="${item.id}"
        data-tip="${COMMON_COPY.actions.delete}"
        aria-label="${COMMON_COPY.actions.delete}"
      >
        <yukilog-icon name="trash" size="14"></yukilog-icon>
      </yukilog-button>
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

  #syncReplyButtonTone(commentId) {
    if (!commentId) return;
    const btn = this.$(`[data-reply-toggle="${CSS.escape(commentId)}"]`);
    if (!btn) return;
    btn.setAttribute('tone', this.#openReplyId === commentId ? 'primary' : 'secondary');
  }

  #renderReplySlot(commentId, { focus = false } = {}) {
    if (!commentId) return;
    const slot = this.$(`[data-reply-slot="${CSS.escape(commentId)}"]`);
    if (!slot) return;
    this.#syncReplyButtonTone(commentId);

    if (this.#openReplyId !== commentId) {
      slot.replaceChildren();
      return;
    }

    const item = adminStore.comments.find((x) => x.id === commentId);
    if (!item) {
      slot.replaceChildren();
      return;
    }

    const c = ADMIN_COPY.comments;
    const draft = this.#replyDrafts.get(commentId) || '';
    const submitting = this.#replySubmittingId === commentId;

    renderInto(
      slot,
      html`
        <div class="cm-reply-box">
          <yukilog-textarea
            class="cm-reply-input"
            rows="3"
            maxlength="5000"
            placeholder="${c.replyPlaceholder(item.display_name)}"
            value="${draft}"
            ${submitting ? 'disabled' : ''}
          ></yukilog-textarea>
          <div class="cm-reply-foot">
            <span class="cm-reply-hint">${c.replyShortcutHint}</span>
            <div class="cm-reply-actions">
              <yukilog-button
                size="sm"
                tone="ghost"
                data-reply-cancel="${commentId}"
                ${submitting ? 'disabled' : ''}
              >${COMMON_COPY.actions.cancel}</yukilog-button>
              <yukilog-button
                size="sm"
                tone="primary"
                data-reply-submit="${commentId}"
                ${submitting ? 'loading' : ''}
              >${c.replySubmit}</yukilog-button>
            </div>
          </div>
        </div>
      `,
    );

    const ta = slot.querySelector('.cm-reply-input');
    if (ta) {
      ta.value = draft;
      ta.addEventListener('input', (e) => {
        this.#replyDrafts.set(commentId, e.detail?.value ?? '');
      });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          void this.#submitInlineReply(commentId);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.#toggleReplyBox(commentId, false);
        }
      });
      if (focus) {
        requestAnimationFrame(() => {
          ta.root?.querySelector('textarea')?.focus();
        });
      }
    }

    slot.querySelector('[data-reply-cancel]')?.addEventListener('click', () => {
      this.#toggleReplyBox(commentId, false);
    });
    slot.querySelector('[data-reply-submit]')?.addEventListener('click', () => {
      void this.#submitInlineReply(commentId);
    });
  }

  #toggleReplyBox(commentId, forceState = null) {
    const prevId = this.#openReplyId;
    const nextId =
      forceState === false
        ? (prevId === commentId ? null : prevId)
        : forceState === true
          ? commentId
          : prevId === commentId
            ? null
            : commentId;

    this.#openReplyId = nextId;
    if (prevId && prevId !== nextId) {
      this.#renderReplySlot(prevId);
    }
    if (nextId) {
      this.#renderReplySlot(nextId, { focus: true });
    } else if (prevId) {
      this.#renderReplySlot(prevId);
    }
  }

  async #submitInlineReply(commentId) {
    if (!commentId || this.#replySubmittingId) return;
    const c = ADMIN_COPY.comments;
    const content = (this.#replyDrafts.get(commentId) || '').trim();
    if (!content) {
      toast.error(c.replyRequired);
      return;
    }

    this.#replySubmittingId = commentId;
    this.#renderReplySlot(commentId);
    try {
      await adminStore.runQuiet(async () => {
        await adminApi.replyComment(commentId, content);
        this.#replyDrafts.delete(commentId);
        this.#openReplyId = null;
        await adminStore.refreshComments();
      }, c.repliedToast);
    } catch {
      this.#renderReplySlot(commentId);
    } finally {
      this.#replySubmittingId = null;
      if (this.#openReplyId === commentId) {
        this.#renderReplySlot(commentId);
      }
    }
  }

  #countCascadeChildren(selectedSet) {
    const willDelete = new Set(selectedSet);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const item of adminStore.comments) {
        if (!willDelete.has(item.id) && item.parent_id && willDelete.has(item.parent_id)) {
          willDelete.add(item.id);
          expanded = true;
        }
      }
    }
    return Math.max(0, willDelete.size - selectedSet.size);
  }

  async #confirmAndDeleteSingle(id) {
    const c = ADMIN_COPY.comments;
    const item = adminStore.comments.find((x) => x.id === id);
    const childCount =
      (item?.child_count || 0) ||
      adminStore.comments.filter((x) => x.parent_id === id).length;

    const ok = await confirmModal({
      title: c.deleteTitle,
      message: childCount > 0 ? c.deleteParentConfirm(childCount) : c.deleteLeafConfirm,
      tone: 'danger',
      confirmText: COMMON_COPY.actions.delete,
    });
    if (!ok) return;

    await adminStore.runQuiet(async () => {
      await adminApi.deleteComment(id);
      this.#selectedIds.delete(id);
      if (this.#openReplyId === id) this.#openReplyId = null;
      await adminStore.refreshComments();
    }, COMMON_COPY.status.deleted);
  }

  async #runBatchAction(action) {
    const c = ADMIN_COPY.comments;
    if (this.#batchBusy) return;
    if (action === 'clear') {
      this.#selectedIds.clear();
      this.#syncCardSelectionStates();
      this.#syncBatchBar();
      return;
    }

    const ids = [...this.#selectedIds];
    if (!ids.length) return;

    if (action === 'delete') {
      const cascadeChildren = this.#countCascadeChildren(this.#selectedIds);
      const ok = await confirmModal({
        title: c.batchDeleteTitle,
        message: c.batchDeleteConfirm(ids.length, cascadeChildren),
        tone: 'danger',
        confirmText: COMMON_COPY.actions.delete,
      });
      if (!ok) return;
    }

    this.#batchBusy = true;
    this.#syncBatchBar(action);
    try {
      await adminStore.runQuiet(async () => {
        const res = await adminApi.batchComments(ids, action);
        const affected = Number(res?.affected) || 0;
        this.#selectedIds.clear();
        if (this.#openReplyId && ids.includes(this.#openReplyId)) {
          this.#openReplyId = null;
        }
        await adminStore.refreshComments();
        if (action === 'approve') {
          if (affected > 0) toast.success(c.batchApprovedToast(affected));
          else toast.info(c.batchNoChangeToast);
        } else if (action === 'hide') {
          if (affected > 0) toast.success(c.batchHiddenToast(affected));
          else toast.info(c.batchNoChangeToast);
        } else if (action === 'delete') {
          toast.success(c.batchDeletedToast(affected || ids.length));
        }
      });
    } finally {
      this.#batchBusy = false;
      this.#syncBatchBar();
    }
  }

  #syncCardSelectionStates() {
    for (const card of this.$$('article.cm-card[data-cm-id]')) {
      const id = card.dataset.cmId;
      const checked = this.#selectedIds.has(id);
      card.classList.toggle('is-selected', checked);
      const cb = card.querySelector('yukilog-checkbox[data-select-cm]');
      if (cb && cb.checked !== checked) cb.checked = checked;
    }
  }

  #syncBatchBar(activeAction = '') {
    const c = ADMIN_COPY.comments;
    const selectAll = this.$('#cm-select-all');
    const badge = this.$('#cm-selected-badge');
    const actions = this.$('#cm-batch-actions');
    const selectedCount = this.#selectedIds.size;
    const allPageSelected =
      this.#currentPageIds.length > 0 &&
      this.#currentPageIds.every((id) => this.#selectedIds.has(id));

    if (selectAll) {
      selectAll.checked = allPageSelected;
      selectAll.toggleAttribute('disabled', this.#currentPageIds.length === 0 || this.#batchBusy);
    }
    if (badge) {
      badge.textContent = c.selectedCount(selectedCount);
      badge.setAttribute('tone', selectedCount > 0 ? 'primary' : 'default');
    }
    if (actions) {
      actions.hidden = selectedCount === 0;
      for (const btn of actions.querySelectorAll('yukilog-button[data-batch]')) {
        const act = btn.dataset.batch;
        btn.loading = this.#batchBusy && activeAction === act;
        btn.disabled = this.#batchBusy && activeAction !== act;
      }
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

          ${sortedTargets.map((t) => {
            const isActive = this.#targetKey === t.key;
            return html`
              <div class="target-row ${isActive ? 'is-active' : ''}">
                <button
                  class="target-item-main"
                  type="button"
                  data-target-key="${t.key}"
                >
                  <yukilog-badge
                    size="xs"
                    tone="${t.kind === 'article' ? 'primary' : 'secondary'}"
                    variant="${isActive && t.kind === 'article' ? 'solid' : 'soft'}"
                  >${t.kind === 'article' ? c.tagArticle : c.tagDynamic}</yukilog-badge>
                  <span class="target-name">${t.label}</span>
                  <span class="target-counts">
                    ${t.pending
                      ? html`<yukilog-badge size="xs" tone="warn" variant="solid">${t.pending}</yukilog-badge>`
                      : ''}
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
            `;
          })}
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

    for (const btn of scope.querySelectorAll('[data-reply-toggle]')) {
      btn.addEventListener('click', () => {
        this.#toggleReplyBox(btn.dataset.replyToggle);
      });
    }

    for (const btn of scope.querySelectorAll('[data-del]')) {
      btn.addEventListener('click', () => {
        void this.#confirmAndDeleteSingle(btn.dataset.del);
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
      this.#currentPageIds = [];
      this.#syncBatchBar();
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
    this.#currentPageIds = pageItems.map((item) => item.id);
    const ownerAvatarUrl = adminStore.publicSite?.avatarUrl || '/api/public/avatar';

    renderInto(
      listHost,
      html`
        <div class="cm-list">
          ${pageItems.map((item) => {
            const target = this.#resolveTarget(item, artMap, dynMap);
            const { replyToName, parentAuthor, parentExcerpt } = this.#resolveReplyContext(item, cmMap);
            const siteHost = hostOfUrl(item.website);
            const isSelected = this.#selectedIds.has(item.id);

            return html`
              <article
                class="cm-card ${item.status === 'pending' ? 'is-pending' : ''} ${item.status === 'hidden' ? 'is-hidden-cm' : ''} ${isSelected ? 'is-selected' : ''}"
                data-cm-id="${item.id}"
              >
                <yukilog-checkbox
                  class="cm-check"
                  data-select-cm="${item.id}"
                  aria-label="${c.selectCardAria(item.display_name)}"
                  ${isSelected ? 'checked' : ''}
                ></yukilog-checkbox>

                <yukilog-avatar
                  class="cm-avatar"
                  size="md"
                  name="${item.display_name}"
                  data-cm-avatar="${item.id}"
                ></yukilog-avatar>

                <div class="cm-main">
                  <header class="cm-head">
                    <div class="cm-who">
                      ${item.website
                        ? html`<a class="cm-author is-link" href="${item.website}" target="_blank" rel="noopener nofollow">${item.display_name}</a>`
                        : html`<strong class="cm-author">${item.display_name}</strong>`}
                      ${item.is_owner
                        ? html`<yukilog-badge size="xs" tone="secondary">${c.ownerBadge}</yukilog-badge>`
                        : ''}
                      ${replyToName
                        ? html`<yukilog-badge size="xs" tone="primary">${c.replyTo(replyToName)}</yukilog-badge>`
                        : ''}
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

                  ${parentExcerpt
                    ? html`
                        <blockquote class="cm-parent-quote">
                          ${parentAuthor
                            ? html`<span class="cm-parent-author">${c.parentQuotePrefix(parentAuthor)}</span>`
                            : ''}
                          <span class="cm-parent-excerpt">${parentExcerpt}</span>
                        </blockquote>
                      `
                    : ''}

                  ${item.content ? html`<p class="cm-content">${item.content}</p>` : ''}
                  ${item.images?.length
                    ? html`<yukilog-comment-images class="cm-images" compact alt="${c.imageAlt}" data-cm-imgs="${item.id}"></yukilog-comment-images>`
                    : ''}

                  <footer class="cm-foot">
                    <div class="cm-source">
                      <button
                        class="source-chip is-${target.kind} ${this.#targetKey === target.key ? 'is-active' : ''}"
                        type="button"
                        data-filter-target="${target.key}"
                      >
                        <yukilog-badge
                          size="xs"
                          tone="${target.kind === 'article' ? 'primary' : 'secondary'}"
                        >${target.kind === 'article' ? c.tagArticle : c.tagDynamic}</yukilog-badge>
                        <span class="source-title">${target.label}</span>
                      </button>

                      ${target.commentHref
                        ? html`<a
                            class="public-jump"
                            href="${target.commentHref}"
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

                  <div class="cm-reply-slot" data-reply-slot="${item.id}"></div>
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

    const itemById = new Map(pageItems.map((item) => [item.id, item]));
    for (const avatarEl of listHost.querySelectorAll('yukilog-avatar[data-cm-avatar]')) {
      const item = itemById.get(avatarEl.dataset.cmAvatar);
      if (item) {
        avatarEl.urls = buildCommentAvatarChain(item, { ownerAvatarUrl });
      }
    }
    for (const imgEl of listHost.querySelectorAll('yukilog-comment-images[data-cm-imgs]')) {
      const item = itemById.get(imgEl.dataset.cmImgs);
      if (item?.images?.length) {
        imgEl.images = item.images;
      }
    }

    for (const cb of listHost.querySelectorAll('yukilog-checkbox[data-select-cm]')) {
      cb.addEventListener('change', (e) => {
        const id = cb.dataset.selectCm;
        const checked = Boolean(e.detail?.checked);
        if (checked) this.#selectedIds.add(id);
        else this.#selectedIds.delete(id);
        cb.closest('article.cm-card')?.classList.toggle('is-selected', checked);
        this.#syncBatchBar();
      });
    }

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

    if (this.#openReplyId && itemById.has(this.#openReplyId)) {
      this.#renderReplySlot(this.#openReplyId);
    }

    this.#syncBatchBar();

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
            <yukilog-badge size="xs" tone="default" id="targets-total">0</yukilog-badge>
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

            <yukilog-button
              icon
              size="sm"
              tone="ghost"
              id="cm-reset"
              class="is-hidden"
              data-tip="${c.resetFilters}"
              data-tip-pos="bottom"
              aria-label="${c.resetFilters}"
            >
              <yukilog-icon name="close" size="14"></yukilog-icon>
            </yukilog-button>
          </div>

          <div class="batch-bar" id="cm-batch-bar">
            <div class="batch-left">
              <yukilog-checkbox id="cm-select-all" label="${c.selectPageAll}"></yukilog-checkbox>
              <yukilog-badge size="xs" tone="default" id="cm-selected-badge">${c.selectedCount(0)}</yukilog-badge>
            </div>
            <div class="batch-actions" id="cm-batch-actions" hidden>
              <yukilog-button size="sm" tone="primary" data-batch="approve">${c.batchApprove}</yukilog-button>
              <yukilog-button size="sm" tone="ghost" data-batch="hide">${c.batchHide}</yukilog-button>
              <yukilog-button size="sm" tone="danger" data-batch="delete">${c.batchDelete}</yukilog-button>
              <yukilog-button size="sm" tone="ghost" data-batch="clear">${c.batchClear}</yukilog-button>
            </div>
          </div>

          <div class="cm-scroll" id="cm-list-host"></div>
          <footer class="showcase-foot" id="cm-foot-host"></footer>
        </section>
      </div>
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
        rowHeight: 164,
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

    this.$('#cm-select-all')?.addEventListener(
      'change',
      (e) => {
        const checked = Boolean(e.detail?.checked);
        for (const id of this.#currentPageIds) {
          if (checked) this.#selectedIds.add(id);
          else this.#selectedIds.delete(id);
        }
        this.#syncCardSelectionStates();
        this.#syncBatchBar();
      },
      { signal: this.signal },
    );

    for (const btn of this.$$('#cm-batch-actions [data-batch]')) {
      btn.addEventListener(
        'click',
        () => {
          void this.#runBatchAction(btn.dataset.batch);
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-admin-comments', YukilogAdminComments);
