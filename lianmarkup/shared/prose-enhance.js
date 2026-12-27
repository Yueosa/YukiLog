/**
 * LianMarkup 共享正文增强器（纯原生 ESM，零构建依赖）。
 * 同时服务 ly.yeastar.xin（WASM 离线预览）与 blog.yeastar.xin（服务端渲染与纯原生前端）。
 */

export const CHEVRON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5.5 15.5 12 9 18.5"/></svg>';

const CHEVRON_LEFT_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5.5 8.5 12 15 18.5"/></svg>';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const KATEX_STYLE_ATTR = 'data-lm-katex-css';

export const wheelCards = new WeakMap();

/**
 * 统一鼠标滚轮劫持：
 * - 悬停在可横向滚动的代码块 / 分栏 / 表格 / 数学块上时，滚轮平滑转为横向滚动，滚到尽头归还页面纵向滚动；
 * - 悬停在多张卡片组 `.lm-cards` 上时，滚轮直接切换卡片，到首/尾卡片后归还页面纵向滚动。
 */
export function bindProseWheel(container, { signal, ignore } = {}) {
  if (!container) return;
  container.addEventListener(
    'wheel',
    (event) => {
      if (
        !event.cancelable ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.shiftKey ||
        !event.deltaY ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
      ) {
        return;
      }
      if (ignore && ignore(event)) return;
      const direction = Math.sign(event.deltaY);
      const startNode = event.composedPath?.()[0] ?? event.target;
      for (
        let node = startNode instanceof Element ? startNode : startNode?.parentElement;
        node && node !== container;
        node = node.parentElement
      ) {
        if (!(node instanceof HTMLElement)) continue;
        if (wheelCards.get(node)?.(direction)) {
          event.preventDefault();
          return;
        }
        if (
          !node.matches('pre, .lm-cols, .lm-cols-grid, .table-scroll, .lm-math') ||
          !['auto', 'scroll'].includes(getComputedStyle(node).overflowX)
        ) {
          continue;
        }
        const limit = node.scrollWidth - node.clientWidth;
        if (limit < 1 || (direction > 0 ? node.scrollLeft >= limit - 1 : node.scrollLeft <= 0)) {
          continue;
        }
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientWidth : 1;
        node.scrollLeft += event.deltaY * unit;
        event.preventDefault();
        return;
      }
    },
    signal ? { passive: false, signal } : { passive: false },
  );
}

let katexLoader = null;
let katexCssTextLoader = null;
let mermaidLoader = null;
let diagramId = 0;

/** 轻量零依赖 Front Matter 提取（与 YukiLog Rust 后端保持一致规则）。 */
export function extractFrontMatter(source) {
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end < 0) return null;

  const result = { title: '', slug: '', summary: '', category: '', tags: [] };
  let inTags = false;

  const unquote = (raw) => {
    const trimmed = raw.trim();
    if (
      trimmed.length >= 2 &&
      ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'")))
    ) {
      return trimmed.slice(1, -1).trim();
    }
    return trimmed;
  };

  for (const raw of lines.slice(1, end)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (inTags) {
      if (trimmed.startsWith('-')) {
        const item = unquote(trimmed.slice(1));
        if (item && !result.tags.includes(item)) result.tags.push(item);
        continue;
      }
      inTags = false;
    }
    const colon = raw.indexOf(':');
    if (colon < 0) continue;
    const key = raw.slice(0, colon).trim().toLowerCase();
    const val = raw.slice(colon + 1).trim();
    if (key === 'title' || key === 'slug' || key === 'summary' || key === 'category') {
      result[key] = unquote(val);
    } else if (key === 'tags') {
      if (!val) {
        inTags = true;
      } else if (val.startsWith('[') && val.endsWith(']')) {
        for (const part of val.slice(1, -1).split(',')) {
          const item = unquote(part);
          if (item && !result.tags.includes(item)) result.tags.push(item);
        }
      } else {
        const item = unquote(val);
        if (item && !result.tags.includes(item)) result.tags.push(item);
      }
    }
  }
  return result;
}

export function mediaScope(media, root) {
  return media.closest('.lm-card, .lm-col') || root;
}

function loadScriptOnce(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-lm-vendor="${src}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(window[globalName]), { once: true });
      existing.addEventListener('error', reject, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.lmVendor = src;
    script.onload = () => resolve(window[globalName]);
    script.onerror = () => reject(new Error(`Failed to load vendor script: ${src}`));
    document.head.append(script);
  });
}

