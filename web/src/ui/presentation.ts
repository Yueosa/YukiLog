import { cardWheel } from './cards.js';

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function enhancePresentation(root: ParentNode, groupImages = false): void {
  for (const grid of root.querySelectorAll<HTMLElement>('.lm-cols-grid:not([data-grid-ready])')) {
    grid.dataset.gridReady = 'true';
    const rows = [...grid.querySelectorAll(':scope > .lm-cols-row')];
    const columns = rows[0]?.childElementCount;
    if (!columns) continue;
    grid.style.gridTemplateColumns = `repeat(${columns}, minmax(11rem, 1fr))`;
    const previous: HTMLElement[] = [];
    rows.forEach((row, y) => {
      [...row.children].forEach((element, x) => {
        const cell = element as HTMLElement;
        if (!cell.childElementCount && !cell.textContent?.trim() && previous[x]) {
          previous[x].style.gridRowEnd = String(y + 2);
          cell.remove();
          return;
        }
        cell.style.gridRow = String(y + 1);
        cell.style.gridColumn = String(x + 1);
        cell.classList.toggle('grid-inner-top', y > 0);
        cell.classList.toggle('grid-inner-left', x > 0);
        previous[x] = cell;
      });
    });
  }
  for (const cell of root.querySelectorAll<HTMLElement>('.lm-col:not([data-cell-ready])')) {
    cell.dataset.cellReady = 'true';
    const contents = document.createElement('div');
    contents.className = 'lm-col-body';
    const title = cell.querySelector(':scope > .lm-col-title');
    for (const node of [...cell.childNodes]) {
      if (node !== title) contents.append(node);
    }
    cell.append(contents);
  }
  for (const table of root.querySelectorAll('table')) {
    if (table.parentElement?.classList.contains('lm-table-scroll')) continue;
    const wrapper = document.createElement('div');
    wrapper.className = 'lm-table-scroll';
    table.before(wrapper);
    wrapper.append(table);
  }

  const scopes = new Map<ParentNode, Map<string, HTMLElement[]>>();
  for (const item of root.querySelectorAll<HTMLElement>('img[data-group], audio[data-group], video[data-group]')) {
    if (item.closest('.lm-media-frame, .imgstrip')) continue;
    const name = item.dataset.group;
    if (!name) continue;
    const scope = item.closest('.lm-card, .lm-col, .post-note') ?? root;
    const groups = scopes.get(scope) ?? new Map<string, HTMLElement[]>();
    const items = groups.get(name) ?? [];
    items.push(item);
    groups.set(name, items);
    scopes.set(scope, groups);
  }
  for (const groups of scopes.values()) {
    for (const items of groups.values()) {
      if (items.length > 1 && (groupImages || items.some(item => item.tagName !== 'IMG'))) {
        installPlayerGroup(items);
      }
    }
  }
}

export function frameStandaloneMedia(root: ParentNode): void {
  for (const item of root.querySelectorAll<HTMLElement>('img, audio, video')) {
    if (!item.closest('.imgstrip, .lm-media-frame')) frameMedia(item);
  }
}

function frameMedia(item: HTMLElement): HTMLElement {
  const frame = document.createElement('span');
  frame.className = 'lm-media-frame';
  const width = item.dataset.width ?? '';
  if (/^\d+(?:\.\d+)?(?:%|px|rem|em|vw)$/.test(width)) {
    frame.classList.add('has-media-width');
    frame.style.width = width;
  }
  item.before(frame);
  frame.append(item);
  const description = item.getAttribute(item.tagName === 'IMG' ? 'alt' : 'aria-label');
  if (description?.trim()) {
    const caption = document.createElement('span');
    caption.className = 'lm-media-caption';
    caption.textContent = description;
    frame.append(caption);
  }
  return frame;
}

