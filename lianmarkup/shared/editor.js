/**
 * LianMarkup 零依赖原生源码编辑器（纯标准 DOM + ES Module，零构建、零 CodeMirror）。
 *
 * 能力：
 * - 完整 LianMarkup 词法高亮（Front Matter / 围栏代码 / 原样块 / 数学块 / 列块 / 卡片组 /
 *   折叠块 / Callout / 标题 / 列表 / 注释 / 全套行内语法）
 * - 行号栏 + 当前行高亮 + 4 空格缩进参考线 + 像素级同步滚动
 * - Tab / Shift+Tab（单行与多行批量 4 空格缩进/反缩进）、Enter 自动继承缩进、
 *   Ctrl/Cmd+B/I/E 快捷包裹、完整保留浏览器原生中文 IME 与 Undo/Redo
 */

const LITERAL_FENCE = /^(~~~+|`{3}|\$\$$)/;
const COLUMN_FENCE = /^\|{3,}(?= |$)/;
const CARD_HEADER = /^::: cards(?= |$)/;
const FOLD_HEADER = /^>>>\+?(?= |$)/;

const INLINE_RULES = [
  [/^\\[\\*~=`|!\[\]$\{\}#()+.\/<>-]/, 'lm-tok-attr'],
  [/^`[^`\n]+`/, 'lm-tok-string'],
  [/^\*{3}(?=\S)(?:\\.|[^*\n])+\*{3}/, 'lm-tok-strong lm-tok-em'],
  [/^\*{2}(?=\S)(?:\\.|[^*\n])+\*{2}/, 'lm-tok-strong'],
  [/^\*(?=\S)(?:\\.|[^*\n])+\*/, 'lm-tok-em'],
  [/^~~(?:\\.|[^~\n])+~~/, 'lm-tok-del'],
  [/^==(?:\\.|[^=\n])+==/, 'lm-tok-string'],
  [/^\|\|(?:\\.|[^|\n])+\|\|/, 'lm-tok-keyword'],
  [/^\$(?=\S)(?:\\.|[^$\n])+\$/, 'lm-tok-attr'],
  [/^\{#[\w.:-]+\}/, 'lm-tok-link'],
  [/^\{(?:\\.|[^{}|\n])+\|(?:\\.|[^{}\n])+\}/, 'lm-tok-string'],
  [/^\[\^/, 'lm-tok-keyword'],
  [/^!?\[(?=(?:\\.|[^\]\\\n])+\](?:\(|\{\.))/, 'lm-tok-link'],
  [/^\]\([^)\n]*\)/, 'lm-tok-link'],
  [/^\]\{[^}\n]*\}/, 'lm-tok-attr'],
];

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function span(cls, text) {
  return `<span class="${cls}">${escapeHtml(text)}</span>`;
}

function highlightInline(text) {
  let out = '';
  let i = 0;
  let plainStart = 0;
  while (i < text.length) {
    const slice = text.slice(i);
    let matched = false;
    for (const [pattern, cls] of INLINE_RULES) {
      const m = pattern.exec(slice);
      if (m) {
        if (i > plainStart) out += escapeHtml(text.slice(plainStart, i));
        out += span(cls, m[0]);
        i += m[0].length;
        plainStart = i;
        matched = true;
        break;
      }
    }
    if (!matched) i += 1;
  }
  if (plainStart < text.length) out += escapeHtml(text.slice(plainStart));
  return out;
}

function highlightYamlLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('#')) return span('lm-tok-comment', line);
  const colon = line.indexOf(':');
  if (colon > 0 && !trimmed.startsWith('-')) {
    return span('lm-tok-attr', line.slice(0, colon + 1)) + span('lm-tok-string', line.slice(colon + 1));
  }
  if (trimmed.startsWith('-')) {
    const dash = line.indexOf('-');
    return escapeHtml(line.slice(0, dash)) + span('lm-tok-keyword', '-') + span('lm-tok-string', line.slice(dash + 1));
  }
  return span('lm-tok-string', line);
}

function leadingIndentColumns(line) {
  let columns = 0;
  for (const ch of line) {
    if (ch === ' ') columns += 1;
    else if (ch === '\t') columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** 将整份 LianMarkup 源码逐行高亮为 HTML 行片段数组。 */
export function highlightLianMarkup(source, activeLineIndex = -1) {
  const lines = source.split('\n');
  let literal = '';
  const containers = [];
  const out = new Array(lines.length);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const trimmed = line.trim();
    const indentCols = leadingIndentColumns(line);
    const guideCols = Math.floor(indentCols / 4) * 4;
    let html = '';

    if (literal) {
      const close = literal === '```' ? trimmed === '```' : trimmed === literal;
      if (close) {
        html = span(literal.startsWith('~') ? 'lm-tok-verbatim' : 'lm-tok-fence', line);
        literal = '';
      } else if (literal === '---') {
        html = highlightYamlLine(line);
      } else {
        html = span('lm-tok-string', line);
      }
    } else {
      const fence = line.match(LITERAL_FENCE)?.[0];
      if (fence || (idx === 0 && trimmed === '---')) {
        literal = fence || '---';
        const markerLen = fence ? fence.length : line.indexOf('---') + 3;
        const head = line.slice(0, markerLen);
        const tail = line.slice(markerLen);
        html =
          span(fence?.startsWith('~') ? 'lm-tok-verbatim' : 'lm-tok-fence', head) +
          (tail ? span('lm-tok-attr', tail) : '');
      } else {
        const column = trimmed.match(COLUMN_FENCE)?.[0];
        const last = containers.at(-1);
        const isContainerBoundary =
          Boolean(column) ||
          CARD_HEADER.test(line) ||
          FOLD_HEADER.test(line) ||
          Boolean(last && trimmed === last) ||
          Boolean(last && /^\s*(?:===|\+\+\+)(?= |$)/.test(line));

        if (isContainerBoundary) {
          let activeContainer = column;
          if (trimmed === last) {
            activeContainer = containers.pop();
          } else if (column) {
            containers.push(column);
          } else if (CARD_HEADER.test(line)) {
            containers.push(':::');
            activeContainer = ':::';
          } else if (FOLD_HEADER.test(line)) {
            containers.push('<<<');
            activeContainer = '<<<';
          } else {
            activeContainer = last;
          }
          const cls = activeContainer?.startsWith('|')
            ? 'lm-tok-column'
            : activeContainer === ':::'
              ? 'lm-tok-cards'
              : 'lm-tok-fence';
          const tokenMatch = /^\s*\S+/.exec(line);
          if (tokenMatch) {
            html = span(cls, tokenMatch[0]) + highlightInline(line.slice(tokenMatch[0].length));
          } else {
            html = span(cls, line);
          }
        } else if (/^\/\/(?: |$)/.test(line)) {
          html = span('lm-tok-comment', line);
        } else if (/^#{1,6} /.test(line)) {
          const m = /^(#{1,6} )(.*)$/.exec(line);
          html = span('lm-tok-heading', m[1]) + span('lm-tok-heading', m[2]);
        } else if (/^(?:---|___)\s*$/.test(line) || /^@toc(?:\s.*)?$/.test(line)) {
          html = span('lm-tok-keyword', line);
        } else if (/^>(?:[?!+xi](?= |$)|(?= |$))/.test(line)) {
          const m = /^(>[?!+xi]?)(.*)$/.exec(line);
          html = span('lm-tok-callout', m[1]) + highlightInline(m[2]);
        } else if (/^\s*(?:[-*](?: \[[ xX]\])?|\d+(?:\.\d+)*\.?) /.test(line)) {
          const m = /^(\s*(?:[-*](?: \[[ xX]\])?|\d+(?:\.\d+)*\.?) )(.*)$/.exec(line);
          html = span('lm-tok-keyword', m[1]) + highlightInline(m[2]);
        } else {
          html = highlightInline(line);
        }
      }
    }

    const classes = ['lm-ed-line'];
    if (idx === activeLineIndex) classes.push('is-active');
    if (guideCols >= 4) classes.push('has-indent');
    const style = guideCols >= 4 ? ` style="--lm-indent-width:${guideCols}ch"` : '';
    out[idx] = `<span class="${classes.join(' ')}"${style}>${html || '\u200b'}</span>`;
  }

  return out;
}

function replaceSelectionPreservingUndo(textarea, text, start, end) {
  textarea.focus();
  textarea.setSelectionRange(start, end);
  // 优先使用 execCommand('insertText') 以保留浏览器原生 Ctrl+Z 撤销栈
  if (!document.execCommand?.('insertText', false, text)) {
    textarea.setRangeText(text, start, end, 'end');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/**
 * 挂载零依赖原生 LianMarkup 源码编辑器。
 * @param {HTMLElement} parent
 * @param {{ value?: string, placeholder?: string, ariaLabel?: string, onChange?: (value: string) => void }} [options]
 */
export function mountLianMarkupEditor(
  parent,
  { value = '', placeholder = '', ariaLabel = 'LianMarkup 源码', onChange } = {},
) {
  const root = document.createElement('div');
  root.className = 'lm-editor';

  const gutter = document.createElement('div');
  gutter.className = 'lm-editor-gutter';
  gutter.setAttribute('aria-hidden', 'true');

  const stage = document.createElement('div');
  stage.className = 'lm-editor-stage';

  const highlight = document.createElement('pre');
  highlight.className = 'lm-editor-highlight';
  highlight.setAttribute('aria-hidden', 'true');

  const textarea = document.createElement('textarea');
  textarea.className = 'lm-editor-input';
  textarea.value = value;
  textarea.placeholder = placeholder;
  textarea.spellcheck = false;
  textarea.setAttribute('autocapitalize', 'off');
  textarea.setAttribute('autocomplete', 'off');
  textarea.setAttribute('aria-label', ariaLabel);

  stage.append(highlight, textarea);
  root.append(gutter, stage);
  parent.replaceChildren(root);

  let lastLineCount = -1;
  let lastActiveLine = -1;
  let renderScheduled = false;

  function activeLineOf() {
    const pos = textarea.selectionStart ?? 0;
    let count = 0;
    const text = textarea.value;
    for (let i = 0; i < pos; i += 1) {
      if (text.charCodeAt(i) === 10) count += 1;
    }
    return count;
  }

  function syncScroll() {
    highlight.scrollTop = textarea.scrollTop;
    highlight.scrollLeft = textarea.scrollLeft;
    gutter.scrollTop = textarea.scrollTop;
  }

  function renderView() {
    renderScheduled = false;
    const text = textarea.value;
    const active = activeLineOf();
    const lines = highlightLianMarkup(text, active);
    highlight.innerHTML = lines.join('\n') + '\n';

    if (lines.length !== lastLineCount || active !== lastActiveLine) {
      lastLineCount = lines.length;
      lastActiveLine = active;
      const nums = new Array(lines.length);
      for (let i = 0; i < lines.length; i += 1) {
        nums[i] = `<span class="lm-editor-gutter-line${i === active ? ' is-active' : ''}">${i + 1}</span>`;
      }
      gutter.innerHTML = nums.join('');
    }
    syncScroll();
  }

  function scheduleRender() {
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(renderView);
  }

  function onInput() {
    scheduleRender();
    onChange?.(textarea.value);
  }

  function onKeyDown(event) {
    const { selectionStart: start, selectionEnd: end, value: text } = textarea;

    if (event.key === 'Tab') {
      event.preventDefault();
      const lineStart = text.lastIndexOf('\n', start - 1) + 1;
      const lineEndIndex = text.indexOf('\n', end);
      const blockEnd = lineEndIndex < 0 ? text.length : lineEndIndex;

      if (start === end && !event.shiftKey) {
        replaceSelectionPreservingUndo(textarea, '    ', start, end);
        return;
      }

      const block = text.slice(lineStart, blockEnd);
      const lines = block.split('\n');
      let nextBlock;
      if (event.shiftKey) {
        nextBlock = lines
          .map((line) => (line.startsWith('    ') ? line.slice(4) : line.replace(/^\t|^ {1,3}/, '')))
          .join('\n');
      } else {
        nextBlock = lines.map((line) => '    ' + line).join('\n');
      }
      replaceSelectionPreservingUndo(textarea, nextBlock, lineStart, blockEnd);
      textarea.setSelectionRange(lineStart, lineStart + nextBlock.length);
      scheduleRender();
      return;
    }

    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1;
      const currentLine = text.slice(lineStart, start);
      const indent = /^[ \t]*/.exec(currentLine)?.[0] ?? '';
      if (indent) {
        event.preventDefault();
        replaceSelectionPreservingUndo(textarea, '\n' + indent, start, end);
        return;
      }
    }

    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      const wrapMap = { b: ['**', '**'], i: ['*', '*'], e: ['`', '`'] };
      if (wrapMap[key]) {
        event.preventDefault();
        const [before, after] = wrapMap[key];
        const selected = text.slice(start, end);
        replaceSelectionPreservingUndo(textarea, `${before}${selected}${after}`, start, end);
        textarea.setSelectionRange(start + before.length, start + before.length + selected.length);
        scheduleRender();
      }
    }
  }

  textarea.addEventListener('input', onInput);
  textarea.addEventListener('scroll', syncScroll, { passive: true });
  textarea.addEventListener('keydown', onKeyDown);
  textarea.addEventListener('click', scheduleRender);
  textarea.addEventListener('keyup', scheduleRender);

  const resizeObserver = new ResizeObserver(syncScroll);
  resizeObserver.observe(stage);

  renderView();

  return {
    get value() {
      return textarea.value;
    },
    set value(next) {
      const text = String(next ?? '');
      if (text !== textarea.value) {
        textarea.value = text;
        renderView();
      }
    },
    get scrollDOM() {
      return textarea;
    },
    focus() {
      textarea.focus();
    },
    insertAtCursor(text) {
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? textarea.value.length;
      replaceSelectionPreservingUndo(textarea, text, start, end);
      scheduleRender();
    },
    destroy() {
      resizeObserver.disconnect();
      textarea.removeEventListener('input', onInput);
      textarea.removeEventListener('scroll', syncScroll);
      textarea.removeEventListener('keydown', onKeyDown);
      textarea.removeEventListener('click', scheduleRender);
      textarea.removeEventListener('keyup', scheduleRender);
      root.remove();
    },
  };
}
