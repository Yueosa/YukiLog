/**
 * <yukilog-tag-input>：可搜索多选标签控件 + 显式创建新标签入口。
 * - 候选列表默认收起，聚焦输入框或输入关键字时作为浮动下拉面板展开（绝不侵占表单垂直高度）；
 * - 严格阻断内部原生 input 事件穿透，防止撞名覆盖外层监听。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html, renderInto } from '../core/html.js';
import { COMMON_COPY } from '../copy/common.js';
import '../ui/icon.js';

const sheet = await loadStyleSheet(new URL('./tag-input.css', import.meta.url));

export class YukilogTagInput extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['label', 'placeholder'];

  #allTags = [];
  #selectedIds = [];
  #query = '';
  #open = false;
  #mounted = false;

  get tags() {
    return this.#allTags;
  }
  set tags(list) {
    this.#allTags = Array.isArray(list) ? list : [];
    if (this.#mounted) this.#syncContent();
    else this.requestRender();
  }

  get value() {
    return [...this.#selectedIds];
  }
  set value(ids) {
    this.#selectedIds = Array.isArray(ids) ? [...ids] : [];
    if (this.#mounted) this.#syncContent();
    else this.requestRender();
  }

  onConnect() {
    document.addEventListener(
      'mousedown',
      (event) => {
        if (this.#open && !event.composedPath().includes(this)) {
          this.#open = false;
          this.#syncDropdown();
        }
      },
      { signal: this.signal },
    );
  }

  #add(id) {
    if (this.#selectedIds.includes(id)) return;
    this.#selectedIds = [...this.#selectedIds, id];
    this.#query = '';
    const input = this.$('.search');
    if (input) input.value = '';
    this.#syncContent();
    this.emit('change', { value: this.value });
  }

  #remove(id) {
    this.#selectedIds = this.#selectedIds.filter((item) => item !== id);
    this.#syncContent();
    this.emit('change', { value: this.value });
  }

  #syncContent() {
    this.#syncChips();
    this.#syncDropdown();
  }

  #syncChips() {
    const host = this.$('#chips-host');
    if (!host) return;
    const selected = this.#selectedIds
      .map((id) => this.#allTags.find((tag) => tag.id === id))
      .filter(Boolean);

    renderInto(
      host,
      html`${selected.map(
        (tag) => html`
          <span class="chip">
            #${tag.name}
            <button type="button" data-remove="${tag.id}" aria-label="${COMMON_COPY.picker.removeTagAria(tag.name)}">
              <yukilog-icon name="close" size="12"></yukilog-icon>
            </button>
          </span>
        `,
      )}`,
    );

    for (const btn of host.querySelectorAll('[data-remove]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.#remove(btn.dataset.remove);
      });
    }
  }

  #syncDropdown() {
    const drop = this.$('#drop-host');
    if (!drop) return;

    const q = this.#query.trim().toLowerCase();
    const candidates = this.#allTags
      .filter((tag) => !this.#selectedIds.includes(tag.id))
      .filter((tag) => !q || tag.name.toLowerCase().includes(q) || tag.slug.toLowerCase().includes(q))
      .slice(0, 16);
    const exactMatch = this.#allTags.some((tag) => tag.name.toLowerCase() === q);
    const show = this.#open && (candidates.length > 0 || (q && !exactMatch));

    drop.classList.toggle('is-open', Boolean(show));
    if (!show) {
      drop.replaceChildren();
      return;
    }

    renderInto(
      drop,
      html`
        <div class="suggestions">
          ${candidates.map(
            (tag) => html`<button class="sug" type="button" data-add="${tag.id}">#${tag.name}</button>`,
          )}
          ${q && !exactMatch
            ? html`<button class="sug is-create" type="button" data-create="${this.#query.trim()}">
                ${COMMON_COPY.picker.createTag(this.#query.trim())}
              </button>`
            : ''}
        </div>
      `,
    );

    for (const btn of drop.querySelectorAll('[data-add]')) {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        this.#add(btn.dataset.add);
        this.$('.search')?.focus();
      });
    }
    const createBtn = drop.querySelector('[data-create]');
    if (createBtn) {
      createBtn.addEventListener('mousedown', (e) => e.preventDefault());
      createBtn.addEventListener('click', () => {
        const name = createBtn.dataset.create;
        this.#query = '';
        const input = this.$('.search');
        if (input) input.value = '';
        this.#open = false;
        this.#syncDropdown();
        this.emit('create-tag', { name });
      });
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const label = this.getAttribute('label') || '';
    const placeholder = this.getAttribute('placeholder') || COMMON_COPY.picker.tagPlaceholder;

    return html`
      <div class="wrap">
        ${label ? html`<span class="label">${label}</span>` : ''}
        <div class="box" id="tag-box">
          <span class="chips" id="chips-host"></span>
          <input class="search" type="text" placeholder="${placeholder}" value="${this.#query}">
        </div>
        <div class="dropdown" id="drop-host"></div>
      </div>
    `;
  }

  onRendered() {
    this.#syncContent();

    const box = this.$('#tag-box');
    const input = this.$('.search');
    box?.addEventListener(
      'click',
      () => {
        input?.focus();
      },
      { signal: this.signal },
    );
    if (input) {
      input.addEventListener(
        'focus',
        () => {
          this.#open = true;
          this.#syncDropdown();
        },
        { signal: this.signal },
      );
      input.addEventListener(
        'input',
        (event) => {
          event.stopPropagation();
          this.#query = input.value;
          this.#open = true;
          this.#syncDropdown();
        },
        { signal: this.signal },
      );
      input.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Escape') {
            this.#open = false;
            this.#syncDropdown();
            input.blur();
          } else if (event.key === 'Backspace' && !input.value && this.#selectedIds.length) {
            this.#remove(this.#selectedIds[this.#selectedIds.length - 1]);
          }
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-tag-input', YukilogTagInput);
