/**
 * <yukilog-comment-composer variant="article|compact" target-type="article|dynamic" target-id="...">：
 * 公开站文章详情与动态页共享评论撰写组件。
 * - 持久化 Shadow DOM 外壳 + 局部状态同步，输入、聚焦、回复、上传图片全程零 DOM 重建、零丢焦；
 * - 统一收容站长身份自动探测（getPublicViewer）、localStorage 访客记忆、实时 <yukilog-comment-preview>、
 *   <yukilog-comment-uploader> 多图粘贴/拖拽/压缩、三级回复（parentId + replyToCommentId + @被回复人）与 Ctrl+Enter 提交；
 * - 100% 复用 <yukilog-input>、<yukilog-textarea>、<yukilog-button>，并拦截全部内部 input/change 冒泡防撞名。
 */

import '../../shared/components/textarea.js';
import '../../shared/components/input.js';
import '../../shared/components/button.js';
import '../../shared/components/icon.js';
import '../../shared/components/comment-preview.js';
import '../../shared/components/comment-uploader.js';
import { toast } from '../../shared/components/toast.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import {
  getPublicViewer,
  loadVisitorIdentity,
  saveVisitorIdentity,
} from '../../shared/core/comment-avatar.js';
import { buildCommentSubmitBody } from '../../shared/core/comment-media.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./comment-composer.css', import.meta.url));

