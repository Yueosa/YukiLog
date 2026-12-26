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

  /** 定位源码行；只更新选区，不替换文档或撤销栈。 */
  revealLine(number) {
    const view = this.#instance?.view;
    if (!view || !Number.isFinite(number)) return;
    const line = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, Math.trunc(number))));
    view.dispatch({ selection: { anchor: line.from, head: line.to }, scrollIntoView: true });
    view.focus();
  }

  insertAtCursor(text) {
    this.#instance?.insertAtCursor(text);
  }

  /** 原地替换文档中首次出现的子串（保留光标位置与 CodeMirror 撤销栈，供粘贴/拖拽上传占位符回填使用）。 */
  replaceFirst(needle, replacement) {
    const view = this.#instance?.view;
    if (!view || !needle) return false;
    const docText = view.state.doc.toString();
    const from = docText.indexOf(needle);
    if (from < 0) return false;
    view.dispatch({
      changes: { from, to: from + needle.length, insert: String(replacement ?? '') },
    });
    return true;
  }

  /** 读取当前编辑区纵向滚动比例（0–1），用于写作 ↔ 预览滚动联动。 */
  getScrollRatio() {
    const scroller = this.#instance?.view?.scrollDOM;
    if (!scroller) return 0;
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (max <= 0) return 0;
    return Math.max(0, Math.min(1, scroller.scrollTop / max));
  }

  /** 按比例恢复编辑区纵向滚动位置（0–1）。 */
  setScrollRatio(ratio) {
    const scroller = this.#instance?.view?.scrollDOM;
    if (!scroller || !Number.isFinite(ratio)) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (max > 0) scroller.scrollTop = Math.round(max * clamped);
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