async function ensureKatexStyle(root, vendorBase) {
  const href = `${vendorBase}/katex/katex.min.css`;
  if (root instanceof ShadowRoot) {
    if (root.querySelector(`style[${KATEX_STYLE_ATTR}]`)) return;
    katexCssTextLoader ??= fetch(href)
      .then((res) => (res.ok ? res.text() : ''))
      .then((css) => css.replace(/url\(fonts\//g, `url(${vendorBase}/katex/fonts/`));
    const cssText = await katexCssTextLoader;
    if (cssText && !root.querySelector(`style[${KATEX_STYLE_ATTR}]`)) {
      const style = document.createElement('style');
      style.setAttribute(KATEX_STYLE_ATTR, '');
      style.textContent = cssText;
      root.prepend(style);
    }
    return;
  }
  if (!document.querySelector(`link[${KATEX_STYLE_ATTR}]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute(KATEX_STYLE_ATTR, '');
    document.head.append(link);
  }
}

function ensureKatex(vendorBase) {
  katexLoader ??= loadScriptOnce(`${vendorBase}/katex/katex.min.js`, 'katex');
  return katexLoader;
}

// Mermaid 渲染与 SVG-in-<img> 统一采用操作系统无衬线字栈，避免页面 @font-face 在 <img> 沙箱中不可访问导致 Windows 测量与渲染字宽错位。
const MERMAID_FONT = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

function ensureMermaid(vendorBase) {
  mermaidLoader ??= loadScriptOnce(`${vendorBase}/mermaid/mermaid.min.js`, 'mermaid').then((mermaid) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      class: { htmlLabels: false },
      state: { htmlLabels: false },
      theme: 'base',
      themeVariables: {
        primaryColor: '#eef6fb',
        primaryBorderColor: '#7eb6d9',
        primaryTextColor: '#1c2733',
        secondaryColor: '#fdf2f5',
        secondaryBorderColor: '#e8a4b4',
        secondaryTextColor: '#1c2733',
        tertiaryColor: '#eafaf0',
        tertiaryBorderColor: '#5da85f',
        tertiaryTextColor: '#1c2733',
        lineColor: '#6d7f90',
        textColor: '#1c2733',
        fontFamily: MERMAID_FONT,
      },
      fontFamily: MERMAID_FONT,
    });
    return mermaid;
  });
  return mermaidLoader;
}

function alignOrderedLists(root) {
  for (const list of root.querySelectorAll('ol:not(.lm-numbered-list)')) {
    list.classList.add('lm-numbered-list');
    list.setAttribute('role', 'list');
    let number = list.start;
    for (const item of list.children) {
      if (item.tagName !== 'LI') continue;
      if (item.hasAttribute('value')) number = item.value;
      item.setAttribute('role', 'listitem');
      const label = document.createElement('span');
      label.className = 'lm-numbered-label';
      label.textContent = item.dataset.listLabel ?? `${number}.`;
      const body = document.createElement('div');
      body.className = 'lm-numbered-body';
      body.append(...item.childNodes);
      item.append(label, body);
      number += 1;
    }
  }
}

function mergeEmptyCells(grid) {
  const rows = [...grid.querySelectorAll(':scope > .lm-cols-row')];
  const columns = rows[0]?.childElementCount ?? 0;
  if (!columns) return;
  grid.style.gridTemplateColumns = `repeat(${columns}, minmax(11rem, 1fr))`;
  const previous = [];
  for (const [row, line] of rows.entries()) {
    for (const [col, cell] of [...line.children].entries()) {
      const upper = previous[col];
      if (!cell.childElementCount && !cell.textContent.trim() && upper) {
        upper.style.gridRowEnd = String(row + 2);
        cell.remove();
        continue;
      }
      cell.style.gridRow = String(row + 1);
      cell.style.gridColumn = String(col + 1);
      cell.classList.toggle('grid-inner-top', row > 0);
      cell.classList.toggle('grid-inner-left', col > 0);
      previous[col] = cell;
    }
  }
}

function wrap(node, className) {
  const box = document.createElement('div');
  box.className = className;
  node.before(box);
  box.append(node);
  return box;
}

function copyButton(text, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = '⧉ 复制';
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = '已复制';
      button.classList.add('done');
      setTimeout(() => {
        button.textContent = '⧉ 复制';
        button.classList.remove('done');
      }, 1500);
    } catch {
      button.textContent = '复制失败';
    }
  };
  return button;
}

function takeTrailingNoterefs(media) {
  const refs = [];
  const spaces = [];
  let cursor = media.nextSibling;
  while (cursor) {
    if (cursor.nodeType === Node.TEXT_NODE && !cursor.textContent.trim()) {
      spaces.push(cursor);
      cursor = cursor.nextSibling;
      continue;
    }
    if (cursor instanceof Element && cursor.matches('sup.lm-noteref')) {
      refs.push(cursor);
      cursor = cursor.nextSibling;
      continue;
    }
    break;
  }
  if (!refs.length) return refs;
  const lastRef = refs[refs.length - 1];
  for (const ws of spaces) {
    if (ws.compareDocumentPosition(lastRef) & Node.DOCUMENT_POSITION_FOLLOWING) {
      ws.remove();
    }
  }
  for (const ref of refs) ref.remove();
  return refs;
}

function frameMedia(media) {
  const notes = takeTrailingNoterefs(media);
  const frame = document.createElement('span');
  frame.className = 'lm-media-frame';
  media.before(frame);
  frame.append(media);
  const width = media.dataset.width ?? '';
  if (/^\d+(?:\.\d+)?(?:%|px|rem|em|vw)$/.test(width)) {
    frame.classList.add('has-media-width');
    frame.style.width = width;
  }
  const description = (media.getAttribute(media.tagName === 'IMG' ? 'alt' : 'aria-label') ?? '').trim();
  if (description || notes.length) {
    const caption = document.createElement('span');
    caption.className = 'lm-media-caption';
    if (description) caption.append(description);
    if (notes.length) caption.append(...notes);
    frame.append(caption);
  }
  return frame;
}

export function frameStandaloneMedia(root) {
  for (const media of root.querySelectorAll('img, video, audio')) {
    if (!media.closest('.imgstrip, .lm-media-frame, .diagram')) frameMedia(media);
  }
}

export function buildImageStrips(prose) {
  const layouts = [];
  const groups = new Map();
  prose.querySelectorAll('img[data-group]').forEach((img) => {
    if (img.closest('.lm-player-group, .imgstrip')) return;
    const scope = img.closest('.lm-card, .lm-col');
    if (scope && scope !== prose) return;
    const key = img.dataset.group ?? '';
    if (!key) return;
    const list = groups.get(key) ?? [];
    list.push(img);
    groups.set(key, list);
  });

  for (const [name, images] of groups) {
    if (images.length < 2) continue;
    const first = images[0];
    const anchorBlock = first.closest('p') ?? first;
    const strip = document.createElement('div');
    strip.className = 'imgstrip';
    strip.dataset.group = name;
    const viewport = document.createElement('div');
    viewport.className = 'imgstrip-viewport';
    const track = document.createElement('div');
    track.className = 'imgstrip-track';
    viewport.append(track);
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'imgstrip-nav prev';
    prev.setAttribute('aria-label', '上一张');
    prev.innerHTML = CHEVRON_LEFT_SVG;
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'imgstrip-nav next';
    next.setAttribute('aria-label', '下一张');
    next.innerHTML = CHEVRON_SVG;
    const counter = document.createElement('p');
    counter.className = 'imgstrip-count';
    const caption = document.createElement('p');
    caption.className = 'lm-media-caption imgstrip-caption';
    strip.append(viewport, prev, next, counter);
    const displayed = document.createElement('div');
    displayed.className = 'imgstrip-media';
    displayed.append(strip, caption);
    anchorBlock.after(displayed);

    const shells = new Set();
    const imageNotes = new Map();
    let hasStripNotes = false;
    for (const img of images) {
      const shell = img.closest('p');
      const notes = takeTrailingNoterefs(img);
      if (notes.length) {
        imageNotes.set(img, notes);
        hasStripNotes = true;
      }
      track.append(img);
      if (shell && shell !== strip && shell.textContent?.trim() === '' && !shell.querySelector('img, input, a')) {
        shells.add(shell);
      }
    }
    shells.forEach((shell) => shell.remove());
    layouts.push(initStrip(strip, images, prev, next, counter, caption, hasStripNotes ? imageNotes : null));
  }
  return layouts;
}

function initStrip(strip, images, prev, next, counter, caption, imageNotes = null) {
  const count = images.length;
  let active = 0;
  let captionItems = null;
  if (imageNotes) {
    caption.classList.add('has-noterefs');
    captionItems = images.map((img) => {
      const item = document.createElement('span');
      item.className = 'imgstrip-caption-item';
      const text = img.alt.trim();
      const notes = imageNotes.get(img) ?? [];
      if (text) item.append(text);
      if (notes.length) item.append(...notes);
      caption.append(item);
      return { el: item, hasContent: Boolean(text || notes.length) };
    });
  }
  const scaleOf = (ad) => (ad === 0 ? 1.16 : ad === 1 ? 0.88 : ad === 2 ? 0.74 : 0.6);
  const stateOf = (ad) => {
    if (ad === 0) return { s: 1.16, o: 1, z: 3, sat: 1 };
    if (ad === 1) return { s: 0.88, o: 0.55, z: 2, sat: 0.72 };
    if (ad === 2) return { s: 0.74, o: 0.28, z: 1, sat: 0.6 };
    return { s: 0.6, o: 0, z: 0, sat: 0.5 };
  };
  const layout = () => {
    const maxHeight = Math.min(305, Math.max(1, (strip.clientHeight - 16) / scaleOf(0)));
    const availableWidth = Math.max(1, (strip.clientWidth - 16) / scaleOf(0));
    const sizes = images.map((img) => {
      const naturalW = img.naturalWidth || 4;
      const naturalH = img.naturalHeight || 3;
      const ratio = naturalW / naturalH;
      const widthAttr = img.dataset.width ?? '';
      let targetWidth;
      if (/^\d+(?:\.\d+)?(?:%|px|rem|em|vw)$/.test(widthAttr)) {
        img.style.width = widthAttr;
        img.style.height = 'auto';
        targetWidth = Math.min(img.offsetWidth || maxHeight * ratio, availableWidth);
      } else {
        targetWidth = Math.min(maxHeight * ratio, availableWidth);
      }
      let targetHeight = targetWidth / ratio;
      if (targetHeight > maxHeight) {
        targetHeight = maxHeight;
        targetWidth = maxHeight * ratio;
      }
      return { width: targetWidth, height: targetHeight };
    });
    const offsets = new Array(count).fill(0);
    const dists = new Array(count).fill(0);
    for (const side of [1, -1]) {
      let edge = (sizes[active].width * scaleOf(0)) / 2;
      const maxAd = side === 1 ? Math.floor(count / 2) : Math.floor((count - 1) / 2);
      for (let ad = 1; ad <= maxAd; ad += 1) {
        const index = (((active + side * ad) % count) + count) % count;
        const half = (sizes[index].width * scaleOf(ad)) / 2;
        const tuck = half * (ad === 1 ? 0.55 : 0.9);
        const off = edge + half - tuck;
        offsets[index] = side * off;
        dists[index] = side * ad;
        edge = off + half;
      }
    }
    images.forEach((img, index) => {
      const dist = dists[index];
      const state = stateOf(Math.abs(dist));
      img.style.width = `${sizes[index].width}px`;
      img.style.height = `${sizes[index].height}px`;
      img.style.setProperty('--off', `${offsets[index]}px`);
      img.style.setProperty('--s', String(state.s));
      img.style.setProperty('--o', String(state.o));
      img.style.setProperty('--z', String(state.z));
      img.style.setProperty('--sat', String(state.sat));
      img.classList.toggle('is-center', dist === 0);
      img.onclick = (event) => {
        if (dist === 0) return;
        event.stopPropagation();
        active = (((active + dist) % count) + count) % count;
        layout();
      };
    });
    counter.textContent = `${active + 1} / ${count}`;
    if (captionItems) {
      captionItems.forEach((item, index) => {
        const isCurrent = index === active;
        item.el.hidden = !isCurrent;
        item.el.inert = !isCurrent;
      });
      caption.classList.toggle('is-empty', !captionItems[active].hasContent);
    } else {
      caption.textContent = images[active].alt;
      caption.hidden = !images[active].alt.trim();
    }
  };
  prev.addEventListener('click', (event) => {
    event.stopPropagation();
    active = (active - 1 + count) % count;
    layout();
  });
  next.addEventListener('click', (event) => {
    event.stopPropagation();
    active = (active + 1) % count;
    layout();
  });
  images.forEach((img) => {
    if (!img.complete || !img.naturalWidth) img.addEventListener('load', layout, { once: true });
  });
  layout();
  return layout;
}

export function enhanceCards(root, signal) {
  for (const group of root.querySelectorAll('.lm-cards:not([data-lm-cards-done])')) {
    group.dataset.lmCardsDone = '1';
    const cards = [...group.querySelectorAll(':scope > .lm-card')];
    if (cards.length < 2) continue;

    const controls = document.createElement('div');
    controls.className = 'card-controls';
    const header = document.createElement('div');
    header.className = 'cards-header';
    const title = group.querySelector(':scope > .lm-cards-title');
    if (title) header.append(title);
    header.append(controls);
    const track = document.createElement('div');
    track.className = 'card-track';
    const count = document.createElement('output');
    const autoplay = group.dataset.autoplay === 'true';
    let index = 0;
    let playing = autoplay && !reducedMotion.matches;

    function button(icon, label, action) {
      const control = document.createElement('button');
      control.type = 'button';
      control.className = 'imgstrip-nav';
      control.innerHTML = icon;
      control.setAttribute('aria-label', label);
      control.title = label;
      control.onclick = action;
      controls.append(control);
      return control;
    }

    function move(step) {
      const outgoing = cards[index];
      index = (index + step + cards.length) % cards.length;
      const incoming = cards[index];
      outgoing.hidden = true;
      incoming.hidden = false;
      if (!reducedMotion.matches) {
        incoming.animate(
          [
            { transform: `translateX(${step * 14}%)`, opacity: 0.35 },
            { transform: 'translateX(0)', opacity: 1 },
          ],
          { duration: 230, easing: 'ease-out' },
        );
      }
      updateControls();
    }

    let lastWheel = -Infinity;
    wheelCards.set(group, (direction) => {
      const now = performance.now();
      if (now - lastWheel < 280) return true;
      if (index + direction < 0 || index + direction >= cards.length) return false;
      lastWheel = now;
      move(direction);
      return true;
    });

    controls.append(count);
    button(CHEVRON_LEFT_SVG, '上一张', () => move(-1));
    button(CHEVRON_SVG, '下一张', () => move(1));
    function updateControls() {
      count.textContent = `${index + 1} / ${cards.length}`;
    }
    updateControls();

    if (autoplay) {
      const toggle = button('', '控制自动播放', () => {
        playing = !playing;
        updateToggle();
      });
      function updateToggle() {
        toggle.innerHTML = playing
          ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14m8-14v14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>'
          : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 11 7-11 7z" fill="currentColor"/></svg>';
        toggle.title = playing ? '暂停自动播放' : '开始自动播放';
        toggle.setAttribute('aria-label', playing ? '暂停自动播放' : '开始自动播放');
      }
      updateToggle();
      reducedMotion.addEventListener(
        'change',
        () => {
          if (reducedMotion.matches) playing = false;
          updateToggle();
        },
        signal ? { signal } : undefined,
      );
      const timer = setInterval(() => {
        if (
          playing &&
          !document.hidden &&
          !group.matches(':hover, :focus-within') &&
          cards[index].getClientRects().length
        ) {
          move(1);
        }
      }, 2800);
      signal?.addEventListener('abort', () => clearInterval(timer), { once: true });
    }

    for (const [position, card] of cards.entries()) card.hidden = position !== 0;
    track.append(...cards);
    group.append(header, track);
  }
}

function enhancePlayerGroups(root) {
  const scopes = new Map();
  for (const media of root.querySelectorAll('img[data-group], video[data-group], audio[data-group]')) {
    if (!media.dataset.group || media.closest('.lm-player-group')) continue;
    const scope = mediaScope(media, root);
    if (!scopes.has(scope)) scopes.set(scope, new Map());
    const groups = scopes.get(scope);
    const group = groups.get(media.dataset.group) || [];
    group.push(media);
    groups.set(media.dataset.group, group);
  }
  for (const groups of scopes.values()) {
    for (const items of groups.values()) {
      if (items.length < 2 || items.every((item) => item.tagName === 'IMG')) continue;
      const group = document.createElement('div');
      group.className = 'lm-player-group';
      const first = items[0].closest('p') || items[0];
      first.after(group);
      const originals = new Set(items.map((item) => item.closest('p')).filter(Boolean));
      const frames = items.map((item) => frameMedia(item));
      const controls = document.createElement('div');
      controls.className = 'card-controls lm-player-controls';
      const count = document.createElement('output');
      const stage = document.createElement('div');
      stage.className = 'lm-player-stage';
      stage.append(...frames);
      let index = 0;
      let animations = [];

      function step(direction) {
        for (const animation of animations) animation.cancel();
        animations = [];
        if (direction && items[index] instanceof HTMLMediaElement) items[index].pause();
        const old = index;
        index = (index + direction + items.length) % items.length;
        const animated = direction && !reducedMotion.matches;
        frames.forEach((frame, position) => {
          const leaving = Boolean(animated && position === old);
          frame.classList.toggle('is-leaving', leaving);
          frame.hidden = position !== index && !leaving;
          frame.inert = position !== index;
        });
        count.textContent = `${index + 1} / ${frames.length}`;
        if (!animated) return;
        const outgoing = frames[old];
        const incoming = frames[index];
        const timing = { duration: 260, easing: 'cubic-bezier(.2,.7,.2,1)' };
        const leave = outgoing.animate(
          [
            { transform: 'translateX(0)', opacity: 1 },
            { transform: `translateX(${-direction * 25}%)`, opacity: 0 },
          ],
          timing,
        );
        leave.onfinish = () => {
          outgoing.hidden = true;
          outgoing.classList.remove('is-leaving');
        };
        const enter = incoming.animate(
          [
            { transform: `translateX(${direction * 25}%)`, opacity: 0 },
            { transform: 'translateX(0)', opacity: 1 },
          ],
          timing,
        );
        animations = [leave, enter];
      }

      const makeBtn = (label, direction) => {
        const control = document.createElement('button');
        control.type = 'button';
        control.className = direction < 0 ? 'imgstrip-nav prev' : 'imgstrip-nav next';
        control.innerHTML = direction < 0 ? CHEVRON_LEFT_SVG : CHEVRON_SVG;
        control.setAttribute('aria-label', label);
        control.onclick = () => step(direction);
        return control;
      };
      controls.append(makeBtn('上一项', -1), count, makeBtn('下一项', 1));
      group.append(stage, controls);
      step(0);
      for (const original of originals) {
        if (!original.textContent.trim() && !original.childElementCount) original.remove();
      }
    }
  }
}

function highlightSource(code, language, text, highlightCode, sanitizeHtml) {
  if (language === 'text' || !highlightCode) return;
  const highlighted = highlightCode(language, text);
  if (!highlighted) return;
  const frag = sanitizeHtml
    ? sanitizeHtml(highlighted)
    : document.createRange().createContextualFragment(highlighted);
  const output = frag.querySelector('pre');
  if (output?.textContent === text) code.replaceChildren(...output.childNodes);
}

// Render expensive static assets before serializing an exported article.
export async function prepareStaticProse(root, options) {
  const { vendorBase, highlightCode, sanitizeHtml, sanitizeSvg } = options;
  for (const code of root.querySelectorAll('pre:not(.lm-mermaid) > code')) {
    const language = [...code.classList].find((name) => name.startsWith('language-'))?.slice(9);
    if (language && language !== 'diff') {
      highlightSource(code, language, code.textContent ?? '', highlightCode, sanitizeHtml);
    }
  }
  await renderStaticElements(root, vendorBase, sanitizeSvg);
}

async function renderStaticElements(root, vendorBase, sanitizeSvg) {
  const maths = [...root.querySelectorAll('.lm-math:not([data-lm-done])')];
  const mermaids = [...root.querySelectorAll('pre.lm-mermaid:not([data-lm-done])')];
  for (const el of [...maths, ...mermaids]) el.dataset.lmDone = '1';
  const tasks = [];
  if (maths.length) tasks.push(renderMathElements(root, maths, vendorBase));
  if (mermaids.length) tasks.push(renderMermaidElements(mermaids, vendorBase, sanitizeSvg));
  const results = await Promise.allSettled(tasks);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

// Split highlighted DOM into logical lines, preserving token spans across line breaks.
function splitCodeLines(source) {
  const lines = [document.createDocumentFragment()];
  function append(node, parents) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parts = node.data.split('\n');
      for (const [index, part] of parts.entries()) {
        if (index) lines.push(document.createDocumentFragment());
        if (!part) continue;
        let target = lines.at(-1);
        for (const parent of parents) {
          const clone = parent.cloneNode(false);
          target.append(clone);
          target = clone;
        }
        target.append(part);
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      for (const child of node.childNodes) append(child, [...parents, node]);
    }
  }
  for (const child of source.childNodes) append(child, []);
  return lines;
}

function formatCodeLines(source, diffRows = null) {
  const lines = diffRows ?? splitCodeLines(source);
  const rows = lines.map((line, index) => {
    const row = document.createElement('span');
    row.className = diffRows ? line.className + ' lm-code-line' : 'lm-code-line';
    row.dataset.lineNumber = String(index);
    const gutter = document.createElement('span');
    gutter.className = 'lm-code-gutter';
    gutter.dataset.lineNumber = String(index);
    gutter.setAttribute('aria-hidden', 'true');
    const body = document.createElement('span');
    body.className = 'lm-code-line-body';
    body.append(...line.childNodes);
    row.append(gutter, body);
    return row;
  });
  const width = String(Math.max(0, rows.length - 1)).length;
  source.classList.remove('keep-final-line');
  source.classList.add('lm-code-lines');
  source.style.setProperty('--lm-code-gutter-width', width + 'ch');
  source.replaceChildren();
  for (const [index, row] of rows.entries()) {
    if (index) source.append('\n');
    source.append(row);
  }
}

// Inherited properties cross Shadow DOM boundaries without rebuilding the article.
export function setCodeDisplay(root, { lineNumbers = true, wrap = false } = {}) {
  root.style.setProperty('--lm-code-gutter-display', lineNumbers ? 'block' : 'none');
  root.style.setProperty('--lm-code-line-width', wrap ? '100%' : 'max-content');
  root.style.setProperty('--lm-code-white-space', wrap ? 'pre-wrap' : 'pre');
  root.style.setProperty('--lm-code-overflow-wrap', wrap ? 'anywhere' : 'normal');
}

function enhanceCodeBlocks(root, { highlightCode, sanitizeHtml }) {
  for (const pre of root.querySelectorAll('pre:not([data-lm-code-done])')) {
    if (pre.classList.contains('lm-mermaid')) continue;
    pre.dataset.lmCodeDone = '1';

    if (pre.classList.contains('lm-verbatim')) {
      const text = pre.textContent ?? '';
      if (text.endsWith('\n')) pre.classList.add('keep-final-line');
      wrap(pre, 'lm-verbatim-box').append(copyButton(text, 'copy-chip'));
      continue;
    }

    const code = pre.querySelector(':scope > code');
    const serverLang = pre.dataset.lang;
    const language =
      serverLang ||
      (code && [...code.classList].find((name) => name.startsWith('language-'))?.slice(9)) ||
      'text';
    const isServerDiff = pre.classList.contains('lm-diff') && !code;
    const text = isServerDiff
      ? [...pre.querySelectorAll(':scope > .dl')].map((row) => row.textContent ?? '').join('\n')
      : (code ?? pre).textContent ?? '';

    const header = document.createElement('div');
    header.className = 'codebox-head';
    const label = document.createElement('span');
    label.className = 'codebox-lang';
    label.textContent = language;
    header.append(label, copyButton(text, 'codebox-copy'));
    wrap(pre, 'codebox').prepend(header);

    // 仅在浏览器 WASM 端未预高亮时做 diff / highlightCode 处理
    if (code && !serverLang) {
      if (language === 'diff') {
        pre.classList.add('lm-diff');
        code.replaceChildren();
        code.classList.remove('keep-final-line');
        const lines = text ? text.split('\n') : [];
        for (const line of lines) {
          const row = document.createElement('span');
          row.className =
            'dl ' + ({ '+': 'dl-a', '-': 'dl-d' }[line[0]] || (line.startsWith('@@') ? 'dl-h' : 'dl-c'));
          row.textContent = line;
          if (!line) row.append(document.createElement('br'));
          code.append(row);
        }
      } else {
        highlightSource(code, language, text, highlightCode, sanitizeHtml);
      }
    }
    const source = code ?? pre;
    const diffRows = pre.classList.contains('lm-diff') ? [...source.querySelectorAll(':scope > .dl')] : null;
    formatCodeLines(source, diffRows);
  }
}

async function renderMathElements(root, elements, vendorBase) {
  await ensureKatexStyle(root, vendorBase);
  const katex = await ensureKatex(vendorBase);
  if (!katex) return;
  for (const element of elements) {
    const raw = element.textContent ?? '';
    const displayMode = element.tagName === 'DIV';
    const tex = displayMode
      ? raw.replace(/^\s*\$\$\s*/, '').replace(/\s*\$\$\s*$/, '')
      : raw.replace(/^\$/, '').replace(/\$$/, '');
    try {
      katex.render(tex.replace(/[\u200B\u200C\u200D\uFEFF]/g, ''), element, {
        displayMode,
        throwOnError: false,
        trust: false,
        maxExpand: 500,
        maxSize: 20,
      });
    } catch {
      // 保留 TeX 原文，不打断阅读
    }
  }
}

async function renderMermaidElements(elements, vendorBase, sanitizeSvg) {
  const mermaid = await ensureMermaid(vendorBase);
  if (!mermaid) return;
  for (const diagram of elements) {
    if (!diagram.isConnected) continue;
    const measurement = document.createElement('div');
    measurement.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden';
    measurement.style.fontFamily = MERMAID_FONT;
    document.body.append(measurement);
    let svg;
    try {
      ({ svg } = await mermaid.render(`lm-diagram-${++diagramId}`, diagram.textContent ?? '', measurement));
    } catch {
      continue;
    } finally {
      measurement.remove();
    }
    if (!diagram.isConnected) continue;

    let graphic;
    if (sanitizeSvg) {
      graphic = sanitizeSvg(svg)?.querySelector('svg');
    } else {
      const xmlDoc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      graphic = xmlDoc.querySelector('parsererror') ? null : xmlDoc.querySelector('svg');
      if (!graphic) {
        const htmlDoc = new DOMParser().parseFromString(svg, 'text/html');
        graphic = htmlDoc.querySelector('svg');
      }
    }
    if (!graphic) continue;

    if (!graphic.getAttribute('xmlns')) {
      graphic.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }

    let vb = graphic.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    if (!(vb?.length === 4 && vb[2] > 0 && vb[3] > 0)) {
      const width = parseFloat(graphic.getAttribute('width') ?? '') || 800;
      const height = parseFloat(graphic.getAttribute('height') ?? '') || 400;
      graphic.setAttribute('viewBox', `0 0 ${width} ${height}`);
      vb = [0, 0, width, height];
    }

    // Firefox 对 <img src="data:image/svg+xml,..."> 严格依赖显式像素 width/height 才能正确算出固有宽高
    const intrinsicW = Math.max(1, Math.ceil(vb[2]));
    const intrinsicH = Math.max(1, Math.ceil(vb[3]));
    graphic.setAttribute('width', String(intrinsicW));
    graphic.setAttribute('height', String(intrinsicH));
    graphic.style.removeProperty('max-width');
    graphic.style.fontFamily = MERMAID_FONT;

    const diagramRoot = graphic.querySelector('g.root') || graphic;
    for (const child of [...diagramRoot.children]) {
      if (child.classList.contains('edgeLabels')) diagramRoot.append(child);
    }

    const serializer = new XMLSerializer();
    const cleanSvg = serializer.serializeToString(graphic);
    const svgUrl = (markup) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);

    const image = document.createElement('img');
    image.alt = 'Mermaid 流程图';
    image.width = intrinsicW;
    image.height = intrinsicH;
    image.src = svgUrl(cleanSvg);

    const enlarged = graphic.cloneNode(true);
    const zoomWidth = Math.max(Math.round(vb[2] * 1.5), 900);
    enlarged.setAttribute('width', String(zoomWidth));
    enlarged.setAttribute('height', String(Math.round((zoomWidth * vb[3]) / vb[2])));
    enlarged.style.maxWidth = 'none';
    enlarged.style.background = '#ffffff';
    image.dataset.zoomSrc = svgUrl(serializer.serializeToString(enlarged));

    const figure = document.createElement('figure');
    figure.className = 'diagram';
    for (const name of ['data-lm-source-start', 'data-lm-source-end']) {
      if (diagram.hasAttribute(name)) figure.setAttribute(name, diagram.getAttribute(name));
    }
    image.tabIndex = 0;
    image.role = 'button';
    image.setAttribute('aria-label', '放大 Mermaid 流程图');
    const hint = document.createElement('span');
    hint.textContent = 'MERMAID · 点击放大';
    figure.append(image, hint);
    diagram.replaceWith(figure);
  }
}

/**
 * 统一增强 LianMarkup 渲染结果（幂等）。
 * @param {ParentNode} root - 正文容器、Document 或 ShadowRoot
 * @param {{ vendorBase?: string, signal?: AbortSignal, highlightCode?: Function, sanitizeHtml?: Function, sanitizeSvg?: Function, buildStrips?: boolean, frameMedia?: boolean }} [options]
 */
export async function enhanceProse(root, options = {}) {
  const {
    vendorBase = '/static/vendor',
    signal,
    highlightCode,
    sanitizeHtml,
    sanitizeSvg,
    buildStrips = true,
    frameMedia: shouldFrameMedia = true,
    bindWheel = true,
  } = options;

  alignOrderedLists(root);

  for (const grid of root.querySelectorAll('.lm-cols-grid:not([data-lm-grid-done])')) {
    grid.dataset.lmGridDone = '1';
    mergeEmptyCells(grid);
  }

  for (const column of root.querySelectorAll('.lm-col:not([data-lm-col-done])')) {
    column.dataset.lmColDone = '1';
    const body = document.createElement('div');
    body.className = 'lm-col-body';
    const title = column.querySelector(':scope > .lm-col-title');
    for (const node of [...column.childNodes]) {
      if (node !== title) body.append(node);
    }
    column.append(body);
  }

  for (const table of root.querySelectorAll('table')) {
    if (!table.parentElement?.classList.contains('table-scroll')) wrap(table, 'table-scroll');
  }

  for (const paragraph of root.querySelectorAll('p:has(img)')) {
    if (!paragraph.textContent.trim()) paragraph.classList.add('image-paragraph');
  }

  for (const spoiler of root.querySelectorAll('.lm-spoiler:not([data-lm-spoiler-done])')) {
    spoiler.dataset.lmSpoilerDone = '1';
    spoiler.tabIndex = 0;
    spoiler.role = 'button';
    spoiler.setAttribute('aria-pressed', 'false');
    const toggle = () => {
      const revealed = spoiler.getAttribute('aria-pressed') !== 'true';
      spoiler.setAttribute('aria-pressed', String(revealed));
      spoiler.classList.toggle('revealed', revealed);
    };
    spoiler.addEventListener('click', (event) => {
      if (!event.target.closest('a, img')) toggle();
    });
    spoiler.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggle();
      }
    });
  }

  for (const image of root.querySelectorAll('img')) {
    image.loading = 'lazy';
  }

  enhanceCodeBlocks(root, { highlightCode, sanitizeHtml });
  enhancePlayerGroups(root);

  const stripLayouts = [];
  if (buildStrips && root instanceof Element) {
    const stripRoots = [root, ...root.querySelectorAll('.lm-card, .lm-col')];
    for (const scope of stripRoots) stripLayouts.push(...buildImageStrips(scope));
  }
  if (shouldFrameMedia) frameStandaloneMedia(root);
  enhanceCards(root, signal);
  if (bindWheel && (root instanceof Element || root instanceof ShadowRoot)) {
    bindProseWheel(root, { signal });
  }

  await renderStaticElements(root, vendorBase, sanitizeSvg).catch(() => {});

  return { stripLayouts };
}
