/**
 * 站点设置页：首屏背景图画廊与实时微缩预览子模块。
 * - 渲染沉浸式首屏实时预览（含强调色标题与首张背景焦点定位）；
 * - 渲染最多 12 张背景图画廊（排序 ‹/›、焦点选择器联动、移除与全屏灯箱）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { cssUrl } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { openImageViewer } from '../../../shared/ui/image-viewer.js';

export function heroIdOf(item) {
  return typeof item === 'string' ? item : item?.mediaId || '';
}

export function renderAccentTitle(title, accent) {
  const text = String(title || '');
  const marks = new Set([...String(accent || '')]);
  if (!marks.size) return html`${text}`;
  return html`${[...text].map((ch) => (marks.has(ch) ? html`<span class="hero-accent">${ch}</span>` : ch))}`;
}

export function renderHeroLivePreview(host, { draft, mediaMap }) {
  if (!host || !draft) return;
  const firstItem = (draft.heroBackgroundMediaIds || [])[0];
  const media = firstItem ? mediaMap.get(heroIdOf(firstItem)) : null;
  const bgUrl = media ? (media.card_url || media.url) : '';
  const pos = typeof firstItem === 'object' && firstItem?.position ? firstItem.position : '50% 50%';
  const size = typeof firstItem === 'object' && firstItem?.size ? firstItem.size : 'cover';
  const quote = (draft.heroQuote || '').trim() || (draft.siteDescription || '').trim();

  renderInto(
    host,
    html`
      <div class="live-stage" data-bg-src="${bgUrl}">
        <div class="live-scrim" aria-hidden="true"></div>
        <span class="live-tag">HERO PREVIEW</span>
        <div class="live-center">
          <div class="live-title">${renderAccentTitle(draft.heroTitle || draft.siteTitle || 'YukiLog', draft.heroTitleAccent)}</div>
          ${quote ? html`<div class="live-quote">${quote}</div>` : ''}
        </div>
      </div>
    `,
  );

  const stage = host.querySelector('.live-stage');
  if (stage && bgUrl) {
    stage.style.backgroundImage = cssUrl(bgUrl);
    stage.style.backgroundPosition = pos;
    stage.style.backgroundSize = size;
  }
}

export function renderHeroGrid({ host, countEl, addBtn, draft, mediaMap, onMove, onFocal, onDelete }) {
  if (!host || !draft) return;

  const c = ADMIN_COPY.settings;
  const list = draft.heroBackgroundMediaIds || [];

  if (countEl) countEl.textContent = `${list.length} / 12`;
  if (addBtn) {
    if (list.length >= 12) addBtn.setAttribute('disabled', '');
    else addBtn.removeAttribute('disabled');
  }

  if (!list.length) {
    renderInto(host, html`<div class="hero-empty">${c.heroBgsEmpty}</div>`);
    return;
  }

  const gallery = list
    .map((item) => mediaMap.get(heroIdOf(item)))
    .filter(Boolean)
    .map((m) => ({ src: m.url, alt: m.original_name || '' }));

  renderInto(
    host,
    html`
      <div class="hero-grid">
        ${list.map((item, idx) => {
          const id = heroIdOf(item);
          const media = mediaMap.get(id);
          const pos = typeof item === 'object' && item?.position ? item.position : '';
          const size = typeof item === 'object' && item?.size ? item.size : '';
          const hasFocal = Boolean(pos || size);
          const focalTip = hasFocal ? c.focalSetTip(pos || '50% 50%', size) : c.focalUnsetTip;
          const imgUrl = media ? (media.card_url || media.thumb_url || media.url) : '';

          return html`
            <article class="hero-tile">
              <button
                class="hero-thumb-btn"
                type="button"
                data-hero-zoom="${idx}"
                aria-label="${c.heroZoomAria(idx + 1)}"
              >
                <div
                  class="hero-thumb-bg"
                  data-bg-src="${imgUrl}"
                  data-bg-pos="${pos || '50% 50%'}"
                  data-bg-size="${size || 'cover'}"
                ></div>
                <span class="hero-idx">${String(idx + 1).padStart(2, '0')}</span>
                ${hasFocal
                  ? html`<span class="hero-focal-badge">${pos || '50% 50%'}${size ? ` · ${size.split(' ')[0]}` : ''}</span>`
                  : ''}
              </button>

              <div class="hero-tile-bar">
                <div class="hero-order-group">
                  <button
                    class="mini-btn"
                    type="button"
                    data-hmove="${idx}"
                    data-dir="-1"
                    ${idx === 0 ? 'disabled' : ''}
                    data-tip="${c.movePrevTip}"
                    aria-label="${c.movePrevTip}"
                  >‹</button>
                  <button
                    class="mini-btn"
                    type="button"
                    data-hmove="${idx}"
                    data-dir="1"
                    ${idx === list.length - 1 ? 'disabled' : ''}
                    data-tip="${c.moveNextTip}"
                    aria-label="${c.moveNextTip}"
                  >›</button>
                </div>

                <button
                  class="focal-btn ${hasFocal ? 'is-set' : ''}"
                  type="button"
                  data-hfocal="${idx}"
                  data-tip="${focalTip}"
                >
                  <yukilog-icon name="sliders" size="12"></yukilog-icon>
                  <span>${c.pickFocal}</span>
                </button>

                <button
                  class="mini-btn is-danger"
                  type="button"
                  data-hdel="${idx}"
                  data-tip="${c.removeBgTip}"
                  aria-label="${c.removeBgTip}"
                >
                  <yukilog-icon name="trash" size="13"></yukilog-icon>
                </button>
              </div>
            </article>
          `;
        })}
      </div>
    `,
  );

  for (const bgEl of host.querySelectorAll('.hero-thumb-bg[data-bg-src]')) {
    const src = bgEl.dataset.bgSrc;
    if (src) {
      bgEl.style.backgroundImage = cssUrl(src);
      bgEl.style.backgroundPosition = bgEl.dataset.bgPos || '50% 50%';
      bgEl.style.backgroundSize = bgEl.dataset.bgSize || 'cover';
    }
  }

  for (const btn of host.querySelectorAll('[data-hero-zoom]')) {
    btn.addEventListener('click', () => {
      if (gallery.length) openImageViewer(gallery, Number(btn.dataset.heroZoom) || 0);
    });
  }
  for (const btn of host.querySelectorAll('[data-hmove]')) {
    btn.addEventListener('click', () => onMove?.(Number(btn.dataset.hmove), Number(btn.dataset.dir)));
  }
  for (const btn of host.querySelectorAll('[data-hfocal]')) {
    btn.addEventListener('click', () => onFocal?.(Number(btn.dataset.hfocal)));
  }
  for (const btn of host.querySelectorAll('[data-hdel]')) {
    btn.addEventListener('click', () => onDelete?.(Number(btn.dataset.hdel)));
  }
}
