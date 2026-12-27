/**
 * 游戏厅统一存档管理弹窗：<yukilog-arcade-save-modal>
 * - 查看/继续/清除全部 4 款游戏的本地自动存档；
 * - 一键导出全站或当前游戏存档（`.json` 文件 & `YKS1Z.` 短存档码双格式）；
 * - 拖拽/选择文件或粘贴存档码实时校验预览，支持「合并保留较新 / 完全覆盖」导入。
 */

import '../../shared/components/modal.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { toast } from '../../shared/components/toast.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { findArcadeGame } from './registry.js';
import {
  applyImportedPayload,
  buildExportPayload,
  clearAllGameSaves,
  clearGameSaveSlot,
  encodeSaveCode,
  encodeSaveFile,
  isStorageAvailable,
  listAllSavedSlots,
  parseSaveInput,
} from './saves.js';

const sheet = await loadStyleSheet(new URL('./save-modal.css', import.meta.url));

function formatRelativeTime(iso) {
  const c = PUBLIC_COPY.arcade.saves;
  const ts = Date.parse(iso || '');
  if (!Number.isFinite(ts)) return c.formatRelativeJustNow;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return c.formatRelativeJustNow;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return c.formatRelativeMins(mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return c.formatRelativeHours(hours);
  return c.formatRelativeDays(Math.floor(hours / 24));
}

function downloadJsonFile(filename, text) {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyString(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 回落到只读文本框手动复制
    }
  }
  return false;
}

export class YukilogArcadeSaveModal extends YukilogElement {
  static styles = [sheet];

  #shellMounted = false;
  #activeGameId = null;
  #importText = '';
  #importMode = 'merge';
  #parsedImport = null;
  #parseSeq = 0;

  get open() {
    return Boolean(this.$('#save-modal')?.open);
  }

  openModal({ activeGameId = null } = {}) {
    this.#activeGameId = activeGameId || null;
    this.#resetImportState();
    this.#hideExportFallback();
    this.#renderDynamicSections();

    const modal = this.$('#save-modal');
    if (modal) modal.open = true;
  }

  close() {
    const modal = this.$('#save-modal');
    if (modal?.open) modal.close();
  }

  refresh() {
    if (!this.#shellMounted) return;
    this.#renderDynamicSections();
  }

  #resetImportState() {
    this.#importText = '';
    this.#parsedImport = null;
    this.#parseSeq += 1;
    const ta = this.$('#import-textarea');
    if (ta) ta.value = '';
    const fileInput = this.$('#import-file-input');
    if (fileInput) fileInput.value = '';
    this.#renderImportStatus();
  }

