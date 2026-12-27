/**
 * 管理端独立系列编辑 & 可视化分章大纲工作台：<yukilog-admin-series-edit>
 * - 顶栏：全站共享 <yukilog-back-pill> 来源感知返回 + 形态徽标 + 公开页直达 + 推送更新 + 一键保存（支持 Ctrl+S）；
 * - 左栏（31%）：封面画幅卡（接入用途分类 <yukilog-media-picker>）+ 系列元数据（名称 / Slug / 简介 / 精选）；
 * - 右栏（69%）：可视化分章大纲编排舞台（抽离至 ./series-edit/outline.js）与批量收录文章弹窗（抽离至 ./series-edit/article-picker.js）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { slugify } from '../../shared/core/format.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { openDispatchModal } from '../components/dispatch-modal.js';
import { adminStore } from '../state/store.js';
import { classifyMediaList } from '../state/media-usage.js';
import {
  collectOrderedMemberIds,
  createChapterGroup,
  dissolveChapterGroup,
  moveArticleByDelta,
  moveChapterByDelta,
  removeArticleFromOutline,
  renderOutlineTree,
  repositionArticle,
  repositionChapter,
  transferArticleGroup,
} from './series-edit/outline.js';
import {
  appendPickedArticles,
  createArticlePicker,
  renderArticlePickerModal,
} from './series-edit/article-picker.js';

const sheet = await loadStyleSheet(new URL('./series-edit.css', import.meta.url));

export class YukilogAdminSeriesEdit extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['series-id'];

  #mounted = false;
  #loadedId = '__init__';
  #loadingOutline = false;
  #saving = false;
  #savedSnapshot = '';
  #dragStateRef = { current: null };

  #draft = this.#blankDraft();
  #groups = []; // [{ id: uuid, title: string, articleIds: uuid[] }]
  #unassignedIds = []; // uuid[]
  #seriesTitles = new Map(); // articleId -> string
  #initialMemberIds = new Set(); // uuid

  #picker = createArticlePicker({
    getDraftId: () => this.#draft.id,
    getMemberIds: () => this.#allMemberIds(),
    getStore: () => adminStore,
    onConfirm: (picked, targetGroupId) => this.#applyPickedArticles(picked, targetGroupId),
  });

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
        if (kind === 'sse-sync') {
          const scopes = event?.detail?.scopes || [];
          if (!scopes.some((s) => ['series', 'articles', 'media'].includes(s))) return;
        }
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
    this.#dragStateRef.current = null;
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
    return collectOrderedMemberIds(this.#groups, this.#unassignedIds);
  }

  async #syncSeries() {
    const id = this.getAttribute('series-id') || '';
    if (id === this.#loadedId) return;
    this.#loadedId = id;
    this.#savedSnapshot = '';
    this.#dragStateRef.current = null;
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
    const { groups, newId } = createChapterGroup(this.#groups);
    this.#groups = groups;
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
    const next = moveChapterByDelta(this.#groups, index, delta);
    if (!next) return;
    this.#groups = next;
    this.#renderOutline();
    this.#notifyDirty();
  }

  #moveChapterToPosition(sourceGroupId, targetGroupId, position = 'after') {
    const beforeSnap = this.#snapshotState();
    const next = repositionChapter(this.#groups, sourceGroupId, targetGroupId, position);
    if (!next) return false;
    this.#groups = next;
    if (this.#snapshotState() === beforeSnap) return false;
    this.#renderOutline();
    this.#notifyDirty();
    return true;
  }

  #dissolveChapter(groupId) {
    const res = dissolveChapterGroup(this.#groups, this.#unassignedIds, groupId);
    if (!res) return;
    this.#groups = res.groups;
    this.#unassignedIds = res.unassignedIds;
    this.#syncHeaderState();
    this.#syncCoverStrip();
    this.#renderOutline();
    this.#notifyDirty();
  }

  #moveArticleInList(groupId, index, delta) {
    const res = moveArticleByDelta(this.#groups, this.#unassignedIds, groupId, index, delta);
    if (!res) return;
    this.#groups = res.groups;
    this.#unassignedIds = res.unassignedIds;
    this.#renderOutline();
    this.#notifyDirty();
  }

  #moveArticleToPosition(articleId, targetGroupId, targetArticleId = null, position = 'after') {
    const beforeSnap = this.#snapshotState();
    const res = repositionArticle(this.#groups, this.#unassignedIds, articleId, targetGroupId, targetArticleId, position);
    if (!res) return false;
    this.#groups = res.groups;
    this.#unassignedIds = res.unassignedIds;
    if (this.#snapshotState() === beforeSnap) return false;
    this.#syncHeaderState();
    this.#renderOutline();
    this.#notifyDirty();
    return true;
  }

  #transferArticle(articleId, targetGroupId) {
    const res = transferArticleGroup(this.#groups, this.#unassignedIds, articleId, targetGroupId);
    this.#groups = res.groups;
    this.#unassignedIds = res.unassignedIds;
    this.#renderOutline();
    this.#notifyDirty();
  }

  #removeArticleFromSeries(articleId) {
    const res = removeArticleFromOutline(this.#groups, this.#unassignedIds, articleId);
    this.#groups = res.groups;
    this.#unassignedIds = res.unassignedIds;
    this.#syncHeaderState();
    this.#syncCoverStrip();
    this.#renderOutline();
    this.#notifyDirty();
  }

  #applyPickedArticles(picked, targetGroupId) {
    const res = appendPickedArticles({
      groups: this.#groups,
      unassignedIds: this.#unassignedIds,
      seriesTitles: this.#seriesTitles,
      articles: adminStore.articles,
      picked,
      targetGroupId,
    });
    this.#groups = res.groups;
    this.#unassignedIds = res.unassignedIds;
    this.#syncHeaderState();
    this.#syncCoverStrip();
    this.#renderOutline();
    this.#notifyDirty();
  }

  #renderOutline() {
    renderOutlineTree(this.$('#outline-body'), {
      loadingOutline: this.#loadingOutline,
      groups: this.#groups,
      unassignedIds: this.#unassignedIds,
      seriesTitles: this.#seriesTitles,
      articles: adminStore.articles,
      dragStateRef: this.#dragStateRef,
      onAddChapter: () => this.#addChapter(),
      onOpenPicker: (groupId) => this.#picker.open(groupId),
      onChapterTitleInput: (groupId, value) => {
        const g = this.#groups.find((item) => item.id === groupId);
        if (g) {
          g.title = value;
          this.#notifyDirty();
        }
      },
      onShortTitleInput: (articleId, value) => {
        this.#seriesTitles.set(articleId, value);
        this.#notifyDirty();
      },
      onMoveChapter: (index, delta) => this.#moveChapter(index, delta),
      onMoveChapterTo: (srcId, dstId, pos) => this.#moveChapterToPosition(srcId, dstId, pos),
      onDissolveChapter: (groupId) => this.#dissolveChapter(groupId),
      onMoveArticle: (groupId, index, delta) => this.#moveArticleInList(groupId, index, delta),
      onMoveArticleTo: (artId, dstGroupId, dstArtId, pos) =>
        this.#moveArticleToPosition(artId, dstGroupId, dstArtId, pos),
      onTransferArticle: (artId, dstGroupId) => this.#transferArticle(artId, dstGroupId),
      onRemoveArticle: (artId) => this.#removeArticleFromSeries(artId),
    });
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

      <yukilog-media-picker images-only heading="${c.pickCover}"></yukilog-media-picker>

      ${renderArticlePickerModal()}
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
    this.$('[data-act="add-article"]')?.addEventListener('click', () => this.#picker.open(null), { signal: this.signal });

    this.#picker.bind(this, this.signal);

    this.#syncAllViews();
  }
}

defineElement('yukilog-admin-series-edit', YukilogAdminSeriesEdit);
