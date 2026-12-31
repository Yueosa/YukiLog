/**
 * 共享写作辅助组件：<yukilog-punctuation-modal>
 * - 提供 LianMarkup 感知的半角 ↔ 全角智能标点转换与逐行勾选预览；
 * - 预缓存文档语法保护区间 + 事件委托 + 滚动渐进挂载（首屏仅挂载 40 行，滚动无缝追加，杜绝长文数百个 Shadow DOM 同步阻塞主线程导致点击或切方向卡顿）；
 * - 应用后通过 `<yukilog-editor>.applyMarkedReplacements()` 原子写入并高亮变动符号（支持光标触碰消隐与旁挂单处撤回）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../core/element.js';
import { html, renderInto } from '../core/html.js';
import {
  PUNCTUATION_GROUPS,
  defaultEnabledGroups,
  formatPunctuationToken,
  preparePunctuationDoc,
  scanPunctuationConversions,
} from '../core/punctuation.js';
import { ADMIN_COPY } from '../copy/admin.js';
import { COMMON_COPY } from '../copy/common.js';
import { toast } from '../ui/toast.js';
import '../ui/modal.js';
import '../ui/segmented.js';
import '../ui/toggle.js';
import '../ui/chip.js';
import '../ui/checkbox.js';
import '../ui/button.js';
import '../ui/empty.js';
import '../ui/icon.js';

const sheet = await loadStyleSheet(new URL('./punctuation-modal.css', import.meta.url));

const INITIAL_CHUNK = 40;
const APPEND_CHUNK = 60;

export class YukilogPunctuationModal extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #editor = null;
  #preparedDoc = null;
  #direction = 'to-full';
  #consumeSpaces = true;
  #enabledGroups = defaultEnabledGroups('to-full');
  #matches = [];
  #excludedIds = new Set();
  #renderedCount = 0;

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

    // 先即时拉起弹窗首帧，让滑块拥有真实几何尺寸并零延迟响应点击
    const modal = this.$('#punct-modal');
    if (modal) modal.open = true;

    const seg = this.$('#punct-dir-seg');
    if (seg) seg.value = this.#direction;
    this.#syncSpaceControl();

    const text = this.#editor?.value || '';
    this.#preparedDoc = preparePunctuationDoc(text);
    this.#rescan();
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
    const doc = this.#preparedDoc || preparePunctuationDoc(this.#editor?.value || '');
    this.#matches = scanPunctuationConversions(doc, {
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

  #syncCountsUI() {
    const c = ADMIN_COPY.punctuation;
    const total = this.#matches.length;
    const selectedCount = total - this.#excludedIds.size;
    const headTitle = this.$('#punct-preview-title');
    const bulkWrap = this.$('#punct-bulk-wrap');
    const applyBtn = this.$('#punct-apply-btn');

    if (headTitle) headTitle.textContent = c.previewHeading(selectedCount, total);
    if (bulkWrap) bulkWrap.hidden = total === 0;
    if (applyBtn) {
      applyBtn.textContent = c.applyBtn(selectedCount);
      applyBtn.disabled = selectedCount === 0;
    }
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
  }

  #buildRowElement(m, c) {
    const checked = !this.#excludedIds.has(m.id);
    const wrap = document.createElement('div');
    renderInto(
      wrap,
      html`
        <div class="preview-row ${checked ? '' : 'is-unchecked'}" data-row-id="${m.id}">
          <yukilog-checkbox data-check-id="${m.id}" ${checked ? 'checked' : ''}></yukilog-checkbox>
          <span class="preview-line">${c.lineTag(m.line)}</span>
          <div class="preview-snippet">
            <span>${m.beforeCtx}</span><span class="tok-old">${formatPunctuationToken(m.original)}</span><span class="tok-arrow">→</span><span class="tok-new">${m.converted}</span><span>${m.afterCtx}</span>
          </div>
          <yukilog-button
            size="xs"
            tone="ghost"
            pill
            data-jump-line="${m.line}"
            data-tip="${c.jumpTip}"
            aria-label="${c.jumpTip}"
          >↗</yukilog-button>
        </div>
      `,
    );
    return wrap.firstElementChild;
  }

  #appendMoreRows(limit = APPEND_CHUNK) {
    const listEl = this.$('#punct-preview-list');
    if (!listEl || this.#renderedCount >= this.#matches.length) return;
    const c = ADMIN_COPY.punctuation;
    const end = Math.min(this.#matches.length, this.#renderedCount + limit);
    const frag = document.createDocumentFragment();
    for (let i = this.#renderedCount; i < end; i += 1) {
      const row = this.#buildRowElement(this.#matches[i], c);
      if (row) frag.append(row);
    }
    listEl.append(frag);
    this.#renderedCount = end;
  }

  #renderPreview() {
    const listHost = this.$('#punct-preview-host');
    if (!listHost) return;
    const c = ADMIN_COPY.punctuation;
    const total = this.#matches.length;
    this.#renderedCount = 0;
    this.#syncCountsUI();

    if (total === 0) {
      renderInto(listHost, html`<yukilog-empty variant="surface" text="${c.emptyPreview}"></yukilog-empty>`);
      return;
    }

    const listEl = document.createElement('div');
    listEl.className = 'preview-list';
    listEl.id = 'punct-preview-list';
    listEl.addEventListener(
      'scroll',
      () => {
        if (
          this.#renderedCount < this.#matches.length &&
          listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 160
        ) {
          this.#appendMoreRows(APPEND_CHUNK);
        }
      },
      { passive: true },
    );
    listHost.replaceChildren(listEl);
    this.#appendMoreRows(INITIAL_CHUNK);
  }

  #syncRenderedCheckboxes() {
    const listEl = this.$('#punct-preview-list');
    if (!listEl) return;
    for (const row of listEl.querySelectorAll('.preview-row[data-row-id]')) {
      const id = row.dataset.rowId;
      const checked = !this.#excludedIds.has(id);
      row.classList.toggle('is-unchecked', !checked);
      const box = row.querySelector('yukilog-checkbox');
      if (box && box.checked !== checked) box.checked = checked;
    }
    this.#syncCountsUI();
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

    // 分组胶囊与预览行统一采用单点事件委托，彻底清零每次切换重复绑数百个监听器的开销
    this.$('#punct-groups')?.addEventListener(
      'click',
      (e) => {
        const chip = e.target.closest('[data-group-key]');
        const key = chip?.dataset?.groupKey;
        if (!key) return;
        if (this.#enabledGroups.has(key)) this.#enabledGroups.delete(key);
        else this.#enabledGroups.add(key);
        this.#excludedIds.clear();
        this.#rescan();
      },
      opts,
    );

    const previewHost = this.$('#punct-preview-host');
    previewHost?.addEventListener(
      'change',
      (e) => {
        const box = e.target.closest('yukilog-checkbox[data-check-id]');
        if (!box) return;
        e.stopPropagation();
        const id = box.dataset.checkId;
        if (!id) return;
        const checked = Boolean(e.detail?.checked);
        if (checked) this.#excludedIds.delete(id);
        else this.#excludedIds.add(id);
        box.closest('.preview-row')?.classList.toggle('is-unchecked', !checked);
        this.#syncCountsUI();
      },
      opts,
    );
    previewHost?.addEventListener(
      'click',
      (e) => {
        const btn = e.target.closest('[data-jump-line]');
        if (!btn) return;
        const line = Number(btn.dataset.jumpLine);
        if (Number.isFinite(line) && this.#editor?.revealLine) {
          this.#editor.revealLine(line);
        }
      },
      opts,
    );

    this.$('#punct-select-all')?.addEventListener(
      'click',
      () => {
        this.#excludedIds.clear();
        this.#syncRenderedCheckboxes();
      },
      opts,
    );
    this.$('#punct-select-none')?.addEventListener(
      'click',
      () => {
        this.#excludedIds = new Set(this.#matches.map((m) => m.id));
        this.#syncRenderedCheckboxes();
      },
      opts,
    );
    this.$('#punct-cancel-btn')?.addEventListener('click', () => this.close(), opts);
    this.$('#punct-apply-btn')?.addEventListener('click', () => this.#applySelected(), opts);
  }
}

defineElement('yukilog-punctuation-modal', YukilogPunctuationModal);
