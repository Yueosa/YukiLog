/**
 * 管理端运行状态页：<yukilog-admin-status>
 * - 上半区（#status-metrics-host）：宿主机内存/负载、Web 主进程占用、磁盘分区、PostgreSQL、
 *   近 15 分钟流量与异常哨兵、存储占用细分与核心服务进程（支持 30s 自动刷新）；
 * - 底部区（#status-thresholds-host）：持久化可配置预警阈值表单，30s 刷新绝不打断输入或丢失草稿。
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

  async #fetchStatus(showLoading = false) {
    if (showLoading) {
      this.#loading = true;
      this.#renderMetrics();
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
      this.#renderMetrics();
    }
  }

  async #runAlertCheck() {
    if (this.#checking) return;
    const c = ADMIN_COPY.status;
    this.#checking = true;
    this.#renderMetrics();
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
      this.#renderMetrics();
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

  #mountThresholdsForm() {
    const host = this.$('#status-thresholds-host');
    if (!host || this.#thresholdFormMounted) return;
    this.#thresholdFormMounted = true;
    const c = ADMIN_COPY.status;

    renderInto(
      host,
      html`
        <section class="panel-card thresholds-wrap">
          <header class="panel-head">
            <div>
              <h2>${c.thresholdsTitle}</h2>
              <span class="panel-sub">${c.thresholdsSub}</span>
            </div>
            <div class="thresholds-actions">
              <yukilog-button size="sm" tone="ghost" pill id="btn-reset-thresholds">
                ${c.thresholdsReset}
              </yukilog-button>
              <yukilog-button size="sm" tone="ink" pill id="btn-save-thresholds">
                ${c.thresholdsSave}
              </yukilog-button>
            </div>
          </header>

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
        </section>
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
    const host = this.$('#status-thresholds-host');
    if (!host || !this.#thresholdDraft) return;
    if (!this.#thresholdFormMounted) this.#mountThresholdsForm();
    for (const f of THRESHOLD_FIELDS) {
      const el = host.querySelector(`[data-tf="${f.key}"]`);
      if (el) el.value = String(this.#thresholdDraft[f.key] ?? '');
    }
  }

  #renderMetrics() {
    const host = this.$('#status-metrics-host');
    if (!host) return;
    const c = ADMIN_COPY.status;

    if (this.#loading && !this.#data) {
      renderInto(
        host,
        html`<div class="status-loading"><yukilog-skeleton lines="6"></yukilog-skeleton></div>`,
      );
      return;
    }

    if (!this.#data) {
      renderInto(
        host,
        html`
          <div class="panel-card">
            <yukilog-empty text="${this.#error || COMMON_COPY.status.unknownError}"></yukilog-empty>
            <yukilog-button size="sm" pill data-act="refresh">${c.refreshNow}</yukilog-button>
          </div>
        `,
      );
      host.querySelector('[data-act="refresh"]')?.addEventListener('click', () => void this.#fetchStatus(true));
      return;
    }

    const d = this.#data;
    const { host: h, app, processes, storage, workload, traffic, alerts, thresholds } = d;
    const health = d.overall_health || 'healthy';
    const healthLabel = c.healthLabels[health] || health;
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
        <div class="status-page">
          <!-- 顶部健康状态抬头 -->
          <section class="status-hero">
            <div class="hero-left">
              <span class="health-orb is-${health}" aria-hidden="true">
                <yukilog-icon name="activity" size="22"></yukilog-icon>
              </span>
              <div class="hero-titles">
                <div class="hero-title-row">
                  <h1>${c.title}</h1>
                  <span class="health-pill is-${health}">${healthLabel}</span>
                </div>
                <div class="hero-meta">
                  <span>${h.hostname}${h.kernel ? ` · Linux ${h.kernel}` : ''}</span>
                  <span>${c.collectedAt(formatDate(d.collected_at, { withTime: true }))}</span>
                </div>
              </div>
            </div>

            <div class="hero-actions">
              <button
                type="button"
                class="auto-pill ${this.#autoRefresh ? 'is-on' : ''}"
                data-act="toggle-auto"
                data-tip="${c.autoRefreshTip}"
              >
                <span class="auto-dot" aria-hidden="true"></span>
                <span>${this.#autoRefresh ? c.autoRefreshOn : c.autoRefreshOff}</span>
              </button>
              <yukilog-button
                size="sm"
                tone="secondary"
                pill
                data-act="refresh"
                ${this.#loading ? 'loading' : ''}
              >
                <yukilog-icon name="refresh" size="13"></yukilog-icon>
                ${c.refreshNow}
              </yukilog-button>
              <yukilog-button
                size="sm"
                tone="ink"
                pill
                data-act="check-alerts"
                ${this.#checking ? 'loading' : ''}
              >
                <yukilog-icon name="bell" size="13"></yukilog-icon>
                ${c.checkAlertsNow}
              </yukilog-button>
            </div>
          </section>

          <!-- 预警状态区 -->
          <section class="alerts-panel" aria-label="${c.alertsAria}">
            ${alerts.length
              ? alerts.map(
                  (a) => html`
                    <div class="alert-card ${a.severity === 'critical' ? 'is-critical' : ''}">
                      <div class="alert-main">
                        <div class="alert-head">
                          <span class="alert-sev">${a.severity === 'critical' ? c.sevCritical : c.sevWarn}</span>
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
                  <div class="alerts-ok-bar">
                    <div class="alerts-ok-left">
                      <yukilog-icon name="check" size="15"></yukilog-icon>
                      <span>${c.allHealthy}</span>
                      <span class="alerts-ok-note">${c.monitorScheduleNote}</span>
                    </div>
                    <button type="button" class="inline-jump" data-go="#/notifications">
                      <span>${c.configureMailAlerts}</span>
                      <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                    </button>
                  </div>
                `}
          </section>

          <!-- 4 列核心指标卡 -->
          <section class="kpi-grid">
            <!-- 1) Web 主进程内存 -->
            <article class="kpi-card">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardApp}</span>
                <span class="kpi-badge">v${app.version} · PID ${app.pid}</span>
              </div>
              <div class="kpi-value">${formatBytes(app.rss_bytes)}</div>
              ${appLimitBytes > 0
                ? html`<div class="meter-track"><div class="meter-fill ${appMeterCls}" style="width:${appPct.toFixed(1)}%"></div></div>`
                : ''}
              <div class="kpi-sub">${c.appRssNote(formatBytes(app.peak_rss_bytes))} · ${c.appThresholdLabel(thresholds.app_rss_warn_mb)}</div>
              <div class="kpi-kv-list">
                <div class="kpi-kv">
                  <span>${c.appUptime}</span>
                  <strong>${formatDuration(app.uptime_secs)}</strong>
                </div>
                <div class="kpi-kv">
                  <span>${c.appThreadsFd}</span>
                  <strong>${app.threads} / ${app.open_fds}</strong>
                </div>
              </div>
            </article>

            <!-- 2) 宿主机内存与负载 -->
            <article class="kpi-card">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardHostMem}</span>
                <span class="kpi-badge">${h.cpu_cores} vCPU</span>
              </div>
              <div class="kpi-value">${memPct.toFixed(1)}%</div>
              <div class="meter-track">
                <div
                  class="meter-fill ${meterTone(memPct, thresholds.mem_warn_percent, memCrit)}"
                  style="width:${memPct}%"
                ></div>
              </div>
              <div class="kpi-sub">
                ${formatBytes(h.mem_used_bytes)} / ${formatBytes(h.mem_total_bytes)} · ${c.availLabel(formatBytes(h.mem_available_bytes))}
              </div>
              <div class="kpi-kv-list">
                <div class="kpi-kv">
                  <span>${c.hostLoad}</span>
                  <strong>${h.load_1m.toFixed(2)} · ${h.load_5m.toFixed(2)} · ${h.load_15m.toFixed(2)}</strong>
                </div>
                <div class="kpi-kv">
                  <span>${c.hostUptime}</span>
                  <strong>${formatDuration(h.uptime_secs)}</strong>
                </div>
              </div>
            </article>

            <!-- 3) 磁盘分区 -->
            <article class="kpi-card">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardDisk}</span>
                <span class="kpi-badge">${mediaDisk ? mediaDisk.mount_point : '—'}</span>
              </div>
              <div class="kpi-value">${mediaDisk ? `${diskPct.toFixed(1)}%` : '—'}</div>
              <div class="meter-track">
                <div
                  class="meter-fill ${meterTone(diskPct, thresholds.disk_warn_percent, diskCrit)}"
                  style="width:${diskPct}%"
                ></div>
              </div>
              <div class="kpi-sub">
                ${mediaDisk
                  ? `${formatBytes(mediaDisk.used_bytes)} / ${formatBytes(mediaDisk.total_bytes)} · ${c.availLabel(formatBytes(mediaDisk.available_bytes))}`
                  : c.diskUnavailable}
              </div>
              <div class="kpi-kv-list">
                <div class="kpi-kv">
                  <span>${c.swapLabel}</span>
                  <strong>${h.swap_total_bytes > 0 ? `${formatBytes(h.swap_used_bytes)} / ${formatBytes(h.swap_total_bytes)}` : c.swapNone}</strong>
                </div>
                <div class="kpi-kv">
                  <span>${rootDisk ? c.rootDiskLabel(rootDisk.mount_point) : c.filesystemLabel}</span>
                  <strong>${rootDisk ? `${rootDisk.used_percent.toFixed(1)}% · ${formatBytes(rootDisk.available_bytes)}` : (mediaDisk?.filesystem || '—')}</strong>
                </div>
              </div>
            </article>

            <!-- 4) 数据库与实时负载 -->
            <article class="kpi-card">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardDatabase}</span>
                <span class="kpi-badge">${workload.db_latency_ms} ms</span>
              </div>
              <div class="kpi-value">${formatBytes(storage.database_bytes)}</div>
              <div class="kpi-sub">${c.dbSummary(workload.total_comments, workload.pending_comments)}</div>
              <div class="kpi-kv-list">
                <div class="kpi-kv">
                  <span>${c.activeSessions}</span>
                  <strong>${workload.active_sessions}</strong>
                </div>
                <div class="kpi-kv">
                  <span>${c.unreadNotis}</span>
                  <strong>${workload.unread_notifications}</strong>
                </div>
              </div>
            </article>
          </section>

          <!-- 近 15 分钟流量与安全哨兵 -->
          <section class="panel-card">
            <header class="panel-head">
              <h2>${c.trafficTitle}</h2>
              <span class="panel-sub">${c.trafficSub}</span>
            </header>
            <div class="traffic-grid">
              <div class="traffic-cell">
                <div class="traffic-head">
                  <span>${c.trafficTotal}</span>
                  <span class="traffic-limit">15 min</span>
                </div>
                <div class="traffic-num">${traffic?.total_requests ?? 0}</div>
                <div class="traffic-foot">${c.trafficPeakRpm(traffic?.peak_rpm ?? 0)}</div>
              </div>

              <div class="traffic-cell ${trafficTone(traffic?.status_429 ?? 0, thresholds.rate_limit_15m_warn, 3)}">
                <div class="traffic-head">
                  <span>${c.trafficRateLimited}</span>
                  <span class="traffic-limit">${thresholds.rate_limit_15m_warn > 0 ? `≥ ${thresholds.rate_limit_15m_warn}` : c.thresholdOff}</span>
                </div>
                <div class="traffic-num">${traffic?.status_429 ?? 0}</div>
                <div class="cm-chip-row">
                  <span class="cm-chip">${c.trafficRlComment(rl.comment)}</span>
                  <span class="cm-chip">${c.trafficRlRead(rl.search_read)}</span>
                  <span class="cm-chip">${c.trafficRlLogin(rl.login)}</span>
                  ${rl.other > 0 ? html`<span class="cm-chip">${c.trafficRlOther(rl.other)}</span>` : ''}
                </div>
              </div>

              <div class="traffic-cell ${trafficTone(traffic?.login_failures ?? 0, thresholds.login_fail_15m_warn, 2)}">
                <div class="traffic-head">
                  <span>${c.trafficLoginFails}</span>
                  <span class="traffic-limit">${thresholds.login_fail_15m_warn > 0 ? `≥ ${thresholds.login_fail_15m_warn}` : c.thresholdOff}</span>
                </div>
                <div class="traffic-num">${traffic?.login_failures ?? 0}</div>
                <div class="traffic-foot">${c.trafficLoginNote}</div>
              </div>

              <div class="traffic-cell ${trafficTone(traffic?.status_5xx ?? 0, thresholds.server_5xx_15m_warn, 3)}">
                <div class="traffic-head">
                  <span>${c.traffic5xx}</span>
                  <span class="traffic-limit">${thresholds.server_5xx_15m_warn > 0 ? `≥ ${thresholds.server_5xx_15m_warn}` : c.thresholdOff}</span>
                </div>
                <div class="traffic-num">${traffic?.status_5xx ?? 0}</div>
                <div class="traffic-foot">${c.traffic5xxNote}</div>
              </div>
            </div>
          </section>

          <!-- 下排双联等高详情区 -->
          <section class="detail-grid">
            <!-- 左：存储占用细分 -->
            <div class="panel-card">
              <header class="panel-head">
                <h2>${c.storageTitle}</h2>
                <span class="panel-sub">${c.storageSub}</span>
              </header>

              <div class="storage-list">
                <div class="storage-row">
                  <div class="storage-row-top">
                    <span class="storage-name">
                      <yukilog-icon name="media" size="15"></yukilog-icon>
                      ${c.storageMediaLib}
                    </span>
                    <span class="storage-size">${formatBytes(storage.media_library_disk.total_bytes)}</span>
                  </div>
                  <div class="storage-desc">
                    <span>${c.storageMediaLibDesc(storage.media_library_count, storage.media_library_disk.file_count, formatBytes(storage.media_library_original_bytes))}</span>
                    <button type="button" class="inline-jump" data-go="#/media">
                      <span>${c.goMedia}</span>
                      <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                    </button>
                  </div>
                </div>

                <div class="storage-row">
                  <div class="storage-row-top">
                    <span class="storage-name">
                      <yukilog-icon name="comment" size="15"></yukilog-icon>
                      ${c.storageCommentMedia}
                    </span>
                    <span class="storage-size">${formatBytes(storage.comment_media_disk.total_bytes)}</span>
                  </div>
                  <div class="storage-desc">
                    <span>${c.storageCommentMediaDesc(storage.comment_media.total_count, storage.comment_media_disk.file_count)}</span>
                    <button type="button" class="inline-jump" data-go="#/comments">
                      <span>${c.goComments}</span>
                      <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                    </button>
                  </div>
                  <div class="cm-chip-row">
                    <span class="cm-chip is-ok">${c.cmVisibleChip(storage.comment_media.visible_count, formatBytes(storage.comment_media.visible_bytes))}</span>
                    <span class="cm-chip ${storage.comment_media.pending_count > 0 ? 'is-warn' : ''}">${c.cmPendingChip(storage.comment_media.pending_count, formatBytes(storage.comment_media.pending_bytes))}</span>
                    <span class="cm-chip">${c.cmHiddenChip(storage.comment_media.hidden_count, formatBytes(storage.comment_media.hidden_bytes))}</span>
                  </div>
                </div>

                <div class="storage-row">
                  <div class="storage-row-top">
                    <span class="storage-name">
                      <yukilog-icon name="dashboard" size="15"></yukilog-icon>
                      ${c.storageDatabase}
                    </span>
                    <span class="storage-size">${formatBytes(storage.database_bytes)}</span>
                  </div>
                  <div class="storage-desc">
                    <span>${c.storageDatabaseDesc}</span>
                  </div>
                </div>

                <div class="storage-row">
                  <div class="storage-row-top">
                    <span class="storage-name">
                      <yukilog-icon name="upload" size="15"></yukilog-icon>
                      ${c.storageStaging}
                    </span>
                    <span class="storage-size">${formatBytes(storage.staging_dir.total_bytes)}</span>
                  </div>
                  <div class="storage-desc">
                    <span>${c.storageStagingDesc(storage.staging_dir.file_count)}</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- 右：核心进程与邮件投递健康度 -->
            <div class="panel-card">
              <header class="panel-head">
                <h2>${c.processesTitle}</h2>
                <span class="panel-sub">${c.processesSub}</span>
              </header>

              <div class="proc-list">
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
                        <span class="proc-state-pill ${proc.running ? 'is-up' : proc.visibility_limited ? 'is-limited' : ''}">
                          ${proc.running ? c.procRunning : proc.visibility_limited ? c.procHidden : c.procStopped}
                        </span>
                      </div>
                    </div>
                  `,
                )}
              </div>

              <div class="mail-box">
                <div class="mail-box-head">
                  <span>${c.mailBoxTitle}</span>
                  <span class="proc-state-pill ${workload.mail_enabled ? 'is-up' : ''}">
                    ${workload.mail_enabled ? c.mailOn : c.mailOff}
                  </span>
                </div>
                <div class="mail-grid">
                  <div class="mail-stat">
                    <span>${c.mailPending}</span>
                    <strong>${totalPendingMail}</strong>
                  </div>
                  <div class="mail-stat">
                    <span>${c.mailFailed}</span>
                    <strong class="${totalFailedMail > 0 ? 'is-danger' : ''}">${totalFailedMail}</strong>
                  </div>
                  <div class="mail-stat">
                    <span>${c.mailSent24h}</span>
                    <strong>${workload.mail_queue.sent_last_24h}</strong>
                  </div>
                </div>
                <p class="threshold-note">
                  ${workload.mail_queue.last_sent_at
                    ? c.lastMailSent(formatDate(workload.mail_queue.last_sent_at, { withTime: true }))
                    : c.noMailSentYet}
                </p>
              </div>
            </div>
          </section>
        </div>
      `,
    );

    host.querySelector('[data-act="refresh"]')?.addEventListener('click', () => void this.#fetchStatus(true));
    host.querySelector('[data-act="check-alerts"]')?.addEventListener('click', () => void this.#runAlertCheck());
    host.querySelector('[data-act="toggle-auto"]')?.addEventListener('click', () => {
      this.#autoRefresh = !this.#autoRefresh;
      this.#syncAutoTimer();
      this.#renderMetrics();
    });
    for (const btn of host.querySelectorAll('[data-go]')) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.go;
        if (target) navigateHash(target);
      });
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    return html`
      <div id="status-metrics-host"></div>
      <div id="status-thresholds-host"></div>
    `;
  }

  onRendered() {
    this.#renderMetrics();
    if (this.#thresholdDraft) this.#syncThresholdsForm();
  }
}

defineElement('yukilog-admin-status', YukilogAdminStatus);
