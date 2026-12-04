/** <yukilog-series-spot>：首页精选连载系列专题书册卡（无本地追踪，简洁「去阅读 →」+ 真实章/篇统计）。 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { paletteFor } from '../../shared/components/cover.js';

const sheet = await loadStyleSheet(new URL('./series-spot.css', import.meta.url));

function seriesCountBadge(ser, chapters) {
  const articles = chapters?.length ?? ser.articleCount ?? ser.chapterCount ?? 0;
  const groups = ser.chapterGroupCount ?? 0;
  return groups > 0 ? `${groups} 章 · ${articles} 篇` : `共 ${articles} 篇`;
}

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
    const chapters = this.#chapters || [];
    const preview = chapters.slice(0, 3);
    const countText = seriesCountBadge(ser, this.#chapters);

    return html`
      <section class="series-spot">
        <a class="series-spot-cover" href="/series/${ser.slug}" data-spa aria-label="${ser.name}">
          ${ser.coverUrl
            ? html`<img src="${ser.coverUrl}" alt="">`
            : html`<div class="series-spot-fallback" style="background:${paletteFor(ser.slug)}"></div>`}
          <span class="cover-badge"><span class="dot" aria-hidden="true"></span>连载系列 · ${countText}</span>
        </a>

        <div class="series-spot-body">
          <h3><a href="/series/${ser.slug}" data-spa>${ser.name}</a></h3>
          ${ser.description ? html`<p class="summary">${ser.description}</p>` : ''}

          ${preview.length
            ? html`
                <div class="preview-list">
                  ${preview.map(
                    (ch, idx) => html`
                      <a class="preview-item" href="/articles/${ch.slug}" data-spa>
                        <span class="preview-no">${String(idx + 1).padStart(2, '0')}</span>
                        <span class="preview-title">${ch.seriesTitle || ch.title}</span>
                      </a>
                    `,
                  )}
                </div>
              `
            : ''}

          <div class="foot">
            <span class="meta-note">${ser.latestAt ? `最近更新于 ${formatMonthDay(ser.latestAt)}` : '长篇连载专题'}</span>
            <a class="cta" href="/series/${ser.slug}" data-spa>去阅读 →</a>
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
