/**
 * 《夜樱 1999 · 星夜尖塔》杀戮尖塔式手牌拖拽 & 贝塞尔瞄准箭头控制器（纯交互模块）。
 *
 * 支持三类自然手势：
 * 1. 单体攻击牌（target === 'enemy'）：拖拽起牌后悬浮在手牌正上方，拉出红色弧形贝塞尔瞄准箭头，
 *    悬停任意存活敌影高亮锁定并实时预览伤害，松手直击该敌影；
 * 2. 自身技能/能力牌（target === 'self'）：卡牌随指针跟手倾斜移动，高亮小恋站位光环，
 *    拖至小恋身上或战场区域松手施放；
 * 3. 全体群攻牌（target === 'all'）：卡牌随指针移动，拖入战场高亮全体敌影，松手横扫；
 * 4. 轻量短按（位移 < 10px）：保持一键秒出牌兼容，不破坏键鼠/移动端快捷操作。
 */

const DRAG_THRESHOLD_PX = 10;
const ENEMY_HIT_PAD = 22;
const HERO_HIT_PAD = 42;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function ensureAimSvgNodes(svg) {
  let pathEl = svg.querySelector('#aim-arrow-path');
  let headEl = svg.querySelector('#aim-arrow-head');
  if (!pathEl) {
    pathEl = document.createElementNS(SVG_NS, 'path');
    pathEl.id = 'aim-arrow-path';
    pathEl.setAttribute('class', 'aim-arrow-glow');
    pathEl.setAttribute('fill', 'none');
    svg.appendChild(pathEl);
  }
  if (!headEl) {
    headEl = document.createElementNS(SVG_NS, 'g');
    headEl.id = 'aim-arrow-head';
    const poly = document.createElementNS(SVG_NS, 'polygon');
    poly.setAttribute('class', 'aim-arrow-tip');
    poly.setAttribute('points', '18,0 -13,-12 -6,0 -13,12');
    headEl.appendChild(poly);
    svg.appendChild(headEl);
  }
  return { pathEl, headEl };
}

