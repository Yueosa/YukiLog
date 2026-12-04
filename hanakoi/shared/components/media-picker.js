/** <yukilog-media-picker>：管理端共享媒体选择弹窗（支持单选/多选 + 搜索 + 仅图片过滤）。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import { formatBytes } from '../core/format.js';
import './modal.js';
import './button.js';
import './input.js';
import './empty.js';

const STYLES = `
:host { display: contents; }
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--yk-space-3);
  margin-bottom: var(--yk-space-4);
}
.toolbar yukilog-input { flex: 1; }
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(146px, 1fr));
  gap: var(--yk-space-3);
}
.item {
  display: flex;
  flex-direction: column;
  border: 2px solid var(--yk-color-border);
  border-radius: var(--yk-radius-md);
  background: var(--yk-color-surface);
  overflow: hidden;
  padding: 0;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--yk-dur-fast) var(--yk-ease-out), transform var(--yk-dur-fast) var(--yk-ease-out);
}
.item:hover {
  border-color: var(--yk-color-primary);
  transform: translateY(-1px);
}
.item.is-selected {
  border-color: var(--yk-color-primary-strong);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--yk-color-primary) 30%, transparent);
}
.thumb {
  width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
  background: var(--yk-color-surface-muted);
  display: block;
}
.meta {
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.name {
  font-size: var(--yk-text-xs);
  font-weight: 600;
  color: var(--yk-color-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.size {
  font-family: var(--yk-font-mono);
  font-size: 11px;
  color: var(--yk-color-ink-faint);
}
`;

export class YukilogMediaPicker extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['open', 'multiple', 'images-only', 'title'];

  #media = [];
  #selected = new Set();
  #query = '';

  get media() { return this.#media; }
  set media(list) {
    this.#media = Array.isArray(list) ? list : [];
    this.requestRender();
  }

  get open() { return this.hasAttribute('open'); }
  set open(val) {
    this.toggleAttribute('open', Boolean(val));
    if (val) this.#query = '';
    this.requestRender();
  }

  setSelected(ids) {
    this.#selected = new Set(Array.isArray(ids) ? ids.filter(Boolean) : ids ? [ids] : []);
    this.requestRender();
  }

  #confirm() {
    const picked = this.#media.filter((m) => this.#selected.has(m.id));
    this.open = false;
    this.emit('pick', { media: picked[0] ?? null, mediaList: picked });
  }

  template() {
    const title = this.getAttribute('title') || '从媒体库选择';
    const imagesOnly = this.hasAttribute('images-only');
    const q = this.#query.trim().toLowerCase();
    const list = this.#media.filter((item) => {
      if (imagesOnly && !item.media_type?.startsWith('image/')) return false;
      if (q && !item.original_name.toLowerCase().includes(q)) return false;
      return true;
    });

    return html`
      <yukilog-modal title="${title}" size="xl" ${this.open ? 'open' : ''}>
        <div class="toolbar">
          <yukilog-input placeholder="按文件名搜索媒体…" value="${this.#query}"></yukilog-input>
        </div>
        ${list.length
          ? html`<div class="grid">
              ${list.map((item) => {
                const selected = this.#selected.has(item.id);
                const src = item.thumb_url || item.card_url || item.url;
                return html`
                  <button class="item ${selected ? 'is-selected' : ''}" type="button" data-id="${item.id}">
                    <img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">
                    <span class="meta">
                      <span class="name" title="${item.original_name}">${item.original_name}</span>
                      <span class="size">${formatBytes(item.byte_size)}</span>
                    </span>
                  </button>
                `;
              })}
            </div>`
          : html`<yukilog-empty text="没有匹配的媒体文件"></yukilog-empty>`}
        <div slot="footer">
          <yukilog-button tone="secondary" data-act="cancel">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button tone="primary" data-act="confirm" ${this.#selected.size ? '' : 'disabled'}>
            ${COMMON_COPY.actions.confirm}（${this.#selected.size}）
          </yukilog-button>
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

    const search = this.$('yukilog-input');
    search?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.requestRender();
      },
      { signal: this.signal },
    );

    const multiple = this.hasAttribute('multiple');
    for (const btn of this.$$('.item')) {
      btn.addEventListener(
        'click',
        () => {
          const id = btn.dataset.id;
          if (multiple) {
            if (this.#selected.has(id)) this.#selected.delete(id);
            else this.#selected.add(id);
          } else {
            this.#selected = new Set([id]);
          }
          this.requestRender();
        },
        { signal: this.signal },
      );
      btn.addEventListener(
        'dblclick',
        () => {
          this.#selected = new Set([btn.dataset.id]);
          this.#confirm();
        },
        { signal: this.signal },
      );
    }

    this.$('[data-act="cancel"]')?.addEventListener(
      'click',
      () => {
        this.open = false;
        this.emit('close');
      },
      { signal: this.signal },
    );
    this.$('[data-act="confirm"]')?.addEventListener('click', () => this.#confirm(), { signal: this.signal });
  }
}

defineElement('yukilog-media-picker', YukilogMediaPicker);
