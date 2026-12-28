/**
 * 《夜樱 2067》真·图灵工坊配置与程序码分享弹窗：<yukilog-turing-workshop>
 * - 内置 4 套开箱即玩预设（夜樱 6/7 漫游 [官方计榜]、二进制 +1、6/7 回文检测、BB-3 忙碌海狸）
 * - 支持编写/校验多状态转移规则、自定义初始纸带、选择结果解码与小恋停机映射文案
 * - 支持复制/下载与导入 `YKTM1Z.` 压缩签名程序码或 `.json` 文件，方便评论区互相分享程序
 */

import '../../../../shared/components/modal.js';
import '../../../../shared/components/segmented.js';
import { toast } from '../../../../shared/components/toast.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../../../shared/core/element.js';
import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_2067_COPY } from '../../../../shared/copy/arcade-2067.js';
import {
  TURING_PRESETS,
  cloneProgram,
  encodeProgramCode,
  encodeProgramJson,
  findPreset,
  formatRulesText,
  isOfficialProgramSpec,
  parseProgramInput,
  parseRulesText,
  validateTuringProgram,
} from './turing-engine.js';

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
      // 回落只读文本框手动复制
    }
  }
  return false;
}

export class YukilogTuringWorkshop extends YukilogElement {
  static styles = [sheet];

  #shellMounted = false;
  #draft = cloneProgram(TURING_PRESETS[0]);
  #rulesText = formatRulesText(TURING_PRESETS[0].transitions);
  #rulesError = '';
  #importText = '';

  get open() {
    return Boolean(this.$('#ws-modal')?.open);
  }

  openWithProgram(program) {
    this.#loadDraft(program || TURING_PRESETS[0]);
    this.#importText = '';
    const impTa = this.$('#ws-import-text');
    if (impTa) impTa.value = '';
    this.#hideCodeFallback();
    const modal = this.$('#ws-modal');
    if (modal) modal.open = true;
  }

  close() {
    const modal = this.$('#ws-modal');
    if (modal?.open) modal.close();
  }

  #loadDraft(program) {
    this.#draft = cloneProgram(program);
    this.#rulesText = formatRulesText(this.#draft.transitions);
    this.#rulesError = '';
    this.#syncFormFields();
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

  #buildCandidateProgram() {
    const parsed = parseRulesText(this.#rulesText);
    if (!parsed.ok) {
      this.#rulesError = parsed.errorMsg;
      this.#renderRulesError();
      return null;
    }
    this.#rulesError = '';
    this.#renderRulesError();

    const candidate = validateTuringProgram({
      ...this.#draft,
      transitions: parsed.rules,
    });
    if (!candidate) {
      this.#rulesError = ARCADE_2067_COPY.workshop.invalidProgramError;
      this.#renderRulesError();
      return null;
    }
    return candidate;
  }

