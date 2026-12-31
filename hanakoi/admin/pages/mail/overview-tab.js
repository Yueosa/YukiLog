/**
 * 邮件中心 Tab 1：事件触发规则与发信总览（MailOverviewTab）。
 * - 真实展示全局发信开关（mail_enabled）与 SMTP 就绪度横幅；
 * - 展示 5 项发件箱队列 KPI（支持一键跳转发件箱对应状态筛选）；
 * - 分组展示「访客事务邮件规则」（实时 <yukilog-toggle> 保存 + 直达模板编辑）与「订阅与核心系统链路」（常开透明说明）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { formatDate } from '../../../shared/core/format.js';
import { navigateHash } from '../../../shared/core/router.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { toast } from '../../../shared/components/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

function formatNumber(val) {
  return new Intl.NumberFormat('zh-CN').format(Number(val) || 0);
}

function resolveReadiness(overview, c) {
  if (!overview.mail_enabled) {
    return {
      variant: 'warn',
      badgeTone: 'warn',
      badgeText: c.statusDisabled,
      icon: 'bolt',
      title: c.bannerDisabledTitle,
      desc: c.bannerDisabledDesc,
    };
  }
  if (!overview.smtp_configured) {
    return {
      variant: 'danger',
      badgeTone: 'danger',
      badgeText: c.statusSmtpUnconfigured,
      icon: 'bolt',
      title: c.bannerSmtpMissingTitle,
      desc: c.bannerSmtpMissingDesc,
    };
  }
  const tlsText = c.tlsLabels[overview.smtp_tls_mode] || overview.smtp_tls_mode || c.metaUnset;
  return {
    variant: 'ready',
    badgeTone: 'success',
    badgeText: c.statusReady,
    icon: 'check',
    title: c.bannerReadyTitle,
    desc: c.bannerReadyDesc(
      overview.smtp_from || '',
      overview.smtp_host || c.metaUnset,
      overview.smtp_port || 0,
      tlsText,
      overview.smtp_timeout_secs || 0,
    ),
  };
}

export class MailOverviewTab {
  #host;
  #signal;
  #onRuleUpdated;
  #onOpenTemplate;
  #onFilterOutbox;
  #onReload;

  #loading = true;
  #error = false;
  #overview = null;
  #togglingKeys = new Set();

  constructor({ host, signal, onRuleUpdated, onOpenTemplate, onFilterOutbox, onReload }) {
    this.#host = host;
    this.#signal = signal;
    this.#onRuleUpdated = onRuleUpdated;
    this.#onOpenTemplate = onOpenTemplate;
    this.#onFilterOutbox = onFilterOutbox;
    this.#onReload = onReload;
  }

  setState({ loading, error, overview }) {
    if (loading !== undefined) this.#loading = Boolean(loading);
    if (error !== undefined) this.#error = Boolean(error);
    if (overview !== undefined) this.#overview = overview;
    this.render();
  }

  render() {
    if (!this.#host) return;
    const c = ADMIN_COPY.mail;

    if (this.#loading && !this.#overview) {
      renderInto(
        this.#host,
        html`
          <div class="mail-skeleton-stack">
            <yukilog-card padding="md"><yukilog-skeleton lines="3" height="22"></yukilog-skeleton></yukilog-card>
            <yukilog-card padding="md"><yukilog-skeleton lines="6" height="40"></yukilog-skeleton></yukilog-card>
          </div>
        `,
      );
      return;
    }

    if (this.#error && !this.#overview) {
      renderInto(
        this.#host,
        html`
          <div class="mail-empty-box">
            <yukilog-empty text="${c.loadFailed}">
              <yukilog-button id="btn-retry-overview" tone="secondary" size="sm" pill>
                <yukilog-icon name="refresh" size="14"></yukilog-icon>
                <span>${c.retryLoadBtn}</span>
              </yukilog-button>
            </yukilog-empty>
          </div>
        `,
      );
      this.#host
        .querySelector('#btn-retry-overview')
        ?.addEventListener('click', () => this.#onReload?.(), { signal: this.#signal });
      return;
    }

    const ov = this.#overview;
    if (!ov) return;

    const readiness = resolveReadiness(ov, c);
    const q = ov.queue || {};
    const rules = Array.isArray(ov.rules) ? ov.rules : [];
    const visitorRules = rules.filter((r) => r.category === 'visitor');
    const coreRules = rules.filter((r) => r.category !== 'visitor');
    const visitorEnabledCount = visitorRules.filter((r) => r.enabled).length;
    const adminPendingTotal = (Number(q.admin_pending) || 0) + (Number(q.admin_failed) || 0) + (Number(q.admin_uncertain) || 0);
    const tlsText = c.tlsLabels[ov.smtp_tls_mode] || ov.smtp_tls_mode || c.metaUnset;
    const hostDisplay = ov.smtp_host ? `${ov.smtp_host}:${ov.smtp_port}` : c.metaUnset;

    const kpis = [
      { key: 'pending', label: c.kpiPending, value: q.pending || 0, tone: 'primary', icon: 'mail' },
      { key: 'sending', label: c.kpiSending, value: q.sending || 0, tone: 'accent', icon: 'bolt' },
      { key: 'sent', label: c.kpiSent24h, value: q.sent_24h || 0, tone: 'success', icon: 'check' },
      {
        key: 'failed',
        label: c.kpiFailed,
        value: q.failed || 0,
        tone: (q.failed || 0) > 0 ? 'danger' : 'muted',
        icon: 'close',
      },
      {
        key: 'uncertain',
        label: c.kpiUncertain,
        value: q.uncertain || 0,
        tone: (q.uncertain || 0) > 0 ? 'warn' : 'muted',
        icon: 'activity',
      },
    ];

    renderInto(
      this.#host,
      html`
        <div class="overview-stack">
          <!-- 全局发信就绪与 SMTP 状态横幅 -->
          <yukilog-card padding="md">
            <section class="readiness-banner is-${readiness.variant}">
              <div class="readiness-top">
                <div class="readiness-lead">
                  <span class="readiness-emblem tone-${readiness.variant}" aria-hidden="true">
                    <yukilog-icon name="${readiness.icon}" size="18"></yukilog-icon>
                  </span>
                  <div class="readiness-copy">
                    <div class="readiness-title-row">
                      <h2 class="readiness-title">${readiness.title}</h2>
                      <yukilog-badge size="xs" tone="${readiness.badgeTone}">${readiness.badgeText}</yukilog-badge>
                      ${!ov.mail_enabled
                        ? html`<yukilog-badge size="xs" tone="${ov.smtp_configured ? 'default' : 'warn'}">
                            ${ov.smtp_configured ? c.smtpConfiguredBadge : c.smtpUnconfiguredBadge}
                          </yukilog-badge>`
                        : ''}
                    </div>
                    <p class="readiness-desc">${readiness.desc}</p>
                  </div>
                </div>

                <div class="readiness-actions">
                  <yukilog-button size="sm" tone="secondary" pill data-act="open-templates">
                    <yukilog-icon name="edit" size="13"></yukilog-icon>
                    <span>${c.openTemplatesBtn}</span>
                  </yukilog-button>
                  <yukilog-button size="sm" tone="ghost" pill data-nav="#/notifications?tab=settings">
                    <yukilog-icon name="bell" size="13"></yukilog-icon>
                    <span>${c.openAdminAlertsBtn}</span>
                  </yukilog-button>
                  <yukilog-button size="sm" tone="ghost" pill data-nav="#/subscriptions">
                    <yukilog-icon name="rss" size="13"></yukilog-icon>
                    <span>${c.openSubscriptionsBtn}</span>
                  </yukilog-button>
                </div>
              </div>

              <div class="readiness-meta-grid">
                <div class="meta-cell">
                  <span class="meta-label">${c.metaSmtpHost}</span>
                  <strong class="meta-value">${hostDisplay}</strong>
                </div>
                <div class="meta-cell">
                  <span class="meta-label">${c.metaSmtpFrom}</span>
                  <strong class="meta-value">${ov.smtp_from || c.metaUnset}</strong>
                </div>
                <div class="meta-cell">
                  <span class="meta-label">${c.metaSmtpTls}</span>
                  <strong class="meta-value">${tlsText}</strong>
                </div>
                <div class="meta-cell">
                  <span class="meta-label">${c.metaTemplates}</span>
                  <strong class="meta-value">${c.metaTemplatesVal(ov.customized_template_count || 0, ov.template_count || 0)}</strong>
                </div>
              </div>
            </section>
          </yukilog-card>

          <!-- 队列 KPI 摘要条（点击直达发件箱对应状态） -->
          <section class="kpi-section">
            <div class="mail-kpi-grid">
              ${kpis.map(
                (kpi) => html`
                  <button
                    class="kpi-tile tone-${kpi.tone}"
                    type="button"
                    data-outbox-status="${kpi.key}"
                    data-tip="${c.kpiHintFilter}"
                  >
                    <span class="kpi-tile-head">
                      <span class="kpi-tile-label">${kpi.label}</span>
                      <span class="kpi-tile-icon tone-${kpi.tone}" aria-hidden="true">
                        <yukilog-icon name="${kpi.icon}" size="14"></yukilog-icon>
                      </span>
                    </span>
                    <strong class="kpi-tile-val">${formatNumber(kpi.value)}</strong>
                  </button>
                `,
              )}
            </div>

            <div class="kpi-foot-strip">
              <span class="kpi-foot-total">${c.queueTotalSummary(formatNumber(q.total || 0), q.cancelled || 0)}</span>
              ${adminPendingTotal > 0
                ? html`
                    <span class="kpi-foot-admin">
                      <span>${c.adminQueueNotice(q.admin_pending || 0, q.admin_failed || 0, q.admin_uncertain || 0)}</span>
                      <button class="inline-jump" type="button" data-nav="#/notifications">
                        <span>${c.adminQueueLink}</span>
                        <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                      </button>
                    </span>
                  `
                : ''}
            </div>
          </section>

          <!-- 事件触发规则矩阵 -->
          <section class="mail-rules-grid">
            <yukilog-panel
              id="panel-visitor-rules"
              heading="${c.rulesVisitorTitle}"
              subtitle="${c.rulesVisitorSub}"
              count="${c.rulesVisitorCount(visitorEnabledCount, visitorRules.length)}"
            >
              ${!ov.mail_enabled
                ? html`<p class="rules-paused-note">${c.rulesGlobalPausedNote}</p>`
                : ''}
              <div class="rule-list">
                ${visitorRules.map((rule) => this.#renderRuleRow(rule, c))}
              </div>
            </yukilog-panel>

            <yukilog-panel
              heading="${c.rulesCoreTitle}"
              subtitle="${c.rulesCoreSub}"
              count="${String(coreRules.length)}"
            >
              <div class="rule-list">
                ${coreRules.map((rule) => this.#renderRuleRow(rule, c))}
              </div>

              <div class="core-callout">
                <div class="core-callout-head">
                  <yukilog-icon name="bolt" size="14"></yukilog-icon>
                  <strong>${c.coreDispatchNoteTitle}</strong>
                </div>
                <p class="core-callout-body">${c.coreDispatchNoteBody}</p>
                <div class="core-callout-links">
                  <yukilog-button size="xs" tone="secondary" pill data-nav="#/subscriptions">
                    <span>${c.openSubscriptionsBtn}</span>
                    <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                  </yukilog-button>
                  <yukilog-button size="xs" tone="ghost" pill data-nav="#/notifications?tab=settings">
                    <span>${c.openAdminAlertsBtn}</span>
                    <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                  </yukilog-button>
                </div>
              </div>
            </yukilog-panel>
          </section>
        </div>
      `,
    );

    this.#bindEvents();
  }

  #renderRuleRow(rule, c) {
    const busy = this.#togglingKeys.has(rule.event_key);
    const hasDirectTemplate = rule.category === 'visitor' || rule.event_key === 'confirm_subscription';

    return html`
      <div class="rule-row ${rule.editable ? '' : 'is-core'}" data-rule-row="${rule.event_key}">
        <div class="rule-copy">
          <div class="rule-name-line">
            <strong class="rule-name">${rule.name}</strong>
            ${rule.editable
              ? html`<yukilog-badge
                  size="xs"
                  tone="${rule.enabled ? 'success' : 'default'}"
                  data-rule-badge="${rule.event_key}"
                >${rule.enabled ? c.ruleEnabledTag : c.ruleDisabledTag}</yukilog-badge>`
              : html`<yukilog-badge size="xs" tone="primary">${c.ruleAlwaysOn}</yukilog-badge>`}
            ${rule.updated_at
              ? html`<span class="rule-updated">${c.ruleUpdatedAt(formatDate(rule.updated_at, { withTime: true }))}</span>`
              : ''}
          </div>
          <p class="rule-desc">${rule.description}</p>
        </div>

        <div class="rule-controls">
          ${hasDirectTemplate
            ? html`<yukilog-button
                size="xs"
                tone="ghost"
                pill
                data-edit-tpl="${rule.event_key}"
                data-tip="${c.ruleEditTemplateTip}"
              >
                <yukilog-icon name="edit" size="12"></yukilog-icon>
                <span>${c.ruleEditTemplateBtn}</span>
              </yukilog-button>`
            : ''}
          ${rule.editable
            ? html`<yukilog-toggle
                data-rule-toggle="${rule.event_key}"
                aria-label="${rule.name}"
                ${rule.enabled ? 'checked' : ''}
                ${busy ? 'disabled' : ''}
              ></yukilog-toggle>`
            : ''}
        </div>
      </div>
    `;
  }

  #bindEvents() {
    const opts = { signal: this.#signal };

    this.#host.querySelector('[data-act="open-templates"]')?.addEventListener(
      'click',
      () => this.#onOpenTemplate?.(''),
      opts,
    );

    for (const el of this.#host.querySelectorAll('[data-nav]')) {
      el.addEventListener(
        'click',
        () => {
          const hash = el.dataset.nav;
          if (hash) navigateHash(hash);
        },
        opts,
      );
    }

    for (const btn of this.#host.querySelectorAll('[data-outbox-status]')) {
      btn.addEventListener(
        'click',
        () => {
          const status = btn.dataset.outboxStatus || 'all';
          this.#onFilterOutbox?.(status);
        },
        opts,
      );
    }

    for (const btn of this.#host.querySelectorAll('[data-edit-tpl]')) {
      btn.addEventListener(
        'click',
        () => {
          const tplKey = btn.dataset.editTpl || '';
          this.#onOpenTemplate?.(tplKey);
        },
        opts,
      );
    }

    for (const toggle of this.#host.querySelectorAll('[data-rule-toggle]')) {
      toggle.addEventListener(
        'change',
        (event) => {
          const key = toggle.dataset.ruleToggle;
          if (!key) return;
          const nextEnabled = Boolean(event.detail?.checked);
          void this.#saveRuleToggle(key, nextEnabled, toggle);
        },
        opts,
      );
    }
  }

  async #saveRuleToggle(eventKey, nextEnabled, toggleEl) {
    if (this.#togglingKeys.has(eventKey)) return;
    const c = ADMIN_COPY.mail;
    this.#togglingKeys.add(eventKey);
    toggleEl.setAttribute('disabled', '');

    try {
      const updated = await adminStore.runQuiet(() => adminApi.updateMailRule(eventKey, nextEnabled));
      if (this.#overview && Array.isArray(this.#overview.rules)) {
        this.#overview = {
          ...this.#overview,
          rules: this.#overview.rules.map((r) => (r.event_key === eventKey ? updated : r)),
        };
      }
      this.#patchRuleRowUi(updated);
      toast.success(c.ruleToggledToast(updated.name, updated.enabled));
      this.#onRuleUpdated?.(updated);
    } catch {
      toggleEl.checked = !nextEnabled;
    } finally {
      this.#togglingKeys.delete(eventKey);
      toggleEl.removeAttribute('disabled');
    }
  }

  #patchRuleRowUi(updated) {
    const c = ADMIN_COPY.mail;
    const badge = this.#host.querySelector(`[data-rule-badge="${updated.event_key}"]`);
    if (badge) {
      badge.setAttribute('tone', updated.enabled ? 'success' : 'default');
      badge.textContent = updated.enabled ? c.ruleEnabledTag : c.ruleDisabledTag;
    }
    const visitorRules = (this.#overview?.rules || []).filter((r) => r.category === 'visitor');
    const enabledCount = visitorRules.filter((r) => r.enabled).length;
    const panel = this.#host.querySelector('#panel-visitor-rules');
    if (panel) {
      panel.setAttribute('count', c.rulesVisitorCount(enabledCount, visitorRules.length));
    }
  }
}
