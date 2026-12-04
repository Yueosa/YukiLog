/** <yukilog-editor>：包装上游零依赖 LianMarkup 原生源码编辑器。 */

import { YukilogElement, defineElement } from '../core/element.js';
import { mountLianMarkupEditor } from '../lianmarkup/editor.js';

let editorCssLoaded = null;

function ensureEditorStyleSheet() {
  editorCssLoaded ??= fetch('/static/shared/lianmarkup/editor.css')
    .then((res) => (res.ok ? res.text() : ''))
    .then((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      return sheet;
    });
  return editorCssLoaded;
}

const HOST_STYLE = `
:host {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 280px;
  border: 1px solid var(--yk-color-border);
  border-radius: var(--yk-radius-md);
  overflow: hidden;
  background: var(--yk-color-surface);
}
.mount {
  width: 100%;
  height: 100%;
}
`;

export class YukilogEditor extends YukilogElement {
  static styles = [HOST_STYLE];
  static observedAttributes = ['placeholder'];

  #instance = null;
  #value = '';

  get value() {
    return this.#instance ? this.#instance.value : this.#value;
  }
  set value(next) {
    this.#value = String(next ?? '');
    if (this.#instance) this.#instance.value = this.#value;
  }

  focus() {
    this.#instance?.focus();
  }

  insertAtCursor(text) {
    this.#instance?.insertAtCursor(text);
  }

  onConnect() {
    void ensureEditorStyleSheet().then((sheet) => {
      if (!this.isConnected) return;
      if (!this.root.adoptedStyleSheets.includes(sheet)) {
        this.root.adoptedStyleSheets = [...this.root.adoptedStyleSheets, sheet];
      }
    });
    const host = document.createElement('div');
    host.className = 'mount';
    this.root.replaceChildren(host);
    this.#instance = mountLianMarkupEditor(host, {
      value: this.#value,
      placeholder: this.getAttribute('placeholder') || '',
      onChange: (next) => {
        this.#value = next;
        this.emit('input', { value: next });
        this.emit('change', { value: next });
      },
    });
  }

  onDisconnect() {
    this.#instance?.destroy();
    this.#instance = null;
  }

  template() {
    return null;
  }
}

defineElement('yukilog-editor', YukilogEditor);
