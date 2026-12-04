/**
 * <yukilog-series-spot>：通用连载系列专题卡组件（首页精选 & /series 列表页共用）。
 * - 使用 <yukilog-cover adaptive-ratio> 自动探测横/竖屏封面：
 *   横屏走上下宽幅排布，竖屏自动切换为左竖封面 + 右标题/简介/篇目/去阅读按钮；
 * - 零本地阅读追踪，统一「X 章 · Y 篇 / 共 Y 篇」语义与「去阅读 →」入口。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatMonthDay } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';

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
      <article class="series-spot">
        <a class="series-spot-cover" href="/series/${ser.slug}" data-spa aria-label="${ser.name}">
          <yukilog-cover
            src="${ser.coverUrl || ''}"
            alt="${ser.name}"
            seed="${ser.slug}"
            ratio="21 / 9"
            adaptive-ratio
          ></yukilog-cover>
          <span class="cover-badge">连载系列 · ${countText}</span>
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
      </article>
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
