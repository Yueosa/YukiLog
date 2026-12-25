/**
 * 管理端运行状态页：<yukilog-admin-status>
 * - 实时查看宿主机内存/负载、Web 主进程占用、核心守护进程状态、磁盘分区与媒体/评论图片存储细分；
 * - 展示当前命中的系统预警与阈值说明，支持手动触发预警体检并接入邮件提醒（跳转 #/notifications 配置）。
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
  if (pct >= crit) return 'is-critical';
  if (pct >= warn) return 'is-warn';
  return '';
}

export class YukilogAdminStatus extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #data = null;
  #loading = true;
  #checking = false;
  #error = '';
  #autoRefresh = true;
  #timer = 0;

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
      this.#renderBody();
    }
    try {
      this.#data = await adminApi.getSystemStatus();
      this.#error = '';
    } catch (err) {
      this.#error = err?.message || COMMON_COPY.status.unknownError;
    } finally {
      this.#loading = false;
      this.#renderBody();
    }
  }

  async #runAlertCheck() {
    if (this.#checking) return;
    const c = ADMIN_COPY.status;
    this.#checking = true;
    this.#renderBody();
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
      this.#renderBody();
    }
  }

  #renderBody() {
    const host = this.$('#status-host');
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
    const { host: h, app, processes, storage, workload, alerts, thresholds } = d;
    const health = d.overall_health || 'healthy';
    const healthLabel = c.healthLabels[health] || health;
    const mediaDisk = storage.media_disk;
    const rootDisk = storage.root_disk;
    const diskPct = mediaDisk ? Math.min(100, Math.max(0, Number(mediaDisk.used_percent) || 0)) : 0;
    const memPct = Math.min(100, Math.max(0, Number(h.mem_used_percent) || 0));
    const totalFailedMail = (workload.mail_queue?.failed_permanent || 0) + (workload.mail_queue?.admin_mail_failed || 0);
    const totalPendingMail = (workload.mail_queue?.pending || 0) + (workload.mail_queue?.admin_mail_pending || 0);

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
            <!-- 1) 应用进程 -->
            <article class="kpi-card">
              <div class="kpi-head">
                <span class="kpi-label">${c.cardApp}</span>
                <span class="kpi-badge">v${app.version} · PID ${app.pid}</span>
              </div>
              <div class="kpi-value">${formatBytes(app.rss_bytes)}</div>
              <div class="kpi-sub">${c.appRssNote(formatBytes(app.peak_rss_bytes))}</div>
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
                  class="meter-fill ${meterTone(memPct, thresholds.mem_warn_percent, thresholds.mem_crit_percent)}"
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
                  class="meter-fill ${meterTone(diskPct, thresholds.disk_warn_percent, thresholds.disk_crit_percent)}"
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

          <!-- 下排双联详情区 -->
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
                  <br>
                  ${c.thresholdSummary(
                    thresholds.disk_warn_percent,
                    thresholds.mem_warn_percent,
                    thresholds.pending_comment_images_warn,
                    formatBytes(thresholds.pending_comment_bytes_warn),
                  )}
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
      this.#renderBody();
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
    return html`<div id="status-host"></div>`;
  }

  onRendered() {
    this.#renderBody();
  }
}

defineElement('yukilog-admin-status', YukilogAdminStatus);
