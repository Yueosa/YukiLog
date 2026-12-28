/**
 * 《夜樱 2067》紧凑 3-Tab 可视化图灵工坊：<yukilog-turing-workshop>
 * - 零 AI 废话，纯暗夜星光配色，3 个标签页（规则 / 纸带与输出 / 分享码）单屏不溢出；
 * - 规则采用一键点击切换的可视化积木行，不用背代码语法；
 * - 支持 YKTM1Z 短程序码与 .json 文件跨人分享。
 */

import '../../../../shared/components/modal.js';
import '../../../../shared/components/segmented.js';
import { toast } from '../../../../shared/components/toast.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_2067_COPY } from '../../../../shared/copy/arcade-2067.js';
import {
  ALLOWED_SYMBOLS,
  HALT_STATE,
  TURING_PRESETS,
  cloneProgram,
  encodeProgramCode,
  encodeProgramJson,
  evaluateTapeOutput,
  findPreset,
  isOfficialProgramSpec,
  parseProgramInput,
  validateTuringProgram,
} from './turing-engine.js';

const arcadeDarkSheet = await loadStyleSheet(new URL('../../arcade-dark.css', import.meta.url));
const sheet = await loadStyleSheet(new URL('./workshop-modal.css', import.meta.url));

function downloadJson(filename, text) {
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

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 回落只读框
    }
  }
  return false;
}

function symToneClass(sym) {
  if (sym === '6') return 'is-six';
  if (sym === '7') return 'is-seven';
  if (sym === '_') return 'is-blank';
  return '';
}

function createBlankCustomProgram() {
  return {
    id: 'custom',
    isOfficial: false,
    name: '自定义图灵机',
    author: '',
    description: '',
    initialState: 'q0',
    tapeMode: 'custom',
    defaultBlank: '_',
    inputTape: '67',
    startPos: 0,
    outputMode: 'tape',
    transitions: [
      { state: 'q0', read: '6', write: '7', dir: 'R', stride: 1, nextState: 'q0' },
      { state: 'q0', read: '7', write: '6', dir: 'R', stride: 1, nextState: 'q0' },
      { state: 'q0', read: '_', write: '_', dir: 'S', stride: 0, nextState: HALT_STATE },
    ],
    outputMappings: [],
  };
}

export class YukilogTuringWorkshop extends YukilogElement {
  static styles = [arcadeDarkSheet, sheet];

  #shellMounted = false;
  #activeTab = 'rules'; // 'rules' | 'tape' | 'share'
  #draft = cloneProgram(TURING_PRESETS[0]);
  #errorMsg = '';
  #importText = '';

  get open() {
    return Boolean(this.$('#ws-modal')?.open);
  }

  openWithProgram(program) {
    this.#activeTab = 'rules';
    this.#loadDraft(program || TURING_PRESETS[0]);
    this.#importText = '';
    const impTa = this.$('#ws-import-text');
    if (impTa) impTa.value = '';
    this.#hideCodeFallback();
    this.#syncTabs();
    const modal = this.$('#ws-modal');
    if (modal) modal.open = true;
  }

  close() {
    const modal = this.$('#ws-modal');
    if (modal?.open) modal.close();
  }

