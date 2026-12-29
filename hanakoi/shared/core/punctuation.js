/**
 * LianMarkup (.ly) 智能全角 ↔ 半角标点扫描与转换引擎（纯函数，零 DOM）。
 *
 * 自动保护以下 LianMarkup 源码区域不被误改（LianMarkup 不含 HTML，不设 HTML 注释/标签特例）：
 * - 顶部 YAML Frontmatter (`--- ... ---`) 与行注释 (`//` / `// ...`)
 * - 围栏代码块 (```) / 原样块 (~~~) 与行内代码 (`...`)
 * - 块级与行内数学公式 (`$$...$$` / `$...$`)
 * - 指令行 (`@toc depth=2`)、折叠前缀 (`>>>` / `>>>+` / `<<<`)、卡片组标记 (`::: cards` / `:::`)
 * - 引用与 Callout 前缀 (`>` / `>?` / `>!` / `>+` / `>x` / `>i`)、任务项 (`- [ ] ` / `- [x] `)、单/多级有序列表编号 (`1. ` / `1.2 `)
 * - 链接与媒体目标 `](...)`、样式/媒体属性块 `]{.class ...}` / `{type=...}`、标题锚点 `{#id}`、旁注标记 `[^`、反斜杠转义 (`\.` 等) 与 URL
 * - 小数/版本号 (`3.14` / `v1.2.3`)、千分位数字 (`1,000`)、时间/比例 (`12:30` / `16:9`)、英文标识符 (`foo.bar` / `std::vec`) 与英文缩写 (`don't`)
 */

export const PUNCTUATION_GROUPS = Object.freeze([
  'comma',
  'period',
  'question',
  'exclaim',
  'colon',
  'semicolon',
  'parens',
  'quotes',
  'brackets',
  'ideographic',
]);

export function defaultEnabledGroups(direction = 'to-full') {
  if (direction === 'to-half') {
    return new Set([
      'comma',
      'period',
      'question',
      'exclaim',
      'colon',
      'semicolon',
      'parens',
      'quotes',
      'brackets',
    ]);
  }
  return new Set([
    'comma',
    'period',
    'question',
    'exclaim',
    'colon',
    'semicolon',
    'parens',
    'quotes',
  ]);
}

const CJK_RE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const ASCII_WORD_RE = /[A-Za-z0-9_]/;
const ASCII_ALPHA_RE = /[A-Za-z]/;
const DIGIT_RE = /[0-9]/;

const FULL_TO_HALF_MAP = Object.freeze({
  '，': { out: ',', group: 'comma' },
  '。': { out: '.', group: 'period' },
  '？': { out: '?', group: 'question' },
  '！': { out: '!', group: 'exclaim' },
  '：': { out: ':', group: 'colon' },
  '；': { out: ';', group: 'semicolon' },
  '（': { out: '(', group: 'parens' },
  '）': { out: ')', group: 'parens' },
  '“': { out: '"', group: 'quotes' },
  '”': { out: '"', group: 'quotes' },
  '‘': { out: "'", group: 'quotes' },
  '’': { out: "'", group: 'quotes' },
  '【': { out: '[', group: 'brackets' },
  '】': { out: ']', group: 'brackets' },
  '、': { out: ',', group: 'ideographic' },
  '《': { out: '<', group: 'ideographic' },
  '》': { out: '>', group: 'ideographic' },
});

const HALF_STATIC_MAP = Object.freeze({
  ',': { out: '，', group: 'comma' },
  '.': { out: '。', group: 'period' },
  '?': { out: '？', group: 'question' },
  '!': { out: '！', group: 'exclaim' },
  ':': { out: '：', group: 'colon' },
  ';': { out: '；', group: 'semicolon' },
  '(': { out: '（', group: 'parens' },
  ')': { out: '）', group: 'parens' },
  '[': { out: '【', group: 'brackets' },
  ']': { out: '】', group: 'brackets' },
});

