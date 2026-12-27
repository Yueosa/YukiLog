/**
 * LianMarkup 共享源码编辑器（纯标准 ESM，零 Node.js / 零构建依赖）。
 * 底层直接加载锁死版本的单文件 CodeMirror 6 ESM bundle（vendor/codemirror/lianmarkup-cm6.esm.js），
 * 同时服务 ly.yeastar.xin（Light DOM）与 blog.yeastar.xin/admin（Shadow DOM）。
 */

const bundleRelPath = import.meta.url.includes('/shared/lianmarkup/')
  ? '../../vendor/codemirror/lianmarkup-cm6.esm.js'
  : '../vendor/codemirror/lianmarkup-cm6.esm.js';

const cm6 = await import(new URL(bundleRelPath, import.meta.url).href);

export const lianMarkupLanguage = cm6.lianMarkupLanguage;
export { computeFoldMap } from './editor-fold.js';

export function mountLianMarkupEditor(parent, options = {}) {
  const editor = cm6.mountLianMarkupEditor(parent, options);
  // Capture before CodeMirror's default Tab binding (which indents whole lines).
  const onTab = (event) => {
    if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const { view } = editor;
    if (view.state.readOnly || view.state.selection.ranges.some((range) => !range.empty)) return;
    event.preventDefault();
    event.stopPropagation();
    view.dispatch(view.state.replaceSelection('    '), { scrollIntoView: true, userEvent: 'input' });
  };
  editor.view.dom.addEventListener('keydown', onTab, true);
  return {
    get value() {
      return editor.value;
    },
    set value(text) {
      editor.value = text;
    },
    get scrollDOM() {
      return editor.scrollDOM;
    },
    get view() {
      return editor.view;
    },
    insertText(text) {
      editor.insertText(text);
    },
    insertAtCursor(text) {
      editor.insertText(text);
    },
    wrapSelection(before, after) {
      editor.wrapSelection(before, after);
    },
    focus() {
      editor.focus();
    },
    destroy() {
      editor.view.dom.removeEventListener('keydown', onTab, true);
      editor.destroy();
    },
  };
}
