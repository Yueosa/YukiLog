/**
 * 动态编辑工作台：原位实时预览与写作/预览模式切换控制器（DynamicPreviewController）。
 * - 负责防抖预渲染、AbortController 防乱序请求复用、心情标签与配图九宫格预览（含全屏灯箱）；
 * - 在写作态与预览态切换时精确保存并恢复编辑器滚动位置与光标焦点。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { openImageViewer } from '../../../shared/ui/image-viewer.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

export function createDynamicPreviewController({ root, getDraft, isMounted, isConnected }) {
  let mode = 'write'; // 'write' | 'preview'
  let previewHtml = '';
  let cachedSource = null;
  let timer = 0;
  let abort = null;
  let inflight = null;
  let savedEditorScrollTop = null;

  function syncModeView() {
    const seg = root.$('[data-role="mode"]');
    if (seg && seg.value !== mode) seg.value = mode;
    root.$('#editor-pane')?.classList.toggle('is-hidden', mode !== 'write');
    root.$('#preview-pane')?.classList.toggle('is-hidden', mode !== 'preview');
  }

  function renderCard() {
    const draft = getDraft();
    const moodHost = root.$('#preview-mood');
    if (moodHost) {
      moodHost.textContent = draft.mood.trim();
      moodHost.classList.toggle('is-hidden', !draft.mood.trim());
    }

    const prose = root.$('#preview-prose');
    if (prose) prose.contentHtml = previewHtml;

    const mediaHost = root.$('#preview-media');
    if (!mediaHost) return;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const items = draft.media_ids.map((id) => mediaMap.get(id)).filter(Boolean);
    if (!items.length) {
      mediaHost.replaceChildren();
      return;
    }
    const gallery = items.map((m) => ({ src: m.url, alt: m.original_name || '' }));
    renderInto(
      mediaHost,
      html`
        <div class="preview-media-grid count-${Math.min(items.length, 3)}">
          ${items.map(
            (m, idx) => html`
              <button
                class="preview-img-btn"
                type="button"
                data-prev-zoom="${idx}"
                aria-label="${COMMON_COPY.picker.previewLargeAria}"
              >
                <img src="${m.card_url || m.url}" alt="${m.original_name || ''}">
              </button>
            `,
          )}
        </div>
      `,
    );
    for (const btn of mediaHost.querySelectorAll('[data-prev-zoom]')) {
      btn.addEventListener('click', () => openImageViewer(gallery, Number(btn.dataset.prevZoom) || 0));
    }
  }

  async function fetchForSource(source, { background = false } = {}) {
    if (!source.trim()) {
      cachedSource = source;
      previewHtml = '';
      renderCard();
      return;
    }
    if (cachedSource === source) {
      if (!background) renderCard();
      return;
    }
    if (inflight?.source === source) {
      try {
        await inflight.promise;
        if (!background && isConnected() && getDraft().content_markdown === source) {
          renderCard();
        }
      } catch (error) {
        if (!background && error?.name !== 'AbortError' && isConnected()) {
          toast.error(error?.message || ADMIN_COPY.dynamics.previewFailed);
        }
      }
      return;
    }

    abort?.abort();
    const controller = new AbortController();
    abort = controller;
    const promise = adminApi.previewMarkup(source, controller.signal);
    const entry = { source, promise };
    inflight = entry;
    try {
      const res = await promise;
      if (inflight === entry) inflight = null;
      if (controller.signal.aborted || !isConnected() || getDraft().content_markdown !== source) return;
      cachedSource = source;
      previewHtml = res.html || '';
      renderCard();
    } catch (error) {
      if (inflight === entry) inflight = null;
      if (controller.signal.aborted || error?.name === 'AbortError' || !isConnected()) return;
      if (!background) toast.error(error?.message || ADMIN_COPY.dynamics.previewFailed);
    }
  }

  async function loadImmediate() {
    clearTimeout(timer);
    timer = 0;
    await fetchForSource(getDraft().content_markdown, { background: false });
  }

  function schedulePreload(delayMs = 750) {
    clearTimeout(timer);
    timer = 0;
    if (!isMounted() || !isConnected()) return;
    const source = getDraft().content_markdown;
    if (inflight && inflight.source !== source) {
      abort?.abort();
      abort = null;
      inflight = null;
    }
    if (source === cachedSource || inflight?.source === source) return;
    if (!source.trim()) {
      cachedSource = source;
      previewHtml = '';
      renderCard();
      return;
    }
    timer = setTimeout(() => {
      timer = 0;
      if (!isConnected()) return;
      void fetchForSource(getDraft().content_markdown, { background: true });
    }, delayMs);
  }

  function setMode(nextMode, { focusEditor = false } = {}) {
    const target = nextMode === 'preview' ? 'preview' : 'write';
    if (target === mode) return;
    if (target === 'preview') {
      savedEditorScrollTop = root.$('yukilog-editor')?.getScrollTop?.() ?? null;
      mode = 'preview';
      syncModeView();
      renderCard();
      if (cachedSource !== getDraft().content_markdown) {
        void loadImmediate();
      }
      return;
    }
    const savedTop = savedEditorScrollTop;
    mode = 'write';
    syncModeView();
    const ed = root.$('yukilog-editor');
    if (Number.isFinite(savedTop)) ed?.setScrollTop?.(savedTop);
    if (focusEditor) ed?.focus?.({ preventScroll: true });
    if (Number.isFinite(savedTop)) {
      requestAnimationFrame(() => {
        if (mode !== 'write') return;
        ed?.setScrollTop?.(savedTop);
        if (focusEditor) ed?.focus?.({ preventScroll: true });
      });
    }
  }

  function resetToWrite() {
    mode = 'write';
    cancel({ resetCache: true });
  }

  function cancel({ resetCache = false } = {}) {
    clearTimeout(timer);
    timer = 0;
    abort?.abort();
    abort = null;
    inflight = null;
    if (resetCache) {
      previewHtml = '';
      cachedSource = null;
      savedEditorScrollTop = null;
    }
  }

  return {
    get mode() {
      return mode;
    },
    setMode,
    resetToWrite,
    syncModeView,
    renderCard,
    schedulePreload,
    loadImmediate,
    cancel,
  };
}
