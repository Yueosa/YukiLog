/**
 * 文章编辑工作台：Front Matter 双向同步、差异确认弹窗与孤立标签自动清理模块（front-matter.js）。
 * - 实时解析正文 Front Matter，检测字段填充/覆盖、待新建标签、待移除标签与孤立标签；
 * - 同步底栏 Front Matter 胶囊、抽屉提示横幅与差异勾选弹窗；
 * - 导出 cleanupUnreferencedTagIds 供标签移除与文章保存后自动清理无引用孤立标签。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { slugify } from '../../../shared/core/format.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { COMMON_COPY } from '../../../shared/copy/common.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import {
  computeFrontMatterPlan,
  frontMatterFingerprint,
  parseFrontMatter,
} from '../../state/front-matter.js';

function matterFieldLabel(key) {
  const c = ADMIN_COPY.articles;
  switch (key) {
    case 'title':
      return c.fieldTitle;
    case 'slug':
      return c.fieldSlug;
    case 'summary':
      return c.fieldSummary;
    case 'category':
      return c.fieldCategory;
    case 'series':
      return c.fieldSeries;
    case 'tags':
      return c.fieldTags;
    default:
      return key;
  }
}

/**
 * 检查给定的候选标签 ID 是否已彻底沦为孤立标签（既不在当前草稿中，也未被数据库中任何文章持有），若是则立即从后端删除。
 */
export async function cleanupUnreferencedTagIds({ candidateIds, draft, savedBaseline, onStoreUpdated }) {
  const ids = [...new Set((candidateIds || []).filter(Boolean))];
  if (!ids.length) return 0;

  const activeDraftIds = new Set((draft?.tag_ids || []).filter(Boolean));
  const persistedSelfIds = new Set(
    draft?.id ? (savedBaseline?.tag_ids || []).filter(Boolean) : [],
  );
  const usedByOtherArticles = new Set();
  for (const art of adminStore.articles || []) {
    if (draft?.id && art.id === draft.id) continue;
    for (const tid of art.tag_ids || []) {
      if (tid) usedByOtherArticles.add(tid);
    }
  }

  let deleted = 0;
  const deletedSet = new Set();
  for (const id of ids) {
    if (activeDraftIds.has(id)) continue;
    if (persistedSelfIds.has(id)) continue;
    if (usedByOtherArticles.has(id)) continue;
    if (!adminStore.tags.some((t) => t.id === id)) continue;
    try {
      await adminApi.deleteTag(id);
      deletedSet.add(id);
      deleted += 1;
    } catch {
      // 若并发被其他文章引用触发 RESTRICT 则安全跳过
    }
  }

  if (deletedSet.size > 0) {
    adminStore.markLocal('tags');
    adminStore.tags = adminStore.tags.filter((t) => !deletedSet.has(t.id));
    onStoreUpdated?.();
  }
  return deleted;
}

