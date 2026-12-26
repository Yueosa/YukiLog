/**
 * 搜索关键词安全高亮与跨页精准定位内核（零 innerHTML 拼接风险）。
 * - highlightTermsHtml：用于搜索卡片摘要/标题，先转义再把命中词包入 <mark class="hit">；
 * - scrollAndHighlightInRoot：用于文章详情页/动态页，基于 TreeWalker 遍历文本节点精准包入
 *   <mark class="yk-search-hit is-pulse">，自动展开祖先 <details> 并平滑滚动到命中位置。
 */

import { escapeHtml, rawHtml } from './html.js';

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 将纯文本中命中 terms 的片段安全高亮（返回可嵌入 html`` 的 RawHtml）。 */
export function highlightTermsHtml(text, terms = []) {
  const source = String(text ?? '');
  const cleanTerms = (terms || [])
    .map((t) => String(t ?? '').trim())
    .filter((t) => t.length > 0)
    .sort((a, b) => b.length - a.length);
  if (!source || !cleanTerms.length) {
    return rawHtml(escapeHtml(source));
  }
  const regex = new RegExp(`(${cleanTerms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = source.split(regex);
  const out = parts
    .map((part, idx) => (idx % 2 === 1 ? `<mark class="hit">${escapeHtml(part)}</mark>` : escapeHtml(part)))
    .join('');
  return rawHtml(out);
}

/** 清理容器内已有的精准跳转高亮标记并还原文本节点。 */
export function clearHighlights(root) {
  if (!root) return;
  for (const mark of root.querySelectorAll('mark.yk-search-hit')) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    parent.normalize();
  }
}

/** 展开命中节点的所有折叠祖先（如 LianMarkup 折叠块 <details>）。 */
function openAncestorDetails(node) {
  let cur = node?.parentElement || null;
  while (cur) {
    if (cur.tagName === 'DETAILS' && !cur.open) {
      cur.open = true;
    }
    cur = cur.parentElement;
  }
}

function findAndWrapText(root, needle, maxMatches = 1) {
  const target = needle.trim().toLowerCase();
  if (!target) return [];

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'MARK' || tag === 'NOSCRIPT') {
        return NodeFilter.FILTER_REJECT;
      }
      if (!node.nodeValue || !node.nodeValue.trim()) {
        return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes = [];
  let current = walker.nextNode();
  while (current) {
    nodes.push(current);
    current = walker.nextNode();
  }

  const hits = [];
  for (const textNode of nodes) {
    if (hits.length >= maxMatches) break;
    const raw = textNode.nodeValue || '';
    const idx = raw.toLowerCase().indexOf(target);
    if (idx < 0) continue;

    const before = raw.slice(0, idx);
    const matched = raw.slice(idx, idx + needle.trim().length);
    const after = raw.slice(idx + needle.trim().length);

    const frag = document.createDocumentFragment();
    if (before) frag.appendChild(document.createTextNode(before));
    const mark = document.createElement('mark');
    mark.className = 'yk-search-hit is-pulse';
    mark.textContent = matched;
    frag.appendChild(mark);
    if (after) frag.appendChild(document.createTextNode(after));

    textNode.parentNode?.replaceChild(frag, textNode);
    hits.push(mark);
  }
  return hits;
}

/**
 * 在容器（ShadowRoot 或 Element）中精准定位 `rawPhrase` 并滚动至屏幕中央。
 * 匹配策略：
 * 1. 先按完整原文短语精准匹配（命中 1 处即唯一确定段落）；
 * 2. 若因正文跨行内标签（如加粗/行内代码）导致整句未在单一文本节点里出现，
 *    自动按空白/标点拆词回退，优先匹配最有区分度的词（最多标亮 3 处）并定位到首处；
 * 3. 若仍未找到文本节点且提供了 `fallbackAnchor`，平滑滚动到该标题锚点。
 */
export function scrollAndHighlightInRoot(
  root,
  rawPhrase,
  { fallbackAnchor = '', scroll = true } = {},
) {
  if (!root) return false;
  clearHighlights(root);

  const phrase = String(rawPhrase ?? '').trim();
  let hits = [];
  if (phrase) {
    hits = findAndWrapText(root, phrase, 1);
    if (!hits.length) {
      const tokens = phrase
        .split(/[\s,，。；;、:：!?！？()（）[\]{}"'“”`]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
        .sort((a, b) => b.length - a.length);
      for (const token of tokens) {
        hits = findAndWrapText(root, token, 3);
        if (hits.length) break;
      }
      if (!hits.length && phrase.length >= 1) {
        hits = findAndWrapText(root, phrase.slice(0, 6), 2);
      }
    }
  }

  if (hits.length) {
    const primary = hits[0];
    openAncestorDetails(primary);
    if (scroll) {
      requestAnimationFrame(() => {
        primary.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    setTimeout(() => {
      for (const mark of hits) mark.classList.remove('is-pulse');
    }, 2600);
    return true;
  }

  if (fallbackAnchor) {
    const el = root.getElementById?.(fallbackAnchor)
      || root.querySelector?.(`#${CSS.escape(fallbackAnchor)}`);
    if (el) {
      openAncestorDetails(el);
      if (scroll) {
        requestAnimationFrame(() => {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (typeof el.animate === 'function') {
            el.animate(
              [
                { backgroundColor: 'rgb(126 182 217 / 0%)', boxShadow: '0 0 0 0 rgb(126 182 217 / 0%)' },
                { backgroundColor: 'rgb(126 182 217 / 18%)', boxShadow: '0 0 0 6px rgb(126 182 217 / 18%)', offset: 0.25 },
                { backgroundColor: 'rgb(126 182 217 / 0%)', boxShadow: '0 0 0 0 rgb(126 182 217 / 0%)' },
              ],
              { duration: 1500, easing: 'ease-out' },
            );
          }
        });
      }
      return true;
    }
  }

  return false;
}