  #hideExportFallback() {
    const box = this.$('#export-fallback');
    const ta = this.$('#export-fallback-code');
    if (box) box.hidden = true;
    if (ta) ta.value = '';
  }

  #showExportFallback(code) {
    const box = this.$('#export-fallback');
    const ta = this.$('#export-fallback-code');
    if (ta) ta.value = code;
    if (box) box.hidden = false;
  }

  #renderDynamicSections() {
    this.#renderSlots();
    this.#renderExportButtons();
    this.#renderImportStatus();
  }

  #renderSlots() {
    const host = this.$('#slots-host');
    const badge = this.$('#slots-count-badge');
    const clearAllBtn = this.$('#btn-clear-all');
    if (!host) return;

    const c = PUBLIC_COPY.arcade.saves;
    const slots = listAllSavedSlots();
    if (badge) badge.textContent = c.slotsCount(slots.length);
    if (clearAllBtn) clearAllBtn.hidden = slots.length === 0;

    if (slots.length === 0) {
      renderInto(
        host,
        html`<yukilog-empty variant="surface" text="${c.slotsEmpty}"></yukilog-empty>`,
      );
      return;
    }

    renderInto(
      host,
      html`
        <ul class="slots-list">
          ${slots.map((item) => {
            const game = findArcadeGame(item.gameId);
            if (!game) return '';
            const isCurrent = this.#activeGameId === game.id;
            const variantLabel = game.variantDisplayName ? game.variantDisplayName(item.variant) : item.variant;
            const summary = game.formatSaveSlot ? game.formatSaveSlot(item.data) : '';
            return html`
              <li class="slot-row ${isCurrent ? 'is-active-game' : ''}">
                <div class="slot-main">
                  <span class="slot-icon" aria-hidden="true">
                    <yukilog-icon name="${game.icon}" size="17"></yukilog-icon>
                  </span>
                  <div class="slot-info">
                    <div class="slot-title-row">
                      <span class="slot-title">${game.title}</span>
                      <yukilog-badge size="xs" tone="primary">${variantLabel}</yukilog-badge>
                      ${isCurrent
                        ? html`<yukilog-badge size="xs" tone="secondary">${c.slotActiveTag}</yukilog-badge>`
                        : ''}
                    </div>
                    <p class="slot-summary">${summary}</p>
                    <span class="slot-time">${c.slotSavedAt(formatRelativeTime(item.savedAt))}</span>
                  </div>
                </div>
                <div class="slot-actions">
                  ${!isCurrent
                    ? html`
                        <yukilog-button
                          size="xs"
                          tone="primary"
                          pill
                          data-play-slot="${item.gameId}"
                          data-play-variant="${item.variant}"
                        >
                          <yukilog-icon name="play" size="12"></yukilog-icon>
                          <span>${c.slotContinueBtn}</span>
                        </yukilog-button>
                      `
                    : ''}
                  <yukilog-button
                    size="xs"
                    tone="secondary"
                    pill
                    data-export-slot="${item.gameId}"
                  >
                    <yukilog-icon name="copy" size="12"></yukilog-icon>
                    <span>${c.slotExportBtn}</span>
                  </yukilog-button>
                  <yukilog-button
                    size="xs"
                    tone="ghost"
                    pill
                    data-delete-slot="${item.gameId}"
                    data-delete-variant="${item.variant}"
                  >
                    <yukilog-icon name="trash" size="12"></yukilog-icon>
                    <span>${c.slotDeleteBtn}</span>
                  </yukilog-button>
                </div>
              </li>
            `;
          })}
        </ul>
      `,
    );

    const opts = { signal: this.signal };
    for (const btn of host.querySelectorAll('[data-play-slot]')) {
      btn.addEventListener(
        'click',
        () => {
          const gameId = btn.dataset.playSlot;
          const variant = btn.dataset.playVariant;
          this.close();
          this.emit('arcade-save-play', { gameId, variant });
        },
        opts,
      );
    }

    for (const btn of host.querySelectorAll('[data-export-slot]')) {
      btn.addEventListener(
        'click',
        () => void this.#handleExportCode(btn.dataset.exportSlot),
        opts,
      );
    }

    for (const btn of host.querySelectorAll('[data-delete-slot]')) {
      btn.addEventListener(
        'click',
        () => void this.#handleDeleteSlot(btn.dataset.deleteSlot, btn.dataset.deleteVariant),
        opts,
      );
    }
  }

  #renderExportButtons() {
    const host = this.$('#export-actions-host');
    if (!host) return;
    const c = PUBLIC_COPY.arcade.saves;
    const activeGame = this.#activeGameId ? findArcadeGame(this.#activeGameId) : null;

    renderInto(
      host,
      html`
        <div class="export-actions">
          ${activeGame
            ? html`
                <yukilog-button size="sm" tone="primary" pill id="btn-export-current-code">
                  <yukilog-icon name="copy" size="14"></yukilog-icon>
                  <span>${c.exportCurrentCodeBtn(activeGame.title)}</span>
                </yukilog-button>
                <yukilog-button size="sm" tone="secondary" pill id="btn-export-current-file">
                  <yukilog-icon name="download" size="14"></yukilog-icon>
                  <span>${c.exportCurrentFileBtn(activeGame.title)}</span>
                </yukilog-button>
              `
            : ''}
          <yukilog-button
            size="sm"
            tone="${activeGame ? 'secondary' : 'primary'}"
            pill
            id="btn-export-all-file"
          >
            <yukilog-icon name="download" size="14"></yukilog-icon>
            <span>${c.exportAllFileBtn}</span>
          </yukilog-button>
          <yukilog-button size="sm" tone="secondary" pill id="btn-export-all-code">
            <yukilog-icon name="copy" size="14"></yukilog-icon>
            <span>${c.exportAllCodeBtn}</span>
          </yukilog-button>
        </div>
      `,
    );

    const opts = { signal: this.signal };
    host.querySelector('#btn-export-current-code')?.addEventListener(
      'click',
      () => void this.#handleExportCode(activeGame?.id || null),
      opts,
    );
    host.querySelector('#btn-export-current-file')?.addEventListener(
      'click',
      () => this.#handleExportFile(activeGame?.id || null),
      opts,
    );
    host.querySelector('#btn-export-all-file')?.addEventListener(
      'click',
      () => this.#handleExportFile(null),
      opts,
    );
    host.querySelector('#btn-export-all-code')?.addEventListener(
      'click',
      () => void this.#handleExportCode(null),
      opts,
    );
  }

  #hasExportableContent(payload) {
    const slots = listAllSavedSlots(payload);
    if (slots.length > 0) return true;
    return Boolean(
      payload?.prefs?.nickname ||
        Object.keys(payload?.prefs?.muted || {}).length > 0 ||
        Object.keys(payload?.prefs?.lastVariant || {}).length > 0,
    );
  }

  #handleExportFile(gameId = null) {
    const c = PUBLIC_COPY.arcade.saves;
    const payload = buildExportPayload({ gameId });
    if (!this.#hasExportableContent(payload)) {
      toast.info(c.exportEmptyToast);
      return;
    }
    const jsonText = encodeSaveFile(payload);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = gameId ? `-${gameId}` : '';
    downloadJsonFile(`yukilog-arcade-save${suffix}-${stamp}.json`, jsonText);
    toast.success(c.exportFileDoneToast);
  }

  async #handleExportCode(gameId = null) {
    const c = PUBLIC_COPY.arcade.saves;
    const payload = buildExportPayload({ gameId });
    if (!this.#hasExportableContent(payload)) {
      toast.info(c.exportEmptyToast);
      return;
    }
    const code = await encodeSaveCode(payload);
    const copied = await copyString(code);
    if (copied) {
      this.#hideExportFallback();
      toast.success(c.exportCodeCopiedToast);
    } else {
      this.#showExportFallback(code);
    }
  }

  async #handleDeleteSlot(gameId, variant) {
    const c = PUBLIC_COPY.arcade.saves;
    const game = findArcadeGame(gameId);
    if (!game) return;
    const vLabel = game.variantDisplayName ? game.variantDisplayName(variant) : variant;
    const confirmed = await confirmModal({
      title: c.slotDeleteTitle,
      message: c.slotDeleteMessage(game.title, vLabel),
      confirmText: c.slotDeleteConfirm,
      tone: 'danger',
    });
    if (!confirmed) return;

    clearGameSaveSlot(gameId, variant);
    this.#renderSlots();
    toast.success(c.slotDeletedToast(game.title));
    this.emit('arcade-save-changed', {
      action: 'delete',
      affectedGames: [gameId],
      deletedVariant: variant,
    });
  }

  async #handleClearAll() {
    const c = PUBLIC_COPY.arcade.saves;
    const slots = listAllSavedSlots();
    if (slots.length === 0) return;
    const confirmed = await confirmModal({
      title: c.clearAllTitle,
      message: c.clearAllMessage,
      confirmText: c.clearAllConfirm,
      tone: 'danger',
    });
    if (!confirmed) return;

    const affectedGames = [...new Set(slots.map((s) => s.gameId))];
    clearAllGameSaves();
    this.#renderSlots();
    toast.success(c.clearAllDoneToast);
    this.emit('arcade-save-changed', {
      action: 'clear-all',
      affectedGames,
    });
  }

  async #evaluateImportText(rawText) {
    const seq = ++this.#parseSeq;
    this.#importText = String(rawText || '');
    if (!this.#importText.trim()) {
      this.#parsedImport = null;
      this.#renderImportStatus();
      return;
    }
    const parsed = await parseSaveInput(this.#importText);
    if (seq !== this.#parseSeq || !this.isConnected) return;
    this.#parsedImport = parsed;
    this.#renderImportStatus();
  }

  #renderImportStatus() {
    const statusEl = this.$('#import-status');
    const modeRow = this.$('#import-mode-row');
    const applyBtn = this.$('#btn-import-apply');
    const clearBtn = this.$('#btn-import-clear');
    const c = PUBLIC_COPY.arcade.saves;

    const hasText = Boolean(this.#importText.trim());
    if (clearBtn) clearBtn.hidden = !hasText;

    if (!hasText || !this.#parsedImport) {
      if (statusEl) {
        statusEl.hidden = true;
        statusEl.className = 'import-status';
        statusEl.replaceChildren();
      }
      if (modeRow) modeRow.hidden = true;
      if (applyBtn) applyBtn.disabled = true;
      return;
    }

    if (!this.#parsedImport.ok) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = 'import-status is-error';
        statusEl.textContent = c.importParseError;
      }
      if (modeRow) modeRow.hidden = true;
      if (applyBtn) applyBtn.disabled = true;
      return;
    }

    const { slots } = this.#parsedImport;
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = 'import-status is-ok';
      renderInto(
        statusEl,
        html`
          <p class="import-preview-title">
            ${slots.length > 0 ? c.importPreviewHeading(slots.length) : c.importPreviewPrefsOnly}
          </p>
          ${slots.length > 0
            ? html`
                <ul class="import-preview-list">
                  ${slots.map((item) => {
                    const game = findArcadeGame(item.gameId);
                    if (!game) return '';
                    const vLabel = game.variantDisplayName ? game.variantDisplayName(item.variant) : item.variant;
                    const summary = game.formatSaveSlot ? game.formatSaveSlot(item.data) : '';
                    return html`
                      <li class="import-preview-item">
                        <span class="import-preview-name">${game.title}</span>
                        <yukilog-badge size="xs" tone="primary">${vLabel}</yukilog-badge>
                        <span>${summary}</span>
                      </li>
                    `;
                  })}
                </ul>
              `
            : ''}
        `,
      );
    }
    if (modeRow) modeRow.hidden = false;
    if (applyBtn) applyBtn.disabled = false;
  }

  #applyImport() {
    if (!this.#parsedImport?.ok) return;
    const c = PUBLIC_COPY.arcade.saves;
    const res = applyImportedPayload(this.#parsedImport, { mode: this.#importMode });
    this.#resetImportState();
    this.#renderSlots();
    toast.success(c.importSuccessToast(res.importedSlots));
    this.emit('arcade-save-changed', {
      action: 'import',
      mode: this.#importMode,
      affectedGames: res.affectedGames,
    });
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.arcade.saves;

    return html`
      <yukilog-modal id="save-modal" layer="overlay" size="lg" heading="${c.modalTitle}">
        <div class="save-shell">
          <p class="save-lead">${c.modalDesc}</p>

          <div class="storage-warn" id="storage-warn" ${isStorageAvailable() ? 'hidden' : ''}>
            ${c.storageWarning}
          </div>

          <section class="save-section">
            <div class="sec-head">
              <div class="sec-title-group">
                <h4 class="sec-title">${c.slotsHeading}</h4>
                <yukilog-badge id="slots-count-badge" size="xs" tone="primary">
                  ${c.slotsCount(0)}
                </yukilog-badge>
              </div>
              <yukilog-button id="btn-clear-all" size="xs" tone="danger" pill hidden>
                <yukilog-icon name="trash" size="12"></yukilog-icon>
                <span>${c.clearAllBtn}</span>
              </yukilog-button>
            </div>
            <div id="slots-host"></div>
          </section>

          <section class="save-section">
            <div class="sec-head">
              <h4 class="sec-title">${c.exportHeading}</h4>
            </div>
            <div id="export-actions-host"></div>
            <div class="export-fallback" id="export-fallback" hidden>
              <span class="export-fallback-label">${c.exportCodeFallbackTitle}</span>
              <yukilog-textarea id="export-fallback-code" rows="3" readonly></yukilog-textarea>
            </div>
          </section>

          <section class="save-section">
            <div class="sec-head">
              <h4 class="sec-title">${c.importHeading}</h4>
            </div>
            <div class="import-box">
              <input
                class="import-file-input"
                id="import-file-input"
                type="file"
                accept=".json,.txt,application/json,text/plain"
              />
              <yukilog-textarea
                id="import-textarea"
                rows="3"
                placeholder="${c.importPlaceholder}"
              ></yukilog-textarea>

              <div class="import-tools">
                <div class="import-tools-left">
                  <yukilog-button id="btn-import-file" size="sm" tone="secondary" pill>
                    <yukilog-icon name="upload" size="14"></yukilog-icon>
                    <span>${c.importFileBtn}</span>
                  </yukilog-button>
                  <yukilog-button id="btn-import-clear" size="sm" tone="ghost" pill hidden>
                    <span>${c.importClearInputBtn}</span>
                  </yukilog-button>
                </div>
              </div>

              <div class="import-status" id="import-status" hidden aria-live="polite"></div>

              <div class="import-mode-row" id="import-mode-row" hidden>
                <div class="import-mode-group">
                  <span class="import-mode-label">${c.importModeLabel}</span>
                  <yukilog-segmented id="seg-import-mode" value="merge"></yukilog-segmented>
                </div>
                <yukilog-button id="btn-import-apply" size="sm" tone="primary" pill disabled>
                  <yukilog-icon name="check" size="14"></yukilog-icon>
                  <span>${c.importApplyBtn}</span>
                </yukilog-button>
              </div>
            </div>
          </section>
        </div>

        <yukilog-button slot="footer" id="btn-save-close" size="sm" tone="secondary" pill>
          <span>${c.closeBtn}</span>
        </yukilog-button>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const c = PUBLIC_COPY.arcade.saves;
    const opts = { signal: this.signal };

    const modal = this.$('#save-modal');
    modal?.addEventListener('close', () => this.emit('close'), opts);
    this.$('#btn-save-close')?.addEventListener('click', () => this.close(), opts);
    this.$('#btn-clear-all')?.addEventListener('click', () => void this.#handleClearAll(), opts);

    const seg = this.$('#seg-import-mode');
    if (seg) {
      seg.options = [
        { value: 'merge', label: c.importModeMerge },
        { value: 'replace', label: c.importModeReplace },
      ];
      seg.value = this.#importMode;
      seg.addEventListener(
        'change',
        (event) => {
          const val = event.detail?.value;
          if (val === 'merge' || val === 'replace') {
            this.#importMode = val;
          }
        },
        opts,
      );
    }

    const ta = this.$('#import-textarea');
    ta?.addEventListener(
      'input',
      (event) => {
        const val = String(event.detail?.value ?? ta.value ?? '');
        void this.#evaluateImportText(val);
      },
      opts,
    );

    const fileInput = this.$('#import-file-input');
    this.$('#btn-import-file')?.addEventListener('click', () => fileInput?.click(), opts);
    fileInput?.addEventListener(
      'change',
      async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          if (ta) ta.value = text;
          await this.#evaluateImportText(text);
        } catch {
          toast.error(c.importParseError);
        }
        fileInput.value = '';
      },
      opts,
    );

    this.$('#btn-import-clear')?.addEventListener('click', () => this.#resetImportState(), opts);
    this.$('#btn-import-apply')?.addEventListener('click', () => this.#applyImport(), opts);

    this.#renderDynamicSections();
  }
}

defineElement('yukilog-arcade-save-modal', YukilogArcadeSaveModal);
