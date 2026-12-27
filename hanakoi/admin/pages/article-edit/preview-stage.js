/**
 * 文章编辑页预览舞台控制器（目录 + Tufte 挂边旁注 + Top-Layer 多级旁注浮卡栈）：
 * - 直接操作宿主 <yukilog-admin-article-edit> Shadow DOM，不另起子 ShadowRoot；
 * - 监听预览滚动框真实可用宽度，自动在「三栏（左目录 + 中正文 + 右旁注）」「双栏（折叠目录 + 右旁注 / 左目录 + 正文）」「单栏（折叠目录 + 文末旁注）」间切换，永不横向溢出；
 * - 目录跳转与旁注交互全程在预览容器内完成，绝不修改或污染地址栏 URL hash。
 */

import { adoptKatexStyleSheet } from '../../../shared/components/prose.js';
import { openImageViewer } from '../../../shared/components/image-viewer.js';
import { loadStyleSheet } from '../../../shared/core/element.js';
import { html, rawHtml, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { enhanceProse } from '../../../shared/lianmarkup/prose-enhance.js';

export const previewStageSheet = await loadStyleSheet(
  new URL('./preview-stage.css', import.meta.url),
);

const THREE_COL_MIN_WIDTH = 1060;
const TOC_ONLY_MIN_WIDTH = 840;
const NOTES_RAIL_MIN_WIDTH = 820;

function buildTocItems(headings) {
  let h2Counter = 0;
  return (headings || []).map((h) => ({
    ...h,
    no: h.level === 2 ? String(++h2Counter).padStart(2, '0') : '',
  }));
}

function groupNotes(notes) {
  const ordered = [...(notes || [])].sort((a, b) =>
    String(a.anchor || '').localeCompare(String(b.anchor || ''), undefined, { numeric: true }),
  );
  const map = new Map();
  for (const note of ordered) {
    const rootKey = String(note.anchor || '').split('.')[0];
    const list = map.get(rootKey) || [];
    list.push(note);
    map.set(rootKey, list);
  }
  return [...map.entries()];
}

function noteDisplayLabel(anchor) {
  const raw = String(anchor || '').replace(/^note-/, '');
  return raw.includes('.') ? raw : raw.padStart(2, '0');
}

export class ArticlePreviewStageController {
  #getRoot;
  #getPane;
  #getProse;
  #onUserScroll;

  #tocItems = [];
  #notes = [];
  #noteMap = new Map();
  #activeHeading = '';
  #readPct = 0;
  #lastPaneWidth = 0;

  #notePopOrigin = null;
  #notePopPaneScroll = 0;
  #notePopWinScroll = 0;

  #scrollFrame = 0;
  #hostSignal = null;
  #renderAbort = null;
  #proseAbort = null;
  #paneResizeObserver = null;
  #articleResizeObserver = null;

  constructor({ getRoot, getPane, getProse, onUserScroll }) {
    this.#getRoot = getRoot;
    this.#getPane = getPane;
    this.#getProse = getProse;
    this.#onUserScroll = onUserScroll;
  }

  connect(signal) {
    this.#hostSignal = signal;
    const opts = { signal };
    const passiveOpts = { passive: true, signal };

    const pane = this.#getPane();
    pane?.addEventListener('scroll', this.#onScroll, passiveOpts);
    window.addEventListener('scroll', this.#onScroll, passiveOpts);

    if (pane && typeof ResizeObserver === 'function') {
      this.#paneResizeObserver = new ResizeObserver(() => {
        const w = pane.clientWidth;
        if (w <= 0) return;
        const widthChanged = Math.abs(w - this.#lastPaneWidth) >= 2;
        this.#lastPaneWidth = w;
        if (widthChanged) {
          this.#syncGridMode();
          this.#getProse()?.relayout?.();
        }
        this.relayoutSidenotes();
        this.#updateScrollState();
      });
      this.#paneResizeObserver.observe(pane);
    }

    const prose = this.#getProse();
    prose?.addEventListener(
      'note-click',
      (e) => {
        this.openPopover(e.detail?.anchor, e.detail?.rect, 0);
      },
      opts,
    );

    document.addEventListener(
      'click',
      (e) => {
        const stack = this.#getRoot()?.querySelector('#preview-note-pop-stack');
        if (!stack || stack.childElementCount === 0) return;
        const path = e.composedPath?.() || [];
        if (path.includes(stack)) return;
        const hitNoteref = path.some(
          (el) => el instanceof Element && el.classList?.contains('lm-noteref'),
        );
        if (!hitNoteref) this.closeFrom(0);
      },
      opts,
    );
  }

  disconnect() {
    cancelAnimationFrame(this.#scrollFrame);
    this.#scrollFrame = 0;
    this.#renderAbort?.abort();
    this.#renderAbort = null;
    this.#proseAbort?.abort();
    this.#proseAbort = null;
    this.#paneResizeObserver?.disconnect();
    this.#paneResizeObserver = null;
    this.#articleResizeObserver?.disconnect();
    this.#articleResizeObserver = null;
    this.closeFrom(0);
    this.#noteMap.clear();
    this.#hostSignal = null;
  }

  reset() {
    this.closeFrom(0);
    this.#renderAbort?.abort();
    this.#renderAbort = null;
    this.#proseAbort?.abort();
    this.#proseAbort = null;
    this.#articleResizeObserver?.disconnect();
    this.#articleResizeObserver = null;
    this.#tocItems = [];
    this.#notes = [];
    this.#noteMap.clear();
    this.#activeHeading = '';
    this.#readPct = 0;
    this.#renderAll();
    this.#syncGridMode();
  }

  setData({ headings = [], notes = [] } = {}) {
    this.closeFrom(0);
    this.#tocItems = buildTocItems(headings);
    this.#notes = Array.isArray(notes) ? notes : [];
    this.#noteMap = new Map(this.#notes.map((n) => [n.anchor, n]));
    this.#activeHeading = '';
    this.#readPct = 0;
    this.#renderAll();
    this.#syncGridMode();
  }

  syncLayoutNow() {
    const pane = this.#getPane();
    if (!pane || pane.clientWidth <= 0) return;
    this.#lastPaneWidth = pane.clientWidth || 0;
    this.#syncGridMode();
    this.#getProse()?.relayout?.();
    this.relayoutSidenotes();
  }

  updateScrollStateNow() {
    this.#updateScrollState();
  }

  onModeChange(isPreview) {
    if (!isPreview) {
      this.closeFrom(0);
      return;
    }
    this.syncLayoutNow();
    this.#updateScrollState();
  }

  hasOpenPopover() {
    const stack = this.#getRoot()?.querySelector('#preview-note-pop-stack');
    return Boolean(stack && stack.childElementCount > 0);
  }

  closeTopPopover() {
    const stack = this.#getRoot()?.querySelector('#preview-note-pop-stack');
    if (!stack || stack.childElementCount === 0) return false;
    this.closeFrom(stack.childElementCount - 1);
    return true;
  }

  closeFrom(level) {
    const stack = this.#getRoot()?.querySelector('#preview-note-pop-stack');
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

  onProseReady() {
    this.#proseAbort?.abort();
    this.#proseAbort = new AbortController();
    const signal = this.#proseAbort.signal;

    const root = this.#getRoot();
    const aside = root?.querySelector('#preview-notes');
    const prose = this.#getProse();
    if (!prose?.root) return;

    if (aside && this.#notes.length) {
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
    }

    this.#syncGridMode();
    this.relayoutSidenotes();
    this.#updateScrollState();

    this.#articleResizeObserver?.disconnect();
    if (typeof ResizeObserver === 'function') {
      this.#articleResizeObserver = new ResizeObserver(() => {
        this.relayoutSidenotes();
        this.#updateScrollState();
      });
      const artEl = prose.root.querySelector('article');
      if (artEl) this.#articleResizeObserver.observe(artEl);
    }

    for (const img of prose.root.querySelectorAll('img')) {
      if (!img.complete) {
        img.addEventListener(
          'load',
          () => {
            this.relayoutSidenotes();
            this.#updateScrollState();
          },
          { once: true, signal },
        );
      }
    }
  }

  #getAvailableWidth() {
    const pane = this.#getPane();
    if (!pane || pane.clientWidth <= 0) return 0;
    const style = getComputedStyle(pane);
    const padL = parseFloat(style.paddingLeft) || 0;
    const padR = parseFloat(style.paddingRight) || 0;
    return Math.max(0, pane.clientWidth - padL - padR);
  }

  #syncGridMode() {
    const stage = this.#getRoot()?.querySelector('#preview-stage');
    if (!stage) return;
    const hasToc = this.#tocItems.length > 1;
    const hasNotes = this.#notes.length > 0;
    const availW = this.#getAvailableWidth();

    let showTocRail = false;
    let showNotesRail = false;
    if (hasToc && hasNotes) {
      if (availW >= THREE_COL_MIN_WIDTH) {
        showTocRail = true;
        showNotesRail = true;
      } else if (availW >= NOTES_RAIL_MIN_WIDTH) {
        showNotesRail = true;
      }
    } else if (hasToc) {
      showTocRail = availW >= TOC_ONLY_MIN_WIDTH;
    } else if (hasNotes) {
      showNotesRail = availW >= NOTES_RAIL_MIN_WIDTH;
    }

    stage.classList.toggle('has-toc-rail', showTocRail);
    stage.classList.toggle('has-notes-rail', showNotesRail);
  }

  #renderAll() {
    this.#renderAbort?.abort();
    this.#renderAbort = new AbortController();
    const signal = this.#renderAbort.signal;

    const root = this.#getRoot();
    if (!root) return;
    const c = ADMIN_COPY.articles;

    const hasToc = this.#tocItems.length > 1;
    const tocRail = root.querySelector('#preview-toc-rail');
    const tocInline = root.querySelector('#preview-toc-inline');

    const renderTocButtons = () =>
      this.#tocItems.map(
        (h) => html`
          <button
            type="button"
            class="preview-toc-item level-${h.level} ${this.#activeHeading === h.id ? 'is-active' : ''}"
            data-target="${h.id}"
          >
            ${h.no ? html`<span class="no">${h.no}</span>` : ''}
            <span>${h.text}</span>
          </button>
        `,
      );

    if (tocRail) {
      if (hasToc) {
        renderInto(
          tocRail,
          html`
            <p class="preview-rail-kicker">${c.previewTocTitle}</p>
            <nav class="preview-toc-nav" aria-label="${c.previewTocTitle}">
              <span class="preview-toc-progress" aria-hidden="true"></span>
              ${renderTocButtons()}
            </nav>
            <p class="preview-toc-foot">${c.previewTocReadLabel} <b>${this.#readPct}%</b></p>
          `,
        );
      } else {
        tocRail.replaceChildren();
      }
    }

    if (tocInline) {
      if (hasToc) {
        renderInto(
          tocInline,
          html`
            <details class="preview-toc-inline">
              <summary>
                <span>${c.previewTocSummary(this.#tocItems.length)}</span>
                <span class="preview-toc-inline-pct">${c.previewTocReadLabel} <b>${this.#readPct}%</b></span>
              </summary>
              <nav class="preview-toc-inline-list" aria-label="${c.previewTocTitle}">
                ${renderTocButtons()}
              </nav>
            </details>
          `,
        );
      } else {
        tocInline.replaceChildren();
      }
    }

    for (const btn of root.querySelectorAll('.preview-toc-item')) {
      btn.addEventListener(
        'click',
        () => {
          this.#scrollToHeading(btn.dataset.target);
          const details = root.querySelector('.preview-toc-inline');
          if (details?.open) details.open = false;
        },
        { signal },
      );
    }

    const aside = root.querySelector('#preview-notes');
    if (aside) {
      const groups = groupNotes(this.#notes);
      if (groups.length) {
        renderInto(
          aside,
          html`
            <p class="preview-rail-kicker">${c.previewNotesTitle}</p>
            ${groups.map(
              ([rootAnchor, items]) => html`
                <div class="lm-note-group" data-anchor="${rootAnchor}">
                  ${items.map((note) => {
                    const raw = String(note.anchor || '').replace(/^note-/, '');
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
          `,
        );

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

        if (aside.querySelector('.lm-math')) {
          void adoptKatexStyleSheet(root).catch(() => {});
        }
        void enhanceProse(aside, {
          vendorBase: '/static/vendor',
          signal,
          buildStrips: false,
          frameMedia: false,
          bindWheel: false,
        }).then(() => this.relayoutSidenotes());
      } else {
        aside.style.minHeight = '';
        aside.classList.remove('is-railed');
        aside.replaceChildren();
      }
    }
  }

  #scrollToHeading(id) {
    if (!id) return;
    const prose = this.#getProse();
    const target = prose?.root?.getElementById(id);
    if (!target) return;
    this.#onUserScroll?.();
    const pane = this.#getPane();
    if (pane && pane.scrollHeight > pane.clientHeight + 2) {
      const paneRect = pane.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const nextTop = Math.max(0, pane.scrollTop + (targetRect.top - paneRect.top) - 20);
      pane.scrollTo({ top: nextTop, behavior: 'smooth' });
    } else {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  relayoutSidenotes() {
    const root = this.#getRoot();
    const stage = root?.querySelector('#preview-stage');
    const aside = root?.querySelector('#preview-notes');
    const prose = this.#getProse();
    if (!stage || !aside || !prose?.root || !this.#notes.length) {
      if (aside) {
        aside.style.minHeight = '';
        aside.classList.remove('is-railed');
      }
      return;
    }

    const railed = stage.classList.contains('has-notes-rail');
    aside.classList.toggle('is-railed', railed);
    const groups = [...aside.querySelectorAll('.lm-note-group')];

    if (!railed) {
      for (const g of groups) g.style.top = '';
      aside.style.minHeight = '';
      return;
    }

    const asideTop = aside.getBoundingClientRect().top;
    let prevBottom = -Infinity;
    for (const group of groups) {
      const refId = (group.dataset.anchor || '').replace(/^note-/, 'noteref-');
      const ref = refId ? prose.root.getElementById(refId) : null;
      if (!ref) continue;
      const visible = ref.getClientRects().length > 0;
      let top = visible
        ? Math.max(0, ref.getBoundingClientRect().top - asideTop - 3)
        : Math.max(0, prevBottom + 12);
      top = Math.max(top, prevBottom + 12);
      group.style.top = `${top}px`;
      prevBottom = top + group.offsetHeight;
    }

    aside.style.minHeight = Number.isFinite(prevBottom) ? `${Math.max(0, Math.ceil(prevBottom))}px` : '';
  }

  #onScroll = () => {
    if (this.#scrollFrame) return;
    this.#scrollFrame = requestAnimationFrame(() => {
      this.#scrollFrame = 0;
      this.#updateScrollState();
    });
  };

  #updateScrollState() {
    const root = this.#getRoot();
    const pane = this.#getPane();
    if (
      !root ||
      !pane ||
      pane.classList.contains('is-hidden') ||
      pane.classList.contains('pane-inactive')
    ) {
      return;
    }

    const stack = root.querySelector('#preview-note-pop-stack');
    if (stack && stack.childElementCount > 0) {
      const paneMoved = Math.abs(pane.scrollTop - this.#notePopPaneScroll) > 48;
      const winMoved = Math.abs(window.scrollY - this.#notePopWinScroll) > 48;
      if (paneMoved || winMoved) this.closeFrom(0);
    }

    if (this.#tocItems.length <= 1) return;

    const internalScroll = pane.scrollHeight > pane.clientHeight + 2;
    let pct = 0;
    if (internalScroll) {
      const max = pane.scrollHeight - pane.clientHeight;
      pct = max > 0 ? Math.min(100, Math.max(0, Math.round((pane.scrollTop / max) * 100))) : 0;
    } else {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      pct = max > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / max) * 100))) : 0;
    }

    const prose = this.#getProse();
    const threshold = internalScroll ? pane.getBoundingClientRect().top + 56 : 136;
    let current = '';
    if (prose?.root) {
      for (const item of this.#tocItems) {
        const el = prose.root.getElementById(item.id);
        if (el && el.getBoundingClientRect().top <= threshold) {
          current = item.id;
        }
      }
      if (!current && this.#tocItems.length) {
        current = this.#tocItems[0].id;
      }
    }

    if (current && current !== this.#activeHeading) {
      this.#activeHeading = current;
      for (const btn of root.querySelectorAll('.preview-toc-item')) {
        btn.classList.toggle('is-active', btn.dataset.target === current);
      }
    }

    if (pct !== this.#readPct) {
      this.#readPct = pct;
      const track = root.querySelector('.preview-toc-progress');
      if (track) track.style.transform = `scaleY(${pct / 100})`;
      for (const el of root.querySelectorAll('.preview-toc-foot b, .preview-toc-inline-pct b')) {
        el.textContent = `${pct}%`;
      }
    }
  }

  openPopover(anchor, originRect, level = 0) {
    const root = this.#getRoot();
    const pane = this.#getPane();
    const note = this.#noteMap.get(anchor);
    const stack = root?.querySelector('#preview-note-pop-stack');
    if (!note || !stack) return;

    if (level === 0 && originRect) {
      this.#notePopOrigin = originRect;
      this.#notePopPaneScroll = pane?.scrollTop || 0;
      this.#notePopWinScroll = window.scrollY;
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
            aria-label="${ADMIN_COPY.articles.previewCloseNoteAria(label)}"
          >
            <yukilog-icon name="close" size="13"></yukilog-icon>
          </yukilog-button>
        </header>
        <div class="sn-body">${rawHtml(note.html)}</div>
      `,
    );

    card.querySelector('.note-pop-close')?.addEventListener('click', (e) => {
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
        signal: this.#hostSignal || undefined,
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
