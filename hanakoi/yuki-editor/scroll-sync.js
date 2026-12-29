/**
 * YukiEditor 源码 ↔ 预览单向视口同步与跨模式锚点计算（同源 LianMarkup Editor scroll-sync）：
 * - 基于后端解析器产出的 `[data-lm-source-start][data-lm-source-end]` 真实行号映射；
 * - 精准处理折叠块 `<details:not([open])> > summary`、多图横排 `.imgstrip` 与带行号代码块 `.lm-code-line`；
 * - 首尾半屏平滑融合刊头（封面/标题/摘要）高度差，杜绝轻滚几行就跳过整张封面图；
 * - 严格单向：只由源码视口驱动预览跟随，在预览区滚轮/触控/点目录绝不反向篡改编辑器滚动位置。
 */

export function collectSourceBlocks(proseRoot) {
  if (!proseRoot) return [];
  const list = [];
  for (const element of proseRoot.querySelectorAll('[data-lm-source-start]')) {
    const start = Number(element.dataset.lmSourceStart);
    if (!Number.isFinite(start) || start <= 0) continue;
    const rawEnd = Number(element.dataset.lmSourceEnd);
    const end = Number.isFinite(rawEnd) && rawEnd >= start ? rawEnd : start;
    list.push({ element, start, end });
  }
  return list;
}

function blockDistance(block, position) {
  return Math.max(block.start - position, position - (block.end + 1), 0);
}

function findClosestBlock(blocks, position) {
  let best = null;
  for (const block of blocks) {
    if (!block.element?.isConnected) continue;
    const dist = blockDistance(block, position);
    const bestDist = best ? blockDistance(best, position) : Infinity;
    if (
      !best ||
      dist < bestDist ||
      (dist === bestDist && block.end - block.start <= best.end - best.start)
    ) {
      best = block;
    }
  }
  return best;
}

function resolveVisibleTarget(element) {
  if (!element) return null;
  const closedFolds = [];
  for (let node = element; node; node = node.parentElement) {
    if (node.matches?.('details:not([open])')) closedFolds.push(node);
  }
  if (closedFolds.length) {
    const outer = closedFolds[closedFolds.length - 1];
    element = outer.querySelector(':scope > summary') ?? outer;
  }
  const strip = element.closest?.('.imgstrip');
  if (strip) element = strip;
  while (element && (element.closest?.('[hidden]') || !element.getClientRects().length)) {
    element = element.parentElement;
  }
  return element || null;
}

