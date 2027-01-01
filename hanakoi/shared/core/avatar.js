/**
 * 评论 / 友链 / 脉搏头像多级回退链与站点域名解析工具（零外部依赖）。
 * - 站长已鉴权评论（`isOwner` / `is_owner`）优先使用站点配置的站点头像，杜绝凭昵称冒用；
 * - 友链头像统一遵循「本地托管媒体 > 外链头像 URL > 站点 favicon（.ico/.png/.svg）」顺序去重保序，
 *   与后端 `service/public_read/site.rs::resolve_friend_avatar_urls` 完全同构。
 */

/** 提取 URL 主机名用于展示（非法 URL 返回空串）。 */
export function hostOfUrl(url) {
  if (!url) return '';
  try {
    return new URL(String(url)).hostname || '';
  } catch {
    return '';
  }
}

/** 提取站点 origin（仅允许 http/https，默认使用 https 规范化裸域名）。 */
function siteOriginOf(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean.includes('://') ? clean : `https://${clean}`);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
      return `https://${parsed.host}`;
    }
  } catch {
    return '';
  }
  return '';
}

/**
 * 构造去重后的有序评论/脉搏头像候选 URL 列表。
 * @param {{ avatarUrl?: string, avatar_url?: string, avatarFallbacks?: string[], avatar_fallbacks?: string[], isOwner?: boolean, is_owner?: boolean }} item
 * @param {{ ownerAvatarUrl?: string }} [options]
 * @returns {string[]}
 */
export function buildCommentAvatarChain(item, { ownerAvatarUrl = '' } = {}) {
  const urls = [];
  const push = (candidate) => {
    const clean = String(candidate || '').trim();
    if (clean && !urls.includes(clean)) urls.push(clean);
  };

  const isOwner = Boolean(item?.isOwner ?? item?.is_owner);
  if (isOwner && ownerAvatarUrl) {
    push(ownerAvatarUrl);
  }
  push(item?.avatarUrl ?? item?.avatar_url);
  const fallbacks = item?.avatarFallbacks ?? item?.avatar_fallbacks;
  if (Array.isArray(fallbacks)) {
    for (const url of fallbacks) push(url);
  }
  return urls;
}

/**
 * 构造去重后的有序友链头像候选 URL 列表（本地媒体 > 外链 > 后端回退链 > 站点 favicon）。
 * @param {{ localUrl?: string, avatarUrl?: string, avatar_url?: string, avatarFallbacks?: string[], avatar_fallbacks?: string[], url?: string, siteUrl?: string }} item
 * @returns {string[]}
 */
export function buildFriendAvatarChain(item = {}) {
  const urls = [];
  const push = (candidate) => {
    const clean = String(candidate || '').trim();
    if (clean && !urls.includes(clean)) urls.push(clean);
  };

  push(item.localUrl);
  push(item.avatarUrl ?? item.avatar_url);
  const fallbacks = item.avatarFallbacks ?? item.avatar_fallbacks;
  if (Array.isArray(fallbacks)) {
    for (const url of fallbacks) push(url);
  }
  const origin = siteOriginOf(item.siteUrl ?? item.url);
  if (origin) {
    push(`${origin}/favicon.ico`);
    push(`${origin}/favicon.png`);
    push(`${origin}/favicon.svg`);
  }
  return urls;
}
