/**
 * 游戏厅管理 Tab 1 右侧面板：游戏配置、LianMarkup 玩法说明编辑器与分模式榜单概况（config-drawer.js）。
 * - 采用 <yukilog-section-head> 与 <yukilog-form-field> 共享 L1 原子组件；
 * - 持久化承载 <yukilog-editor>、实时预览切换、标点转换、保存与清空榜单确认。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { confirmModal } from '../../../shared/ui/confirm-modal.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import { fmtArcadeNumber } from './games-tab.js';

export function draftSnapshot(draft) {
  if (!draft) return '';
  return JSON.stringify({
    enabled: Boolean(draft.enabled),
    sortOrder: Number.isFinite(Number(draft.sortOrder)) ? Number(draft.sortOrder) : 0,
    guideSource: String(draft.guideSource || ''),
  });
}

export function renderGameConfigPanel() {
  const c = ADMIN_COPY.arcade;
  const p = ADMIN_COPY.punctuation;

  return html`
    <section class="game-editor-panel">
      <yukilog-section-head id="cfg-section-head" heading="${c.editorHeading}">
        <yukilog-badge slot="meta" id="cfg-game-tag" size="xs" tone="primary"></yukilog-badge>
        <a
          slot="actions"
          class="play-game-link"
          id="cfg-play-link"
          href="/arcade"
          target="_blank"
          rel="noopener"
          data-tip="${c.openPublicGameTip}"
        >
          <span>${c.openPublicGameBtn}</span>
          <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
        </a>
        <yukilog-button
          slot="actions"
          id="btn-save-game"
          size="sm"
          tone="primary"
          pill
          disabled
          data-tip="${c.saveShortcutTip}"
        >
          <yukilog-icon name="check" size="14"></yukilog-icon>
          <span>${c.saveBtn}</span>
        </yukilog-button>
      </yukilog-section-head>

      <div class="editor-config-bar">
        <div class="cfg-controls-left">
          <yukilog-form-field inline label="${c.fieldEnabled}" for-id="cfg-enabled">
            <yukilog-toggle id="cfg-enabled"></yukilog-toggle>
          </yukilog-form-field>

          <yukilog-form-field
            inline
            label="${c.fieldSortOrder}"
            for-id="cfg-sort"
            data-tip="${c.sortOrderTip}"
          >
            <yukilog-input class="cfg-sort-input" id="cfg-sort" type="number" size="sm"></yukilog-input>
          </yukilog-form-field>
        </div>

        <div class="cfg-controls-right">
          <yukilog-button
            id="btn-guide-punct"
            size="xs"
            tone="secondary"
            pill
            data-tip="${p.btnTip}"
          >
            <yukilog-icon name="sliders" size="13"></yukilog-icon>
            <span>${p.btnLabel}</span>
          </yukilog-button>
          <yukilog-segmented
            id="cfg-mode-seg"
            value="write"
            memory-key="admin:arcade-guide-mode"
            data-tip="${c.modeToggleTip}"
          ></yukilog-segmented>
        </div>
      </div>

      <div class="editor-stage">
        <div class="guide-editor-wrap" id="cfg-editor-wrap">
          <yukilog-editor id="cfg-editor" placeholder="${c.guidePlaceholder}"></yukilog-editor>
        </div>
        <div class="guide-preview-box" id="cfg-preview-box" hidden>
          <div id="cfg-preview-host"></div>
        </div>
      </div>

      <div class="editor-foot-section">
        <yukilog-section-head compact heading="${c.variantBreakdownTitle}">
          <yukilog-button slot="actions" id="btn-clear-scores" size="xs" tone="danger" pill disabled>
            <yukilog-icon name="trash" size="12"></yukilog-icon>
            <span>${c.clearGameScoresBtn}</span>
          </yukilog-button>
        </yukilog-section-head>
        <div id="cfg-variants-host"></div>
      </div>
    </section>
  `;
}

export function createGameConfigController({
  root,
  isConnected,
  getOverview,
  onGamePatched,
  onSelectionChanged,
  onJumpScores,
  onAfterClearScores,
}) {
  let selectedGameId = '';
  let draft = null;
  let baselineSnap = '';
  let editorMode = 'write';
  let previewSeq = 0;
  let saving = false;

  function selectedGame() {
    return (getOverview()?.games || []).find((g) => g.id === selectedGameId) || null;
  }

  function hasUnsavedChanges() {
    if (!draft) return false;
    return draftSnapshot(draft) !== baselineSnap;
  }

  function emitDirty() {
    window.dispatchEvent(new CustomEvent('yukilog:dirty-change'));
    const saveBtn = root.$('#btn-save-game');
    if (saveBtn) {
      saveBtn.disabled = saving || !hasUnsavedChanges();
      saveBtn.loading = saving;
    }
  }

  async function refreshPreview() {
    const host = root.$('#cfg-preview-host');
    if (!host) return;
    const c = ADMIN_COPY.arcade;
    const src = String(draft?.guideSource || '').trim();
    if (!src) {
      renderInto(host, html`<yukilog-empty text="${c.previewEmpty}"></yukilog-empty>`);
      return;
    }

    const seq = ++previewSeq;
    renderInto(host, html`<p class="preview-status">${c.previewLoading}</p>`);
    try {
      const res = await adminApi.previewMarkup(draft.guideSource);
      if (seq !== previewSeq || !isConnected()) return;
      const prose = document.createElement('yukilog-prose');
      prose.contentHtml = res?.html || '';
      host.replaceChildren(prose);
    } catch {
      if (seq !== previewSeq || !isConnected()) return;
      renderInto(host, html`<p class="preview-status is-error">${c.previewFailed}</p>`);
    }
  }

  function setEditorMode(mode) {
    const next = mode === 'preview' ? 'preview' : 'write';
    editorMode = next;
    const seg = root.$('#cfg-mode-seg');
    if (seg && seg.value !== next) seg.value = next;

    const editorWrap = root.$('#cfg-editor-wrap');
    const previewBox = root.$('#cfg-preview-box');
    const punctBtn = root.$('#btn-guide-punct');
    if (editorWrap) editorWrap.hidden = next !== 'write';
    if (previewBox) previewBox.hidden = next !== 'preview';
    if (punctBtn) punctBtn.hidden = next !== 'write';

    if (next === 'preview') void refreshPreview();
  }

  function loadDraftFromGame(game) {
    if (!game) return;
    selectedGameId = game.id;
    draft = {
      enabled: Boolean(game.enabled),
      sortOrder: Number.isFinite(Number(game.sortOrder)) ? Number(game.sortOrder) : 0,
      guideSource: String(game.guideSource || ''),
    };
    baselineSnap = draftSnapshot(draft);

    const enabledToggle = root.$('#cfg-enabled');
    if (enabledToggle) enabledToggle.checked = draft.enabled;
    const sortInput = root.$('#cfg-sort');
    if (sortInput) sortInput.value = String(draft.sortOrder);
    const editor = root.$('#cfg-editor');
    if (editor && editor.value !== draft.guideSource) {
      editor.value = draft.guideSource;
    }
    emitDirty();
    if (editorMode === 'preview') void refreshPreview();
  }

  async function selectGame(gameId, { skipConfirm = false } = {}) {
    if (!gameId || gameId === selectedGameId) return;
    if (!skipConfirm && hasUnsavedChanges()) {
      const s = ADMIN_COPY.shell;
      const ok = await confirmModal({
        title: s.unsavedTitle,
        message: s.unsavedConfirm,
        confirmText: s.unsavedLeave,
        cancelText: s.unsavedStay,
        tone: 'danger',
      });
      if (!ok) return;
    }
    const target = (getOverview()?.games || []).find((g) => g.id === gameId);
    if (!target) return;
    loadDraftFromGame(target);
    onSelectionChanged?.();
  }

  async function saveCurrent() {
    const game = selectedGame();
    if (!game || !draft || saving) return;
    const parsedOrder = Number.parseInt(String(draft.sortOrder ?? '0'), 10);
    const sortOrder = Number.isFinite(parsedOrder) ? Math.max(-999, Math.min(999, parsedOrder)) : 0;

    saving = true;
    emitDirty();
    adminStore.markLocal('arcade');
    try {
      const updated = await adminApi.updateArcadeGame(game.id, {
        enabled: Boolean(draft.enabled),
        sortOrder,
        guideSource: String(draft.guideSource || ''),
      });
      onGamePatched?.(updated);
      loadDraftFromGame(updated);
      toast.success(ADMIN_COPY.arcade.savedToast(updated.name));
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.arcade.loadFailed);
    } finally {
      saving = false;
      emitDirty();
    }
  }

  async function quickToggleEnabled(gameId, nextEnabled) {
    const game = (getOverview()?.games || []).find((g) => g.id === gameId);
    if (!game) return;
    const isCurrent = game.id === selectedGameId;
    const payload = {
      enabled: Boolean(nextEnabled),
      sortOrder: isCurrent && draft ? Number(draft.sortOrder) || 0 : game.sortOrder,
      guideSource: isCurrent && draft ? String(draft.guideSource || '') : game.guideSource,
    };
    adminStore.markLocal('arcade');
    try {
      const updated = await adminApi.updateArcadeGame(game.id, payload);
      if (isCurrent && draft) {
        draft.enabled = updated.enabled;
        baselineSnap = draftSnapshot({
          enabled: updated.enabled,
          sortOrder: updated.sortOrder,
          guideSource: updated.guideSource,
        });
        const enabledToggle = root.$('#cfg-enabled');
        if (enabledToggle) enabledToggle.checked = updated.enabled;
        emitDirty();
      }
      onGamePatched?.(updated);
      toast.success(ADMIN_COPY.arcade.toggledToast(updated.name, updated.enabled));
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.arcade.loadFailed);
      onSelectionChanged?.();
    }
  }

  async function clearSelectedScores() {
    const game = selectedGame();
    if (!game || !game.totalEntries) return;
    const c = ADMIN_COPY.arcade;
    const ok = await confirmModal({
      title: c.clearGameConfirmTitle(game.name),
      message: c.clearGameConfirmMsg(game.name, game.totalEntries),
      confirmText: c.clearGameConfirmBtn,
      tone: 'danger',
    });
    if (!ok) return;

    adminStore.markLocal('arcade');
    try {
      const res = await adminApi.clearArcadeGameScores(game.id);
      toast.success(c.clearedToast(game.name, res?.deleted ?? game.totalEntries));
      await onAfterClearScores?.();
    } catch (error) {
      toast.error(error?.message || c.loadFailed);
    }
  }

  function renderMeta(signal) {
    const game = selectedGame();
    if (!game) return;
    const c = ADMIN_COPY.arcade;
    const headEl = root.$('#cfg-section-head');
    const tagEl = root.$('#cfg-game-tag');
    const playLink = root.$('#cfg-play-link');
    const clearBtn = root.$('#btn-clear-scores');
    const variantHost = root.$('#cfg-variants-host');

    if (headEl) {
      headEl.setAttribute('heading', game.name);
      headEl.setAttribute('subtitle', game.subtitle || '');
    }
    if (tagEl) tagEl.textContent = game.tag;
    if (playLink) {
      playLink.setAttribute('href', `/arcade?game=${encodeURIComponent(game.id)}`);
      playLink.classList.toggle('is-hidden', !game.enabled);
    }
    if (clearBtn) clearBtn.disabled = !game.totalEntries;

    if (variantHost) {
      const stats = game.variantStats || [];
      renderInto(
        variantHost,
        html`
          <div class="variant-grid">
            ${stats.map((st) => {
              const label = st.label || st.variant;
              const topText =
                st.topScore != null && st.topNickname
                  ? c.topSummary(st.topNickname, fmtArcadeNumber(st.topScore), game.scoreUnit)
                  : c.noRecordYet;
              return html`
                <div class="variant-card">
                  <div class="variant-card-head">
                    <strong>${label}</strong>
                    <yukilog-badge size="xs" tone="primary">${c.entriesCount(st.totalEntries)}</yukilog-badge>
                  </div>
                  <p class="variant-card-top">${topText}</p>
                  <yukilog-button size="xs" tone="ghost" pill data-jump-variant="${st.variant}">
                    <span>${c.variantFilterBtn}</span>
                    <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                  </yukilog-button>
                </div>
              `;
            })}
          </div>
        `,
      );
      for (const btn of variantHost.querySelectorAll('[data-jump-variant]')) {
        btn.addEventListener('click', () => onJumpScores?.(game.id, btn.dataset.jumpVariant), { signal });
      }
    }
  }

  function bind(signal) {
    const c = ADMIN_COPY.arcade;
    const opts = { signal };

    const modeSeg = root.$('#cfg-mode-seg');
    if (modeSeg) {
      modeSeg.options = [
        { value: 'write', label: c.modeWrite },
        { value: 'preview', label: c.modePreview },
      ];
      modeSeg.value = editorMode;
      modeSeg.addEventListener('change', (e) => setEditorMode(String(e.detail?.value || 'write')), opts);
    }

    const enabledToggle = root.$('#cfg-enabled');
    enabledToggle?.addEventListener(
      'change',
      (e) => {
        if (!draft) return;
        draft.enabled = Boolean(e.detail?.checked ?? enabledToggle.checked);
        emitDirty();
      },
      opts,
    );

    const sortInput = root.$('#cfg-sort');
    sortInput?.addEventListener(
      'input',
      (e) => {
        if (!draft) return;
        const parsed = Number.parseInt(String(e.detail?.value ?? sortInput.value ?? '0'), 10);
        draft.sortOrder = Number.isFinite(parsed) ? parsed : 0;
        emitDirty();
      },
      opts,
    );

    const editor = root.$('#cfg-editor');
    editor?.addEventListener(
      'input',
      (e) => {
        if (!draft) return;
        draft.guideSource = String(e.detail?.value ?? editor.value ?? '');
        emitDirty();
      },
      opts,
    );

    root.$('#btn-guide-punct')?.addEventListener(
      'click',
      () => {
        const modal = root.$('#arcade-punct-modal');
        if (modal && editor) modal.openForEditor(editor);
      },
      opts,
    );
    root.$('#btn-save-game')?.addEventListener('click', () => void saveCurrent(), opts);
    root.$('#btn-clear-scores')?.addEventListener('click', () => void clearSelectedScores(), opts);
  }

  return {
    get selectedGameId() {
      return selectedGameId;
    },
    get draft() {
      return draft;
    },
    get saving() {
      return saving;
    },
    hasUnsavedChanges,
    loadDraftFromGame,
    selectGame,
    saveCurrent,
    quickToggleEnabled,
    toggleEditorMode: () => setEditorMode(editorMode === 'write' ? 'preview' : 'write'),
    renderMeta,
    bind,
  };
}
