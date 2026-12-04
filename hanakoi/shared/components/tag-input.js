/** <yukilog-tag-input>：可搜索多选标签控件 + 显式创建新标签入口。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { html } from '../core/html.js';
import './icon.js';

const STYLES = `
:host {
  display: block;
}
.wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.label {
  font-size: var(--yk-text-sm);
  font-weight: 600;
  color: var(--yk-color-ink);
}
.box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 5px 8px;
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface);
}
.box:focus-within {
  border-color: var(--yk-color-primary-strong);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--yk-color-primary) 24%, transparent);
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--yk-radius-pill);
  background: var(--yk-color-primary-soft);
  color: var(--yk-color-primary-strong);
  font-size: var(--yk-text-xs);
  font-weight: 600;
}
.chip button {
  display: inline-flex;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.search {
  flex: 1;
  min-width: 110px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--yk-color-ink);
  font: inherit;
  font-size: var(--yk-text-sm);
}
.suggestions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-sm);
  background: var(--yk-color-surface-subtle);
}
.sug {
  padding: 3px 10px;
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-pill);
  background: var(--yk-color-surface);
  color: var(--yk-color-ink);
  font: inherit;
  font-size: var(--yk-text-xs);
  cursor: pointer;
}
.sug:hover {
  border-color: var(--yk-color-primary-strong);
  color: var(--yk-color-primary-strong);
}
.sug.is-create {
  border-style: dashed;
  color: var(--yk-color-primary-strong);
}
`;

export class YukilogTagInput extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['label', 'placeholder'];

  #allTags = [];
  #selectedIds = [];
  #query = '';

  get tags() {
    return this.#allTags;
  }
  set tags(list) {
    this.#allTags = Array.isArray(list) ? list : [];
    this.requestRender();
  }

  get value() {
    return [...this.#selectedIds];
  }
  set value(ids) {
    this.#selectedIds = Array.isArray(ids) ? [...ids] : [];
    this.requestRender();
  }

  #add(id) {
    if (this.#selectedIds.includes(id)) return;
    this.#selectedIds = [...this.#selectedIds, id];
    this.#query = '';
    this.requestRender();
    this.emit('change', { value: this.value });
  }

  #remove(id) {
    this.#selectedIds = this.#selectedIds.filter((item) => item !== id);
    this.requestRender();
    this.emit('change', { value: this.value });
  }

  template() {
    const label = this.getAttribute('label') || '';
    const placeholder = this.getAttribute('placeholder') || '搜索或添加标签…';
    const selected = this.#selectedIds
      .map((id) => this.#allTags.find((tag) => tag.id === id))
      .filter(Boolean);
    const q = this.#query.trim().toLowerCase();
    const candidates = this.#allTags
      .filter((tag) => !this.#selectedIds.includes(tag.id))
      .filter((tag) => !q || tag.name.toLowerCase().includes(q) || tag.slug.toLowerCase().includes(q))
      .slice(0, 12);
    const exactMatch = this.#allTags.some((tag) => tag.name.toLowerCase() === q);

    return html`
      <div class="wrap">
        ${label ? html`<span class="label">${label}</span>` : ''}
        <div class="box">
          ${selected.map(
            (tag) => html`
              <span class="chip">
                #${tag.name}
                <button type="button" data-remove="${tag.id}" aria-label="移除 ${tag.name}">
                  <yukilog-icon name="close" size="12"></yukilog-icon>
                </button>
              </span>
            `,
          )}
          <input class="search" type="text" placeholder="${placeholder}" value="${this.#query}">
        </div>
        ${candidates.length || (q && !exactMatch)
          ? html`<div class="suggestions">
              ${candidates.map(
                (tag) => html`<button class="sug" type="button" data-add="${tag.id}">#${tag.name}</button>`,
              )}
              ${q && !exactMatch
                ? html`<button class="sug is-create" type="button" data-create="${this.#query.trim()}">
                    ＋ 创建标签「${this.#query.trim()}」
                  </button>`
                : ''}
            </div>`
          : ''}
      </div>
    `;
  }

  onRendered() {
    const input = this.$('.search');
    if (input) {
      input.addEventListener(
        'input',
        () => {
          this.#query = input.value;
          const pos = input.selectionStart ?? input.value.length;
          this.updateNow();
          const refreshed = this.$('.search');
          refreshed?.focus();
          refreshed?.setSelectionRange(pos, pos);
        },
        { signal: this.signal },
      );
    }
    for (const btn of this.$$('[data-remove]')) {
      btn.addEventListener('click', () => this.#remove(btn.dataset.remove), { signal: this.signal });
    }
    for (const btn of this.$$('[data-add]')) {
      btn.addEventListener('click', () => this.#add(btn.dataset.add), { signal: this.signal });
    }
    const createBtn = this.$('[data-create]');
    if (createBtn) {
      createBtn.addEventListener(
        'click',
        () => {
          const name = createBtn.dataset.create;
          this.#query = '';
          this.requestRender();
          this.emit('create-tag', { name });
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-tag-input', YukilogTagInput);
