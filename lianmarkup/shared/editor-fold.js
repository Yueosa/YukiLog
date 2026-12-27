/**
 * LianMarkup 文档级块结构折叠分析器（纯零依赖标准 ESM，与 Rust 解析器 src/block.rs 规则同构）。
 *
 * 一次 O(N) 线性扫描计算整篇文档的可折叠起止行，供 CodeMirror 6 `StateField` 缓存与 `foldService` O(1) 查表：
 * - 彻底消除闭合围栏（``` / ~~~ / $$ / ||| / ---）误出假折叠箭头的缺陷；
 * - 支持全部 13 类 LianMarkup 块结构：YAML Front Matter、章节标题（#–######）、代码块、原样块、块级公式、
 *   显式/缩进折叠容器（>>> / >>>+）、行列块（||| 及其 ===/+++ 分段）、卡片组（::: cards 及其 === 分卡）、
 *   Callout（>i/>?/>!/>+/>x）、多行引用（>）、表格、多级嵌套列表；
 * - 递归处理容器内部与缩进折叠块内部嵌套结构，跳过字面块内的伪语法行。
 */

const CALLOUT_RE = /^>[?!+xi](?: |$)/;
const HEADING_RE = /^(#{1,6}) (.+)$/;
const FOLD_HEADER_RE = /^>>>\+?(?: |$)/;
const CARDS_HEADER_RE = /^::: cards(?: |$)/;
const LIST_BULLET_RE = /^[-*](?: \[[ xX]\])? /;
const LIST_ORDERED_RE = /^(\d+(?:\.\d+)*)\.?\s/;

function countLeadingChar(str, ch) {
  let i = 0;
  while (i < str.length && str.charCodeAt(i) === ch) i += 1;
  return i;
}

function measureIndentCols(raw) {
  let cols = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    if (c === 32) cols += 1;
    else if (c === 9) cols += 4 - (cols % 4);
    else break;
  }
  return cols;
}

function stripIndentCols(raw, targetCols) {
  if (targetCols <= 0) return raw;
  let cols = 0;
  let idx = 0;
  while (idx < raw.length && cols < targetCols) {
    const c = raw.charCodeAt(idx);
    if (c === 32) {
      cols += 1;
      idx += 1;
    } else if (c === 9) {
      cols += 4 - (cols % 4);
      idx += 1;
    } else {
      break;
    }
  }
  return raw.slice(idx);
}

function hasExtraIndent(logical) {
  return logical.startsWith('    ') || logical.startsWith('\t');
}

function isComment(logical) {
  return logical === '//' || logical.startsWith('// ');
}

function verbatimFence(logical) {
  const n = countLeadingChar(logical, 126); // '~'
  return n >= 3 ? logical.slice(0, n) : null;
}

function columnLabel(logical, marker) {
  const trimmed = logical.trim();
  if (!trimmed.startsWith(marker)) return null;
  const rest = trimmed.slice(marker.length);
  if (!rest) return '';
  if (rest.startsWith(' ')) return rest.trim();
  return null;
}

function columnsFence(logical) {
  const trimmed = logical.trim();
  const n = countLeadingChar(trimmed, 124); // '|'
  if (n < 3) return null;
  const fence = trimmed.slice(0, n);
  const label = columnLabel(trimmed, fence);
  return label === null ? null : { fence, label };
}

function isCardsHeader(logical) {
  return CARDS_HEADER_RE.test(logical);
}

function isFoldHeader(logical) {
  return FOLD_HEADER_RE.test(logical);
}

function isMathFence(logical) {
  return logical.trim() === '$$';
}

function isCodeFence(logical) {
  return logical.startsWith('```');
}

function isTableLine(logical) {
  const t = logical.trim();
  if (!t.startsWith('|') || !t.endsWith('|') || t.length < 2) return false;
  // 排除 || 剧透 与 ||| 行列块
  return countLeadingChar(t, 124) === 1;
}

