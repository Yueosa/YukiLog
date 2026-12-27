/**
 * 管理端共享媒体用途分类引擎：
 * 根据站点设置、文章、系列、动态、友链与正文引用，为所有媒体文件计算真实用途归类与引用明细，
 * 供「媒体库页面」与「全站共享 <yukilog-media-picker> 封面选择器」统一复用。
 */

import { ADMIN_COPY } from '../../shared/copy/admin.js';

export const MEDIA_CATEGORY_ORDER = Object.freeze([
  'all',
  'unused',
  'used',
  'similar',
  'confirmed',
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

export function describeMediaRefs(item) {
  const refs = Array.isArray(item?._refs) ? item._refs : [];
  if (!refs.length) return '';
  const c = ADMIN_COPY.media;
  if (refs.length <= 2) return refs.join(c.refsJoiner);
  return c.refsMore(refs.slice(0, 2).join(c.refsJoiner), refs.length);
}

export function matchesMediaCategory(item, category) {
  if (!category || category === 'all') return true;
  if (category === 'unused') return !item._isUsed;
  if (category === 'used') return Boolean(item._isUsed);
  if (category === 'similar') return Boolean(item._similarPeers?.length);
  if (category === 'confirmed') return Boolean(item._confirmedPeers?.length);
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

  // 直接消费后端多维视觉指纹（128 位双向 H+V dHash + 8×8 RGB 网格 + 宽高比）产出的 similar_peers，
  // 并在当前列表内自动对称补边、剔除已删除项并按连通簇分组，保证前后端判定口径唯一一致。
  const idxById = new Map();
  for (let i = 0; i < list.length; i += 1) idxById.set(list[i].id, i);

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
  const addEdge = (fromIdx, toId, distance, similarity) => {
    let arr = peersByIdx.get(fromIdx);
    if (!arr) {
      arr = [];
      peersByIdx.set(fromIdx, arr);
    }
    if (!arr.some((p) => p.id === toId)) {
      arr.push({ id: toId, distance, similarity });
    }
  };

  for (let i = 0; i < list.length; i += 1) {
    const rawPeers = Array.isArray(list[i].similar_peers) ? list[i].similar_peers : [];
    for (const peer of rawPeers) {
      const j = idxById.get(peer?.id);
      if (j === undefined || j === i) continue;
      if (!parent.has(i)) parent.set(i, i);
      if (!parent.has(j)) parent.set(j, j);
      union(i, j);
      const dist = Number(peer.distance) || 0;
      const sim = Number(peer.similarity) || 0;
      addEdge(i, list[j].id, dist, sim);
      addEdge(j, list[i].id, dist, sim);
    }
  }
  const clusterOrder = new Map();
  let nextCluster = 1;

  // 同步构建人工「确认同图」多版本连通分组（confirmed_peers）
  const confirmedByIdx = new Map();
  const cParent = new Map();
  const findCRoot = (x) => {
    let r = x;
    while (cParent.has(r) && cParent.get(r) !== r) r = cParent.get(r);
    let cur = x;
    while (cParent.has(cur) && cParent.get(cur) !== r) {
      const next = cParent.get(cur);
      cParent.set(cur, r);
      cur = next;
    }
    return r;
  };
  const unionC = (a, b) => {
    const ra = findCRoot(a);
    const rb = findCRoot(b);
    if (ra !== rb) cParent.set(rb, ra);
  };
  const addConfirmedEdge = (fromIdx, toId) => {
    let arr = confirmedByIdx.get(fromIdx);
    if (!arr) {
      arr = [];
      confirmedByIdx.set(fromIdx, arr);
    }
    if (!arr.includes(toId)) arr.push(toId);
  };

  for (let i = 0; i < list.length; i += 1) {
    const rawConfirmed = Array.isArray(list[i].confirmed_peers) ? list[i].confirmed_peers : [];
    for (const peerId of rawConfirmed) {
      const j = idxById.get(peerId);
      if (j === undefined || j === i) continue;
      if (!cParent.has(i)) cParent.set(i, i);
      if (!cParent.has(j)) cParent.set(j, j);
      unionC(i, j);
      addConfirmedEdge(i, list[j].id);
      addConfirmedEdge(j, list[i].id);
    }
  }
  const confirmedGroupOrder = new Map();
  let nextConfirmedGroup = 1;

  return list.map((item, idx) => {
    const found = usageMap.get(item.id);
    const ordered = found
      ? MEDIA_GROUP_ORDER.filter((key) => found.has(key))
      : ['unused'];
    const primary = ordered[0] || 'unused';
    const refs = refMap.get(item.id) || [];
    const peers = peersByIdx.get(idx) || [];
    if (peers.length > 1) {
      peers.sort((a, b) => (b.similarity - a.similarity) || (a.distance - b.distance));
    }
    let cluster = 0;
    if (peers.length) {
      const root = findRoot(idx);
      if (!clusterOrder.has(root)) clusterOrder.set(root, nextCluster++);
      cluster = clusterOrder.get(root);
    }
    const confirmedPeers = confirmedByIdx.get(idx) || [];
    let confirmedGroup = 0;
    if (confirmedPeers.length) {
      const root = findCRoot(idx);
      if (!confirmedGroupOrder.has(root)) confirmedGroupOrder.set(root, nextConfirmedGroup++);
      confirmedGroup = confirmedGroupOrder.get(root);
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
      _confirmedPeers: confirmedPeers,
      _confirmedGroup: confirmedGroup,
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
    if (item._confirmedPeers?.length) counts.set('confirmed', (counts.get('confirmed') || 0) + 1);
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