function sampleEditorViewport(view) {
  const scroller = view?.scrollDOM;
  if (!view || !scroller) return null;
  const scrollTop = scroller.scrollTop;
  const clientHeight = scroller.clientHeight;
  const maxScroll = Math.max(0, scroller.scrollHeight - clientHeight);
  if (maxScroll <= 1 || scrollTop <= 2) {
    return { edge: 'top', position: 1, focusFrac: 0, ratio: 0 };
  }
  if (scrollTop >= maxScroll - 2) {
    return { edge: 'bottom', position: view.state.doc.lines, focusFrac: 1, ratio: 1 };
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

  const rect = scroller.getBoundingClientRect();
  const height = Math.max(0, rect.top + clientHeight * focusFrac - view.documentTop);
  const block = view.lineBlockAtHeight(height);
  const startLine = view.state.doc.lineAt(block.from);
  const endLine = view.state.doc.lineAt(block.to);
  const fraction = Math.max(0, Math.min(0.999, (height - block.top) / Math.max(1, block.height)));
  const position =
    endLine.number > startLine.number
      ? startLine.number + (endLine.number - startLine.number) * fraction
      : startLine.number + fraction;

  return {
    edge: 'middle',
    position,
    focusFrac,
    ratio: scrollTop / maxScroll,
  };
}

/** 计算分栏实时跟随的目标 previewPane.scrollTop。 */
export function centeredPreviewTarget(view, previewPane, blocks) {
  if (!view || !previewPane) return 0;
  const maxPreview = Math.max(0, previewPane.scrollHeight - previewPane.clientHeight);
  if (maxPreview <= 0) return 0;

  const sample = sampleEditorViewport(view);
  if (!sample || sample.edge === 'top') return 0;
  if (sample.edge === 'bottom') return maxPreview;
  if (!blocks.length) return Math.round(maxPreview * sample.ratio);

  return resolvePreviewScrollTopFromPosition(
    previewPane,
    blocks,
    sample.position,
    sample.focusFrac,
    sample.ratio,
  );
}

/** 根据锚点对象（来自 `<yukilog-editor>.getViewportAnchor()` 或预览采样）定位预览滚动条。 */
export function resolvePreviewScrollTopFromAnchor(previewPane, blocks, anchor) {
  if (!previewPane || !anchor) return 0;
  const maxPreview = Math.max(0, previewPane.scrollHeight - previewPane.clientHeight);
  if (maxPreview <= 0 || anchor.edge === 'top') return 0;
  if (anchor.edge === 'bottom') return maxPreview;

  const fallbackRatio = Math.max(0, Math.min(1, Number(anchor.ratio) || 0));
  if (!blocks.length || !Number.isFinite(anchor.line)) {
    return Math.round(maxPreview * fallbackRatio);
  }
  const focusFrac = Number.isFinite(anchor.focusFrac)
    ? Math.max(0, Math.min(1, anchor.focusFrac))
    : 0.5;
  return resolvePreviewScrollTopFromPosition(
    previewPane,
    blocks,
    anchor.line,
    focusFrac,
    fallbackRatio,
  );
}

function resolvePreviewScrollTopFromPosition(
  previewPane,
  blocks,
  position,
  focusFrac,
  fallbackRatio,
) {
  const maxPreview = Math.max(0, previewPane.scrollHeight - previewPane.clientHeight);
  const block = findClosestBlock(blocks, position);
  if (!block) return Math.round(maxPreview * fallbackRatio);

  const target = resolveVisibleTarget(block.element);
  if (!target) return previewPane.scrollTop;

  let rect = target.getBoundingClientRect();
  let fraction = Math.max(0, Math.min(1, (position - block.start) / (block.end - block.start + 1)));
  if (target !== block.element || target.matches?.('summary, .diagram, .imgstrip')) {
    fraction = 0.5;
  } else if (target.matches?.('pre') && !target.classList.contains('lm-verbatim')) {
    const lines = target.querySelectorAll('.lm-code-line');
    if (lines.length) {
      const lineIndex = Math.max(
        0,
        Math.min(lines.length - 1, Math.floor(position) - block.start - 1),
      );
      rect = lines[lineIndex].getBoundingClientRect();
      fraction = position % 1;
    }
  }

  const paneRect = previewPane.getBoundingClientRect();
  const targetDocY = previewPane.scrollTop + (rect.top - paneRect.top) + rect.height * fraction;

  let mastheadBlend = 0;
  if (focusFrac < 0.5) {
    const firstVis = resolveVisibleTarget(blocks[0]?.element);
    if (firstVis) {
      const firstTop = Math.max(
        0,
        previewPane.scrollTop + (firstVis.getBoundingClientRect().top - paneRect.top),
      );
      const t = focusFrac / 0.5;
      mastheadBlend = (1 - t) * firstTop;
    }
  }

  const desired = targetDocY - previewPane.clientHeight * focusFrac - mastheadBlend;
  return Math.max(0, Math.min(maxPreview, desired));
}

/** 采样当前预览面板视口中心对应的源码行锚点，供布局切换时锁定阅读段落不跳动。 */
export function samplePreviewViewportAnchor(previewPane, blocks) {
  if (!previewPane) return null;
  const scrollTop = previewPane.scrollTop;
  const clientHeight = previewPane.clientHeight;
  const maxScroll = Math.max(0, previewPane.scrollHeight - clientHeight);
  const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, scrollTop / maxScroll)) : 0;

  if (maxScroll <= 1 || scrollTop <= 8) {
    return { edge: 'top', line: 1, focusFrac: 0, ratio: 0 };
  }
  if (scrollTop >= maxScroll - 8) {
    return { edge: 'bottom', line: Infinity, focusFrac: 1, ratio: 1 };
  }

  const edgeSpan = Math.min(clientHeight * 0.5, maxScroll * 0.5);
  let focusFrac = 0.5;
  if (edgeSpan > 0) {
    if (scrollTop < edgeSpan) focusFrac = 0.5 * (scrollTop / edgeSpan);
    else if (scrollTop > maxScroll - edgeSpan) {
      focusFrac = 1 - 0.5 * ((maxScroll - scrollTop) / edgeSpan);
    }
  }

  const paneRect = previewPane.getBoundingClientRect();
  const sampleY = scrollTop + clientHeight * focusFrac;
  const measured = [];
  for (const b of blocks) {
    const vis = resolveVisibleTarget(b.element);
    if (!vis) continue;
    const r = vis.getBoundingClientRect();
    if (r.height <= 0 && r.width <= 0) continue;
    const top = r.top - paneRect.top + scrollTop;
    measured.push({
      start: b.start,
      end: b.end,
      span: b.end - b.start,
      top,
      bottom: top + r.height,
      height: r.height,
    });
  }

  let hit = null;
  let prev = null;
  let next = null;
  for (const b of measured) {
    if (sampleY >= b.top && sampleY <= b.bottom) {
      if (!hit || b.span < hit.span || (b.span === hit.span && b.height < hit.height)) hit = b;
    } else if (b.bottom < sampleY) {
      if (!prev || b.bottom > prev.bottom || (b.bottom === prev.bottom && b.span < prev.span)) {
        prev = b;
      }
    } else if (b.top > sampleY) {
      if (!next || b.top < next.top || (b.top === next.top && b.span < next.span)) {
        next = b;
      }
    }
  }

  let line = 1;
  if (hit) {
    const frac = hit.height > 0 ? Math.max(0, Math.min(1, (sampleY - hit.top) / hit.height)) : 0;
    line = hit.start + frac * Math.max(1, hit.end - hit.start + 1);
  } else if (prev && next) {
    const gapY = Math.max(1, next.top - prev.bottom);
    const frac = Math.max(0, Math.min(1, (sampleY - prev.bottom) / gapY));
    line = prev.end + frac * Math.max(1, next.start - prev.end);
  } else if (next) {
    line = 1 + (sampleY / Math.max(1, next.top)) * Math.max(0, next.start - 1);
  } else if (prev) {
    line = prev.end + 1;
  }

  return { edge: 'middle', line, focusFrac, ratio };
}
