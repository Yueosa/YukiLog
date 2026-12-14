/**
 * 动态分享共享核心（公开站与管理端共用，零后端依赖、零无头浏览器）：
 * - 短 ID 直达链接构造与剪贴板复制；
 * - 极简纸面 640px（2× Retina = 1280px）长图海报 PNG 纯前端生成、下载与写入系统剪贴板；
 * - 按动态实际字符码点按需内联 WOFF2 字体切片与同源图片 Data URL，保证 SVG foreignObject → Canvas 零污染、不缺字。
 */

import { loadStyleSheet } from './element.js';
import { html, rawHtml, renderInto } from './html.js';
import { createQrSvg } from './qrcode.js';
import { COMMON_COPY } from '../copy/common.js';
import { enhanceProse } from '../lianmarkup/prose-enhance.js';

const TOKENS_CSS_URL = new URL('../tokens/tokens.css', import.meta.url).href;
const FONTS_CSS_URL = new URL('../tokens/fonts.css', import.meta.url).href;
const PROSE_CSS_URL = new URL('../lianmarkup/prose.css', import.meta.url).href;
const POSTER_CSS_URL = new URL('../components/dynamic-share-poster.css', import.meta.url).href;
const KATEX_CSS_URL = '/static/vendor/katex/katex.min.css';
const PUBLIC_AVATAR_URL = '/api/public/avatar';

const MAX_CANVAS_EDGE = 14000;
const textCache = new Map();
const dataUrlCache = new Map();
let parsedFontFacesPromise = null;

/** 分享动作菜单的标准 3 项配置（公开站与管理端共享）。 */
export const DYNAMIC_SHARE_ITEMS = Object.freeze([
  Object.freeze({ id: 'copy-url', label: COMMON_COPY.share.copyUrl, icon: 'link' }),
  Object.freeze({ id: 'save-img', label: COMMON_COPY.share.saveImage, icon: 'download' }),
  Object.freeze({ id: 'copy-img', label: COMMON_COPY.share.copyImage, icon: 'copy' }),
]);

/** 从完整 UUID 或动态对象提取 8 位短 ID（优先消费后端返回的 shortId / short_id）。 */
export function shortDynamicId(dynamicOrId) {
  if (!dynamicOrId) return '';
  if (typeof dynamicOrId === 'object') {
    const direct = dynamicOrId.shortId || dynamicOrId.short_id;
    if (direct) return String(direct).trim().toLowerCase();
    return shortDynamicId(dynamicOrId.id);
  }
  const clean = String(dynamicOrId).trim().toLowerCase();
  return clean.split('-')[0] || clean;
}

/** 构造动态分享相对路径 `/dynamics/<8位短ID>`。 */
export function dynamicSharePath(dynamicOrId) {
  const short = shortDynamicId(dynamicOrId);
  return short ? `/dynamics/${encodeURIComponent(short)}` : '/dynamics';
}

/** 构造动态完整永久直达链接 `https://<host>/dynamics/<8位短ID>`。 */
export function dynamicShareUrl(dynamicOrId, origin = location.origin) {
  return `${String(origin).replace(/\/$/, '')}${dynamicSharePath(dynamicOrId)}`;
}

/** 复制纯文本到剪贴板（带离屏 textarea 降级，兼容非 HTTPS 本地联调）。 */
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 降级到 execCommand
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  Object.assign(area.style, {
    position: 'fixed',
    left: '-9999px',
    top: '0',
    opacity: '0',
  });
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    area.remove();
  }
  return ok;
}

/** 复制动态直达短链接。 */
export async function copyDynamicShareUrl(dynamicOrId) {
  const url = dynamicShareUrl(dynamicOrId);
  const ok = await copyText(url);
  return { ok, url };
}

function formatPosterTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${d} ${hh}:${mm}`;
}

function fetchTextCached(url) {
  if (!textCache.has(url)) {
    const promise = fetch(url, { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.text() : ''))
      .catch(() => '');
    textCache.set(url, promise);
  }
  return textCache.get(url);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read blob failed'));
    reader.readAsDataURL(blob);
  });
}

function fetchDataUrlCached(url, { allowCrossOrigin = false } = {}) {
  const resolved = new URL(url, location.href).href;
  const sameOrigin = new URL(resolved).origin === location.origin;
  if (!sameOrigin && !allowCrossOrigin) return Promise.resolve('');
  if (dataUrlCache.has(resolved)) return dataUrlCache.get(resolved);
  if (dataUrlCache.size > 96) dataUrlCache.clear();
  const promise = fetch(resolved, sameOrigin ? { credentials: 'same-origin' } : { mode: 'cors' })
    .then(async (res) => {
      if (!res.ok || res.status === 204) return '';
      const blob = await res.blob();
      if (!blob.size) return '';
      return blobToDataUrl(blob);
    })
    .catch(() => '');
  dataUrlCache.set(resolved, promise);
  return promise;
}

/** 解析 CSS unicode-range 字符串为 [[start, end], ...] 码点区间数组。 */
function parseUnicodeRanges(raw) {
  if (!raw) return null;
  const ranges = [];
  for (const token of raw.split(',')) {
    const clean = token.trim().replace(/^U\+/i, '');
    if (!clean) continue;
    if (clean.includes('?')) {
      const start = parseInt(clean.replaceAll('?', '0'), 16);
      const end = parseInt(clean.replaceAll('?', 'F'), 16);
      if (!Number.isNaN(start) && !Number.isNaN(end)) ranges.push([start, end]);
    } else if (clean.includes('-')) {
      const [a, b] = clean.split('-');
      const start = parseInt(a, 16);
      const end = parseInt(b, 16);
      if (!Number.isNaN(start) && !Number.isNaN(end)) ranges.push([start, end]);
    } else {
      const cp = parseInt(clean, 16);
      if (!Number.isNaN(cp)) ranges.push([cp, cp]);
    }
  }
  return ranges.length ? ranges : null;
}

function rangesMatchCodepoints(ranges, codepoints) {
  if (!ranges) return true;
  for (const cp of codepoints) {
    for (let i = 0; i < ranges.length; i += 1) {
      if (cp >= ranges[i][0] && cp <= ranges[i][1]) return true;
    }
  }
  return false;
}

async function getParsedFontFaces() {
  parsedFontFacesPromise ??= fetchTextCached(FONTS_CSS_URL).then((cssText) => {
    const faces = [];
    const blockRe = /@font-face\s*\{([\s\S]*?)\}/g;
    let match;
    while ((match = blockRe.exec(cssText))) {
      const body = match[1];
      const family = body.match(/font-family\s*:\s*['"]?([^;'"]+)['"]?/i)?.[1]?.trim() || '';
      const srcPath = body.match(/url\(['"]?([^)'"]+\.woff2)['"]?\)/i)?.[1]?.trim() || '';
      const weight = body.match(/font-weight\s*:\s*([^;]+)/i)?.[1]?.trim() || '400';
      const style = body.match(/font-style\s*:\s*([^;]+)/i)?.[1]?.trim() || 'normal';
      const rawRange = body.match(/unicode-range\s*:\s*([^;]+)/i)?.[1]?.trim() || '';
      if (!family || !srcPath) continue;
      faces.push({
        family,
        weight,
        style,
        url: new URL(srcPath, FONTS_CSS_URL).href,
        rawRange,
        ranges: parseUnicodeRanges(rawRange),
      });
    }
    return faces;
  });
  return parsedFontFacesPromise;
}

function collectCodepoints(root) {
  const all = new Set();
  const bold = new Set();
  // 基础 ASCII 始终纳入，确保编号列表、标点与数字不回退系统字体
  for (let cp = 0x20; cp <= 0x7e; cp += 1) all.add(cp);

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = node.nodeValue || '';
    if (!text.trim()) continue;
    const parent = node.parentElement;
    const weight = parent ? Number.parseInt(getComputedStyle(parent).fontWeight, 10) : 400;
    const isBold = Number.isFinite(weight) && weight >= 600;
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined) continue;
      all.add(cp);
      if (isBold) bold.add(cp);
    }
  }
  return { all, bold };
}

async function buildEmbeddedFontsCss(posterEl) {
  const faces = await getParsedFontFaces();
  const { all, bold } = collectCodepoints(posterEl);
  const selected = faces.filter((face) => {
    if (face.family === 'ChillRoundF' && face.weight.startsWith('700')) {
      return bold.size > 0 && rangesMatchCodepoints(face.ranges, bold);
    }
    return rangesMatchCodepoints(face.ranges, all);
  });

  const embedded = await Promise.all(
    selected.map(async (face) => {
      const dataUrl = await fetchDataUrlCached(face.url);
      if (!dataUrl) return '';
      const rangeRule = face.rawRange ? `unicode-range:${face.rawRange};` : '';
      return `@font-face{font-family:'${face.family}';src:url('${dataUrl}') format('woff2');font-weight:${face.weight};font-style:${face.style};${rangeRule}}`;
    }),
  );
  return embedded.filter(Boolean).join('\n');
}

async function buildEmbeddedKatexCss(posterEl) {
  const katexNodes = posterEl.querySelectorAll('.katex');
  if (!katexNodes.length) return '';
  const rawCss = await fetchTextCached(KATEX_CSS_URL);
  if (!rawCss) return '';

  const usedFamilies = new Set(['KaTeX_Main', 'KaTeX_Math']);
  for (const node of posterEl.querySelectorAll('.katex *')) {
    const fam = getComputedStyle(node).fontFamily || '';
    for (const part of fam.split(',')) {
      const clean = part.trim().replace(/^['"]|['"]$/g, '');
      if (clean.startsWith('KaTeX_')) usedFamilies.add(clean);
    }
  }

  const fontUrlPromises = new Map();
  const rewritten = rawCss.replace(/@font-face\s*\{([\s\S]*?)\}/g, (_full, body) => {
    const family = body.match(/font-family\s*:\s*['"]?([^;'"]+)['"]?/i)?.[1]?.trim() || '';
    const woff2 = body.match(/url\((fonts\/[^)]+\.woff2)\)/i)?.[1] || '';
    if (!family || !woff2 || !usedFamilies.has(family)) return '';
    const absUrl = new URL(woff2, new URL(KATEX_CSS_URL, location.href)).href;
    if (!fontUrlPromises.has(absUrl)) {
      fontUrlPromises.set(absUrl, fetchDataUrlCached(absUrl));
    }
    const weight = body.match(/font-weight\s*:\s*([^;]+)/i)?.[1]?.trim() || 'normal';
    const style = body.match(/font-style\s*:\s*([^;]+)/i)?.[1]?.trim() || 'normal';
    return `@font-face{font-family:'${family}';src:url('__KATEX_FONT_${absUrl}__') format('woff2');font-weight:${weight};font-style:${style};}`;
  });

  let out = rewritten;
  const resolvedEntries = await Promise.all(
    [...fontUrlPromises.entries()].map(async ([url, p]) => [url, await p]),
  );
  for (const [url, dataUrl] of resolvedEntries) {
    out = out.replaceAll(`__KATEX_FONT_${url}__`, dataUrl || '');
  }
  return out;
}

async function inlinePosterImages(posterEl) {
  const images = [...posterEl.querySelectorAll('img')];
  await Promise.all(
    images.map(async (img) => {
      const src = img.getAttribute('src') || '';
      if (!src) {
        img.remove();
        return;
      }
      if (src.startsWith('data:')) {
        await img.decode().catch(() => {});
        return;
      }
      const dataUrl = await fetchDataUrlCached(src, { allowCrossOrigin: true });
      if (!dataUrl) {
        img.remove();
        return;
      }
      img.setAttribute('src', dataUrl);
      img.loading = 'eager';
      await img.decode().catch(() => {});
    }),
  );
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function normalizePosterMedia(dynamic) {
  if (Array.isArray(dynamic?.media) && dynamic.media.length) {
    return dynamic.media
      .map((m) => ({
        url: m?.cardUrl || m?.card_url || m?.url || '',
        alt: m?.originalName || m?.original_name || m?.alt || '',
      }))
      .filter((m) => Boolean(m.url));
  }
  const urls = Array.isArray(dynamic?.mediaUrls) ? dynamic.mediaUrls : [];
  const cardUrls = Array.isArray(dynamic?.mediaCardUrls) ? dynamic.mediaCardUrls : [];
  const count = Math.max(urls.length, cardUrls.length);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const url = cardUrls[i] || urls[i] || '';
    if (url) out.push({ url, alt: '' });
  }
  return out;
}

function prepareStaticProse(proseEl) {
  for (const fold of proseEl.querySelectorAll('details.lm-fold')) {
    fold.open = true;
  }
  for (const head of proseEl.querySelectorAll('.codebox-head')) {
    head.querySelector('.codebox-copy')?.remove();
    if (!head.querySelector('.codebox-dots')) {
      const dots = document.createElement('span');
      dots.className = 'codebox-dots';
      dots.append(
        document.createElement('i'),
        document.createElement('i'),
        document.createElement('i'),
      );
      head.prepend(dots);
    }
  }
  for (const el of proseEl.querySelectorAll('.copy-chip, figure.diagram > span')) {
    el.remove();
  }
  for (const img of proseEl.querySelectorAll('img')) {
    img.loading = 'eager';
  }
}

/**
 * 在浏览器内将指定动态渲染为 2× 高清 PNG Blob（640px 纸面 → 1280px 导出宽度）。
 * @param {object} dynamic - 动态数据（公开或管理 DTO 均可）
 * @param {object} site - 站点公开信息（ownerName/title/avatarUrl 等）
 * @param {{ resolveHtml?: () => Promise<string>, scale?: number }} [options]
 * @returns {Promise<Blob>}
 */
export async function renderDynamicPosterBlob(dynamic, site = {}, options = {}) {
  const { resolveHtml, scale: requestedScale = 2 } = options;

  const contentHtml =
    dynamic?.contentHtml ||
    dynamic?.content_html ||
    (typeof resolveHtml === 'function' ? await resolveHtml() : '');
  const ownerName = site?.ownerName || site?.owner_name || COMMON_COPY.brand;
  const siteTitle = site?.siteTitle || site?.title || site?.site_title || COMMON_COPY.brand;
  const hasAvatar = Boolean(
    site?.avatarUrl || site?.avatar_url || site?.avatarMediaId || site?.avatar_media_id || site?.avatarExternalUrl || site?.avatar_external_url,
  );
  const shareUrl = dynamicShareUrl(dynamic);
  const displayUrl = shareUrl.replace(/^https?:\/\//, '');
  const timeText = formatPosterTime(
    dynamic?.publishedAt || dynamic?.published_at || dynamic?.createdAt || dynamic?.created_at,
  );
  const mood = dynamic?.mood || '';
  const media = normalizePosterMedia(dynamic);
  const qrSvg = createQrSvg(shareUrl);

  const [tokensSheet, proseSheet, posterSheet, tokensRaw, proseRaw, posterRaw] = await Promise.all([
    loadStyleSheet(TOKENS_CSS_URL),
    loadStyleSheet(PROSE_CSS_URL),
    loadStyleSheet(POSTER_CSS_URL),
    fetchTextCached(TOKENS_CSS_URL),
    fetchTextCached(PROSE_CSS_URL),
    fetchTextCached(POSTER_CSS_URL),
  ]);

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, {
    position: 'fixed',
    left: '-99999px',
    top: '0',
    width: '640px',
    opacity: '0',
    pointerEvents: 'none',
    zIndex: '-1',
  });
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.adoptedStyleSheets = [tokensSheet, proseSheet, posterSheet];
  document.body.append(host);

  try {
    renderInto(
      shadow,
      html`
        <div class="yk-poster-root">
          <div class="share-poster">
            <article class="poster-card">
              <header class="poster-head">
                <div class="poster-avatar">
                  <span>${[...ownerName][0] || '雪'}</span>
                  ${hasAvatar ? html`<img src="${PUBLIC_AVATAR_URL}" alt="${ownerName}">` : ''}
                </div>
                <div class="poster-identity">
                  <div class="poster-author-row">
                    <span class="poster-author">${ownerName}</span>
                    <span class="poster-site-tag">@${siteTitle}</span>
                  </div>
                  <span class="poster-tagline">${COMMON_COPY.share.posterTagline}</span>
                </div>
                <div class="poster-meta-right">
                  ${mood ? html`<span class="poster-mood">${mood}</span>` : ''}
                  ${timeText ? html`<time class="poster-time">${timeText}</time>` : ''}
                </div>
              </header>

              <div class="poster-body">
                <div class="prose lm-prose">${rawHtml(contentHtml)}</div>
                ${media.length
                  ? html`
                      <div class="poster-media count-${media.length}">
                        ${media.map((m) => html`<img src="${m.url}" alt="${m.alt}">`)}
                      </div>
                    `
                  : ''}
              </div>

              <footer class="poster-foot">
                <div class="poster-foot-info">
                  <span class="poster-foot-kicker">${COMMON_COPY.share.posterKicker}</span>
                  <span class="poster-foot-hint">${COMMON_COPY.share.posterHint}</span>
                  <span class="poster-foot-url">${displayUrl}</span>
                </div>
                <div class="poster-qr-frame" aria-label="${COMMON_COPY.share.posterQrAria}">
                  ${rawHtml(qrSvg)}
                </div>
              </footer>
            </article>
          </div>
        </div>
      `,
    );

    const posterEl = shadow.querySelector('.share-poster');
    const proseEl = shadow.querySelector('.lm-prose');
    if (proseEl) {
      await enhanceProse(proseEl, {
        buildStrips: false,
        frameMedia: true,
        bindWheel: false,
      });
      prepareStaticProse(proseEl);
    }

    await inlinePosterImages(posterEl);
    await document.fonts?.ready?.catch(() => {});
    await nextFrame();
    await nextFrame();

    const rect = posterEl.getBoundingClientRect();
    const width = Math.max(1, Math.ceil(rect.width) || 640);
    const height = Math.max(1, Math.ceil(rect.height));

    const [fontsCss, katexCss] = await Promise.all([
      buildEmbeddedFontsCss(posterEl),
      buildEmbeddedKatexCss(posterEl),
    ]);

    const cleanTokensCss = tokensRaw
      .replace(/@import\s+url\([^)]*\)\s*;/gi, '')
      .replace(/:root\s*\{/g, ':root, .yk-poster-root {');

    const cssBundle = [fontsCss, cleanTokensCss, proseRaw, katexCss, posterRaw]
      .filter(Boolean)
      .join('\n')
      .replaceAll(']]>', ']]]]><![CDATA[>');

    const serializedPoster = new XMLSerializer().serializeToString(posterEl);
    const svgMarkup =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<foreignObject x="0" y="0" width="100%" height="100%">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" class="yk-poster-root">` +
      `<style><![CDATA[${cssBundle}]]></style>` +
      `${serializedPoster}` +
      `</div>` +
      `</foreignObject>` +
      `</svg>`;

    const img = new Image();
    img.decoding = 'async';
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
    await new Promise((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('SVG poster rasterization failed'));
      img.src = svgDataUrl;
    });

    const scale =
      height * requestedScale > MAX_CANVAS_EDGE
        ? Math.max(1, Math.floor((MAX_CANVAS_EDGE / height) * 10) / 10)
        : requestedScale;

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('PNG export failed'))),
        'image/png',
      );
    });
    return blob;
  } finally {
    host.remove();
  }
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function posterFilename(dynamic) {
  const short = shortDynamicId(dynamic) || 'moment';
  return `yukilog-moment-${short}.png`;
}

