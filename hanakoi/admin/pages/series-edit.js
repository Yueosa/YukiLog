/**
 * 管理端独立系列编辑 & 可视化分章大纲工作台：<yukilog-admin-series-edit>
 * - 顶栏：全站共享 <yukilog-back-pill> 来源感知返回 + 形态徽标 + 公开页直达 + 一键保存（支持 Ctrl+S）；
 * - 左栏（34%）：紧凑封面横条卡（接入用途分类 <yukilog-media-picker>）+ 系列元数据（名称 / Slug / 简介 / 精选）；
 * - 右栏（66%）：可视化分章大纲编排舞台（新建/排序/改名/解散分章、批量收录文章弹窗、跨章转移、原位编辑 series_title、无章纯篇/双层章卷双形态自适应）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { slugify } from '../../shared/core/format.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../components/dispatch-modal.js';
import { adminStore } from '../state/store.js';
import { classifyMediaList } from '../state/media-usage.js';

const sheet = await loadStyleSheet(new URL('./series-edit.css', import.meta.url));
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

function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export class YukilogAdminSeriesEdit extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['series-id'];

  #mounted = false;
  #loadedId = '__init__';
  #loadingOutline = false;
  #saving = false;
  #savedSnapshot = '';
  #dragState = null; // { kind: 'chapter', groupId } | { kind: 'article', articleId, fromGroupId }

  #draft = this.#blankDraft();
  #groups = []; // [{ id: uuid, title: string, articleIds: uuid[] }]
  #unassignedIds = []; // uuid[]
  #seriesTitles = new Map(); // articleId -> string
  #initialMemberIds = new Set(); // uuid

  // 文章多选收录弹窗状态
  #pickerTargetGroupId = null; // null = 未分章, string = 指定章 id
  #pickerQuery = '';
  #pickerSelected = new Set();

  #blankDraft() {
    return {
      id: null,
      name: '',
      slug: '',
      description: '',
      cover_media_id: null,
      featured: false,
    };
  }

  onConnect() {
    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity' || kind === 'dispatches-changed') return;
        if (!this.#mounted) return;
        const id = this.getAttribute('series-id') || '';
        // 首次直接深链进入编辑页时，等 adminStore 加载完毕补载系列
        if (id && !this.#draft.id && adminStore.series.some((s) => s.id === id)) {
          this.#loadedId = '__reload__';
          void this.#syncSeries();
          return;
        }
        this.#syncHeaderState();
        this.#syncCoverStrip();
        this.#renderOutline();
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void this.#saveAll();
        }
      },
      { signal: this.signal },
    );

    void this.#syncSeries();
  }

  onDisconnect() {
    this.#dragState = null;
  }

  #snapshotState() {
    const memberIds = this.#allMemberIds();
    const seriesTitles = {};
    for (const aid of memberIds) {
      seriesTitles[aid] = String(this.#seriesTitles.get(aid) ?? '');
    }
    return JSON.stringify({
      draft: {
        name: String(this.#draft.name ?? ''),
        slug: String(this.#draft.slug ?? ''),
        description: String(this.#draft.description ?? ''),
        cover_media_id: this.#draft.cover_media_id || null,
        featured: Boolean(this.#draft.featured),
      },
      groups: this.#groups.map((g) => ({
        id: g.id,
        title: String(g.title ?? ''),
        articleIds: [...g.articleIds],
      })),
      unassignedIds: [...this.#unassignedIds],
      seriesTitles,
    });
  }

  #markClean() {
    this.#savedSnapshot = this.#snapshotState();
    window.dispatchEvent(new Event('yukilog:dirty-change'));
  }

  #notifyDirty() {
    window.dispatchEvent(new Event('yukilog:dirty-change'));
  }

  hasUnsavedChanges() {
    if (!this.#savedSnapshot) return false;
    return this.#snapshotState() !== this.#savedSnapshot;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'series-id') {
      void this.#syncSeries();
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  #allMemberIds() {
    const ordered = [];
    const seen = new Set();
    for (const g of this.#groups) {
      for (const aid of g.articleIds) {
        if (!seen.has(aid)) {
          seen.add(aid);
          ordered.push(aid);
        }
      }
    }
    for (const aid of this.#unassignedIds) {
      if (!seen.has(aid)) {
        seen.add(aid);
        ordered.push(aid);
      }
    }
    return ordered;
  }

  async #syncSeries() {
    const id = this.getAttribute('series-id') || '';
    if (id === this.#loadedId) return;
    this.#loadedId = id;
    this.#savedSnapshot = '';
    this.#dragState = null;
    this.$('#series-back-pill')?.refresh?.();

    if (!id) {
      this.#draft = this.#blankDraft();
      this.#groups = [];
      this.#unassignedIds = [];
      this.#seriesTitles = new Map();
      this.#initialMemberIds = new Set();
      this.#loadingOutline = false;
      this.#markClean();
      if (this.#mounted) this.#syncAllViews();
      return;
    }

    const found = adminStore.series.find((s) => s.id === id);
    if (!found) {
      this.#notifyDirty();
      if (this.#mounted) this.#syncAllViews();
      return;
    }

    this.#draft = {
      id: found.id,
      name: found.name,
      slug: found.slug,
      description: found.description || '',
      cover_media_id: found.cover_media_id || null,
      featured: Boolean(found.featured),
    };

    // 先根据本地 articles 算出成员和短标题，再拉取后端章-节大纲
    const members = adminStore.articles
      .filter((a) => a.series_id === found.id)
      .sort((a, b) => (a.series_order ?? 9999) - (b.series_order ?? 9999));

    this.#initialMemberIds = new Set(members.map((a) => a.id));
    this.#seriesTitles = new Map(members.map((a) => [a.id, a.series_title || '']));
    this.#groups = [];
    this.#unassignedIds = members.map((a) => a.id);
    this.#loadingOutline = true;
    this.#notifyDirty();
    if (this.#mounted) this.#syncAllViews();

    try {
      const outline = await adminApi.getSeriesOutline(found.id);
      if (this.#loadedId !== id) return;
      const assigned = new Set();
      this.#groups = (outline || []).map((g) => {
        const secs = [...(g.sections || [])]
          .sort((a, b) => (a.number ?? 0) - (b.number ?? 0))
          .map((s) => s.article_id)
          .filter((aid) => {
            if (assigned.has(aid)) return false;
            assigned.add(aid);
            return true;
          });
        return { id: g.id, title: g.title || '', articleIds: secs };
      });
      this.#unassignedIds = members.map((a) => a.id).filter((aid) => !assigned.has(aid));
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.series.outlineLoadFailed);
    } finally {
      if (this.#loadedId !== id) return;
      this.#loadingOutline = false;
      this.#markClean();
      if (this.#mounted) {
        this.#syncHeaderState();
        this.#renderOutline();
      }
    }
  }

  #syncAllViews() {
    this.#syncHeaderState();
    this.#syncCoverStrip();
    this.#syncMetaInputs();
    this.#renderOutline();
  }

  #syncHeaderState() {
    const c = ADMIN_COPY.series;
    const totalArticles = this.#allMemberIds().length;
    const chapterCount = this.#groups.length;

    const modeBadge = this.$('#series-mode-badge');
    if (modeBadge) {
      modeBadge.textContent = `${chapterCount > 0 ? c.modeChapters : c.modeFlat} · ${c.outlineStats(chapterCount, totalArticles)}`;
      modeBadge.classList.toggle('is-chapters', chapterCount > 0);
    }

    const statsEl = this.$('#outline-stats');
    if (statsEl) {
      statsEl.textContent = c.outlineStats(chapterCount, totalArticles);
    }

    const pubLink = this.$('#series-public-link');
    if (pubLink) {
      const canShow = Boolean(this.#draft.id && this.#draft.slug);
      pubLink.classList.toggle('is-hidden', !canShow);
      if (canShow) pubLink.setAttribute('href', `/series/${this.#draft.slug}`);
    }

    const pushBtn = this.$('#series-push-btn');
    if (pushBtn) {
      const canPush = Boolean(
        this.#draft?.id &&
          adminStore.articles.some(
            (a) => a.series_id === this.#draft.id && a.status === 'published',
          ),
      );
      pushBtn.classList.toggle('is-hidden', !canPush);
      pushBtn.toggleAttribute('disabled', this.#saving);
    }

    const saveBtn = this.$('#btn-save-all');
    if (saveBtn) {
      saveBtn.textContent = this.#draft.id ? c.saveAll : c.createAll;
      if (this.#saving) saveBtn.setAttribute('loading', '');
      else saveBtn.removeAttribute('loading');
    }
  }

  #syncMetaInputs() {
    const nameEl = this.$('[data-f="name"]');
    if (nameEl && nameEl.value !== this.#draft.name) nameEl.value = this.#draft.name;

    const slugEl = this.$('[data-f="slug"]');
    if (slugEl && slugEl.value !== this.#draft.slug) slugEl.value = this.#draft.slug;

    const descEl = this.$('[data-f="description"]');
    if (descEl && descEl.value !== this.#draft.description) descEl.value = this.#draft.description;

    const toggle = this.$('#series-featured-toggle');
    if (toggle) {
      if (this.#draft.featured) toggle.setAttribute('checked', '');
      else toggle.removeAttribute('checked');
    }
  }

  #syncCoverStrip() {
    const host = this.$('#series-cover-strip');
    if (!host) return;
    const c = ADMIN_COPY.series;
    const cover = this.#draft.cover_media_id
      ? adminStore.media.find((m) => m.id === this.#draft.cover_media_id)
      : null;
    const coverUrl = cover ? (cover.card_url || cover.url || '') : '';
    const count = this.#allMemberIds().length;

    renderInto(
      host,
      html`
        <button class="cover-stage" type="button" data-act="pick-cover" aria-label="${cover ? c.changeCover : c.pickCover}">
          <yukilog-cover src="${coverUrl}" alt="${this.#draft.name || c.fieldCover}" ratio="16 / 10" seed="${this.#draft.slug || 'series'}"></yukilog-cover>
          ${!coverUrl
            ? html`<span class="cover-thumb-empty">
                <yukilog-icon name="media" size="24"></yukilog-icon>
                <span>${c.pickCover}</span>
              </span>`
            : ''}
          <span class="cover-corner-badges">
            <span class="cover-glass-pill">${c.chapterCount(count)}</span>
            ${this.#draft.featured ? html`<span class="cover-glass-pill is-featured">${c.filterFeatured}</span>` : ''}
          </span>
        </button>

        <div class="cover-bar">
          <span class="cover-slug-hint">${this.#draft.slug ? `/series/${this.#draft.slug}` : '/series/…'}</span>
          <div class="cover-ops">
            <yukilog-button size="sm" tone="secondary" data-act="pick-cover">${cover ? c.changeCover : c.pickCover}</yukilog-button>
            ${cover ? html`<yukilog-button size="sm" tone="ghost" data-act="clear-cover">${c.clearCover}</yukilog-button>` : ''}
          </div>
        </div>
      `,
    );

    const picker = this.$('yukilog-media-picker');
    for (const btn of host.querySelectorAll('[data-act="pick-cover"]')) {
      btn.addEventListener('click', () => {
        if (!picker) return;
        picker.media = classifyMediaList(adminStore.media, adminStore);
        picker.setSelected(this.#draft.cover_media_id);
        picker.open = true;
      });
    }
    host.querySelector('[data-act="clear-cover"]')?.addEventListener('click', () => {
      this.#draft.cover_media_id = null;
      this.#syncCoverStrip();
      this.#notifyDirty();
    });
  }

  // ===== 大纲编排操作 =====

  #addChapter() {
    const c = ADMIN_COPY.series;
    const newId = generateUuid();
    this.#groups = [
      ...this.#groups,
      {
        id: newId,
        title: c.newChapterDefaultTitle(this.#groups.length + 1),
        articleIds: [],
      },
    ];
    this.#syncHeaderState();
    this.#renderOutline();
    this.#notifyDirty();
    requestAnimationFrame(() => {
      const input = this.$(`input.chapter-title-input[data-group-id="${newId}"]`);
      input?.focus();
      input?.select();
    });
  }

  #moveChapter(index, delta) {
    const next = index + delta;
    if (next < 0 || next >= this.#groups.length) return;
    const list = [...this.#groups];
    [list[index], list[next]] = [list[next], list[index]];
    this.#groups = list;
    this.#renderOutline();
    this.#notifyDirty();
  }

  #moveChapterToPosition(sourceGroupId, targetGroupId, position = 'after') {
    if (!sourceGroupId || !targetGroupId || sourceGroupId === targetGroupId) return false;
    const beforeSnap = this.#snapshotState();
    const source = this.#groups.find((g) => g.id === sourceGroupId);
    if (!source) return false;
    const rest = this.#groups.filter((g) => g.id !== sourceGroupId);
    const idx = rest.findIndex((g) => g.id === targetGroupId);
    if (idx < 0) return false;
    rest.splice(position === 'before' ? idx : idx + 1, 0, source);
    this.#groups = rest;
    if (this.#snapshotState() === beforeSnap) return false;
    this.#renderOutline();
    this.#notifyDirty();
    return true;
  }

  #dissolveChapter(groupId) {
    const target = this.#groups.find((g) => g.id === groupId);
    if (!target) return;
    if (target.articleIds.length) {
      const merged = [...this.#unassignedIds];
      for (const aid of target.articleIds) {
        if (!merged.includes(aid)) merged.push(aid);
      }
      this.#unassignedIds = merged;
    }
    this.#groups = this.#groups.filter((g) => g.id !== groupId);
    this.#syncHeaderState();
    this.#syncCoverStrip();
    this.#renderOutline();
    this.#notifyDirty();
  }

  #moveArticleInList(groupId, index, delta) {
    if (groupId) {
      const g = this.#groups.find((item) => item.id === groupId);
      if (!g) return;
      const next = index + delta;
      if (next < 0 || next >= g.articleIds.length) return;
      const arr = [...g.articleIds];
      [arr[index], arr[next]] = [arr[next], arr[index]];
      g.articleIds = arr;
    } else {
      const next = index + delta;
      if (next < 0 || next >= this.#unassignedIds.length) return;
      const arr = [...this.#unassignedIds];
      [arr[index], arr[next]] = [arr[next], arr[index]];
      this.#unassignedIds = arr;
    }
    this.#renderOutline();
    this.#notifyDirty();
  }

  #moveArticleToPosition(articleId, targetGroupId, targetArticleId = null, position = 'after') {
    if (!articleId) return false;
    if (targetArticleId && targetArticleId === articleId) return false;
    const beforeSnap = this.#snapshotState();

    for (const g of this.#groups) {
      g.articleIds = g.articleIds.filter((id) => id !== articleId);
    }
    this.#unassignedIds = this.#unassignedIds.filter((id) => id !== articleId);

    const targetGroup = targetGroupId ? this.#groups.find((g) => g.id === targetGroupId) : null;
    const list = targetGroup ? [...targetGroup.articleIds] : [...this.#unassignedIds];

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
    else this.#unassignedIds = list;

    if (this.#snapshotState() === beforeSnap) return false;
    this.#syncHeaderState();
    this.#renderOutline();
    this.#notifyDirty();
    return true;
  }

  #transferArticle(articleId, targetGroupId) {
    // 先从原位置移除
    for (const g of this.#groups) {
      g.articleIds = g.articleIds.filter((id) => id !== articleId);
    }
    this.#unassignedIds = this.#unassignedIds.filter((id) => id !== articleId);

    // 放入目标章或未分章
    if (targetGroupId) {
      const target = this.#groups.find((g) => g.id === targetGroupId);
      if (target) target.articleIds = [...target.articleIds, articleId];
      else this.#unassignedIds = [...this.#unassignedIds, articleId];
    } else {
      this.#unassignedIds = [...this.#unassignedIds, articleId];
    }
    this.#renderOutline();
    this.#notifyDirty();
  }

  #removeArticleFromSeries(articleId) {
    for (const g of this.#groups) {
      g.articleIds = g.articleIds.filter((id) => id !== articleId);
    }
    this.#unassignedIds = this.#unassignedIds.filter((id) => id !== articleId);
    this.#syncHeaderState();
    this.#syncCoverStrip();
    this.#renderOutline();
    this.#notifyDirty();
  }

  // ===== 批量收录文章弹窗 =====

  #openArticlePicker(targetGroupId = null) {
    this.#pickerTargetGroupId = targetGroupId;
    this.#pickerQuery = '';
    this.#pickerSelected = new Set();
    const search = this.$('#art-picker-search');
    if (search) search.value = '';
    this.#renderArticlePickerList();
    const modal = this.$('#art-picker-modal');
    if (modal) modal.open = true;
  }

  #renderArticlePickerList() {
    const host = this.$('#art-picker-list');
    const confirmBtn = this.$('#art-picker-confirm');
    if (!host) return;

    const c = ADMIN_COPY.series;
    const existingSet = new Set(this.#allMemberIds());
    const seriesNameMap = new Map(adminStore.series.map((s) => [s.id, s.name]));
    const catMap = new Map(adminStore.categories.map((cat) => [cat.id, cat.name]));
    const q = this.#pickerQuery.trim().toLowerCase();

    const candidates = adminStore.articles.filter((art) => {
      if (existingSet.has(art.id)) return false;
      if (q && !`${art.title} ${art.slug}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (confirmBtn) {
      confirmBtn.textContent = c.pickerConfirm(this.#pickerSelected.size);
      if (this.#pickerSelected.size) confirmBtn.removeAttribute('disabled');
      else confirmBtn.setAttribute('disabled', '');
    }

    if (!candidates.length) {
      renderInto(host, html`<yukilog-empty text="${c.pickerEmpty}"></yukilog-empty>`);
      return;
    }

    renderInto(
      host,
      html`
        <div class="picker-list">
          ${candidates.map((art) => {
            const checked = this.#pickerSelected.has(art.id);
            const otherSeries = art.series_id && art.series_id !== this.#draft.id
              ? seriesNameMap.get(art.series_id) || ''
              : '';
            return html`
              <button class="picker-row ${checked ? 'is-checked' : ''}" type="button" data-pick-id="${art.id}">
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
          })}
        </div>
      `,
    );

    for (const row of host.querySelectorAll('[data-pick-id]')) {
      row.addEventListener('click', () => {
        const aid = row.dataset.pickId;
        if (!aid) return;
        if (this.#pickerSelected.has(aid)) this.#pickerSelected.delete(aid);
        else this.#pickerSelected.add(aid);
        this.#renderArticlePickerList();
      });
    }
  }

  #confirmArticlePicker() {
    const picked = [...this.#pickerSelected];
    const modal = this.$('#art-picker-modal');
    if (modal) modal.open = false;
    if (!picked.length) return;

    const artMap = new Map(adminStore.articles.map((a) => [a.id, a]));
    for (const aid of picked) {
      if (!this.#seriesTitles.has(aid)) {
        this.#seriesTitles.set(aid, artMap.get(aid)?.series_title || '');
      }
    }

    if (this.#pickerTargetGroupId) {
      const target = this.#groups.find((g) => g.id === this.#pickerTargetGroupId);
      if (target) {
        target.articleIds = [...target.articleIds, ...picked.filter((id) => !target.articleIds.includes(id))];
      }
    } else {
      this.#unassignedIds = [...this.#unassignedIds, ...picked.filter((id) => !this.#unassignedIds.includes(id))];
    }

    this.#pickerSelected.clear();
    this.#syncHeaderState();
    this.#syncCoverStrip();
    this.#renderOutline();
    this.#notifyDirty();
  }

  // ===== 渲染大纲树 =====

  #renderArticleRow(articleId, index, total, groupId, artMap) {
    const c = ADMIN_COPY.series;
    const art = artMap.get(articleId);
    const title = art?.title || articleId;
    const isPublished = art?.status === 'published';
    const shortTitle = this.#seriesTitles.get(articleId) ?? (art?.series_title || '');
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
          ${this.#groups.length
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

  #renderOutline() {
    const host = this.$('#outline-body');
    if (!host) return;
    const c = ADMIN_COPY.series;

    if (this.#loadingOutline) {
      renderInto(host, html`<div class="outline-empty"><yukilog-skeleton lines="5" height="28"></yukilog-skeleton></div>`);
      return;
    }

    const totalArticles = this.#allMemberIds().length;
    if (!this.#groups.length && !totalArticles) {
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
      host.querySelector('[data-empty-add-chapter]')?.addEventListener('click', () => this.#addChapter());
      host.querySelector('[data-empty-add-article]')?.addEventListener('click', () => this.#openArticlePicker(null));
      return;
    }

    const artMap = new Map(adminStore.articles.map((a) => [a.id, a]));
    const hasChapters = this.#groups.length > 0;

    renderInto(
      host,
      html`
        <div class="outline-stack">
          ${this.#groups.map(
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
                      ${gIdx === this.#groups.length - 1 ? 'disabled' : ''}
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
                        this.#renderArticleRow(aid, sIdx, group.articleIds.length, group.id, artMap),
                      )
                    : html`<div class="chapter-empty">${c.emptyChapter}</div>`}
                </div>
              </section>
            `,
          )}

          ${!hasChapters || this.#unassignedIds.length
            ? html`
                <section class="unassigned-card" data-unassigned-card>
                  <header class="unassigned-head">
                    <div class="unassigned-titles">
                      <h3>${c.unassignedArticles}</h3>
                      <span class="chapter-count">${c.chapterCount(this.#unassignedIds.length)}</span>
                    </div>
                    <p class="unassigned-hint">${hasChapters ? c.unassignedMixedHint : c.unassignedFlatHint}</p>
                  </header>
                  <div class="section-list">
                    ${this.#unassignedIds.map((aid, idx) =>
                      this.#renderArticleRow(aid, idx, this.#unassignedIds.length, '', artMap),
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
        const g = this.#groups.find((item) => item.id === input.dataset.groupId);
        if (g) {
          g.title = input.value;
          this.#notifyDirty();
        }
      });
      input.addEventListener('blur', () => {
        const nextOpts = [
          { value: '', label: c.moveToUnassigned },
          ...this.#groups.map((g, i) => ({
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
        this.#seriesTitles.set(input.dataset.shortFor, input.value);
        this.#notifyDirty();
      });
    }

    // 绑定转移归属下拉选项
    const transferOptions = [
      { value: '', label: c.moveToUnassigned },
      ...this.#groups.map((g, i) => ({
        value: g.id,
        label: g.title.trim() || c.newChapterDefaultTitle(i + 1),
      })),
    ];
    for (const sel of host.querySelectorAll('yukilog-select[data-transfer-article]')) {
      sel.options = transferOptions;
      sel.value = sel.getAttribute('value') || '';
      sel.addEventListener('change', (e) => {
        this.#transferArticle(sel.dataset.transferArticle, e.detail?.value || '');
      });
    }

    // 绑定章操作
    for (const btn of host.querySelectorAll('[data-add-to-group]')) {
      btn.addEventListener('click', () => this.#openArticlePicker(btn.dataset.addToGroup));
    }
    for (const btn of host.querySelectorAll('[data-ch-move]')) {
      btn.addEventListener('click', () => {
        this.#moveChapter(Number(btn.dataset.chMove), Number(btn.dataset.dir));
      });
    }
    for (const btn of host.querySelectorAll('[data-ch-dissolve]')) {
      btn.addEventListener('click', () => this.#dissolveChapter(btn.dataset.chDissolve));
    }

    // 绑定文章排序与移出
    for (const btn of host.querySelectorAll('[data-sec-move]')) {
      btn.addEventListener('click', () => {
        this.#moveArticleInList(
          btn.dataset.groupId || '',
          Number(btn.dataset.idx),
          Number(btn.dataset.dir),
        );
      });
    }
    for (const btn of host.querySelectorAll('[data-sec-remove]')) {
      btn.addEventListener('click', () => this.#removeArticleFromSeries(btn.dataset.secRemove));
    }

    this.#bindOutlineDnd(host);
  }

  #clearDropIndicators(host) {
    if (!host) return;
    for (const el of host.querySelectorAll('.is-drag-over, .is-drop-before, .is-drop-after')) {
      el.classList.remove('is-drag-over', 'is-drop-before', 'is-drop-after');
    }
  }

  #clearDragState(host) {
    this.#dragState = null;
    if (!host) return;
    host.querySelector('.outline-stack')?.classList.remove('is-dragging-article');
    for (const el of host.querySelectorAll('.is-dragging')) {
      el.classList.remove('is-dragging');
    }
    this.#clearDropIndicators(host);
  }

  #bindOutlineDnd(host) {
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
        this.#clearDropIndicators(host);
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
        this.#dragState = { kind: 'chapter', groupId };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', `chapter:${groupId}`);
        if (typeof e.dataTransfer.setDragImage === 'function') {
          e.dataTransfer.setDragImage(card, 28, 24);
        }
        requestAnimationFrame(() => card.classList.add('is-dragging'));
      });
      head.addEventListener('dragend', () => this.#clearDragState(host));
    }

    for (const card of host.querySelectorAll('[data-chapter-card]')) {
      card.addEventListener('dragover', (e) => {
        const state = this.#dragState;
        if (!state) return;
        const targetGroupId = card.dataset.chapterCard || '';
        if (state.kind === 'chapter') {
          if (!targetGroupId || targetGroupId === state.groupId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const rect = card.getBoundingClientRect();
          const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
          this.#clearDropIndicators(host);
          card.classList.add('is-drag-over', pos === 'before' ? 'is-drop-before' : 'is-drop-after');
          return;
        }
        if (state.kind === 'article') {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          this.#clearDropIndicators(host);
          card.classList.add('is-drag-over');
        }
      });

      card.addEventListener('drop', (e) => {
        const state = this.#dragState;
        if (!state) return;
        const targetGroupId = card.dataset.chapterCard || '';
        if (state.kind === 'chapter') {
          e.preventDefault();
          const rect = card.getBoundingClientRect();
          const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
          this.#clearDragState(host);
          if (targetGroupId && targetGroupId !== state.groupId) {
            this.#moveChapterToPosition(state.groupId, targetGroupId, pos);
          }
          return;
        }
        if (state.kind === 'article') {
          e.preventDefault();
          this.#clearDragState(host);
          if (targetGroupId && (state.fromGroupId !== targetGroupId || !e.target?.closest?.('.chapter-head'))) {
            this.#moveArticleToPosition(state.articleId, targetGroupId, null, 'after');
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
        this.#dragState = { kind: 'article', articleId, fromGroupId };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', `article:${articleId}`);
        requestAnimationFrame(() => {
          row.classList.add('is-dragging');
          if (fromGroupId) stack?.classList.add('is-dragging-article');
        });
      });

      row.addEventListener('dragend', () => this.#clearDragState(host));

      row.addEventListener('dragover', (e) => {
        const state = this.#dragState;
        if (state?.kind !== 'article') return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        const targetArticleId = row.dataset.articleId || '';
        if (!targetArticleId || targetArticleId === state.articleId) {
          this.#clearDropIndicators(host);
          return;
        }
        const rect = row.getBoundingClientRect();
        const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        this.#clearDropIndicators(host);
        row.classList.add('is-drag-over', pos === 'before' ? 'is-drop-before' : 'is-drop-after');
      });

      row.addEventListener('drop', (e) => {
        const state = this.#dragState;
        if (state?.kind !== 'article') return;
        e.preventDefault();
        e.stopPropagation();
        const targetArticleId = row.dataset.articleId || '';
        const targetGroupId = row.dataset.groupId || '';
        const rect = row.getBoundingClientRect();
        const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        this.#clearDragState(host);
        if (targetArticleId && targetArticleId !== state.articleId) {
          this.#moveArticleToPosition(state.articleId, targetGroupId, targetArticleId, pos);
        }
      });
    }

    // 未分章区域落点（拖入未分章或未分章末尾）
    const unassignedCard = host.querySelector('[data-unassigned-card]');
    if (unassignedCard) {
      unassignedCard.addEventListener('dragover', (e) => {
        const state = this.#dragState;
        if (state?.kind !== 'article') return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        this.#clearDropIndicators(host);
        unassignedCard.classList.add('is-drag-over');
      });

      unassignedCard.addEventListener('drop', (e) => {
        const state = this.#dragState;
        if (state?.kind !== 'article') return;
        e.preventDefault();
        this.#clearDragState(host);
        if (state.fromGroupId !== '' || !e.target?.closest?.('.unassigned-head')) {
          this.#moveArticleToPosition(state.articleId, '', null, 'after');
        }
      });
    }
  }

  // ===== 一键保存（基础信息 + 完整章/节大纲） =====

  async #saveAll() {
    if (this.#saving) return;
    const c = ADMIN_COPY.series;

    const name = this.#draft.name.trim();
    if (!name) return toast.error(c.nameRequired);
    let slug = this.#draft.slug.trim();
    if (!slug) {
      slug = slugify(name) || `series-${Date.now()}`;
      this.#draft.slug = slug;
      const slugEl = this.$('[data-f="slug"]');
      if (slugEl) slugEl.value = slug;
    }

    for (const [i, g] of this.#groups.entries()) {
      const t = g.title.trim();
      if (!t) return toast.error(c.chapterTitleRequired(i + 1));
      if (t.length > 120) return toast.error(c.chapterTitleTooLong(i + 1));
    }

    const orderedMembers = this.#allMemberIds();
    const chaptersPayload = orderedMembers.map((articleId, index) => {
      const rawTitle = (this.#seriesTitles.get(articleId) || '').trim();
      return {
        article_id: articleId,
        series_order: index,
        series_title: rawTitle ? rawTitle : null,
      };
    });

    const currentSet = new Set(orderedMembers);
    const removeIds = [...this.#initialMemberIds].filter((id) => !currentSet.has(id));
    const groupsPayload = this.#groups.map((g) => ({
      id: g.id,
      title: g.title.trim(),
      sections: g.articleIds.map((aid, idx) => ({
        article_id: aid,
        number: idx + 1,
      })),
    }));

    const seriesPayload = {
      name,
      slug,
      description: this.#draft.description.trim() || null,
      cover_media_id: this.#draft.cover_media_id || null,
      featured: Boolean(this.#draft.featured),
    };

    const isCreate = !this.#draft.id;
    this.#saving = true;
    this.#syncHeaderState();

    try {
      await adminStore.runQuiet(async () => {
        let savedSeries;
        if (isCreate) {
          savedSeries = await adminApi.createSeries(seriesPayload);
          this.#draft.id = savedSeries.id;
          this.#loadedId = savedSeries.id;
        } else {
          savedSeries = await adminApi.updateSeries(this.#draft.id, seriesPayload);
        }

        const shouldSaveChapters =
          !isCreate || chaptersPayload.length > 0 || groupsPayload.length > 0;
        if (shouldSaveChapters) {
          savedSeries = await adminApi.saveSeriesChapters(savedSeries.id, {
            chapters: chaptersPayload,
            remove: removeIds,
            groups: groupsPayload,
          });
        }

        this.#draft.name = name;
        this.#draft.slug = slug;
        this.#draft.description = this.#draft.description.trim();
        for (const g of this.#groups) g.title = g.title.trim();
        for (const aid of orderedMembers) {
          this.#seriesTitles.set(aid, (this.#seriesTitles.get(aid) || '').trim());
        }
        this.#initialMemberIds = new Set(orderedMembers);
        await adminStore.refreshSeriesAndArticles();
        this.#markClean();
        if (isCreate) {
          navigateHash(`#/series/${savedSeries.id}`, { replace: true });
        }
        this.#syncMetaInputs();
        this.#syncHeaderState();
        this.#syncCoverStrip();
      }, isCreate ? c.createdToast : c.savedToast);
    } finally {
      this.#saving = false;
      this.#syncHeaderState();
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.series;

    return html`
      <div class="topbar">
        <div class="topbar-left">
          <yukilog-back-pill id="series-back-pill" fallback="#/series" fallback-label="${c.backToList}"></yukilog-back-pill>
          <span class="mode-badge" id="series-mode-badge"></span>
        </div>

        <div class="topbar-right">
          <a
            class="public-btn is-hidden"
            id="series-public-link"
            href="/series"
            target="_blank"
            rel="noopener"
          >
            <span>${c.viewPublic}</span>
            <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
          </a>
          <yukilog-button
            class="is-hidden"
            id="series-push-btn"
            size="sm"
            tone="secondary"
            pill
            data-tip="${ADMIN_COPY.dispatch.triggerTip}"
            data-tip-pos="bottom"
          >
            <yukilog-icon name="bell" size="14"></yukilog-icon>
            <span>${ADMIN_COPY.dispatch.triggerBtn}</span>
          </yukilog-button>
          <yukilog-button id="btn-save-all" tone="ink" size="sm" pill>
            ${c.saveAll}
          </yukilog-button>
        </div>
      </div>

      <div class="workspace">
        <aside class="info-col">
          <section class="cover-strip" id="series-cover-strip"></section>

          <section class="info-panel">
            <div class="info-stack">
              <yukilog-input
                label="${c.fieldName}"
                placeholder="${c.fieldNamePlaceholder}"
                data-f="name"
              ></yukilog-input>
              <yukilog-input
                label="${c.fieldSlug}"
                placeholder="${c.fieldSlugPlaceholder}"
                data-f="slug"
              ></yukilog-input>
              <yukilog-textarea
                label="${c.fieldDesc}"
                placeholder="${c.fieldDescPlaceholder}"
                rows="4"
                data-f="description"
              ></yukilog-textarea>
            </div>

            <footer class="info-foot">
              <yukilog-toggle id="series-featured-toggle" label="${c.fieldFeatured}"></yukilog-toggle>
            </footer>
          </section>
        </aside>

        <section class="outline-col">
          <header class="outline-head">
            <div class="outline-titles">
              <h2>${c.outlineTitle}</h2>
              <span class="outline-stats" id="outline-stats"></span>
            </div>
            <div class="outline-ops">
              <yukilog-button size="sm" tone="secondary" pill data-act="add-chapter">
                <yukilog-icon name="plus" size="14"></yukilog-icon>
                ${c.addChapterGroup}
              </yukilog-button>
              <yukilog-button size="sm" tone="primary" pill data-act="add-article">
                <yukilog-icon name="plus" size="14"></yukilog-icon>
                ${c.addArticle}
              </yukilog-button>
            </div>
          </header>

          <div class="outline-scroll" id="outline-body"></div>
        </section>
      </div>

      <yukilog-media-picker images-only title="${c.pickCover}"></yukilog-media-picker>

      <yukilog-modal id="art-picker-modal" size="lg" title="${c.pickerTitle}">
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

  onRendered() {
    this.$('[data-f="name"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.name = e.detail?.value ?? '';
        if (!this.#draft.id && !this.#draft.slug) {
          this.#draft.slug = slugify(this.#draft.name);
          const slugEl = this.$('[data-f="slug"]');
          if (slugEl) slugEl.value = this.#draft.slug;
        }
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-f="slug"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.slug = e.detail?.value ?? '';
        this.#syncCoverStrip();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('[data-f="description"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.description = e.detail?.value ?? '';
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('#series-featured-toggle')?.addEventListener(
      'change',
      (e) => {
        this.#draft.featured = Boolean(e.detail?.checked);
        this.#syncCoverStrip();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    const mediaPicker = this.$('yukilog-media-picker');
    mediaPicker?.addEventListener(
      'pick',
      (e) => {
        this.#draft.cover_media_id = e.detail?.media?.id || null;
        this.#syncCoverStrip();
        this.#notifyDirty();
      },
      { signal: this.signal },
    );

    this.$('#series-push-btn')?.addEventListener(
      'click',
      () => {
        if (!this.#draft?.id) return;
        openDispatchModal({ targetType: 'series', targetId: this.#draft.id });
      },
      { signal: this.signal },
    );
    this.$('#btn-save-all')?.addEventListener('click', () => void this.#saveAll(), { signal: this.signal });
    this.$('[data-act="add-chapter"]')?.addEventListener('click', () => this.#addChapter(), { signal: this.signal });
    this.$('[data-act="add-article"]')?.addEventListener('click', () => this.#openArticlePicker(null), { signal: this.signal });

    // 收录文章多选弹窗事件
    const artModal = this.$('#art-picker-modal');
    this.$('#art-picker-search')?.addEventListener(
      'input',
      (e) => {
        this.#pickerQuery = e.detail?.value ?? '';
        this.#renderArticlePickerList();
      },
      { signal: this.signal },
    );
    this.$('[data-act="close-art-picker"]')?.addEventListener(
      'click',
      () => {
        if (artModal) artModal.open = false;
      },
      { signal: this.signal },
    );
    this.$('#art-picker-confirm')?.addEventListener('click', () => this.#confirmArticlePicker(), { signal: this.signal });

    this.#syncAllViews();
  }
}

defineElement('yukilog-admin-series-edit', YukilogAdminSeriesEdit);
