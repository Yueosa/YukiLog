/**
 * <yukilog-comment-thread variant="article|compact" allow-comments owner-avatar-url="...">：
 * 公开站文章详情与动态页共享嵌套评论树组件。
 * - 统一收容两级楼中楼嵌套渲染、三级回复 @被回复人 徽标、待审本地乐观回显、blob: 预览图生命周期管理；
 * - 统一收容 <yukilog-avatar> 多级候选链 + <yukilog-comment-images> 灯箱缩略图；
 * - 支持 #comment-<id> 精准滚动定位与脉冲高亮（绝不写入或污染地址栏 URL hash！）；
 * - 点击「回复」派发 reply 事件并可直接联动绑定的 <yukilog-comment-composer>。
 */

import '../../shared/components/avatar.js';
import '../../shared/components/badge.js';
import '../../shared/components/button.js';
import '../../shared/components/comment-images.js';
import '../../shared/components/empty.js';
import '../../shared/components/icon.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { escapeHtml, html, rawHtml } from '../../shared/core/html.js';
import { buildCommentAvatarChain, hostOfUrl } from '../../shared/core/avatar.js';
import { resolveCommentAvatarCandidates } from '../../shared/core/comment-avatar.js';
import { formatDate, relTime } from '../../shared/core/format.js';
import { animateEntrance, animateStagger, isReducedMotion } from '../../shared/core/motion.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';

const sheet = await loadStyleSheet(new URL('./comment-thread.css', import.meta.url));

