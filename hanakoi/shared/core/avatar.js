/**
 * 评论/脉搏头像多级回退链与站点域名解析工具（零外部依赖）。
 * - 站长已鉴权评论（`isOwner` / `is_owner`）优先使用站点配置的站点头像，杜绝凭昵称冒用；
 * - 按后端提供的多级候选链（QQ 头像 → Cravatar → WeAvatar → Gravatar → GitHub 头像 → 站点 favicon .ico/.png/.svg）依次尝试，
 *   全部失败后自动移除 `<img>` 以露出底层首字母渐变圆牌；
 * - 所有外链头像统一携带 `referrerpolicy="no-referrer"`，避免防盗链误伤。
 */

import { html } from './html.js';

/** 提取 URL 主机名用于展示（非法 URL 返回空串）。 */
export function hostOfUrl(url) {
  if (!url) return '';
  try {
    return new URL(String(url)).hostname || '';
  } catch {
    return '';
  }
}

/**
 * 构造去重后的有序头像候选 URL 列表。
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

/** 渲染带多级回退元数据与 no-referrer 的头像 `<img>` 模板片段。 */
export function renderAvatarImg(urls) {
  if (!Array.isArray(urls) || !urls.length) return '';
  const [primary, ...rest] = urls;
  return html`<img
    src="${primary}"
    alt=""
    loading="lazy"
    referrerpolicy="no-referrer"
    data-avatar-img
    data-avatar-fallbacks="${rest.length ? JSON.stringify(rest) : ''}"
  >`;
}

/**
 * 为容器内所有 `img[data-avatar-img]` 绑定顺序回退监听：
 * 加载失败时按序切换下一候选地址，候选耗尽后移除 `<img>` 显露首字占位。
 * @param {ParentNode | null | undefined} scope
 * @param {{ signal?: AbortSignal }} [options]
 */
export function bindAvatarFallbacks(scope, { signal } = {}) {
  if (!scope) return;
  const listenerOpts = signal ? { signal } : undefined;
  for (const img of scope.querySelectorAll('img[data-avatar-img]')) {
    img.addEventListener(
      'error',
      () => {
        let queue = [];
        const raw = img.dataset.avatarFallbacks || '';
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) queue = parsed.filter(Boolean);
          } catch {
            queue = [];
          }
        }
        const next = queue.shift();
        if (next) {
          img.dataset.avatarFallbacks = queue.length ? JSON.stringify(queue) : '';
          img.src = next;
        } else {
          img.remove();
        }
      },
      listenerOpts,
    );
  }
}
