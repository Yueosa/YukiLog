/**
 * 文章分享菜单与本文/小节锚点链接复制控制器（article/share-popover.js）。
 * - 负责 #dock-share-menu 与 #article-share-menu 选项注入与动作派发（海报/二维码/原生分享/复制链接）；
 * - 封装剪贴板写入兜底、本文规范 URL 复制以及 <yukilog-prose> 小节标题锚点复制反馈。
 */

import { html } from '../../../shared/core/html.js';
import {
  ARTICLE_SHARE_ITEMS,
  handleArticleShareAction,
} from '../../../shared/core/yukilog-share.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';
import { toast } from '../../../shared/ui/toast.js';

function showShareToast(msg, tone) {
  if (tone === 'success') toast.success(msg);
  else if (tone === 'error') toast.error(msg);
  else toast.info(msg);
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** 渲染阅读工具栏上的圆形分享操作菜单按钮。 */
export function renderDockShareMenu() {
  return html`
    <yukilog-action-menu
      id="dock-share-menu"
      variant="dock"
      align="right"
      icon="share"
      data-tip="${COMMON_COPY.share.articleAriaLabel}"
      aria-label="${COMMON_COPY.share.articleAriaLabel}"
    ></yukilog-action-menu>
  `;
}

/** 关闭阅读工具栏分享菜单。 */
export function closeDockShareMenu(root) {
  const dockShare = root?.querySelector('#dock-share-menu');
  if (dockShare) dockShare.open = false;
}

/** 复制本文规范链接。 */
export async function copyCanonicalArticleUrl(slug) {
  const c = PUBLIC_COPY.articles;
  const cleanUrl = `${window.location.origin}/articles/${encodeURIComponent(slug || '')}`;
  if (await copyTextToClipboard(cleanUrl)) {
    toast.success(c.linkCopied);
  } else {
    toast.error(c.copyFailed);
  }
}

/** 复制正文指定小节标题锚点链接并点亮标题已复制反馈。 */
export async function copyArticleHeadingUrl(slug, anchorId, button, prose) {
  if (!slug || !anchorId) return;
  const cleanUrl = `${window.location.origin}/articles/${encodeURIComponent(slug)}#${encodeURIComponent(anchorId)}`;
  if (await copyTextToClipboard(cleanUrl)) {
    prose?.markHeadingCopied?.(button);
    toast.success(COMMON_COPY.share.headingLinkCopied);
  } else {
    toast.error(PUBLIC_COPY.articles.copyFailed);
  }
}

/** 绑定复制链接按钮、正文小节锚点分享与双分享菜单（底部胶囊 + 悬浮工具栏）。 */
export function bindArticleShareControls(root, signal, { getArticle, getMetrics, getSite, getProse } = {}) {
  if (!root) return;
  const opts = { signal };

  for (const btn of root.querySelectorAll('[data-act="copy-link"]')) {
    btn.addEventListener(
      'click',
      () => void copyCanonicalArticleUrl(getArticle?.()?.slug),
      opts,
    );
  }

  getProse?.()?.addEventListener(
    'heading-share',
    (e) => void copyArticleHeadingUrl(getArticle?.()?.slug, e.detail?.id, e.detail?.button, getProse?.()),
    opts,
  );

  const menus = [
    root.querySelector('#article-share-menu'),
    root.querySelector('#dock-share-menu'),
  ].filter(Boolean);
  for (const shareMenu of menus) {
    shareMenu.items = ARTICLE_SHARE_ITEMS;
    shareMenu.addEventListener(
      'select',
      async (e) => {
        const art = getArticle?.();
        if (!art) return;
        const metrics = getMetrics?.();
        shareMenu.toggleAttribute('busy', true);
        try {
          await handleArticleShareAction(e.detail?.id, {
            article: {
              ...art,
              bodyHtml: art.bodyHtml || art.html || '',
              views: metrics?.view_count ?? art.views,
            },
            site: getSite?.() || {},
            onToast: showShareToast,
          });
        } finally {
          shareMenu.removeAttribute('busy');
        }
      },
      opts,
    );
  }
}