export class YukilogCommentThread extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = [
    'variant',
    'allow-comments',
    'owner-avatar-url',
    'loading',
    'unselected',
  ];

  #comments = [];
  #site = null;
  #composer = null;
  #beforeProgrammaticScroll = null;
  #localBlobUrls = [];
  #renderAbort = null;
  #anchorPulseTimer = 0;
  #anchorCalibrateTimer = 0;

  get variant() {
    return this.getAttribute('variant') === 'compact' ? 'compact' : 'article';
  }
  set variant(val) {
    this.setAttribute('variant', val === 'compact' ? 'compact' : 'article');
  }

  get allowComments() {
    return this.getAttribute('allow-comments') !== 'false';
  }
  set allowComments(val) {
    this.setAttribute('allow-comments', val === false ? 'false' : 'true');
  }

  get loading() {
    return this.hasAttribute('loading');
  }
  set loading(val) {
    this.toggleAttribute('loading', Boolean(val));
  }

  get unselected() {
    return this.hasAttribute('unselected');
  }
  set unselected(val) {
    this.toggleAttribute('unselected', Boolean(val));
  }

  get site() {
    return this.#site;
  }
  set site(val) {
    if (this.#site === val) return;
    this.#site = val;
    this.requestRender();
  }

  get composer() {
    return this.#composer;
  }
  set composer(el) {
    this.#composer = el || null;
  }

  get beforeProgrammaticScroll() {
    return this.#beforeProgrammaticScroll;
  }
  set beforeProgrammaticScroll(fn) {
    this.#beforeProgrammaticScroll = typeof fn === 'function' ? fn : null;
  }

  get comments() {
    return this.#comments;
  }
  set comments(val) {
    this.#comments = Array.isArray(val) ? val : [];
    if (this.isConnected) this.updateNow();
  }

  onDisconnect() {
    this.#renderAbort?.abort();
    this.#renderAbort = null;
    clearTimeout(this.#anchorPulseTimer);
    clearTimeout(this.#anchorCalibrateTimer);
    this.revokeLocalBlobs();
  }

  /** 释放所有本地待审评论附图的 blob: 预览 URL。 */
  revokeLocalBlobs() {
    for (const url of this.#localBlobUrls) {
      URL.revokeObjectURL(url);
    }
    this.#localBlobUrls = [];
  }

  /** 生成待审核评论的本地乐观回显条目（自动纳管附图 blob: 生命周期与多级头像候选链）。 */
  async createPendingComment({
    id = '',
    displayName = '',
    email = '',
    website = '',
    content = '',
    replyTo = null,
    files = [],
  } = {}) {
    const localImages = Array.from(files || []).map((file) => {
      const blobUrl = URL.createObjectURL(file);
      this.#localBlobUrls.push(blobUrl);
      return {
        url: blobUrl,
        thumbUrl: blobUrl,
        mediaType: file.type || '',
      };
    });
    const avatarCandidates = await resolveCommentAvatarCandidates({
      email,
      website,
      isOwner: false,
    });
    return {
      id: String(id || `local-${Date.now()}`),
      parentId: replyTo?.rootId || null,
      replyToCommentId: replyTo?.targetId || null,
      replyToName: replyTo?.name || null,
      displayName: String(displayName || '').trim(),
      email: String(email || '').trim() || null,
      website: String(website || '').trim() || null,
      avatarUrl: avatarCandidates[0] || '',
      avatarFallbacks: avatarCandidates.slice(1),
      isOwner: false,
      contentHtml: escapeHtml(String(content || '').trim()),
      images: localImages,
      createdAt: new Date().toISOString(),
      isPendingLocal: true,
    };
  }

  /** 生成待审核评论并直接追加到当前评论树。 */
  async appendPendingComment(payload) {
    const localComment = await this.createPendingComment(payload);
    this.#comments = [...this.#comments, localComment];
    if (this.isConnected) this.updateNow();
    return localComment;
  }

  hasComment(commentId) {
    if (!commentId) return false;
    return Boolean(this.$(`#comment-${CSS.escape(String(commentId))}`));
  }

  /** 精准滚动至 #comment-<id> 并播放脉冲高亮（严禁写入或污染地址栏 URL hash！）。 */
  focusComment(commentId, { smooth = true, pulse = true, calibrate = false } = {}) {
    if (!commentId) return false;
    const el = this.$(`#comment-${CSS.escape(String(commentId))}`);
    if (!el) return false;

    const doScroll = (behavior) => {
      if (!this.isConnected || !el.isConnected) return;
      this.#beforeProgrammaticScroll?.();
      el.scrollIntoView({ behavior, block: 'center' });
    };

    requestAnimationFrame(() => {
      if (!this.isConnected || !el.isConnected) return;
      doScroll(smooth && !isReducedMotion() ? 'smooth' : 'instant');
      if (pulse) {
        clearTimeout(this.#anchorPulseTimer);
        el.classList.remove('is-anchor-hit');
        void el.offsetWidth;
        el.classList.add('is-anchor-hit');
        this.#anchorPulseTimer = setTimeout(() => {
          el.classList.remove('is-anchor-hit');
        }, 2400);
      }
      if (calibrate) {
        clearTimeout(this.#anchorCalibrateTimer);
        this.#anchorCalibrateTimer = setTimeout(() => {
          doScroll('instant');
        }, 320);
      }
    });
    return true;
  }

  playEntrance(opts = { dx: 12, dy: 10, stagger: 34, duration: 420, delayBase: 250, scale: 0.99 }) {
    const items = this.$$('.cm-list > .cm-item').slice(0, 8);
    if (items.length) animateEntrance(items, opts);
  }

  playStagger(opts = { direction: 0, stagger: 28, distance: 12 }) {
    const items = this.$$('.cm-list > .cm-item');
    if (items.length) animateStagger(items, opts);
  }

  template() {
    const isCompact = this.variant === 'compact';
    const cmCopy = PUBLIC_COPY.comments;
    const dCopy = PUBLIC_COPY.dynamics;

    if (isCompact) {
      if (this.unselected) {
        return html`<div class="cm-empty-box"><span>${dCopy.selectToViewComments}</span></div>`;
      }
      if (this.loading) {
        return html`<yukilog-skeleton lines="4" height="22"></yukilog-skeleton>`;
      }
    }

    const roots = this.#comments.filter((item) => !item.parentId);
    if (!roots.length) {
      return isCompact
        ? html`
            <div class="cm-empty-box">
              <yukilog-icon name="comment" size="26"></yukilog-icon>
              <span>${dCopy.emptyComments}</span>
            </div>
          `
        : html`<p class="cm-empty-note">${cmCopy.empty}</p>`;
    }

    const childrenByParent = new Map();
    for (const item of this.#comments) {
      if (!item.parentId) continue;
      const list = childrenByParent.get(item.parentId) || [];
      list.push(item);
      childrenByParent.set(item.parentId, list);
    }

    const canReply = this.allowComments;
    const renderRow = (item, rootId, isChild) => {
      const isOwner = Boolean(item.isOwner);
      const host = hostOfUrl(item.website);
      const avatarSize = isCompact ? (isChild ? 'xs' : 'sm') : (isChild ? 'sm' : 'md');
      const fullTime = formatDate(item.createdAt, { withTime: true });
      const timeHtml = isCompact
        ? html`<time data-tip="${fullTime}">${relTime(item.createdAt)}</time>`
        : html`<time>${fullTime}</time>`;

      return html`
        <div class="cm-row">
          <yukilog-avatar
            class="cm-avatar"
            size="${avatarSize}"
            name="${item.displayName}"
            data-cm-avatar="${item.id}"
          ></yukilog-avatar>
          <div class="cm-main">
            <div class="cm-head">
              ${item.website
                ? html`<a class="cm-name" href="${item.website}" target="_blank" rel="ugc nofollow noopener noreferrer">${item.displayName}</a>`
                : html`<span class="cm-name">${item.displayName}</span>`}
              ${isOwner ? html`<yukilog-badge size="xs" tone="secondary">${PUBLIC_COPY.articles.ownerBadge}</yukilog-badge>` : ''}
              ${item.replyToName ? html`<yukilog-badge size="xs" tone="primary">${cmCopy.replyToBadge(item.replyToName)}</yukilog-badge>` : ''}
              ${item.isPendingLocal ? html`<yukilog-badge size="xs" tone="warn">${cmCopy.pendingLocalBadge}</yukilog-badge>` : ''}
              ${timeHtml}
              ${canReply && !item.isPendingLocal
                ? html`<yukilog-button
                    size="xs"
                    tone="ghost"
                    pill
                    class="cm-reply-btn"
                    data-reply-root="${rootId}"
                    data-reply-target="${item.id}"
                    data-rname="${item.displayName}"
                  >${cmCopy.reply}</yukilog-button>`
                : ''}
            </div>
            ${item.website || item.email
              ? html`
                  <div class="cm-meta">
                    ${item.website
                      ? html`
                          <a class="cm-meta-item is-link" href="${item.website}" target="_blank" rel="ugc nofollow noopener noreferrer">
                            <yukilog-icon name="globe" size="11"></yukilog-icon>
                            <span>${host || item.website}</span>
                          </a>
                        `
                      : ''}
                    ${item.email
                      ? html`
                          <span class="cm-meta-item">
                            <yukilog-icon name="mail" size="11"></yukilog-icon>
                            <span>${item.email}</span>
                          </span>
                        `
                      : ''}
                  </div>
                `
              : ''}
            ${item.contentHtml ? html`<p class="cm-text">${rawHtml(item.contentHtml)}</p>` : ''}
            ${item.images?.length
              ? html`<yukilog-comment-images ${isCompact ? 'compact' : ''} class="cm-media" alt="${cmCopy.imageAlt}" data-cm-imgs="${item.id}"></yukilog-comment-images>`
              : ''}
          </div>
        </div>
      `;
    };

    return html`
      <ol class="cm-list ${isCompact ? 'is-compact' : 'is-article'}">
        ${roots.map((root) => {
          const replies = childrenByParent.get(root.id) || [];
          return html`
            <li class="cm-item ${root.isPendingLocal ? 'is-pending-local' : ''}" id="comment-${root.id}">
              ${renderRow(root, root.id, false)}
              ${replies.length
                ? html`
                    <ol class="cm-children">
                      ${replies.map(
                        (child) => html`
                          <li class="cm-child-item ${child.isPendingLocal ? 'is-pending-local' : ''}" id="comment-${child.id}">
                            ${renderRow(child, root.id, true)}
                          </li>
                        `,
                      )}
                    </ol>
                  `
                : ''}
            </li>
          `;
        })}
      </ol>
    `;
  }

  onRendered() {
    this.#renderAbort?.abort();
    this.#renderAbort = new AbortController();
    const { signal } = this.#renderAbort;

    if (!this.#comments.length) return;
    const ownerAvatarUrl =
      this.#site?.avatarUrl || this.getAttribute('owner-avatar-url') || '';
    const byId = new Map(this.#comments.map((item) => [String(item.id), item]));

    for (const avatarEl of this.$$('yukilog-avatar[data-cm-avatar]')) {
      const item = byId.get(avatarEl.dataset.cmAvatar);
      if (item) {
        avatarEl.urls = buildCommentAvatarChain(item, { ownerAvatarUrl });
      }
    }
    for (const imgEl of this.$$('yukilog-comment-images[data-cm-imgs]')) {
      const item = byId.get(imgEl.dataset.cmImgs);
      if (item?.images?.length) {
        imgEl.images = item.images;
      }
    }

    for (const btn of this.$$('[data-reply-root]')) {
      btn.addEventListener(
        'click',
        () => {
          const detail = {
            rootId: btn.dataset.replyRoot,
            targetId: btn.dataset.replyTarget,
            name: btn.dataset.rname,
          };
          this.emit('reply', detail);
          if (this.#composer) {
            this.#composer.setReplyTarget(detail, {
              focus: true,
              scroll: this.variant === 'article',
            });
          }
        },
        { signal },
      );
    }
  }
}

defineElement('yukilog-comment-thread', YukilogCommentThread);