const CONSUME_TRAILING_SPACE = new Set([',', '.', '?', '!', ':', ';', ')', ']']);
const CONSUME_LEADING_SPACE = new Set(['(', '[']);

/** 将标点替换词中的半角空格可视化为 `␣`，便于预览徽标与撤回提示辨识空格被吸收/还原。 */
export function formatPunctuationToken(token) {
  return String(token ?? '').replace(/ /g, '␣');
}

function buildLineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function posToLineCol(starts, pos) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= pos) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return {
    line: lineIdx + 1,
    col: pos - starts[lineIdx] + 1,
    lineStart: starts[lineIdx],
    lineEnd: lineIdx + 1 < starts.length ? starts[lineIdx + 1] - 1 : -1,
  };
}

/**
 * 标记所有属于语法/代码/公式/链接的受保护区间，返回合并后的有序 `[start, end)` 数组。
 */
export function findProtectedSpans(text) {
  const spans = [];
  const len = text.length;
  const push = (a, b) => {
    if (b > a) spans.push([a, b]);
  };

  let cursor = 0;

  // 1. 顶部 YAML Frontmatter
  if (text.startsWith('---\n') || text.startsWith('---\r\n')) {
    const closeIdx = text.indexOf('\n---', 3);
    if (closeIdx > 0) {
      let end = closeIdx + 4;
      while (end < len && text[end] !== '\n') end += 1;
      if (end < len) end += 1;
      push(0, end);
      cursor = end;
    }
  }

  // 2. 逐行识别围栏代码块、块级公式、@指令行、列表前缀、提示块前缀、标题锚点
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceStart = 0;
  let inMathBlock = false;
  let mathBlockStart = 0;

  let lineStart = cursor;
  while (lineStart < len) {
    let lineEnd = text.indexOf('\n', lineStart);
    const hasNl = lineEnd >= 0;
    if (!hasNl) lineEnd = len;
    const rawLine = text.slice(lineStart, lineEnd);
    const trimmed = rawLine.trim();

    if (inFence) {
      const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        push(fenceStart, hasNl ? lineEnd + 1 : lineEnd);
        inFence = false;
      }
      lineStart = hasNl ? lineEnd + 1 : len;
      continue;
    }

    if (inMathBlock) {
      if (trimmed === '$$') {
        push(mathBlockStart, hasNl ? lineEnd + 1 : lineEnd);
        inMathBlock = false;
      }
      lineStart = hasNl ? lineEnd + 1 : len;
      continue;
    }

    const fenceOpen = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceOpen) {
      inFence = true;
      fenceChar = fenceOpen[1][0];
      fenceLen = fenceOpen[1].length;
      fenceStart = lineStart;
      lineStart = hasNl ? lineEnd + 1 : len;
      continue;
    }

    if (trimmed === '$$') {
      inMathBlock = true;
      mathBlockStart = lineStart;
      lineStart = hasNl ? lineEnd + 1 : len;
      continue;
    }

    // LianMarkup 行注释（行首单独 `//` 或 `// `，含容器内缩进；字面 `\//` 不受影响）
    if (/^\s*\/\/(?:\s|$)/.test(rawLine)) {
      push(lineStart, lineEnd);
      lineStart = hasNl ? lineEnd + 1 : len;
      continue;
    }

    // LianMarkup 指令行（如 @toc depth=2）
    if (/^\s*@[a-zA-Z][\w-]*/.test(rawLine)) {
      push(lineStart, lineEnd);
      lineStart = hasNl ? lineEnd + 1 : len;
      continue;
    }

    // 折叠容器结束符 `<<<` 与起始前缀 `>>>` / `>>>+`
    if (/^\s*<<<\s*$/.test(rawLine)) {
      push(lineStart, lineEnd);
      lineStart = hasNl ? lineEnd + 1 : len;
      continue;
    }
    const foldMatch = rawLine.match(/^\s*>>>\+?\s*/);
    if (foldMatch) {
      push(lineStart, lineStart + foldMatch[0].length);
    } else {
      // 引用与 Callout 前缀（>? / >! / >+ / >x / >i / >）
      const calloutMatch = rawLine.match(/^\s*>(?:[?!+xi](?=\s|$))?\s*/);
      if (calloutMatch) {
        push(lineStart, lineStart + calloutMatch[0].length);
      }
    }

    // 卡片组边界与起始前缀（::: cards [autoplay] / :::）
    const cardMatch = rawLine.match(/^\s*:::(?:\s+cards(?:\s+autoplay)?)?\s*/);
    if (cardMatch) {
      push(lineStart, lineStart + cardMatch[0].length);
    }

    // 标题前缀（# ~ ###### 后紧跟半角空格）
    const headingMatch = rawLine.match(/^\s*#{1,6}\s+/);
    if (headingMatch) {
      push(lineStart, lineStart + headingMatch[0].length);
    }

    // 任务列表前缀（- [ ] / - [x] / * [ ] / * [x]）与无序列表前缀（- / * ）
    const taskMatch = rawLine.match(/^\s*[-*]\s+\[[ xX]\]\s+/);
    if (taskMatch) {
      push(lineStart, lineStart + taskMatch[0].length);
    } else {
      const ulMatch = rawLine.match(/^\s*[-*]\s+/);
      if (ulMatch) {
        push(lineStart, lineStart + ulMatch[0].length);
      }
    }

    // 单级与多级有序列表前缀（如 "1. " / "2) " / "1.2 " / "1.2. "）
    const olMatch = rawLine.match(/^\s*(?:\d+(?:\.\d+)+\.?|\d+[.)])\s+/);
    if (olMatch) {
      push(lineStart, lineStart + olMatch[0].length);
    }

    // 标题显式锚点（{#custom-id}）
    const anchorMatch = rawLine.match(/\s*\{#[a-zA-Z0-9_-]+\}\s*$/);
    if (anchorMatch) {
      push(lineEnd - anchorMatch[0].length, lineEnd);
    }

    lineStart = hasNl ? lineEnd + 1 : len;
  }

  if (inFence) push(fenceStart, len);
  if (inMathBlock) push(mathBlockStart, len);

  // 3. 行内受保护语法：反斜杠转义、行内代码、数学公式、链接与媒体目标、样式属性块、旁注前缀、URL
  const blockProtected = mergeSpans(spans);
  const insideBlock = (idx) => isInSpans(blockProtected, idx);

  let i = cursor;
  while (i < len) {
    if (insideBlock(i)) {
      i += 1;
      continue;
    }

    // 反斜杠转义字符（如 1\.2 / \? / \!）
    if (text[i] === '\\' && i + 1 < len && /[.,?!:;()[\]"'\\/*~`$|{}]/.test(text[i + 1])) {
      push(i, i + 2);
      i += 2;
      continue;
    }

    // 行内代码 `...`
    if (text[i] === '`') {
      let ticks = 1;
      while (i + ticks < len && text[i + ticks] === '`') ticks += 1;
      const needle = '`'.repeat(ticks);
      const close = text.indexOf(needle, i + ticks);
      if (close >= 0) {
        push(i, close + ticks);
        i = close + ticks;
        continue;
      }
      i += ticks;
      continue;
    }

    // 行内/单行数学公式 $$...$$ 或 $...$（忽略 \$）
    if (text[i] === '$' && (i === 0 || text[i - 1] !== '\\')) {
      const isDouble = text[i + 1] === '$';
      const delim = isDouble ? '$$' : '$';
      let search = i + delim.length;
      let close = -1;
      while (search < len) {
        const idx = text.indexOf(delim, search);
        if (idx < 0) break;
        if (!isDouble && text.slice(i, idx).includes('\n')) break;
        if (text[idx - 1] !== '\\') {
          close = idx;
          break;
        }
        search = idx + delim.length;
      }
      if (close > i) {
        push(i, close + delim.length);
        i = close + delim.length;
        continue;
      }
    }

    // Markdown / LianMarkup 链接与媒体目标：![alt](url){attrs} 或 [text](url){attrs}
    if (text[i] === '!' && text[i + 1] === '[') {
      push(i, i + 2);
      i += 2;
      continue;
    }
    if (text[i] === ']' && text[i + 1] === '(') {
      let depth = 1;
      let j = i + 2;
      while (j < len && depth > 0 && text[j] !== '\n') {
        if (text[j] === '(') depth += 1;
        else if (text[j] === ')') depth -= 1;
        j += 1;
      }
      if (depth === 0) {
        // 若紧跟 {type=video} / {cols=2} 等属性块一并保护
        let end = j;
        if (text[end] === '{') {
          const braceClose = text.indexOf('}', end + 1);
          if (braceClose > end && !text.slice(end, braceClose).includes('\n')) {
            end = braceClose + 1;
          }
        }
        push(i, end);
        i = end;
        continue;
      }
    }

    // LianMarkup 样式属性块：[重点]{.shake .gradient from=#ff6b6b to=#4ecdc4}
    if (text[i] === ']' && text[i + 1] === '{') {
      const braceClose = text.indexOf('}', i + 2);
      if (braceClose > i + 1 && !text.slice(i, braceClose).includes('\n')) {
        push(i, braceClose + 1);
        i = braceClose + 1;
        continue;
      }
    }

    // 旁注标记前缀 [^
    if (text[i] === '[' && text[i + 1] === '^') {
      push(i, i + 2);
      i += 2;
      continue;
    }

    // URL（https:// / http:// / mailto:）
    if (
      text.startsWith('https://', i) ||
      text.startsWith('http://', i) ||
      text.startsWith('mailto:', i)
    ) {
      let j = i;
      while (j < len && !/[\s<>)\]}'"，。！？；：（）【】]/.test(text[j])) j += 1;
      push(i, j);
      i = j;
      continue;
    }

    i += 1;
  }

  return mergeSpans(spans);
}

