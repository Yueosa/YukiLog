/**
 * 管理端共享媒体用途分类引擎：
 * 根据站点设置、文章、系列、动态、友链与正文引用，为所有媒体文件计算真实用途归类与引用明细，
 * 供「媒体库页面」与「全站共享 <yukilog-media-picker> 封面选择器」统一复用。
 */

import { ADMIN_COPY } from '../../shared/copy/admin.js';

export const MEDIA_CATEGORY_ORDER = Object.freeze([
  'all',
  'unused',
  'hero',
  'masthead',
  'article_cover',
  'series_cover',
  'dynamic',
  'inline',
  'avatar',
]);

export const MEDIA_GROUP_ORDER = Object.freeze([
  'unused',
  'hero',
  'masthead',
  'article_cover',
  'series_cover',
  'dynamic',
  'inline',
  'avatar',
]);

export function categoryLabel(key) {
  return ADMIN_COPY.media.categories[key] || key;
}

function addUsage(usageMap, refMap, mediaId, category, refText) {
  if (!mediaId) return;
  let cats = usageMap.get(mediaId);
  if (!cats) {
    cats = new Set();
    usageMap.set(mediaId, cats);
  }
  cats.add(category);

  if (refText) {
    let refs = refMap.get(mediaId);
    if (!refs) {
      refs = [];
      refMap.set(mediaId, refs);
    }
    if (!refs.includes(refText)) refs.push(refText);
  }
}

/**
 * 为媒体列表附加上下文用途元数据（返回浅克隆数组，不污染原始 store 项）：
 * - _usages: string[]（可能包含多个用途，未使用时为 ['unused']）
 * - _primaryCategory: string（主用途键）
 * - _primaryLabel: string（主用途中文名）
 * - _refs: string[]（人类可读引用清单）
 */
export function classifyMediaList(mediaList, store) {
  const list = Array.isArray(mediaList) ? mediaList : [];
  const usageMap = new Map();
  const refMap = new Map();

  const u = ADMIN_COPY.media.usageLabels;
  const settings = store?.settings;
  if (settings) {
    const heroList = Array.isArray(settings.heroBackgroundMediaIds) ? settings.heroBackgroundMediaIds : [];
    for (const entry of heroList) {
      const id = typeof entry === 'string' ? entry : entry?.mediaId;
      addUsage(usageMap, refMap, id, 'hero', categoryLabel('hero'));
    }
    if (settings.mastheadMediaId) {
      addUsage(usageMap, refMap, settings.mastheadMediaId, 'masthead', categoryLabel('masthead'));
    }
    if (settings.avatarMediaId) {
      addUsage(usageMap, refMap, settings.avatarMediaId, 'avatar', u.siteAvatar);
    }
  }

  for (const art of store?.articles || []) {
    if (art.cover_media_id) {
      addUsage(usageMap, refMap, art.cover_media_id, 'article_cover', u.articleCover(art.title));
    }
  }

  for (const s of store?.series || []) {
    if (s.cover_media_id) {
      addUsage(usageMap, refMap, s.cover_media_id, 'series_cover', u.seriesCover(s.name));
    }
  }

  for (const dyn of store?.dynamics || []) {
    const snippet = String(dyn.content_markdown || '').replace(/\s+/g, ' ').slice(0, 18);
    for (const m of dyn.media || []) {
      addUsage(usageMap, refMap, m.id, 'dynamic', u.dynamicMedia(snippet || dyn.id.slice(0, 8)));
    }
  }

  for (const fr of store?.friends || []) {
    if (fr.avatar_media_id) {
      addUsage(usageMap, refMap, fr.avatar_media_id, 'avatar', u.friendAvatar(fr.name));
    }
  }

  // 扫描文章与动态正文里的本地 /media/... 引用，避免把正文插图误判为“未使用”
  const inlineCorpus = [];
  for (const art of store?.articles || []) {
    if (art.body_markdown) inlineCorpus.push({ text: art.body_markdown, label: u.articleBody(art.title) });
  }
  for (const dyn of store?.dynamics || []) {
    if (dyn.content_markdown) {
      const snippet = dyn.content_markdown.replace(/\s+/g, ' ').slice(0, 18);
      inlineCorpus.push({ text: dyn.content_markdown, label: u.dynamicBody(snippet) });
    }
  }

  if (inlineCorpus.length) {
    for (const item of list) {
      const needles = [item.url, item.card_url, item.thumb_url].filter(Boolean);
      if (!needles.length) continue;
      for (const entry of inlineCorpus) {
        if (needles.some((u) => entry.text.includes(u))) {
          addUsage(usageMap, refMap, item.id, 'inline', entry.label);
        }
      }
    }
  }

  return list.map((item) => {
    const found = usageMap.get(item.id);
    const ordered = found
      ? MEDIA_GROUP_ORDER.filter((key) => found.has(key))
      : ['unused'];
    const primary = ordered[0] || 'unused';
    const refs = refMap.get(item.id) || [];
    return {
      ...item,
      _usages: ordered,
      _primaryCategory: primary,
      _primaryLabel: categoryLabel(primary),
      _refs: refs,
    };
  });
}

/** 汇总各类用途计数（返回给筛选胶囊条使用）。 */
export function buildMediaCategoryOptions(classified) {
  const list = Array.isArray(classified) ? classified : [];
  const counts = new Map();
  for (const key of MEDIA_CATEGORY_ORDER) counts.set(key, 0);
  counts.set('all', list.length);

  for (const item of list) {
    const usages = Array.isArray(item._usages) && item._usages.length ? item._usages : ['unused'];
    for (const u of usages) {
      counts.set(u, (counts.get(u) || 0) + 1);
    }
  }

  return MEDIA_CATEGORY_ORDER.map((key) => ({
    key,
    label: categoryLabel(key),
    count: counts.get(key) || 0,
  })).filter((opt) => opt.key === 'all' || opt.key === 'unused' || opt.count > 0);
}