  #loadDraft(program) {
    this.#draft = cloneProgram(program);
    this.#errorMsg = '';
    this.#syncAll();
  }

  #hideCodeFallback() {
    const box = this.$('#ws-fallback');
    const ta = this.$('#ws-fallback-code');
    if (box) box.hidden = true;
    if (ta) ta.value = '';
  }

  #showCodeFallback(code) {
    const box = this.$('#ws-fallback');
    const ta = this.$('#ws-fallback-code');
    if (ta) ta.value = code;
    if (box) box.hidden = false;
  }

  #buildCandidate() {
    const candidate = validateTuringProgram(this.#draft);
    if (!candidate) {
      this.#errorMsg = ARCADE_2067_COPY.workshop.invalidProgramError;
      this.#renderError();
      return null;
    }
    this.#errorMsg = '';
    this.#renderError();
    return candidate;
  }

  #renderError() {
    const el = this.$('#ws-rules-error');
    if (!el) return;
    el.hidden = !this.#errorMsg;
    el.textContent = this.#errorMsg;
  }

  #syncStatusBadge() {
    const badge = this.$('#ws-status-badge');
    if (!badge) return;
    const c = ARCADE_2067_COPY.workshop;
    const official = isOfficialProgramSpec(this.#draft);
    badge.textContent = official ? c.officialTag : c.sandboxTag;
    badge.setAttribute('tone', official ? 'secondary' : 'primary');
  }

  #syncTabs() {
    const seg = this.$('#ws-seg-tab');
    if (seg && seg.value !== this.#activeTab) seg.value = this.#activeTab;
    for (const pane of this.$$('[data-ws-pane]')) {
      pane.hidden = pane.dataset.wsPane !== this.#activeTab;
    }
  }

  #markCustom() {
    if (this.#draft.id !== 'custom') {
      this.#draft.id = 'custom';
      this.#renderPresets();
    }
    this.#syncStatusBadge();
  }

  #syncAll() {
    const d = this.#draft;
    const setVal = (sel, val) => {
      const el = this.$(sel);
      if (el) el.value = val ?? '';
    };
    setVal('#ws-start-state', d.initialState);
    setVal('#ws-input-tape', d.inputTape);
    setVal('#ws-name', d.name);
    setVal('#ws-author', d.author);

    const segTape = this.$('#ws-seg-tape-mode');
    if (segTape) segTape.value = d.tapeMode;
    const segBlank = this.$('#ws-seg-blank');
    if (segBlank) segBlank.value = d.defaultBlank === '6' || d.defaultBlank === '7' ? d.defaultBlank : '_';
    const segOut = this.$('#ws-seg-output-mode');
    if (segOut) segOut.value = d.outputMode;

    const customWrap = this.$('#ws-custom-fields');
    if (customWrap) customWrap.hidden = d.tapeMode === 'random67';

    this.#renderPresets();
    this.#renderRuleRows();
    this.#renderTapePreview();
    this.#renderMappings();
    this.#renderError();
    this.#syncStatusBadge();
  }

  #renderPresets() {
    const host = this.$('#ws-presets-host');
    if (!host) return;
    const c = ARCADE_2067_COPY.workshop;
    renderInto(
      host,
      html`
        <div class="ws-presets">
          ${TURING_PRESETS.map((p) => {
            const active = this.#draft.id === p.id;
            return html`
              <yukilog-button
                size="xs"
                pill
                tone="${active ? 'primary' : 'secondary'}"
                data-preset-id="${p.id}"
              >
                <span>${p.name}</span>
              </yukilog-button>
            `;
          })}
          <yukilog-button
            size="xs"
            pill
            tone="${this.#draft.id === 'custom' ? 'primary' : 'ghost'}"
            id="btn-new-custom"
          >
            <yukilog-icon name="plus" size="11"></yukilog-icon>
            <span>${c.newCustomBtn}</span>
          </yukilog-button>
        </div>
      `,
    );

    const opts = { signal: this.signal };
    for (const btn of host.querySelectorAll('[data-preset-id]')) {
      btn.addEventListener(
        'click',
        () => {
          const preset = findPreset(btn.dataset.presetId);
          if (preset) this.#loadDraft(preset);
        },
        opts,
      );
    }
    host.querySelector('#btn-new-custom')?.addEventListener(
      'click',
      () => {
        this.#loadDraft(createBlankCustomProgram());
        this.#activeTab = 'rules';
        this.#syncTabs();
      },
      opts,
    );
  }

  #renderTapePreview() {
    const host = this.$('#ws-tape-preview-host');
    if (!host) return;
    const d = this.#draft;
    if (d.tapeMode === 'random67') {
      host.replaceChildren();
      return;
    }

    const c = ARCADE_2067_COPY.workshop;
    const blank = d.defaultBlank || '_';
    const raw = String(d.inputTape || '');
    const startPos = Number.isInteger(d.startPos) ? d.startPos : 0;

    // 预览窗口围绕 0..raw.length 与 startPos 展开，保证总能看到左右未填格的默认填充效果
    const lo = Math.min(-1, startPos - 1);
    const hi = Math.max(raw.length + 1, startPos + 1, 6);
    const coords = [];
    for (let x = lo; x <= Math.min(hi, lo + 11); x += 1) {
      coords.push(x);
    }

    // 计算当前初始纸带对应的实时解码预览
    const simMap = new Map();
    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i];
      if (ALLOWED_SYMBOLS.includes(ch) && ch !== blank) simMap.set(i, ch);
    }
    let decodeSummary = '';
    if (d.outputMode !== 'none') {
      const ev = evaluateTapeOutput(d, simMap);
      const rawTxt = ev.rawSlice || '_';
      if (d.outputMode === 'binary67' && ev.rawSlice && /^[67]+$/.test(ev.rawSlice)) {
        const bin = ev.rawSlice.replace(/6/g, '0').replace(/7/g, '1');
        decodeSummary = `${rawTxt} (${bin}₂) → ${ev.decodedText}`;
      } else if (ev.decodedText && ev.decodedText !== rawTxt) {
        decodeSummary = `${rawTxt} → ${ev.decodedText}`;
      } else {
        decodeSummary = rawTxt;
      }
    }

    renderInto(
      host,
      html`
        <div class="ws-tape-preview">
          <div class="ws-row-head">
            <span class="ws-label">${c.fieldTapePreview}</span>
            <div class="ws-preview-badges">
              <yukilog-badge size="xs" tone="primary">${c.startPosBadge(startPos)}</yukilog-badge>
              ${decodeSummary ? html`<yukilog-badge size="xs" tone="secondary">${decodeSummary}</yukilog-badge>` : ''}
            </div>
          </div>
          <div class="ws-mini-strip">
            ${coords.map((coord) => {
              const ch = coord >= 0 && coord < raw.length && ALLOWED_SYMBOLS.includes(raw[coord]) ? raw[coord] : blank;
              const isStart = coord === startPos;
              const isInput = coord >= 0 && coord < raw.length;
              return html`
                <button
                  type="button"
                  class="ws-mini-cell ${symToneClass(ch)} ${isStart ? 'is-start' : ''} ${isInput ? 'is-input' : ''}"
                  data-start-coord="${coord}"
                >
                  <span class="ws-mini-ptr" aria-hidden="true">${isStart ? '▼' : ''}</span>
                  <span class="ws-mini-sym">${ch === '_' ? '·' : ch}</span>
                  <span class="ws-mini-idx">${coord > 0 ? `+${coord}` : coord}</span>
                </button>
              `;
            })}
          </div>
        </div>
      `,
    );

    const opts = { signal: this.signal };
    for (const btn of host.querySelectorAll('[data-start-coord]')) {
      btn.addEventListener(
        'click',
        () => {
          this.#draft.startPos = Number(btn.dataset.startCoord);
          this.#markCustom();
          this.#renderTapePreview();
        },
        opts,
      );
    }
  }

  #renderRuleRows() {
    const host = this.$('#ws-rules-host');
    if (!host) return;
    const c = ARCADE_2067_COPY.workshop;
    const rows = this.#draft.transitions || [];

    renderInto(
      host,
      html`
        <div class="ws-rule-grid-head">
          <span>${c.colState}</span>
          <span>${c.colRead}</span>
          <span></span>
          <span>${c.colWrite}</span>
          <span>${c.colMove}</span>
          <span>${c.colNext}</span>
          <span></span>
        </div>
        ${rows.map((r, idx) => {
          const dirLabel = r.dir === 'R' ? c.dirRight : r.dir === 'L' ? c.dirLeft : c.dirStay;
          return html`
            <div class="ws-rule-row">
              <yukilog-input
                size="sm"
                data-r-field="state"
                data-r-idx="${idx}"
                value="${r.state}"
              ></yukilog-input>

              <button
                type="button"
                class="ws-sym-pill ${symToneClass(r.read)}"
                data-r-cycle="read"
                data-r-idx="${idx}"
              >
                ${r.read === '_' ? '·' : r.read}
              </button>

              <span class="ws-arrow" aria-hidden="true">→</span>

              <button
                type="button"
                class="ws-sym-pill ${symToneClass(r.write)}"
                data-r-cycle="write"
                data-r-idx="${idx}"
              >
                ${r.write === '_' ? '·' : r.write}
              </button>

              <div class="ws-move-group">
                <button
                  type="button"
                  class="ws-move-btn"
                  data-r-dir="${idx}"
                >
                  ${dirLabel}
                </button>
                <button
                  type="button"
                  class="ws-move-btn"
                  data-r-stride="${idx}"
                  ${r.dir === 'S' ? 'disabled' : ''}
                >
                  ${r.dir === 'S' ? '-' : `${r.stride || 1}${c.strideUnit}`}
                </button>
              </div>

              <yukilog-input
                size="sm"
                data-r-field="nextState"
                data-r-idx="${idx}"
                value="${r.nextState}"
              ></yukilog-input>

              <yukilog-button
                size="xs"
                tone="ghost"
                icon
                pill
                data-r-del="${idx}"
                aria-label="${c.removeRuleAria}"
              >
                <yukilog-icon name="trash" size="13"></yukilog-icon>
              </yukilog-button>
            </div>
          `;
        })}
      `,
    );

    const opts = { signal: this.signal };
    for (const inp of host.querySelectorAll('[data-r-field]')) {
      inp.addEventListener(
        'input',
        (event) => {
          const idx = Number(inp.dataset.rIdx);
          const field = inp.dataset.rField;
          const val = String(event.detail?.value ?? inp.value ?? '');
          if (this.#draft.transitions[idx]) {
            this.#draft.transitions[idx][field] = val.slice(0, 12);
            this.#errorMsg = '';
            this.#renderError();
            this.#markCustom();
          }
        },
        opts,
      );
    }

    for (const btn of host.querySelectorAll('[data-r-cycle]')) {
      btn.addEventListener(
        'click',
        () => {
          const idx = Number(btn.dataset.rIdx);
          const field = btn.dataset.rCycle;
          const row = this.#draft.transitions[idx];
          if (!row) return;
          const next = (ALLOWED_SYMBOLS.indexOf(row[field]) + 1) % ALLOWED_SYMBOLS.length;
          row[field] = ALLOWED_SYMBOLS[next];
          this.#errorMsg = '';
          this.#renderRuleRows();
          this.#renderError();
          this.#markCustom();
        },
        opts,
      );
    }

    for (const btn of host.querySelectorAll('[data-r-dir]')) {
      btn.addEventListener(
        'click',
        () => {
          const idx = Number(btn.dataset.rDir);
          const row = this.#draft.transitions[idx];
          if (!row) return;
          const order = ['R', 'L', 'S'];
          row.dir = order[(order.indexOf(row.dir) + 1) % order.length];
          row.stride = row.dir === 'S' ? 0 : Math.max(1, row.stride || 1);
          this.#renderRuleRows();
          this.#markCustom();
        },
        opts,
      );
    }

    for (const btn of host.querySelectorAll('[data-r-stride]')) {
      btn.addEventListener(
        'click',
        () => {
          const idx = Number(btn.dataset.rStride);
          const row = this.#draft.transitions[idx];
          if (!row || row.dir === 'S') return;
          row.stride = (row.stride % 4) + 1;
          this.#renderRuleRows();
          this.#markCustom();
        },
        opts,
      );
    }

    for (const btn of host.querySelectorAll('[data-r-del]')) {
      btn.addEventListener(
        'click',
        () => {
          const idx = Number(btn.dataset.rDel);
          if (this.#draft.transitions.length <= 1) return;
          this.#draft.transitions.splice(idx, 1);
          this.#renderRuleRows();
          this.#markCustom();
        },
        opts,
      );
    }
  }

  #renderMappings() {
    const host = this.$('#ws-mappings-host');
    if (!host) return;
    const c = ARCADE_2067_COPY.workshop;
    const list = this.#draft.outputMappings || [];
    if (list.length === 0) {
      host.replaceChildren();
      return;
    }

    renderInto(
      host,
      html`
        <div class="ws-mappings-list">
          ${list.map(
            (m, idx) => html`
              <div class="ws-mapping-row">
                <span class="ws-map-tag">${c.mappingWhenLabel}</span>
                <yukilog-input
                  size="sm"
                  data-m-field="match"
                  data-m-idx="${idx}"
                  value="${m.match}"
                  placeholder="${c.mappingMatchPlaceholder}"
                ></yukilog-input>
                <span class="ws-arrow" aria-hidden="true">→</span>
                <yukilog-input
                  size="sm"
                  data-m-field="text"
                  data-m-idx="${idx}"
                  value="${m.text}"
                  placeholder="${c.mappingTextPlaceholder}"
                ></yukilog-input>
                <yukilog-button size="xs" tone="secondary" pill data-m-expr="${idx}">
                  <span>${m.expr === 'shy' ? c.mappingExprShy : m.expr === 'sleepy' ? c.mappingExprSleepy : c.mappingExprHappy}</span>
                </yukilog-button>
                <yukilog-button
                  size="xs"
                  tone="ghost"
                  icon
                  pill
                  data-m-del="${idx}"
                  aria-label="${c.removeMappingAria}"
                >
                  <yukilog-icon name="trash" size="13"></yukilog-icon>
                </yukilog-button>
              </div>
            `,
          )}
        </div>
      `,
    );

    const opts = { signal: this.signal };
    for (const inp of host.querySelectorAll('[data-m-field]')) {
      inp.addEventListener(
        'input',
        (event) => {
          const idx = Number(inp.dataset.mIdx);
          const field = inp.dataset.mField;
          if (this.#draft.outputMappings[idx]) {
            this.#draft.outputMappings[idx][field] = String(event.detail?.value ?? inp.value ?? '');
            this.#draft.id = 'custom';
          }
        },
        opts,
      );
    }
    for (const btn of host.querySelectorAll('[data-m-expr]')) {
      btn.addEventListener(
        'click',
        () => {
          const idx = Number(btn.dataset.mExpr);
          const item = this.#draft.outputMappings[idx];
          if (!item) return;
          const order = ['happy', 'shy', 'sleepy'];
          item.expr = order[(order.indexOf(item.expr) + 1) % order.length];
          this.#draft.id = 'custom';
          this.#renderMappings();
        },
        opts,
      );
    }
    for (const btn of host.querySelectorAll('[data-m-del]')) {
      btn.addEventListener(
        'click',
        () => {
          this.#draft.outputMappings.splice(Number(btn.dataset.mDel), 1);
          this.#draft.id = 'custom';
          this.#renderMappings();
        },
        opts,
      );
    }
  }

  async #handleCopyCode() {
    const c = ARCADE_2067_COPY.workshop;
    const candidate = this.#buildCandidate();
    if (!candidate) return;
    const code = await encodeProgramCode(candidate);
    if (!code) return;
    if (await copyText(code)) {
      this.#hideCodeFallback();
      toast.success(c.codeCopiedToast);
    } else {
      this.#showCodeFallback(code);
    }
  }

  #handleDownloadJson() {
    const c = ARCADE_2067_COPY.workshop;
    const candidate = this.#buildCandidate();
    if (!candidate) return;
    const text = encodeProgramJson(candidate);
    if (!text) return;
    const slug = candidate.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 20) || 'program';
    downloadJson(`yukilog-2067-${slug}.json`, text);
    toast.success(c.jsonDownloadedToast);
  }

  async #handleImportText(rawText) {
    const c = ARCADE_2067_COPY.workshop;
    const res = await parseProgramInput(rawText);
    if (!res.ok || !res.program) {
      toast.error(c.importInvalidToast);
      return;
    }
    this.#loadDraft(res.program);
    this.#activeTab = 'rules';
    this.#syncTabs();
    toast.success(c.importLoadedToast(res.program.name));
  }

  #handleApply() {
    const candidate = this.#buildCandidate();
    if (!candidate) return;
    this.emit('workshop-apply', { program: candidate });
    this.close();
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_2067_COPY.workshop;

    return html`
      <yukilog-modal id="ws-modal" class="arcade-dark-scope" layer="overlay" size="lg" heading="${c.modalTitle}">
        <div class="ws-shell">
          <div class="ws-top-bar">
            <div id="ws-presets-host"></div>
            <yukilog-badge id="ws-status-badge" size="xs" tone="secondary">${c.officialTag}</yukilog-badge>
          </div>

          <div class="ws-tab-bar">
            <yukilog-segmented id="ws-seg-tab" tone="ink" value="rules"></yukilog-segmented>
          </div>

          <!-- Tab 1：可视化规则 -->
          <section class="ws-pane" data-ws-pane="rules">
            <div class="ws-row-head">
              <div class="ws-inline-field">
                <span class="ws-label">${c.startStateLabel}</span>
                <yukilog-input class="ws-start-input" id="ws-start-state" size="sm"></yukilog-input>
              </div>
              <yukilog-button id="btn-add-rule" size="xs" tone="secondary" pill>
                <yukilog-icon name="plus" size="12"></yukilog-icon>
                <span>${c.addRuleBtn}</span>
              </yukilog-button>
            </div>
            <div class="ws-rules-wrap" id="ws-rules-host"></div>
            <p class="ws-rules-error" id="ws-rules-error" hidden></p>
          </section>

          <!-- Tab 2：纸带与输出 -->
          <section class="ws-pane" data-ws-pane="tape" hidden>
            <div class="ws-card">
              <div class="ws-grid-2">
                <div class="ws-field">
                  <span class="ws-label">${c.fieldTapeMode}</span>
                  <yukilog-segmented id="ws-seg-tape-mode" tone="ink" value="random67"></yukilog-segmented>
                </div>
                <div class="ws-field">
                  <span class="ws-label">${c.fieldOutputMode}</span>
                  <yukilog-segmented id="ws-seg-output-mode" tone="ink" value="none"></yukilog-segmented>
                </div>
              </div>

              <div class="ws-custom-fields" id="ws-custom-fields">
                <div class="ws-grid-2">
                  <div class="ws-field">
                    <span class="ws-label">${c.fieldInput}</span>
                    <yukilog-input id="ws-input-tape" size="sm" placeholder="${c.placeholderInput}"></yukilog-input>
                  </div>
                  <div class="ws-field">
                    <span class="ws-label ws-label-tip" data-tip="${c.fieldBlankTip}">${c.fieldBlank}</span>
                    <yukilog-segmented id="ws-seg-blank" tone="ink" value="_"></yukilog-segmented>
                  </div>
                </div>
                <div id="ws-tape-preview-host"></div>
              </div>
            </div>

            <div class="ws-card">
              <div class="ws-row-head">
                <span class="ws-label ws-label-tip" data-tip="${c.mappingsTip}">${c.mappingsHeading}</span>
                <yukilog-button id="btn-add-mapping" size="xs" tone="secondary" pill>
                  <yukilog-icon name="plus" size="12"></yukilog-icon>
                  <span>${c.addMappingBtn}</span>
                </yukilog-button>
              </div>
              <div id="ws-mappings-host"></div>
            </div>
          </section>

          <!-- Tab 3：分享码 -->
          <section class="ws-pane" data-ws-pane="share" hidden>
            <div class="ws-card">
              <div class="ws-grid-2">
                <div class="ws-field">
                  <span class="ws-label">${c.fieldName}</span>
                  <yukilog-input id="ws-name" size="sm" placeholder="${c.placeholderName}"></yukilog-input>
                </div>
                <div class="ws-field">
                  <span class="ws-label">${c.fieldAuthor}</span>
                  <yukilog-input id="ws-author" size="sm" placeholder="${c.placeholderAuthor}"></yukilog-input>
                </div>
              </div>
              <div class="ws-actions-row">
                <yukilog-button id="btn-ws-copy-code" size="sm" tone="primary" pill>
                  <yukilog-icon name="copy" size="13"></yukilog-icon>
                  <span>${c.copyCodeBtn}</span>
                </yukilog-button>
                <yukilog-button id="btn-ws-download-json" size="sm" tone="secondary" pill>
                  <yukilog-icon name="download" size="13"></yukilog-icon>
                  <span>${c.downloadJsonBtn}</span>
                </yukilog-button>
              </div>
              <div class="ws-field ws-fallback" id="ws-fallback" hidden>
                <span class="ws-label">${c.codeFallbackLabel}</span>
                <yukilog-textarea id="ws-fallback-code" rows="2" readonly></yukilog-textarea>
              </div>
            </div>

            <div class="ws-card">
              <input class="ws-file-input" id="ws-file-input" type="file" accept=".json,.txt,application/json,text/plain" />
              <yukilog-textarea id="ws-import-text" rows="2" placeholder="${c.importCodePlaceholder}"></yukilog-textarea>
              <div class="ws-actions-row">
                <yukilog-button id="btn-ws-import-file" size="sm" tone="secondary" pill>
                  <yukilog-icon name="upload" size="13"></yukilog-icon>
                  <span>${c.importFileBtn}</span>
                </yukilog-button>
                <yukilog-button id="btn-ws-import-load" size="sm" tone="primary" pill>
                  <yukilog-icon name="check" size="13"></yukilog-icon>
                  <span>${c.importLoadBtn}</span>
                </yukilog-button>
              </div>
            </div>
          </section>
        </div>

        <div slot="footer" class="ws-footer-actions">
          <yukilog-button id="btn-ws-close" size="sm" tone="secondary" pill>
            <span>${c.closeBtn}</span>
          </yukilog-button>
          <yukilog-button id="btn-ws-apply" size="sm" tone="primary" pill>
            <yukilog-icon name="play" size="13"></yukilog-icon>
            <span>${c.applyBtn}</span>
          </yukilog-button>
        </div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const c = ARCADE_2067_COPY.workshop;
    const opts = { signal: this.signal };

    this.$('#ws-modal')?.addEventListener('close', () => this.emit('close'), opts);
    this.$('#btn-ws-close')?.addEventListener('click', () => this.close(), opts);
    this.$('#btn-ws-apply')?.addEventListener('click', () => this.#handleApply(), opts);

    const segTab = this.$('#ws-seg-tab');
    if (segTab) {
      segTab.options = [
        { value: 'rules', label: c.tabRules },
        { value: 'tape', label: c.tabTape },
        { value: 'share', label: c.tabShare },
      ];
      segTab.value = this.#activeTab;
      segTab.addEventListener(
        'change',
        (event) => {
          const val = String(event.detail?.value || 'rules');
          this.#activeTab = val;
          this.#syncTabs();
        },
        opts,
      );
    }

    const bindInput = (sel, field, maxLen) => {
      const el = this.$(sel);
      el?.addEventListener(
        'input',
        (event) => {
          this.#draft[field] = String(event.detail?.value ?? el.value ?? '').slice(0, maxLen);
          this.#markCustom();
          if (field === 'inputTape') this.#renderTapePreview();
        },
        opts,
      );
    };
    bindInput('#ws-start-state', 'initialState', 12);
    bindInput('#ws-input-tape', 'inputTape', 64);
    bindInput('#ws-name', 'name', 32);
    bindInput('#ws-author', 'author', 24);

    this.$('#btn-add-rule')?.addEventListener(
      'click',
      () => {
        if ((this.#draft.transitions || []).length >= 80) return;
        const last = this.#draft.transitions[this.#draft.transitions.length - 1];
        const nextState = last?.state || this.#draft.initialState || 'q0';
        const usedRead = new Set(this.#draft.transitions.filter((r) => r.state === nextState).map((r) => r.read));
        const pickRead = ALLOWED_SYMBOLS.find((s) => !usedRead.has(s)) || '_';
        this.#draft.transitions.push({
          state: nextState,
          read: pickRead,
          write: pickRead === '6' ? '7' : '6',
          dir: 'R',
          stride: 1,
          nextState: pickRead === '_' ? HALT_STATE : nextState,
        });
        this.#renderRuleRows();
        this.#markCustom();
      },
      opts,
    );

    const segTape = this.$('#ws-seg-tape-mode');
    if (segTape) {
      segTape.options = [
        { value: 'random67', label: c.tapeModeRandom },
        { value: 'custom', label: c.tapeModeCustom },
      ];
      segTape.addEventListener(
        'change',
        (event) => {
          this.#draft.tapeMode = event.detail?.value === 'random67' ? 'random67' : 'custom';
          const customWrap = this.$('#ws-custom-fields');
          if (customWrap) customWrap.hidden = this.#draft.tapeMode === 'random67';
          this.#markCustom();
          this.#renderTapePreview();
        },
        opts,
      );
    }

    const segBlank = this.$('#ws-seg-blank');
    if (segBlank) {
      segBlank.options = [
        { value: '_', label: '_' },
        { value: '6', label: '6' },
        { value: '7', label: '7' },
      ];
      segBlank.addEventListener(
        'change',
        (event) => {
          this.#draft.defaultBlank = String(event.detail?.value || '_');
          this.#markCustom();
          this.#renderTapePreview();
        },
        opts,
      );
    }

    const segOut = this.$('#ws-seg-output-mode');
    if (segOut) {
      segOut.options = [
        { value: 'none', label: c.outputModeNone },
        { value: 'tape', label: c.outputModeTape },
        { value: 'binary67', label: c.outputModeBinary },
        { value: 'unary7', label: c.outputModeUnary },
      ];
      segOut.addEventListener(
        'change',
        (event) => {
          this.#draft.outputMode = String(event.detail?.value || 'tape');
          this.#markCustom();
          this.#renderTapePreview();
        },
        opts,
      );
    }

    this.$('#btn-add-mapping')?.addEventListener(
      'click',
      () => {
        if ((this.#draft.outputMappings || []).length >= 12) return;
        this.#draft.outputMappings.push({ match: '', text: '', expr: 'happy' });
        this.#markCustom();
        this.#renderMappings();
      },
      opts,
    );

    this.$('#btn-ws-copy-code')?.addEventListener('click', () => void this.#handleCopyCode(), opts);
    this.$('#btn-ws-download-json')?.addEventListener('click', () => this.#handleDownloadJson(), opts);

    const impTa = this.$('#ws-import-text');
    impTa?.addEventListener(
      'input',
      (event) => {
        this.#importText = String(event.detail?.value ?? impTa.value ?? '');
      },
      opts,
    );

    const fileInput = this.$('#ws-file-input');
    this.$('#btn-ws-import-file')?.addEventListener('click', () => fileInput?.click(), opts);
    fileInput?.addEventListener(
      'change',
      async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          this.#importText = text;
          if (impTa) impTa.value = text;
          await this.#handleImportText(text);
        } catch {
          toast.error(c.importInvalidToast);
        }
        fileInput.value = '';
      },
      opts,
    );

    this.$('#btn-ws-import-load')?.addEventListener('click', () => void this.#handleImportText(this.#importText), opts);

    this.#syncTabs();
    this.#syncAll();
  }
}

defineElement('yukilog-turing-workshop', YukilogTuringWorkshop);
