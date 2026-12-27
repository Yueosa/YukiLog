/**
 * 媒体资产工作台 · 正文外链媒体巡检与「拉取并替换正文」闭环模块：
 * - 扫描文章与动态正文外链引用，按 (kind, id) 合并去重出处并区分图片 / GIF / 视频 / 音频退避预览；
 * - 支持来源与类型筛选、单条拉取入库，以及一键拉取并原子替换所有引用文章/动态正文（接入 holdLocalMutation 自激抑制）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { animateStagger } from '../../../shared/core/motion.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/components/toast.js';
import { openImageViewer } from '../../../shared/components/image-viewer.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import {
  EXT_FILTER_ORDER,
  canFetchExternalKind,
  dedupeUsages,
  detectMediaKindFromUrl,
  isImageLikeKind,
  stripUploadMeta,
} from './helpers.js';

export function syncExtRescanButton(root, loadingExternal) {
  const btn = root.$('#ext-rescan-btn');
  const icon = root.$('#ext-rescan-icon');
  const label = root.$('#ext-rescan-label');
  const c = ADMIN_COPY.media;
  if (btn) btn.toggleAttribute('loading', loadingExternal);
  icon?.classList.toggle('is-hidden', loadingExternal);
  if (label) label.textContent = loadingExternal ? c.extRescanning : c.extRescan;
}

export async function scanExternalMediaRefs() {
  const raw = await adminApi.externalMediaRefs();
  return (raw || []).map((item) => {
    const kind = detectMediaKindFromUrl(item.url);
    const usages = dedupeUsages(item.usages);
    return {
      url: item.url,
      kind,
      usages,
      hasArticle: usages.some((u) => u.kind === 'article'),
      hasDynamic: usages.some((u) => u.kind === 'dynamic'),
      fetchable: canFetchExternalKind(item.url, kind),
    };
  });
}

export async function pullAndReplaceExternal(
  ref,
  { triggerBtn, replacingUrls, onMarkFresh, onReloadExternal },
) {
  if (!ref?.url || replacingUrls.has(ref.url)) return;
  const c = ADMIN_COPY.media;

  replacingUrls.add(ref.url);
  if (triggerBtn) {
    triggerBtn.setAttribute('loading', '');
    triggerBtn.textContent = c.extPullReplacing;
    const siblingFetch = triggerBtn.closest('.ext-ops')?.querySelector('[data-ext-fetch]');
    siblingFetch?.setAttribute('disabled', '');
  }

  const releaseMedia = adminStore.holdLocalMutation('media');
  const releaseArticles = adminStore.holdLocalMutation('articles');
  const releaseDynamics = adminStore.holdLocalMutation('dynamics');

  try {
    const res = await adminApi.fetchMediaUrl(ref.url);
    const media = stripUploadMeta(res);
    const localUrl = media.url || (media.storage_key ? `/media/${media.storage_key}` : '');
    if (!localUrl) throw new Error(c.fetchFailed);

    onMarkFresh(media.id);
    adminStore.addMedia(media, { skipOverview: true });

    let okCount = 0;
    let failCount = 0;

    for (const u of ref.usages || []) {
      if (u.kind === 'article') {
        try {
          const art = await adminApi.getArticle(u.id);
          const body = String(art.body_markdown || '');
          if (body.includes(ref.url)) {
            const nextBody = body.replaceAll(ref.url, localUrl);
            // 严格按后端 ArticleWrite (#[serde(deny_unknown_fields)]) 保留全部元数据字段
            const payload = {
              category_id: art.category_id,
              cover_media_id: art.cover_media_id ?? null,
              series_id: art.series_id ?? null,
              series_order: art.series_order ?? null,
              series_title: art.series_title ?? null,
              title: art.title,
              slug: art.slug,
              summary: art.summary ?? null,
              body_markdown: nextBody,
              allow_comments: Boolean(art.allow_comments),
              tag_ids: Array.isArray(art.tag_ids) ? art.tag_ids : [],
            };
            const saved = await adminApi.updateArticle(u.id, payload);
            adminStore.patchArticle(saved);
            okCount += 1;
          }
        } catch {
          failCount += 1;
        }
      } else if (u.kind === 'dynamic') {
        try {
          const dyn = await adminApi.getDynamic(u.id);
          const content = String(dyn.content_markdown || '');
          if (content.includes(ref.url)) {
            const nextContent = content.replaceAll(ref.url, localUrl);
            const payload = {
              content_markdown: nextContent,
              mood: dyn.mood ?? null,
              allow_comments: Boolean(dyn.allow_comments),
              media_ids: Array.isArray(dyn.media) ? dyn.media.map((m) => m.id) : [],
            };
            const saved = await adminApi.updateDynamic(u.id, payload);
            adminStore.patchDynamic(saved);
            okCount += 1;
          }
        } catch {
          failCount += 1;
        }
      }
    }

    try {
      const refreshedMedia = await adminApi.listMedia();
      adminStore.setMedia(refreshedMedia);
    } catch {
      // 保留已原地加入的媒体项
    }
    void adminStore.refreshOverviewQuiet();

    replacingUrls.delete(ref.url);
    await onReloadExternal();

    if (failCount > 0) {
      toast.info(c.extPullReplacePartial(okCount, failCount));
    } else if (okCount > 0) {
      toast.success(c.extPullReplacedToast(okCount));
    } else {
      toast.success(c.fetchedToast);
    }
  } catch (error) {
    toast.error(error?.message || c.fetchFailed);
  } finally {
    replacingUrls.delete(ref.url);
    releaseDynamics();
    releaseArticles();
    releaseMedia();
    if (triggerBtn?.isConnected) {
      triggerBtn.removeAttribute('loading');
      triggerBtn.textContent = c.extPullReplace;
      const siblingFetch = triggerBtn.closest('.ext-ops')?.querySelector('[data-ext-fetch]');
      siblingFetch?.removeAttribute('disabled');
    }
  }
}

function buildExtFilterOptions(all) {
  const labels = ADMIN_COPY.media.extFilters;
  const counts = {
    all: all.length,
    image: all.filter((r) => isImageLikeKind(r.kind)).length,
    gif: all.filter((r) => r.kind === 'gif').length,
    video: all.filter((r) => r.kind === 'video').length,
    audio: all.filter((r) => r.kind === 'audio').length,
    article: all.filter((r) => r.hasArticle).length,
    dynamic: all.filter((r) => r.hasDynamic).length,
  };
  return EXT_FILTER_ORDER.map((key) => ({
    key,
    label: labels[key] || key,
    count: counts[key] || 0,
  })).filter((opt) => opt.key === 'all' || opt.count > 0);
}

export function renderExternalPane({
  catHost,
  bodyHost,
  footHost,
  loadingExternal,
  externalRefs,
  extFilter,
  extQuery,
  extPage,
  extPageSize,
  replacingUrls,
  direction = 0,
  animate = false,
  onSelectFilter,
  onPageChange,
  onPullReplace,
  onMarkFresh,
}) {
  if (!catHost || !bodyHost || !footHost) {
    return { extFilter, extPage, extTotalPages: 1 };
  }
  const c = ADMIN_COPY.media;

  if (loadingExternal || externalRefs === null) {
    catHost.replaceChildren();
    renderInto(
      bodyHost,
      html`<yukilog-skeleton variant="grid" cols="2" count="4" height="84"></yukilog-skeleton>`,
    );
    footHost.replaceChildren();
    return { extFilter, extPage, extTotalPages: 1 };
  }

  const all = externalRefs;
  if (!all.length) {
    catHost.replaceChildren();
    renderInto(
      bodyHost,
      html`<yukilog-empty variant="surface" text="${c.emptyExternal}"></yukilog-empty>`,
    );
    renderInto(footHost, html`<span class="foot-count">${c.extResultSummary(0, 1, 1)}</span>`);
    return { extFilter, extPage, extTotalPages: 1 };
  }

  const filterOpts = buildExtFilterOptions(all);
  let nextFilter = extFilter;
  let nextPage = extPage;
  if (!filterOpts.some((opt) => opt.key === nextFilter)) {
    nextFilter = 'all';
    nextPage = 1;
  }

  renderInto(
    catHost,
    html`
      <div class="cat-bar" role="group">
        ${filterOpts.map(
          (opt) => html`
            <button
              class="cat-pill ${nextFilter === opt.key ? 'is-active' : ''}"
              type="button"
              data-ext-filter="${opt.key}"
            >
              <span>${opt.label}</span>
              <span class="cat-count">${opt.count}</span>
            </button>
          `,
        )}
      </div>
    `,
  );

  for (const btn of catHost.querySelectorAll('[data-ext-filter]')) {
    btn.addEventListener('click', () => {
      onSelectFilter(btn.dataset.extFilter || 'all');
    });
  }

  const q = extQuery.trim().toLowerCase();
  const filtered = all.filter((ref) => {
    if (nextFilter === 'image' && !isImageLikeKind(ref.kind)) return false;
    if (nextFilter === 'gif' && ref.kind !== 'gif') return false;
    if (nextFilter === 'video' && ref.kind !== 'video') return false;
    if (nextFilter === 'audio' && ref.kind !== 'audio') return false;
    if (nextFilter === 'article' && !ref.hasArticle) return false;
    if (nextFilter === 'dynamic' && !ref.hasDynamic) return false;
    if (q) {
      const hay = `${ref.url} ${ref.usages.map((u) => u.label).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const pageSize = Math.max(1, extPageSize);
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (nextPage > totalPages) nextPage = totalPages;

  if (!total) {
    renderInto(
      bodyHost,
      html`<yukilog-empty variant="surface" text="${c.extEmptyFiltered}"></yukilog-empty>`,
    );
    renderInto(footHost, html`<span class="foot-count">${c.extResultSummary(0, 1, 1)}</span>`);
    return { extFilter: nextFilter, extPage: nextPage, extTotalPages: totalPages };
  }

  const start = (nextPage - 1) * pageSize;
  const pageItems = filtered.slice(start, start + pageSize);
  const refByUrl = new Map(pageItems.map((r) => [r.url, r]));

  // 灯箱画廊收录图片与 GIF 动图，音视频不进图片灯箱
  const imageGallery = [];
  const imageIdxByUrl = new Map();
  for (const r of filtered) {
    if (isImageLikeKind(r.kind)) {
      imageIdxByUrl.set(r.url, imageGallery.length);
      imageGallery.push({ src: r.url, alt: r.url });
    }
  }

  renderInto(
    bodyHost,
    html`
      <div class="ext-grid">
        ${pageItems.map((ref) => {
          const imgIdx = imageIdxByUrl.get(ref.url);
          const isReplacing = replacingUrls.has(ref.url);
          return html`
            <article class="ext-card">
              ${ref.kind === 'audio'
                ? html`<a class="ext-thumb-fallback is-audio" href="${ref.url}" target="_blank" rel="noopener" aria-label="${c.extOpenLink}">
                    <yukilog-icon name="music" size="22"></yukilog-icon>
                    <span>${c.extKindAudio}</span>
                  </a>`
                : ref.kind === 'video'
                  ? html`<a class="ext-thumb-fallback is-video" href="${ref.url}" target="_blank" rel="noopener" aria-label="${c.extOpenLink}">
                      <yukilog-icon name="media" size="22"></yukilog-icon>
                      <span>${c.extKindVideo}</span>
                    </a>`
                  : html`<button class="ext-thumb-btn" type="button" data-ext-zoom="${imgIdx ?? 0}" aria-label="${COMMON_COPY.picker.previewLargeAria}">
                      <img class="ext-thumb" src="${ref.url}" referrerpolicy="no-referrer" alt="" loading="lazy">
                      ${ref.kind === 'gif' ? html`<span class="ext-gif-tag">${c.gifBadge}</span>` : ''}
                    </button>`}

              <div class="ext-info">
                <div class="ext-url-wrap" data-tip="${ref.url}">
                  <a class="ext-url" href="${ref.url}" target="_blank" rel="noopener">${ref.url}</a>
                </div>
                <div class="ext-usages">
                  ${ref.usages.map((u) => {
                    const href = u.kind === 'article' ? `#/articles/${u.id}` : `#/dynamics/${u.id}`;
                    return html`<a class="ext-usage-link is-${u.kind}" href="${href}">
                      ${u.kind === 'article' ? c.refKindArticle : c.refKindDynamic} · ${u.label}
                    </a>`;
                  })}
                </div>
              </div>

              <div class="ext-ops">
                ${ref.fetchable
                  ? html`
                      <yukilog-button
                        size="sm"
                        tone="primary"
                        full
                        data-ext-pull-replace="${ref.url}"
                        ${isReplacing ? 'loading' : ''}
                      >
                        ${isReplacing ? c.extPullReplacing : c.extPullReplace}
                      </yukilog-button>
                      <yukilog-button
                        size="sm"
                        tone="secondary"
                        full
                        data-ext-fetch="${ref.url}"
                        ${isReplacing ? 'disabled' : ''}
                      >
                        ${c.fetchExternalOne}
                      </yukilog-button>
                    `
                  : html`<a class="ext-open-pill" href="${ref.url}" target="_blank" rel="noopener">
                      <span>${c.extOpenLink}</span>
                      <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
                    </a>`}
              </div>
            </article>
          `;
        })}
      </div>
    `,
  );

  renderInto(
    footHost,
    html`
      <span class="foot-count">${c.extResultSummary(total, nextPage, totalPages)}</span>
      ${totalPages > 1
        ? html`<yukilog-pager scope="admin-media-ext" page="${nextPage}" total-pages="${totalPages}"></yukilog-pager>`
        : ''}
      <span class="foot-spacer" aria-hidden="true"></span>
    `,
  );

  // 图片外链加载失败时平滑退避为干净占位，彻底杜绝破图图标
  for (const img of bodyHost.querySelectorAll('img.ext-thumb')) {
    img.addEventListener('error', () => {
      const btn = img.closest('.ext-thumb-btn');
      if (!btn) return;
      btn.classList.add('is-broken');
      renderInto(
        btn,
        html`<span class="kind-fallback is-broken"><yukilog-icon name="globe" size="20"></yukilog-icon><span>${c.extPreviewFallback}</span></span>`,
      );
    });
  }

  for (const btn of bodyHost.querySelectorAll('[data-ext-zoom]')) {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('is-broken')) return;
      openImageViewer(imageGallery, Number(btn.dataset.extZoom) || 0);
    });
  }

  for (const btn of bodyHost.querySelectorAll('[data-ext-pull-replace]')) {
    btn.addEventListener('click', () => {
      const ref = refByUrl.get(btn.dataset.extPullReplace);
      if (ref) onPullReplace(ref, btn);
    });
  }

  for (const btn of bodyHost.querySelectorAll('[data-ext-fetch]')) {
    btn.addEventListener('click', () => {
      const url = btn.dataset.extFetch;
      if (!url) return;
      btn.setAttribute('loading', '');
      void adminStore
        .runQuiet(async () => {
          const res = await adminApi.fetchMediaUrl(url);
          const media = stripUploadMeta(res);
          onMarkFresh(media.id);
          adminStore.addMedia(media);
          try {
            await navigator.clipboard.writeText(media.url);
          } catch {
            // 剪贴板不可用时忽略
          }
        }, c.fetchedExternalCopy)
        .finally(() => btn.removeAttribute('loading'));
    });
  }

  footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
    onPageChange(Number(e.detail?.page) || 1);
  });

  if (animate) {
    animateStagger(bodyHost.querySelectorAll('.ext-card'), { direction, stagger: 20, distance: 12, duration: 240 });
  }

  return { extFilter: nextFilter, extPage: nextPage, extTotalPages: totalPages };
}
