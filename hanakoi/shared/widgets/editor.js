/**
 * <yukilog-editor>：包装上游零构建 LianMarkup CodeMirror 6 源码编辑器（单文件 vendor ESM，样式独立在 editor.css + lianmarkup/editor.css）。
 * 扩展能力：
 * - `applyMarkedReplacements(edits)`：原子批量替换并在编辑器内叠层高亮转换字符（零文字重排）；
 * - 光标触碰（贴贴）任一高亮字符时自动消隐该处高亮；
 * - 每个高亮符号旁附带精巧 `↶` 撤回按钮，点击可单独把该符号还原回原始字符。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { formatPunctuationToken } from '../core/punctuation.js';
import { ADMIN_COPY } from '../copy/admin.js';
import { toast } from '../ui/toast.js';

let editorModulePromise = null;

function loadLianMarkupEditor() {
  editorModulePromise ??= import('../lianmarkup/editor.js');
  return editorModulePromise;
}

const [hostSheet, editorSheet] = await Promise.all([
  loadStyleSheet(new URL('./editor.css', import.meta.url)),
  loadStyleSheet(new URL('../lianmarkup/editor.css', import.meta.url)),
]);

function computeSingleEditRange(prev, next) {
  if (prev === next) return null;
  const prevLen = prev.length;
  const nextLen = next.length;
  let prefix = 0;
  const minLen = Math.min(prevLen, nextLen);
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prev.charCodeAt(prevLen - 1 - suffix) === next.charCodeAt(nextLen - 1 - suffix)
  ) {
    suffix += 1;
  }
  return {
    from: prefix,
    oldTo: prevLen - suffix,
    newTo: nextLen - suffix,
  };
}

export class YukilogEditor extends YukilogElement {
  static styles = [hostSheet, editorSheet];
  static observedAttributes = ['placeholder'];

  #instance = null;
  #mountSeq = 0;
  #pendingFocus = null;
  #pendingScrollTop = null;
  #pendingScrollRatio = null;
  #pendingRevealLine = null;
  #value = '';
  #marks = [];
  #markSeq = 0;
  #overlayEl = null;
  #statusBarEl = null;
  #statusTextEl = null;
  #renderRaf = 0;
  #resizeObserver = null;
  #skipInitialCursorHead = null;
  #internalEdit = false;
  #lastCursorLine = 1;
  #lastCursorCol = 1;

  get view() {
    return this.#instance?.view || null;
  }

  get scrollDOM() {
    return this.#instance?.view?.scrollDOM || null;
  }

  get value() {
    return this.#instance ? this.#instance.value : this.#value;
  }
  set value(next) {
    const str = String(next ?? '');
    if (str !== this.#value) {
      this.#marks = [];
      this.#skipInitialCursorHead = null;
    }
    this.#value = str;
    if (this.#instance) this.#instance.value = this.#value;
    this.#scheduleOverlayRender();
  }

  focus({ preventScroll = false } = {}) {
    if (!this.#instance) {
      this.#pendingFocus = { preventScroll };
      return;
    }
    const contentDom = this.#instance?.view?.contentDOM;
    if (preventScroll && contentDom) {
      contentDom.focus({ preventScroll: true });
      return;
    }
    this.#instance?.focus();
  }

  /** 定位源码行；只更新选区，不替换文档或撤销栈。 */
  revealLine(number) {
    const view = this.#instance?.view;
    if (!Number.isFinite(number)) return;
    if (!view) {
      this.#pendingRevealLine = number;
      return;
    }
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

  /**
   * 原子批量应用标点转换并注册可视化高亮与单处撤回钮。
   * edits: Array<{ from, to, original, converted }>（基于当前文档坐标，互不重叠）
   */
  applyMarkedReplacements(edits) {
    const view = this.#instance?.view;
    if (!view || !Array.isArray(edits) || edits.length === 0) return 0;

    const docStr = view.state.doc.toString();
    const sorted = edits
      .filter(
        (e) =>
          Number.isInteger(e.from) &&
          Number.isInteger(e.to) &&
          e.from >= 0 &&
          e.to <= docStr.length &&
          e.to > e.from &&
          docStr.slice(e.from, e.to) === e.original,
      )
      .sort((a, b) => a.from - b.from);

    if (!sorted.length) return 0;

    const changes = sorted.map((e) => ({ from: e.from, to: e.to, insert: e.converted }));
    const nextMarks = [];
    let delta = 0;
    for (const e of sorted) {
      const nextFrom = e.from + delta;
      const nextTo = nextFrom + e.converted.length;
      delta += e.converted.length - (e.to - e.from);
      nextMarks.push({
        id: ++this.#markSeq,
        from: nextFrom,
        to: nextTo,
        original: e.original,
        converted: e.converted,
      });
    }

    this.#internalEdit = true;
    try {
      view.dispatch({ changes });
    } finally {
      this.#internalEdit = false;
    }

    this.#marks = nextMarks;
    // 记录应用瞬间的初始光标位置，防止光标尚未移动时就立刻把恰好挨着的第一处消隐
    this.#skipInitialCursorHead = view.state.selection.main.head;
    this.#scheduleOverlayRender();
    return nextMarks.length;
  }

  clearHighlights() {
    if (!this.#marks.length) return;
    this.#marks = [];
    this.#skipInitialCursorHead = null;
    this.#scheduleOverlayRender();
  }

  /** 读取当前编辑区纵向像素滚动偏移，用于切换预览后原位还原写作视口。 */
  getScrollTop() {
    const scroller = this.#instance?.view?.scrollDOM;
    return scroller ? scroller.scrollTop : 0;
  }

  /** 还原编辑区纵向像素滚动偏移。 */
  setScrollTop(top) {
    if (!Number.isFinite(top)) return;
    const scroller = this.#instance?.view?.scrollDOM;
    if (!scroller) {
      this.#pendingScrollTop = top;
      return;
    }
    scroller.scrollTop = Math.max(0, Math.round(top));
  }

  /**
   * 基于当前编辑视口（而非光标位置）采样源码行锚点，供写作 → 预览精准定位：
   * - 顶部 / 底部近端平滑落入首尾边界（edge: 'top' | 'bottom'）；
   * - 中间区域默认对齐视口正中（focusFrac: 0.5），并在首尾半屏内平滑过渡（0 → 0.5 / 0.5 → 1）。
   */
  getViewportAnchor() {
    const view = this.#instance?.view;
    const scroller = view?.scrollDOM;
    if (!view || !scroller) return null;

    const scrollTop = scroller.scrollTop;
    const clientHeight = scroller.clientHeight;
    const scrollHeight = scroller.scrollHeight;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, scrollTop / maxScroll)) : 0;

    if (maxScroll <= 1 || scrollTop <= 8) {
      return { edge: 'top', line: 1, focusFrac: 0, ratio: 0 };
    }
    if (scrollTop >= maxScroll - 8) {
      return { edge: 'bottom', line: view.state.doc.lines, focusFrac: 1, ratio: 1 };
    }

    const edgeSpan = Math.min(clientHeight * 0.5, maxScroll * 0.5);
    let focusFrac = 0.5;
    if (edgeSpan > 0) {
      if (scrollTop < edgeSpan) {
        focusFrac = 0.5 * (scrollTop / edgeSpan);
      } else if (scrollTop > maxScroll - edgeSpan) {
        focusFrac = 1 - 0.5 * ((maxScroll - scrollTop) / edgeSpan);
      }
    }

    const contentTopOffset = Math.max(
      0,
      view.contentDOM.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scrollTop,
    );
    const targetHeight = Math.max(0, scrollTop + clientHeight * focusFrac - contentTopOffset);
    const block = view.lineBlockAtHeight(targetHeight);
    const startLine = view.state.doc.lineAt(block.from);
    const endLine = view.state.doc.lineAt(block.to);
    const lineFraction = Math.max(0, Math.min(1, (targetHeight - block.top) / Math.max(1, block.height)));
    const exactLine =
      endLine.number > startLine.number
        ? startLine.number + (endLine.number - startLine.number) * lineFraction
        : startLine.number + lineFraction;

    return {
      edge: 'middle',
      line: exactLine,
      focusFrac,
      ratio,
    };
  }

  /** 读取当前光标所在的 1-based 行号与列号。 */
  getCursorPosition() {
    const view = this.#instance?.view;
    if (!view) return { line: 1, col: 1 };
    const head = view.state.selection.main.head;
    const lineObj = view.state.doc.lineAt(head);
    return {
      line: lineObj.number,
      col: head - lineObj.from + 1,
    };
  }

  #emitCursorIfChanged(force = false) {
    const view = this.#instance?.view;
    if (!view) return;
    const pos = this.getCursorPosition();
    if (!force && pos.line === this.#lastCursorLine && pos.col === this.#lastCursorCol) return;
    this.#lastCursorLine = pos.line;
    this.#lastCursorCol = pos.col;
    this.emit('cursor-change', pos);
  }

  /** 读取当前编辑区纵向滚动比例（0–1），用于写作 → 预览滚动定位回退。 */
  getScrollRatio() {
    const scroller = this.#instance?.view?.scrollDOM;
    if (!scroller) return 0;
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (max <= 0) return 0;
    return Math.max(0, Math.min(1, scroller.scrollTop / max));
  }

  /** 按比例恢复编辑区纵向滚动位置（0–1）。 */
  setScrollRatio(ratio) {
    if (!Number.isFinite(ratio)) return;
    const scroller = this.#instance?.view?.scrollDOM;
    if (!scroller) {
      this.#pendingScrollRatio = ratio;
      return;
    }
    const clamped = Math.max(0, Math.min(1, ratio));
    const max = scroller.scrollHeight - scroller.clientHeight;
    if (max > 0) scroller.scrollTop = Math.round(max * clamped);
  }

  #syncMarksAfterDocChange(prevDoc, nextDoc) {
    if (!this.#marks.length) return;
    const diff = computeSingleEditRange(prevDoc, nextDoc);
    if (!diff) return;
    const delta = diff.newTo - diff.oldTo;
    const kept = [];
    for (const m of this.#marks) {
      if (m.to <= diff.from) {
        if (nextDoc.slice(m.from, m.to) === m.converted) kept.push(m);
      } else if (m.from >= diff.oldTo) {
        const nf = m.from + delta;
        const nt = m.to + delta;
        if (nf >= 0 && nt <= nextDoc.length && nextDoc.slice(nf, nt) === m.converted) {
          kept.push({ ...m, from: nf, to: nt });
        }
      }
      // 落入本次编辑区间的标点自动解除高亮
    }
    this.#marks = kept;
  }

  #dismissMarksTouchedByCursor() {
    const view = this.#instance?.view;
    if (!view || !this.#marks.length) return;
    const sel = view.state.selection.main;
    if (sel.empty && this.#skipInitialCursorHead !== null) {
      if (sel.head === this.#skipInitialCursorHead) return;
      this.#skipInitialCursorHead = null;
    } else if (!sel.empty) {
      this.#skipInitialCursorHead = null;
    }

    const before = this.#marks.length;
    this.#marks = this.#marks.filter((m) => {
      if (sel.empty) {
        // 光标贴贴（紧挨着字符左缘或右缘，或落在字符内）即自动消隐高亮
        return !(sel.head >= m.from && sel.head <= m.to);
      }
      return sel.to < m.from || sel.from > m.to;
    });

    if (this.#marks.length !== before) {
      this.#scheduleOverlayRender();
    }
  }

  #revertSingleMark(markId) {
    const view = this.#instance?.view;
    if (!view) return;
    const idx = this.#marks.findIndex((m) => m.id === markId);
    if (idx < 0) return;
    const mark = this.#marks[idx];
    const doc = view.state.doc.toString();
    if (doc.slice(mark.from, mark.to) !== mark.converted) {
      this.#marks.splice(idx, 1);
      this.#scheduleOverlayRender();
      return;
    }

    const delta = mark.original.length - (mark.to - mark.from);
    this.#marks = this.#marks
      .filter((m) => m.id !== markId)
      .map((m) => (m.from >= mark.to ? { ...m, from: m.from + delta, to: m.to + delta } : m));

    this.#internalEdit = true;
    try {
      view.dispatch({
        changes: { from: mark.from, to: mark.to, insert: mark.original },
      });
    } finally {
      this.#internalEdit = false;
    }
    this.#skipInitialCursorHead = view.state.selection.main.head;
    this.#scheduleOverlayRender();
    toast.info(ADMIN_COPY.punctuation.revertedOneToast(formatPunctuationToken(mark.original)));
  }

  #scheduleOverlayRender() {
    if (this.#renderRaf) return;
    this.#renderRaf = requestAnimationFrame(() => {
      this.#renderRaf = 0;
      this.#renderMarkOverlay();
    });
  }

  #renderMarkOverlay() {
    const overlay = this.#overlayEl;
    const statusBar = this.#statusBarEl;
    const statusText = this.#statusTextEl;
    const view = this.#instance?.view;
    if (!overlay || !statusBar) return;

    if (!view || !this.#marks.length) {
      overlay.replaceChildren();
      statusBar.hidden = true;
      return;
    }

    const hostRect = this.getBoundingClientRect();
    const scrollRect = view.scrollDOM.getBoundingClientRect();
    const clipTop = scrollRect.top - hostRect.top;
    const clipBottom = scrollRect.bottom - hostRect.top;
    const clipLeft = scrollRect.left - hostRect.left;
    const clipRight = scrollRect.right - hostRect.left;

    const c = ADMIN_COPY.punctuation;
    statusBar.hidden = false;
    if (statusText) statusText.textContent = c.highlightBarText(this.#marks.length);

    const frag = document.createDocumentFragment();
    const placedButtons = [];
    const docLen = view.state.doc.length;

    for (const mark of this.#marks) {
      if (mark.from < 0 || mark.to > docLen) continue;
      const startCoords = view.coordsAtPos(mark.from);
      const endCoords = view.coordsAtPos(mark.to);
      if (!startCoords || !endCoords) continue;

      const left = Math.min(startCoords.left, endCoords.left) - hostRect.left;
      const right = Math.max(startCoords.right, endCoords.right, startCoords.left + 12) - hostRect.left;
      const top = Math.min(startCoords.top, endCoords.top) - hostRect.top;
      const bottom = Math.max(startCoords.bottom, endCoords.bottom) - hostRect.top;

      if (bottom < clipTop || top > clipBottom || right < clipLeft || left > clipRight) {
        continue;
      }

      const box = document.createElement('span');
      box.className = 'mark-box';
      box.style.left = `${Math.max(clipLeft, left - 1)}px`;
      box.style.top = `${top - 1}px`;
      box.style.width = `${Math.max(12, right - left + 2)}px`;
      box.style.height = `${Math.max(16, bottom - top + 2)}px`;
      frag.append(box);

      let btnLeft = Math.min(clipRight - 20, Math.max(clipLeft + 2, right - 2));
      let btnTop = Math.max(clipTop + 2, top - 11);
      for (const prev of placedButtons) {
        if (Math.abs(btnLeft - prev.left) < 18 && Math.abs(btnTop - prev.top) < 16) {
          btnLeft = Math.min(clipRight - 20, prev.left + 19);
        }
      }
      placedButtons.push({ left: btnLeft, top: btnTop });

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mark-undo-btn';
      btn.textContent = '↶';
      btn.dataset.markId = String(mark.id);
      const visibleOrig = formatPunctuationToken(mark.original);
      btn.setAttribute('data-tip', c.revertMarkTip(visibleOrig));
      btn.setAttribute('aria-label', c.revertMarkAria(visibleOrig));
      btn.style.left = `${btnLeft}px`;
      btn.style.top = `${btnTop}px`;
      frag.append(btn);
    }

    overlay.replaceChildren(frag);
  }

  onConnect() {
    const host = document.createElement('div');
    host.className = 'mount';
    host.addEventListener('input', (e) => e.stopPropagation(), { signal: this.signal });

    const overlay = document.createElement('div');
    overlay.className = 'mark-overlay';
    overlay.addEventListener(
      'mousedown',
      (e) => {
        // 阻止点击撤回钮时先把光标挪进编辑区触发贴贴消隐
        if (e.target?.closest?.('.mark-undo-btn')) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      { signal: this.signal },
    );
    overlay.addEventListener(
      'click',
      (e) => {
        const btn = e.target?.closest?.('.mark-undo-btn');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        this.#revertSingleMark(Number(btn.dataset.markId));
      },
      { signal: this.signal },
    );
    this.#overlayEl = overlay;

    const c = ADMIN_COPY.punctuation;
    const statusBar = document.createElement('div');
    statusBar.className = 'mark-status-bar';
    statusBar.hidden = true;
    const statusText = document.createElement('span');
    statusText.className = 'mark-status-text';
    const clearBtn = document.createElement('yukilog-button');
    clearBtn.setAttribute('size', 'xs');
    clearBtn.setAttribute('tone', 'ghost');
    clearBtn.setAttribute('pill', '');
    clearBtn.textContent = c.clearHighlightsBtn;
    clearBtn.addEventListener('click', () => this.clearHighlights(), { signal: this.signal });
    statusBar.append(statusText, clearBtn);
    this.#statusBarEl = statusBar;
    this.#statusTextEl = statusText;

    this.root.replaceChildren(host, overlay, statusBar);

    const mountSeq = ++this.#mountSeq;
    void loadLianMarkupEditor().then(({ mountLianMarkupEditor }) => {
      if (!this.isConnected || mountSeq !== this.#mountSeq) return;
      this.#mountEditorInstance(host, mountLianMarkupEditor);
    });
  }

  #mountEditorInstance(host, mountLianMarkupEditor) {
    this.#instance = mountLianMarkupEditor(host, {
      value: this.#value,
      placeholder: this.getAttribute('placeholder') || '',
      onChange: (next) => {
        const prev = this.#value;
        this.#value = next;
        if (!this.#internalEdit && this.#marks.length) {
          this.#syncMarksAfterDocChange(prev, next);
        }
        this.emit('input', { value: next });
        this.emit('change', { value: next });
        this.#emitCursorIfChanged();
        if (this.#marks.length) {
          this.#scheduleOverlayRender();
          requestAnimationFrame(() => this.#dismissMarksTouchedByCursor());
        }
      },
    });

    const view = this.#instance?.view;
    if (view) {
      const opts = { signal: this.signal };
      view.scrollDOM.addEventListener(
        'scroll',
        () => {
          this.#scheduleOverlayRender();
          this.emit('editor-scroll');
        },
        { passive: true, signal: this.signal },
      );
      const checkCursorSoon = () => {
        requestAnimationFrame(() => {
          if (this.#marks.length) this.#dismissMarksTouchedByCursor();
          if (view.hasFocus) this.#emitCursorIfChanged();
        });
      };
      view.dom.addEventListener('keyup', checkCursorSoon, opts);
      view.dom.addEventListener('pointerup', checkCursorSoon, opts);
      view.dom.addEventListener('click', checkCursorSoon, opts);
      document.addEventListener('selectionchange', checkCursorSoon, opts);
      this.#emitCursorIfChanged(true);

      if (typeof ResizeObserver === 'function') {
        this.#resizeObserver = new ResizeObserver(() => {
          if (this.#marks.length) this.#scheduleOverlayRender();
        });
        this.#resizeObserver.observe(host);
      }

      if (this.#pendingScrollTop !== null) {
        const top = this.#pendingScrollTop;
        this.#pendingScrollTop = null;
        this.setScrollTop(top);
      } else if (this.#pendingScrollRatio !== null) {
        const ratio = this.#pendingScrollRatio;
        this.#pendingScrollRatio = null;
        this.setScrollRatio(ratio);
      }
      if (this.#pendingRevealLine !== null) {
        const line = this.#pendingRevealLine;
        this.#pendingRevealLine = null;
        this.revealLine(line);
      } else if (this.#pendingFocus !== null) {
        const focusOpts = this.#pendingFocus;
        this.#pendingFocus = null;
        this.focus(focusOpts);
      }
    }
  }

  onDisconnect() {
    this.#mountSeq += 1;
    this.#pendingFocus = null;
    this.#pendingScrollTop = null;
    this.#pendingScrollRatio = null;
    this.#pendingRevealLine = null;
    if (this.#renderRaf) {
      cancelAnimationFrame(this.#renderRaf);
      this.#renderRaf = 0;
    }
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#marks = [];
    this.#instance?.destroy();
    this.#instance = null;
    this.#overlayEl = null;
    this.#statusBarEl = null;
    this.#statusTextEl = null;
  }

  template() {
    return null;
  }
}

defineElement('yukilog-editor', YukilogEditor);