  #renderRulesError() {
    const el = this.$('#ws-rules-error');
    if (!el) return;
    el.hidden = !this.#rulesError;
    el.textContent = this.#rulesError;
  }

  #syncStatusBadge() {
    const badge = this.$('#ws-status-badge');
    if (!badge) return;
    const c = ARCADE_2067_COPY.workshop;
    const parsed = parseRulesText(this.#rulesText);
    const official =
      parsed.ok &&
      isOfficialProgramSpec({
        ...this.#draft,
        transitions: parsed.rules,
      });
    badge.textContent = official ? c.officialTag : c.sandboxTag;
    badge.setAttribute('tone', official ? 'secondary' : 'primary');
  }

  #syncFormFields() {
    const d = this.#draft;
    const setVal = (sel, val) => {
      const el = this.$(sel);
      if (el) el.value = val ?? '';
    };
    setVal('#ws-name', d.name);
    setVal('#ws-author', d.author);
    setVal('#ws-desc', d.description);
    setVal('#ws-input-tape', d.inputTape);
    setVal('#ws-start-state', d.initialState);
    setVal('#ws-rules-text', this.#rulesText);

    const segTape = this.$('#ws-seg-tape-mode');
    if (segTape) segTape.value = d.tapeMode;
    const segBlank = this.$('#ws-seg-blank');
    if (segBlank) segBlank.value = d.defaultBlank === '6' || d.defaultBlank === '7' ? d.defaultBlank : '_';
    const segOut = this.$('#ws-seg-output-mode');
    if (segOut) segOut.value = d.outputMode;

    const customWrap = this.$('#ws-custom-tape-fields');
    if (customWrap) customWrap.hidden = d.tapeMode === 'random67';

    const descHint = this.$('#ws-preset-desc');
    if (descHint) descHint.textContent = d.description || '';

    this.#renderPresets();
    this.#renderMappings();
    this.#renderRulesError();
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
              <yukilog-chip
                size="sm"
                tone="${p.isOfficial ? 'secondary' : 'primary'}"
                ${active ? 'active' : ''}
                data-preset-id="${p.id}"
              >
                ${p.name}${p.isOfficial ? ` · ${c.officialTag}` : ''}
              </yukilog-chip>
            `;
          })}
        </div>
      `,
    );

    const opts = { signal: this.signal };
    for (const chip of host.querySelectorAll('[data-preset-id]')) {
      chip.addEventListener(
        'click',
        () => {
          const preset = findPreset(chip.dataset.presetId);
          if (preset) this.#loadDraft(preset);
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
              <div class="ws-mapping-row" data-map-idx="${idx}">
                <yukilog-input
                  size="sm"
                  data-map-field="match"
                  data-idx="${idx}"
                  value="${m.match}"
                  placeholder="${c.mappingMatchPlaceholder}"
                ></yukilog-input>
                <yukilog-input
                  size="sm"
                  data-map-field="text"
                  data-idx="${idx}"
                  value="${m.text}"
                  placeholder="${c.mappingTextPlaceholder}"
                ></yukilog-input>
                <yukilog-button
                  size="xs"
                  tone="secondary"
                  pill
                  data-map-expr="${idx}"
                >
                  <span>${m.expr === 'shy' ? c.mappingExprShy : m.expr === 'sleepy' ? c.mappingExprSleepy : c.mappingExprHappy}</span>
                </yukilog-button>
                <yukilog-button
                  size="xs"
                  tone="ghost"
                  icon
                  pill
                  data-map-del="${idx}"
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
    for (const inp of host.querySelectorAll('[data-map-field]')) {
      inp.addEventListener(
        'input',
        (event) => {
          const idx = Number(inp.dataset.idx);
          const field = inp.dataset.mapField;
          const val = String(event.detail?.value ?? inp.value ?? '');
          if (this.#draft.outputMappings[idx]) {
            this.#draft.outputMappings[idx][field] = val;
            this.#draft.id = 'custom';
          }
        },
        opts,
      );
    }

    for (const btn of host.querySelectorAll('[data-map-expr]')) {
      btn.addEventListener(
        'click',
        () => {
          const idx = Number(btn.dataset.mapExpr);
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

    for (const btn of host.querySelectorAll('[data-map-del]')) {
      btn.addEventListener(
        'click',
        () => {
          const idx = Number(btn.dataset.mapDel);
          this.#draft.outputMappings.splice(idx, 1);
          this.#draft.id = 'custom';
          this.#renderMappings();
        },
        opts,
      );
    }
  }

  async #handleCopyCode() {
    const c = ARCADE_2067_COPY.workshop;
    const candidate = this.#buildCandidateProgram();
    if (!candidate) return;
    const code = await encodeProgramCode(candidate);
    if (!code) return;
    const copied = await copyText(code);
    if (copied) {
      this.#hideCodeFallback();
      toast.success(c.codeCopiedToast);
    } else {
      this.#showCodeFallback(code);
    }
  }

  #handleDownloadJson() {
    const c = ARCADE_2067_COPY.workshop;
    const candidate = this.#buildCandidateProgram();
    if (!candidate) return;
    const text = encodeProgramJson(candidate);
    if (!text) return;
    const slug = candidate.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '-').slice(0, 24) || 'program';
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
    toast.success(c.importLoadedToast(res.program.name));
  }

  #handleApply() {
    const candidate = this.#buildCandidateProgram();
    if (!candidate) return;
    this.emit('workshop-apply', { program: candidate });
    this.close();
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = ARCADE_2067_COPY.workshop;

    return html`
      <yukilog-modal id="ws-modal" layer="overlay" size="lg" heading="${c.modalTitle}">
        <div class="ws-shell">
          <p class="ws-lead">${c.modalLead}</p>

          <section class="ws-section">
            <div class="ws-sec-head">
              <h4 class="ws-sec-title">${c.presetsHeading}</h4>
              <yukilog-badge id="ws-status-badge" size="xs" tone="secondary">${c.officialTag}</yukilog-badge>
            </div>
            <div id="ws-presets-host"></div>
            <p class="ws-preset-desc" id="ws-preset-desc"></p>
          </section>

          <section class="ws-section">
            <div class="ws-sec-head">
              <h4 class="ws-sec-title">${c.metaHeading}</h4>
            </div>
            <div class="ws-grid-2">
              <div class="ws-field">
                <span class="ws-label">${c.fieldName}</span>
                <yukilog-input id="ws-name" size="sm" maxlength="32" placeholder="${c.placeholderName}"></yukilog-input>
              </div>
              <div class="ws-field">
                <span class="ws-label">${c.fieldAuthor}</span>
                <yukilog-input id="ws-author" size="sm" maxlength="24" placeholder="${c.placeholderAuthor}"></yukilog-input>
              </div>
            </div>
            <div class="ws-field">
              <span class="ws-label">${c.fieldDesc}</span>
              <yukilog-input id="ws-desc" size="sm" maxlength="140" placeholder="${c.placeholderDesc}"></yukilog-input>
            </div>
            <div class="ws-grid-2">
              <div class="ws-field">
                <span class="ws-label">${c.fieldTapeMode}</span>
                <yukilog-segmented id="ws-seg-tape-mode" value="random67"></yukilog-segmented>
              </div>
              <div class="ws-field">
                <span class="ws-label">${c.fieldStartState}</span>
                <yukilog-input id="ws-start-state" size="sm" maxlength="16" placeholder="${c.placeholderStartState}"></yukilog-input>
              </div>
            </div>
            <div class="ws-grid-2" id="ws-custom-tape-fields">
              <div class="ws-field">
                <span class="ws-label">${c.fieldInput}</span>
                <yukilog-input id="ws-input-tape" size="sm" maxlength="64" placeholder="${c.placeholderInput}"></yukilog-input>
              </div>
              <div class="ws-field">
                <span class="ws-label">${c.fieldBlank}</span>
                <yukilog-segmented id="ws-seg-blank" value="_"></yukilog-segmented>
              </div>
            </div>
          </section>

          <section class="ws-section">
            <div class="ws-sec-head">
              <h4 class="ws-sec-title">${c.rulesHeading}</h4>
            </div>
            <p class="ws-rules-tip">${c.rulesSyntaxTip}</p>
            <yukilog-textarea
              id="ws-rules-text"
              rows="6"
              placeholder="${c.rulesPlaceholder}"
            ></yukilog-textarea>
            <p class="ws-rules-error" id="ws-rules-error" hidden></p>
          </section>

          <section class="ws-section">
            <div class="ws-sec-head">
              <h4 class="ws-sec-title">${c.outputHeading}</h4>
            </div>
            <div class="ws-field">
              <span class="ws-label">${c.fieldOutputMode}</span>
              <yukilog-segmented id="ws-seg-output-mode" value="none"></yukilog-segmented>
            </div>
            <div class="ws-sec-head">
              <span class="ws-label">${c.mappingsHeading}</span>
              <yukilog-button id="btn-add-mapping" size="xs" tone="secondary" pill>
                <yukilog-icon name="plus" size="12"></yukilog-icon>
                <span>${c.addMappingBtn}</span>
              </yukilog-button>
            </div>
            <div id="ws-mappings-host"></div>
          </section>

          <section class="ws-section">
            <div class="ws-sec-head">
              <h4 class="ws-sec-title">${c.shareHeading}</h4>
            </div>
            <div class="ws-share-actions">
              <yukilog-button id="btn-ws-copy-code" size="sm" tone="secondary" pill>
                <yukilog-icon name="copy" size="14"></yukilog-icon>
                <span>${c.copyCodeBtn}</span>
              </yukilog-button>
              <yukilog-button id="btn-ws-download-json" size="sm" tone="secondary" pill>
                <yukilog-icon name="download" size="14"></yukilog-icon>
                <span>${c.downloadJsonBtn}</span>
              </yukilog-button>
            </div>
            <div class="ws-fallback" id="ws-fallback" hidden>
              <span class="ws-label">${c.codeFallbackLabel}</span>
              <yukilog-textarea id="ws-fallback-code" rows="2" readonly></yukilog-textarea>
            </div>
            <div class="ws-import-row">
              <input
                class="ws-file-input"
                id="ws-file-input"
                type="file"
                accept=".json,.txt,application/json,text/plain"
              />
              <yukilog-textarea
                id="ws-import-text"
                rows="2"
                placeholder="${c.importCodePlaceholder}"
              ></yukilog-textarea>
              <div class="ws-share-actions">
                <yukilog-button id="btn-ws-import-file" size="sm" tone="secondary" pill>
                  <yukilog-icon name="upload" size="14"></yukilog-icon>
                  <span>${c.importFileBtn}</span>
                </yukilog-button>
                <yukilog-button id="btn-ws-import-load" size="sm" tone="primary" pill>
                  <yukilog-icon name="check" size="14"></yukilog-icon>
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

    const bindInput = (sel, field) => {
      const el = this.$(sel);
      el?.addEventListener(
        'input',
        (event) => {
          this.#draft[field] = String(event.detail?.value ?? el.value ?? '');
          this.#draft.id = 'custom';
          if (field === 'initialState') this.#syncStatusBadge();
        },
        opts,
      );
    };
    bindInput('#ws-name', 'name');
    bindInput('#ws-author', 'author');
    bindInput('#ws-desc', 'description');
    bindInput('#ws-input-tape', 'inputTape');
    bindInput('#ws-start-state', 'initialState');

    const rulesTa = this.$('#ws-rules-text');
    rulesTa?.addEventListener(
      'input',
      (event) => {
        this.#rulesText = String(event.detail?.value ?? rulesTa.value ?? '');
        this.#draft.id = 'custom';
        this.#rulesError = '';
        this.#renderRulesError();
        this.#syncStatusBadge();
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
          const val = String(event.detail?.value || 'custom');
          this.#draft.tapeMode = val === 'random67' ? 'random67' : 'custom';
          this.#draft.id = 'custom';
          const customWrap = this.$('#ws-custom-tape-fields');
          if (customWrap) customWrap.hidden = this.#draft.tapeMode === 'random67';
          this.#syncStatusBadge();
        },
        opts,
      );
    }

    const segBlank = this.$('#ws-seg-blank');
    if (segBlank) {
      segBlank.options = [
        { value: '_', label: c.blankOptionEmpty },
        { value: '6', label: '6' },
        { value: '7', label: '7' },
      ];
      segBlank.addEventListener(
        'change',
        (event) => {
          const val = String(event.detail?.value || '_');
          this.#draft.defaultBlank = val;
          this.#draft.id = 'custom';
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
          const val = String(event.detail?.value || 'tape');
          this.#draft.outputMode = val;
          this.#draft.id = 'custom';
        },
        opts,
      );
    }

    this.$('#btn-add-mapping')?.addEventListener(
      'click',
      () => {
        if ((this.#draft.outputMappings || []).length >= 12) return;
        this.#draft.outputMappings.push({ match: '', text: '', expr: 'happy' });
        this.#draft.id = 'custom';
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

    this.$('#btn-ws-import-load')?.addEventListener(
      'click',
      () => void this.#handleImportText(this.#importText),
      opts,
    );

    this.#syncFormFields();
  }
}

defineElement('yukilog-turing-workshop', YukilogTuringWorkshop);
