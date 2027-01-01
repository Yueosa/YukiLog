/**
 * 媒体资产工作台纯函数工具与常量集：
 * - Hash Query 参数校验与视图适配模式（contain / cover）会话存储；
 * - 外链 URL 解析、媒体类型 / 音频编码格式识别、图片构图比例提示；
 * - LianMarkup (.ly) 引用语法生成与媒体被引用出处直达链接收集。
 */

import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import {
  matchesMediaCategory,
  mediaReferenceNeedles,
  readLocalArticleDrafts,
} from '../../state/media-usage.js';

export const FIT_STORAGE_KEY = 'yukilog:admin:media-fit';

export const EXT_FILTER_ORDER = Object.freeze([
  'all',
  'image',
  'gif',
  'video',
  'audio',
  'article',
  'dynamic',
]);

export const QUERY_DEFAULTS = Object.freeze({
  tab: 'library',
  cat: 'all',
  kind: 'all',
  sort: 'newest',
  q: '',
  page: 1,
  extFilter: 'all',
  extQ: '',
  extPage: 1,
});

export const VALID_TABS = new Set(['library', 'external']);
export const VALID_KINDS = new Set(['all', 'image', 'video', 'audio']);
export const VALID_SORTS = new Set(['newest', 'size_desc', 'size_asc']);
export const VALID_EXT_FILTERS = new Set(EXT_FILTER_ORDER);

export function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

export function parseMediaQueryState(params, fallbackTab = 'library') {
  const rawTab = params.get('tab') || '';
  const tab = VALID_TABS.has(rawTab)
    ? rawTab
    : VALID_TABS.has(fallbackTab)
      ? fallbackTab
      : QUERY_DEFAULTS.tab;
  const category = params.get('cat') || QUERY_DEFAULTS.cat;
  const rawKind = params.get('kind') || '';
  const mediaKind = VALID_KINDS.has(rawKind) ? rawKind : QUERY_DEFAULTS.kind;
  const rawSort = params.get('sort') || '';
  const sort = VALID_SORTS.has(rawSort) ? rawSort : QUERY_DEFAULTS.sort;
  const query = params.get('q') || QUERY_DEFAULTS.q;
  const page = parsePageParam(params.get('page'));

  const rawExtFilter = params.get('extFilter') || '';
  const extFilter = VALID_EXT_FILTERS.has(rawExtFilter) ? rawExtFilter : QUERY_DEFAULTS.extFilter;
  const extQuery = params.get('extQ') || QUERY_DEFAULTS.extQ;
  const extPage = parsePageParam(params.get('extPage'));

  return { tab, category, mediaKind, sort, query, page, extFilter, extQuery, extPage };
}

