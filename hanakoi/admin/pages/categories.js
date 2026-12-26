/**
 * 管理端分类管理页：<yukilog-admin-categories>
 * - 左栏（42%）：分类栏目列表（搜索 + 新建 + 直观 ↑/↓ 调公开页展示顺序 + 篇数占比条 + 编辑/安全删除）；
 * - 右栏（58%）：选中分类的关联文章面板（公开页直达 /articles?category=<slug> + 单篇快速迁往其他分类 + 一键批量迁出 + 共享翻页）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate, slugify } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';

const ART_PAGE_SIZE = 10;
const QUERY_DEFAULTS = Object.freeze({ selected: '', q: '', page: 1 });

const sheet = await loadStyleSheet(new URL('./categories.css', import.meta.url));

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

export class YukilogAdminCategories extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #query = '';
  #selectedId = '';
  #artPage = 1;
  #artTotalPages = 1;
  #reordering = false;

  #editing = null;
  #savingEdit = false;
  #pendingDelete = null;
  #batchTargetId = '';
  #batchMoving = false;

  #readParams(params) {
    this.#selectedId = params?.get('selected') || '';
    this.#query = params?.get('q') || '';
    const rawPage = Number(params?.get('page'));
    this.#artPage = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  }

  #syncHash() {
    writeHashParams(
      '#/categories',
      {
        selected: this.#selectedId,
        q: this.#query.trim(),
        page: this.#artPage,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const prevSelected = this.#selectedId;
    const prevQuery = this.#query;
    const prevPage = this.#artPage;
    this.#readParams(params || readHashParams());
    if (this.#selectedId === prevSelected && this.#query === prevQuery && this.#artPage === prevPage) return;
    if (!this.#mounted) return;
    const search = this.$('#cat-search');
    if (search && search.value !== this.#query) search.value = this.#query;
    this.#ensureSelected();
    this.#renderLeft();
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
          this.#renderLeft();
          this.#renderRight();
        }
      },
      { signal: this.signal },
    );
  }

  #sortedCategories() {
    return [...adminStore.categories].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'),
    );
  }

  #articleCountMap() {
    const map = new Map();
    for (const art of adminStore.articles) {
      map.set(art.category_id, (map.get(art.category_id) || 0) + 1);
    }
    return map;
  }

  #ensureSelected() {
    const sorted = this.#sortedCategories();
    if (!sorted.length) return;
    if (!sorted.some((c) => c.id === this.#selectedId)) {
      const hadSelection = Boolean(this.#selectedId);
      this.#selectedId = sorted[0].id;
      this.#artPage = 1;
      if (hadSelection) this.#syncHash();
    }
  }

  async #reorderCategory(catId, delta) {
    if (this.#reordering) return;
    const sorted = this.#sortedCategories();
    const idx = sorted.findIndex((c) => c.id === catId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= sorted.length) return;

    const reordered = [...sorted];
    [reordered[idx], reordered[nextIdx]] = [reordered[nextIdx], reordered[idx]];

    this.#reordering = true;
    try {
      await adminStore.runQuiet(async () => {
        // 统一规整为 1, 2, 3...，只提交 sort_order 实际发生变化的分类
        const updates = [];
        reordered.forEach((cat, i) => {
          const nextOrder = i + 1;
          if (cat.sort_order !== nextOrder) {
            updates.push(
              adminApi
                .updateCategory(cat.id, {
                  name: cat.name,
                  slug: cat.slug,
                  description: cat.description || null,
                  sort_order: nextOrder,
                })
                .then((saved) => adminStore.patchCategory(saved)),
            );
          }
        });
        await Promise.all(updates);
      }, ADMIN_COPY.categories.reorderedToast);
    } finally {
      this.#reordering = false;
      this.#renderLeft();
    }
  }

  async #moveSingleArticle(art, targetCatId) {
    if (!art || !targetCatId || targetCatId === art.category_id) return;
    const targetCat = adminStore.categories.find((c) => c.id === targetCatId);
    if (!targetCat) return;
    await adminStore.runQuiet(async () => {
      const updated = await adminApi.updateArticle(art.id, buildArticleWrite(art, { category_id: targetCatId }));
      adminStore.patchArticle(updated);
    }, ADMIN_COPY.categories.movedOneToast(targetCat.name));
  }

  #openBatchMoveModal(cat) {
    const c = ADMIN_COPY.categories;
    const others = this.#sortedCategories().filter((item) => item.id !== cat.id);
    if (!others.length) return;
    const articles = adminStore.articles.filter((a) => a.category_id === cat.id);
    this.#batchTargetId = others[0].id;

    const modal = this.$('#cat-batch-modal');
    if (modal) {
      modal.setAttribute('title', c.batchMoveTitle(cat.name));
      modal.open = true;
    }
    const hint = this.$('#cat-batch-hint');
    if (hint) hint.textContent = c.batchMoveHint(articles.length);

    this.#renderBatchTargetList(others);
  }

  #renderBatchTargetList(others) {
    const host = this.$('#cat-batch-list');
    if (!host) return;
    const counts = this.#articleCountMap();
    const c = ADMIN_COPY.categories;
    renderInto(
      host,
      html`
        <div class="choice-list">
          ${others.map((item) => {
            const active = item.id === this.#batchTargetId;
            return html`
              <button class="choice-row ${active ? 'is-active' : ''}" type="button" data-batch-id="${item.id}">
                <span class="choice-radio" aria-hidden="true">
                  ${active ? html`<yukilog-icon name="check" size="12"></yukilog-icon>` : ''}
                </span>
                <span class="choice-name">${item.name}</span>
                <span class="choice-meta">/${item.slug} · ${c.articleCount(counts.get(item.id) || 0)}</span>
              </button>
            `;
          })}
        </div>
      `,
    );
    for (const btn of host.querySelectorAll('[data-batch-id]')) {
      btn.addEventListener('click', () => {
        this.#batchTargetId = btn.dataset.batchId || '';
        this.#renderBatchTargetList(others);
      });
    }
  }

  async #confirmBatchMove() {
    if (this.#batchMoving || !this.#selectedId || !this.#batchTargetId) return;
    const c = ADMIN_COPY.categories;
    const sourceId = this.#selectedId;
    const targetCat = adminStore.categories.find((item) => item.id === this.#batchTargetId);
    if (!targetCat || sourceId === targetCat.id) return;

    const btn = this.$('#btn-confirm-batch');
    this.#batchMoving = true;
    btn?.setAttribute('loading', '');
    try {
      const moved = await adminStore.runQuiet(async () => {
        const res = await adminApi.migrateCategory(sourceId, targetCat.id);
        await adminStore.refreshTaxonomyAndArticles('categories');
        const modal = this.$('#cat-batch-modal');
        if (modal) modal.open = false;
        return Number(res?.moved_count ?? 0);
      });
      toast.success(c.batchMovedToast(moved, targetCat.name));
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      this.#batchMoving = false;
      btn?.removeAttribute('loading');
    }
  }

  #openEditModal(cat = null) {
    const c = ADMIN_COPY.categories;
    const sorted = this.#sortedCategories();
    const maxOrder = sorted.reduce((m, item) => Math.max(m, Number(item.sort_order) || 0), 0);
    this.#editing = cat
      ? {
          id: cat.id,
          name: cat.name,
          slug: cat.slug,
          description: cat.description || '',
          sort_order: cat.sort_order ?? 0,
        }
      : {
          id: null,
          name: '',
          slug: '',
          description: '',
          sort_order: maxOrder + 1,
        };

    const modal = this.$('#cat-edit-modal');
    if (modal) {
      modal.setAttribute('title', cat ? c.editCategory : c.newCategory);
      modal.open = true;
    }
    this.$('[data-cf="name"]').value = this.#editing.name;
    this.$('[data-cf="slug"]').value = this.#editing.slug;
    this.$('[data-cf="description"]').value = this.#editing.description;
    requestAnimationFrame(() => this.$('[data-cf="name"]')?.focus?.());
  }

  async #saveEdit() {
    if (this.#savingEdit || !this.#editing) return;
    const d = this.#editing;
    if (!d.name.trim()) return toast.error(ADMIN_COPY.categories.nameRequired);

    const body = {
      name: d.name.trim(),
      slug: d.slug.trim() || slugify(d.name) || `cat-${Date.now()}`,
      description: d.description.trim() || null,
      sort_order: Number(d.sort_order) || 0,
    };

    const btn = this.$('#btn-save-cat');
    this.#savingEdit = true;
    btn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const saved = d.id
          ? await adminApi.updateCategory(d.id, body)
          : await adminApi.createCategory(body);
        adminStore.patchCategory(saved);
        this.#selectedId = saved.id;
        this.#syncHash();
        this.#editing = null;
        const modal = this.$('#cat-edit-modal');
        if (modal) modal.open = false;
      }, COMMON_COPY.status.saved);
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      this.#savingEdit = false;
      btn?.removeAttribute('loading');
    }
  }

  #openDeleteModal(cat, count) {
    const c = ADMIN_COPY.categories;
    if (count > 0) {
      toast.error(c.cannotDeleteHint);
      return;
    }
    this.#pendingDelete = cat;
    const msg = this.$('#cat-delete-msg');
    if (msg) msg.textContent = c.deleteConfirm(cat.name);
    const modal = this.$('#cat-delete-modal');
    if (modal) modal.open = true;
  }

  #renderLeft() {
    const host = this.$('#cat-list-host');
    const countEl = this.$('#cat-total-count');
    if (!host) return;

    const c = ADMIN_COPY.categories;
    const sorted = this.#sortedCategories();
    const counts = this.#articleCountMap();
    const totalArticles = Math.max(1, adminStore.articles.length);
    const q = this.#query.trim().toLowerCase();
    const list = sorted.filter((item) => {
      if (!q) return true;
      return `${item.name} ${item.slug} ${item.description || ''}`.toLowerCase().includes(q);
    });

    if (countEl) countEl.textContent = String(sorted.length);

    if (!list.length) {
      renderInto(host, html`<div class="left-empty"><yukilog-empty text="${q ? c.emptyFiltered : COMMON_COPY.status.empty}"></yukilog-empty></div>`);
      return;
    }

    const canReorder = !q;

    renderInto(
      host,
      html`
        <div class="cat-list">
          ${list.map((item, idx) => {
            const count = counts.get(item.id) || 0;
            const pct = Math.max(count ? 6 : 0, Math.round((count / totalArticles) * 100));
            const active = item.id === this.#selectedId;
            return html`
              <article class="cat-item ${active ? 'is-active' : ''}" data-select-cat="${item.id}" style="--bar:${pct}%">
                <div class="cat-item-top">
                  <span class="cat-no">${String(idx + 1).padStart(2, '0')}</span>
                  <div class="cat-info">
                    <div class="cat-name-row">
                      <strong class="cat-name">${item.name}</strong>
                      <span class="cat-slug">/${item.slug}</span>
                    </div>
                    ${item.description ? html`<p class="cat-desc">${item.description}</p>` : ''}
                  </div>
                  <span class="cat-count-pill ${count ? '' : 'is-zero'}">${c.articleCount(count)}</span>
                </div>

                <div class="cat-item-foot">
                  <div class="cat-bar-track" aria-hidden="true"><span class="cat-bar-fill"></span></div>
                  <div class="cat-item-ops" data-stop>
                    ${canReorder
                      ? html`
                          <button class="mini-btn" type="button" data-move-cat="${item.id}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} aria-label="${COMMON_COPY.order.moveUp}">↑</button>
                          <button class="mini-btn" type="button" data-move-cat="${item.id}" data-dir="1" ${idx === list.length - 1 ? 'disabled' : ''} aria-label="${COMMON_COPY.order.moveDown}">↓</button>
                        `
                      : ''}
                    <button class="mini-btn" type="button" data-edit-cat="${item.id}" aria-label="${COMMON_COPY.actions.edit}">
                      <yukilog-icon name="sliders" size="13"></yukilog-icon>
                    </button>
                    <button
                      class="mini-btn is-danger ${count > 0 ? 'is-locked' : ''}"
                      type="button"
                      data-del-cat="${item.id}"
                      data-count="${count}"
                      data-tip="${count > 0 ? c.cannotDeleteHint : COMMON_COPY.actions.delete}"
                      aria-label="${COMMON_COPY.actions.delete}"
                    >
                      <yukilog-icon name="trash" size="13"></yukilog-icon>
                    </button>
                  </div>
                </div>
              </article>
            `;
          })}
        </div>
      `,
    );

    for (const el of host.querySelectorAll('[data-stop]')) {
      el.addEventListener('click', (e) => e.stopPropagation());
    }
    for (const card of host.querySelectorAll('[data-select-cat]')) {
      card.addEventListener('click', () => {
        if (card.dataset.selectCat === this.#selectedId) return;
        this.#selectedId = card.dataset.selectCat;
        this.#artPage = 1;
        this.#syncHash();
        this.#renderLeft();
        this.#renderRight();
      });
    }
    for (const btn of host.querySelectorAll('[data-move-cat]')) {
      btn.addEventListener('click', () => {
        void this.#reorderCategory(btn.dataset.moveCat, Number(btn.dataset.dir));
      });
    }
    for (const btn of host.querySelectorAll('[data-edit-cat]')) {
      btn.addEventListener('click', () => {
        const cat = adminStore.categories.find((x) => x.id === btn.dataset.editCat);
        if (cat) this.#openEditModal(cat);
      });
    }
    for (const btn of host.querySelectorAll('[data-del-cat]')) {
      btn.addEventListener('click', () => {
        const cat = adminStore.categories.find((x) => x.id === btn.dataset.delCat);
        if (cat) this.#openDeleteModal(cat, Number(btn.dataset.count) || 0);
      });
    }
  }

  #renderRight() {
    const headHost = this.$('#cat-detail-head');
    const bodyHost = this.$('#cat-articles-host');
    const footHost = this.$('#cat-articles-foot');
    if (!headHost || !bodyHost || !footHost) return;

    const c = ADMIN_COPY.categories;
    const cat = adminStore.categories.find((item) => item.id === this.#selectedId);

    if (!cat) {
      headHost.replaceChildren();
      renderInto(bodyHost, html`<div class="right-empty"><yukilog-empty text="${c.emptySelect}"></yukilog-empty></div>`);
      footHost.replaceChildren();
      return;
    }

    const articles = adminStore.articles
      .filter((a) => a.category_id === cat.id)
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    const otherCats = this.#sortedCategories().filter((item) => item.id !== cat.id);

    renderInto(
      headHost,
      html`
        <div class="detail-titles">
          <div class="detail-name-row">
            <h2>${cat.name}</h2>
            <span class="detail-slug">/${cat.slug}</span>
            <yukilog-badge tone="primary">${c.articleCount(articles.length)}</yukilog-badge>
          </div>
          ${cat.description ? html`<p class="detail-desc">${cat.description}</p>` : ''}
        </div>
        <div class="detail-ops">
          <a
            class="public-pill"
            href="/articles?category=${encodeURIComponent(cat.slug)}"
            target="_blank"
            rel="noopener"
          >
            <span>${c.viewPublic}</span>
            <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
          </a>
          ${articles.length > 0 && otherCats.length > 0
            ? html`<yukilog-button size="sm" tone="secondary" pill data-act="batch-move">${c.batchMove}</yukilog-button>`
            : ''}
          <yukilog-button size="sm" tone="ghost" pill data-act="edit-selected">${COMMON_COPY.actions.edit}</yukilog-button>
        </div>
      `,
    );

    headHost.querySelector('[data-act="batch-move"]')?.addEventListener('click', () => this.#openBatchMoveModal(cat));
    headHost.querySelector('[data-act="edit-selected"]')?.addEventListener('click', () => this.#openEditModal(cat));

    const total = articles.length;
    const totalPages = Math.max(1, Math.ceil(total / ART_PAGE_SIZE));
    this.#artTotalPages = totalPages;
    if (this.#artPage > totalPages && adminStore.articles.length > 0) {
      this.#artPage = totalPages;
      this.#syncHash();
    }

    if (!total) {
      renderInto(bodyHost, html`<div class="right-empty"><yukilog-empty text="${c.emptyArticles}"></yukilog-empty></div>`);
      renderInto(footHost, html`<span class="foot-count">${c.articlesSummary(0, 1, 1)}</span>`);
      return;
    }

    const start = (this.#artPage - 1) * ART_PAGE_SIZE;
    const pageItems = articles.slice(start, start + ART_PAGE_SIZE);
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const artById = new Map(pageItems.map((a) => [a.id, a]));

    renderInto(
      bodyHost,
      html`
        <div class="art-list">
          ${pageItems.map((art) => {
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
                ${otherCats.length
                  ? html`<yukilog-select
                      class="art-move-sel"
                      align="right"
                      placeholder="${c.movePlaceholder}"
                      data-move-art="${art.id}"
                    ></yukilog-select>`
                  : ''}
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.articlesSummary(total, this.#artPage, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-cat-arts" page="${this.#artPage}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    const moveOpts = otherCats.map((item) => ({ value: item.id, label: c.moveToOption(item.name) }));
    for (const sel of bodyHost.querySelectorAll('[data-move-art]')) {
      sel.options = moveOpts;
      sel.value = '';
      sel.addEventListener('change', (e) => {
        const art = artById.get(sel.dataset.moveArt);
        const targetId = e.detail?.value || '';
        if (art && targetId) void this.#moveSingleArticle(art, targetId);
      });
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      const next = Math.max(1, Math.min(this.#artTotalPages, Number(e.detail?.page) || 1));
      if (next === this.#artPage) return;
      this.#artPage = next;
      this.#syncHash();
      this.#renderRight();
    });
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.categories;

    return html`
      <div class="cat-layout">
        <!-- 左栏：分类栏目列表 -->
        <aside class="left-panel">
          <header class="left-head">
            <div class="left-title-row">
              <h2>${c.title}</h2>
              <span class="count-pill" id="cat-total-count">0</span>
            </div>
            <yukilog-button tone="ink" size="sm" pill data-act="new-cat">
              <yukilog-icon name="plus" size="14"></yukilog-icon>
              ${c.newCategory}
            </yukilog-button>
          </header>
          <div class="left-search">
            <yukilog-input id="cat-search" placeholder="${c.searchPlaceholder}" value="${this.#query}"></yukilog-input>
          </div>
          <div class="left-scroll" id="cat-list-host"></div>
        </aside>

        <!-- 右栏：当前分类的归属文章管理 -->
        <section class="right-panel">
          <header class="detail-head" id="cat-detail-head"></header>
          <div class="right-scroll" id="cat-articles-host"></div>
          <footer class="right-foot" id="cat-articles-foot"></footer>
        </section>
      </div>

      <!-- 新建 / 编辑分类弹窗 -->
      <yukilog-modal id="cat-edit-modal" size="sm" title="${c.newCategory}">
        <form id="cat-edit-form" class="form-stack" novalidate>
          <yukilog-input label="${c.fieldName}" placeholder="${c.fieldNamePlaceholder}" data-cf="name"></yukilog-input>
          <yukilog-input label="${c.fieldSlug}" placeholder="${c.fieldSlugPlaceholder}" data-cf="slug"></yukilog-input>
          <yukilog-input label="${c.fieldDesc}" placeholder="${c.fieldDescPlaceholder}" data-cf="description"></yukilog-input>
        </form>
        <yukilog-button slot="footer" tone="ghost" pill data-act="close-edit">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" id="btn-save-cat" tone="ink" pill>${COMMON_COPY.actions.save}</yukilog-button>
      </yukilog-modal>

      <!-- 批量迁出文章弹窗 -->
      <yukilog-modal id="cat-batch-modal" size="md" title="${c.batchMove}">
        <div class="form-stack">
          <p class="modal-desc" id="cat-batch-hint"></p>
          <div id="cat-batch-list"></div>
        </div>
        <yukilog-button slot="footer" tone="ghost" pill data-act="close-batch">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" id="btn-confirm-batch" tone="ink" pill>${c.batchMoveConfirm}</yukilog-button>
      </yukilog-modal>

      <!-- 删除分类确认弹窗 -->
      <yukilog-modal id="cat-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="modal-desc" id="cat-delete-msg"></p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    this.#ensureSelected();
    this.#renderLeft();
    this.#renderRight();

    this.$('#cat-search')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.#syncHash();
        this.#renderLeft();
      },
      { signal: this.signal },
    );

    this.$('[data-act="new-cat"]')?.addEventListener('click', () => this.#openEditModal(null), { signal: this.signal });

    const editModal = this.$('#cat-edit-modal');
    const editForm = this.$('#cat-edit-form');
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
    this.$('#btn-save-cat')?.addEventListener(
      'click',
      () => {
        if (editForm) editForm.requestSubmit();
        else void this.#saveEdit();
      },
      { signal: this.signal },
    );

    this.$('[data-cf="name"]')?.addEventListener(
      'input',
      (e) => {
        if (!this.#editing) return;
        this.#editing.name = e.detail?.value ?? '';
        if (!this.#editing.id && !this.#editing.slug) {
          this.#editing.slug = slugify(this.#editing.name);
          const slugEl = this.$('[data-cf="slug"]');
          if (slugEl) slugEl.value = this.#editing.slug;
        }
      },
      { signal: this.signal },
    );
    this.$('[data-cf="slug"]')?.addEventListener('input', (e) => { if (this.#editing) this.#editing.slug = e.detail?.value ?? ''; }, { signal: this.signal });
    this.$('[data-cf="description"]')?.addEventListener('input', (e) => { if (this.#editing) this.#editing.description = e.detail?.value ?? ''; }, { signal: this.signal });

    // 批量迁移弹窗
    const batchModal = this.$('#cat-batch-modal');
    this.$('[data-act="close-batch"]')?.addEventListener('click', () => { if (batchModal) batchModal.open = false; }, { signal: this.signal });
    this.$('#btn-confirm-batch')?.addEventListener('click', () => void this.#confirmBatchMove(), { signal: this.signal });

    // 删除弹窗
    const delModal = this.$('#cat-delete-modal');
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
        if (!target) return;
        void adminStore.runQuiet(async () => {
          await adminApi.deleteCategory(target.id);
          adminStore.removeCategory(target.id);
          if (!adminStore.categories.length) {
            this.#selectedId = '';
            this.#artPage = 1;
            this.#syncHash();
          }
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-categories', YukilogAdminCategories);
