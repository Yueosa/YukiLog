/**
 * 管理端运行状态页：<yukilog-admin-status>
 * - 严格复用 <yukilog-tabs>/<yukilog-card>/<yukilog-panel>/<yukilog-badge>/<yukilog-toggle>/<yukilog-button>/<yukilog-input>
 *   与全站 tokens.css，零自造控件；
 * - 桌面端 100dvh 零外层滚动双 Tab 布局：
 *   1) 「运行概览」：4 列 KPI + 近 15 分钟流量与安全哨兵 + 等高双联（存储占用细分 / 核心服务进程）；
 *   2) 「预警与阈值」：当前预警与邮件队列 + 持久化 8 项阈值配置（与 30s 自动刷新解耦，编辑绝不丢焦）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatBytes, formatDate } from '../../shared/core/format.js';
import { navigateHash } from '../../shared/core/router.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { adminApi } from '../api/client.js';
import { adminStore } from '../state/store.js';

const AUTO_REFRESH_MS = 30_000;

const DEFAULT_THRESHOLDS = Object.freeze({
  mem_warn_percent: 82,
  app_rss_warn_mb: 384,
  disk_warn_percent: 80,
  pending_cm_images_warn: 50,
  pending_cm_mb_warn: 30,
  rate_limit_15m_warn: 30,
  login_fail_15m_warn: 5,
  server_5xx_15m_warn: 5,
});

const THRESHOLD_FIELDS = Object.freeze([
  { key: 'mem_warn_percent', labelKey: 'fieldMemPct', min: 0, max: 99 },
  { key: 'app_rss_warn_mb', labelKey: 'fieldAppRssMb', min: 0, max: 65536 },
  { key: 'disk_warn_percent', labelKey: 'fieldDiskPct', min: 0, max: 99 },
  { key: 'pending_cm_images_warn', labelKey: 'fieldPendingCmCnt', min: 0, max: 100000 },
  { key: 'pending_cm_mb_warn', labelKey: 'fieldPendingCmMb', min: 0, max: 102400 },
  { key: 'rate_limit_15m_warn', labelKey: 'fieldRl15m', min: 0, max: 100000 },
  { key: 'login_fail_15m_warn', labelKey: 'fieldLoginFail15m', min: 0, max: 10000 },
  { key: 'server_5xx_15m_warn', labelKey: 'field5xx15m', min: 0, max: 100000 },
]);

const sheet = await loadStyleSheet(new URL('./status.css', import.meta.url));

function formatDuration(totalSecs) {
  const s = Math.max(0, Math.floor(Number(totalSecs) || 0));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${mins} 分钟`;
  if (mins > 0) return `${mins} 分钟`;
  return `${s} 秒`;
}

function healthBadgeTone(health) {
  if (health === 'critical') return 'danger';
  if (health === 'warning') return 'warn';
  return 'success';
}

function meterTone(pct, warn, crit) {
  if (!warn || warn <= 0) return '';
  if (pct >= crit) return 'is-critical';
  if (pct >= warn) return 'is-warn';
  return '';
}

function trafficTone(val, warn, critMult = 3) {
  if (!warn || warn <= 0) return '';
  if (val >= warn * critMult) return 'is-critical';
  if (val >= warn) return 'is-warn';
  return '';
}

export class YukilogAdminStatus extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #tab = 'overview'; // overview | alerts
  #data = null;
  #loading = true;
  #checking = false;
  #savingThresholds = false;
  #error = '';
  #autoRefresh = true;
  #timer = 0;

  #thresholdDraft = null;
  #thresholdDirty = false;
  #thresholdFormMounted = false;
  #tabsInitialized = false;
  #lastTabAlertCount = -1;

  onConnect() {
    void this.#fetchStatus(true);
    this.#syncAutoTimer();

    adminStore.addEventListener(
      'change',
      (e) => {
        const kind = e?.detail?.kind;
        if (kind === 'sse-sync' && e.detail?.scopes?.includes('system')) {
          void this.#fetchStatus(false);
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

  #switchTab(next) {
    if (next === this.#tab) return;
    this.#tab = next;
    this.#syncTabVisibility();
    const tabsEl = this.$('#status-tabs');
    if (tabsEl) tabsEl.value = next;
  }

  #syncTabVisibility() {
    this.$('#pane-overview')?.classList.toggle('is-hidden', this.#tab !== 'overview');
    this.$('#pane-alerts')?.classList.toggle('is-hidden', this.#tab !== 'alerts');
  }

  async #fetchStatus(showLoading = false) {
    if (showLoading) {
      this.#loading = true;
      this.#syncHeader();
      this.#renderOverviewPane();
    }
    try {
      this.#data = await adminApi.getSystemStatus();
      this.#error = '';
      if (!this.#thresholdDirty && this.#data?.thresholds) {
        this.#thresholdDraft = { ...this.#data.thresholds };
        this.#syncThresholdsForm();
      }
    } catch (err) {
      this.#error = err?.message || COMMON_COPY.status.unknownError;
    } finally {
      this.#loading = false;
      this.#syncHeader();
      this.#renderOverviewPane();
      this.#renderAlertsTop();
    }
  }

  async #runAlertCheck() {
    if (this.#checking) return;
    const c = ADMIN_COPY.status;
    this.#checking = true;
    this.#syncHeader();
    try {
      const res = await adminApi.checkSystemAlerts();
      if (res?.status) this.#data = res.status;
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
      this.#renderOverviewPane();
      this.#renderAlertsTop();
    }
  }

  async #saveThresholds() {
    if (this.#savingThresholds || !this.#thresholdDraft) return;
    const c = ADMIN_COPY.status;
    const payload = {};
    for (const f of THRESHOLD_FIELDS) {
      const raw = String(this.#thresholdDraft[f.key] ?? '').trim();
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
      const saved = await adminApi.putSystemThresholds(payload);
      this.#thresholdDraft = { ...saved };
      this.#thresholdDirty = false;
      this.#syncThresholdsForm();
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
    this.#thresholdDraft = { ...DEFAULT_THRESHOLDS };
    this.#thresholdDirty = true;
    this.#syncThresholdsForm();
  }

  #syncHeader() {
    const c = ADMIN_COPY.status;
    const alertCount = this.#data?.alerts?.length ?? 0;

    const tabs = this.$('#status-tabs');
    if (tabs && (!this.#tabsInitialized || alertCount !== this.#lastTabAlertCount)) {
      this.#tabsInitialized = true;
      this.#lastTabAlertCount = alertCount;
      tabs.items = [
        { value: 'overview', label: c.tabOverview },
        { value: 'alerts', label: c.tabAlerts, count: alertCount > 0 ? alertCount : null },
      ];
      tabs.value = this.#tab;
    }

    const badgeSlot = this.$('#status-health-slot');
    if (badgeSlot && this.#data) {
      const health = this.#data.overall_health || 'healthy';
      renderInto(
        badgeSlot,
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

  #renderOverviewPane() {
    const host = this.$('#pane-overview');
    if (!host) return;
    const c = ADMIN_COPY.status;

    if (this.#loading && !this.#data) {
      renderInto(host, html`<div class="status-loading"><yukilog-skeleton lines="6"></yukilog-skeleton></div>`);
      return;
    }
    if (!this.#data) {
      renderInto(
        host,
        html`
          <yukilog-card padding="md">
            <yukilog-empty text="${this.#error || COMMON_COPY.status.unknownError}"></yukilog-empty>
          </yukilog-card>
        `,
      );
      return;
    }

    const { host: h, app, processes, storage, workload, traffic, alerts, thresholds } = this.#data;
    const mediaDisk = storage.media_disk;
    const rootDisk = storage.root_disk;
    const diskPct = mediaDisk ? Math.min(100, Math.max(0, Number(mediaDisk.used_percent) || 0)) : 0;
    const memPct = Math.min(100, Math.max(0, Number(h.mem_used_percent) || 0));
    const memCrit = Math.min(98, (thresholds.mem_warn_percent || 0) + 10);
    const diskCrit = Math.min(98, (thresholds.disk_warn_percent || 0) + 10);

    const appLimitBytes = (thresholds.app_rss_warn_mb || 0) * 1024 * 1024;
    const appPct = appLimitBytes > 0 ? Math.min(100, (app.rss_bytes / appLimitBytes) * 100) : 0;
    const appMeterCls = appLimitBytes > 0
      ? (app.rss_bytes >= appLimitBytes * 1.5 ? 'is-critical' : app.rss_bytes >= appLimitBytes ? 'is-warn' : '')
      : '';

    const totalFailedMail =
      (workload.mail_queue?.failed_permanent || 0) + (workload.mail_queue?.admin_mail_failed || 0);
    const totalPendingMail =
      (workload.mail_queue?.pending || 0) + (workload.mail_queue?.admin_mail_pending || 0);
    const rl = traffic?.rate_limits || { login: 0, comment: 0, search_read: 0, other: 0 };

    renderInto(
      host,
      html`
        ${alerts.length
          ? html`
              <yukilog-card padding="sm">
                <div class="alert-strip-inner">
                  <div class="alert-strip-left">
                    <yukilog-badge tone="${alerts.some((a) => a.severity === 'critical') ? 'danger' : 'warn'}">
                      ${alerts.some((a) => a.severity === 'critical') ? c.sevCritical : c.sevWarn}
                    </yukilog-badge>
                    <strong>${alerts[0].title}</strong>
                  </div>
                  <yukilog-button size="sm" tone="ghost" pill data-switch-alerts="1">
                    ${c.viewAlerts(alerts.length)}
                    <yukilog-icon name="chevron-right" size="13"></yukilog-icon>
                  </yukilog-button>
                </div>
              </yukilog-card>
            `
          : ''}

        <!-- 4 列核心指标 -->
        <section class="kpi-grid">
          <yukilog-card padding="sm">
            <div class="kpi-body">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardApp}</span>
                <yukilog-badge>v${app.version} · PID ${app.pid}</yukilog-badge>
              </div>
              <div class="kpi-value">${formatBytes(app.rss_bytes)}</div>
              ${appLimitBytes > 0
                ? html`<div class="meter-track"><div class="meter-fill ${appMeterCls}" style="width:${appPct.toFixed(1)}%"></div></div>`
                : ''}
              <div class="kpi-sub">${c.appRssNote(formatBytes(app.peak_rss_bytes))} · ${c.appThresholdLabel(thresholds.app_rss_warn_mb)}</div>
              <div class="kpi-kv-list">
                <div class="kpi-kv"><span>${c.appUptime}</span><strong>${formatDuration(app.uptime_secs)}</strong></div>
                <div class="kpi-kv"><span>${c.appThreadsFd}</span><strong>${app.threads} / ${app.open_fds}</strong></div>
              </div>
            </div>
          </yukilog-card>

          <yukilog-card padding="sm">
            <div class="kpi-body">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardHostMem}</span>
                <yukilog-badge>${h.cpu_cores} vCPU</yukilog-badge>
              </div>
              <div class="kpi-value">${memPct.toFixed(1)}%</div>
              <div class="meter-track">
                <div class="meter-fill ${meterTone(memPct, thresholds.mem_warn_percent, memCrit)}" style="width:${memPct}%"></div>
              </div>
              <div class="kpi-sub">${formatBytes(h.mem_used_bytes)} / ${formatBytes(h.mem_total_bytes)} · ${c.availLabel(formatBytes(h.mem_available_bytes))}</div>
              <div class="kpi-kv-list">
                <div class="kpi-kv"><span>${c.hostLoad}</span><strong>${h.load_1m.toFixed(2)} · ${h.load_5m.toFixed(2)} · ${h.load_15m.toFixed(2)}</strong></div>
                <div class="kpi-kv"><span>${c.hostUptime}</span><strong>${formatDuration(h.uptime_secs)}</strong></div>
              </div>
            </div>
          </yukilog-card>

          <yukilog-card padding="sm">
            <div class="kpi-body">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardDisk}</span>
                <yukilog-badge>${mediaDisk ? mediaDisk.mount_point : '—'}</yukilog-badge>
              </div>
              <div class="kpi-value">${mediaDisk ? `${diskPct.toFixed(1)}%` : '—'}</div>
              <div class="meter-track">
                <div class="meter-fill ${meterTone(diskPct, thresholds.disk_warn_percent, diskCrit)}" style="width:${diskPct}%"></div>
              </div>
              <div class="kpi-sub">
                ${mediaDisk
                  ? `${formatBytes(mediaDisk.used_bytes)} / ${formatBytes(mediaDisk.total_bytes)} · ${c.availLabel(formatBytes(mediaDisk.available_bytes))}`
                  : c.diskUnavailable}
              </div>
              <div class="kpi-kv-list">
                <div class="kpi-kv"><span>${c.swapLabel}</span><strong>${h.swap_total_bytes > 0 ? `${formatBytes(h.swap_used_bytes)} / ${formatBytes(h.swap_total_bytes)}` : c.swapNone}</strong></div>
                <div class="kpi-kv"><span>${rootDisk ? c.rootDiskLabel(rootDisk.mount_point) : c.filesystemLabel}</span><strong>${rootDisk ? `${rootDisk.used_percent.toFixed(1)}% · ${formatBytes(rootDisk.available_bytes)}` : (mediaDisk?.filesystem || '—')}</strong></div>
              </div>
            </div>
          </yukilog-card>

          <yukilog-card padding="sm">
            <div class="kpi-body">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardDatabase}</span>
                <yukilog-badge tone="primary">${workload.db_latency_ms} ms</yukilog-badge>
              </div>
              <div class="kpi-value">${formatBytes(storage.database_bytes)}</div>
              <div class="kpi-sub">${c.dbSummary(workload.total_comments, workload.pending_comments)}</div>
              <div class="kpi-kv-list">
                <div class="kpi-kv"><span>${c.activeSessions}</span><strong>${workload.active_sessions}</strong></div>
                <div class="kpi-kv"><span>${c.unreadNotis}</span><strong>${workload.unread_notifications}</strong></div>
              </div>
            </div>
          </yukilog-card>
        </section>

        <!-- 近 15 分钟流量与安全哨兵 -->
        <yukilog-card padding="sm" class="traffic-wrap">
          <div class="traffic-bar-head">
            <h2 class="traffic-title">${c.trafficTitle}</h2>
            <span class="traffic-sub">${c.trafficSub}</span>
          </div>
          <div class="traffic-grid">
            <div class="traffic-cell">
              <div class="traffic-head">
                <span>${c.trafficTotal}</span>
                <span class="traffic-limit">15 min</span>
              </div>
              <div class="traffic-num-row">
                <span class="traffic-num">${traffic?.total_requests ?? 0}</span>
                <span class="traffic-foot">${c.trafficPeakRpm(traffic?.peak_rpm ?? 0)}</span>
              </div>
            </div>

            <div class="traffic-cell ${trafficTone(traffic?.status_429 ?? 0, thresholds.rate_limit_15m_warn, 3)}">
              <div class="traffic-head">
                <span>${c.trafficRateLimited}</span>
                <span class="traffic-limit">${thresholds.rate_limit_15m_warn > 0 ? `≥ ${thresholds.rate_limit_15m_warn}` : c.thresholdOff}</span>
              </div>
              <div class="traffic-num-row">
                <span class="traffic-num">${traffic?.status_429 ?? 0}</span>
                <div class="badge-row">
                  <yukilog-badge>${c.trafficRlComment(rl.comment)}</yukilog-badge>
                  <yukilog-badge>${c.trafficRlRead(rl.search_read)}</yukilog-badge>
                  ${rl.login > 0 ? html`<yukilog-badge tone="warn">${c.trafficRlLogin(rl.login)}</yukilog-badge>` : ''}
                </div>
              </div>
            </div>

            <div class="traffic-cell ${trafficTone(traffic?.login_failures ?? 0, thresholds.login_fail_15m_warn, 2)}">
              <div class="traffic-head">
                <span>${c.trafficLoginFails}</span>
                <span class="traffic-limit">${thresholds.login_fail_15m_warn > 0 ? `≥ ${thresholds.login_fail_15m_warn}` : c.thresholdOff}</span>
              </div>
              <div class="traffic-num-row">
                <span class="traffic-num">${traffic?.login_failures ?? 0}</span>
                <span class="traffic-foot">${c.trafficLoginNote}</span>
              </div>
            </div>

            <div class="traffic-cell ${trafficTone(traffic?.status_5xx ?? 0, thresholds.server_5xx_15m_warn, 3)}">
              <div class="traffic-head">
                <span>${c.traffic5xx}</span>
                <span class="traffic-limit">${thresholds.server_5xx_15m_warn > 0 ? `≥ ${thresholds.server_5xx_15m_warn}` : c.thresholdOff}</span>
              </div>
              <div class="traffic-num-row">
                <span class="traffic-num">${traffic?.status_5xx ?? 0}</span>
                <span class="traffic-foot">${c.traffic5xxNote}</span>
              </div>
            </div>
          </div>
        </yukilog-card>

        <!-- 下排等高双联面板：存储占用细分 & 核心服务进程 -->
        <section class="detail-grid">
          <yukilog-panel title="${c.storageTitle}" subtitle="${c.storageSub}">
            <div class="rows-stack">
              <div class="item-row">
                <div class="item-row-line">
                  <span class="item-name"><yukilog-icon name="media" size="14"></yukilog-icon>${c.storageMediaLib}</span>
                  <span class="item-size">${formatBytes(storage.media_library_disk.total_bytes)}</span>
                </div>
                <div class="item-row-line">
                  <span class="item-desc">${c.storageMediaLibDesc(storage.media_library_count, storage.media_library_disk.file_count, formatBytes(storage.media_library_original_bytes))}</span>
                  <yukilog-button size="sm" tone="ghost" data-go="#/media">
                    ${c.goMedia}<yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                  </yukilog-button>
                </div>
              </div>

              <div class="item-row">
                <div class="item-row-line">
                  <span class="item-name"><yukilog-icon name="comment" size="14"></yukilog-icon>${c.storageCommentMedia}</span>
                  <span class="item-size">${formatBytes(storage.comment_media_disk.total_bytes)}</span>
                </div>
                <div class="item-row-line">
                  <div class="badge-row">
                    <yukilog-badge tone="success">${c.cmVisibleChip(storage.comment_media.visible_count, formatBytes(storage.comment_media.visible_bytes))}</yukilog-badge>
                    <yukilog-badge tone="${storage.comment_media.pending_count > 0 ? 'warn' : 'default'}">${c.cmPendingChip(storage.comment_media.pending_count, formatBytes(storage.comment_media.pending_bytes))}</yukilog-badge>
                    ${storage.comment_media.hidden_count > 0
                      ? html`<yukilog-badge>${c.cmHiddenChip(storage.comment_media.hidden_count, formatBytes(storage.comment_media.hidden_bytes))}</yukilog-badge>`
                      : ''}
                  </div>
                  <yukilog-button size="sm" tone="ghost" data-go="#/comments">
                    ${c.goComments}<yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                  </yukilog-button>
                </div>
              </div>

              <div class="item-row">
                <div class="item-row-line">
                  <span class="item-name"><yukilog-icon name="dashboard" size="14"></yukilog-icon>${c.storageDatabase}</span>
                  <span class="item-size">${formatBytes(storage.database_bytes)}</span>
                </div>
                <span class="item-desc">${c.storageDatabaseDesc}</span>
              </div>

              <div class="item-row">
                <div class="item-row-line">
                  <span class="item-name"><yukilog-icon name="upload" size="14"></yukilog-icon>${c.storageStaging}</span>
                  <span class="item-size">${formatBytes(storage.staging_dir.total_bytes)}</span>
                </div>
                <span class="item-desc">${c.storageStagingDesc(storage.staging_dir.file_count)}</span>
              </div>
            </div>
          </yukilog-panel>

          <yukilog-panel title="${c.processesTitle}" subtitle="${c.processesSub}">
            <div class="rows-stack">
              ${processes.map(
                (proc) => html`
                  <div class="proc-row">
                    <div class="proc-left">
                      <span class="proc-dot ${proc.running ? 'is-up' : proc.visibility_limited ? 'is-limited' : ''}" aria-hidden="true"></span>
                      <div class="proc-info">
                        <span class="proc-name">${proc.label}</span>
                        <span class="proc-pids">
                          ${proc.running
                            ? c.procMeta(proc.process_count, proc.pids.join(', '))
                            : proc.visibility_limited
                              ? c.procLimited
                              : c.procOfflineDesc}
                        </span>
                      </div>
                    </div>
                    <div class="proc-right">
                      ${proc.running ? html`<span>${formatBytes(proc.total_rss_bytes)}</span>` : ''}
                      <yukilog-badge tone="${proc.running ? 'success' : proc.visibility_limited ? 'warn' : 'default'}">
                        ${proc.running ? c.procRunning : proc.visibility_limited ? c.procHidden : c.procStopped}
                      </yukilog-badge>
                    </div>
                  </div>
                `,
              )}
            </div>

            <div class="mail-summary-bar">
              <div class="badge-row">
                <yukilog-badge tone="${workload.mail_enabled ? 'success' : 'default'}">
                  ${workload.mail_enabled ? c.mailOn : c.mailOff}
                </yukilog-badge>
                <span>${c.mailPending} ${totalPendingMail} · ${c.mailFailed} ${totalFailedMail} · ${c.mailSent24h} ${workload.mail_queue.sent_last_24h}</span>
              </div>
              <yukilog-button size="sm" tone="ghost" data-go="#/notifications">
                ${c.configureMailAlerts}<yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
              </yukilog-button>
            </div>
          </yukilog-panel>
        </section>
      `,
    );

    host.querySelector('[data-switch-alerts]')?.addEventListener('click', () => this.#switchTab('alerts'));
    for (const btn of host.querySelectorAll('[data-go]')) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.go;
        if (target) navigateHash(target);
      });
    }
  }

  #renderAlertsTop() {
    const host = this.$('#alerts-top-host');
    if (!host) return;
    const c = ADMIN_COPY.status;
    if (!this.#data) {
      host.replaceChildren();
      return;
    }

    const { alerts, workload } = this.#data;
    const totalFailedMail =
      (workload.mail_queue?.failed_permanent || 0) + (workload.mail_queue?.admin_mail_failed || 0);
    const totalPendingMail =
      (workload.mail_queue?.pending || 0) + (workload.mail_queue?.admin_mail_pending || 0);

    renderInto(
      host,
      html`
        <yukilog-panel title="${c.alertsPanelTitle}" subtitle="${c.monitorScheduleNote}">
          <yukilog-button slot="actions" size="sm" tone="ghost" pill data-go="#/notifications">
            ${c.configureMailAlerts}
            <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
          </yukilog-button>

          <div class="mail-kpi-grid">
            <div class="mail-kpi">
              <span>${c.mailBoxTitle}</span>
              <strong>${workload.mail_enabled ? c.mailOn : c.mailOff}</strong>
            </div>
            <div class="mail-kpi">
              <span>${c.mailPending}</span>
              <strong>${totalPendingMail}</strong>
            </div>
            <div class="mail-kpi">
              <span>${c.mailFailed}</span>
              <strong class="${totalFailedMail > 0 ? 'is-danger' : ''}">${totalFailedMail}</strong>
            </div>
            <div class="mail-kpi">
              <span>${c.mailSent24h}</span>
              <strong>${workload.mail_queue.sent_last_24h}</strong>
            </div>
          </div>

          <div class="alerts-scroll">
            ${alerts.length
              ? alerts.map(
                  (a) => html`
                    <div class="alert-row ${a.severity === 'critical' ? 'is-critical' : ''}">
                      <div class="alert-main">
                        <div class="alert-head">
                          <yukilog-badge tone="${a.severity === 'critical' ? 'danger' : 'warn'}">
                            ${a.severity === 'critical' ? c.sevCritical : c.sevWarn}
                          </yukilog-badge>
                          <span class="alert-title">${a.title}</span>
                          <span class="alert-metric">${a.metric}</span>
                        </div>
                        <p class="alert-msg">${a.message}</p>
                      </div>
                      ${a.action_hash && a.action_hash !== '#/status'
                        ? html`
                            <yukilog-button size="sm" tone="secondary" pill data-go="${a.action_hash}">
                              ${c.goHandle}
                              <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                            </yukilog-button>
                          `
                        : ''}
                    </div>
                  `,
                )
              : html`
                  <div class="alerts-ok-row">
                    <span>${c.allHealthy}</span>
                    <span class="item-desc">
                      ${workload.mail_queue.last_sent_at
                        ? c.lastMailSent(formatDate(workload.mail_queue.last_sent_at, { withTime: true }))
                        : c.noMailSentYet}
                    </span>
                  </div>
                `}
          </div>
        </yukilog-panel>
      `,
    );

    for (const btn of host.querySelectorAll('[data-go]')) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.go;
        if (target) navigateHash(target);
      });
    }
  }

  #mountThresholdsForm() {
    const host = this.$('#alerts-thresholds-host');
    if (!host || this.#thresholdFormMounted) return;
    this.#thresholdFormMounted = true;
    const c = ADMIN_COPY.status;

    renderInto(
      host,
      html`
        <yukilog-panel title="${c.thresholdsTitle}" subtitle="${c.thresholdsSub}">
          <yukilog-button slot="actions" size="sm" tone="ghost" pill id="btn-reset-thresholds">
            ${c.thresholdsReset}
          </yukilog-button>
          <yukilog-button slot="actions" size="sm" tone="ink" pill id="btn-save-thresholds">
            ${c.thresholdsSave}
          </yukilog-button>

          <div class="thresholds-grid">
            ${THRESHOLD_FIELDS.map(
              (f) => html`
                <yukilog-input
                  type="number"
                  label="${c[f.labelKey]}"
                  min="${f.min}"
                  max="${f.max}"
                  data-tf="${f.key}"
                ></yukilog-input>
              `,
            )}
          </div>
        </yukilog-panel>
      `,
    );

    for (const f of THRESHOLD_FIELDS) {
      host.querySelector(`[data-tf="${f.key}"]`)?.addEventListener(
        'input',
        (e) => {
          if (!this.#thresholdDraft) this.#thresholdDraft = { ...DEFAULT_THRESHOLDS };
          this.#thresholdDraft[f.key] = e.detail?.value ?? '';
          this.#thresholdDirty = true;
        },
        { signal: this.signal },
      );
    }

    host.querySelector('#btn-reset-thresholds')?.addEventListener(
      'click',
      () => this.#resetThresholdsDefault(),
      { signal: this.signal },
    );
    host.querySelector('#btn-save-thresholds')?.addEventListener(
      'click',
      () => void this.#saveThresholds(),
      { signal: this.signal },
    );
  }

  #syncThresholdsForm() {
    const host = this.$('#alerts-thresholds-host');
    if (!host || !this.#thresholdDraft) return;
    if (!this.#thresholdFormMounted) this.#mountThresholdsForm();
    for (const f of THRESHOLD_FIELDS) {
      const el = host.querySelector(`[data-tf="${f.key}"]`);
      if (el) el.value = String(this.#thresholdDraft[f.key] ?? '');
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.status;

    return html`
      <header class="status-head">
        <div class="head-left">
          <yukilog-tabs id="status-tabs" value="${this.#tab}" memory-key="admin:status-tab"></yukilog-tabs>
          <div class="head-left" id="status-health-slot"></div>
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

      <section class="tab-pane" id="pane-overview"></section>

      <section class="tab-pane is-hidden" id="pane-alerts">
        <div class="alerts-pane-top" id="alerts-top-host"></div>
        <div class="alerts-pane-bottom" id="alerts-thresholds-host"></div>
      </section>
    `;
  }

  onRendered() {
    this.#syncHeader();
    this.#syncTabVisibility();
    this.#renderOverviewPane();
    this.#renderAlertsTop();
    if (this.#thresholdDraft) this.#syncThresholdsForm();

    this.$('#status-tabs')?.addEventListener(
      'change',
      (e) => this.#switchTab(e.detail?.value || 'overview'),
      { signal: this.signal },
    );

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
  }
}

defineElement('yukilog-admin-status', YukilogAdminStatus);