export function filterAndSortLibraryItems(classified, { category, query, mediaKind, sort, freshIds }) {
  const q = query.trim().toLowerCase();
  const baseFiltered = classified.filter((item) => {
    if (!matchesMediaCategory(item, category)) return false;
    if (q) {
      const hay = `${item.original_name || ''} ${item.source_url || ''} ${(item._refs || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const counts = {
    all: baseFiltered.length,
    image: baseFiltered.filter((i) => String(i.media_type || '').startsWith('image/')).length,
    video: baseFiltered.filter((i) => String(i.media_type || '').startsWith('video/')).length,
    audio: baseFiltered.filter((i) => String(i.media_type || '').startsWith('audio/')).length,
  };

  let filtered = baseFiltered.filter((item) => {
    if (mediaKind === 'all') return true;
    const mime = String(item.media_type || '');
    if (mediaKind === 'image') return mime.startsWith('image/');
    if (mediaKind === 'video') return mime.startsWith('video/');
    if (mediaKind === 'audio') return mime.startsWith('audio/');
    return true;
  });

  if (sort === 'size_desc') {
    filtered = [...filtered].sort((a, b) => (Number(b.byte_size) || 0) - (Number(a.byte_size) || 0));
  } else if (sort === 'size_asc') {
    filtered = [...filtered].sort((a, b) => (Number(a.byte_size) || 0) - (Number(b.byte_size) || 0));
  } else if (category === 'similar') {
    filtered = [...filtered].sort((a, b) => {
      if (a._similarCluster !== b._similarCluster) return a._similarCluster - b._similarCluster;
      return (b._isUsed ? 1 : 0) - (a._isUsed ? 1 : 0);
    });
  } else if (category === 'confirmed') {
    filtered = [...filtered].sort((a, b) => {
      if (a._confirmedGroup !== b._confirmedGroup) return a._confirmedGroup - b._confirmedGroup;
      return (Number(b.byte_size) || 0) - (Number(a.byte_size) || 0);
    });
  } else {
    filtered = [...filtered].sort(
      (a, b) => (freshIds.has(b.id) ? 1 : 0) - (freshIds.has(a.id) ? 1 : 0),
    );
  }

  return { counts, filtered };
}

export function readStoredFitMode() {
  try {
    return sessionStorage.getItem(FIT_STORAGE_KEY) === 'cover' ? 'cover' : 'contain';
  } catch {
    return 'contain';
  }
}

export function writeStoredFitMode(mode) {
  try {
    sessionStorage.setItem(FIT_STORAGE_KEY, mode === 'cover' ? 'cover' : 'contain');
  } catch {
    // 忽略隐私模式存储限制
  }
}

export function stripUploadMeta(res) {
  const { duplicated: _d, similar_media: _s, ...media } = res || {};
  return media;
}

export function parseHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u;
  } catch {
    return null;
  }
  return null;
}

export function detectMediaKindFromUrl(url) {
  let pathname = '';
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    pathname = String(url || '').toLowerCase();
  }
  if (/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/.test(pathname)) return 'audio';
  if (/\.(mp4|webm|mov|m4v)$/.test(pathname)) return 'video';
  if (/\.gif$/.test(pathname)) return 'gif';
  return 'image';
}

export function isImageLikeKind(kind) {
  return kind === 'image' || kind === 'gif';
}

export function canFetchExternalKind(url, kind) {
  if (kind === 'video') {
    let pathname = '';
    try {
      pathname = new URL(url).pathname.toLowerCase();
    } catch {
      pathname = '';
    }
    return /\.(mp4|webm)$/.test(pathname);
  }
  return true;
}

/** 对同一 URL 下的重复引用（例如文章内源码示例+渲染各出现一次）按 (kind, id) 合并去重并累计次数。 */
export function dedupeUsages(usages) {
  const map = new Map();
  for (const u of usages || []) {
    const key = `${u.kind}:${u.id}`;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, { ...u, count: 1 });
    }
  }
  return [...map.values()];
}

export function resolveMediaUrl(item) {
  return item?.url || (item?.storage_key ? `/media/${item.storage_key}` : '');
}

export function resolveAudioFormatLabel(item) {
  const mime = String(item?.media_type || '').toLowerCase();
  const name = String(item?.original_name || '').toLowerCase();
  const extMatch = name.match(/\.([a-z0-9]+)$/);
  if (extMatch) {
    const ext = extMatch[1];
    if (['mp3', 'ogg', 'wav', 'flac', 'm4a', 'aac', 'opus', 'weba'].includes(ext)) {
      return ext.toUpperCase();
    }
  }
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3';
  if (mime.includes('ogg')) return 'OGG';
  if (mime.includes('wav')) return 'WAV';
  if (mime.includes('flac')) return 'FLAC';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'M4A';
  if (mime.includes('aac')) return 'AAC';
  if (mime.includes('opus')) return 'OPUS';
  if (mime.startsWith('audio/')) {
    const sub = mime.slice('audio/'.length).split(';')[0].replace(/^x-/, '').toUpperCase();
    if (sub) return sub;
  }
  return ADMIN_COPY.media.audioBadge;
}

export function buildLySnippet(item) {
  const alt = (item.original_name || ADMIN_COPY.media.defaultAlt).replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '');
  const mediaUrl = resolveMediaUrl(item);
  if (item.media_type?.startsWith('video/')) {
    return `![${alt}](${mediaUrl}){type=video}`;
  }
  if (item.media_type?.startsWith('audio/')) {
    return `![${alt}](${mediaUrl}){type=audio}`;
  }
  return `![${alt}](${mediaUrl})`;
}

/** 根据原始宽高解析直观构图标签（横图 / 竖图 / 方图）。 */
export function resolveAspectHint(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!(w > 0 && h > 0)) return null;
  const ratio = w / h;
  if (ratio > 1.08) return { key: 'landscape', label: ADMIN_COPY.media.ratioLandscape };
  if (ratio < 0.92) return { key: 'portrait', label: ADMIN_COPY.media.ratioPortrait };
  return { key: 'square', label: ADMIN_COPY.media.ratioSquare };
}

/** 收集媒体被引用的精确来源与可直达解绑入口链接。 */
export function collectMediaRefLinks(item, store, localDrafts = readLocalArticleDrafts()) {
  if (!item?.id) return [];
  const u = ADMIN_COPY.media.usageLabels;
  const cats = ADMIN_COPY.media.categories;
  const links = [];
  const seen = new Set();
  const push = (label, href) => {
    if (!label) return;
    const key = `${href}|${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ label, href });
  };

  const settings = store?.settings;
  if (settings) {
    const heroList = Array.isArray(settings.heroBackgroundMediaIds) ? settings.heroBackgroundMediaIds : [];
    for (const entry of heroList) {
      const id = typeof entry === 'string' ? entry : entry?.mediaId;
      if (id === item.id) push(cats.hero, '#/settings');
    }
    if (settings.mastheadMediaId === item.id) {
      push(cats.masthead, '#/settings');
    }
    if (settings.avatarMediaId === item.id) {
      push(u.siteAvatar, '#/settings');
    }
  }

  for (const art of store?.articles || []) {
    if (art.cover_media_id === item.id) {
      push(u.articleCover(art.title), `#/articles/${art.id}`);
    }
  }

  for (const s of store?.series || []) {
    if (s.cover_media_id === item.id) {
      push(u.seriesCover(s.name), `#/series/${s.id}`);
    }
  }

  for (const dyn of store?.dynamics || []) {
    const snippet = String(dyn.content_markdown || '').replace(/\s+/g, ' ').slice(0, 18);
    if ((dyn.media || []).some((m) => m.id === item.id)) {
      push(u.dynamicMedia(snippet || dyn.id.slice(0, 8)), `#/dynamics/${dyn.id}`);
    }
  }

  for (const fr of store?.friends || []) {
    if (fr.avatar_media_id === item.id) {
      push(u.friendAvatar(fr.name), '#/friends');
    }
  }

  const needles = mediaReferenceNeedles(item);
  if (needles.length) {
    for (const art of store?.articles || []) {
      if (art.body_markdown && needles.some((n) => art.body_markdown.includes(n))) {
        push(u.articleBody(art.title), `#/articles/${art.id}`);
      }
    }
    for (const dyn of store?.dynamics || []) {
      if (dyn.content_markdown && needles.some((n) => dyn.content_markdown.includes(n))) {
        const snippet = dyn.content_markdown.replace(/\s+/g, ' ').slice(0, 18);
        push(u.dynamicBody(snippet || dyn.id.slice(0, 8)), `#/dynamics/${dyn.id}`);
      }
    }
  }

  // 补充本地未保存草稿引用入口，避免删除弹窗与媒体卡片状态不一致
  if (Array.isArray(localDrafts) && localDrafts.length) {
    const articles = Array.isArray(store?.articles) ? store.articles : [];
    const articlesById = new Map(articles.map((art) => [String(art.id), art]));
    for (const draft of localDrafts) {
      const draftId = draft?.articleId ? String(draft.articleId) : '';
      const persistedArt = draftId ? articlesById.get(draftId) || null : null;
      if (draftId && articles.length > 0 && !persistedArt) continue;
      const draftTitle = String(draft.title || '').trim() || persistedArt?.title || u.untitledDraft;
      const href = draftId ? `#/articles/${draftId}` : '#/articles/new';
      if (draft.cover_media_id === item.id && persistedArt?.cover_media_id !== item.id) {
        push(u.localDraftCover(draftTitle), href);
      }
      const draftBody = String(draft.body_markdown || '');
      if (draftBody && needles.length && needles.some((n) => draftBody.includes(n))) {
        const persistedBody = String(persistedArt?.body_markdown || '');
        const alreadyInPersisted = persistedBody && needles.some((n) => persistedBody.includes(n));
        if (!alreadyInPersisted) {
          push(u.localDraftBody(draftTitle), href);
        }
      }
    }
  }

  return links;
}

/** 绑定媒体库页全局快捷键（ESC 关抓取预览、方向键翻页、剪贴板粘贴直传）与点击外部关闭预览 */
export function bindMediaShortcuts({
  root,
  signal,
  getTab,
  getLibPaging,
  getExtPaging,
  goLibPage,
  goExtPage,
  isPreviewOpen,
  closePreview,
  uploadFiles,
}) {
  const opts = { signal };

  document.addEventListener(
    'mousedown',
    (event) => {
      if (!isPreviewOpen()) return;
      const zone = root.$('#fetch-zone');
      if (zone && !event.composedPath().includes(zone)) {
        closePreview();
      }
    },
    opts,
  );

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && isPreviewOpen()) {
        closePreview();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        document.querySelector('yukilog-confirm-modal[open]') ||
        root.$('#media-similar-modal')?.open ||
        root.$('#media-video-modal')?.open ||
        root.$('#media-rename-modal')?.open
      ) {
        return;
      }
      const target = e.composedPath?.()[0];
      const tag = target?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;

      const tab = getTab();
      if (tab === 'library') {
        const { page, totalPages } = getLibPaging();
        if (e.key === 'ArrowLeft' && page > 1) {
          e.preventDefault();
          goLibPage(page - 1);
        } else if (e.key === 'ArrowRight' && page < totalPages) {
          e.preventDefault();
          goLibPage(page + 1);
        }
      } else if (tab === 'external') {
        const { page, totalPages } = getExtPaging();
        if (e.key === 'ArrowLeft' && page > 1) {
          e.preventDefault();
          goExtPage(page - 1);
        } else if (e.key === 'ArrowRight' && page < totalPages) {
          e.preventDefault();
          goExtPage(page + 1);
        }
      }
    },
    opts,
  );

  window.addEventListener(
    'paste',
    (event) => {
      if (getTab() !== 'library') return;
      const target = event.composedPath?.()[0];
      const tag = target?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      const files = [...(event.clipboardData?.files || [])].filter(
        (f) => f.type.startsWith('image/') || f.type.startsWith('video/') || f.type.startsWith('audio/'),
      );
      if (files.length) {
        event.preventDefault();
        uploadFiles(files);
      }
    },
    opts,
  );
}
