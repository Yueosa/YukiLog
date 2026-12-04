/** 系列本机阅读进度（沿用线上键名 yukilog.seriesRead，无缝继承历史已读记录）。 */

const SERIES_READ_KEY = 'yukilog.seriesRead';

export function loadSeriesRead() {
  try {
    const raw = localStorage.getItem(SERIES_READ_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (Array.isArray(val)) {
        const slugs = [...new Set(val.filter((item) => typeof item === 'string'))];
        if (slugs.length) out[key] = slugs;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function markChapterRead(seriesSlug, articleSlug) {
  if (!seriesSlug || !articleSlug) return loadSeriesRead();
  const map = loadSeriesRead();
  const current = map[seriesSlug] || [];
  if (current.includes(articleSlug)) return map;
  map[seriesSlug] = [...current, articleSlug];
  try {
    localStorage.setItem(SERIES_READ_KEY, JSON.stringify(map));
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
  return map;
}

export function countReadChapters(map, seriesSlug, chapterSlugs) {
  const read = map[seriesSlug];
  if (!read?.length) return 0;
  const known = new Set(chapterSlugs);
  return read.filter((slug) => known.has(slug)).length;
}

export function nextUnreadIndex(chapterSlugs, readSlugs) {
  const read = new Set(readSlugs || []);
  return chapterSlugs.findIndex((slug) => !read.has(slug));
}
