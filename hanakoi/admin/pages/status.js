/**
 * 管理端运行状态页：<yukilog-admin-status>
 * - 一屏自然收口的 62:38 Bento 指挥台：
 *   顶栏轻盈标题条 → 4 列等节奏 KPI 晶卡 → 左 62%（15 分钟流量哨兵 + 存储细分/核心进程双联）| 右 38%（预警哨兵 + 持久化阈值配置）；
 * - 遥测与子面板渲染抽离至 ./status/telemetry.js，宿主专注轮询生命周期、预警巡检与阈值草稿脏态守卫；
 * - 右栏阈值表单与 30s 自动刷新完全解耦，编辑期间绝不丢焦或被轮询覆盖。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';
import {
  DEFAULT_THRESHOLDS,
  THRESHOLD_FIELDS,
  healthBadgeTone,
  mountThresholdsForm,
  normalizeThresholds,
  renderAlertsLive,
  renderTelemetry,
  syncThresholdsForm,
} from './status/telemetry.js';

const AUTO_REFRESH_MS = 30_000;

const sheet = await loadStyleSheet(new URL('./status.css', import.meta.url));

export class YukilogAdminStatus extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #data = null;
  #loading = true;
  #checking = false;
  #savingThresholds = false;
  #error = '';
  #autoRefresh = true;
  #timer = 0;

  #savedThresholds = null;
  #draftThresholds = null;
  #thresholdFormMounted = false;

  #notifyDirty() {
    window.dispatchEvent(new Event('yukilog:dirty-change'));
  }

  hasUnsavedChanges() {
    if (!this.#savedThresholds || !this.#draftThresholds) return false;
    for (const f of THRESHOLD_FIELDS) {
      const savedVal = String(this.#savedThresholds[f.key] ?? '').trim();
      const draftVal = String(this.#draftThresholds[f.key] ?? '').trim();
      if (savedVal !== draftVal) return true;
    }
    return false;
  }

  onConnect() {
    void this.#fetchStatus(true);
    this.#syncAutoTimer();

    adminStore.addEventListener(
      'change',
      (e) => {
        const kind = e?.detail?.kind;
        if (kind === 'full') {
          void this.#fetchStatus(false);
          return;
        }
        if (kind === 'sse-sync') {
          const scopes = e?.detail?.scopes || [];
          if (
            scopes.some((s) =>
              ['system', 'deliveries', 'subscriptions', 'notifications', 'comments', 'media'].includes(s),
            )
          ) {
            void this.#fetchStatus(false);
          }
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    clearInterval(this.#timer);
    this.#timer = 0;
  }

  #syncAutoTimer() {
    clearInterval(this.#timer);
    this.#timer = 0;
    if (!this.#autoRefresh) return;
    this.#timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void this.#fetchStatus(false);
      }
    }, AUTO_REFRESH_MS);
  }

  #applyRemoteThresholds(thresholds) {
    if (!thresholds) return;
    const wasDirty = this.hasUnsavedChanges();
    this.#savedThresholds = normalizeThresholds(thresholds);
    if (!wasDirty || !this.#draftThresholds) {
      this.#draftThresholds = { ...this.#savedThresholds };
      this.#syncThresholdsForm();
    }
    this.#notifyDirty();
  }

  async #fetchStatus(showLoading = false) {
    if (showLoading) {
      this.#loading = true;
      this.#syncHeader();
      this.#renderTelemetry();
    }
    try {
      this.#data = await adminApi.getSystemStatus();
      this.#error = '';
      this.#applyRemoteThresholds(this.#data?.thresholds);
    } catch (err) {
      this.#error = err?.message || COMMON_COPY.status.unknownError;
    } finally {
      this.#loading = false;
      this.#syncHeader();
      this.#renderTelemetry();
      this.#renderAlertsLive();
    }
  }

  async #runAlertCheck() {
    if (this.#checking) return;
    const c = ADMIN_COPY.status;
    this.#checking = true;
    this.#syncHeader();
    try {
      const res = await adminApi.checkSystemAlerts();
      if (res?.status) {
        this.#data = res.status;
        this.#applyRemoteThresholds(this.#data?.thresholds);
      }
      this.#error = '';
      if (res?.triggered_alerts > 0) {
        toast.info(c.checkResultWarn(res.triggered_alerts, res.emails_queued || 0));
      } else {
        toast.success(c.checkResultOk);
      }
      void adminStore.refreshNotificationsQuiet?.();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#checking = false;
      this.#syncHeader();
      this.#renderTelemetry();
      this.#renderAlertsLive();
    }
  }

  async #saveThresholds() {
    if (this.#savingThresholds || !this.#draftThresholds) return;
    const c = ADMIN_COPY.status;
    const payload = {};
    for (const f of THRESHOLD_FIELDS) {
      const raw = String(this.#draftThresholds[f.key] ?? '').trim();
      const num = Number(raw);
      if (raw === '' || !Number.isInteger(num) || num < f.min || num > f.max) {
        toast.error(`${c[f.labelKey]}：${c.thresholdsInvalid}（${f.min}–${f.max}）`);
        return;
      }
      payload[f.key] = num;
    }

    const saveBtn = this.$('#btn-save-thresholds');
    this.#savingThresholds = true;
    saveBtn?.setAttribute('loading', '');
    try {
      adminStore.markLocal('system');
      const saved = await adminApi.putSystemThresholds(payload);
      this.#savedThresholds = normalizeThresholds(saved);
      this.#draftThresholds = { ...this.#savedThresholds };
      this.#syncThresholdsForm();
      this.#notifyDirty();
      toast.success(c.thresholdsSaved);
      await this.#fetchStatus(false);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    } finally {
      this.#savingThresholds = false;
      saveBtn?.removeAttribute('loading');
    }
  }

  #resetThresholdsDefault() {
    this.#draftThresholds = normalizeThresholds(DEFAULT_THRESHOLDS);
    this.#syncThresholdsForm();
    this.#notifyDirty();
  }

  #syncHeader() {
    const c = ADMIN_COPY.status;
    const metaSlot = this.$('#status-meta-slot');
    if (metaSlot && this.#data) {
      const health = this.#data.overall_health || 'healthy';
      renderInto(
        metaSlot,
        html`
          <yukilog-badge tone="${healthBadgeTone(health)}">${c.healthLabels[health] || health}</yukilog-badge>
          <span class="host-meta">
            ${this.#data.host.hostname} · ${c.collectedAt(formatDate(this.#data.collected_at, { withTime: true }))}
          </span>
        `,
      );
    }

    const refreshBtn = this.$('#btn-refresh-status');
    if (refreshBtn) {
      if (this.#loading) refreshBtn.setAttribute('loading', '');
      else refreshBtn.removeAttribute('loading');
    }
    const checkBtn = this.$('#btn-check-alerts');
    if (checkBtn) {
      if (this.#checking) checkBtn.setAttribute('loading', '');
      else checkBtn.removeAttribute('loading');
    }
  }

  #renderTelemetry() {
    renderTelemetry({
      kpiHost: this.$('#status-kpi-host'),
      mainHost: this.$('#status-main-host'),
      stateHost: this.$('#status-state-host'),
      bentoWrap: this.$('#status-bento'),
      loading: this.#loading,
      data: this.#data,
      error: this.#error,
    });
  }

  #renderAlertsLive() {
    renderAlertsLive(this.$('#status-alerts-host'), this.#data);
  }

  #mountThresholdsForm() {
    const host = this.$('#status-thresholds-host');
    if (!host || this.#thresholdFormMounted) return;
    this.#thresholdFormMounted = true;
    mountThresholdsForm(host, {
      signal: this.signal,
      onFieldInput: (key, value) => {
        if (!this.#draftThresholds) {
          this.#draftThresholds = normalizeThresholds(DEFAULT_THRESHOLDS);
        }
        this.#draftThresholds[key] = value;
        this.#notifyDirty();
      },
      onReset: () => this.#resetThresholdsDefault(),
      onSave: () => void this.#saveThresholds(),
    });
  }

  #syncThresholdsForm() {
    const host = this.$('#status-thresholds-host');
    if (!host || !this.#draftThresholds) return;
    if (!this.#thresholdFormMounted) this.#mountThresholdsForm();
    syncThresholdsForm(host, this.#draftThresholds);
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.status;

    return html`
      <header class="status-head">
        <div class="head-left">
          <span class="page-emblem"><yukilog-icon name="activity" size="18"></yukilog-icon></span>
          <h1 class="page-title">${c.title}</h1>
          <div class="head-meta-slot" id="status-meta-slot"></div>
        </div>
        <div class="head-actions">
          <yukilog-toggle
            id="toggle-auto-refresh"
            label="${c.autoRefreshOn}"
            ${this.#autoRefresh ? 'checked' : ''}
          ></yukilog-toggle>
          <yukilog-button id="btn-refresh-status" size="sm" tone="secondary" pill>
            <yukilog-icon name="refresh" size="13"></yukilog-icon>
            ${c.refreshNow}
          </yukilog-button>
          <yukilog-button id="btn-check-alerts" size="sm" tone="ink" pill>
            <yukilog-icon name="bell" size="13"></yukilog-icon>
            ${c.checkAlertsNow}
          </yukilog-button>
        </div>
      </header>

      <div id="status-state-host"></div>

      <section class="kpi-grid is-hidden" id="status-kpi-host"></section>

      <section class="bento-grid is-hidden" id="status-bento">
        <div class="bento-main" id="status-main-host"></div>
        <div class="bento-side">
          <yukilog-panel heading="${c.sentinelPanelTitle}" subtitle="${c.sentinelPanelSub}">
            <yukilog-button slot="actions" size="sm" tone="ghost" pill id="btn-mail-settings">
              ${c.mailSettingsShort}
              <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
            </yukilog-button>
            <div class="alerts-live-host" id="status-alerts-host"></div>
            <div class="thresholds-form-host" id="status-thresholds-host"></div>
          </yukilog-panel>
        </div>
      </section>
    `;
  }

  onRendered() {
    this.#syncHeader();
    this.#renderTelemetry();
    this.#renderAlertsLive();
    if (this.#draftThresholds) this.#syncThresholdsForm();

    this.$('#toggle-auto-refresh')?.addEventListener(
      'change',
      (e) => {
        this.#autoRefresh = Boolean(e.detail?.checked);
        this.#syncAutoTimer();
      },
      { signal: this.signal },
    );

    this.$('#btn-refresh-status')?.addEventListener(
      'click',
      () => void this.#fetchStatus(true),
      { signal: this.signal },
    );

    this.$('#btn-check-alerts')?.addEventListener(
      'click',
      () => void this.#runAlertCheck(),
      { signal: this.signal },
    );

    this.$('#btn-mail-settings')?.addEventListener(
      'click',
      () => navigateHash('#/notifications?tab=settings'),
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-status', YukilogAdminStatus);