function installPlayerGroup(items: HTMLElement[]): void {
  const group = document.createElement('div');
  group.className = 'lm-player-group';
  const parents = new Set(items.map(item => item.closest('p')));
  (items[0].closest('p') ?? items[0]).after(group);
  const frames = items.map(frameMedia);
  const stage = document.createElement('div');
  stage.className = 'lm-player-stage';
  stage.append(...frames);
  const number = document.createElement('output');
  number.className = 'lm-player-count';
  let index = 0;
  let animations: Animation[] = [];
  function select(direction: number): void {
    animations.forEach(animation => animation.cancel());
    animations = [];
    const old = index;
    const oldMedia = items[old];
    if (direction && oldMedia instanceof HTMLMediaElement) oldMedia.pause();
    index = (index + direction + items.length) % items.length;
    const animated = direction !== 0 && !reducedMotion();
    frames.forEach((frame, position) => {
      frame.hidden = position !== index && !(position === old && animated);
      frame.inert = position !== index;
    });
    number.textContent = `${index + 1} / ${items.length}`;
    if (!animated) return;
    const timing = { duration:260, easing:'cubic-bezier(.2,.7,.2,1)' };
    const outgoing = frames[old].animate([
      { transform:'translateX(0)', opacity:1 },
      { transform:`translateX(${-direction * 25}%)`, opacity:0 },
    ], timing);
    outgoing.onfinish = () => { frames[old].hidden = true; };
    const incoming = frames[index].animate([
      { transform:`translateX(${direction * 25}%)`, opacity:0 },
      { transform:'translateX(0)', opacity:1 },
    ], timing);
    animations = [outgoing, incoming];
  }
  function button(direction: number): HTMLButtonElement {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = direction < 0 ? 'lm-player-arrow prev' : 'lm-player-arrow next';
    control.textContent = direction < 0 ? '‹' : '›';
    control.setAttribute('aria-label', direction < 0 ? '上一项' : '下一项');
    control.onclick = () => select(direction);
    return control;
  }
  group.append(stage, button(-1), button(1), number);
  select(0);
  for (const p of parents) {
    if (p && !p.textContent?.trim() && !p.childElementCount) p.remove();
  }
}

export function bindArticleNavigation(article: HTMLElement, signal?: AbortSignal): void {
  article.addEventListener('wheel', event => {
    if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.shiftKey ||
        !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const direction = Math.sign(event.deltaY);
    for (let node = event.target as HTMLElement | null; node && node !== article; node = node.parentElement) {
      const pageCard = cardWheel.get(node);
      if (pageCard?.(direction)) {
        event.preventDefault();
        return;
      }
      if (!node.matches('pre,.lm-cols,.lm-table-scroll,.lm-math') ||
          !['auto', 'scroll'].includes(getComputedStyle(node).overflowX)) continue;
      const limit = node.scrollWidth - node.clientWidth;
      if (limit < 1 || (direction > 0 ? node.scrollLeft >= limit - 1 : node.scrollLeft <= 0)) continue;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientWidth : 1;
      node.scrollLeft += event.deltaY * unit;
      event.preventDefault();
      return;
    }
  }, { passive:false, signal });

  const pop = document.createElement('div');
  pop.className = 'lm-note-stack';
  pop.setAttribute('popover', 'auto');
  pop.setAttribute('aria-label', '旁注');
  article.append(pop);
  signal?.addEventListener('abort', () => pop.remove(), { once:true });
  pop.addEventListener('beforetoggle', event => {
    if ((event as ToggleEvent).newState === 'closed') pop.replaceChildren();
  });
  function closeFrom(depth: number): void {
    while (pop.children.length > depth) pop.lastElementChild?.remove();
    if (!depth) pop.hidePopover();
  }
  let origin: DOMRect;
  function showNote(note: HTMLElement, depth: number): void {
    closeFrom(depth);
    const card = document.createElement('section');
    card.className = 'note-pop lm-note-card';
    const title = document.createElement('header');
    title.textContent = note.id.slice('note-'.length);
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', '关闭此旁注');
    close.onclick = () => closeFrom(depth);
    title.append(close);
    const body = note.querySelector('.sn-body, .post-note-body')?.cloneNode(true) as HTMLElement | undefined;
    if (!body) return;
    body.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    card.append(title, body);
    pop.append(card);
    if (!pop.matches(':popover-open')) pop.showPopover();
    pop.style.left = `${Math.max(12, Math.min(origin.left, innerWidth - pop.offsetWidth - 12))}px`;
    pop.style.top = `${Math.max(12, Math.min(origin.bottom + 8, innerHeight - pop.offsetHeight - 12))}px`;
    pop.scrollTop = pop.scrollHeight;
  }
  article.addEventListener('click', event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    let anchor = link.hash.slice(1);
    try { anchor = decodeURIComponent(anchor); } catch { /* leave malformed escapes literal */ }
    if (!anchor) return;
    const target = article.querySelector<HTMLElement>(`#${CSS.escape(anchor)}`);
    if (!target) return;
    if (link.closest('.lm-noteref') && target.classList.contains('post-note')) {
      event.preventDefault();
      event.stopPropagation();
      const card = link.closest('.lm-note-card');
      if (!card) origin = link.getBoundingClientRect();
      showNote(target, card ? [...pop.children].indexOf(card) + 1 : 0);
    } else if (link.closest('.prose')) {
      event.preventDefault();
      target.scrollIntoView({ behavior:reducedMotion() ? 'instant' : 'smooth', block:'start' });
      if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    }
  }, { capture:true, signal });
  window.addEventListener('scroll', () => pop.hidePopover(), { passive:true, signal });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && pop.matches(':popover-open') && pop.children.length > 1) {
      event.preventDefault();
      closeFrom(pop.children.length - 1);
    }
  }, { signal });
}