export function createSpireDragController({
  getRoot,
  getShell,
  getHandTray,
  canDrag,
  getCardMeta,
  getDamagePreview,
  onPlayCard,
}) {
  let state = null;
  let boundSignal = null;

  function q(sel) {
    return getRoot()?.querySelector(sel) || null;
  }

  function qa(sel) {
    return [...(getRoot()?.querySelectorAll(sel) || [])];
  }

  function hideAimSvg() {
    const svg = q('#aim-arrow-svg');
    if (svg) {
      svg.setAttribute('hidden', '');
      svg.classList.remove('is-visible', 'is-locked');
    }
    const tip = q('#aim-dmg-badge');
    if (tip) {
      tip.hidden = true;
      tip.textContent = '';
    }
  }

  function updateAimSvg(shellRect, ox, oy, tx, ty, locked, previewText) {
    const svg = q('#aim-arrow-svg');
    if (!svg) return;
    svg.removeAttribute('hidden');
    svg.classList.add('is-visible');
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, shellRect.width)} ${Math.max(1, shellRect.height)}`);
    svg.classList.toggle('is-locked', Boolean(locked));

    const dx = tx - ox;
    const dy = ty - oy;
    const dist = Math.hypot(dx, dy);
    const lift = Math.max(90, dist * 0.34);
    const cx = (ox + tx) * 0.5 - dx * 0.08;
    const cy = Math.min(oy, ty) - lift;

    const { pathEl, headEl } = ensureAimSvgNodes(svg);
    pathEl.setAttribute('d', `M ${ox.toFixed(1)} ${oy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`);

    // 箭头末段切线方向 = 终点 - 控制点
    const angleDeg = (Math.atan2(ty - cy, tx - cx) * 180) / Math.PI;
    headEl.setAttribute('transform', `translate(${tx.toFixed(1)} ${ty.toFixed(1)}) rotate(${angleDeg.toFixed(1)})`);

    const badge = q('#aim-dmg-badge');
    if (badge) {
      if (locked && previewText) {
        badge.hidden = false;
        badge.textContent = previewText;
        badge.style.setProperty('--aim-x', `${tx.toFixed(1)}px`);
        badge.style.setProperty('--aim-y', `${Math.max(54, ty - 56).toFixed(1)}px`);
      } else {
        badge.hidden = true;
      }
    }
  }

  function clearDropHighlights() {
    for (const el of qa('.enemy-unit.is-drop-target')) el.classList.remove('is-drop-target');
    q('#hero-drop-zone')?.classList.remove('is-drop-target');
    q('#drag-zone-hint')?.setAttribute('hidden', '');
  }

  function setDragHint(text, ready = false) {
    const el = q('#drag-zone-hint');
    if (!el) return;
    if (!text) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.textContent = text;
    el.classList.toggle('is-ready', Boolean(ready));
  }

  function cleanup() {
    if (!state) return;
    const { cardEl, listeners } = state;
    const shell = getShell();
    shell?.classList.remove('is-dragging-active', 'is-drag-enemy', 'is-drag-self', 'is-drag-all');
    if (cardEl) {
      cardEl.classList.remove('is-grabbed', 'is-aiming', 'is-following', 'is-ready-cast');
      cardEl.style.removeProperty('--drag-x');
      cardEl.style.removeProperty('--drag-y');
      cardEl.style.removeProperty('--drag-tilt');
    }
    clearDropHighlights();
    hideAimSvg();
    for (const [target, type, fn, opts] of listeners) {
      target.removeEventListener(type, fn, opts);
    }
    state = null;
  }

  function hitTestEnemy(clientX, clientY) {
    const enemies = qa('.enemy-unit:not(.is-dead)');
    let best = null;
    let bestDist = Infinity;
    for (const el of enemies) {
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left - ENEMY_HIT_PAD &&
        clientX <= rect.right + ENEMY_HIT_PAD &&
        clientY >= rect.top - ENEMY_HIT_PAD &&
        clientY <= rect.bottom + ENEMY_HIT_PAD
      ) {
        const cx = (rect.left + rect.right) * 0.5;
        const cy = (rect.top + rect.bottom) * 0.5;
        const d = Math.hypot(clientX - cx, clientY - cy);
        if (d < bestDist) {
          bestDist = d;
          best = el;
        }
      }
    }
    return best;
  }

  function isOverHero(clientX, clientY) {
    const hero = q('#hero-drop-zone');
    if (!hero) return false;
    const rect = hero.getBoundingClientRect();
    return (
      clientX >= rect.left - HERO_HIT_PAD &&
      clientX <= rect.right + HERO_HIT_PAD &&
      clientY >= rect.top - HERO_HIT_PAD &&
      clientY <= rect.bottom + HERO_HIT_PAD
    );
  }

  function handlePointerMove(ev) {
    if (!state || ev.pointerId !== state.pointerId) return;
    const dx = ev.clientX - state.startX;
    const dy = ev.clientY - state.startY;

    if (!state.started) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      state.started = true;
      const shell = getShell();
      shell?.classList.add('is-dragging-active', `is-drag-${state.meta.target}`);
      state.cardEl.classList.add('is-grabbed', state.meta.target === 'enemy' ? 'is-aiming' : 'is-following');
    }

    ev.preventDefault();
    const shell = getShell();
    if (!shell) return;
    const shellRect = shell.getBoundingClientRect();
    const px = ev.clientX - shellRect.left;
    const py = ev.clientY - shellRect.top;
    const playLineY = shellRect.height - Math.min(188, shellRect.height * 0.25);

    clearDropHighlights();

    if (state.meta.target === 'enemy') {
      const cardRect = state.cardEl.getBoundingClientRect();
      const ox = (cardRect.left + cardRect.right) * 0.5 - shellRect.left;
      const oy = cardRect.top - shellRect.top + 22;

      const enemyEl = hitTestEnemy(ev.clientX, ev.clientY);
      state.hoveredEnemyUid = enemyEl ? enemyEl.dataset.enemyUid || null : null;

      if (enemyEl && state.hoveredEnemyUid) {
        enemyEl.classList.add('is-drop-target');
        const spriteEl = enemyEl.querySelector('.enemy-sprite-box') || enemyEl;
        const sRect = spriteEl.getBoundingClientRect();
        const tx = (sRect.left + sRect.right) * 0.5 - shellRect.left;
        const ty = (sRect.top + sRect.bottom) * 0.5 - shellRect.top;
        const preview = getDamagePreview?.(state.handIdx, state.hoveredEnemyUid) || '';
        updateAimSvg(shellRect, ox, oy, tx, ty, true, preview);
        setDragHint(state.meta.readyHint, true);
      } else {
        updateAimSvg(shellRect, ox, oy, px, py, false, '');
        setDragHint(state.meta.hint, false);
      }
      return;
    }

    // 自身牌 / 全体群攻牌：实体卡牌流畅跟随指针移动
    const tilt = clamp(dx * 0.045, -14, 14);
    state.cardEl.style.setProperty('--drag-x', `${dx.toFixed(1)}px`);
    state.cardEl.style.setProperty('--drag-y', `${dy.toFixed(1)}px`);
    state.cardEl.style.setProperty('--drag-tilt', `${tilt.toFixed(1)}deg`);

    const overZone = py < playLineY;
    if (state.meta.target === 'self') {
      const overHero = isOverHero(ev.clientX, ev.clientY);
      state.readyToCast = overHero || overZone;
      state.cardEl.classList.toggle('is-ready-cast', state.readyToCast);
      if (state.readyToCast) {
        q('#hero-drop-zone')?.classList.add('is-drop-target');
        setDragHint(state.meta.readyHint, true);
      } else {
        setDragHint(state.meta.hint, false);
      }
    } else {
      state.readyToCast = overZone;
      state.cardEl.classList.toggle('is-ready-cast', state.readyToCast);
      if (state.readyToCast) {
        for (const el of qa('.enemy-unit:not(.is-dead)')) el.classList.add('is-drop-target');
        setDragHint(state.meta.readyHint, true);
      } else {
        setDragHint(state.meta.hint, false);
      }
    }
  }

  function handlePointerUp(ev) {
    if (!state || ev.pointerId !== state.pointerId) return;
    const { handIdx, started, meta, hoveredEnemyUid, readyToCast } = state;
    cleanup();

    if (!started) {
      // 短按兼容：直接出牌（对当前主目标或自身）
      onPlayCard(handIdx, null);
      return;
    }

    if (meta.target === 'enemy') {
      if (hoveredEnemyUid) onPlayCard(handIdx, hoveredEnemyUid);
    } else if (readyToCast) {
      onPlayCard(handIdx, null);
    }
  }

  function handleContextCancel(ev) {
    if (!state?.started) return;
    ev.preventDefault();
    cleanup();
  }

  function handleKeyCancel(ev) {
    if (ev.key === 'Escape' && state?.started) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      cleanup();
    }
  }

  function handlePointerDown(ev) {
    if (ev.button !== 0 || state || !canDrag()) return;
    const cardEl = ev.target?.closest?.('.card-item[data-hand-idx]');
    if (!cardEl || cardEl.classList.contains('is-unplayable')) return;
    const handIdx = Number(cardEl.dataset.handIdx);
    const meta = getCardMeta(handIdx);
    if (!meta) return;

    const listeners = [
      [window, 'pointermove', handlePointerMove, { passive: false }],
      [window, 'pointerup', handlePointerUp, false],
      [window, 'pointercancel', cleanup, false],
      [window, 'contextmenu', handleContextCancel, false],
      [window, 'keydown', handleKeyCancel, true],
    ];
    for (const [target, type, fn, opts] of listeners) {
      target.addEventListener(type, fn, opts);
    }

    state = {
      handIdx,
      cardEl,
      meta,
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      started: false,
      hoveredEnemyUid: null,
      readyToCast: false,
      listeners,
    };
  }

  return {
    attach(signal) {
      boundSignal = signal;
      const tray = getHandTray();
      tray?.addEventListener('pointerdown', handlePointerDown, { signal: boundSignal });
    },
    cancel: cleanup,
    destroy: cleanup,
  };
}
