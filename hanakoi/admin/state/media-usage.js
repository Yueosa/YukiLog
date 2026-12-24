/**
 * 管理端共享媒体用途分类引擎：
 * 根据站点设置、文章、系列、动态、友链与正文引用，为所有媒体文件计算真实用途归类与引用明细，
 * 供「媒体库页面」与「全站共享 <yukilog-media-picker> 封面选择器」统一复用。
 */

import { ADMIN_COPY } from '../../shared/copy/admin.js';

export const SIMILAR_HASH_MAX_DISTANCE = 8;

export const MEDIA_CATEGORY_ORDER = Object.freeze([
  'all',
  'unused',
  'used',
  'similar',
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

export function parsePerceptualHash(hex) {
  if (!hex || typeof hex !== 'string') return null;
  try {
    return BigInt(`0x${hex}`);
  } catch {
    return null;
  }
}

export function hashDistance(a, b) {
  let x = a ^ b;
  let count = 0;
  while (x > 0n) {
    x &= x - 1n;
    count += 1;
  }
  return count;
}

export function similarityPercent(distance) {
  return Math.floor((Math.max(0, 64 - Math.min(64, distance)) * 100) / 64);
}

export function describeMediaRefs(item) {
  const refs = Array.isArray(item?._refs) ? item._refs : [];
  if (!refs.length) return '';
  if (refs.length <= 2) return refs.join('、');
  return `${refs.slice(0, 2).join('、')} 等 ${refs.length} 处`;
}

export function matchesMediaCategory(item, category) {
  if (!category || category === 'all') return true;
  if (category === 'unused') return !item._isUsed;
  if (category === 'used') return Boolean(item._isUsed);
  if (category === 'similar') return Boolean(item._similarPeers?.length);
  return Array.isArray(item._usages) && item._usages.includes(category);
}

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

  // 计算 64 位感知哈希两两汉明距离，找出视觉高度相似的图片并按连通簇分组，便于成对清理
  const hashed = [];
  for (let i = 0; i < list.length; i += 1) {
    const h = parsePerceptualHash(list[i].perceptual_hash);
    if (h !== null) hashed.push({ idx: i, id: list[i].id, hash: h });
  }
  const peersByIdx = new Map();
  const parent = new Map();
  const findRoot = (x) => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r);
    let cur = x;
    while (parent.has(cur) && parent.get(cur) !== r) {
      const next = parent.get(cur);
      parent.set(cur, r);
      cur = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (let i = 0; i < hashed.length; i += 1) {
    for (let j = i + 1; j < hashed.length; j += 1) {
      const dist = hashDistance(hashed[i].hash, hashed[j].hash);
      if (dist > SIMILAR_HASH_MAX_DISTANCE) continue;
      const pct = similarityPercent(dist);
      const a = hashed[i];
      const b = hashed[j];
      if (!parent.has(a.idx)) parent.set(a.idx, a.idx);
      if (!parent.has(b.idx)) parent.set(b.idx, b.idx);
      union(a.idx, b.idx);
      let pa = peersByIdx.get(a.idx);
      if (!pa) {
        pa = [];
        peersByIdx.set(a.idx, pa);
      }
      pa.push({ id: b.id, distance: dist, similarity: pct });
      let pb = peersByIdx.get(b.idx);
      if (!pb) {
        pb = [];
        peersByIdx.set(b.idx, pb);
      }
      pb.push({ id: a.id, distance: dist, similarity: pct });
    }
  }
  const clusterOrder = new Map();
  let nextCluster = 1;

  return list.map((item, idx) => {
    const found = usageMap.get(item.id);
    const ordered = found
      ? MEDIA_GROUP_ORDER.filter((key) => found.has(key))
      : ['unused'];
    const primary = ordered[0] || 'unused';
    const refs = refMap.get(item.id) || [];
    const peers = peersByIdx.get(idx) || [];
    if (peers.length > 1) peers.sort((a, b) => a.distance - b.distance);
    let cluster = 0;
    if (peers.length) {
      const root = findRoot(idx);
      if (!clusterOrder.has(root)) clusterOrder.set(root, nextCluster++);
      cluster = clusterOrder.get(root);
    }
    return {
      ...item,
      _usages: ordered,
      _isUsed: Boolean(found),
      _primaryCategory: primary,
      _primaryLabel: categoryLabel(primary),
      _refs: refs,
      _similarPeers: peers,
      _similarCluster: cluster,
      _bestSimilarity: peers.length ? peers[0].similarity : 0,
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
    if (item._isUsed) counts.set('used', (counts.get('used') || 0) + 1);
    if (item._similarPeers?.length) counts.set('similar', (counts.get('similar') || 0) + 1);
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
