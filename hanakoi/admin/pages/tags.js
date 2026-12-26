/**
 * 管理端标签管理页：<yukilog-admin-tags>
 * - 左栏（56%）：搜索 + 状态分段（全部 / 使用中 / 闲置）+ 排序 + 一键清理闲置标签 + 新建标签 + 3 列分页标签矩阵（<yukilog-pager>）；
 * - 右栏（44%）：选中标签详情（公开页直达 /articles?tag=<slug> + 无损合并标签到目标标签 + 关联文章列表与单篇一键摘除标签）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate, slugify } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

const TAG_PAGE_SIZE = 24;
const VALID_FILTERS = new Set(['all', 'used', 'unused']);
const VALID_SORTS = new Set(['count_desc', 'name_asc']);
const QUERY_DEFAULTS = Object.freeze({
  filter: 'all',
  sort: 'count_desc',
  selected: '',
  q: '',
  page: 1,
});

const sheet = await loadStyleSheet(new URL('./tags.css', import.meta.url));

function buildArticleWrite(art, overrides = {}) {
  return {
    category_id: overrides.category_id ?? art.category_id,
    cover_media_id: art.cover_media_id ?? null,
    title: art.title,
    slug: art.slug,
    summary: art.summary ?? null,
    body_markdown: art.body_markdown,
    allow_comments: Boolean(art.allow_comments),
    tag_ids: overrides.tag_ids ?? (art.tag_ids || []),
    series_id: art.series_id ?? null,
    series_order: art.series_order ?? null,
    series_title: art.series_title ?? null,
  };
}

export class YukilogAdminTags extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #filter = 'all'; // all | used | unused
  #sort = 'count_desc'; // count_desc | name_asc
  #query = '';
  #page = 1;
  #totalPages = 1;
  #selectedId = '';

  #editing = null;
  #savingEdit = false;
  #mergingTag = null;
  #mergeTargetId = '';
  #mergeQuery = '';
  #merging = false;
  #pendingDelete = null;
  #cleaningUnused = false;

  #readParams(params) {
    const rawFilter = params?.get('filter') || 'all';
    this.#filter = VALID_FILTERS.has(rawFilter) ? rawFilter : 'all';
    const rawSort = params?.get('sort') || 'count_desc';
    this.#sort = VALID_SORTS.has(rawSort) ? rawSort : 'count_desc';
    this.#selectedId = params?.get('selected') || '';
    this.#query = params?.get('q') || '';
    const rawPage = Number(params?.get('page'));
    this.#page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  }

  #syncHash() {
    writeHashParams(
      '#/tags',
      {
        filter: this.#filter,
        sort: this.#sort,
        selected: this.#selectedId,
        q: this.#query.trim(),
        page: this.#page,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const prevFilter = this.#filter;
    const prevSort = this.#sort;
    const prevSelected = this.#selectedId;
    const prevQuery = this.#query;
    const prevPage = this.#page;
    this.#readParams(params || readHashParams());
    if (
      this.#filter === prevFilter &&
      this.#sort === prevSort &&
      this.#selectedId === prevSelected &&
      this.#query === prevQuery &&
      this.#page === prevPage
    ) {
      return;
    }
    if (!this.#mounted) return;
    this.#ensureSelected();
    this.#syncControls();
    this.#renderLeft(0, true);
    this.#renderRight();
  }

  onConnect() {
    this.#readParams(readHashParams());

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;
        if (this.#mounted) {
          this.#ensureSelected();
          this.#syncControls();
          this.#renderLeft(0, false);
          this.#renderRight();
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (
          this.$('#tag-edit-modal')?.open ||
          this.$('#tag-merge-modal')?.open ||
          this.$('#tag-delete-modal')?.open ||
          this.$('#tag-clean-modal')?.open
        ) {
          return;
        }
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
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#syncHash();
    this.#renderLeft(dir, true);
  }

  #tagCountMap() {
    const map = new Map();
    for (const art of adminStore.articles) {
      for (const tid of art.tag_ids || []) {
        map.set(tid, (map.get(tid) || 0) + 1);
      }
    }
    return map;
  }

  #filteredSorted(counts) {
    const q = this.#query.trim().toLowerCase();
    const list = adminStore.tags.filter((tag) => {
      const cnt = counts.get(tag.id) || 0;
      if (this.#filter === 'used' && cnt === 0) return false;
      if (this.#filter === 'unused' && cnt > 0) return false;
      if (q && !`${tag.name} ${tag.slug}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const sorted = [...list];
    if (this.#sort === 'name_asc') {
      sorted.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
    } else {
      sorted.sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
    }
    return sorted;
  }

  #ensureSelected() {
    if (!adminStore.tags.length) return;
    if (!adminStore.tags.some((t) => t.id === this.#selectedId)) {
      const hadSelection = Boolean(this.#selectedId);
      const counts = this.#tagCountMap();
      const sorted = this.#filteredSorted(counts);
      this.#selectedId = sorted[0]?.id || adminStore.tags[0]?.id || '';
      if (hadSelection) this.#syncHash();
    }
  }

  #syncControls() {
    const c = ADMIN_COPY.tags;
    const counts = this.#tagCountMap();
    const all = adminStore.tags;
    const unusedList = all.filter((t) => (counts.get(t.id) || 0) === 0);

    const search = this.$('#tag-search');
    if (search && search.value !== this.#query) search.value = this.#query;

    const seg = this.$('#tag-filter');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.filterAll, count: all.length },
        { value: 'used', label: c.filterUsed, count: all.length - unusedList.length },
        { value: 'unused', label: c.filterUnused, count: unusedList.length },
      ];
      seg.value = this.#filter;
    }

    const sortSel = this.$('#tag-sort');
    if (sortSel) {
      sortSel.options = [
        { value: 'count_desc', label: c.sortCountDesc },
        { value: 'name_asc', label: c.sortNameAsc },
      ];
      sortSel.value = this.#sort;
    }

    const cleanBtn = this.$('#btn-clean-unused');
    if (cleanBtn) {
      cleanBtn.textContent = c.cleanUnused(unusedList.length);
      cleanBtn.classList.toggle('is-hidden', unusedList.length === 0);
    }
  }

  // ===== 标签编辑 / 合并 / 摘除 / 清理闲置 =====

  #openEditModal(tag = null) {
    const c = ADMIN_COPY.tags;
    this.#editing = tag
      ? { id: tag.id, name: tag.name, slug: tag.slug }
      : { id: null, name: '', slug: '' };

    const modal = this.$('#tag-edit-modal');
    if (modal) {
      modal.setAttribute('title', tag ? c.editTag : c.newTag);
      modal.open = true;
    }
    this.$('[data-tf="name"]').value = this.#editing.name;
    this.$('[data-tf="slug"]').value = this.#editing.slug;
    requestAnimationFrame(() => this.$('[data-tf="name"]')?.focus?.());
  }

  async #saveEdit() {
    if (this.#savingEdit || !this.#editing) return;
    const d = this.#editing;
    if (!d.name.trim()) return toast.error(ADMIN_COPY.tags.nameRequired);

    const body = {
      name: d.name.trim(),
      slug: d.slug.trim() || slugify(d.name) || `tag-${Date.now()}`,
    };

    const btn = this.$('#btn-save-tag');
    this.#savingEdit = true;
    btn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const saved = d.id
          ? await adminApi.updateTag(d.id, body)
          : await adminApi.createTag(body);
        adminStore.patchTag(saved);
        this.#selectedId = saved.id;
        this.#syncHash();
        this.#editing = null;
        const modal = this.$('#tag-edit-modal');
        if (modal) modal.open = false;
      }, COMMON_COPY.status.saved);
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      this.#savingEdit = false;
      btn?.removeAttribute('loading');
    }
  }

  #openMergeModal(tag) {
    const c = ADMIN_COPY.tags;
    const others = adminStore.tags
      .filter((t) => t.id !== tag.id)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
    if (!others.length) return toast.error(c.noMergeTargets);

    const count = adminStore.articles.filter((a) => (a.tag_ids || []).includes(tag.id)).length;
    this.#mergingTag = tag;
    this.#mergeQuery = '';
    this.#mergeTargetId = others[0].id;

    const modal = this.$('#tag-merge-modal');
    if (modal) {
      modal.setAttribute('title', c.mergeTitle(tag.name));
      modal.open = true;
    }
    const hint = this.$('#tag-merge-hint');
    if (hint) hint.textContent = c.mergeHint(count, tag.name);

    const search = this.$('#tag-merge-search');
    if (search) search.value = '';
    this.#renderMergeCandidates();
  }

  #renderMergeCandidates() {
    const host = this.$('#tag-merge-list');
    const preview = this.$('#tag-merge-preview');
    const confirmBtn = this.$('#btn-confirm-merge');
    if (!host || !this.#mergingTag) return;

    const c = ADMIN_COPY.tags;
    const counts = this.#tagCountMap();
    const q = this.#mergeQuery.trim().toLowerCase();
    const others = adminStore.tags
      .filter((t) => t.id !== this.#mergingTag.id)
      .filter((t) => !q || `${t.name} ${t.slug}`.toLowerCase().includes(q))
      .sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));

    const target = adminStore.tags.find((t) => t.id === this.#mergeTargetId);
    if (preview) {
      renderInto(
        preview,
        target
          ? html`
              <div class="merge-flow">
                <span class="merge-src">#${this.#mergingTag.name}</span>
                <span class="merge-arrow" aria-hidden="true">→</span>
                <span class="merge-dst">#${target.name}</span>
              </div>
            `
          : '',
      );
    }
    if (confirmBtn) {
      if (target) confirmBtn.removeAttribute('disabled');
      else confirmBtn.setAttribute('disabled', '');
    }

    if (!others.length) {
      renderInto(host, html`<div class="merge-empty">${c.emptyFiltered}</div>`);
      return;
    }

    renderInto(
      host,
      html`
        <div class="merge-grid">
          ${others.map((t) => {
            const active = t.id === this.#mergeTargetId;
            const cnt = counts.get(t.id) || 0;
            return html`
              <button class="merge-opt ${active ? 'is-active' : ''}" type="button" data-merge-id="${t.id}">
                <span class="merge-opt-name">#${t.name}</span>
                <span class="merge-opt-meta">${c.articleCount(cnt)}</span>
              </button>
            `;
          })}
        </div>
      `,
    );

    for (const btn of host.querySelectorAll('[data-merge-id]')) {
      btn.addEventListener('click', () => {
        this.#mergeTargetId = btn.dataset.mergeId || '';
        this.#renderMergeCandidates();
      });
    }
  }

  async #confirmMerge() {
    if (this.#merging || !this.#mergingTag || !this.#mergeTargetId) return;
    const c = ADMIN_COPY.tags;
    const src = this.#mergingTag;
    const dst = adminStore.tags.find((t) => t.id === this.#mergeTargetId);
    if (!dst || src.id === dst.id) return;

    const btn = this.$('#btn-confirm-merge');
    this.#merging = true;
    btn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        await adminApi.mergeTag(src.id, dst.id);
        this.#selectedId = dst.id;
        this.#syncHash();
        await adminStore.refreshTaxonomyAndArticles('tags');
        this.#mergingTag = null;
        const modal = this.$('#tag-merge-modal');
        if (modal) modal.open = false;
      }, c.mergedToast(src.name, dst.name));
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      this.#merging = false;
      btn?.removeAttribute('loading');
    }
  }

  async #detachTagFromArticle(art, tag) {
    const nextTags = (art.tag_ids || []).filter((id) => id !== tag.id);
    await adminStore.runQuiet(async () => {
      const updated = await adminApi.updateArticle(art.id, buildArticleWrite(art, { tag_ids: nextTags }));
      adminStore.patchArticle(updated);
    }, ADMIN_COPY.tags.detachedToast(tag.name));
  }

  #openCleanUnusedModal() {
    const counts = this.#tagCountMap();
    const unused = adminStore.tags.filter((t) => (counts.get(t.id) || 0) === 0);
    if (!unused.length) return;
    const msg = this.$('#tag-clean-msg');
    if (msg) msg.textContent = ADMIN_COPY.tags.cleanUnusedConfirm(unused.length);
    const modal = this.$('#tag-clean-modal');
    if (modal) modal.open = true;
  }

  async #confirmCleanUnused() {
    if (this.#cleaningUnused) return;
    const btn = this.$('#btn-confirm-clean');
    this.#cleaningUnused = true;
    btn?.setAttribute('loading', '');
    try {
      const deletedCount = await adminStore.runQuiet(async () => {
        const res = await adminApi.cleanUnusedTags();
        await adminStore.refreshTaxonomyAndArticles('tags');
        if (!adminStore.tags.length && this.#selectedId) {
          this.#selectedId = '';
          this.#syncHash();
        }
        const modal = this.$('#tag-clean-modal');
        if (modal) modal.open = false;
        return Number(res?.deleted_count ?? 0);
      });
      toast.success(ADMIN_COPY.tags.cleanedUnusedToast(deletedCount));
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      this.#cleaningUnused = false;
      btn?.removeAttribute('loading');
    }
  }

  #openDeleteModal(tag, count) {
    const c = ADMIN_COPY.tags;
    this.#pendingDelete = { tag, count };
    const msg = this.$('#tag-delete-msg');
    if (msg) msg.textContent = c.deleteConfirm(tag.name, count);
    const confirmBtn = this.$('[data-act="confirm-delete"]');
    if (confirmBtn) {
      if (count > 0) confirmBtn.setAttribute('disabled', '');
      else confirmBtn.removeAttribute('disabled');
    }
    const modal = this.$('#tag-delete-modal');
    if (modal) modal.open = true;
  }

  // ===== 渲染左栏：3 列标签矩阵 + 分页 =====

  #renderLeft(direction = 0, animate = true) {
    const gridHost = this.$('#tag-grid-host');
    const footHost = this.$('#tag-foot-host');
    if (!gridHost || !footHost) return;

    const c = ADMIN_COPY.tags;
    const counts = this.#tagCountMap();
    const filtered = this.#filteredSorted(counts);
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / TAG_PAGE_SIZE));
    this.#totalPages = totalPages;
    if (this.#page > totalPages && adminStore.tags.length > 0) {
      this.#page = totalPages;
      this.#syncHash();
    }

    if (!total) {
      renderInto(
        gridHost,
        html`<yukilog-empty class="stage-empty" variant="surface" text="${this.#query || this.#filter !== 'all' ? c.emptyFiltered : COMMON_COPY.status.empty}"></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.tagSummary(0, 1, 1)}</span>`);
      return;
    }

    const maxCount = Math.max(1, ...filtered.map((t) => counts.get(t.id) || 0));
    const start = (this.#page - 1) * TAG_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + TAG_PAGE_SIZE);

    renderInto(
      gridHost,
      html`
        <div class="tag-grid">
          ${pageItems.map((tag) => {
            const cnt = counts.get(tag.id) || 0;
            const pct = cnt ? Math.max(8, Math.round((cnt / maxCount) * 100)) : 0;
            const active = tag.id === this.#selectedId;
            return html`
              <button
                class="tag-card ${active ? 'is-active' : ''} ${cnt === 0 ? 'is-unused' : ''}"
                type="button"
                data-select-tag="${tag.id}"
                style="--heat:${pct}%"
              >
                <div class="tag-card-top">
                  <span class="tag-name">#${tag.name}</span>
                  <span class="tag-count ${cnt === 0 ? 'is-unused' : ''}">
                    ${cnt === 0 ? c.unusedTag : c.articleCount(cnt)}
                  </span>
                </div>
                <div class="tag-slug">/${tag.slug}</div>
                <span class="tag-heat-bar" aria-hidden="true"></span>
              </button>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.tagSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-tags" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    for (const card of gridHost.querySelectorAll('[data-select-tag]')) {
      card.addEventListener('click', () => {
        const next = card.dataset.selectTag || '';
        if (next === this.#selectedId) return;
        this.#selectedId = next;
        this.#syncHash();
        for (const el of gridHost.querySelectorAll('.tag-card')) {
          el.classList.toggle('is-active', el.dataset.selectTag === next);
        }
        this.#renderRight();
      });
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(gridHost.querySelectorAll('.tag-card'), { direction, stagger: 14, distance: 10, duration: 220 });
    }
  }

  // ===== 渲染右栏：选中标签详情与关联文章 =====

  #renderRight() {
    const headHost = this.$('#tag-detail-head');
    const bodyHost = this.$('#tag-articles-host');
    if (!headHost || !bodyHost) return;

    const c = ADMIN_COPY.tags;
    const tag = adminStore.tags.find((item) => item.id === this.#selectedId);

    if (!tag) {
      headHost.replaceChildren();
      renderInto(bodyHost, html`<div class="right-empty"><yukilog-empty text="${c.emptySelect}"></yukilog-empty></div>`);
      return;
    }

    const articles = adminStore.articles
      .filter((a) => (a.tag_ids || []).includes(tag.id))
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    const canMerge = adminStore.tags.length > 1;

    renderInto(
      headHost,
      html`
        <div class="detail-titles">
          <div class="detail-name-row">
            <h2>#${tag.name}</h2>
            <span class="detail-slug">/${tag.slug}</span>
            <yukilog-badge tone="${articles.length ? 'primary' : 'secondary'}">
              ${articles.length ? c.articleCount(articles.length) : c.unusedTag}
            </yukilog-badge>
          </div>
        </div>

        <div class="detail-ops">
          <a
            class="public-pill"
            href="/articles?tag=${encodeURIComponent(tag.slug)}"
            target="_blank"
            rel="noopener"
          >
            <span>${c.viewPublic}</span>
            <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
          </a>
          ${canMerge
            ? html`<yukilog-button size="sm" tone="secondary" pill data-act="merge-tag">${c.mergeTag}</yukilog-button>`
            : ''}
          <yukilog-button size="sm" tone="ghost" pill data-act="edit-tag">${COMMON_COPY.actions.edit}</yukilog-button>
          <button
            class="icon-del-btn"
            type="button"
            data-act="del-tag"
            data-tip="${COMMON_COPY.actions.delete}"
            aria-label="${COMMON_COPY.actions.delete}"
          >
            <yukilog-icon name="trash" size="14"></yukilog-icon>
          </button>
        </div>
      `,
    );

    headHost.querySelector('[data-act="merge-tag"]')?.addEventListener('click', () => this.#openMergeModal(tag));
    headHost.querySelector('[data-act="edit-tag"]')?.addEventListener('click', () => this.#openEditModal(tag));
    headHost.querySelector('[data-act="del-tag"]')?.addEventListener('click', () => this.#openDeleteModal(tag, articles.length));

    if (!articles.length) {
      renderInto(bodyHost, html`<div class="right-empty"><yukilog-empty text="${c.emptyArticles}"></yukilog-empty></div>`);
      return;
    }

    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const artById = new Map(articles.map((a) => [a.id, a]));

    renderInto(
      bodyHost,
      html`
        <div class="art-list">
          ${articles.map((art) => {
            const media = art.cover_media_id ? mediaMap.get(art.cover_media_id) : null;
            const coverUrl = media ? (media.thumb_url || media.card_url || media.url) : '';
            const isPub = art.status === 'published';
            return html`
              <article class="art-row">
                <a class="art-thumb" href="#/articles/${art.id}">
                  <yukilog-cover fill src="${coverUrl}" alt="${art.title}" seed="${art.slug || art.id}"></yukilog-cover>
                </a>
                <div class="art-main">
                  <div class="art-title-row">
                    <span class="art-dot ${isPub ? 'is-pub' : 'is-draft'}" aria-hidden="true"></span>
                    <a class="art-title" href="#/articles/${art.id}">${art.title}</a>
                  </div>
                  <div class="art-meta">
                    <span>/${art.slug}</span>
                    <span>·</span>
                    <span>${formatDate(art.updated_at)}</span>
                  </div>
                </div>
                <button
                  class="detach-btn"
                  type="button"
                  data-detach-art="${art.id}"
                  data-tip="${c.detachTag}"
                  aria-label="${c.detachTag}"
                >
                  <yukilog-icon name="close" size="13"></yukilog-icon>
                </button>
              </article>
            `;
          })}
        </div>
      `,
    );

    for (const btn of bodyHost.querySelectorAll('[data-detach-art]')) {
      btn.addEventListener('click', () => {
        const art = artById.get(btn.dataset.detachArt);
        if (art) void this.#detachTagFromArticle(art, tag);
      });
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.tags;

    return html`
      <div class="tag-layout">
        <!-- 左栏：标签搜索、筛选、一键清理闲置与分页网格 -->
        <section class="left-col">
          <div class="toolbar-row">
            <yukilog-input
              class="ctrl-search"
              id="tag-search"
              placeholder="${c.searchPlaceholder}"
              value="${this.#query}"
            ></yukilog-input>

            <yukilog-segmented
              id="tag-filter"
              value="${this.#filter}"
              memory-key="admin:tags-filter"
            ></yukilog-segmented>

            <yukilog-select class="ctrl-sort" id="tag-sort" align="right" placeholder="${c.sortCountDesc}"></yukilog-select>

            <div class="ctrl-right">
              <yukilog-button class="is-hidden" id="btn-clean-unused" size="sm" tone="secondary" pill>
                ${c.cleanUnused(0)}
              </yukilog-button>
              <yukilog-button tone="ink" size="sm" pill data-act="new-tag">
                <yukilog-icon name="plus" size="14"></yukilog-icon>
                ${c.newTag}
              </yukilog-button>
            </div>
          </div>

          <div class="grid-scroll" id="tag-grid-host"></div>
          <footer class="showcase-foot" id="tag-foot-host"></footer>
        </section>

        <!-- 右栏：当前标签详情、合并与关联文章 -->
        <aside class="right-panel">
          <header class="detail-head" id="tag-detail-head"></header>
          <div class="right-scroll" id="tag-articles-host"></div>
        </aside>
      </div>

      <!-- 新建 / 编辑标签弹窗 -->
      <yukilog-modal id="tag-edit-modal" size="sm" title="${c.newTag}">
        <form id="tag-edit-form" class="form-stack" novalidate>
          <yukilog-input label="${c.fieldName}" placeholder="${c.fieldNamePlaceholder}" data-tf="name"></yukilog-input>
          <yukilog-input label="${c.fieldSlug}" placeholder="${c.fieldSlugPlaceholder}" data-tf="slug"></yukilog-input>
        </form>
        <yukilog-button slot="footer" tone="ghost" pill data-act="close-edit">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" id="btn-save-tag" tone="ink" pill>${COMMON_COPY.actions.save}</yukilog-button>
      </yukilog-modal>

      <!-- 标签合并弹窗（内置实时搜索 + 网格快选，彻底告别下拉裁切） -->
      <yukilog-modal id="tag-merge-modal" size="md" title="${c.mergeTag}">
        <div class="form-stack">
          <p class="modal-desc" id="tag-merge-hint"></p>
          <div id="tag-merge-preview"></div>
          <yukilog-input id="tag-merge-search" placeholder="${c.searchPlaceholder}"></yukilog-input>
          <div id="tag-merge-list"></div>
        </div>
        <yukilog-button slot="footer" tone="ghost" pill data-act="close-merge">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" id="btn-confirm-merge" tone="ink" pill>${c.mergeConfirm}</yukilog-button>
      </yukilog-modal>

      <!-- 删除单个标签弹窗 -->
      <yukilog-modal id="tag-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="modal-desc" id="tag-delete-msg"></p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>

      <!-- 批量清理闲置标签弹窗 -->
      <yukilog-modal id="tag-clean-modal" size="sm" title="${c.cleanUnusedTitle}">
        <p class="modal-desc" id="tag-clean-msg"></p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-clean">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" id="btn-confirm-clean" tone="danger">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#ensureSelected();
    this.#syncControls();
    this.#renderLeft(0, true);
    this.#renderRight();

    this.$('#tag-search')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.#page = 1;
        this.#syncHash();
        this.#renderLeft(0, false);
      },
      { signal: this.signal },
    );

    this.$('#tag-filter')?.addEventListener(
      'change',
      (e) => {
        this.#filter = e.detail?.value || 'all';
        this.#page = 1;
        this.#syncHash();
        this.#renderLeft(0, true);
      },
      { signal: this.signal },
    );

    this.$('#tag-sort')?.addEventListener(
      'change',
      (e) => {
        this.#sort = e.detail?.value || 'count_desc';
        this.#page = 1;
        this.#syncHash();
        this.#renderLeft(0, true);
      },
      { signal: this.signal },
    );

    this.$('#btn-clean-unused')?.addEventListener('click', () => this.#openCleanUnusedModal(), { signal: this.signal });
    this.$('[data-act="new-tag"]')?.addEventListener('click', () => this.#openEditModal(null), { signal: this.signal });

    // 编辑弹窗
    const editModal = this.$('#tag-edit-modal');
    const editForm = this.$('#tag-edit-form');
    editModal?.addEventListener('close', () => { this.#editing = null; }, { signal: this.signal });
    this.$('[data-act="close-edit"]')?.addEventListener(
      'click',
      () => {
        this.#editing = null;
        if (editModal) editModal.open = false;
      },
      { signal: this.signal },
    );
    editForm?.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        void this.#saveEdit();
      },
      { signal: this.signal },
    );
    this.$('#btn-save-tag')?.addEventListener(
      'click',
      () => {
        if (editForm) editForm.requestSubmit();
        else void this.#saveEdit();
      },
      { signal: this.signal },
    );
    this.$('[data-tf="name"]')?.addEventListener(
      'input',
      (e) => {
        if (!this.#editing) return;
        this.#editing.name = e.detail?.value ?? '';
        if (!this.#editing.id && !this.#editing.slug) {
          this.#editing.slug = slugify(this.#editing.name);
          const slugEl = this.$('[data-tf="slug"]');
          if (slugEl) slugEl.value = this.#editing.slug;
        }
      },
      { signal: this.signal },
    );
    this.$('[data-tf="slug"]')?.addEventListener('input', (e) => { if (this.#editing) this.#editing.slug = e.detail?.value ?? ''; }, { signal: this.signal });

    // 合并弹窗
    const mergeModal = this.$('#tag-merge-modal');
    this.$('#tag-merge-search')?.addEventListener(
      'input',
      (e) => {
        this.#mergeQuery = e.detail?.value ?? '';
        this.#renderMergeCandidates();
      },
      { signal: this.signal },
    );
    this.$('[data-act="close-merge"]')?.addEventListener('click', () => { if (mergeModal) mergeModal.open = false; }, { signal: this.signal });
    this.$('#btn-confirm-merge')?.addEventListener('click', () => void this.#confirmMerge(), { signal: this.signal });

    // 删除弹窗
    const delModal = this.$('#tag-delete-modal');
    delModal?.addEventListener('close', () => { this.#pendingDelete = null; }, { signal: this.signal });
    this.$('[data-act="cancel-delete"]')?.addEventListener(
      'click',
      () => {
        this.#pendingDelete = null;
        if (delModal) delModal.open = false;
      },
      { signal: this.signal },
    );
    this.$('[data-act="confirm-delete"]')?.addEventListener(
      'click',
      () => {
        const target = this.#pendingDelete;
        this.#pendingDelete = null;
        if (delModal) delModal.open = false;
        if (!target || target.count > 0) return;
        void adminStore.runQuiet(async () => {
          await adminApi.deleteTag(target.tag.id);
          adminStore.removeTags([target.tag.id]);
          if (!adminStore.tags.length && this.#selectedId) {
            this.#selectedId = '';
            this.#syncHash();
          }
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );

    // 批量清理闲置弹窗
    const cleanModal = this.$('#tag-clean-modal');
    this.$('[data-act="cancel-clean"]')?.addEventListener('click', () => { if (cleanModal) cleanModal.open = false; }, { signal: this.signal });
    this.$('#btn-confirm-clean')?.addEventListener('click', () => void this.#confirmCleanUnused(), { signal: this.signal });
  }
}

defineElement('yukilog-admin-tags', YukilogAdminTags);
