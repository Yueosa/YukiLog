/**
 * 管理端文章写作工作台：<yukilog-admin-article-edit>
 * - 持久化双模外壳：<yukilog-editor> 与 <yukilog-prose> 并存切换，写作 ↔ 预览绝不丢失光标与 Undo 历史；
 * - 7:3 一屏 100dvh 布局：右栏由「紧凑封面横条卡 + 双列元数据面板（分类/系列并排 + 聚焦浮出标签下拉 + 自适应摘要）」组成，一屏无裁剪展示全部字段；
 * - 支持 Ctrl+S / Cmd+S 快捷保存，保存后原地同步 adminStore 不触发编辑器重建。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate, slugify } from '../../shared/core/format.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';
import { classifyMediaList } from '../state/media-usage.js';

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
    this.#detectedMatter = null;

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
      toast.error(error?.message || '加载文章失败');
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

  #syncMatterBanner() {
    const host = this.$('#matter-host');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    if (!this.#detectedMatter) {
      host.replaceChildren();
      return;
    }
    renderInto(
      host,
      html`
        <div class="matter-banner">
          <span>${c.importMatter}</span>
          <yukilog-button size="sm" tone="primary" data-act="apply-matter">${c.applyMatter}</yukilog-button>
        </div>
      `,
    );
    host.querySelector('[data-act="apply-matter"]')?.addEventListener('click', () => this.#applyFrontMatter());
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
            ${this.#draft.updated_at ? `${c.updatedLabel}于 ${formatDate(this.#draft.updated_at, { withTime: true })}` : c.unsavedHint}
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
    this.#syncMatterBanner();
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
      this.#detectedMatter = null;
      if (prose) prose.contentHtml = '';
      this.#syncMatterBanner();
      return;
    }
    try {
      const res = await adminApi.previewMarkup(this.#draft.body_markdown);
      this.#previewHtml = res.html;
      this.#detectedMatter = res.frontMatter || null;
      if (prose) prose.contentHtml = this.#previewHtml;
      this.#syncMatterBanner();
    } catch (error) {
      toast.error(error?.message || '预览渲染失败');
    }
  }

  #applyFrontMatter() {
    const fm = this.#detectedMatter;
    if (!fm) return;
    if (fm.title) this.#draft.title = fm.title;
    if (fm.slug) this.#draft.slug = fm.slug;
    if (fm.summary) this.#draft.summary = fm.summary;
    if (fm.category) {
      const cat = adminStore.categories.find((c) => c.name === fm.category || c.slug === fm.category);
      if (cat) this.#draft.category_id = cat.id;
    }
    if (Array.isArray(fm.tags) && fm.tags.length) {
      const matched = fm.tags
        .map((name) => adminStore.tags.find((t) => t.name.toLowerCase() === name.toLowerCase())?.id)
        .filter(Boolean);
      if (matched.length) this.#draft.tag_ids = [...new Set([...this.#draft.tag_ids, ...matched])];
    }
    this.#detectedMatter = null;
    toast.success(ADMIN_COPY.articles.matterSyncedToast);
    this.#syncAllFields();
  }

  async #save(publishAfter = false) {
    if (this.#saving) return;
    const c = ADMIN_COPY.articles;
    if (!this.#draft.title.trim()) return toast.error('请填写文章标题');
    if (!this.#draft.slug.trim()) {
      this.#draft.slug = slugify(this.#draft.title);
      const slugInput = this.$('[data-field="slug"]');
      if (slugInput) slugInput.value = this.#draft.slug;
    }
    if (!this.#draft.category_id) return toast.error('请选择主分类');
    if (!this.#draft.body_markdown.trim()) return toast.error('正文不能为空');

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
          <yukilog-button tone="ghost" size="sm" pill data-act="back">
            <yukilog-icon name="chevron-left" size="15"></yukilog-icon>
            ${COMMON_COPY.actions.back}
          </yukilog-button>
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

            <footer class="meta-foot">
              <yukilog-toggle label="${c.fieldAllowComments}"></yukilog-toggle>
            </footer>
          </section>
        </aside>
      </div>

      <yukilog-media-picker images-only title="${c.pickCover}"></yukilog-media-picker>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.articles;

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
      },
      { signal: this.signal },
    );

    this.$('[data-field="slug"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.slug = e.detail?.value ?? '';
      },
      { signal: this.signal },
    );

    this.$('[data-field="summary"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.summary = e.detail?.value ?? '';
      },
      { signal: this.signal },
    );

    this.$('[data-field="category"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.category_id = e.detail?.value || '';
      },
      { signal: this.signal },
    );

    this.$('[data-field="series"]')?.addEventListener(
      'change',
      (e) => {
        this.#draft.series_id = e.detail?.value || null;
      },
      { signal: this.signal },
    );

    const tagInput = this.$('yukilog-tag-input');
    tagInput?.addEventListener(
      'change',
      (e) => {
        this.#draft.tag_ids = e.detail?.value || [];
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
        }, `已创建标签「${name}」`);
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

    this.$('[data-act="back"]')?.addEventListener('click', () => navigateHash('#/articles'), { signal: this.signal });
    this.$('[data-act="save"]')?.addEventListener('click', () => void this.#save(false), { signal: this.signal });
    this.$('[data-act="publish"]')?.addEventListener('click', () => void this.#save(true), { signal: this.signal });

    this.#syncAllFields();
  }
}

defineElement('yukilog-admin-article-edit', YukilogAdminArticleEdit);