function mergeSpans(spans) {
  if (!spans.length) return [];
  const sorted = spans.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [sorted[0].slice()];
  for (let i = 1; i < sorted.length; i += 1) {
    const [a, b] = sorted[i];
    const last = merged[merged.length - 1];
    if (a <= last[1]) {
      if (b > last[1]) last[1] = b;
    } else {
      merged.push([a, b]);
    }
  }
  return merged;
}

function isInSpans(spans, pos) {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = spans[mid];
    if (pos < a) hi = mid - 1;
    else if (pos >= b) lo = mid + 1;
    else return true;
  }
  return false;
}

/** 预解析文档受保护语法区间与行首索引，供弹窗内切换方向/分组/空格开关时零重复开销复用。 */
export function preparePunctuationDoc(text) {
  const src = String(text ?? '');
  if (!src) return { src: '', protectedSpans: [], lineStarts: [0] };
  return {
    src,
    protectedSpans: findProtectedSpans(src),
    lineStarts: buildLineIndex(src),
  };
}

/** 扫描文档中符合条件的全角 ↔ 半角标点候选列表，供预览弹窗逐条勾选与批量应用。 */
export function scanPunctuationConversions(
  textOrPrepared,
  { direction = 'to-full', enabledGroups = defaultEnabledGroups(direction), consumeSpaces = true } = {},
) {
  const prepared =
    textOrPrepared && typeof textOrPrepared === 'object' && typeof textOrPrepared.src === 'string'
      ? textOrPrepared
      : preparePunctuationDoc(textOrPrepared);
  const { src, protectedSpans, lineStarts } = prepared;
  if (!src) return [];

  const groups = enabledGroups instanceof Set ? enabledGroups : new Set(enabledGroups || []);
  if (groups.size === 0) return [];

  const matches = [];
  let lastMatchEnd = 0;

  // 逐段跟踪成对开合引号状态，遇空行自动复位防失配传染全文
  let doubleQuoteOpen = true;
  let singleQuoteOpen = true;

  // 预计算每行是否包含中文字符（帮助半角→全角避开纯英文句子与纯代码行）
  const lineHasCjkCache = new Map();
  const lineHasCjk = (lineIdx, ls, le) => {
    if (lineHasCjkCache.has(lineIdx)) return lineHasCjkCache.get(lineIdx);
    const slice = src.slice(ls, le < 0 ? src.length : le);
    const has = CJK_RE.test(slice);
    lineHasCjkCache.set(lineIdx, has);
    return has;
  };

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '\n' && src[i + 1] === '\n') {
      doubleQuoteOpen = true;
      singleQuoteOpen = true;
      continue;
    }

    if (direction === 'to-half') {
      const rule = FULL_TO_HALF_MAP[ch];
      if (!rule || !groups.has(rule.group)) continue;
      if (isInSpans(protectedSpans, i)) continue;
      const loc = posToLineCol(lineStarts, i);
      const lineEnd = loc.lineEnd < 0 ? src.length : loc.lineEnd;
      matches.push({
        id: `${i}:${i + 1}`,
        from: i,
        to: i + 1,
        line: loc.line,
        col: loc.col,
        original: ch,
        converted: rule.out,
        groupKey: rule.group,
        beforeCtx: src.slice(Math.max(loc.lineStart, i - 14), i),
        afterCtx: src.slice(i + 1, Math.min(lineEnd, i + 15)),
      });
      continue;
    }

    // ===== 半角 → 全角：先 O(1) 过滤非候选字符，跳过 96%+ 普通文字的二分查找 =====
    const isQuote = ch === '"' || ch === "'";
    const staticRule = isQuote ? null : HALF_STATIC_MAP[ch];
    if (!isQuote && !staticRule) continue;
    if (isQuote ? !groups.has('quotes') : !groups.has(staticRule.group)) continue;
    if (isInSpans(protectedSpans, i)) continue;

    const prev = i > 0 ? src[i - 1] : '';
    const next = i + 1 < src.length ? src[i + 1] : '';
    const loc = posToLineCol(lineStarts, i);
    const lineEnd = loc.lineEnd < 0 ? src.length : loc.lineEnd;
    const hasCjk = lineHasCjk(loc.line, loc.lineStart, lineEnd);

    // 无中文行一律不强转半角标点，避免误伤英文段落或配置片段
    if (!hasCjk) continue;

    let converted = '';
    let groupKey = '';
    let isOpeningQuote = false;
    let isClosingQuote = false;

    if (ch === '"' || ch === "'") {
      if (!groups.has('quotes')) continue;
      if (ch === "'") {
        // 保护英文所有格/缩写（如 don't / it's / Arch's）
        if (ASCII_ALPHA_RE.test(prev) && ASCII_ALPHA_RE.test(next)) continue;
        isOpeningQuote = singleQuoteOpen;
        isClosingQuote = !singleQuoteOpen;
        converted = singleQuoteOpen ? '‘' : '’';
        singleQuoteOpen = !singleQuoteOpen;
      } else {
        isOpeningQuote = doubleQuoteOpen;
        isClosingQuote = !doubleQuoteOpen;
        converted = doubleQuoteOpen ? '“' : '”';
        doubleQuoteOpen = !doubleQuoteOpen;
      }
      groupKey = 'quotes';
    } else {
      const rule = HALF_STATIC_MAP[ch];
      if (!rule || !groups.has(rule.group)) continue;

      if (ch === '.') {
        // 保护省略号 ...、小数/版本号 3.14、文件名/标识符 hub.js / e.g.
        if (prev === '.' || next === '.') continue;
        if (DIGIT_RE.test(prev) && DIGIT_RE.test(next)) continue;
        if (ASCII_WORD_RE.test(prev) && ASCII_WORD_RE.test(next)) continue;
        // 若前一个是纯英文且后一个不是空白/换行/中文，谨慎跳过（如缩写 Dr.）
        if (ASCII_ALPHA_RE.test(prev) && !CJK_RE.test(next) && next !== '' && next !== '\n' && next !== ' ') {
          continue;
        }
      } else if (ch === ',') {
        // 保护千分位数字 1,000
        if (DIGIT_RE.test(prev) && DIGIT_RE.test(next)) continue;
      } else if (ch === ':') {
        // 保护双冒号 ::、时间/比例 12:30 / 16:9
        if (prev === ':' || next === ':') continue;
        if (DIGIT_RE.test(prev) && DIGIT_RE.test(next)) continue;
      } else if (ch === '!') {
        // 保护 != / !== / 连续 !!
        if (next === '=' || prev === '!') continue;
      } else if (ch === '?') {
        // 保护 ?. / ??
        if (next === '.' || next === '?' || prev === '?') continue;
      } else if (ch === '(') {
        // 保护函数调用 foo(bar)（前面紧贴英文标识符且括号内无中文）
        if (ASCII_WORD_RE.test(prev)) {
          const closeParen = src.indexOf(')', i + 1);
          const inner = closeParen > i && closeParen <= lineEnd ? src.slice(i + 1, closeParen) : '';
          if (closeParen > i && !CJK_RE.test(inner)) continue;
        }
      } else if (ch === ')') {
        // 若对应的 '(' 属于函数调用 foo(bar)，对应 ')' 也保持半角
        const openParen = src.lastIndexOf('(', i - 1);
        if (openParen >= loc.lineStart) {
          const beforeOpen = openParen > 0 ? src[openParen - 1] : '';
          const inner = src.slice(openParen + 1, i);
          if (ASCII_WORD_RE.test(beforeOpen) && !CJK_RE.test(inner)) continue;
        }
      } else if (ch === '[' || ch === ']') {
        // 保护链接/样式文字框 [label](...) / [label]{...} 或旁注结束框 [^...]
        const restOfLine = src.slice(i, lineEnd);
        if (ch === '[' && (restOfLine.includes('](') || restOfLine.includes(']{'))) continue;
        if (ch === ']' && (next === '(' || next === '{' || src.slice(loc.lineStart, i).includes('[^'))) {
          continue;
        }
      }

      converted = rule.out;
      groupKey = rule.group;
    }

    let from = i;
    let to = i + 1;
    const effectiveLineEnd = lineEnd < 0 ? src.length : lineEnd;

    // 半角 → 全角时默认吸收紧邻的半角空格（如 ", " → "，"，" (注) " → "（注）"），
    // 同时避开行首缩进、标题/列表/引用语法空格、表格分隔符 `|` 与前一个已匹配区间（零重叠）。
    if (consumeSpaces) {
      const wantLeading = CONSUME_LEADING_SPACE.has(ch) || isOpeningQuote;
      const wantTrailing = CONSUME_TRAILING_SPACE.has(ch) || isClosingQuote;

      if (
        wantLeading &&
        from > loc.lineStart &&
        from - 1 >= lastMatchEnd &&
        src[from - 1] === ' ' &&
        !isInSpans(protectedSpans, from - 1) &&
        src.slice(loc.lineStart, from).trim().length > 0 &&
        (from < 2 || src[from - 2] !== '|')
      ) {
        from -= 1;
      }

      if (wantTrailing) {
        let end = to;
        while (end < effectiveLineEnd && src[end] === ' ' && !isInSpans(protectedSpans, end)) {
          if (end + 1 < effectiveLineEnd && src[end + 1] === '|') break;
          end += 1;
        }
        to = end;
      }
    }

    lastMatchEnd = to;
    matches.push({
      id: `${from}:${to}`,
      from,
      to,
      line: loc.line,
      col: loc.col,
      original: src.slice(from, to),
      converted,
      groupKey,
      beforeCtx: src.slice(Math.max(loc.lineStart, from - 14), from),
      afterCtx: src.slice(to, Math.min(effectiveLineEnd, to + 15)),
    });
    if (to - 1 > i) i = to - 1;
  }

  return matches;
}
