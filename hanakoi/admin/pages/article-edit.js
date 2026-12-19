/**
 * 管理端文章写作工作台：<yukilog-admin-article-edit>
 * - 持久化双模外壳：<yukilog-editor> 与 <yukilog-prose> 并存切换，写作 ↔ 预览绝不丢失光标与 Undo 历史；
 * - 7:3 一屏 100dvh 布局：右栏由紧凑封面横条卡与元数据面板组成，字段及写作检查共用面板滚动；
 * - 支持 Ctrl+S / Cmd+S 快捷保存，保存后原地同步 adminStore 不触发编辑器重建。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate, slugify } from '../../shared/core/format.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import '../../shared/components/checkbox.js';
import '../../shared/components/modal.js';
import '../../shared/components/badge.js';
import { checkFrontMatter, checkRenderedArticle } from '../state/article-checks.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';
import { classifyMediaList } from '../state/media-usage.js';
import {
  computeFrontMatterPlan,
  frontMatterFingerprint,
  parseFrontMatter,
} from '../state/front-matter.js';

const sheet = await loadStyleSheet(new URL('./article-edit.css', import.meta.url));

function countWords(text) {
  return String(text || '').replace(/\s+/g, '').length;
}

export class YukilogAdminArticleEdit extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['article-id'];

  #mounted = false;
  #mode = 'write'; // write | preview
  #previewHtml = '';
  #detectedMatter = null;
  #matterPlan = null;
  #dismissedMatterKey = '';
  #matterTimer = 0;
  #checkTimer = 0;
  #checkAbort = null;
  #checkSource = null;
  #checkIssues = [];
  #checkState = 'pending';
  #matterModalItems = [];
  #applyingMatter = false;
  #loadedId = '__init__';
  #saving = false;
  #draft = this.#blankDraft();

  #blankDraft() {
    return {
      id: null,
      title: '',
      slug: '',
      category_id: adminStore.categories[0]?.id || '',
      series_id: null,
      cover_media_id: null,
      summary: '',
      body_markdown: '',
      allow_comments: true,
      tag_ids: [],
      status: 'draft',
      updated_at: null,
    };
  }

  onConnect() {
    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;
        if (this.#mounted) {
          this.#syncOptionsFromStore();
          this.#syncCoverStrip();
          this.#refreshMatterDetection();
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void this.#save(false);
        }
      },
      { signal: this.signal },
    );

    void this.#syncArticle();
  }

  onDisconnect() {
    clearTimeout(this.#matterTimer);
    this.#matterTimer = 0;
    clearTimeout(this.#checkTimer);
    this.#checkAbort?.abort();
    this.#checkSource = null;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'article-id') {
      void this.#syncArticle();
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  async #syncArticle() {
    const id = this.getAttribute('article-id') || '';
    if (id === this.#loadedId) return;
    this.#loadedId = id;
    this.#mode = 'write';
    this.#previewHtml = '';
    clearTimeout(this.#matterTimer);
    this.#matterTimer = 0;
    this.#detectedMatter = null;
    this.#matterPlan = null;
    this.#dismissedMatterKey = '';
    this.#matterModalItems = [];
    const matterModal = this.$('#matter-modal');
    if (matterModal) matterModal.open = false;

    this.$('#edit-back-pill')?.refresh?.();

    if (!id) {
      this.#draft = this.#blankDraft();
      if (this.#mounted) this.#syncAllFields();
      return;
    }
    try {
      const data = await adminApi.getArticle(id);
      this.#draft = {
        id: data.id,
        title: data.title,
        slug: data.slug,
        category_id: data.category_id,
        series_id: data.series_id,
        cover_media_id: data.cover_media_id,
        summary: data.summary || '',
        body_markdown: data.body_markdown,
        allow_comments: data.allow_comments,
        tag_ids: data.tag_ids || [],
        status: data.status,
        updated_at: data.updated_at,
      };
      if (this.#mounted) this.#syncAllFields();
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.articles.loadFailed);
    }
  }

  #syncModeView() {
    const modeSeg = this.$('[data-role="mode"]');
    if (modeSeg && modeSeg.value !== this.#mode) modeSeg.value = this.#mode;
    this.$('#editor-pane')?.classList.toggle('is-hidden', this.#mode !== 'write');
    this.$('#preview-pane')?.classList.toggle('is-hidden', this.#mode !== 'preview');
  }

  #syncWordCount() {
    const el = this.$('#word-count');
    if (el) el.textContent = ADMIN_COPY.articles.wordCount(countWords(this.#draft.body_markdown));
  }

  #scheduleMatterDetection() {
    this.#scheduleChecks();
    clearTimeout(this.#matterTimer);
    this.#matterTimer = setTimeout(() => {
      this.#refreshMatterDetection();
    }, 220);
  }

  #refreshMatterDetection(overrideMatter = undefined) {
    this.#scheduleChecks();
    const fm =
      overrideMatter !== undefined
        ? overrideMatter
        : parseFrontMatter(this.#draft.body_markdown);
    const prevFp = frontMatterFingerprint(this.#detectedMatter);
    const nextFp = frontMatterFingerprint(fm);
    if (prevFp !== nextFp && this.#dismissedMatterKey && this.#dismissedMatterKey !== nextFp) {
      this.#dismissedMatterKey = '';
    }
    this.#detectedMatter = fm;
    this.#matterPlan = computeFrontMatterPlan(fm, this.#draft, adminStore);
    if (this.#mounted) {
      this.#syncMatterBanner();
    }
  }

  #scheduleChecks(force = false) {
    if (!this.#mounted) return;
    const source = this.#draft.body_markdown;
    if (!force && source === this.#checkSource) return;
    this.#checkSource = source;
    clearTimeout(this.#checkTimer);
    this.#checkAbort?.abort();
    const controller = new AbortController();
    this.#checkAbort = controller;
    this.#checkIssues = checkFrontMatter(source);
    this.#checkState = source.trim() ? 'pending' : 'ready';
    this.#renderChecks();
    if (!source.trim()) return;
    this.#checkTimer = setTimeout(async () => {
      try {
        const rendered = await adminApi.inspectMarkup(source, controller.signal);
        if (controller.signal.aborted || !this.isConnected || this.#draft.body_markdown !== source) return;
        this.#checkIssues = [...checkFrontMatter(source), ...checkRenderedArticle(source, rendered)];
        this.#checkState = 'ready';
      } catch {
        if (controller.signal.aborted || !this.isConnected) return;
        this.#checkState = 'failed';
      }
      this.#renderChecks();
    }, 600);
  }

  #renderChecks() {
    const host = this.$('#article-checks');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const errors = this.#checkIssues.filter((issue) => issue.severity === 'error').length;
    const warnings = this.#checkIssues.length - errors;
    const panel = this.$('.meta-panel');
    const previousScroll = panel?.scrollTop || 0;
    renderInto(host, html`
      <div class="check-heading">
        <strong>${c.checksTitle}</strong>
        <yukilog-badge tone="${errors ? 'danger' : warnings ? 'warn' : this.#checkState === 'ready' ? 'success' : 'default'}">${c.checksSummary(errors, warnings)}</yukilog-badge>
      </div>
      <p class="check-hint">${c.checksHint}</p>
      <p class="check-status" role="status">${this.#checkState === 'pending' ? c.checksPending
        : this.#checkState === 'failed' ? c.checksFailed : !this.#checkIssues.length ? c.checksClean : ''}</p>
      ${this.#checkState === 'failed' ? html`<yukilog-button size="sm" tone="ghost" data-check-retry>${c.checksRetry}</yukilog-button>` : ''}
      <ul class="check-list">
        ${this.#checkIssues.map((issue) => {
          const message = c.checkMessages[issue.code];
          return html`<li class="check-item" data-severity="${issue.severity}" data-check-line="${issue.line}">
            <div class="check-location">
              <yukilog-badge tone="${issue.severity === 'error' ? 'danger' : 'warn'}">${issue.severity === 'error' ? c.checksError : c.checksWarn}</yukilog-badge>
              <yukilog-button size="sm" tone="ghost" data-check-line="${issue.line}">${c.checksLine(issue.line)}</yukilog-button>
            </div>
            <span>${typeof message === 'function' ? message(issue.detail) : message}</span>
          </li>`;
        })}
      </ul>
    `);
    if (panel) panel.scrollTop = previousScroll;
  }

  #syncMatterBanner() {
    const host = this.$('#matter-host');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const plan = this.#matterPlan;
    const fp = frontMatterFingerprint(this.#detectedMatter);
    if (!plan?.hasAnything || !fp || this.#dismissedMatterKey === fp) {
      host.replaceChildren();
      return;
    }
    const summary = c.matterBannerSummary(
      plan.actionableCount,
      plan.newTagCount,
      plan.unmatchedCount,
    );
    renderInto(
      host,
      html`
        <div class="matter-banner">
          <span class="matter-banner-text">${summary}</span>
          <div class="matter-banner-ops">
            <yukilog-button size="sm" tone="primary" data-act="review-matter">${c.applyMatter}</yukilog-button>
            <yukilog-button size="sm" tone="ghost" data-act="dismiss-matter">${c.matterDismiss}</yukilog-button>
          </div>
        </div>
      `,
    );
    host
      .querySelector('[data-act="review-matter"]')
      ?.addEventListener('click', () => this.#openMatterModal());
    host
      .querySelector('[data-act="dismiss-matter"]')
      ?.addEventListener('click', () => {
        this.#dismissedMatterKey = fp;
        this.#syncMatterBanner();
      });
  }

  #matterFieldLabel(key) {
    const c = ADMIN_COPY.articles;
    switch (key) {
      case 'title': return c.fieldTitle;
      case 'slug': return c.fieldSlug;
      case 'summary': return c.fieldSummary;
      case 'category': return c.fieldCategory;
      case 'series': return c.fieldSeries;
      case 'tags': return c.fieldTags;
      default: return key;
    }
  }

  #openMatterModal() {
    const fm = this.#detectedMatter || parseFrontMatter(this.#draft.body_markdown);
    if (!fm) return;
    const plan = computeFrontMatterPlan(fm, this.#draft, adminStore);
    if (!plan.hasAnything) {
      this.#matterPlan = plan;
      this.#syncMatterBanner();
      return;
    }
    this.#matterPlan = plan;
    this.#matterModalItems = plan.items.map((item) => ({ ...item }));
    this.#renderMatterModal();
    const modal = this.$('#matter-modal');
    if (modal) modal.open = true;
  }

  #renderMatterModal() {
    const body = this.$('#matter-modal-body');
    const foot = this.$('#matter-modal-foot');
    if (!body || !foot) return;
    const c = ADMIN_COPY.articles;
    const selectedCount = this.#matterModalItems.filter((it) => it.actionable && it.checked).length;
    const hasActionable = this.#matterModalItems.some((it) => it.actionable);

    renderInto(
      body,
      html`
        <p class="matter-modal-hint">${hasActionable ? c.matterModalHint : c.matterNoActionableHint}</p>
        <div class="matter-diff-list">
          ${this.#matterModalItems.map((item) => {
            const fieldLabel = this.#matterFieldLabel(item.key);
            if (!item.actionable) {
              const note =
                item.key === 'category'
                  ? c.matterUnmatchedCategory(item.unmatchedRaw)
                  : c.matterUnmatchedSeries(item.unmatchedRaw);
              return html`
                <div class="matter-diff-row is-unmatched">
                  <div class="matter-diff-main">
                    <div class="matter-diff-head">
                      <span class="matter-diff-field">${fieldLabel}</span>
                      <yukilog-badge tone="warn">${c.matterStatusUnmatched}</yukilog-badge>
                    </div>
                    <p class="matter-unmatched-note">${note}</p>
                  </div>
                </div>
              `;
            }

            if (item.kind === 'tags') {
              return html`
                <div class="matter-diff-row ${item.checked ? 'is-checked' : ''}" data-matter-row="${item.key}">
                  <yukilog-checkbox data-matter-key="${item.key}" ${item.checked ? 'checked' : ''}></yukilog-checkbox>
                  <div class="matter-diff-main">
                    <div class="matter-diff-head">
                      <span class="matter-diff-field">${fieldLabel}</span>
                      <yukilog-badge tone="${item.missingTagNames.length ? 'primary' : 'default'}">
                        ${item.missingTagNames.length
                          ? `${c.matterTagCreate} ${item.missingTagNames.length}`
                          : c.matterTagAttach}
                      </yukilog-badge>
                    </div>
                    <div class="matter-tag-groups">
                      ${item.matchedNewTags.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagAttach}：</span>
                              ${item.matchedNewTags.map(
                                (tag) => html`<yukilog-badge tone="default">#${tag.name}</yukilog-badge>`,
                              )}
                            </div>
                          `
                        : ''}
                      ${item.missingTagNames.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagCreate}：</span>
                              ${item.missingTagNames.map(
                                (name) => html`<yukilog-badge tone="primary">+ #${name}</yukilog-badge>`,
                              )}
                            </div>
                          `
                        : ''}
                    </div>
                  </div>
                </div>
              `;
            }

            return html`
              <div class="matter-diff-row ${item.checked ? 'is-checked' : ''}" data-matter-row="${item.key}">
                <yukilog-checkbox data-matter-key="${item.key}" ${item.checked ? 'checked' : ''}></yukilog-checkbox>
                <div class="matter-diff-main">
                  <div class="matter-diff-head">
                    <span class="matter-diff-field">${fieldLabel}</span>
                    <yukilog-badge tone="${item.isOverwrite ? 'secondary' : 'primary'}">
                      ${item.isOverwrite ? c.matterStatusUpdate : c.matterStatusFill}
                    </yukilog-badge>
                  </div>
                  <div class="matter-diff-values">
                    <span class="matter-val-old ${item.currentText ? '' : 'is-empty'}">
                      ${item.currentText || c.matterEmptyVal}
                    </span>
                    <span class="matter-val-arrow" aria-hidden="true">→</span>
                    <span class="matter-val-new">${item.nextText}</span>
                  </div>
                </div>
              </div>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      foot,
      html`
        <div class="matter-modal-foot">
          <yukilog-button size="sm" tone="ghost" data-act="cancel-matter">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button
            size="sm"
            tone="primary"
            data-act="confirm-matter"
            ${selectedCount === 0 || this.#applyingMatter ? 'disabled' : ''}
            ${this.#applyingMatter ? 'loading' : ''}
          >
            ${c.matterConfirmBtn(selectedCount)}
          </yukilog-button>
        </div>
      `,
    );

    for (const cb of body.querySelectorAll('yukilog-checkbox[data-matter-key]')) {
      cb.addEventListener('change', (e) => {
        const key = cb.dataset.matterKey;
        const target = this.#matterModalItems.find((it) => it.key === key);
        if (!target) return;
        target.checked = Boolean(e.detail?.checked);
        const row = body.querySelector(`[data-matter-row="${CSS.escape(key)}"]`);
        row?.classList.toggle('is-checked', target.checked);
        const nextCount = this.#matterModalItems.filter((it) => it.actionable && it.checked).length;
        const confirmBtn = foot.querySelector('[data-act="confirm-matter"]');
        if (confirmBtn) {
          confirmBtn.textContent = c.matterConfirmBtn(nextCount);
          confirmBtn.toggleAttribute('disabled', nextCount === 0 || this.#applyingMatter);
        }
      });
    }

    foot.querySelector('[data-act="cancel-matter"]')?.addEventListener('click', () => {
      const modal = this.$('#matter-modal');
      if (modal) modal.open = false;
    });
    foot
      .querySelector('[data-act="confirm-matter"]')
      ?.addEventListener('click', () => void this.#confirmApplyMatter());
  }

  async #confirmApplyMatter() {
    if (this.#applyingMatter) return;
    const selected = this.#matterModalItems.filter((it) => it.actionable && it.checked);
    if (!selected.length) return;

    this.#applyingMatter = true;
    this.#renderMatterModal();

    const c = ADMIN_COPY.articles;
    let appliedCount = 0;
    let createdTagCount = 0;

    try {
      for (const item of selected) {
        if (item.key === 'title') {
          this.#draft.title = item.value;
          appliedCount += 1;
        } else if (item.key === 'slug') {
          this.#draft.slug = item.value;
          appliedCount += 1;
        } else if (item.key === 'summary') {
          this.#draft.summary = item.value;
          appliedCount += 1;
        } else if (item.key === 'category') {
          this.#draft.category_id = item.value;
          appliedCount += 1;
        } else if (item.key === 'series') {
          this.#draft.series_id = item.value;
          appliedCount += 1;
        } else if (item.key === 'tags') {
          const nextIds = new Set(this.#draft.tag_ids || []);
          for (const tag of item.matchedNewTags) {
            nextIds.add(tag.id);
          }
          for (const name of item.missingTagNames) {
            // 若在确认期间已存在（例如 SSE 同步），直接复用避免重名错误
            const existing = adminStore.tags.find(
              (t) => t.name.trim().toLowerCase() === name.trim().toLowerCase(),
            );
            if (existing) {
              nextIds.add(existing.id);
              continue;
            }
            const baseSlug = slugify(name) || `tag-${Date.now()}-${createdTagCount}`;
            let slug = baseSlug;
            let suffix = 2;
            while (adminStore.tags.some((t) => t.slug === slug)) {
              slug = `${baseSlug}-${suffix}`;
              suffix += 1;
            }
            const created = await adminApi.createTag({ name, slug });
            adminStore.tags = [...adminStore.tags, created];
            nextIds.add(created.id);
            createdTagCount += 1;
          }
          this.#draft.tag_ids = [...nextIds];
          appliedCount += 1;
        }
      }

      const modal = this.$('#matter-modal');
      if (modal) modal.open = false;

      // 导入后若仍有未匹配的分类/系列，记下当前指纹避免弹窗刚关又持续弹横幅
      const fp = frontMatterFingerprint(this.#detectedMatter);
      this.#refreshMatterDetection(this.#detectedMatter);
      if (this.#matterPlan?.hasAnything && this.#matterPlan.actionableCount === 0) {
        this.#dismissedMatterKey = fp;
      }

      this.#syncAllFields();
      toast.success(c.matterSyncedDetail(appliedCount, createdTagCount));
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#applyingMatter = false;
      const modal = this.$('#matter-modal');
      if (modal?.open) this.#renderMatterModal();
    }
  }

  #syncCoverStrip() {
    const host = this.$('#cover-strip');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const cover = this.#draft.cover_media_id
      ? adminStore.media.find((m) => m.id === this.#draft.cover_media_id)
      : null;
    const coverUrl = cover ? (cover.card_url || cover.url || '') : '';
    const isPublished = this.#draft.status === 'published';

    renderInto(
      host,
      html`
        <button class="cover-thumb" type="button" data-act="pick-cover" aria-label="${cover ? c.changeCover : c.pickCover}">
          <yukilog-cover fill src="${coverUrl}" alt="${this.#draft.title || c.fieldCover}" seed="${this.#draft.slug || 'cover'}"></yukilog-cover>
          ${!coverUrl
            ? html`<span class="cover-thumb-empty">
                <yukilog-icon name="media" size="18"></yukilog-icon>
                <span>${c.pickCover}</span>
              </span>`
            : ''}
        </button>

        <div class="cover-meta">
          <div class="cover-status-row">
            <yukilog-badge tone="${isPublished ? 'success' : 'warn'}">
              ${COMMON_COPY.status[this.#draft.status] || this.#draft.status}
            </yukilog-badge>
            ${isPublished && this.#draft.slug
              ? html`<a
                  class="public-pill-link"
                  href="/articles/${this.#draft.slug}"
                  target="_blank"
                  rel="noopener"
                  data-tip="${c.viewPublic}"
                >
                  <span>${c.viewPublic}</span>
                  <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                </a>`
              : ''}
          </div>
          <div class="cover-time">
            ${this.#draft.updated_at ? c.timeAt(c.updatedLabel, formatDate(this.#draft.updated_at, { withTime: true })) : c.unsavedHint}
          </div>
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
    });
  }

  #syncOptionsFromStore() {
    const c = ADMIN_COPY.articles;

    const catSel = this.$('[data-field="category"]');
    if (catSel) {
      catSel.options = adminStore.categories.map((cat) => ({ value: cat.id, label: cat.name }));
      if (!this.#draft.category_id && adminStore.categories[0]?.id) {
        this.#draft.category_id = adminStore.categories[0].id;
      }
      catSel.value = this.#draft.category_id || '';
    }

    const seriesSel = this.$('[data-field="series"]');
    if (seriesSel) {
      seriesSel.options = [
        { value: '', label: c.fieldSeriesNone },
        ...adminStore.series.map((s) => ({ value: s.id, label: s.name })),
      ];
      seriesSel.value = this.#draft.series_id || '';
    }

    const tagInput = this.$('yukilog-tag-input');
    if (tagInput) {
      tagInput.tags = adminStore.tags;
      tagInput.value = this.#draft.tag_ids;
    }

    const picker = this.$('yukilog-media-picker');
    if (picker) picker.media = classifyMediaList(adminStore.media, adminStore);
  }

  #syncAllFields() {
    this.#syncModeView();
    this.#syncOptionsFromStore();
    this.#syncCoverStrip();
    this.#refreshMatterDetection();
    this.#syncWordCount();

    const editor = this.$('yukilog-editor');
    if (editor && editor.value !== this.#draft.body_markdown) {
      editor.value = this.#draft.body_markdown;
    }

    const prose = this.$('yukilog-prose');
    if (prose) prose.contentHtml = this.#previewHtml;

    const titleInput = this.$('[data-field="title"]');
    if (titleInput) titleInput.value = this.#draft.title;

    const slugInput = this.$('[data-field="slug"]');
    if (slugInput) slugInput.value = this.#draft.slug;

    const summaryInput = this.$('[data-field="summary"]');
    if (summaryInput) summaryInput.value = this.#draft.summary;

    const toggle = this.$('yukilog-toggle');
    if (toggle) {
      if (this.#draft.allow_comments) toggle.setAttribute('checked', '');
      else toggle.removeAttribute('checked');
    }
  }

  #syncBusyButtons() {
    const saveBtn = this.$('[data-act="save"]');
    const pubBtn = this.$('[data-act="publish"]');
    for (const btn of [saveBtn, pubBtn]) {
      if (!btn) continue;
      if (this.#saving) btn.setAttribute('loading', '');
      else btn.removeAttribute('loading');
    }
  }

  async #loadPreview() {
    const prose = this.$('yukilog-prose');
    if (!this.#draft.body_markdown.trim()) {
      this.#previewHtml = '';
      if (prose) prose.contentHtml = '';
      this.#refreshMatterDetection(null);
      return;
    }
    try {
      const res = await adminApi.previewMarkup(this.#draft.body_markdown);
      this.#previewHtml = res.html;
      if (prose) prose.contentHtml = this.#previewHtml;
      this.#refreshMatterDetection(res.frontMatter || parseFrontMatter(this.#draft.body_markdown));
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.articles.previewFailed);
    }
  }

  async #save(publishAfter = false) {
    if (this.#saving) return;
    const c = ADMIN_COPY.articles;
    if (!this.#draft.title.trim()) return toast.error(c.titleRequired);
    if (!this.#draft.slug.trim()) {
      this.#draft.slug = slugify(this.#draft.title);
      const slugInput = this.$('[data-field="slug"]');
      if (slugInput) slugInput.value = this.#draft.slug;
    }
    if (!this.#draft.category_id) return toast.error(c.categoryRequired);
    if (!this.#draft.body_markdown.trim()) return toast.error(c.bodyRequired);

    const payload = {
      category_id: this.#draft.category_id,
      cover_media_id: this.#draft.cover_media_id || null,
      series_id: this.#draft.series_id || null,
      title: this.#draft.title.trim(),
      slug: this.#draft.slug.trim(),
      summary: this.#draft.summary.trim() || null,
      body_markdown: this.#draft.body_markdown,
      allow_comments: this.#draft.allow_comments,
      tag_ids: this.#draft.tag_ids,
    };

    this.#saving = true;
    this.#syncBusyButtons();
    try {
      await adminStore.runQuiet(async () => {
        let saved;
        if (this.#draft.id) {
          saved = await adminApi.updateArticle(this.#draft.id, payload);
        } else {
          saved = await adminApi.createArticle(payload);
          this.#draft.id = saved.id;
          this.#loadedId = saved.id;
        }
        if (publishAfter) {
          saved = await adminApi.publishArticle(saved.id);
        }
        this.#draft.status = saved.status;
        this.#draft.updated_at = saved.updated_at;
        adminStore.patchArticle(saved);
        this.#syncCoverStrip();
      }, publishAfter ? c.savedAndPublishedToast : COMMON_COPY.status.saved);
    } finally {
      this.#saving = false;
      this.#syncBusyButtons();
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.articles;

    return html`
      <div class="topbar">
        <div class="topbar-left">
          <yukilog-back-pill id="edit-back-pill" fallback="#/articles" fallback-label="${ADMIN_COPY.navOrigins.articles}"></yukilog-back-pill>
          <span class="word-count" id="word-count"></span>
        </div>

        <div class="topbar-right">
          <yukilog-segmented value="${this.#mode}" data-role="mode" memory-key="admin:editor-mode"></yukilog-segmented>
          <yukilog-button tone="secondary" size="sm" pill data-act="save">
            ${c.saveDraft}
          </yukilog-button>
          <yukilog-button tone="ink" size="sm" pill data-act="publish">
            ${c.saveAndPublish}
          </yukilog-button>
        </div>
      </div>

      <div class="workspace">
        <div class="editor-col">
          <div class="editor-pane" id="editor-pane">
            <yukilog-editor placeholder="${c.sourcePlaceholder}"></yukilog-editor>
          </div>
          <div class="preview-box is-hidden" id="preview-pane">
            <yukilog-prose></yukilog-prose>
          </div>
        </div>

        <aside class="meta-col">
          <section class="cover-strip" id="cover-strip"></section>
          <div id="matter-host"></div>

          <section class="meta-panel">
            <div class="meta-grid">
              <yukilog-input label="${c.fieldTitle}" data-field="title"></yukilog-input>
              <yukilog-input label="${c.fieldSlug}" data-field="slug"></yukilog-input>

              <div class="meta-pair">
                <yukilog-select label="${c.fieldCategory}" data-field="category"></yukilog-select>
                <yukilog-select label="${c.fieldSeries}" data-field="series"></yukilog-select>
              </div>

              <yukilog-tag-input label="${c.fieldTags}"></yukilog-tag-input>

              <div class="summary-wrap">
                <yukilog-textarea label="${c.fieldSummary}" rows="3" maxlength="500" data-field="summary"></yukilog-textarea>
              </div>
            </div>

            <section id="article-checks" class="article-checks"></section>

            <footer class="meta-foot">
              <yukilog-toggle label="${c.fieldAllowComments}"></yukilog-toggle>
            </footer>
          </section>
        </aside>
      </div>

      <yukilog-media-picker images-only title="${c.pickCover}"></yukilog-media-picker>
      <yukilog-modal id="matter-modal" size="md" title="${c.matterModalTitle}">
        <div id="matter-modal-body"></div>
        <div slot="footer" id="matter-modal-foot"></div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.articles;

    this.$('#article-checks')?.addEventListener('click', (event) => {
      const target = event.target.closest('[data-check-line], [data-check-retry]');
      if (!target) return;
      if (target.hasAttribute('data-check-retry')) {
        this.#scheduleChecks(true);
        return;
      }
      this.#mode = 'write';
      this.#syncModeView();
      this.$('yukilog-editor')?.revealLine(Number(target.dataset.checkLine));
    }, { signal: this.signal });

    const modeSeg = this.$('[data-role="mode"]');
    if (modeSeg) {
      modeSeg.options = [
        { value: 'write', label: c.editorTabWrite },
        { value: 'preview', label: c.editorTabPreview },
      ];
      modeSeg.value = this.#mode;
      modeSeg.addEventListener(
        'change',
        (e) => {
          this.#mode = e.detail?.value || 'write';
          this.#syncModeView();
          if (this.#mode === 'preview') void this.#loadPreview();
        },
        { signal: this.signal },
      );
    }

    const editor = this.$('yukilog-editor');
    editor?.addEventListener(
      'input',
      (e) => {
        this.#draft.body_markdown = e.detail?.value ?? '';
        this.#syncWordCount();
        this.#scheduleMatterDetection();
      },
      { signal: this.signal },
    );

    this.$('[data-field="title"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.title = e.detail?.value ?? '';
        if (!this.#draft.id && !this.#draft.slug) {
          this.#draft.slug = slugify(this.#draft.title);
          const slugEl = this.$('[data-field="slug"]');
          if (slugEl) slugEl.value = this.#draft.slug;
        }
        this.#refreshMatterDetection();
      },
      { signal: this.signal },
    );

    this.$('[data-field="slug"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.slug = e.detail?.value ?? '';
        this.#refreshMatterDetection();
      },
      { signal: this.signal },
    );

    this.$('[data-field="summary"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.summary = e.detail?.value ?? '';
        this.#refreshMatterDetection();
      },
      { signal: this.signal },
    );

    this.$('[data-field="category"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.category_id = e.detail?.value || '';
        this.#refreshMatterDetection();
      },
      { signal: this.signal },
    );

    this.$('[data-field="series"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.series_id = e.detail?.value || null;
        this.#refreshMatterDetection();
      },
      { signal: this.signal },
    );

    const tagInput = this.$('yukilog-tag-input');
    tagInput?.addEventListener(
      'change',
      (e) => {
        this.#draft.tag_ids = e.detail?.value || [];
        this.#refreshMatterDetection();
      },
      { signal: this.signal },
    );
    tagInput?.addEventListener(
      'create-tag',
      (e) => {
        const name = e.detail?.name;
        if (!name) return;
        const slug = slugify(name) || `tag-${Date.now()}`;
        void adminStore.runQuiet(async () => {
          const created = await adminApi.createTag({ name, slug });
          adminStore.tags = [...adminStore.tags, created];
          this.#draft.tag_ids = [...new Set([...this.#draft.tag_ids, created.id])];
          this.#syncOptionsFromStore();
          this.#refreshMatterDetection();
        }, ADMIN_COPY.articles.tagCreatedToast(name));
      },
      { signal: this.signal },
    );

    this.$('yukilog-toggle')?.addEventListener(
      'change',
      (e) => {
        this.#draft.allow_comments = Boolean(e.detail?.checked);
      },
      { signal: this.signal },
    );

    const picker = this.$('yukilog-media-picker');
    picker?.addEventListener(
      'pick',
      (e) => {
        this.#draft.cover_media_id = e.detail?.media?.id || null;
        this.#syncCoverStrip();
      },
      { signal: this.signal },
    );

    this.$('[data-act="save"]')?.addEventListener('click', () => void this.#save(false), { signal: this.signal });
    this.$('[data-act="publish"]')?.addEventListener('click', () => void this.#save(true), { signal: this.signal });

    this.#syncAllFields();
  }
}

defineElement('yukilog-admin-article-edit', YukilogAdminArticleEdit);
