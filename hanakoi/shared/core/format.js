/** 通用格式化与 Slug 工具（零外部依赖）。 */

import { COMMON_COPY } from '../copy/common.js';

export function formatDate(iso, { withTime = false } = {}) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  if (!withTime) return `${y}-${m}-${d}`;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function formatDotDate(iso) {
  return formatDate(iso).replaceAll('-', ' · ');
}

export function formatMonthDay(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${m}.${d}`;
}

export function textFromHtml(htmlText) {
  const doc = new DOMParser().parseFromString(String(htmlText ?? ''), 'text/html');
  return (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
}

export function relTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  const min = Math.floor(diffSec / 60);
  if (min < 1) return COMMON_COPY.time.justNow;
  if (min < 60) return COMMON_COPY.time.minutesAgo(min);
  const hours = Math.floor(min / 60);
  if (hours < 24) return COMMON_COPY.time.hoursAgo(hours);
  const days = Math.floor(hours / 24);
  if (days < 7) return COMMON_COPY.time.daysAgo(days);
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return COMMON_COPY.time.weeksAgo(weeks);
  return formatDotDate(iso);
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 ** 3)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 ** 2)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

export function slugify(input) {
  return String(input ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function truncate(text, max = 80) {
  const trimmed = String(text ?? '').trim();
  const chars = [...trimmed];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : trimmed;
}

/** 将任意 URL 安全转义为 CSS `url("...")` 值（转义反斜杠/双引号并剔除换行），供运行时 style 赋值使用。 */
export function cssUrl(url) {
  if (!url) return '';
  const safe = String(url).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r|\n/g, '');
  return `url("${safe}")`;
}
