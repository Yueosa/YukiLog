/**
 * <yukilog-media-picker>：管理端共享媒体选择弹窗。
 * - 支持按用途分类筛选（全部 / 未使用 / 首屏背景 / 刊头背景 / 文章封面 / 系列封面 / 动态配图 / 正文插图 / 头像）；
 * - 持久化弹窗外壳 + 局部 renderInto，输入搜索或切换分类绝不丢焦不闪屏；
 * - 支持单选/多选、双击快选、右上小图标直达灯箱看高清大图。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html, renderInto } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import { ADMIN_COPY } from '../copy/admin.js';
import { formatBytes } from '../core/format.js';
import { openImageViewer } from './image-viewer.js';
import './modal.js';
import './button.js';
import './input.js';
import './empty.js';
import './icon.js';

const CATEGORY_ORDER = Object.freeze([
  'all',
  'unused',
  'used',
  'hero',
  'masthead',
  'article_cover',
  'series_cover',
  'dynamic',
  'inline',
  'avatar',
]);

const sheet = await loadStyleSheet(new URL('./media-picker.css', import.meta.url));

export class YukilogMediaPicker extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['open', 'multiple', 'images-only', 'title', 'heading'];

  #mounted = false;
  #title = '';
  #media = [];
  #selected = new Set();
  #query = '';
  #category = 'all';

  onConnect() {
    if (this.hasAttribute('heading')) {
      this.#title = this.getAttribute('heading') || '';
    } else if (this.hasAttribute('title')) {
      this.#title = this.getAttribute('title') || '';
      this.removeAttribute('title');
    }
  }

  get media() {
    return this.#media;
  }
  set media(list) {
    this.#media = Array.isArray(list) ? list : [];
    if (this.#mounted) this.#syncContent();
    else this.requestRender();
  }

  get open() {
    return this.hasAttribute('open');
  }
  set open(val) {
    const next = Boolean(val);
    this.toggleAttribute('open', next);
    if (next) {
      this.#query = '';
      this.#category = 'all';
    }
    this.#syncModalState();
  }

  setSelected(ids) {
    this.#selected = new Set(Array.isArray(ids) ? ids.filter(Boolean) : ids ? [ids] : []);
    if (this.#mounted) this.#syncContent();
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'title' || name === 'heading') {
      if (next !== null) {
        this.#title = next;
        if (name === 'title') this.removeAttribute('title');
        const modal = this.$('yukilog-modal');
        if (modal) modal.heading = this.#title || COMMON_COPY.picker.mediaTitle;
      }
      return;
    }
    if (!this.#mounted) {
      super.attributeChangedCallback(name, _old, next);
      return;
    }
    if (name === 'open') {
      this.#syncModalState();
      return;
    }
    this.#syncContent();
  }

  #syncModalState() {
    if (!this.#mounted) {
      this.requestRender();
      return;
    }
    const modal = this.$('yukilog-modal');
    if (modal) modal.open = this.open;
    const search = this.$('#picker-search');
    if (search && search.value !== this.#query) search.value = this.#query;
    if (this.open) this.#syncContent();
  }

  #confirm() {
    const picked = this.#media.filter((m) => this.#selected.has(m.id));
    this.open = false;
    this.emit('pick', { media: picked[0] ?? null, mediaList: picked });
  }

  #baseList() {
    const imagesOnly = this.hasAttribute('images-only');
    return this.#media.filter((item) => {
      if (imagesOnly && !item.media_type?.startsWith('image/')) return false;
      return true;
    });
  }

  #categoryOptions(base) {
    const hasUsageMeta = base.some((item) => Array.isArray(item._usages));
    if (!hasUsageMeta) return [];

    const labels = ADMIN_COPY.media.categories;
    const counts = new Map();
    for (const key of CATEGORY_ORDER) counts.set(key, 0);
    counts.set('all', base.length);

    for (const item of base) {
      const usages = Array.isArray(item._usages) && item._usages.length ? item._usages : ['unused'];
      const isUsed = typeof item._isUsed === 'boolean' ? item._isUsed : !usages.includes('unused');
      if (isUsed) counts.set('used', (counts.get('used') || 0) + 1);
      for (const u of usages) {
        counts.set(u, (counts.get(u) || 0) + 1);
      }
    }

    return CATEGORY_ORDER.map((key) => ({
      key,
      label: labels[key] || key,
      count: counts.get(key) || 0,
    })).filter((opt) => opt.key === 'all' || opt.key === 'unused' || opt.count > 0);
  }

  #syncFooter() {
    const btn = this.$('[data-act="confirm"]');
    if (!btn) return;
    btn.textContent = `${COMMON_COPY.actions.confirm}（${this.#selected.size}）`;
    if (this.#selected.size) btn.removeAttribute('disabled');
    else btn.setAttribute('disabled', '');
  }

  #syncContent() {
    const catHost = this.$('#picker-cats');
    const gridHost = this.$('#picker-grid');
    if (!catHost || !gridHost) return;

    const base = this.#baseList();
    const catOpts = this.#categoryOptions(base);

    if (catOpts.length) {
      if (!catOpts.some((opt) => opt.key === this.#category)) this.#category = 'all';
      renderInto(
        catHost,
        html`
          <div class="cat-bar" role="group">
            ${catOpts.map(
              (opt) => html`
                <button
                  class="cat-pill ${this.#category === opt.key ? 'is-active' : ''} ${opt.key === 'unused' ? 'is-unused' : ''} ${opt.key === 'used' ? 'is-used' : ''}"
                  type="button"
                  data-cat="${opt.key}"
                >
                  <span>${opt.label}</span>
                  <span class="cat-count">${opt.count}</span>
                </button>
              `,
            )}
          </div>
        `,
      );
      for (const btn of catHost.querySelectorAll('[data-cat]')) {
        btn.addEventListener('click', () => {
          const next = btn.dataset.cat || 'all';
          if (next === this.#category) return;
          this.#category = next;
          this.#syncContent();
        });
      }
    } else {
      catHost.replaceChildren();
    }

    const q = this.#query.trim().toLowerCase();
    const list = base.filter((item) => {
      if (this.#category !== 'all' && Array.isArray(item._usages)) {
        const isUsed = typeof item._isUsed === 'boolean' ? item._isUsed : !item._usages.includes('unused');
        if (this.#category === 'used') {
          if (!isUsed) return false;
        } else if (this.#category === 'unused') {
          if (isUsed) return false;
        } else if (!item._usages.includes(this.#category)) {
          return false;
        }
      }
      if (q) {
        const hay = `${item.original_name || ''} ${item.source_url || ''} ${(item._refs || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!list.length) {
      renderInto(gridHost, html`<yukilog-empty text="${ADMIN_COPY.media.pickerEmpty}"></yukilog-empty>`);
      this.#syncFooter();
      return;
    }

    const gallery = list.map((item) => ({ src: item.url, alt: item.original_name || '' }));
    renderInto(
      gridHost,
      html`
        <div class="grid">
          ${list.map((item, idx) => {
            const selected = this.#selected.has(item.id);
            const src = item.thumb_url || item.card_url || item.url;
            const badgeLabel = item._primaryLabel || '';
            const isUnused = item._primaryCategory === 'unused';
            const isGif = item.media_type === 'image/gif';
            const refs = Array.isArray(item._refs) ? item._refs : [];
            const refSummary = refs.length ? refs.join(' · ') : '';
            const extraCount = Math.max(0, (item._usages?.length || 1) - 1);
            return html`
              <div class="item ${selected ? 'is-selected' : ''} ${!isUnused ? 'is-used' : ''}" role="button" tabindex="0" data-id="${item.id}">
                <div class="thumb-wrap">
                  <img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">
                  ${badgeLabel
                    ? html`<span class="usage-chip ${isUnused ? 'is-unused' : ''}" ${refSummary ? html`data-tip="${refSummary}" data-tip-pos="bottom"` : ''}>${badgeLabel}${extraCount ? ` +${extraCount}` : ''}</span>`
                    : ''}
                  ${isGif ? html`<span class="gif-chip">GIF</span>` : ''}
                  ${selected
                    ? html`<span class="check-badge" aria-hidden="true"><yukilog-icon name="check" size="12"></yukilog-icon></span>`
                    : ''}
                  <button
                    class="zoom-btn"
                    type="button"
                    data-zoom-idx="${idx}"
                    aria-label="${COMMON_COPY.picker.previewLargeAria}"
                  >
                    <yukilog-icon name="zoom-in" size="13"></yukilog-icon>
                  </button>
                </div>
                <div class="meta">
                  <span class="name">${item.original_name}</span>
                  ${refSummary
                    ? html`<span class="ref-line" data-tip="${refSummary}">${refs[0]}${refs.length > 1 ? ` +${refs.length - 1}` : ''}</span>`
                    : html`<span class="size">${formatBytes(item.byte_size)}${item.width ? ` · ${item.width}×${item.height}` : ''}</span>`}
                </div>
              </div>
            `;
          })}
        </div>
      `,
    );

    const multiple = this.hasAttribute('multiple');
    for (const card of gridHost.querySelectorAll('.item')) {
      const toggle = () => {
        const id = card.dataset.id;
        if (multiple) {
          if (this.#selected.has(id)) this.#selected.delete(id);
          else this.#selected.add(id);
        } else {
          this.#selected = new Set([id]);
        }
        this.#syncSelectionDom(gridHost);
        this.#syncFooter();
      };
      card.addEventListener('click', toggle);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
      card.addEventListener('dblclick', () => {
        this.#selected = new Set([card.dataset.id]);
        this.#confirm();
      });
    }

    for (const btn of gridHost.querySelectorAll('[data-zoom-idx]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openImageViewer(gallery, Number(btn.dataset.zoomIdx) || 0);
      });
    }

    this.#syncFooter();
  }

  #syncSelectionDom(gridHost) {
    for (const card of gridHost.querySelectorAll('.item')) {
      const isSelected = this.#selected.has(card.dataset.id);
      card.classList.toggle('is-selected', isSelected);
      const wrap = card.querySelector('.thumb-wrap');
      const existing = wrap?.querySelector('.check-badge');
      if (isSelected && !existing && wrap) {
        const badge = document.createElement('span');
        badge.className = 'check-badge';
        badge.setAttribute('aria-hidden', 'true');
        const icon = document.createElement('yukilog-icon');
        icon.setAttribute('name', 'check');
        icon.setAttribute('size', '12');
        badge.appendChild(icon);
        wrap.appendChild(badge);
      } else if (!isSelected && existing) {
        existing.remove();
      }
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const title = this.#title || COMMON_COPY.picker.mediaTitle;

    return html`
      <yukilog-modal heading="${title}" size="xl" ${this.open ? 'open' : ''}>
        <div class="toolbar">
          <yukilog-input
            id="picker-search"
            placeholder="${ADMIN_COPY.media.pickerSearchPlaceholder}"
            value="${this.#query}"
          ></yukilog-input>
        </div>
        <div id="picker-cats"></div>
        <div class="grid-host" id="picker-grid"></div>
        <div slot="footer" class="footer-ops">
          <yukilog-button tone="ghost" pill data-act="cancel">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="ink" pill data-act="confirm" disabled>${COMMON_COPY.actions.confirm}（0）</yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const modal = this.$('yukilog-modal');
    modal?.addEventListener(
      'close',
      () => {
        this.open = false;
        this.emit('close');
      },
      { signal: this.signal },
    );

    this.$('#picker-search')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.#syncContent();
      },
      { signal: this.signal },
    );

    this.$('[data-act="cancel"]')?.addEventListener(
      'click',
      () => {
        this.open = false;
        this.emit('close');
      },
      { signal: this.signal },
    );

    this.$('[data-act="confirm"]')?.addEventListener('click', () => this.#confirm(), { signal: this.signal });

    this.#syncContent();
  }
}

defineElement('yukilog-media-picker', YukilogMediaPicker);
