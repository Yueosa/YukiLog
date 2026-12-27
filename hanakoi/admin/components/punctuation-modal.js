/**
 * 管理端写作工作台共享组件：<yukilog-punctuation-modal>
 * - 文章与动态编辑页共用，提供半角 ↔ 全角智能标点转换与逐行预览；
 * - 应用后通过 `<yukilog-editor>.applyMarkedReplacements()` 原子写入并高亮变动符号（支持光标触碰消隐与旁挂单处撤回）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  PUNCTUATION_GROUPS,
  defaultEnabledGroups,
  formatPunctuationToken,
  scanPunctuationConversions,
} from '../../shared/core/punctuation.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';

const sheet = await loadStyleSheet(new URL('./punctuation-modal.css', import.meta.url));

export class YukilogPunctuationModal extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #editor = null;
  #direction = 'to-full';
  #consumeSpaces = true;
  #enabledGroups = defaultEnabledGroups('to-full');
  #matches = [];
  #excludedIds = new Set();

  get open() {
    return Boolean(this.$('#punct-modal')?.open);
  }

  openForEditor(editorEl) {
    if (!editorEl) return;
    this.#editor = editorEl;
    this.#direction = 'to-full';
    this.#consumeSpaces = true;
    this.#enabledGroups = defaultEnabledGroups('to-full');
    this.#excludedIds.clear();

    const seg = this.$('#punct-dir-seg');
    if (seg) seg.value = this.#direction;
    this.#syncSpaceControl();

    this.#rescan();
    const modal = this.$('#punct-modal');
    if (modal) modal.open = true;
  }

  #syncSpaceControl() {
    const row = this.$('#punct-space-row');
    if (row) row.classList.toggle('is-hidden', this.#direction !== 'to-full');
    const toggle = this.$('#punct-consume-space');
    if (toggle) toggle.checked = this.#consumeSpaces;
  }

  close() {
    const modal = this.$('#punct-modal');
    if (modal?.open) modal.close();
  }

  #rescan() {
    const text = this.#editor?.value || '';
    this.#matches = scanPunctuationConversions(text, {
      direction: this.#direction,
      enabledGroups: this.#enabledGroups,
      consumeSpaces: this.#consumeSpaces,
    });
    const validIds = new Set(this.#matches.map((m) => m.id));
    for (const id of [...this.#excludedIds]) {
      if (!validIds.has(id)) this.#excludedIds.delete(id);
    }
    this.#renderGroups();
    this.#renderPreview();
  }

  #selectedMatches() {
    return this.#matches.filter((m) => !this.#excludedIds.has(m.id));
  }

  #renderGroups() {
    const host = this.$('#punct-groups');
    if (!host) return;
    const c = ADMIN_COPY.punctuation;
    const availableGroups =
      this.#direction === 'to-half'
        ? PUNCTUATION_GROUPS
        : PUNCTUATION_GROUPS.filter((g) => g !== 'ideographic');

    renderInto(
      host,
      html`
        <div class="groups-chips">
          ${availableGroups.map((key) => {
            const active = this.#enabledGroups.has(key);
            return html`
              <yukilog-chip
                size="sm"
                tone="primary"
                ${active ? 'active' : ''}
                data-group-key="${key}"
              >${c.groups[key] || key}</yukilog-chip>
            `;
          })}
        </div>
      `,
    );

    for (const chip of host.querySelectorAll('[data-group-key]')) {
      chip.addEventListener('click', () => {
        const key = chip.dataset.groupKey;
        if (!key) return;
        if (this.#enabledGroups.has(key)) this.#enabledGroups.delete(key);
        else this.#enabledGroups.add(key);
        this.#excludedIds.clear();
        this.#rescan();
      });
    }
  }

  #renderPreview() {
    const headTitle = this.$('#punct-preview-title');
    const bulkWrap = this.$('#punct-bulk-wrap');
    const listHost = this.$('#punct-preview-host');
    const applyBtn = this.$('#punct-apply-btn');
    if (!listHost) return;

    const c = ADMIN_COPY.punctuation;
    const total = this.#matches.length;
    const selectedCount = total - this.#excludedIds.size;

    if (headTitle) headTitle.textContent = c.previewHeading(selectedCount, total);
    if (bulkWrap) bulkWrap.hidden = total === 0;
    if (applyBtn) {
      applyBtn.textContent = c.applyBtn(selectedCount);
      applyBtn.disabled = selectedCount === 0;
    }

    if (total === 0) {
      renderInto(listHost, html`<yukilog-empty variant="surface" text="${c.emptyPreview}"></yukilog-empty>`);
      return;
    }

    renderInto(
      listHost,
      html`
        <div class="preview-list">
          ${this.#matches.map((m) => {
            const checked = !this.#excludedIds.has(m.id);
            return html`
              <div class="preview-row ${checked ? '' : 'is-unchecked'}" data-row-id="${m.id}">
                <yukilog-checkbox data-check-id="${m.id}" ${checked ? 'checked' : ''}></yukilog-checkbox>
                <span class="preview-line">${c.lineTag(m.line)}</span>
                <div class="preview-snippet">
                  <span>${m.beforeCtx}</span><span class="tok-old">${formatPunctuationToken(m.original)}</span><span class="tok-arrow">→</span><span class="tok-new">${m.converted}</span><span>${m.afterCtx}</span>
                </div>
                <yukilog-button
                  size="xs"
                  icon
                  tone="ghost"
                  data-jump-line="${m.line}"
                  data-tip="${c.jumpTip}"
                  aria-label="${c.jumpTip}"
                >
                  <yukilog-icon name="eye" size="13"></yukilog-icon>
                </yukilog-button>
              </div>
            `;
          })}
        </div>
      `,
    );

    for (const box of listHost.querySelectorAll('yukilog-checkbox[data-check-id]')) {
      box.addEventListener('change', (e) => {
        e.stopPropagation();
        const id = box.dataset.checkId;
        if (!id) return;
        const checked = Boolean(e.detail?.checked);
        if (checked) this.#excludedIds.delete(id);
        else this.#excludedIds.add(id);
        box.closest('.preview-row')?.classList.toggle('is-unchecked', !checked);
        const sel = this.#matches.length - this.#excludedIds.size;
        if (headTitle) headTitle.textContent = c.previewHeading(sel, this.#matches.length);
        if (applyBtn) {
          applyBtn.textContent = c.applyBtn(sel);
          applyBtn.disabled = sel === 0;
        }
      });
    }

    for (const btn of listHost.querySelectorAll('[data-jump-line]')) {
      btn.addEventListener('click', () => {
        const line = Number(btn.dataset.jumpLine);
        if (Number.isFinite(line) && this.#editor?.revealLine) {
          this.#editor.revealLine(line);
        }
      });
    }
  }

  #applySelected() {
    const selected = this.#selectedMatches();
    if (!selected.length || !this.#editor) return;
    const count = this.#editor.applyMarkedReplacements(selected);
    this.close();
    if (count > 0) {
      toast.success(ADMIN_COPY.punctuation.appliedToast(count));
      this.#editor.focus?.();
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.punctuation;

    return html`
      <yukilog-modal id="punct-modal" layer="overlay" size="lg" heading="${c.modalTitle}">
        <div class="punct-shell">
          <div class="punct-controls">
            <div class="control-row">
              <span class="control-label">${c.dirLabel}</span>
              <yukilog-segmented id="punct-dir-seg" value="to-full"></yukilog-segmented>
            </div>
            <div class="control-row" id="punct-space-row">
              <span class="control-label">${c.consumeSpacesLabel}</span>
              <yukilog-toggle id="punct-consume-space" checked></yukilog-toggle>
            </div>
            <div class="groups-wrap">
              <span class="control-label">${c.groupsLabel}</span>
              <div id="punct-groups"></div>
            </div>
          </div>

          <div class="preview-head">
            <h4 class="preview-title" id="punct-preview-title">${c.previewHeading(0, 0)}</h4>
            <div class="preview-bulk" id="punct-bulk-wrap" hidden>
              <yukilog-button id="punct-select-all" size="xs" tone="ghost" pill>${c.selectAll}</yukilog-button>
              <yukilog-button id="punct-select-none" size="xs" tone="ghost" pill>${c.selectNone}</yukilog-button>
            </div>
          </div>

          <div id="punct-preview-host"></div>
        </div>

        <div slot="footer" class="modal-foot">
          <yukilog-button id="punct-cancel-btn" size="sm" tone="ghost" pill>
            ${COMMON_COPY.actions.cancel}
          </yukilog-button>
          <yukilog-button id="punct-apply-btn" size="sm" tone="ink" pill disabled>
            ${c.applyBtn(0)}
          </yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.punctuation;
    const opts = { signal: this.signal };

    const seg = this.$('#punct-dir-seg');
    if (seg) {
      seg.options = [
        { value: 'to-full', label: c.dirToFull },
        { value: 'to-half', label: c.dirToHalf },
      ];
      seg.value = this.#direction;
      seg.addEventListener(
        'change',
        (e) => {
          const next = e.detail?.value === 'to-half' ? 'to-half' : 'to-full';
          if (next === this.#direction) return;
          this.#direction = next;
          this.#enabledGroups = defaultEnabledGroups(next);
          this.#excludedIds.clear();
          this.#syncSpaceControl();
          this.#rescan();
        },
        opts,
      );
    }

    this.$('#punct-consume-space')?.addEventListener(
      'change',
      (e) => {
        e.stopPropagation();
        this.#consumeSpaces = Boolean(e.detail?.checked);
        this.#excludedIds.clear();
        this.#rescan();
      },
      opts,
    );

    this.$('#punct-select-all')?.addEventListener(
      'click',
      () => {
        this.#excludedIds.clear();
        this.#renderPreview();
      },
      opts,
    );
    this.$('#punct-select-none')?.addEventListener(
      'click',
      () => {
        this.#excludedIds = new Set(this.#matches.map((m) => m.id));
        this.#renderPreview();
      },
      opts,
    );
    this.$('#punct-cancel-btn')?.addEventListener('click', () => this.close(), opts);
    this.$('#punct-apply-btn')?.addEventListener('click', () => this.#applySelected(), opts);
  }
}

defineElement('yukilog-punctuation-modal', YukilogPunctuationModal);
