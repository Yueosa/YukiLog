/**
 * 管理端运行状态页：<yukilog-admin-status>
 * - 一屏自然收口的 62:38 Bento 指挥台：
 *   顶栏轻盈标题条 → 4 列等节奏 KPI 晶卡 → 左 62%（15 分钟流量哨兵 + 存储细分/核心进程双联）| 右 38%（预警哨兵 + 持久化阈值配置）；
 * - 100% 复用 <yukilog-card>/<yukilog-panel>/<yukilog-badge>/<yukilog-toggle>/<yukilog-button>/<yukilog-input>/<yukilog-icon> 与全站 tokens.css；
 * - 右栏阈值表单与 30s 自动刷新完全解耦，编辑期间绝不丢焦或被轮询覆盖。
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
  const c = ADMIN_COPY.status;
  if (days > 0) return c.durationDaysHours(days, hours);
  if (hours > 0) return c.durationHoursMins(hours, mins);
  if (mins > 0) return c.durationMins(mins);
  return c.durationSecs(s);
}

function healthBadgeTone(health) {
  if (health === 'critical') return 'danger';
  if (health === 'warning') return 'warn';
  return 'success';
}

function meterTone(pct, warn, crit, baseTone = '') {
  if (warn && warn > 0) {
    if (pct >= crit) return 'is-critical';
    if (pct >= warn) return 'is-warn';
  }
  return baseTone;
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

  #savedThresholds = null;
  #draftThresholds = null;
  #thresholdFormMounted = false;

  #normalizeThresholds(src) {
    if (!src) return null;
    const out = {};
    for (const f of THRESHOLD_FIELDS) {
      out[f.key] = String(src[f.key] ?? '').trim();
    }
    return out;
  }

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
      this.#syncHeader();
      this.#renderTelemetry();
    }
    try {
      this.#data = await adminApi.getSystemStatus();
      this.#error = '';
      if (this.#data?.thresholds) {
        const wasDirty = this.hasUnsavedChanges();
        this.#savedThresholds = this.#normalizeThresholds(this.#data.thresholds);
        if (!wasDirty || !this.#draftThresholds) {
          this.#draftThresholds = { ...this.#savedThresholds };
          this.#syncThresholdsForm();
        }
        this.#notifyDirty();
      }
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
        if (this.#data?.thresholds) {
          const wasDirty = this.hasUnsavedChanges();
          this.#savedThresholds = this.#normalizeThresholds(this.#data.thresholds);
          if (!wasDirty || !this.#draftThresholds) {
            this.#draftThresholds = { ...this.#savedThresholds };
            this.#syncThresholdsForm();
          }
          this.#notifyDirty();
        }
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
      const saved = await adminApi.putSystemThresholds(payload);
      this.#savedThresholds = this.#normalizeThresholds(saved);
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
    this.#draftThresholds = this.#normalizeThresholds(DEFAULT_THRESHOLDS);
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
    const kpiHost = this.$('#status-kpi-host');
    const mainHost = this.$('#status-main-host');
    const stateHost = this.$('#status-state-host');
    const bentoWrap = this.$('#status-bento');
    if (!kpiHost || !mainHost || !stateHost || !bentoWrap) return;
    const c = ADMIN_COPY.status;

    if (this.#loading && !this.#data) {
      stateHost.classList.remove('is-hidden');
      kpiHost.classList.add('is-hidden');
      bentoWrap.classList.add('is-hidden');
      renderInto(stateHost, html`<div class="status-loading"><yukilog-skeleton lines="6"></yukilog-skeleton></div>`);
      return;
    }

    if (!this.#data) {
      stateHost.classList.remove('is-hidden');
      kpiHost.classList.add('is-hidden');
      bentoWrap.classList.add('is-hidden');
      renderInto(
        stateHost,
        html`
          <yukilog-card padding="md">
            <yukilog-empty text="${this.#error || COMMON_COPY.status.unknownError}"></yukilog-empty>
          </yukilog-card>
        `,
      );
      return;
    }

    stateHost.classList.add('is-hidden');
    kpiHost.classList.remove('is-hidden');
    bentoWrap.classList.remove('is-hidden');

    const { host: h, app, processes, storage, workload, traffic, thresholds } = this.#data;
    const mediaDisk = storage.media_disk;
    const rootDisk = storage.root_disk;
    const diskPct = mediaDisk ? Math.min(100, Math.max(0, Number(mediaDisk.used_percent) || 0)) : 0;
    const memPct = Math.min(100, Math.max(0, Number(h.mem_used_percent) || 0));
    const memCrit = Math.min(98, (thresholds.mem_warn_percent || 0) + 10);
    const diskCrit = Math.min(98, (thresholds.disk_warn_percent || 0) + 10);

    const appLimitBytes = (thresholds.app_rss_warn_mb || 0) * 1024 * 1024;
    const appPct = appLimitBytes > 0 ? Math.min(100, (app.rss_bytes / appLimitBytes) * 100) : 14;
    const appMeterCls = appLimitBytes > 0
      ? (app.rss_bytes >= appLimitBytes * 1.5 ? 'is-critical' : app.rss_bytes >= appLimitBytes ? 'is-warn' : '')
      : '';

    const dbLatency = Math.max(0, Number(workload.db_latency_ms) || 0);
    const dbBarPct = Math.min(100, Math.max(12, Math.round((dbLatency / 80) * 100)));
    const dbBarCls = dbLatency > 80 ? 'is-critical' : dbLatency > 40 ? 'is-warn' : 'tone-ok';
    const dbBadgeTone = dbLatency > 80 ? 'danger' : dbLatency > 40 ? 'warn' : 'success';

    const rl = traffic?.rate_limits || { login: 0, comment: 0, search_read: 0, other: 0 };
    const upProcs = processes.filter((p) => p.running).length;
    const totalStorageBytes =
      (storage.media_library_disk?.total_bytes || 0) +
      (storage.comment_media_disk?.total_bytes || 0) +
      (storage.database_bytes || 0) +
      (storage.staging_dir?.total_bytes || 0);
    const totalStorageFiles =
      (storage.media_library_disk?.file_count || 0) +
      (storage.comment_media_disk?.file_count || 0) +
      (storage.staging_dir?.file_count || 0);

    renderInto(
      kpiHost,
      html`
        <yukilog-card padding="sm">
          <div class="kpi-body">
            <div class="kpi-head">
              <div class="kpi-title-wrap">
                <span class="icon-chip tone-sky"><yukilog-icon name="activity" size="14"></yukilog-icon></span>
                <span class="kpi-label">${c.cardApp}</span>
              </div>
              <yukilog-badge>v${app.version} · PID ${app.pid}</yukilog-badge>
            </div>
            <div class="kpi-value">${formatBytes(app.rss_bytes)}</div>
            <div class="meter-track"><div class="meter-fill ${appMeterCls}" style="width:${appPct.toFixed(1)}%"></div></div>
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
              <div class="kpi-title-wrap">
                <span class="icon-chip tone-rose"><yukilog-icon name="grid-2" size="14"></yukilog-icon></span>
                <span class="kpi-label">${c.cardHostMem}</span>
              </div>
              <yukilog-badge>${h.cpu_cores} vCPU</yukilog-badge>
            </div>
            <div class="kpi-value">${memPct.toFixed(1)}%</div>
            <div class="meter-track">
              <div class="meter-fill ${meterTone(memPct, thresholds.mem_warn_percent, memCrit, 'tone-rose')}" style="width:${memPct}%"></div>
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
              <div class="kpi-title-wrap">
                <span class="icon-chip tone-accent"><yukilog-icon name="media" size="14"></yukilog-icon></span>
                <span class="kpi-label">${c.cardDisk}</span>
              </div>
              <yukilog-badge>${mediaDisk ? mediaDisk.mount_point : '—'}</yukilog-badge>
            </div>
            <div class="kpi-value">${mediaDisk ? `${diskPct.toFixed(1)}%` : '—'}</div>
            <div class="meter-track">
              <div class="meter-fill ${meterTone(diskPct, thresholds.disk_warn_percent, diskCrit, 'tone-accent')}" style="width:${diskPct}%"></div>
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
              <div class="kpi-title-wrap">
                <span class="icon-chip tone-ok"><yukilog-icon name="dashboard" size="14"></yukilog-icon></span>
                <span class="kpi-label">${c.cardDatabase}</span>
              </div>
              <yukilog-badge tone="${dbBadgeTone}">${dbLatency} ms</yukilog-badge>
            </div>
            <div class="kpi-value">${formatBytes(storage.database_bytes)}</div>
            <div class="meter-track">
              <div class="meter-fill ${dbBarCls}" style="width:${dbBarPct}%"></div>
            </div>
            <div class="kpi-sub">${c.dbSummary(workload.total_comments, workload.pending_comments)} · ${c.dbHealthNote(dbLatency)}</div>
            <div class="kpi-kv-list">
              <div class="kpi-kv"><span>${c.activeSessions}</span><strong>${workload.active_sessions}</strong></div>
              <div class="kpi-kv"><span>${c.unreadNotis}</span><strong>${workload.unread_notifications}</strong></div>
            </div>
          </div>
        </yukilog-card>
      `,
    );

    renderInto(
      mainHost,
      html`
        <yukilog-card padding="sm">
          <div class="traffic-head-row">
            <div class="traffic-title-wrap">
              <span class="icon-chip tone-sky"><yukilog-icon name="sliders" size="14"></yukilog-icon></span>
              <h2 class="traffic-title">${c.trafficTitle}</h2>
            </div>
            <span class="traffic-sub">${c.trafficSub}</span>
          </div>
          <div class="traffic-strip">
            <div class="traffic-cell">
              <div class="traffic-label-row">
                <span>${c.trafficTotal}</span>
                <span class="traffic-limit">15 min</span>
              </div>
              <div class="traffic-val-row">
                <span class="traffic-num">${traffic?.total_requests ?? 0}</span>
                <span class="traffic-foot">${c.trafficPeakRpm(traffic?.peak_rpm ?? 0)}</span>
              </div>
            </div>

            <div class="traffic-cell ${trafficTone(traffic?.status_429 ?? 0, thresholds.rate_limit_15m_warn, 3)}">
              <div class="traffic-label-row">
                <span>${c.trafficRateLimited}</span>
                <span class="traffic-limit">${thresholds.rate_limit_15m_warn > 0 ? `≥ ${thresholds.rate_limit_15m_warn}` : c.thresholdOff}</span>
              </div>
              <div class="traffic-val-row">
                <span class="traffic-num">${traffic?.status_429 ?? 0}</span>
                <div class="badge-row">
                  <yukilog-badge>${c.trafficRlComment(rl.comment)}</yukilog-badge>
                  <yukilog-badge>${c.trafficRlRead(rl.search_read)}</yukilog-badge>
                  ${rl.login > 0 ? html`<yukilog-badge tone="warn">${c.trafficRlLogin(rl.login)}</yukilog-badge>` : ''}
                </div>
              </div>
            </div>

            <div class="traffic-cell ${trafficTone(traffic?.login_failures ?? 0, thresholds.login_fail_15m_warn, 2)}">
              <div class="traffic-label-row">
                <span>${c.trafficLoginFails}</span>
                <span class="traffic-limit">${thresholds.login_fail_15m_warn > 0 ? `≥ ${thresholds.login_fail_15m_warn}` : c.thresholdOff}</span>
              </div>
              <div class="traffic-val-row">
                <span class="traffic-num">${traffic?.login_failures ?? 0}</span>
                <span class="traffic-foot">${c.trafficLoginNote}</span>
              </div>
            </div>

            <div class="traffic-cell ${trafficTone(traffic?.status_5xx ?? 0, thresholds.server_5xx_15m_warn, 3)}">
              <div class="traffic-label-row">
                <span>${c.traffic5xx}</span>
                <span class="traffic-limit">${thresholds.server_5xx_15m_warn > 0 ? `≥ ${thresholds.server_5xx_15m_warn}` : c.thresholdOff}</span>
              </div>
              <div class="traffic-val-row">
                <span class="traffic-num">${traffic?.status_5xx ?? 0}</span>
                <span class="traffic-foot">${c.traffic5xxNote}</span>
              </div>
            </div>
          </div>
        </yukilog-card>

        <div class="detail-grid">
          <yukilog-panel title="${c.storageTitle}" subtitle="${c.storageSub}">
            <div class="clean-list">
              <div class="list-row">
                <span class="icon-chip tone-sky"><yukilog-icon name="media" size="14"></yukilog-icon></span>
                <div class="list-row-main">
                  <div class="list-row-top">
                    <span class="list-row-name">${c.storageMediaLib}</span>
                    <span class="list-row-size">${formatBytes(storage.media_library_disk.total_bytes)}</span>
                  </div>
                  <div class="list-row-bottom">
                    <span class="list-row-desc">${c.storageMediaLibDesc(storage.media_library_count, storage.media_library_disk.file_count, formatBytes(storage.media_library_original_bytes))}</span>
                    <yukilog-button size="sm" tone="ghost" data-go="#/media">
                      ${c.goManageShort}<yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                    </yukilog-button>
                  </div>
                </div>
              </div>

              <div class="list-row">
                <span class="icon-chip tone-rose"><yukilog-icon name="comment" size="14"></yukilog-icon></span>
                <div class="list-row-main">
                  <div class="list-row-top">
                    <span class="list-row-name">${c.storageCommentMedia}</span>
                    <span class="list-row-size">${formatBytes(storage.comment_media_disk.total_bytes)}</span>
                  </div>
                  <div class="list-row-bottom">
                    <div class="badge-row">
                      <yukilog-badge tone="success">${c.cmVisibleChip(storage.comment_media.visible_count, formatBytes(storage.comment_media.visible_bytes))}</yukilog-badge>
                      <yukilog-badge tone="${storage.comment_media.pending_count > 0 ? 'warn' : 'default'}">${c.cmPendingChip(storage.comment_media.pending_count, formatBytes(storage.comment_media.pending_bytes))}</yukilog-badge>
                    </div>
                    <yukilog-button size="sm" tone="ghost" data-go="#/comments">
                      ${c.goReviewShort}<yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                    </yukilog-button>
                  </div>
                </div>
              </div>

              <div class="list-row">
                <span class="icon-chip tone-accent"><yukilog-icon name="dashboard" size="14"></yukilog-icon></span>
                <div class="list-row-main">
                  <div class="list-row-top">
                    <span class="list-row-name">${c.storageDatabase}</span>
                    <span class="list-row-size">${formatBytes(storage.database_bytes)}</span>
                  </div>
                  <span class="list-row-desc">${c.storageDatabaseDesc}</span>
                </div>
              </div>

              <div class="list-row">
                <span class="icon-chip tone-muted"><yukilog-icon name="upload" size="14"></yukilog-icon></span>
                <div class="list-row-main">
                  <div class="list-row-top">
                    <span class="list-row-name">${c.storageStaging}</span>
                    <span class="list-row-size">${formatBytes(storage.staging_dir.total_bytes)}</span>
                  </div>
                  <span class="list-row-desc">${c.storageStagingDesc(storage.staging_dir.file_count)}</span>
                </div>
              </div>
            </div>
            <div class="panel-foot-note">
              <span>${c.storageFootTotal(formatBytes(totalStorageBytes))}</span>
              <span>${c.storageFootFiles(totalStorageFiles)}</span>
            </div>
          </yukilog-panel>

          <yukilog-panel title="${c.processesTitle}" subtitle="${c.processesSub}">
            <div class="clean-list">
              ${processes.map(
                (proc) => html`
                  <div class="list-row">
                    <span class="proc-dot ${proc.running ? 'is-up' : proc.visibility_limited ? 'is-limited' : ''}" aria-hidden="true"></span>
                    <div class="list-row-main">
                      <span class="list-row-name">${proc.label}</span>
                      <span class="list-row-desc">
                        ${proc.running
                          ? c.procMeta(proc.process_count, proc.pids.join(', '))
                          : proc.visibility_limited
                            ? c.procLimited
                            : c.procOfflineDesc}
                      </span>
                    </div>
                    <div class="proc-right">
                      ${proc.running ? html`<span class="proc-rss">${formatBytes(proc.total_rss_bytes)}</span>` : ''}
                      <yukilog-badge tone="${proc.running ? 'success' : proc.visibility_limited ? 'warn' : 'default'}">
                        ${proc.running ? c.procRunning : proc.visibility_limited ? c.procHidden : c.procStopped}
                      </yukilog-badge>
                    </div>
                  </div>
                `,
              )}
            </div>
            <div class="panel-foot-note">
              <span>${c.procSummary(upProcs, processes.length)}</span>
              <span>${h.kernel}</span>
            </div>
          </yukilog-panel>
        </div>
      `,
    );

    for (const btn of mainHost.querySelectorAll('[data-go]')) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.go;
        if (target) navigateHash(target);
      });
    }
  }

  #renderAlertsLive() {
    const host = this.$('#status-alerts-host');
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

    const transportOn = Boolean(workload.mail_enabled);
    const alertMailOn = Boolean(workload.alert_mail_configured);
    const mailBadgeTone = transportOn && alertMailOn ? 'success' : transportOn || alertMailOn ? 'warn' : 'default';
    const mailBadgeText = transportOn
      ? alertMailOn
        ? c.mailOn
        : c.mailOff
      : alertMailOn
        ? c.mailTransportOff
        : c.mailOff;
    const mailBadgeTip = transportOn
      ? alertMailOn
        ? c.mailTipReady
        : c.mailTipSettingOff
      : alertMailOn
        ? c.mailTipTransportOff
        : c.mailTipBothOff;

    renderInto(
      host,
      html`
        ${alerts.length
          ? html`
              <div class="alerts-scroll" role="region" aria-label="${c.alertsAria}">
                ${alerts.map(
                  (a) => html`
                    <div class="alert-item ${a.severity === 'critical' ? 'is-critical' : ''}">
                      <div class="alert-item-main">
                        <div class="alert-item-head">
                          <yukilog-badge tone="${a.severity === 'critical' ? 'danger' : 'warn'}">
                            ${a.severity === 'critical' ? c.sevCritical : c.sevWarn}
                          </yukilog-badge>
                          <span class="alert-item-title">${a.title}</span>
                          <span class="alert-item-metric">${a.metric}</span>
                        </div>
                        <p class="alert-item-msg">${a.message}</p>
                      </div>
                      ${a.action_hash && a.action_hash !== '#/status'
                        ? html`
                            <yukilog-button size="sm" tone="secondary" pill data-go="${a.action_hash}">
                              ${c.goHandle}
                            </yukilog-button>
                          `
                        : ''}
                    </div>
                  `,
                )}
              </div>
            `
          : html`
              <div class="health-strip">
                <yukilog-icon name="check" size="14"></yukilog-icon>
                <span>${c.allHealthy}</span>
              </div>
            `}

        <div class="mail-inline-strip">
          <span data-tip="${mailBadgeTip}" data-tip-align="start">
            <yukilog-badge tone="${mailBadgeTone}">${mailBadgeText}</yukilog-badge>
          </span>
          <div class="mail-inline-nums">
            <span>${c.mailPending} <strong>${totalPendingMail}</strong></span>
            <span>${c.mailFailed} <strong class="${totalFailedMail > 0 ? 'is-danger' : ''}">${totalFailedMail}</strong></span>
            <span>${c.mailSent24h} <strong>${workload.mail_queue.sent_last_24h}</strong></span>
          </div>
        </div>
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
    const host = this.$('#status-thresholds-host');
    if (!host || this.#thresholdFormMounted) return;
    this.#thresholdFormMounted = true;
    const c = ADMIN_COPY.status;

    renderInto(
      host,
      html`
        <div class="thresholds-grid">
          ${THRESHOLD_FIELDS.map(
            (f) => html`
              <yukilog-input
                type="number"
                label="${c[f.labelKey]}"
                data-tf="${f.key}"
              ></yukilog-input>
            `,
          )}
        </div>
        <div class="thresholds-foot">
          <span class="thresholds-note">${c.thresholdsInstantNote}</span>
          <div class="thresholds-actions">
            <yukilog-button size="sm" tone="ghost" pill id="btn-reset-thresholds">
              ${c.thresholdsReset}
            </yukilog-button>
            <yukilog-button size="sm" tone="ink" pill id="btn-save-thresholds">
              ${c.thresholdsSave}
            </yukilog-button>
          </div>
        </div>
      `,
    );

    for (const f of THRESHOLD_FIELDS) {
      host.querySelector(`[data-tf="${f.key}"]`)?.addEventListener(
        'input',
        (e) => {
          if (!this.#draftThresholds) {
            this.#draftThresholds = this.#normalizeThresholds(DEFAULT_THRESHOLDS);
          }
          this.#draftThresholds[f.key] = e.detail?.value ?? '';
          this.#notifyDirty();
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
    if (!host || !this.#draftThresholds) return;
    if (!this.#thresholdFormMounted) this.#mountThresholdsForm();
    for (const f of THRESHOLD_FIELDS) {
      const el = host.querySelector(`[data-tf="${f.key}"]`);
      if (el) el.value = String(this.#draftThresholds[f.key] ?? '');
    }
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
          <yukilog-panel title="${c.sentinelPanelTitle}" subtitle="${c.sentinelPanelSub}">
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