export function createFrontMatterController({
  root,
  getDraft,
  getSavedBaseline,
  isMounted,
  onScheduleChecks,
  onOptionsUpdated,
  onSyncAllFields,
  onDirty,
  onIndicatorSync,
}) {
  let detectedMatter = null;
  let matterPlan = null;
  let dismissedMatterKey = '';
  let sessionHadMatterTags = false;
  let matterTimer = 0;
  let modalItems = [];
  let applying = false;

  function hasActiveMatter() {
    const fp = frontMatterFingerprint(detectedMatter);
    return Boolean(matterPlan?.hasAnything && fp && dismissedMatterKey !== fp);
  }

  function syncBanner() {
    const host = root.$('#matter-host');
    const statusPill = root.$('#status-matter-btn');
    const statusText = root.$('#status-matter-text');
    const c = ADMIN_COPY.articles;
    const plan = matterPlan;
    const fp = frontMatterFingerprint(detectedMatter);
    const active = Boolean(plan?.hasAnything && fp && dismissedMatterKey !== fp);

    if (statusPill && statusText) {
      statusPill.classList.toggle('is-hidden', !active);
      if (active) {
        statusText.textContent =
          plan.removedTagCount > 0 || plan.actionableCount > 0
            ? c.matterBannerSummary(
                plan.actionableCount,
                plan.newTagCount,
                plan.unmatchedCount,
                plan.removedTagCount,
                plan.orphanTagCount,
              )
            : c.statusFrontMatterUnmatched;
      }
    }

    if (!host) return;
    if (!active) {
      host.replaceChildren();
      return;
    }

    const summary = c.matterBannerSummary(
      plan.actionableCount,
      plan.newTagCount,
      plan.unmatchedCount,
      plan.removedTagCount,
      plan.orphanTagCount,
    );
    renderInto(
      host,
      html`
        <div class="matter-banner">
          <span class="matter-banner-text">${summary}</span>
          <div class="matter-banner-ops">
            <yukilog-button size="sm" tone="primary" data-act="review-matter">${c.applyMatter}</yukilog-button>
            <yukilog-button size="sm" tone="ghost" data-act="dismiss-matter">${c.matterDismiss}</yukilog-button>
          </div>
        </div>
      `,
    );
    host.querySelector('[data-act="review-matter"]')?.addEventListener('click', () => openModal());
    host.querySelector('[data-act="dismiss-matter"]')?.addEventListener('click', () => {
      dismissedMatterKey = fp;
      syncBanner();
      onIndicatorSync?.();
    });
  }

  function refresh() {
    onScheduleChecks?.();
    const draft = getDraft();
    // 始终使用本地同步 parseFrontMatter，即时识别 tags: [] 或删除标签
    const fm = parseFrontMatter(draft.body_markdown);
    if (fm?.hasTags) sessionHadMatterTags = true;
    const prevFp = frontMatterFingerprint(detectedMatter);
    const nextFp = frontMatterFingerprint(fm);
    if (prevFp !== nextFp && dismissedMatterKey && dismissedMatterKey !== nextFp) {
      dismissedMatterKey = '';
    }
    detectedMatter = fm;
    matterPlan = computeFrontMatterPlan(fm, draft, adminStore, {
      forceTagsSync: Boolean(fm && !fm.hasTags && sessionHadMatterTags),
    });
    if (isMounted()) {
      syncBanner();
      onIndicatorSync?.();
    }
  }

  function schedule() {
    onScheduleChecks?.();
    clearTimeout(matterTimer);
    matterTimer = setTimeout(() => {
      matterTimer = 0;
      refresh();
    }, 180);
  }

  async function confirmApply() {
    if (applying) return;
    const selected = modalItems.filter((it) => it.actionable && it.checked);
    if (!selected.length) return;

    applying = true;
    renderModal();

    const draft = getDraft();
    const c = ADMIN_COPY.articles;
    let appliedCount = 0;
    let createdTagCount = 0;
    let removedTagCount = 0;
    let deletedOrphanCount = 0;
    let deferredOrphanCount = 0;

    try {
      for (const item of selected) {
        if (item.key === 'title') {
          draft.title = item.value;
          appliedCount += 1;
        } else if (item.key === 'slug') {
          draft.slug = item.value;
          appliedCount += 1;
        } else if (item.key === 'summary') {
          draft.summary = item.value;
          appliedCount += 1;
        } else if (item.key === 'category') {
          draft.category_id = item.value;
          appliedCount += 1;
        } else if (item.key === 'series') {
          if (draft.series_id !== item.value) {
            draft.series_order = null;
            draft.series_title = null;
          }
          draft.series_id = item.value;
          appliedCount += 1;
        } else if (item.key === 'tags') {
          const nextIds = new Set(draft.tag_ids || []);
          const removedList = item.removedTags || [];
          for (const rem of removedList) {
            if (nextIds.delete(rem.id)) removedTagCount += 1;
          }
          for (const tag of item.matchedNewTags || []) {
            nextIds.add(tag.id);
          }
          for (const name of item.missingTagNames || []) {
            const existing = adminStore.tags.find(
              (t) => t.name.trim().toLowerCase() === name.trim().toLowerCase(),
            );
            if (existing) {
              nextIds.add(existing.id);
              continue;
            }
            const baseSlug = slugify(name) || `tag-${Date.now()}-${createdTagCount}`;
            let slug = baseSlug;
            let suffix = 2;
            while (adminStore.tags.some((t) => t.slug === slug)) {
              slug = `${baseSlug}-${suffix}`;
              suffix += 1;
            }
            adminStore.markLocal('tags');
            const created = await adminApi.createTag({ name, slug });
            adminStore.tags = [...adminStore.tags, created];
            nextIds.add(created.id);
            createdTagCount += 1;
          }
          draft.tag_ids = [...nextIds];

          const orphanIds = (item.orphanRemovedTags || []).map((t) => t.id);
          if (orphanIds.length > 0) {
            deletedOrphanCount += await cleanupUnreferencedTagIds({
              candidateIds: orphanIds,
              draft,
              savedBaseline: getSavedBaseline(),
              onStoreUpdated: onOptionsUpdated,
            });
            deferredOrphanCount += Math.max(0, orphanIds.length - deletedOrphanCount);
          }
          appliedCount += 1;
        }
      }

      const modal = root.$('#matter-modal');
      if (modal) modal.open = false;

      const fp = frontMatterFingerprint(detectedMatter);
      refresh();
      if (matterPlan?.hasAnything && matterPlan.actionableCount === 0) {
        dismissedMatterKey = fp;
      }

      onSyncAllFields?.();
      onDirty?.();
      toast.success(
        c.matterSyncedDetail(
          appliedCount,
          createdTagCount,
          removedTagCount,
          deletedOrphanCount,
          deferredOrphanCount,
        ),
      );
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.unknownError);
    } finally {
      applying = false;
      const modal = root.$('#matter-modal');
      if (modal?.open) renderModal();
    }
  }

  function renderModal() {
    const body = root.$('#matter-modal-body');
    const foot = root.$('#matter-modal-foot');
    if (!body || !foot) return;
    const c = ADMIN_COPY.articles;
    const selectedCount = modalItems.filter((it) => it.actionable && it.checked).length;
    const hasActionable = modalItems.some((it) => it.actionable);

    renderInto(
      body,
      html`
        <p class="matter-modal-hint">${hasActionable ? c.matterModalHint : c.matterNoActionableHint}</p>
        <div class="matter-diff-list">
          ${modalItems.map((item) => {
            const fieldLabel = matterFieldLabel(item.key);
            if (!item.actionable) {
              const note =
                item.key === 'category'
                  ? c.matterUnmatchedCategory(item.unmatchedRaw)
                  : c.matterUnmatchedSeries(item.unmatchedRaw);
              return html`
                <div class="matter-diff-row is-unmatched">
                  <div class="matter-diff-main">
                    <div class="matter-diff-head">
                      <span class="matter-diff-field">${fieldLabel}</span>
                      <yukilog-badge tone="warn">${c.matterStatusUnmatched}</yukilog-badge>
                    </div>
                    <p class="matter-unmatched-note">${note}</p>
                  </div>
                </div>
              `;
            }

            if (item.kind === 'tags') {
              const addCount = (item.matchedNewTags?.length || 0) + (item.missingTagNames?.length || 0);
              const removedList = item.removedTags || [];
              const nonOrphanRemoved = removedList.filter((t) => !t.isOrphan);
              const orphanRemoved = removedList.filter((t) => t.isOrphan);
              const badgeTone = orphanRemoved.length
                ? 'danger'
                : removedList.length
                  ? 'warn'
                  : item.missingTagNames.length
                    ? 'primary'
                    : 'default';

              return html`
                <div class="matter-diff-row ${item.checked ? 'is-checked' : ''}" data-matter-row="${item.key}">
                  <yukilog-checkbox data-matter-key="${item.key}" ${item.checked ? 'checked' : ''}></yukilog-checkbox>
                  <div class="matter-diff-main">
                    <div class="matter-diff-head">
                      <span class="matter-diff-field">${fieldLabel}</span>
                      <yukilog-badge tone="${badgeTone}">
                        ${c.matterTagSyncBadge(addCount, removedList.length, orphanRemoved.length)}
                      </yukilog-badge>
                    </div>
                    <div class="matter-tag-groups">
                      ${item.matchedNewTags.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagAttach}：</span>
                              ${item.matchedNewTags.map((tag) => html`<yukilog-badge tone="default">#${tag.name}</yukilog-badge>`)}
                            </div>
                          `
                        : ''}
                      ${item.missingTagNames.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagCreate}：</span>
                              ${item.missingTagNames.map((name) => html`<yukilog-badge tone="primary">+ #${name}</yukilog-badge>`)}
                            </div>
                          `
                        : ''}
                      ${nonOrphanRemoved.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagRemove}：</span>
                              ${nonOrphanRemoved.map((tag) => html`<yukilog-badge tone="warn">- #${tag.name}</yukilog-badge>`)}
                            </div>
                          `
                        : ''}
                      ${orphanRemoved.length
                        ? html`
                            <div class="matter-tag-group">
                              <span class="matter-tag-group-label">${c.matterTagRemoveOrphan}：</span>
                              ${orphanRemoved.map((tag) => html`<yukilog-badge tone="danger">× #${tag.name}</yukilog-badge>`)}
                            </div>
                          `
                        : ''}
                    </div>
                  </div>
                </div>
              `;
            }

            return html`
              <div class="matter-diff-row ${item.checked ? 'is-checked' : ''}" data-matter-row="${item.key}">
                <yukilog-checkbox data-matter-key="${item.key}" ${item.checked ? 'checked' : ''}></yukilog-checkbox>
                <div class="matter-diff-main">
                  <div class="matter-diff-head">
                    <span class="matter-diff-field">${fieldLabel}</span>
                    <yukilog-badge tone="${item.isOverwrite ? 'secondary' : 'primary'}">
                      ${item.isOverwrite ? c.matterStatusUpdate : c.matterStatusFill}
                    </yukilog-badge>
                  </div>
                  <div class="matter-diff-values">
                    <span class="matter-val-old ${item.currentText ? '' : 'is-empty'}">
                      ${item.currentText || c.matterEmptyVal}
                    </span>
                    <span class="matter-val-arrow" aria-hidden="true">→</span>
                    <span class="matter-val-new">${item.nextText}</span>
                  </div>
                </div>
              </div>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      foot,
      html`
        <div class="matter-modal-foot">
          <yukilog-button size="sm" tone="ghost" data-act="cancel-matter">${COMMON_COPY.actions.cancel}</yukilog-button>
          <yukilog-button
            size="sm"
            tone="primary"
            data-act="confirm-matter"
            ${selectedCount === 0 || applying ? 'disabled' : ''}
            ${applying ? 'loading' : ''}
          >
            ${c.matterConfirmBtn(selectedCount)}
          </yukilog-button>
        </div>
      `,
    );

    for (const cb of body.querySelectorAll('yukilog-checkbox[data-matter-key]')) {
      cb.addEventListener('change', (e) => {
        const key = cb.dataset.matterKey;
        const target = modalItems.find((it) => it.key === key);
        if (!target) return;
        target.checked = Boolean(e.detail?.checked);
        const row = body.querySelector(`[data-matter-row="${CSS.escape(key)}"]`);
        row?.classList.toggle('is-checked', target.checked);
        const nextCount = modalItems.filter((it) => it.actionable && it.checked).length;
        const confirmBtn = foot.querySelector('[data-act="confirm-matter"]');
        if (confirmBtn) {
          confirmBtn.textContent = c.matterConfirmBtn(nextCount);
          confirmBtn.toggleAttribute('disabled', nextCount === 0 || applying);
        }
      });
    }

    foot.querySelector('[data-act="cancel-matter"]')?.addEventListener('click', () => {
      const modal = root.$('#matter-modal');
      if (modal) modal.open = false;
    });
    foot.querySelector('[data-act="confirm-matter"]')?.addEventListener('click', () => void confirmApply());
  }

  function openModal() {
    const draft = getDraft();
    const fm = parseFrontMatter(draft.body_markdown);
    if (!fm) return;
    const plan = computeFrontMatterPlan(fm, draft, adminStore, {
      forceTagsSync: Boolean(!fm.hasTags && sessionHadMatterTags),
    });
    if (!plan.hasAnything) {
      matterPlan = plan;
      syncBanner();
      return;
    }
    detectedMatter = fm;
    matterPlan = plan;
    modalItems = plan.items.map((item) => ({ ...item }));
    renderModal();
    const modal = root.$('#matter-modal');
    if (modal) modal.open = true;
  }

  function reset({ hasMatterTags = false } = {}) {
    clearTimeout(matterTimer);
    matterTimer = 0;
    detectedMatter = null;
    matterPlan = null;
    dismissedMatterKey = '';
    sessionHadMatterTags = Boolean(hasMatterTags);
    modalItems = [];
    const modal = root.$('#matter-modal');
    if (modal) modal.open = false;
  }

  return {
    hasActiveMatter,
    schedule,
    refresh,
    openModal,
    reset,
    setSessionHadMatterTags(val) {
      sessionHadMatterTags = Boolean(val);
    },
    dispose() {
      clearTimeout(matterTimer);
      matterTimer = 0;
    },
  };
}