/** 生成动态海报并直接下载为高清 PNG。 */
export async function saveDynamicPosterImage(dynamic, site, options) {
  const blob = await renderDynamicPosterBlob(dynamic, site, options);
  triggerDownload(blob, posterFilename(dynamic));
  return { mode: 'download' };
}

/** 生成动态海报并写入剪贴板（保留用户手势同步写入 Promise<Blob>，不支持时自动降级为下载）。 */
export async function copyDynamicPosterImage(dynamic, site, options) {
  const filename = posterFilename(dynamic);
  const blobPromise = renderDynamicPosterBlob(dynamic, site, options);
  const canWrite = Boolean(navigator.clipboard?.write && typeof ClipboardItem !== 'undefined');

  if (!canWrite) {
    const blob = await blobPromise;
    triggerDownload(blob, filename);
    return { mode: 'download-fallback' };
  }

  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
    return { mode: 'clipboard' };
  } catch (err) {
    const blob = await blobPromise;
    if (err instanceof TypeError) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        return { mode: 'clipboard' };
      } catch {
        // 继续降级为自动下载，不让用户白等
      }
    }
    triggerDownload(blob, filename);
    return { mode: 'download-fallback' };
  }
}

/** 统一分发「复制动态链接 / 保存动态为图片 / 复制动态为图片」三项分享动作与提示反馈。 */
export async function handleDynamicShareAction(actionId, { dynamic, site, resolveHtml, onToast }) {
  const notify = (msg, tone) => onToast?.(msg, tone);
  if (actionId === 'copy-url') {
    const { ok } = await copyDynamicShareUrl(dynamic);
    notify(ok ? COMMON_COPY.share.urlCopied : COMMON_COPY.share.urlCopyFailed, ok ? 'success' : 'error');
    return;
  }
  if (actionId !== 'save-img' && actionId !== 'copy-img') return;

  notify(COMMON_COPY.share.generating, 'info');
  try {
    if (actionId === 'save-img') {
      await saveDynamicPosterImage(dynamic, site, { resolveHtml });
      notify(COMMON_COPY.share.imageSaved, 'success');
    } else {
      const result = await copyDynamicPosterImage(dynamic, site, { resolveHtml });
      notify(
        result.mode === 'clipboard'
          ? COMMON_COPY.share.imageCopied
          : COMMON_COPY.share.imageCopyFallback,
        result.mode === 'clipboard' ? 'success' : 'info',
      );
    }
  } catch (err) {
    console.error('[yukilog] dynamic share poster failed:', err);
    notify(COMMON_COPY.share.imageFailed, 'error');
  }
}
