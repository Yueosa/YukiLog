/**
 * 文章编辑工作台：预览刊头同步与文章语法/结构实时检查控制器（preview-sync.js）。
 * - 负责同步 <yuki-editor slot="preview-masthead"> 封面、标题与导语并触发预览重排；
 * - 负责防抖调用 adminApi.inspectMarkup 检查文章语法错误与警告，同步底栏诊断计数与元信息面板检查列表。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { adminApi } from '../../api/client.js';
import { checkFrontMatter, checkRenderedArticle } from '../../state/article-checks.js';
import { adminStore } from '../../state/store.js';

export function createPreviewSyncController({
  root,
  getYukiEditor,
  getDraft,
  isMounted,
  isConnected,
  isImmersive,
  onIndicatorSync,
}) {
  let checkTimer = 0;
  let checkAbort = null;
  let checkSource = null;
  let checkIssues = [];
  let checkState = 'pending';

  function syncPreviewMasthead() {
    const host = root.$('#preview-masthead');
    if (!host) return;
    const draft = getDraft();
    const cover = draft.cover_media_id
      ? adminStore.media.find((m) => m.id === draft.cover_media_id)
      : null;
    const coverUrl = cover ? cover.card_url || cover.url || '' : '';
    const title = draft.title.trim();
    const summary = draft.summary.trim();

    if (!coverUrl && !title && !summary) {
      host.replaceChildren();
      getYukiEditor()?.relayoutPreview?.();
      return;
    }

    renderInto(
      host,
      html`
        ${coverUrl
          ? html`
              <div class="preview-cover-wrap">
                <yukilog-cover
                  adaptive
                  max-height="340px"
                  src="${coverUrl}"
                  alt="${title || ADMIN_COPY.articles.fieldCover}"
                  seed="${draft.slug || 'preview'}"
                ></yukilog-cover>
              </div>
            `
          : ''}
        ${title ? html`<h1 class="preview-title">${title}</h1>` : ''}
        ${summary ? html`<p class="preview-lead">${summary}</p>` : ''}
      `,
    );
    getYukiEditor()?.relayoutPreview?.();
  }

  function renderChecks() {
    const errors = checkIssues.filter((issue) => issue.severity === 'error').length;
    const warnings = checkIssues.length - errors;

    const ye = getYukiEditor();
    if (ye) {
      ye.diagnostics = { state: checkState, errors, warnings };
    }
    onIndicatorSync?.();

    const host = root.$('#article-checks');
    if (!host) return;
    const c = ADMIN_COPY.articles;
    const scrollBox = isImmersive() ? root.$('#meta-drawer-body') : root.$('.meta-panel');
    const previousScroll = scrollBox?.scrollTop || 0;

    renderInto(
      host,
      html`
        <yukilog-section-head compact heading="${c.checksTitle}">
          <yukilog-badge
            slot="actions"
            tone="${errors ? 'danger' : warnings ? 'warn' : checkState === 'ready' ? 'success' : 'default'}"
          >${c.checksSummary(errors, warnings)}</yukilog-badge>
        </yukilog-section-head>
        <p class="check-hint">${c.checksHint}</p>
        <p class="check-status" role="status">${
          checkState === 'pending'
            ? c.checksPending
            : checkState === 'failed'
              ? c.checksFailed
              : !checkIssues.length
                ? c.checksClean
                : ''
        }</p>
        ${checkState === 'failed'
          ? html`<yukilog-button size="sm" tone="ghost" data-check-retry>${c.checksRetry}</yukilog-button>`
          : ''}
        <ul class="check-list">
          ${checkIssues.map((issue) => {
            const message = c.checkMessages[issue.code];
            return html`<li class="check-item" data-severity="${issue.severity}" data-check-line="${issue.line}">
              <div class="check-location">
                <yukilog-badge tone="${issue.severity === 'error' ? 'danger' : 'warn'}">${
                  issue.severity === 'error' ? c.checksError : c.checksWarn
                }</yukilog-badge>
                <yukilog-button size="sm" tone="ghost" data-check-line="${issue.line}">${c.checksLine(issue.line)}</yukilog-button>
              </div>
              <span>${typeof message === 'function' ? message(issue.detail) : message}</span>
            </li>`;
          })}
        </ul>
      `,
    );

    if (scrollBox) scrollBox.scrollTop = previousScroll;
  }

  function scheduleChecks(force = false) {
    if (!isMounted()) return;
    const source = getDraft().body_markdown;
    if (!force && source === checkSource) return;
    checkSource = source;
    clearTimeout(checkTimer);
    checkAbort?.abort();
    const controller = new AbortController();
    checkAbort = controller;
    checkIssues = checkFrontMatter(source);
    checkState = source.trim() ? 'pending' : 'ready';
    renderChecks();
    if (!source.trim()) return;
    checkTimer = setTimeout(async () => {
      try {
        const rendered = await adminApi.inspectMarkup(source, controller.signal);
        if (controller.signal.aborted || !isConnected() || getDraft().body_markdown !== source) {
          return;
        }
        checkIssues = [...checkFrontMatter(source), ...checkRenderedArticle(source, rendered)];
        checkState = 'ready';
      } catch {
        if (controller.signal.aborted || !isConnected()) return;
        checkState = 'failed';
      }
      renderChecks();
    }, 600);
  }

  function reset() {
    clearTimeout(checkTimer);
    checkTimer = 0;
    checkAbort?.abort();
    checkAbort = null;
    checkSource = null;
    checkIssues = [];
    checkState = 'pending';
  }

  return {
    getErrorCount: () => checkIssues.filter((i) => i.severity === 'error').length,
    getWarningCount: () => checkIssues.filter((i) => i.severity !== 'error').length,
    syncPreviewMasthead,
    scheduleChecks,
    renderChecks,
    reset,
    dispose() {
      clearTimeout(checkTimer);
      checkTimer = 0;
      checkAbort?.abort();
      checkAbort = null;
      checkSource = null;
    },
  };
}
