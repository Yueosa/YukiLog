/**
 * 管理端邮件中心持久化外壳：<yukilog-admin-mail>
 * - 顶部栏：<yukilog-tabs>（总览与规则 / 模板工坊 / 统一发件箱）+ 实时全局发信就绪状态徽章 + 刷新按钮；
 * - 三个持久化子页签容器分别委托给模块化控制器（mail/overview-tab.js、mail/templates-tab.js、mail/outbox-tab.js）；
 * - 完整接入 URL Hash 同步（#/mail?tab=...）、模板编辑未保存离开守卫（hasUnsavedChanges）与 SSE 静默增量刷新（绝不打断模板草稿编辑）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { adminApi } from '../api/client.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';
import { MailOverviewTab } from './mail/overview-tab.js';
import { MailTemplatesTab } from './mail/templates-tab.js';
import { MailOutboxTab, VALID_OUTBOX_KINDS, VALID_OUTBOX_STATUSES } from './mail/outbox-tab.js';

const VALID_TABS = new Set(['overview', 'templates', 'outbox']);
const QUERY_DEFAULTS = Object.freeze({
  tab: 'overview',
  tpl: '',
  kind: 'all',
  status: 'all',
  q: '',
  page: 1,
});

const sheet = await loadStyleSheet(new URL('./mail.css', import.meta.url));

function parsePage(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

export class YukilogAdminMail extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #tab = 'overview';
  #tplKey = '';
  #outboxInitParams = { kind: 'all', status: 'all', q: '', page: 1 };

  #overview = null;
  #overviewLoading = true;
  #overviewError = false;
  #overviewSeq = 0;

  #overviewTab = null;
  #templatesTab = null;
  #outboxTab = null;

  hasUnsavedChanges() {
    return Boolean(this.#templatesTab?.hasUnsavedChanges());
  }

  #notifyDirty() {
    window.dispatchEvent(new Event('yukilog:dirty-change'));
  }

  #hydrateFromParams(params = readHashParams()) {
    const rawTab = params.get('tab') || QUERY_DEFAULTS.tab;
    this.#tab = VALID_TABS.has(rawTab) ? rawTab : QUERY_DEFAULTS.tab;
    this.#tplKey = params.get('tpl') || '';
    const rawKind = params.get('kind') || 'all';
    const rawStatus = params.get('status') || 'all';
    this.#outboxInitParams = {
      kind: VALID_OUTBOX_KINDS.has(rawKind) ? rawKind : 'all',
      status: VALID_OUTBOX_STATUSES.has(rawStatus) ? rawStatus : 'all',
      q: params.get('q') || '',
      page: parsePage(params.get('page')),
    };
  }

  #syncHash() {
    const outbox = this.#outboxTab?.params || this.#outboxInitParams;
    const activeTpl = this.#templatesTab?.selectedKey || this.#tplKey;

    writeHashParams(
      '#/mail',
      {
        tab: this.#tab,
        tpl: this.#tab === 'templates' ? activeTpl : '',
        kind: this.#tab === 'outbox' ? outbox.kind : QUERY_DEFAULTS.kind,
        status: this.#tab === 'outbox' ? outbox.status : QUERY_DEFAULTS.status,
        q: this.#tab === 'outbox' ? outbox.q : QUERY_DEFAULTS.q,
        page: this.#tab === 'outbox' ? outbox.page : QUERY_DEFAULTS.page,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const prevTab = this.#tab;
    this.#hydrateFromParams(params);
    if (!this.#mounted) return;

    this.#syncTabs();
    this.#syncPanes();

    if (this.#tab === 'templates') {
      void this.#templatesTab?.ensureLoaded(this.#tplKey);
    } else if (this.#tab === 'outbox') {
      const changed = this.#outboxTab?.applyParams(this.#outboxInitParams);
      if (!this.#outboxTab?.loaded || changed || prevTab !== 'outbox') {
        void this.#outboxTab?.refresh({ animate: prevTab !== 'outbox' });
      }
    }
  }

  onConnect() {
    this.#hydrateFromParams(readHashParams());

    adminStore.addEventListener(
      'change',
      (event) => {
        const detail = event?.detail || {};
        const kind = detail.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;

        let refreshOverview = kind === 'full' || kind === 'dispatches-changed' || kind === 'delivery-patch';
        let refreshTemplates = kind === 'full';
        let refreshOutbox = kind === 'full' || kind === 'dispatches-changed' || kind === 'delivery-patch';
        if (kind === 'sse-sync') {
          const scopes = Array.isArray(detail.scopes) ? detail.scopes : [];
          const hitMail = scopes.includes('mail');
          const hitDeliveries = scopes.includes('deliveries');
          refreshOverview = hitMail || hitDeliveries;
          refreshTemplates = hitMail;
          refreshOutbox = hitDeliveries;
        }
        if (!refreshOverview && !refreshTemplates && !refreshOutbox) return;

        if (refreshOverview) {
          void this.#loadOverview({ silent: true });
        }
        if (refreshTemplates && (this.#templatesTab?.loaded || this.#tab === 'templates')) {
          void this.#templatesTab?.loadTemplates({ silent: true });
        }
        if (refreshOutbox && (this.#outboxTab?.loaded || this.#tab === 'outbox')) {
          void this.#outboxTab?.refresh({ silent: true, animate: false });
        }
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (event) => {
        if (this.#tab === 'templates' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          void this.#templatesTab?.saveCurrent();
          return;
        }
        if (this.#tab === 'outbox' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
          for (const node of path) {
            const tag = node?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'YUKILOG-INPUT' || node?.isContentEditable) return;
          }
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            this.#outboxTab?.stepPage(-1);
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            this.#outboxTab?.stepPage(1);
          }
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    this.#templatesTab?.dispose();
    this.#outboxTab?.dispose();
  }

  async #loadOverview({ silent = false } = {}) {
    const seq = ++this.#overviewSeq;
    const refreshBtn = this.$('#mail-refresh-btn');
    if (!silent) {
      this.#overviewLoading = true;
      this.#overviewError = false;
      this.#overviewTab?.setState({ loading: true, error: false, overview: this.#overview });
      if (refreshBtn) refreshBtn.loading = true;
    }

    try {
      const data = await adminApi.getMailOverview();
      if (seq !== this.#overviewSeq) return;
      this.#overview = data;
      this.#overviewLoading = false;
      this.#overviewError = false;
      this.#syncGlobalHeader();
      this.#syncTabs();
      this.#overviewTab?.setState({ loading: false, error: false, overview: data });
    } catch {
      if (seq !== this.#overviewSeq) return;
      this.#overviewLoading = false;
      this.#overviewError = !this.#overview;
      this.#overviewTab?.setState({ loading: false, error: this.#overviewError, overview: this.#overview });
    } finally {
      if (seq === this.#overviewSeq && refreshBtn) {
        refreshBtn.loading = false;
      }
    }
  }

  #switchTab(nextTab, { syncHash = true, templateKey = '', forceOutboxRefresh = false } = {}) {
    if (!VALID_TABS.has(nextTab)) return;
    const changed = nextTab !== this.#tab;
    this.#tab = nextTab;
    this.#syncTabs();
    this.#syncPanes();
    if (syncHash) this.#syncHash();

    if (nextTab === 'templates') {
      void this.#templatesTab?.ensureLoaded(templateKey || this.#tplKey);
    } else if (nextTab === 'outbox') {
      if (forceOutboxRefresh) {
        void this.#outboxTab?.refresh({ animate: true });
      } else if (!this.#outboxTab?.loaded) {
        void this.#outboxTab?.ensureLoaded();
      } else if (changed) {
        void this.#outboxTab?.refresh({ silent: true, animate: false });
      }
    } else if (changed) {
      void this.#loadOverview({ silent: true });
    }
  }

  #syncTabs() {
    const tabs = this.$('#mail-tabs');
    if (!tabs) return;
    const c = ADMIN_COPY.mail;
    const q = this.#overview?.queue;
    const attentionCount = q ? (Number(q.failed) || 0) + (Number(q.uncertain) || 0) + (Number(q.pending) || 0) : null;

    tabs.items = [
      { value: 'overview', label: c.tabOverview },
      { value: 'templates', label: c.tabTemplates, count: this.#overview?.template_count ?? undefined },
      { value: 'outbox', label: c.tabOutbox, count: attentionCount !== null ? attentionCount : undefined },
    ];
    tabs.value = this.#tab;
  }

  #syncPanes() {
    this.$('#pane-overview')?.classList.toggle('is-hidden', this.#tab !== 'overview');
    this.$('#pane-templates')?.classList.toggle('is-hidden', this.#tab !== 'templates');
    this.$('#pane-outbox')?.classList.toggle('is-hidden', this.#tab !== 'outbox');
  }

  #syncGlobalHeader() {
    const badge = this.$('#mail-global-badge');
    const textEl = this.$('#mail-global-badge-text');
    if (!badge || !textEl || !this.#overview) return;
    const c = ADMIN_COPY.mail;

    let tone = 'success';
    let label = c.statusReady;
    if (!this.#overview.mail_enabled) {
      tone = 'warn';
      label = c.statusDisabled;
    } else if (!this.#overview.smtp_configured) {
      tone = 'danger';
      label = c.statusSmtpUnconfigured;
    }

    badge.setAttribute('tone', tone);
    badge.classList.remove('is-hidden');
    textEl.textContent = label;
  }

  #handleManualRefresh() {
    void this.#loadOverview({ silent: false });
    if (this.#tab === 'outbox') {
      void this.#outboxTab?.refresh({ animate: false });
    } else if (this.#tab === 'templates' && !this.hasUnsavedChanges()) {
      void this.#templatesTab?.loadTemplates({ silent: false });
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.mail;

    return html`
      <header class="mail-head-bar">
        <div class="mail-head-left">
          <yukilog-tabs
            id="mail-tabs"
            value="${this.#tab}"
            memory-key="admin:mail-tabs"
          ></yukilog-tabs>

          <yukilog-badge
            id="mail-global-badge"
            class="is-hidden"
            tone="default"
            size="sm"
            clickable
            data-tip="${c.tabOverview}"
          >
            <yukilog-icon name="mail" size="12"></yukilog-icon>
            <span id="mail-global-badge-text">${c.statusDisabled}</span>
          </yukilog-badge>
        </div>

        <div class="mail-head-right">
          <yukilog-button
            id="mail-refresh-btn"
            size="sm"
            tone="secondary"
            pill
            data-tip="${c.refreshTip}"
          >
            <yukilog-icon name="refresh" size="13"></yukilog-icon>
            <span>${c.refreshBtn}</span>
          </yukilog-button>
        </div>
      </header>

      <section class="mail-pane" id="pane-overview"></section>
      <section class="mail-pane is-hidden" id="pane-templates"></section>
      <section class="mail-pane is-hidden" id="pane-outbox"></section>
    `;
  }

  onRendered() {
    const opts = { signal: this.signal };

    this.#overviewTab = new MailOverviewTab({
      host: this.$('#pane-overview'),
      signal: this.signal,
      onReload: () => void this.#loadOverview({ silent: false }),
      onRuleUpdated: (updated) => {
        if (this.#overview && Array.isArray(this.#overview.rules)) {
          this.#overview = {
            ...this.#overview,
            rules: this.#overview.rules.map((r) => (r.event_key === updated.event_key ? updated : r)),
          };
        }
      },
      onOpenTemplate: (tplKey) => {
        this.#switchTab('templates', { templateKey: tplKey || '' });
      },
      onFilterOutbox: (status) => {
        this.#outboxInitParams = { kind: 'all', status: status || 'all', q: '', page: 1 };
        this.#outboxTab?.applyParams(this.#outboxInitParams);
        this.#switchTab('outbox', { forceOutboxRefresh: true });
      },
    });

    this.#templatesTab = new MailTemplatesTab({
      host: this.$('#pane-templates'),
      signal: this.signal,
      getOverview: () => this.#overview,
      onDirtyChange: () => this.#notifyDirty(),
      onSelectChange: (key) => {
        this.#tplKey = key;
        if (this.#tab === 'templates') this.#syncHash();
      },
      onTemplateSaved: () => {
        void this.#loadOverview({ silent: true });
      },
      onTestSent: () => {
        void this.#loadOverview({ silent: true });
        if (this.#outboxTab?.loaded) {
          void this.#outboxTab.refresh({ silent: true, animate: false });
        }
      },
      onOpenOutbox: (kind) => {
        this.#outboxInitParams = { kind: kind || 'all', status: 'all', q: '', page: 1 };
        this.#outboxTab?.applyParams(this.#outboxInitParams);
        this.#switchTab('outbox', { forceOutboxRefresh: true });
      },
    });

    this.#outboxTab = new MailOutboxTab({
      host: this.$('#pane-outbox'),
      signal: this.signal,
      onParamsChange: (nextParams) => {
        this.#outboxInitParams = nextParams;
        if (this.#tab === 'outbox') this.#syncHash();
      },
      onMutated: () => {
        void this.#loadOverview({ silent: true });
      },
    });
    this.#outboxTab.applyParams(this.#outboxInitParams);

    this.#syncTabs();
    this.#syncPanes();

    this.$('#mail-tabs')?.addEventListener(
      'change',
      (event) => {
        const next = event.detail?.value || 'overview';
        this.#switchTab(next);
      },
      opts,
    );

    this.$('#mail-global-badge')?.addEventListener(
      'click',
      () => {
        if (this.#tab !== 'overview') this.#switchTab('overview');
      },
      opts,
    );

    this.$('#mail-refresh-btn')?.addEventListener('click', () => this.#handleManualRefresh(), opts);

    void this.#loadOverview({ silent: false });
    if (this.#tab === 'templates') {
      void this.#templatesTab.ensureLoaded(this.#tplKey);
    } else if (this.#tab === 'outbox') {
      void this.#outboxTab.ensureLoaded();
    }
  }
}

defineElement('yukilog-admin-mail', YukilogAdminMail);
