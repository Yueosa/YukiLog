/**
 * <yukilog-tooltip>：全站统一浮层气泡提示宿主（单例自动挂载至 document.body）。
 * - 透明接管全站任意 Shadow DOM / Light DOM 中的 `[data-tip="..."]` 元素；
 * - 彻底免疫卡片 transform 层叠上下文遮挡、元素/父容器 overflow 裁切与视口四边越界；
 * - 触发源位于打开中的 <dialog> / <yukilog-modal> 时自动启用原生 Top Layer (`popover="manual"`)，
 *   其余场景保持普通 `position: fixed; z-index: 520`，绝不遮挡公开站自定义光标（`--yk-z-cursor: 900`）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html } from '../core/html.js';

const sheet = await loadStyleSheet(new URL('./tooltip.css', import.meta.url));
const EDGE_MARGIN = 12;
const GAP = 9;

function findTipTriggerFromPath(path) {
  for (const node of path) {
    if (node && node.nodeType === 1 && node.hasAttribute?.('data-tip')) {
      const text = (node.getAttribute('data-tip') || '').trim();
      if (text) return node;
    }
  }
  return null;
}

function findTipTriggerFromElement(el) {
  let cur = el;
  while (cur) {
    if (cur.nodeType === 1 && cur.hasAttribute?.('data-tip')) {
      const text = (cur.getAttribute('data-tip') || '').trim();
      if (text) return cur;
    }
    if (cur.parentNode) cur = cur.parentNode;
    else if (cur.host) cur = cur.host;
    else break;
  }
  return null;
}

function deepActiveElement() {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) {
    el = el.shadowRoot.activeElement;
  }
  return el;
}

function isInsideOpenModal(el) {
  let cur = el;
  while (cur) {
    if (cur.nodeType === 1) {
      const tag = cur.tagName;
      if (
        (tag === 'DIALOG' && cur.open) ||
        (tag === 'YUKILOG-MODAL' && cur.hasAttribute('open') && cur.layer === 'dialog')
      ) {
        return true;
      }
    }
    if (cur.parentNode) {
      cur = cur.parentNode;
    } else if (cur.host) {
      cur = cur.host;
    } else {
      break;
    }
  }
  return false;
}

export class YukilogTooltip extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #target = null;
  #lastTopNode = null;
  #lastText = '';
  #usingPopover = false;
  #rafId = 0;

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div class="tip-bubble is-top" id="tip-bubble" role="tooltip" aria-hidden="true">
        <span class="tip-text" id="tip-text"></span>
        <span class="tip-arrow" aria-hidden="true"></span>
      </div>
    `;
  }

  onConnect() {
    const captureOpts = { capture: true, signal: this.signal };
    const passiveCapture = { capture: true, passive: true, signal: this.signal };

    // 关键：W3C Shadow DOM 规范会在同一 ShadowRoot 内移动时因 target === relatedTarget 吞掉 pointerover/pointerout；
    // 必须监听无 relatedTarget 的 pointermove（配合 composedPath + 顶节点缓存）才能穿透全站多层 Shadow DOM！
    const handlePointer = (e) => {
      if (e.pointerType === 'touch') return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const topNode = path[0] || null;
      if (topNode && topNode === this.#lastTopNode) {
        if (this.#target && !this.#target.isConnected) {
          this.#lastTopNode = null;
          this.hide();
        }
        return;
      }
      this.#lastTopNode = topNode;
      const trigger = findTipTriggerFromPath(path);
      if (trigger) {
        const text = (trigger.getAttribute('data-tip') || '').trim();
        if (trigger !== this.#target || text !== this.#lastText) {
          this.showFor(trigger);
        }
      } else if (this.#target) {
        this.hide();
      }
    };

    window.addEventListener('pointermove', handlePointer, passiveCapture);
    window.addEventListener('pointerover', handlePointer, passiveCapture);

    const clearAll = () => {
      this.#lastTopNode = null;
      this.hide();
    };

    document.documentElement.addEventListener('pointerleave', clearAll, { signal: this.signal });
    window.addEventListener('blur', clearAll, { signal: this.signal });
    document.addEventListener('pointerdown', () => this.hide(), captureOpts);

    const syncKeyboardFocus = () => {
      const active = deepActiveElement();
      const trigger = active && active.matches?.(':focus-visible') ? findTipTriggerFromElement(active) : null;
      if (trigger) this.showFor(trigger);
      else if (this.#target) this.hide();
    };

    document.addEventListener('focusin', syncKeyboardFocus, captureOpts);
    document.addEventListener('focusout', () => this.hide(), captureOpts);
    window.addEventListener(
      'keyup',
      (e) => {
        if (e.key === 'Escape') {
          clearAll();
          return;
        }
        if (e.key === 'Tab' || e.key.startsWith('Arrow')) {
          syncKeyboardFocus();
        }
      },
      { signal: this.signal },
    );

    window.addEventListener('scroll', clearAll, passiveCapture);
    window.addEventListener('resize', clearAll, { passive: true, signal: this.signal });
  }

  onDisconnect() {
    cancelAnimationFrame(this.#rafId);
    this.#lastTopNode = null;
    this.hide();
  }

  showFor(target) {
    const text = (target?.getAttribute('data-tip') || '').trim();
    if (!text) {
      this.hide();
      return;
    }
    const bubble = this.$('#tip-bubble');
    const textEl = this.$('#tip-text');
    if (!bubble || !textEl) return;

    this.#target = target;
    this.#lastText = text;
    textEl.textContent = text;
    bubble.setAttribute('aria-hidden', 'false');

    const needTopLayer = isInsideOpenModal(target) && typeof bubble.showPopover === 'function';
    if (needTopLayer) {
      if (!bubble.hasAttribute('popover')) bubble.setAttribute('popover', 'manual');
      try {
        if (!this.#usingPopover) {
          bubble.showPopover();
          this.#usingPopover = true;
        }
      } catch {
        this.#usingPopover = false;
      }
    } else if (this.#usingPopover) {
      try {
        bubble.hidePopover();
      } catch {
        /* 忽略已关闭状态 */
      }
      bubble.removeAttribute('popover');
      this.#usingPopover = false;
    }

    cancelAnimationFrame(this.#rafId);
    this.#position(target, bubble);
    bubble.classList.add('is-open');
    // 下一帧再校一次（防止目标卡片 hover 位移刚启动时出现 1~2px 偏移）
    this.#rafId = requestAnimationFrame(() => {
      if (this.#target === target && target.isConnected) {
        this.#position(target, bubble);
      } else if (this.#target === target) {
        this.hide();
      }
    });
  }

  #position(target, bubble) {
    const rect = target.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      this.hide();
      return;
    }

    const bw = bubble.offsetWidth;
    const bh = bubble.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const preferBottom = target.getAttribute('data-tip-pos') === 'bottom';
    let place = preferBottom ? 'bottom' : 'top';
    let y = place === 'top' ? rect.top - bh - GAP : rect.bottom + GAP;

    if (place === 'top' && y < EDGE_MARGIN && rect.bottom + GAP + bh + EDGE_MARGIN <= vh) {
      place = 'bottom';
      y = rect.bottom + GAP;
    } else if (place === 'bottom' && y + bh > vh - EDGE_MARGIN && rect.top - GAP - bh >= EDGE_MARGIN) {
      place = 'top';
      y = rect.top - bh - GAP;
    }
    y = Math.min(Math.max(y, EDGE_MARGIN), Math.max(EDGE_MARGIN, vh - bh - EDGE_MARGIN));

    const cx = rect.left + rect.width / 2;
    const align = target.getAttribute('data-tip-align');
    let rawX = cx - bw / 2;
    if (align === 'start') rawX = rect.left;
    else if (align === 'end') rawX = rect.right - bw;
    const x = Math.min(Math.max(rawX, EDGE_MARGIN), Math.max(EDGE_MARGIN, vw - bw - EDGE_MARGIN));
    const arrowX = Math.min(Math.max(cx - x, 14), Math.max(14, bw - 14));

    bubble.classList.toggle('is-top', place === 'top');
    bubble.classList.toggle('is-bottom', place === 'bottom');
    bubble.style.left = `${Math.round(x)}px`;
    bubble.style.top = `${Math.round(y)}px`;
    bubble.style.setProperty('--tip-arrow-x', `${Math.round(arrowX)}px`);
  }

  hide() {
    cancelAnimationFrame(this.#rafId);
    this.#target = null;
    this.#lastText = '';
    const bubble = this.$('#tip-bubble');
    if (!bubble) return;
    bubble.classList.remove('is-open');
    bubble.setAttribute('aria-hidden', 'true');
    if (this.#usingPopover) {
      try {
        bubble.hidePopover();
      } catch {
        /* 忽略 */
      }
      bubble.removeAttribute('popover');
      this.#usingPopover = false;
    }
  }
}

defineElement('yukilog-tooltip', YukilogTooltip);

function mountTooltipHost() {
  if (typeof document === 'undefined') return;
  if (document.querySelector('yukilog-tooltip')) return;
  const host = document.createElement('yukilog-tooltip');
  document.body.append(host);
}

if (typeof document !== 'undefined') {
  if (document.body) mountTooltipHost();
  else document.addEventListener('DOMContentLoaded', mountTooltipHost, { once: true });
}
