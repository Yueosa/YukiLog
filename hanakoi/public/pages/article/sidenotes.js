/**
 * 文章详情旁注控制器：直接操作宿主 <yukilog-page-article> Shadow DOM（不另起子 ShadowRoot）。
 * - 统一管理宽屏右侧 Tufte 正文同行挂边旁注 / 窄屏文末旁注（#post-notes）与双向悬停高亮；
 * - 统一管理原生 Top-Layer 多级叠层旁注卡栈（#note-pop-stack），含 enhanceProse + adoptKatexStyleSheet
 *   行内公式/剧透增强与隐形测量零跳动坐标重排；
 * - 绝不写入或污染地址栏 URL hash。
 */

import { adoptKatexStyleSheet } from '../../../shared/components/prose.js';
import { enhanceProse } from '../../../shared/lianmarkup/prose-enhance.js';
import { openImageViewer } from '../../../shared/components/image-viewer.js';
import { loadStyleSheet } from '../../../shared/core/element.js';
import { html, rawHtml, renderInto } from '../../../shared/core/html.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';

const RAIL_QUERY = '(min-width: 1340px)';
export const sidenotesSheet = await loadStyleSheet(new URL('./sidenotes.css', import.meta.url));

function groupNotes(notes) {
  const ordered = [...(notes || [])].sort((a, b) =>
    a.anchor.localeCompare(b.anchor, undefined, { numeric: true }),
  );
  const map = new Map();
  for (const note of ordered) {
    const rootKey = note.anchor.split('.')[0];
    const list = map.get(rootKey) || [];
    list.push(note);
    map.set(rootKey, list);
  }
  return [...map.entries()];
}

function noteDisplayLabel(anchor) {
  const raw = anchor.replace(/^note-/, '');
  return raw.includes('.') ? raw : raw.padStart(2, '0');
}

/** 渲染右侧挂边 / 文末旁注栏。 */
export function renderSidenotesRail(notes) {
  const noteGroups = groupNotes(notes || []);
  if (!noteGroups.length) return '';
  const c = PUBLIC_COPY.articles;
  return html`
    <aside class="post-notes" id="post-notes" aria-label="${c.notesTitle}">
      <p class="rail-kicker">${c.notesTitle}</p>
      ${noteGroups.map(
        ([rootAnchor, items]) => html`
          <div class="lm-note-group" data-anchor="${rootAnchor}">
            ${items.map((note) => {
              const raw = note.anchor.replace(/^note-/, '');
              const depth = Math.min(3, raw.split('.').length - 1);
              return html`
                <div class="post-note" data-note-id="${note.anchor}" data-depth="${depth}">
                  <span class="sn-no">${noteDisplayLabel(note.anchor)}</span>
                  <span class="sn-body">${rawHtml(note.html)}</span>
                </div>
              `;
            })}
          </div>
        `,
      )}
    </aside>
  `;
}

/** 渲染多级弹出旁注卡栈容器。 */
export function renderNotePopStack() {
  return html`
    <div class="note-pop-stack" id="note-pop-stack" popover="manual" aria-label="${PUBLIC_COPY.articles.notesTitle}"></div>
  `;
}

export class ArticleSidenotesController {
  #getRoot;
  #getProse;

  #noteMap = new Map();
  #notePopOrigin = null;
  #notePopScrollY = 0;
  #resizeObserver = null;
  #railMedia = null;
  #signal = null;

  constructor({ getRoot, getProse }) {
    this.#getRoot = getRoot;
    this.#getProse = getProse;
  }

  connect(signal) {
    this.#signal = signal;
    this.#railMedia = window.matchMedia(RAIL_QUERY);
    this.#railMedia.addEventListener('change', () => this.relayout(), { signal });

    document.addEventListener(
      'click',
      (e) => {
        const pop = this.#getRoot()?.querySelector('#note-pop-stack');
        if (!pop || pop.childElementCount === 0) return;
        const path = e.composedPath?.() || [];
        if (path.includes(pop)) return;
        const hitNoteref = path.some(
          (el) => el instanceof Element && el.classList?.contains('lm-noteref'),
        );
        if (!hitNoteref) this.closeFrom(0);
      },
      { signal },
    );
  }

  disconnect() {
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#noteMap.clear();
    this.#signal = null;
  }

  setNotes(notes) {
    this.closeFrom(0);
    this.#noteMap = new Map((notes || []).map((n) => [n.anchor, n]));
  }

