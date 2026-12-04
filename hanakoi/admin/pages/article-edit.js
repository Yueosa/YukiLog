/** 管理端文章写作工作台：<yukilog-admin-article-edit>
 * 采用清晰的 7:3 百分比双栏布局（无多余滚动条）：
 * 顶部：返回按钮 | 写作/预览切换 & 保存/发布操作栏
 * 左侧 70%：全高 <yukilog-editor> 与原位 <yukilog-prose> 实时预览切换
 * 右侧 30%：文章实时预览卡片 + 紧凑元数据表单（支持 Front Matter 一键同步与显式创建标签） */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDate, slugify } from '../../shared/core/format.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const STYLES = `
:host {
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-4);
  height: calc(100dvh - 108px);
  min-height: 520px;
}
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
  flex: none;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: var(--yk-space-2);
}
.workspace {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 7fr) minmax(0, 3fr);
  gap: var(--yk-space-4);
}
.editor-col {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.editor-col yukilog-editor {
  flex: 1;
  min-height: 0;
}
.preview-box {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: var(--yk-space-6);
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-card);
  background: var(--yk-color-surface);
  scrollbar-width: none;
}
.preview-box::-webkit-scrollbar { display: none; }
.meta-col {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-3);
  overflow-y: auto;
  scrollbar-width: none;
}
.meta-col::-webkit-scrollbar { display: none; }
.preview-card-cover {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface-muted);
  display: block;
  margin-bottom: var(--yk-space-3);
}
.preview-card-title {
  margin: 0 0 6px;
  font-family: var(--yk-font-serif);
  font-size: var(--yk-text-base);
  font-weight: 700;
}
.preview-card-summary {
  margin: 0 0 8px;
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.preview-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--yk-text-xs);
  color: var(--yk-color-ink-faint);
}
.meta-stack {
  display: flex;
  flex-direction: column;
  gap: var(--yk-space-3);
}
.cover-row {
  display: flex;
  align-items: center;
  gap: var(--yk-space-2);
}
.matter-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-2);
  padding: 8px 12px;
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-primary-soft);
  color: var(--yk-color-primary-strong);
  font-size: var(--yk-text-xs);
  font-weight: 600;
}
@media (max-width: 1080px) {
  :host { height: auto; }
  .workspace { grid-template-columns: 1fr; }
  .editor-col yukilog-editor { min-height: 440px; }
}
`;

export class YukilogAdminArticleEdit extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['article-id'];

  #mode = 'write'; // write | preview
  #previewHtml = '';
  #detectedMatter = null;
  #loadedId = '__init__';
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
    adminStore.addEventListener('change', () => this.requestRender(), { signal: this.signal });
    void this.#syncArticle();
  }

  attributeChangedCallback(name, _old, _next) {
    if (name === 'article-id') {
      void this.#syncArticle();
      return;
    }
    super.attributeChangedCallback();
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
      this.requestRender();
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
      this.requestRender();
    } catch (error) {
      toast.error(error?.message || '加载文章失败');
    }
  }

  async #loadPreview() {
    if (!this.#draft.body_markdown.trim()) {
      this.#previewHtml = '';
      this.#detectedMatter = null;
      this.requestRender();
      return;
    }
    try {
      const res = await adminApi.previewMarkup(this.#draft.body_markdown);
      this.#previewHtml = res.html;
      this.#detectedMatter = res.frontMatter || null;
      this.requestRender();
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
      const cat = adminStore.categories.find(
        (c) => c.name === fm.category || c.slug === fm.category,
      );
      if (cat) this.#draft.category_id = cat.id;
    }
    if (Array.isArray(fm.tags) && fm.tags.length) {
      const matched = fm.tags
        .map((name) => adminStore.tags.find((t) => t.name.toLowerCase() === name.toLowerCase())?.id)
        .filter(Boolean);
      if (matched.length) this.#draft.tag_ids = [...new Set([...this.#draft.tag_ids, ...matched])];
    }
    this.#detectedMatter = null;
    toast.success('已同步 Front Matter 元数据');
    this.requestRender();
  }

  async #save(publishAfter = false) {
    if (!this.#draft.title.trim()) return toast.error('请填写文章标题');
    if (!this.#draft.slug.trim()) this.#draft.slug = slugify(this.#draft.title);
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

    await adminStore.run(async () => {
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
      await adminStore.refreshAll();
    }, publishAfter ? '文章已保存并发布' : COMMON_COPY.status.saved);
  }

  template() {
    const c = ADMIN_COPY.articles;
    const cover = this.#draft.cover_media_id
      ? adminStore.media.find((m) => m.id === this.#draft.cover_media_id)
      : null;
    const catName =
      adminStore.categories.find((item) => item.id === this.#draft.category_id)?.name || '未分类';

    return html`
      <div class="topbar">
        <yukilog-button tone="ghost" size="sm" data-act="back">
          <yukilog-icon name="chevron-left" size="15"></yukilog-icon>
          ${COMMON_COPY.actions.back}
        </yukilog-button>
        <div class="topbar-right">
          <yukilog-segmented value="${this.#mode}" data-role="mode"></yukilog-segmented>
          <yukilog-button tone="secondary" size="sm" data-act="save" ${adminStore.busy ? 'loading' : ''}>
            ${c.saveDraft}
          </yukilog-button>
          <yukilog-button tone="primary" size="sm" data-act="publish" ${adminStore.busy ? 'loading' : ''}>
            ${c.saveAndPublish}
          </yukilog-button>
        </div>
      </div>

      <div class="workspace">
        <div class="editor-col">
          ${this.#mode === 'write'
            ? html`<yukilog-editor placeholder="${c.sourcePlaceholder}"></yukilog-editor>`
            : html`<div class="preview-box"><yukilog-prose></yukilog-prose></div>`}
        </div>

        <aside class="meta-col">
          <yukilog-card padding="sm">
            ${cover ? html`<img class="preview-card-cover" src="${cover.card_url || cover.url}" alt="">` : ''}
            <h4 class="preview-card-title">${this.#draft.title || '未命名文章'}</h4>
            <p class="preview-card-summary">${this.#draft.summary || '填写摘要后将展示在文章卡片上…'}</p>
            <div class="preview-card-foot">
              <yukilog-badge tone="primary">${catName}</yukilog-badge>
              <span>${this.#draft.updated_at ? formatDate(this.#draft.updated_at, { withTime: true }) : '尚未保存'} · ${this.#draft.allow_comments ? '开放评论' : '关闭评论'}</span>
            </div>
          </yukilog-card>

          ${this.#detectedMatter
            ? html`<div class="matter-banner">
                <span>${c.importMatter}</span>
                <yukilog-button size="sm" tone="primary" data-act="apply-matter">同步</yukilog-button>
              </div>`
            : ''}

          <yukilog-panel title="${c.metaSection}">
            <div class="meta-stack">
              <yukilog-input label="${c.fieldTitle}" data-field="title" value="${this.#draft.title}"></yukilog-input>
              <yukilog-input label="${c.fieldSlug}" data-field="slug" value="${this.#draft.slug}"></yukilog-input>
              <yukilog-select label="${c.fieldCategory}" data-field="category"></yukilog-select>
              <yukilog-select label="${c.fieldSeries}" data-field="series"></yukilog-select>
              <yukilog-tag-input label="${c.fieldTags}"></yukilog-tag-input>
              <yukilog-textarea label="${c.fieldSummary}" rows="3" maxlength="500" data-field="summary" value="${this.#draft.summary}"></yukilog-textarea>
              <div class="cover-row">
                <yukilog-button size="sm" data-act="pick-cover">${cover ? '更换封面' : '选择封面'}</yukilog-button>
                ${cover ? html`<yukilog-button size="sm" tone="ghost" data-act="clear-cover">清除</yukilog-button>` : ''}
              </div>
              <yukilog-toggle label="${c.fieldAllowComments}" ${this.#draft.allow_comments ? 'checked' : ''}></yukilog-toggle>
            </div>
          </yukilog-panel>
        </aside>
      </div>

      <yukilog-media-picker images-only title="选择文章封面"></yukilog-media-picker>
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
          this.#mode = e.detail.value;
          if (this.#mode === 'preview') void this.#loadPreview();
          else this.requestRender();
        },
        { signal: this.signal },
      );
    }

    const editor = this.$('yukilog-editor');
    if (editor) {
      editor.value = this.#draft.body_markdown;
      editor.addEventListener(
        'input',
        (e) => {
          this.#draft.body_markdown = e.detail.value;
        },
        { signal: this.signal },
      );
    }

    const prose = this.$('yukilog-prose');
    if (prose) prose.contentHtml = this.#previewHtml;

    const catSel = this.$('[data-field="category"]');
    if (catSel) {
      catSel.options = adminStore.categories.map((cat) => ({ value: cat.id, label: cat.name }));
      catSel.value = this.#draft.category_id;
      catSel.addEventListener(
        'change',
        (e) => {
          this.#draft.category_id = e.detail.value;
          this.requestRender();
        },
        { signal: this.signal },
      );
    }

    const seriesSel = this.$('[data-field="series"]');
    if (seriesSel) {
      seriesSel.options = [
        { value: '', label: c.fieldSeriesNone },
        ...adminStore.series.map((s) => ({ value: s.id, label: s.name })),
      ];
      seriesSel.value = this.#draft.series_id || '';
      seriesSel.addEventListener(
        'change',
        (e) => {
          this.#draft.series_id = e.detail.value || null;
        },
        { signal: this.signal },
      );
    }

    const tagInput = this.$('yukilog-tag-input');
    if (tagInput) {
      tagInput.tags = adminStore.tags;
      tagInput.value = this.#draft.tag_ids;
      tagInput.addEventListener(
        'change',
        (e) => {
          this.#draft.tag_ids = e.detail.value;
        },
        { signal: this.signal },
      );
      tagInput.addEventListener(
        'create-tag',
        (e) => {
          const name = e.detail.name;
          const slug = slugify(name) || `tag-${Date.now()}`;
          void adminStore.run(async () => {
            const created = await adminApi.createTag({ name, slug });
            await adminStore.refreshAll();
            this.#draft.tag_ids = [...new Set([...this.#draft.tag_ids, created.id])];
            this.requestRender();
          }, `已创建标签「${name}」`);
        },
        { signal: this.signal },
      );
    }

    this.$('[data-field="title"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.title = e.detail.value;
        if (!this.#draft.id && !this.#draft.slug) this.#draft.slug = slugify(this.#draft.title);
      },
      { signal: this.signal },
    );
    this.$('[data-field="slug"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.slug = e.detail.value;
      },
      { signal: this.signal },
    );
    this.$('[data-field="summary"]')?.addEventListener(
      'input',
      (e) => {
        this.#draft.summary = e.detail.value;
      },
      { signal: this.signal },
    );
    this.$('yukilog-toggle')?.addEventListener(
      'change',
      (e) => {
        this.#draft.allow_comments = e.detail.checked;
        this.requestRender();
      },
      { signal: this.signal },
    );

    const picker = this.$('yukilog-media-picker');
    if (picker) {
      picker.media = adminStore.media;
      picker.addEventListener(
        'pick',
        (e) => {
          this.#draft.cover_media_id = e.detail.media?.id || null;
          this.requestRender();
        },
        { signal: this.signal },
      );
    }

    this.$('[data-act="pick-cover"]')?.addEventListener(
      'click',
      () => {
        picker.setSelected(this.#draft.cover_media_id);
        picker.open = true;
      },
      { signal: this.signal },
    );
    this.$('[data-act="clear-cover"]')?.addEventListener(
      'click',
      () => {
        this.#draft.cover_media_id = null;
        this.requestRender();
      },
      { signal: this.signal },
    );
    this.$('[data-act="apply-matter"]')?.addEventListener('click', () => this.#applyFrontMatter(), { signal: this.signal });
    this.$('[data-act="back"]')?.addEventListener('click', () => navigateHash('#/articles'), { signal: this.signal });
    this.$('[data-act="save"]')?.addEventListener('click', () => void this.#save(false), { signal: this.signal });
    this.$('[data-act="publish"]')?.addEventListener('click', () => void this.#save(true), { signal: this.signal });
  }
}

defineElement('yukilog-admin-article-edit', YukilogAdminArticleEdit);
