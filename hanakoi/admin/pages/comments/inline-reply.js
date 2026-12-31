/**
 * 评论审核页：卡片内站长直回控制器（InlineReplyController）。
 * - 管理当前展开回复的评论 ID、独立草稿缓存与提交中锁；
 * - 支持 Ctrl/Cmd+Enter 快捷发送与 Escape 收起，局部渲染不重建父评论流。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

export function createInlineReplyController({ root }) {
  let openReplyId = null;
  let submittingId = null;
  const drafts = new Map();

  function syncButtonTone(commentId) {
    if (!commentId) return;
    const btn = root.$(`[data-reply-toggle="${CSS.escape(commentId)}"]`);
    if (!btn) return;
    btn.setAttribute('tone', openReplyId === commentId ? 'primary' : 'secondary');
  }

  async function submit(commentId) {
    if (!commentId || submittingId) return;
    const c = ADMIN_COPY.comments;
    const content = (drafts.get(commentId) || '').trim();
    if (!content) {
      toast.error(c.replyRequired);
      return;
    }

    submittingId = commentId;
    renderSlot(commentId);
    try {
      await adminStore.runQuiet(async () => {
        await adminApi.replyComment(commentId, content);
        drafts.delete(commentId);
        openReplyId = null;
        await adminStore.refreshComments();
      }, c.repliedToast);
    } catch {
      renderSlot(commentId);
    } finally {
      submittingId = null;
      if (openReplyId === commentId) {
        renderSlot(commentId);
      }
    }
  }

  function renderSlot(commentId, { focus = false } = {}) {
    if (!commentId) return;
    const slot = root.$(`[data-reply-slot="${CSS.escape(commentId)}"]`);
    if (!slot) return;
    syncButtonTone(commentId);

    if (openReplyId !== commentId) {
      slot.replaceChildren();
      return;
    }

    const item = adminStore.comments.find((x) => x.id === commentId);
    if (!item) {
      slot.replaceChildren();
      return;
    }

    const c = ADMIN_COPY.comments;
    const draft = drafts.get(commentId) || '';
    const submitting = submittingId === commentId;

    renderInto(
      slot,
      html`
        <div class="cm-reply-box">
          <yukilog-textarea
            class="cm-reply-input"
            rows="3"
            maxlength="5000"
            placeholder="${c.replyPlaceholder(item.display_name)}"
            value="${draft}"
            ${submitting ? 'disabled' : ''}
          ></yukilog-textarea>
          <div class="cm-reply-foot">
            <span class="cm-reply-hint">${c.replyShortcutHint}</span>
            <div class="cm-reply-actions">
              <yukilog-button
                size="sm"
                tone="ghost"
                data-reply-cancel="${commentId}"
                ${submitting ? 'disabled' : ''}
              >${COMMON_COPY.actions.cancel}</yukilog-button>
              <yukilog-button
                size="sm"
                tone="primary"
                data-reply-submit="${commentId}"
                ${submitting ? 'loading' : ''}
              >${c.replySubmit}</yukilog-button>
            </div>
          </div>
        </div>
      `,
    );

    const ta = slot.querySelector('.cm-reply-input');
    if (ta) {
      ta.value = draft;
      ta.addEventListener('input', (e) => {
        drafts.set(commentId, e.detail?.value ?? '');
      });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          void submit(commentId);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          toggle(commentId, false);
        }
      });
      if (focus) {
        requestAnimationFrame(() => {
          ta.root?.querySelector('textarea')?.focus();
        });
      }
    }

    slot.querySelector('[data-reply-cancel]')?.addEventListener('click', () => toggle(commentId, false));
    slot.querySelector('[data-reply-submit]')?.addEventListener('click', () => void submit(commentId));
  }

  function toggle(commentId, forceState = null) {
    const prevId = openReplyId;
    const nextId =
      forceState === false
        ? (prevId === commentId ? null : prevId)
        : forceState === true
          ? commentId
          : prevId === commentId
            ? null
            : commentId;

    openReplyId = nextId;
    if (prevId && prevId !== nextId) renderSlot(prevId);
    if (nextId) renderSlot(nextId, { focus: true });
    else if (prevId) renderSlot(prevId);
  }

  return {
    get openId() {
      return openReplyId;
    },
    isOpen(id) {
      return openReplyId === id;
    },
    prune(validIds) {
      if (openReplyId && !validIds.has(openReplyId)) openReplyId = null;
    },
    clearFor(ids) {
      if (!openReplyId) return;
      if (Array.isArray(ids) ? ids.includes(openReplyId) : openReplyId === ids) {
        openReplyId = null;
      }
    },
    toggle,
    renderSlot,
  };
}
