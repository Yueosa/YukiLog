/**
 * 文章详情页连载系列卡片（.series-box）与左下角系列选集浮窗（.episodes-dock）渲染模块。
 * - 直接操作宿主 <yukilog-page-article> Shadow DOM，配合同系列连读翻篇（armBookFlip）与章节分组折叠。
 */

import { paletteFor } from '../../../shared/ui/cover.js';
import { html, renderInto } from '../../../shared/core/html.js';
import { armBookFlip } from '../../../shared/core/motion.js';
import { navigatePath } from '../../../shared/core/router.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';

/** 渲染文末连载系列沉浸卡片。 */
export function renderSeriesBox(art, currentPos) {
  if (!art?.series) return '';
  const c = PUBLIC_COPY.articles;
  const progressPct =
    currentPos && art.series.total
      ? Math.min(100, Math.max(4, Math.round((currentPos / art.series.total) * 100)))
      : 0;
  return html`
    <section class="series-box">
      <a class="series-box-head" href="/series/${encodeURIComponent(art.series.slug)}" data-spa>
        <span
          class="series-box-bg"
          ${art.series.coverUrl
            ? html`data-bg-src="${art.series.coverUrl}"`
            : html`style="${`background:${paletteFor(art.series.slug)}`}"`}
          aria-hidden="true"
        ></span>
        ${art.series.coverUrl
          ? html`<img class="series-box-thumb" src="${art.series.coverUrl}" alt="${art.series.name}" loading="lazy">`
          : html`<span class="series-box-thumb-fallback" style="${`background:${paletteFor(art.series.slug)}`}">${art.series.name.slice(0, 1)}</span>`}
        <div class="series-box-info">
          <div class="series-box-kicker-row">
            <span class="series-box-kicker">SERIES</span>
            <span class="series-box-pos">${c.seriesPosition(currentPos, art.series.total)}</span>
          </div>
          <span class="series-box-name">${art.series.name}</span>
        </div>
        <span class="series-box-all">${c.episodesTitle} ↗</span>
      </a>
      ${progressPct
        ? html`<div class="series-box-progress"><div class="series-box-progress-fill" style="${`width:${progressPct}%`}"></div></div>`
        : ''}
      <div class="series-box-nav">
        ${art.series.prev
          ? html`<a class="series-box-item prev" data-book-dir="-1" href="/articles/${encodeURIComponent(art.series.prev.slug)}" data-spa><span class="series-box-item-kicker">← ${c.seriesPrev}</span><span class="series-box-item-title">${art.series.prev.seriesTitle || art.series.prev.title}</span></a>`
          : html`<div class="series-box-item is-empty"><span class="series-box-item-kicker">← ${c.seriesPrev}</span><span class="series-box-item-title">${c.seriesStartEmpty}</span></div>`}
        ${art.series.next
          ? html`<a class="series-box-item next" data-book-dir="1" href="/articles/${encodeURIComponent(art.series.next.slug)}" data-spa><span class="series-box-item-kicker">${c.seriesNext} →</span><span class="series-box-item-title">${art.series.next.seriesTitle || art.series.next.title}</span></a>`
          : html`<div class="series-box-item is-empty next"><span class="series-box-item-kicker">${c.seriesNext} →</span><span class="series-box-item-title">${c.seriesEndEmpty}</span></div>`}
      </div>
    </section>
  `;
}

/** 渲染左下角系列章节选集浮窗。 */
export function renderEpisodesDock(article, currentPos) {
  if (!article?.series) return '';
  const c = PUBLIC_COPY.articles;
  return html`
    <div class="episodes-dock" id="episodes-dock">
      <div class="episodes-popover" id="episodes-popover" role="dialog" aria-label="${c.episodesTitle}">
        <div class="episodes-head">
          <h3>${article.series.name}</h3>
          <span class="episodes-fab-pos">${currentPos ? `${currentPos}/` : ''}${article.series.total}</span>
        </div>
        <div class="episodes-list" id="episodes-list"></div>
        <div class="episodes-foot">
          <a class="episodes-all-link" href="/series/${encodeURIComponent(article.series.slug)}" data-spa>${c.seriesViewAll} →</a>
        </div>
      </div>
      <button
        type="button"
        class="episodes-fab"
        id="episodes-fab"
        data-tip="${article.series.name}"
        aria-label="${c.episodesTitle}"
      >
        <yukilog-icon name="series" size="17"></yukilog-icon>
        <span class="episodes-fab-text">${c.episodesButton}</span>
        <span class="episodes-fab-pos">${currentPos ? `${currentPos}/` : ''}${article.series.total}</span>
      </button>
    </div>
  `;
}

