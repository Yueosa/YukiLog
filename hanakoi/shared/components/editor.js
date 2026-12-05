/** <yukilog-editor>：包装上游零构建 LianMarkup CodeMirror 6 源码编辑器（单文件 vendor ESM，样式独立在 editor.css + lianmarkup/editor.css）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { mountLianMarkupEditor } from '../lianmarkup/editor.js';

const [hostSheet, editorSheet] = await Promise.all([
  loadStyleSheet(new URL('./editor.css', import.meta.url)),
  loadStyleSheet(new URL('../lianmarkup/editor.css', import.meta.url)),
]);

export class YukilogEditor extends YukilogElement {
  static styles = [hostSheet, editorSheet];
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
    const host = document.createElement('div');
    host.className = 'mount';
    host.addEventListener('input', (e) => e.stopPropagation(), { signal: this.signal });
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