function splitTableRow(logical) {
  const t = logical.trim();
  const inner = t.slice(1, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '\\' && !inCode && i + 1 < inner.length) {
      cur += ch + inner[i + 1];
      i += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparator(logical, expectedCols) {
  if (!isTableLine(logical)) return false;
  const cells = splitTableRow(logical);
  if (cells.length !== expectedCols || cells.length === 0) return false;
  return cells.every((cell) => /^:?-+:?$/.test(cell));
}

function parseListItem(logical) {
  if (!logical.trim()) return null;
  const indent = measureIndentCols(logical);
  const rest = logical.trimStart();
  if (LIST_BULLET_RE.test(rest)) {
    return { depth: Math.floor(indent / 4), indent };
  }
  const m = rest.match(LIST_ORDERED_RE);
  if (m) {
    return { depth: Math.floor(indent / 4), indent };
  }
  return null;
}

function fenceOpens(lines, idx, endIdx, indentCols, parent) {
  const logical = stripIndentCols(lines[idx], indentCols);
  if (isCodeFence(logical)) return { type: 'code', marker: '```', literal: true };
  const vf = verbatimFence(logical);
  if (vf) return { type: 'verbatim', marker: vf, literal: true };
  if (isMathFence(logical)) return { type: 'math', marker: '$$', literal: true };
  const cf = columnsFence(logical);
  if (cf) {
    if (parent && parent.type === 'columns' && cf.fence.length >= parent.marker.length) {
      return null;
    }
    return { type: 'columns', marker: cf.fence, literal: false };
  }
  if (isCardsHeader(logical)) return { type: 'cards', marker: ':::', literal: false };
  if (isFoldHeader(logical)) {
    const nextIndented =
      idx + 1 <= endIdx && hasExtraIndent(stripIndentCols(lines[idx + 1], indentCols));
    return nextIndented
      ? { type: 'indented-fold', marker: '', literal: false }
      : { type: 'fold', marker: '<<<', literal: false };
  }
  return null;
}

function fenceCloses(fence, logical) {
  switch (fence.type) {
    case 'code':
      return logical.trim() === '```';
    case 'verbatim':
    case 'columns':
      return logical.trim() === fence.marker;
    case 'math':
      return logical.trim() === '$$';
    case 'cards':
      return logical.trimEnd() === ':::';
    case 'fold':
      return logical.startsWith('<<<');
    case 'indented-fold':
      return false;
    default:
      return false;
  }
}

/**
 * 等价于 Rust `src/block.rs` 的 `direct_lines`：在 `[startIdx + 1 .. endIdx]` 内按真实容器栈
 * 找到外层容器的闭合行 `closeIdx` 与所有直属行（用于切分 `===` / `+++`）。
 */
function findDirectContainerStructure(lines, startIdx, endIdx, indentCols, outer) {
  const unclosedCards = new Set();
  for (;;) {
    const directLines = [];
    const nested = [];
    let closeIdx = -1;

    for (let idx = startIdx + 1; idx <= endIdx; idx += 1) {
      const logical = stripIndentCols(lines[idx], indentCols);

      // 弹出已结束的嵌套缩进折叠块
      while (nested.length > 0 && nested[nested.length - 1].fence.type === 'indented-fold') {
        const nextIsIndented =
          idx + 1 <= endIdx && hasExtraIndent(stripIndentCols(lines[idx + 1], indentCols));
        if (hasExtraIndent(logical) || (!logical.trim() && nextIsIndented)) {
          break;
        }
        nested.pop();
      }

      if (nested.length > 0 && nested[nested.length - 1].fence.type === 'indented-fold') {
        continue;
      }

      const parent = nested.length > 0 ? nested[nested.length - 1].fence : outer;
      if (fenceCloses(parent, logical)) {
        if (nested.length === 0) {
          closeIdx = idx;
          break;
        }
        nested.pop();
      } else if (!parent.literal && !unclosedCards.has(idx)) {
        const opened = fenceOpens(lines, idx, endIdx, indentCols, parent);
        if (opened) {
          nested.push({ fence: opened, idx });
        } else if (nested.length === 0) {
          directLines.push({ idx, logical });
        }
      } else if (nested.length === 0) {
        directLines.push({ idx, logical });
      }
    }

    const prevSize = unclosedCards.size;
    for (const item of nested) {
      if (item.fence.type === 'cards') unclosedCards.add(item.idx);
    }
    if (unclosedCards.size === prevSize) {
      return { closeIdx, directLines };
    }
  }
}

function trimTrailingBlank(lines, fromIdx, toIdx, indentCols) {
  let end = toIdx;
  while (end >= fromIdx && !stripIndentCols(lines[end], indentCols).trim()) {
    end -= 1;
  }
  return end;
}

function addFold(folds, startIdx, endIdx, kind) {
  if (endIdx <= startIdx) return;
  const startLine = startIdx + 1; // 1-based
  const endLine = endIdx + 1; // 1-based
  // 同一行保留更高语义优先级（先写入者优先）
  if (!folds.has(startLine)) {
    folds.set(startLine, {
      startLine,
      endLine,
      kind,
      hiddenLines: endLine - startLine,
    });
  }
}

function scanRegion(lines, startIdx, endIdx, indentCols, folds) {
  const headings = [];
  let i = startIdx;

  while (i <= endIdx) {
    const logical = stripIndentCols(lines[i], indentCols);
    const trimmed = logical.trim();

    if (!trimmed || isComment(logical)) {
      i += 1;
      continue;
    }

    // 1. 代码块 ```
    if (isCodeFence(logical)) {
      let closeIdx = -1;
      for (let j = i + 1; j <= endIdx; j += 1) {
        if (stripIndentCols(lines[j], indentCols).trim() === '```') {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx > i + 1) {
        addFold(folds, i, closeIdx - 1, 'code');
      }
      i = closeIdx >= 0 ? closeIdx + 1 : endIdx + 1;
      continue;
    }

    // 2. 原样块 ~~~+
    const vf = verbatimFence(logical);
    if (vf) {
      let closeIdx = -1;
      for (let j = i + 1; j <= endIdx; j += 1) {
        if (stripIndentCols(lines[j], indentCols).trim() === vf) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx > i + 1) {
        addFold(folds, i, closeIdx - 1, 'verbatim');
      }
      i = closeIdx >= 0 ? closeIdx + 1 : endIdx + 1;
      continue;
    }

    // 3. 块级公式 $$
    if (isMathFence(logical)) {
      let closeIdx = -1;
      for (let j = i + 1; j <= endIdx; j += 1) {
        if (stripIndentCols(lines[j], indentCols).trim() === '$$') {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx > i + 1) {
        addFold(folds, i, closeIdx - 1, 'math');
      }
      i = closeIdx >= 0 ? closeIdx + 1 : endIdx + 1;
      continue;
    }

    // 4. 卡片组 ::: cards
    if (isCardsHeader(logical)) {
      const { closeIdx, directLines } = findDirectContainerStructure(lines, i, endIdx, indentCols, {
        type: 'cards',
        marker: ':::',
        literal: false,
      });
      if (closeIdx >= 0) {
        if (closeIdx > i + 1) {
          addFold(folds, i, closeIdx - 1, 'cards');
        }
        const dividers = directLines
          .filter((d) => d.logical.trim() === '===')
          .map((d) => d.idx);
        const bounds = [i, ...dividers, closeIdx];
        for (let b = 0; b < bounds.length - 1; b += 1) {
          const segStart = bounds[b] + 1;
          const segEnd = bounds[b + 1] - 1;
          if (b > 0) {
            const foldEnd = trimTrailingBlank(lines, segStart, segEnd, indentCols);
            addFold(folds, bounds[b], foldEnd, 'card-item');
          }
          if (segStart <= segEnd) {
            scanRegion(lines, segStart, segEnd, indentCols, folds);
          }
        }
        i = closeIdx + 1;
        continue;
      }
      i += 1;
      continue;
    }

    // 5. 行列块 |||+
    const cf = columnsFence(logical);
    if (cf) {
      const { closeIdx, directLines } = findDirectContainerStructure(lines, i, endIdx, indentCols, {
        type: 'columns',
        marker: cf.fence,
        literal: false,
      });
      if (closeIdx >= 0) {
        if (closeIdx > i + 1) {
          addFold(folds, i, closeIdx - 1, 'columns');
        }
        const dividers = directLines
          .filter((d) => columnLabel(d.logical, '===') !== null || columnLabel(d.logical, '+++') !== null)
          .map((d) => d.idx);
        const bounds = [i, ...dividers, closeIdx];
        for (let b = 0; b < bounds.length - 1; b += 1) {
          const segStart = bounds[b] + 1;
          const segEnd = bounds[b + 1] - 1;
          if (b > 0) {
            const foldEnd = trimTrailingBlank(lines, segStart, segEnd, indentCols);
            addFold(folds, bounds[b], foldEnd, 'column-item');
          }
          if (segStart <= segEnd) {
            scanRegion(lines, segStart, segEnd, indentCols, folds);
          }
        }
        i = closeIdx + 1;
        continue;
      }
      i += 1;
      continue;
    }

    // 6. 折叠块 >>> / >>>+（缩进模式或显式 <<< 模式）
    if (isFoldHeader(logical)) {
      const nextIndented =
        i + 1 <= endIdx && hasExtraIndent(stripIndentCols(lines[i + 1], indentCols));
      if (nextIndented) {
        let j = i + 1;
        let lastIndented = i;
        while (j <= endIdx) {
          const cur = stripIndentCols(lines[j], indentCols);
          if (hasExtraIndent(cur)) {
            lastIndented = j;
            j += 1;
          } else if (
            !cur.trim() &&
            j + 1 <= endIdx &&
            hasExtraIndent(stripIndentCols(lines[j + 1], indentCols))
          ) {
            j += 1;
          } else {
            break;
          }
        }
        if (lastIndented > i) {
          addFold(folds, i, lastIndented, 'fold');
          scanRegion(lines, i + 1, lastIndented, indentCols + 4, folds);
        }
        i = lastIndented + 1;
        continue;
      }

      const { closeIdx } = findDirectContainerStructure(lines, i, endIdx, indentCols, {
        type: 'fold',
        marker: '<<<',
        literal: false,
      });
      if (closeIdx >= 0) {
        if (closeIdx > i + 1) {
          addFold(folds, i, closeIdx - 1, 'fold');
          scanRegion(lines, i + 1, closeIdx - 1, indentCols, folds);
        }
        i = closeIdx + 1;
        continue;
      }
      i += 1;
      continue;
    }

    // 7. Callout（>i / >? / >! / >+ / >x）
    if (CALLOUT_RE.test(logical)) {
      let j = i + 1;
      while (j <= endIdx) {
        const cur = stripIndentCols(lines[j], indentCols);
        if (!cur.trim() || !cur.startsWith('>')) break;
        j += 1;
      }
      const lastLine = j - 1;
      if (lastLine > i) {
        addFold(folds, i, lastLine, 'callout');
      }
      i = j;
      continue;
    }

    // 8. 普通引用块（连续 > / > ... 行）
    if (logical === '>' || logical.startsWith('> ')) {
      let j = i + 1;
      while (j <= endIdx) {
        const cur = stripIndentCols(lines[j], indentCols);
        if (cur === '>' || cur.startsWith('> ')) {
          j += 1;
        } else {
          break;
        }
      }
      const lastLine = j - 1;
      if (lastLine > i) {
        addFold(folds, i, lastLine, 'quote');
      }
      i = j;
      continue;
    }

    // 9. 章节标题（#–######）
    const hm = logical.match(HEADING_RE);
    if (hm) {
      headings.push({ idx: i, level: hm[1].length });
      i += 1;
      continue;
    }

    // 10. 表格块（表头 + 分隔行 + 数据行）
    if (isTableLine(logical) && i + 1 <= endIdx) {
      const colCount = splitTableRow(logical).length;
      const sepLine = stripIndentCols(lines[i + 1], indentCols);
      if (isTableSeparator(sepLine, colCount)) {
        let j = i + 2;
        while (j <= endIdx) {
          const row = stripIndentCols(lines[j], indentCols);
          if (!isTableLine(row) || splitTableRow(row).length !== colCount) break;
          j += 1;
        }
        const lastRow = j - 1;
        if (lastRow > i) {
          addFold(folds, i, lastRow, 'table');
        }
        i = j;
        continue;
      }
    }

    // 11. 多级嵌套列表
    const firstItem = parseListItem(logical);
    if (firstItem) {
      const items = [{ idx: i, depth: firstItem.depth, indent: firstItem.indent }];
      let j = i + 1;
      let lastListLine = i;
      while (j <= endIdx) {
        const cur = stripIndentCols(lines[j], indentCols);
        if (!cur.trim()) {
          // 若空行后紧跟列表项则视为同一列表块
          let peek = j + 1;
          while (peek <= endIdx && !stripIndentCols(lines[peek], indentCols).trim()) peek += 1;
          if (peek <= endIdx && parseListItem(stripIndentCols(lines[peek], indentCols))) {
            j += 1;
            continue;
          }
          break;
        }
        const parsed = parseListItem(cur);
        if (parsed) {
          items.push({ idx: j, depth: parsed.depth, indent: parsed.indent });
          lastListLine = j;
          j += 1;
          continue;
        }
        break;
      }

      for (let k = 0; k < items.length; k += 1) {
        const curItem = items[k];
        let subEnd = curItem.idx;
        let hasChild = false;
        for (let m = k + 1; m < items.length; m += 1) {
          if (items[m].depth > curItem.depth) {
            hasChild = true;
            subEnd = items[m].idx;
          } else {
            break;
          }
        }
        if (hasChild && subEnd > curItem.idx) {
          addFold(folds, curItem.idx, subEnd, 'list');
        }
      }
      i = lastListLine + 1;
      continue;
    }

    i += 1;
  }

  // 12. 结算当前区域内的章节标题折叠范围（不越出当前容器边界，不吞末尾空行）
  for (let h = 0; h < headings.length; h += 1) {
    const cur = headings[h];
    let boundary = endIdx + 1;
    for (let next = h + 1; next < headings.length; next += 1) {
      if (headings[next].level <= cur.level) {
        boundary = headings[next].idx;
        break;
      }
    }
    const foldEnd = trimTrailingBlank(lines, cur.idx + 1, boundary - 1, indentCols);
    if (foldEnd > cur.idx) {
      addFold(folds, cur.idx, foldEnd, 'heading');
    }
  }
}

/**
 * 计算整篇文档的可折叠映射表。
 * @param {string | string[] | { lines: number, line(n: number): { text: string } }} input
 * @returns {Map<number, { startLine: number, endLine: number, kind: string, hiddenLines: number }>}
 */
export function computeFoldMap(input) {
  let lines;
  if (typeof input === 'string') {
    lines = input.split('\n');
  } else if (Array.isArray(input)) {
    lines = input;
  } else if (input && typeof input.lines === 'number' && typeof input.line === 'function') {
    lines = new Array(input.lines);
    for (let n = 1; n <= input.lines; n += 1) {
      lines[n - 1] = input.line(n).text;
    }
  } else {
    return new Map();
  }

  const folds = new Map();
  if (lines.length === 0) return folds;

  let startIdx = 0;

  // 0. 第 1 行 YAML Front Matter（必须存在闭合 ---）
  if (lines[0].trim() === '---') {
    for (let j = 1; j < lines.length; j += 1) {
      if (lines[j].trim() === '---') {
        if (j > 1) {
          addFold(folds, 0, j - 1, 'frontmatter');
        }
        startIdx = j + 1;
        break;
      }
    }
  }

  if (startIdx < lines.length) {
    scanRegion(lines, startIdx, lines.length - 1, 0, folds);
  }
  return folds;
}