/** 渲染选集浮窗内的章节目录列表并绑定连读切章导航。 */
export function renderEpisodesListInto(host, article, chapters, { onNavigate } = {}) {
  if (!host || !article) return;

  const list = Array.isArray(chapters) ? chapters : [];
  const hasGroups = list.some((ch) => Boolean(ch.chapterLabel));

  if (!hasGroups) {
    renderInto(
      host,
      html`${list.map((ch, idx) => {
        const no = String(idx + 1).padStart(2, '0');
        return html`
          <a class="ep-item ${ch.slug === article.slug ? 'is-now' : ''}" href="/articles/${encodeURIComponent(ch.slug)}" data-spa>
            <span class="ep-no">${no}</span>
            <span>${ch.seriesTitle || ch.title}</span>
          </a>
        `;
      })}`,
    );
  } else {
    const grouped = [];
    const byTitle = new Map();
    for (const ch of list) {
      const key = ch.chapterLabel || PUBLIC_COPY.series.unassignedGroup;
      let bucket = byTitle.get(key);
      if (!bucket) {
        bucket = { title: key, items: [], hasCurrent: false };
        byTitle.set(key, bucket);
        grouped.push(bucket);
      }
      if (ch.slug === article.slug) bucket.hasCurrent = true;
      bucket.items.push(ch);
    }
    const anyCurrent = grouped.some((g) => g.hasCurrent);
    renderInto(
      host,
      html`${grouped.map((g, gIdx) => {
        const openByDefault = g.hasCurrent || (!anyCurrent && gIdx === 0);
        return html`
          <section class="ep-group ${openByDefault ? 'is-open' : ''} ${g.hasCurrent ? 'is-current-group' : ''}">
            <button type="button" class="ep-group-btn" data-toggle-ep-group>
              <span>${g.title}</span>
              <span class="ep-group-meta">
                <span>${g.items.length} ${PUBLIC_COPY.series.sectionUnit}</span>
                <span class="ep-group-chevron"><yukilog-icon name="chevron-down" size="13"></yukilog-icon></span>
              </span>
            </button>
            <div class="ep-group-body">
              ${g.items.map((ch, idx) => {
                const no = ch.sectionNumber
                  ? String(ch.sectionNumber).padStart(2, '0')
                  : String(idx + 1).padStart(2, '0');
                return html`
                  <a class="ep-item ${ch.slug === article.slug ? 'is-now' : ''}" href="/articles/${encodeURIComponent(ch.slug)}" data-spa>
                    <span class="ep-no">${no}</span>
                    <span>${ch.seriesTitle || ch.title}</span>
                  </a>
                `;
              })}
            </div>
          </section>
        `;
      })}`,
    );
    for (const btn of host.querySelectorAll('[data-toggle-ep-group]')) {
      btn.addEventListener('click', () => {
        btn.closest('.ep-group')?.classList.toggle('is-open');
      });
    }
  }

  for (const a of host.querySelectorAll('a[data-spa]')) {
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      const targetSlug = decodeURIComponent((a.getAttribute('href') || '').replace(/^\/articles\//, ''));
      const curIdx = list.findIndex((ch) => ch.slug === article.slug);
      const nextIdx = list.findIndex((ch) => ch.slug === targetSlug);
      armBookFlip(curIdx >= 0 && nextIdx >= 0 && nextIdx < curIdx ? -1 : 1);
      onNavigate?.();
      navigatePath(a.getAttribute('href'));
    });
  }
}