  hasOpenPopover() {
    const stack = this.#getRoot()?.querySelector('#note-pop-stack');
    return Boolean(stack && stack.childElementCount > 0);
  }

  closeTopPopover() {
    const stack = this.#getRoot()?.querySelector('#note-pop-stack');
    if (!stack || stack.childElementCount === 0) return false;
    this.closeFrom(stack.childElementCount - 1);
    return true;
  }

  closeFrom(level) {
    const stack = this.#getRoot()?.querySelector('#note-pop-stack');
    if (!stack) return;
    while (stack.children.length > level) {
      stack.lastElementChild?.remove();
    }
    if (stack.children.length === 0 && stack.matches?.(':popover-open')) {
      try {
        stack.hidePopover();
      } catch {
        // 静默兼容
      }
    }
  }

  onScroll() {
    const stack = this.#getRoot()?.querySelector('#note-pop-stack');
    if (stack && stack.childElementCount > 0 && Math.abs(window.scrollY - this.#notePopScrollY) > 48) {
      this.closeFrom(0);
    }
  }

  relayout() {
    const root = this.#getRoot();
    const aside = root?.querySelector('#post-notes');
    const prose = this.#getProse();
    if (!aside || !prose?.root) return;

    const groups = [...aside.querySelectorAll('.lm-note-group')];
    const wide = Boolean(this.#railMedia?.matches);
    aside.classList.toggle('is-railed', wide);
    const articleEl = prose.root.querySelector('article');

    if (!wide) {
      for (const g of groups) g.style.top = '';
      if (articleEl) articleEl.style.minHeight = '';
      return;
    }

    const asideTop = aside.getBoundingClientRect().top;
    let prevBottom = -Infinity;
    for (const group of groups) {
      const refId = (group.dataset.anchor || '').replace(/^note-/, 'noteref-');
      const ref = refId ? prose.root.getElementById(refId) : null;
      if (!ref) continue;
      let top = ref.getBoundingClientRect().top - asideTop - 3;
      top = Math.max(top, prevBottom + 12);
      group.style.top = `${top}px`;
      prevBottom = top + group.offsetHeight;
    }

    if (articleEl && Number.isFinite(prevBottom)) {
      const needed = Math.max(
        0,
        Math.ceil(asideTop + prevBottom - articleEl.getBoundingClientRect().top),
      );
      articleEl.style.minHeight = `${needed}px`;
    }
  }

  bindRendered(signal) {
    const root = this.#getRoot();
    const prose = this.#getProse();
    if (!root) return;

    prose?.addEventListener(
      'note-click',
      (e) => {
        this.openPopover(e.detail.anchor, e.detail.rect, 0);
      },
      { signal },
    );

    const asideNotes = root.querySelector('#post-notes');
    if (asideNotes) {
      if (asideNotes.querySelector('.lm-math')) {
        void adoptKatexStyleSheet(root).catch(() => {});
      }
      void enhanceProse(asideNotes, {
        vendorBase: '/static/vendor',
        signal,
        buildStrips: false,
        frameMedia: false,
        bindWheel: false,
      }).then(() => this.relayout());
    }
  }

  bindProseReady(signal) {
    const root = this.#getRoot();
    const aside = root?.querySelector('#post-notes');
    const prose = this.#getProse();
    if (!prose?.root) return;

    if (aside) {
      const allNotes = [...aside.querySelectorAll('.post-note')];
      const noteById = new Map(allNotes.map((n) => [n.dataset.noteId, n]));
      const refLinks = [
        ...prose.root.querySelectorAll('.lm-noteref a'),
        ...aside.querySelectorAll('.lm-noteref a'),
      ];

      for (const refLink of refLinks) {
        const anchor = refLink.getAttribute('href')?.replace(/^#/, '') || '';
        const targetNote = noteById.get(anchor);
        if (!targetNote) continue;
        const hostNote = refLink.closest('.post-note');

        refLink.addEventListener(
          'mouseenter',
          () => {
            targetNote.classList.add('is-hl');
            for (const other of allNotes) {
              if (other !== targetNote && other !== hostNote) other.classList.add('is-dim');
              else other.classList.remove('is-dim');
            }
          },
          { signal },
        );
        refLink.addEventListener(
          'mouseleave',
          () => {
            targetNote.classList.remove('is-hl');
            for (const other of allNotes) other.classList.remove('is-dim');
          },
          { signal },
        );
        targetNote.addEventListener('mouseenter', () => refLink.classList.add('hl'), { signal });
        targetNote.addEventListener('mouseleave', () => refLink.classList.remove('hl'), { signal });
      }

      aside.addEventListener(
        'click',
        (e) => {
          const subLink = e.target.closest('.lm-noteref a');
          if (subLink) {
            e.preventDefault();
            e.stopPropagation();
            const anchor = subLink.getAttribute('href')?.replace(/^#/, '') || '';
            this.openPopover(anchor, subLink.getBoundingClientRect(), 0);
            return;
          }
          const img = e.target.closest('img[src]');
          if (img && !e.target.closest('a')) {
            openImageViewer([{ src: img.src, alt: img.alt || '' }], 0);
          }
        },
        { signal },
      );
    }

    this.relayout();

    this.#resizeObserver?.disconnect();
    if (typeof ResizeObserver === 'function') {
      this.#resizeObserver = new ResizeObserver(() => this.relayout());
      const artEl = prose.root.querySelector('article');
      if (artEl) this.#resizeObserver.observe(artEl);
    }
    for (const img of prose.root.querySelectorAll('img')) {
      if (!img.complete) {
        img.addEventListener('load', () => this.relayout(), { once: true, signal });
      }
    }
  }

  openPopover(anchor, originRect, level = 0) {
    const root = this.#getRoot();
    const note = this.#noteMap.get(anchor);
    const stack = root?.querySelector('#note-pop-stack');
    if (!note || !stack) return;

    if (level === 0 && originRect) {
      this.#notePopOrigin = originRect;
      this.#notePopScrollY = window.scrollY;
    }
    this.closeFrom(level);

    const label = noteDisplayLabel(anchor);
    const card = document.createElement('section');
    card.className = 'note-pop-card';
    card.dataset.level = String(level);

    renderInto(
      card,
      html`
        <header class="note-pop-head">
          <span class="sn-no">${label}</span>
          <yukilog-button
            class="note-pop-close"
            tone="ghost"
            size="xs"
            icon
            pill
            aria-label="${PUBLIC_COPY.articles.closeNoteAria(label)}"
          >
            <yukilog-icon name="close" size="13"></yukilog-icon>
          </yukilog-button>
        </header>
        <div class="sn-body">${rawHtml(note.html)}</div>
      `,
    );

    const closeBtn = card.querySelector('.note-pop-close');
    closeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeFrom(level);
    });

    const body = card.querySelector('.sn-body');
    if (body) {
      for (const el of body.querySelectorAll('[id]')) el.removeAttribute('id');
      body.addEventListener('click', (e) => {
        const subLink = e.target.closest('.lm-noteref a');
        if (subLink) {
          e.preventDefault();
          e.stopPropagation();
          const childAnchor = subLink.getAttribute('href')?.replace(/^#/, '') || '';
          this.openPopover(childAnchor, null, level + 1);
          return;
        }
        const img = e.target.closest('img[src]');
        if (img && !e.target.closest('a')) {
          openImageViewer([{ src: img.src, alt: img.alt || '' }], 0);
        }
      });
    }

    stack.append(card);

    const clampPopPosition = () => {
      const rect = this.#notePopOrigin;
      if (!rect || !stack.isConnected) return;
      const w = stack.offsetWidth || 320;
      const h = stack.offsetHeight || 120;
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - w - 12));
      const preferTop = rect.bottom + 8;
      const top =
        preferTop + h <= window.innerHeight - 12
          ? preferTop
          : Math.max(12, Math.min(rect.top - h - 8, window.innerHeight - h - 12));
      stack.style.left = `${left}px`;
      stack.style.top = `${top}px`;
    };

    const needsOpen = typeof stack.showPopover === 'function' && !stack.matches(':popover-open');
    if (needsOpen) {
      stack.style.visibility = 'hidden';
      try {
        stack.showPopover();
      } catch {
        // 已打开时忽略
      }
    }

    clampPopPosition();

    if (body && body.querySelector('.lm-math, .lm-spoiler')) {
      if (body.querySelector('.lm-math')) {
        void adoptKatexStyleSheet(root).catch(() => {});
      }
      void enhanceProse(body, {
        vendorBase: '/static/vendor',
        signal: this.#signal || undefined,
        buildStrips: false,
        frameMedia: false,
        bindWheel: false,
      }).then(() => clampPopPosition());
    }

    if (needsOpen) {
      stack.style.visibility = '';
    }
    if (stack.scrollHeight > stack.clientHeight) {
      stack.scrollTop = stack.scrollHeight;
    }
  }
}
