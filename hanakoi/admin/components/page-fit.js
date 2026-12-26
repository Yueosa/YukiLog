/**
 * 动态视口容量计算器（observePageFit）：
 * - 根据列表/展柜舞台距离视口底部的真实可用高度（window.innerHeight - rect.top - footReserve）与容器宽度，
 *   自动计算恰好填满一屏 100dvh 的每页条数（cols × rows 或单列行数），彻底消除固定 PAGE_SIZE 导致的：
 *   1）矮屏/普屏内容溢出把翻页条顶出屏幕外；
 *   2）竖屏/高屏下方留出半屏空白。
 * - 使用 window.innerHeight 而非 stageEl.clientHeight 作为高度上限，避免内容撑高容器引起反馈震荡。
 */

export function observePageFit(
  stageEl,
  {
    getColumns = () => 1,
    rowHeight = 72,
    getRowHeight = null,
    itemSelector = '',
    rowGap = 12,
    footReserve = 72,
    minRows = 1,
    maxRows = 20,
    min = 4,
    max = 48,
    fallback = 12,
    signal,
  } = {},
  onChange,
) {
  if (!stageEl || typeof onChange !== 'function') {
    return { measure: () => fallback, disconnect: () => {} };
  }

  let lastSize = 0;
  let timer = 0;

  const resolveRowHeight = (width, cols) => {
    if (itemSelector) {
      const sample = stageEl.querySelector(itemSelector);
      const measured = sample ? sample.getBoundingClientRect().height : 0;
      if (measured > 24 && measured < 1200) return measured;
    }
    if (typeof getRowHeight === 'function') {
      const dyn = Number(getRowHeight(width, cols));
      if (dyn > 24 && dyn < 1200) return dyn;
    }
    return rowHeight;
  };

  const compute = () => {
    const rect = stageEl.getBoundingClientRect();
    const width = stageEl.clientWidth || rect.width;
    if (!width || !window.innerHeight) return lastSize || fallback;

    const cols = Math.max(1, Number(getColumns(width)) || 1);
    const effectiveRowH = resolveRowHeight(width, cols);
    // rect.top 在页面滚过顶栏后可能变小甚至为负，取合理顶距下限（至少不低于顶栏 + 控制条高度 76px）
    const topEdge = Math.max(76, rect.top);
    const availH = Math.max(effectiveRowH, window.innerHeight - topEdge - footReserve);
    const rawRows = Math.floor((availH + rowGap) / (effectiveRowH + rowGap));
    const rows = Math.max(minRows, Math.min(maxRows, rawRows));
    const computed = Math.max(min, Math.min(max, cols * rows));
    return computed;
  };

  const emitIfChanged = () => {
    const next = compute();
    if (next !== lastSize) {
      const prev = lastSize || fallback;
      lastSize = next;
      onChange(next, prev);
    }
    return next;
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(emitIfChanged, 90);
  };

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
  ro?.observe(stageEl);

  const onWinResize = () => schedule();
  window.addEventListener('resize', onWinResize, { passive: true, signal });

  const disconnect = () => {
    clearTimeout(timer);
    ro?.disconnect();
    if (!signal) window.removeEventListener('resize', onWinResize);
  };

  if (signal) {
    signal.addEventListener('abort', disconnect, { once: true });
  }

  // 首帧布局稳定后立刻测一次
  requestAnimationFrame(() => {
    if (!signal?.aborted) emitIfChanged();
  });

  return {
    measure: emitIfChanged,
    disconnect,
  };
}