export class YukilogCommentComposer extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['variant', 'target-type', 'target-id', 'owner-avatar-url'];

  #renderedVariant = '';
  #bound = false;
  #site = null;
  #viewer = null;
  #identityTouched = false;
  #expanded = false;
  #blurTimer = 0;
  #dragDepth = 0;
  #submitting = false;
  #replyTo = null;
  #draft = { display_name: '', email: '', website: '', content: '' };

  get variant() {
    return this.getAttribute('variant') === 'compact' ? 'compact' : 'article';
  }
  set variant(val) {
    this.setAttribute('variant', val === 'compact' ? 'compact' : 'article');
  }

  get targetType() {
    return this.getAttribute('target-type') === 'dynamic' ? 'dynamic' : 'article';
  }
  set targetType(val) {
    this.setAttribute('target-type', val === 'dynamic' ? 'dynamic' : 'article');
  }

  get targetId() {
    return (this.getAttribute('target-id') || '').trim();
  }
  set targetId(val) {
    const clean = String(val ?? '').trim();
    if (!clean) this.removeAttribute('target-id');
    else this.setAttribute('target-id', clean);
  }

  get site() {
    return this.#site;
  }
  set site(val) {
    if (this.#site === val) return;
    this.#site = val;
    this.#syncPreview();
  }

  get replyTo() {
    return this.#replyTo ? { ...this.#replyTo } : null;
  }

  onConnect() {
    const saved = loadVisitorIdentity();
    if (!this.#identityTouched) {
      this.#draft.display_name = saved.display_name;
      this.#draft.email = saved.email;
      this.#draft.website = saved.website;
    }
    void this.#initViewerIdentity();
  }

  onDisconnect() {
    clearTimeout(this.#blurTimer);
    this.#blurTimer = 0;
    this.#bound = false;
  }

  attributeChangedCallback(name, oldVal, nextVal) {
    if (oldVal === nextVal) return;
    if (name === 'variant') {
      if (this.isConnected && this.#renderedVariant && this.#renderedVariant !== this.variant) {
        this.#renderedVariant = '';
        this.#bound = false;
        this.requestRender();
      }
      return;
    }
    if (name === 'owner-avatar-url') {
      this.#syncPreview();
      return;
    }
  }

  async #initViewerIdentity() {
    const viewer = await getPublicViewer(publicApi);
    if (!this.isConnected) return;
    this.#viewer = viewer;
    if (viewer.isOwner && !this.#identityTouched) {
      this.#draft.display_name = viewer.displayName || this.#draft.display_name;
      this.#draft.email = viewer.email || '';
      this.#draft.website = viewer.website || '';
      this.#syncIdentityControls();
    }
    this.#syncPreview();
  }

  /** 设置三级回复目标并展开聚焦表单。 */
  setReplyTarget(target, { focus = true, scroll = false } = {}) {
    if (!target || !target.rootId || !target.targetId) {
      this.clearReply();
      return;
    }
    this.#replyTo = {
      rootId: String(target.rootId),
      targetId: String(target.targetId),
      name: String(target.name || ''),
    };
    clearTimeout(this.#blurTimer);
    this.#expanded = true;
    this.#syncStateDom();

    const contentEl = this.$('#content-input');
    if (scroll && contentEl) {
      contentEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (focus) {
      this.#focusTextarea({ cursorToEnd: true });
    }
  }

  /** 清除回复状态，若当前无草稿且未聚焦则自动收起抽屉。 */
  clearReply({ collapseIfEmpty = true } = {}) {
    if (!this.#replyTo) return;
    this.#replyTo = null;
    if (collapseIfEmpty && !this.#hasDraftOrPending() && !this.#isFocusedInside()) {
      this.#expanded = false;
    }
    this.#syncStateDom();
  }

  /** 展开撰写抽屉并聚焦正文输入框。 */
  expandAndFocus() {
    clearTimeout(this.#blurTimer);
    this.#expanded = true;
    this.#syncStateDom();
    this.#focusTextarea({ cursorToEnd: true });
  }

  /** 切换文章或重置草稿内容（保留访客/站长身份信息）。 */
  resetDraft() {
    clearTimeout(this.#blurTimer);
    this.#draft.content = '';
    this.#replyTo = null;
    this.#expanded = false;
    const contentEl = this.$('#content-input');
    if (contentEl) contentEl.value = '';
    this.$('#uploader')?.clear();
    this.#syncStateDom();
  }

  #focusTextarea({ cursorToEnd = false } = {}) {
    requestAnimationFrame(() => {
      if (!this.isConnected) return;
      const contentEl = this.$('#content-input');
      const innerTa = contentEl?.shadowRoot?.querySelector('textarea');
      if (innerTa) {
        innerTa.focus();
        if (cursorToEnd) {
          const len = innerTa.value.length;
          innerTa.selectionStart = len;
          innerTa.selectionEnd = len;
        }
      } else {
        contentEl?.focus();
      }
    });
  }

  #isFocusedInside() {
    const form = this.$('#composer-form');
    const active = this.root.activeElement;
    return Boolean(form && active && form.contains(active));
  }

  #hasDraftOrPending() {
    const uploader = this.$('#uploader');
    return Boolean(this.#draft.content.trim()) || Boolean(uploader?.hasPending);
  }

  #syncIdentityControls() {
    const nickEl = this.$('#nick-input');
    const emailEl = this.$('#email-input');
    const siteEl = this.$('#site-input');
    if (nickEl && nickEl.value !== this.#draft.display_name) nickEl.value = this.#draft.display_name;
    if (emailEl && emailEl.value !== this.#draft.email) emailEl.value = this.#draft.email;
    if (siteEl && siteEl.value !== this.#draft.website) siteEl.value = this.#draft.website;
  }

  #syncPreview() {
    const preview = this.$('#compose-preview');
    if (!preview) return;
    const ownerAvatarUrl =
      this.#viewer?.avatarUrl ||
      this.#site?.avatarUrl ||
      this.getAttribute('owner-avatar-url') ||
      '';
    preview.data = {
      displayName: this.#draft.display_name,
      email: this.#draft.email,
      website: this.#draft.website,
      isOwner: Boolean(this.#viewer?.isOwner),
      ownerAvatarUrl,
    };
  }

  #syncStateDom() {
    const form = this.$('#composer-form');
    if (!form) return;
    const isCompact = this.variant === 'compact';
    const cm = PUBLIC_COPY.comments;
    const dCopy = PUBLIC_COPY.dynamics;
    const uploader = this.$('#uploader');
    const hasPending = Boolean(uploader?.hasPending);
    const shouldExpand = this.#expanded || Boolean(this.#replyTo) || hasPending;

    form.classList.toggle('is-expanded', shouldExpand);
    uploader?.toggleAttribute('has-pending', hasPending);

    const replyBar = this.$('#reply-bar');
    const replyText = this.$('#reply-text');
    if (replyBar && replyText) {
      replyBar.classList.toggle('is-hidden', !this.#replyTo);
      replyText.textContent = this.#replyTo ? cm.replyingTo(this.#replyTo.name) : '';
    }

    const contentEl = this.$('#content-input');
    if (contentEl && isCompact) {
      const nextPlaceholder = this.#replyTo
        ? dCopy.replyPlaceholder(this.#replyTo.name)
        : dCopy.commentPlaceholder;
      const innerTa = contentEl.shadowRoot?.querySelector('textarea');
      if (innerTa) {
        if (innerTa.placeholder !== nextPlaceholder) innerTa.placeholder = nextPlaceholder;
      } else if (contentEl.getAttribute('placeholder') !== nextPlaceholder) {
        contentEl.setAttribute('placeholder', nextPlaceholder);
      }
    }

    const pickCount = this.$('#pick-count');
    if (pickCount && uploader) {
      pickCount.textContent = uploader.count ? `${uploader.count}/${uploader.max}` : '';
    }

    const pickBtn = this.$('#pick-btn');
    if (pickBtn && uploader) {
      pickBtn.disabled = this.#submitting || uploader.compressing || uploader.count >= uploader.max;
    }

    const submitBtn = this.$('#submit-btn');
    if (submitBtn) {
      const defaultLabel = isCompact ? dCopy.sendButton : cm.submit;
      submitBtn.loading = this.#submitting;
      const nextLabel = this.#submitting ? cm.submitting : defaultLabel;
      if (submitBtn.textContent !== nextLabel) {
        submitBtn.textContent = nextLabel;
      }
    }
  }

  #scheduleAutoCollapse() {
    clearTimeout(this.#blurTimer);
    this.#blurTimer = setTimeout(() => {
      if (!this.isConnected) return;
      if (!this.#isFocusedInside() && !this.#hasDraftOrPending() && !this.#replyTo) {
        this.#expanded = false;
        this.#syncStateDom();
      }
    }, 180);
  }

  async #handleSubmit() {
    const targetId = this.targetId;
    if (!targetId || this.#submitting) return;

    const isCompact = this.variant === 'compact';
    const uploader = this.$('#uploader');
    const files = uploader ? [...uploader.files] : [];
    const submittedName = this.#draft.display_name.trim();
    const submittedEmail = this.#draft.email.trim();
    const submittedWebsite = this.#draft.website.trim();
    const submittedContent = this.#draft.content.trim();
    const submittedReplyTo = this.#replyTo ? { ...this.#replyTo } : null;

    if (isCompact) {
      if (!submittedName) {
        this.#expanded = true;
        this.#syncStateDom();
        requestAnimationFrame(() => this.$('#nick-input')?.focus());
        toast.error(PUBLIC_COPY.dynamics.nameRequired);
        return;
      }
      if (!submittedContent && !files.length) {
        toast.error(PUBLIC_COPY.dynamics.contentRequired);
        return;
      }
    } else if (!submittedName || (!submittedContent && !files.length)) {
      this.#expanded = true;
      this.#syncStateDom();
      requestAnimationFrame(() => {
        if (!submittedName) this.$('#nick-input')?.focus();
        else this.#focusTextarea();
      });
      toast.error(PUBLIC_COPY.articles.commentRequired);
      return;
    }

    this.#submitting = true;
    this.#syncStateDom();

    try {
      const body = buildCommentSubmitBody(
        {
          parent_id: submittedReplyTo?.rootId || null,
          reply_to_comment_id: submittedReplyTo?.targetId || null,
          display_name: submittedName,
          email: submittedEmail || null,
          website: submittedWebsite || null,
          content: submittedContent,
        },
        files,
      );

      const submitted =
        this.targetType === 'dynamic'
          ? await publicApi.createDynamicComment(targetId, body)
          : await publicApi.createArticleComment(targetId, body);

      if (!submitted?.is_owner && !this.#viewer?.isOwner) {
        saveVisitorIdentity({
          display_name: submittedName,
          email: submittedEmail,
          website: submittedWebsite,
        });
      }

      this.#draft.content = '';
      const contentEl = this.$('#content-input');
      if (contentEl) contentEl.value = '';
      uploader?.clear();
      this.#replyTo = null;
      this.#expanded = false;
      this.#syncStateDom();

      const isVisible = submitted?.status === 'visible';
      toast.success(isVisible ? PUBLIC_COPY.comments.submittedOwner : PUBLIC_COPY.comments.submitted);

      this.emit('comment-submitted', {
        targetId,
        status: submitted?.status || 'pending',
        submitted,
        pendingPayload: isVisible
          ? null
          : {
              id: String(submitted?.id || `local-${Date.now()}`),
              displayName: submittedName,
              email: submittedEmail,
              website: submittedWebsite,
              content: submittedContent,
              replyTo: submittedReplyTo,
              files,
            },
      });
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#submitting = false;
      this.#syncStateDom();
    }
  }

  template() {
    const currentVariant = this.variant;
    if (this.#renderedVariant === currentVariant) return null;
    this.#renderedVariant = currentVariant;

    const cm = PUBLIC_COPY.comments;
    const aCopy = PUBLIC_COPY.articles;
    const dCopy = PUBLIC_COPY.dynamics;

    if (currentVariant === 'compact') {
      return html`
        <form class="composer is-compact" id="composer-form" novalidate>
          <div class="reply-bar is-hidden" id="reply-bar">
            <span id="reply-text"></span>
            <yukilog-button size="xs" tone="ghost" pill id="cancel-reply-btn">${dCopy.cancelReplyShort}</yukilog-button>
          </div>
          <div class="composer-drawer composer-drawer-top">
            <div class="composer-drawer-inner">
              <div class="composer-meta">
                <yukilog-input id="nick-input" name="display_name" autocomplete="nickname" placeholder="${dCopy.fieldNameShort}" required></yukilog-input>
                <yukilog-input id="email-input" type="email" name="email" autocomplete="email" placeholder="${dCopy.fieldEmailShort}"></yukilog-input>
                <yukilog-input id="site-input" type="url" name="website" autocomplete="url" placeholder="${dCopy.fieldWebsiteShort}"></yukilog-input>
              </div>
              <yukilog-comment-preview class="composer-preview" id="compose-preview"></yukilog-comment-preview>
            </div>
          </div>
          <yukilog-comment-uploader class="composer-uploader" id="uploader" compact hide-trigger></yukilog-comment-uploader>
          <div class="composer-row">
            <yukilog-button
              id="pick-btn"
              class="pick-btn"
              size="sm"
              tone="secondary"
              pill
              data-tip="${cm.addImageTip}"
              data-tip-align="start"
              aria-label="${cm.addImageTip}"
            >
              <yukilog-icon name="media" size="15"></yukilog-icon>
              <span class="pick-count" id="pick-count"></span>
            </yukilog-button>
            <yukilog-textarea
              id="content-input"
              class="content-input"
              rows="1"
              placeholder="${dCopy.commentPlaceholder}"
            ></yukilog-textarea>
            <yukilog-button type="submit" size="md" tone="ink" pill class="send-btn" id="submit-btn">${dCopy.sendButton}</yukilog-button>
          </div>
          <div class="composer-drawer composer-drawer-bottom">
            <div class="composer-drawer-inner">
              <p class="composer-hint">${dCopy.composerHint}</p>
            </div>
          </div>
        </form>
      `;
    }

    return html`
      <form class="composer is-article" id="composer-form" novalidate>
        <div class="reply-bar is-hidden" id="reply-bar">
          <span id="reply-text"></span>
          <yukilog-button size="xs" tone="ghost" pill id="cancel-reply-btn">${cm.cancelReply}</yukilog-button>
        </div>
        <yukilog-textarea
          id="content-input"
          class="content-input"
          rows="3"
          placeholder="${aCopy.composePlaceholder}"
        ></yukilog-textarea>
        <yukilog-comment-uploader class="composer-uploader" id="uploader" hide-trigger></yukilog-comment-uploader>
        <div class="composer-drawer composer-drawer-article">
          <div class="composer-drawer-inner">
            <div class="composer-meta">
              <yukilog-input id="nick-input" name="display_name" autocomplete="nickname" placeholder="${cm.fieldName} *" required></yukilog-input>
              <yukilog-input id="email-input" type="email" name="email" autocomplete="email" placeholder="${cm.fieldEmailPlaceholder}"></yukilog-input>
              <yukilog-input id="site-input" type="url" name="website" autocomplete="url" placeholder="${cm.fieldWebsitePlaceholder}"></yukilog-input>
            </div>
            <yukilog-comment-preview class="composer-preview" id="compose-preview"></yukilog-comment-preview>
            <div class="composer-foot">
              <div class="composer-foot-left">
                <yukilog-button
                  id="pick-btn"
                  class="pick-btn"
                  size="sm"
                  tone="secondary"
                  pill
                  data-tip="${cm.addImageTip}"
                  data-tip-align="start"
                  aria-label="${cm.addImageTip}"
                >
                  <yukilog-icon name="media" size="14"></yukilog-icon>
                  <span>${cm.addImageBtn}</span>
                  <span class="pick-count" id="pick-count"></span>
                </yukilog-button>
                <p class="composer-hint">${cm.note}</p>
              </div>
              <yukilog-button type="submit" size="sm" tone="ink" pill id="submit-btn">${cm.submit}</yukilog-button>
            </div>
          </div>
        </div>
      </form>
    `;
  }

  onRendered() {
    if (!this.#bound) {
      this.#bound = true;
      this.#bindShell();
    }
    this.#syncIdentityControls();
    const contentEl = this.$('#content-input');
    if (contentEl && contentEl.value !== this.#draft.content) {
      contentEl.value = this.#draft.content;
    }
    this.#syncPreview();
    this.#syncStateDom();
  }

  #bindShell() {
    const form = this.$('#composer-form');
    const nickEl = this.$('#nick-input');
    const emailEl = this.$('#email-input');
    const siteEl = this.$('#site-input');
    const contentEl = this.$('#content-input');
    const uploader = this.$('#uploader');
    const pickBtn = this.$('#pick-btn');
    const cancelReplyBtn = this.$('#cancel-reply-btn');
    const opts = { signal: this.signal };

    if (!form) return;

    // 严禁内部表单控件或上传器的 input/change 穿透 Shadow DOM 撞名污染外层
    form.addEventListener('input', (event) => event.stopPropagation(), opts);
    form.addEventListener('change', (event) => event.stopPropagation(), opts);

    const bindIdentityField = (el, key) => {
      if (!el) return;
      const syncValue = (event) => {
        event.stopPropagation();
        this.#draft[key] = String(event.detail?.value ?? el.value ?? '');
        this.#identityTouched = true;
        this.#syncPreview();
      };
      el.addEventListener('input', syncValue, opts);
      el.addEventListener('change', syncValue, opts);
    };

    bindIdentityField(nickEl, 'display_name');
    bindIdentityField(emailEl, 'email');
    bindIdentityField(siteEl, 'website');

    if (contentEl) {
      const syncContent = (event) => {
        event.stopPropagation();
        this.#draft.content = String(event.detail?.value ?? contentEl.value ?? '');
      };
      contentEl.addEventListener('input', syncContent, opts);
      contentEl.addEventListener('change', syncContent, opts);
      contentEl.addEventListener(
        'keydown',
        (event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            void this.#handleSubmit();
          }
        },
        opts,
      );
      contentEl.addEventListener(
        'paste',
        (event) => {
          if (uploader?.handlePaste(event)) {
            clearTimeout(this.#blurTimer);
            this.#expanded = true;
            this.#syncStateDom();
          }
        },
        opts,
      );
    }

    pickBtn?.addEventListener(
      'click',
      () => {
        clearTimeout(this.#blurTimer);
        this.#expanded = true;
        this.#syncStateDom();
        uploader?.pick();
      },
      opts,
    );

    uploader?.addEventListener(
      'change',
      (event) => {
        event.stopPropagation();
        if (uploader.hasPending) {
          clearTimeout(this.#blurTimer);
          this.#expanded = true;
        }
        this.#syncStateDom();
      },
      opts,
    );

    cancelReplyBtn?.addEventListener(
      'click',
      () => {
        this.clearReply({ collapseIfEmpty: true });
      },
      opts,
    );

    form.addEventListener(
      'focusin',
      () => {
        clearTimeout(this.#blurTimer);
        this.#expanded = true;
        this.#syncStateDom();
      },
      opts,
    );

    form.addEventListener(
      'focusout',
      () => {
        this.#scheduleAutoCollapse();
      },
      opts,
    );

    const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
    form.addEventListener(
      'dragenter',
      (event) => {
        if (this.#submitting || !hasFiles(event)) return;
        this.#dragDepth += 1;
        form.classList.add('is-dragover');
      },
      opts,
    );
    form.addEventListener(
      'dragover',
      (event) => {
        if (this.#submitting || !hasFiles(event)) return;
        event.preventDefault();
      },
      opts,
    );
    form.addEventListener(
      'dragleave',
      () => {
        this.#dragDepth = Math.max(0, this.#dragDepth - 1);
        if (this.#dragDepth === 0) form.classList.remove('is-dragover');
      },
      opts,
    );
    form.addEventListener(
      'drop',
      (event) => {
        this.#dragDepth = 0;
        form.classList.remove('is-dragover');
        if (this.#submitting) return;
        const dropped = event.dataTransfer?.files;
        if (!dropped?.length) return;
        event.preventDefault();
        clearTimeout(this.#blurTimer);
        this.#expanded = true;
        uploader?.addFiles(dropped);
        this.#syncStateDom();
      },
      opts,
    );

    form.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        void this.#handleSubmit();
      },
      opts,
    );
  }
}

defineElement('yukilog-comment-composer', YukilogCommentComposer);
