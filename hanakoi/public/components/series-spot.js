/**
 * <yukilog-series-spot variant="banner|poster">：全幅沉浸式连载系列海报/书封卡。
 * - 文字与「去阅读 →」按钮直接叠加在海报暗幕上，与普通文章白卡彻底区分并大幅收敛高度；
 * - 自动探测图片自然宽高比并反射 orientation="landscape|portrait|square"，供 /series 书架网格智能排布横/竖封。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { paletteFor } from '../../shared/components/cover.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./series-spot.css', import.meta.url));

function seriesCountBadge(ser, chapters) {
  const articles = chapters?.length ?? ser.articleCount ?? ser.chapterCount ?? 0;
  const groups = ser.chapterGroupCount ?? 0;
  return groups > 0
    ? PUBLIC_COPY.series.statChaptersAndArticles(groups, articles)
    : PUBLIC_COPY.series.statArticlesOnly(articles);
}

export class YukilogSeriesSpot extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['variant'];

  #series = null;
  #chapters = null;

  set data({ series, chapters }) {
    this.#series = series;
    this.#chapters = chapters;
    this.requestRender();
  }

  template() {
    const ser = this.#series;
    if (!ser) return '';
    const countText = seriesCountBadge(ser, this.#chapters);

    return html`
      <a class="poster" href="/series/${ser.slug}" data-spa aria-label="${ser.name}">
        ${ser.coverUrl
          ? html`<img class="poster-bg" src="${ser.coverUrl}" alt="" loading="lazy">`
          : html`<div class="poster-fallback" style="background:${paletteFor(ser.slug)}"></div>`}
        <div class="poster-scrim" aria-hidden="true"></div>

        <div class="poster-top">
          <span class="badge">${PUBLIC_COPY.series.spotBadge(countText)}</span>
          ${ser.latestAt ? html`<span class="date-chip">${PUBLIC_COPY.series.spotUpdatedAt(formatMonthDay(ser.latestAt))}</span>` : ''}
        </div>

        <div class="poster-bottom">
          <div class="copy">
            <h3><span>${ser.name}</span></h3>
            ${ser.description ? html`<p class="summary">${ser.description}</p>` : ''}
          </div>
          <span class="cta">${PUBLIC_COPY.series.spotCta}</span>
        </div>
      </a>
    `;
  }

  onRendered() {
    const img = this.$('img.poster-bg');
    const detectOrientation = () => {
      if (!img?.naturalWidth || !img?.naturalHeight) return;
      const ratio = img.naturalWidth / img.naturalHeight;
      const ori = ratio < 0.85 ? 'portrait' : ratio <= 1.2 ? 'square' : 'landscape';
      if (this.getAttribute('orientation') !== ori) {
        this.setAttribute('orientation', ori);
      }
    };
    if (img) {
      if (img.complete && img.naturalWidth > 0) {
        detectOrientation();
      } else {
        img.addEventListener('load', detectOrientation, { once: true, signal: this.signal });
      }
    }

    const poster = this.$('a.poster');
    if (poster) {
      const slug = this.#series?.slug || '';
      if (slug) {
        let hoverTimer = 0;
        poster.addEventListener('pointerenter', () => {
          clearTimeout(hoverTimer);
          hoverTimer = setTimeout(() => void publicApi.prefetchSeries(slug), 75);
        }, { passive: true, signal: this.signal });
        poster.addEventListener('pointerleave', () => clearTimeout(hoverTimer), { passive: true, signal: this.signal });
        poster.addEventListener('pointerdown', () => {
          clearTimeout(hoverTimer);
          void publicApi.prefetchSeries(slug);
        }, { passive: true, signal: this.signal });
      }
      poster.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigatePath(e.currentTarget.getAttribute('href'));
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-series-spot', YukilogSeriesSpot);
