/**
 * 评论审核页：所属文章/动态解析与左侧目标索引栏渲染模块。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { dynamicSharePath } from '../../../shared/core/yukilog-share.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { adminStore } from '../../state/store.js';

export function tsOf(val) {
  if (!val) return 0;
  const t = Date.parse(val);
  return Number.isNaN(t) ? 0 : t;
}

export function cleanSnippet(raw, maxLen = 34) {
  return String(raw || '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, COMMON_COPY.mediaToken.imagePlaceholder)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function buildCommentLookups() {
  return {
    artMap: new Map(adminStore.articles.map((a) => [a.id, a])),
    dynMap: new Map(adminStore.dynamics.map((d) => [d.id, d])),
    cmMap: new Map(adminStore.comments.map((c) => [c.id, c])),
  };
}

export function resolveCommentTarget(item, artMap, dynMap) {
  const c = ADMIN_COPY.comments;
  if (item.article_id) {
    const art = artMap.get(item.article_id);
    const publishedHref =
      art?.status === 'published' && art.slug
        ? `/articles/${encodeURIComponent(art.slug)}`
        : '';
    return {
      key: `article:${item.article_id}`,
      kind: 'article',
      label: art ? art.title : c.deletedTarget,
      publicHref: publishedHref ? `${publishedHref}#comments` : '',
      commentHref: publishedHref ? `${publishedHref}#comment-${encodeURIComponent(item.id)}` : '',
    };
  }
  if (item.dynamic_id) {
    const dyn = dynMap.get(item.dynamic_id);
    const publishedHref = dyn?.status === 'published' ? dynamicSharePath(dyn) : '';
    return {
      key: `dynamic:${item.dynamic_id}`,
      kind: 'dynamic',
      label: dyn ? (cleanSnippet(dyn.content_markdown) || c.tagDynamic) : c.deletedTarget,
      publicHref: publishedHref,
      commentHref: publishedHref ? `${publishedHref}#comment-${encodeURIComponent(item.id)}` : '',
    };
  }
  return {
    key: 'unknown',
    kind: 'dynamic',
    label: c.deletedTarget,
    publicHref: '',
    commentHref: '',
  };
}

export function resolveReplyContext(item, cmMap) {
  if (!item.parent_id && !item.reply_to_comment_id) {
    return { replyToName: '', parentAuthor: '', parentExcerpt: '' };
  }
  const fallbackTarget =
    (item.reply_to_comment_id && cmMap.get(item.reply_to_comment_id)) ||
    (item.parent_id && cmMap.get(item.parent_id)) ||
    null;
  const replyToName = item.reply_to_name || item.parent_author || fallbackTarget?.display_name || '';
  const parentAuthor = item.parent_author || replyToName;
  const parentExcerpt =
    item.parent_excerpt ||
    (fallbackTarget
      ? cleanSnippet(fallbackTarget.content, 120) || COMMON_COPY.mediaToken.imagePlaceholder
      : '');
  return { replyToName, parentAuthor, parentExcerpt };
}

export function renderTargetsSidebar({ host, countBadge, targetKey, onSelectTarget }) {
  if (!host) return;

  const c = ADMIN_COPY.comments;
  const { artMap, dynMap } = buildCommentLookups();
  const groups = new Map();

  for (const item of adminStore.comments) {
    const t = resolveCommentTarget(item, artMap, dynMap);
    let g = groups.get(t.key);
    if (!g) {
      g = { ...t, count: 0, pending: 0, latestAt: 0 };
      groups.set(t.key, g);
    }
    g.count += 1;
    if (item.status === 'pending') g.pending += 1;
    g.latestAt = Math.max(g.latestAt, tsOf(item.created_at));
  }

  const sortedTargets = [...groups.values()].sort(
    (a, b) => b.pending - a.pending || b.latestAt - a.latestAt,
  );

  if (countBadge) countBadge.textContent = String(sortedTargets.length);

  if (!sortedTargets.length) {
    renderInto(host, html`<div class="targets-empty">${c.targetsEmpty}</div>`);
    return;
  }

  renderInto(
    host,
    html`
      <div class="target-items">
        <button
          class="target-item ${!targetKey ? 'is-active' : ''}"
          type="button"
          data-target-key=""
        >
          <span class="target-name">${c.targetsAll}</span>
          <span class="target-counts">
            <span class="t-count">${adminStore.comments.length}</span>
          </span>
        </button>

        ${sortedTargets.map((t) => {
          const isActive = targetKey === t.key;
          return html`
            <div class="target-row ${isActive ? 'is-active' : ''}">
              <button
                class="target-item-main"
                type="button"
                data-target-key="${t.key}"
              >
                <yukilog-badge
                  size="xs"
                  tone="${t.kind === 'article' ? 'primary' : 'secondary'}"
                  variant="${isActive && t.kind === 'article' ? 'solid' : 'soft'}"
                >${t.kind === 'article' ? c.tagArticle : c.tagDynamic}</yukilog-badge>
                <span class="target-name">${t.label}</span>
                <span class="target-counts">
                  ${t.pending
                    ? html`<yukilog-badge size="xs" tone="warn" variant="solid">${t.pending}</yukilog-badge>`
                    : ''}
                  <span class="t-count">${t.count}</span>
                </span>
              </button>
              ${t.publicHref
                ? html`<a
                    class="target-jump"
                    href="${t.publicHref}"
                    target="_blank"
                    rel="noopener"
                    data-tip="${c.goPublicComments}"
                    aria-label="${c.goPublicComments}"
                  ><yukilog-icon name="arrow-up-right" size="13"></yukilog-icon></a>`
                : ''}
            </div>
          `;
        })}
      </div>
    `,
  );

  for (const btn of host.querySelectorAll('[data-target-key]')) {
    btn.addEventListener('click', () => onSelectTarget?.(btn.dataset.targetKey || ''));
  }
}
