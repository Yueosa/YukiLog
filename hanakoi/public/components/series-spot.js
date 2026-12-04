/** <yukilog-series-spot>：首页精选系列 21:9 大图阅读进度卡组件。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { navigatePath } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/components/cover.js';
import { countReadChapters, loadSeriesRead, nextUnreadIndex } from '../state/series-read.js';

const sheet = await loadStyleSheet(new URL('./series-spot.css', import.meta.url));

export class YukilogSeriesSpot extends YukilogElement {
  static styles = [sheet];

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
    const chapters = this.#chapters;
    const readMap = loadSeriesRead();
    const readSlugs = readMap[ser.slug] || [];
    const total = chapters?.length ?? ser.chapterCount;
    const readCount = chapters
      ? countReadChapters(readMap, ser.slug, chapters.map((c) => c.slug))
      : 0;
    const percent = total > 0 ? Math.round((readCount / total) * 100) : 0;

    let ctaHref = `/series/${ser.slug}`;
    let ctaLabel = '进入系列 →';
    if (chapters?.length) {
      const nextIdx = nextUnreadIndex(chapters.map((c) => c.slug), readSlugs);
      if (readCount === 0) {
        ctaHref = `/articles/${chapters[0].slug}`;
        ctaLabel = '从第一章开始读 →';
      } else if (nextIdx >= 0) {
        ctaHref = `/articles/${chapters[nextIdx].slug}`;
        ctaLabel = `继续阅读 · 第 ${nextIdx + 1} 章 →`;
      } else {
        ctaHref = `/articles/${chapters[0].slug}`;
        ctaLabel = '从头再读一遍 →';
      }
    }

    return html`
      <section class="series-spot">
        <a class="series-spot-cover" href="/series/${ser.slug}" data-spa aria-label="${ser.name}">
          ${ser.coverUrl
            ? html`<img src="${ser.coverUrl}" alt="">`
            : html`<div class="series-spot-fallback" style="background:${paletteFor(ser.slug)}"></div>`}
        </a>
        <div class="series-spot-body">
          <div class="meta">
            <span class="cat">系列</span>
            <span>${readCount > 0 ? `你已读 ${readCount} / ${total} 章` : `共 ${total} 章`}</span>
          </div>
          <h3><a href="/series/${ser.slug}" data-spa>${ser.name}</a></h3>
          ${ser.description ? html`<p class="summary">${ser.description}</p>` : ''}
          <div class="foot">
            <div class="progress" aria-hidden="true">
              <div class="bar"><i style="width:${percent}%"></i></div>
              <div class="num">${readCount > 0 ? `阅读进度 ${percent}%` : '还没有开始读'}</div>
            </div>
            <a class="cta" href="${ctaHref}" data-spa>${ctaLabel}</a>
          </div>
        </div>
      </section>
    `;
  }

  onRendered() {
    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-series-spot', YukilogSeriesSpot);
