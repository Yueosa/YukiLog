//! 系统运行状态聚合、存储占用观测、15 分钟流量哨兵、可配置预警阈值与后台巡检服务（零 HTTP 依赖）。

use std::time::{Duration, Instant};

use chrono::{DateTime, FixedOffset, Utc};

use super::ServiceError;
use crate::{
    entities::system_alert_thresholds,
    ops::{
        events::{AdminEvent, AdminEventBus},
        media::MediaStorage,
        system::{
            AppProcessMetrics, DirUsage, DiskUsage, HostMetrics, ServiceProcessInfo,
            collect_system_metrics,
        },
        traffic::{TrafficSnapshot, TrafficTelemetry},
    },
    repo::{
        self, Db,
        system::{DatabaseMetrics, SaveAlertThresholds},
    },
    service::{notifications, subscriptions::mail_enabled},
};

const ALERT_DISK_WARN_AVAIL_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const ALERT_DISK_CRIT_AVAIL_BYTES: u64 = 1024 * 1024 * 1024;
const ALERT_MAIL_STALE_SECS: i64 = 30 * 60;
const MONITOR_INITIAL_DELAY: Duration = Duration::from_secs(60);
const MONITOR_INTERVAL: Duration = Duration::from_secs(15 * 60);

pub use crate::repo::system::{CommentMediaStats, MailQueueStats};

#[derive(Clone, Debug)]
pub struct StorageBreakdownDto {
    pub database_bytes: i64,
    pub media_library_count: i64,
    pub media_library_original_bytes: i64,
    pub media_library_disk: DirUsage,
    pub comment_media_disk: DirUsage,
    pub comment_media: CommentMediaStats,
    pub staging_dir: DirUsage,
    pub media_disk: Option<DiskUsage>,
    pub root_disk: Option<DiskUsage>,
}

#[derive(Clone, Debug)]
pub struct RuntimeWorkloadDto {
    pub db_latency_ms: u64,
    pub mail_enabled: bool,
    pub alert_mail_configured: bool,
    pub pending_comments: i64,
    pub total_comments: i64,
    pub unread_notifications: i64,
    pub active_sessions: i64,
    pub mail_queue: MailQueueStats,
}

#[derive(Clone, Debug)]
pub struct SystemAlertDto {
    pub key: &'static str,
    pub severity: &'static str,
    pub title: String,
    pub message: String,
    pub metric: String,
    pub action_hash: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AlertThresholdsDto {
    pub mem_warn_percent: i16,
    pub app_rss_warn_mb: i32,
    pub disk_warn_percent: i16,
    pub pending_cm_images_warn: i32,
    pub pending_cm_mb_warn: i32,
    pub rate_limit_15m_warn: i32,
    pub login_fail_15m_warn: i32,
    pub server_5xx_15m_warn: i32,
}

impl Default for AlertThresholdsDto {
    fn default() -> Self {
        Self {
            mem_warn_percent: 82,
            app_rss_warn_mb: 384,
            disk_warn_percent: 80,
            pending_cm_images_warn: 50,
            pending_cm_mb_warn: 30,
            rate_limit_15m_warn: 30,
            login_fail_15m_warn: 5,
            server_5xx_15m_warn: 5,
        }
    }
}

impl From<system_alert_thresholds::Model> for AlertThresholdsDto {
    fn from(m: system_alert_thresholds::Model) -> Self {
        Self {
            mem_warn_percent: m.mem_warn_percent,
            app_rss_warn_mb: m.app_rss_warn_mb,
            disk_warn_percent: m.disk_warn_percent,
            pending_cm_images_warn: m.pending_cm_images_warn,
            pending_cm_mb_warn: m.pending_cm_mb_warn,
            rate_limit_15m_warn: m.rate_limit_15m_warn,
            login_fail_15m_warn: m.login_fail_15m_warn,
            server_5xx_15m_warn: m.server_5xx_15m_warn,
        }
    }
}

#[derive(Clone, Debug)]
pub struct SystemStatusDto {
    pub collected_at: DateTime<FixedOffset>,
    pub overall_health: &'static str,
    pub host: HostMetrics,
    pub app: AppProcessMetrics,
    pub processes: Vec<ServiceProcessInfo>,
    pub storage: StorageBreakdownDto,
    pub workload: RuntimeWorkloadDto,
    pub traffic: TrafficSnapshot,
    pub alerts: Vec<SystemAlertDto>,
    pub thresholds: AlertThresholdsDto,
}

#[derive(Clone, Debug)]
pub struct SystemAlertCheckResult {
    pub status: SystemStatusDto,
    pub triggered_alerts: usize,
    pub emails_queued: usize,
}

pub async fn load_thresholds(db: &Db) -> Result<AlertThresholdsDto, ServiceError> {
    Ok(repo::system::load_alert_thresholds(db)
        .await?
        .map(AlertThresholdsDto::from)
        .unwrap_or_default())
}

pub async fn update_thresholds(
    db: &Db,
    input: AlertThresholdsDto,
) -> Result<AlertThresholdsDto, ServiceError> {
    validate_thresholds(&input)?;
    let saved = repo::system::save_alert_thresholds(
        db,
        SaveAlertThresholds {
            mem_warn_percent: input.mem_warn_percent,
            app_rss_warn_mb: input.app_rss_warn_mb,
            disk_warn_percent: input.disk_warn_percent,
            pending_cm_images_warn: input.pending_cm_images_warn,
            pending_cm_mb_warn: input.pending_cm_mb_warn,
            rate_limit_15m_warn: input.rate_limit_15m_warn,
            login_fail_15m_warn: input.login_fail_15m_warn,
            server_5xx_15m_warn: input.server_5xx_15m_warn,
        },
    )
    .await?;
    Ok(saved.into())
}

fn validate_thresholds(input: &AlertThresholdsDto) -> Result<(), ServiceError> {
    if !(0..=99).contains(&input.mem_warn_percent) {
        return Err(ServiceError::InvalidRequest("整机内存预警阈值须在 0–99% 之间"));
    }
    if !(0..=65_536).contains(&input.app_rss_warn_mb) {
        return Err(ServiceError::InvalidRequest(
            "应用进程内存阈值须在 0–65536 MB 之间",
        ));
    }
    if !(0..=99).contains(&input.disk_warn_percent) {
        return Err(ServiceError::InvalidRequest("磁盘占用预警阈值须在 0–99% 之间"));
    }
    if !(0..=100_000).contains(&input.pending_cm_images_warn) {
        return Err(ServiceError::InvalidRequest(
            "待审评论图张数阈值须在 0–100000 之间",
        ));
    }
    if !(0..=102_400).contains(&input.pending_cm_mb_warn) {
        return Err(ServiceError::InvalidRequest(
            "待审评论图占用阈值须在 0–102400 MB 之间",
        ));
    }
    if !(0..=100_000).contains(&input.rate_limit_15m_warn) {
        return Err(ServiceError::InvalidRequest(
            "限流拦截预警阈值须在 0–100000 之间",
        ));
    }
    if !(0..=10_000).contains(&input.login_fail_15m_warn) {
        return Err(ServiceError::InvalidRequest(
            "登录失败预警阈值须在 0–10000 之间",
        ));
    }
    if !(0..=100_000).contains(&input.server_5xx_15m_warn) {
        return Err(ServiceError::InvalidRequest(
            "服务端 5xx 预警阈值须在 0–100000 之间",
        ));
    }
    Ok(())
}

pub async fn snapshot(
    db: &Db,
    storage: &MediaStorage,
    traffic_tel: &TrafficTelemetry,
    started_at: DateTime<FixedOffset>,
) -> Result<SystemStatusDto, ServiceError> {
    let now = Utc::now().fixed_offset();
    let app_uptime_secs = (now - started_at).num_seconds().max(0) as u64;

    let db_timer = Instant::now();
    let (os_raw, db_metrics, thresholds) = tokio::join!(
        collect_system_metrics(
            storage.public_dir().to_owned(),
            storage.staging_dir().to_owned(),
            app_uptime_secs,
        ),
        repo::system::fetch_database_metrics(db),
        load_thresholds(db),
    );
    let db_latency_ms = db_timer.elapsed().as_millis() as u64;
    let db_metrics = db_metrics?;
    let thresholds = thresholds?;
    let traffic = traffic_tel.snapshot();

    let mail_on = mail_enabled();
    let alerts = evaluate_alerts(
        now,
        &os_raw.host,
        &os_raw.app,
        os_raw.media_disk.as_ref(),
        &os_raw.processes,
        &db_metrics,
        &traffic,
        &thresholds,
        mail_on,
    );
    let overall_health = if alerts.iter().any(|a| a.severity == "critical") {
        "critical"
    } else if !alerts.is_empty() {
        "warning"
    } else {
        "healthy"
    };

    Ok(SystemStatusDto {
        collected_at: now,
        overall_health,
        host: os_raw.host,
        app: os_raw.app,
        processes: os_raw.processes,
        storage: StorageBreakdownDto {
            database_bytes: db_metrics.database_bytes,
            media_library_count: db_metrics.media_asset_count,
            media_library_original_bytes: db_metrics.media_asset_original_bytes,
            media_library_disk: os_raw.media_library_dir,
            comment_media_disk: os_raw.comment_media_dir,
            comment_media: db_metrics.comment_media,
            staging_dir: os_raw.staging_dir,
            media_disk: os_raw.media_disk,
            root_disk: os_raw.root_disk,
        },
        workload: RuntimeWorkloadDto {
            db_latency_ms,
            mail_enabled: mail_on,
            alert_mail_configured: db_metrics.alert_mail_configured,
            pending_comments: db_metrics.pending_comments,
            total_comments: db_metrics.total_comments,
            unread_notifications: db_metrics.unread_notifications,
            active_sessions: db_metrics.active_sessions,
            mail_queue: db_metrics.mail_queue,
        },
        traffic,
        alerts,
        thresholds,
    })
}

/// 立即执行一次状态采样并把命中的预警写入站内通知与邮件提醒队列（同 key 24h 邮件去重）。
pub async fn check_and_notify(
    db: &Db,
    storage: &MediaStorage,
    traffic: &TrafficTelemetry,
    started_at: DateTime<FixedOffset>,
    events: &AdminEventBus,
) -> Result<SystemAlertCheckResult, ServiceError> {
    let status = snapshot(db, storage, traffic, started_at).await?;
    let mut emails_queued = 0_usize;

    for alert in &status.alerts {
        match notifications::upsert_system_alert(
            db,
            alert.key,
            &alert.title,
            &alert.message,
            Some(alert.action_hash),
        )
        .await
        {
            Ok(queued) => {
                if queued {
                    emails_queued += 1;
                }
            }
            Err(error) => {
                tracing::warn!(alert_key = alert.key, %error, "failed to persist system alert");
            }
        }
    }

    if let Some(first) = status.alerts.first() {
        events.publish(AdminEvent::system_alert(first.title.clone()));
    }

    Ok(SystemAlertCheckResult {
        triggered_alerts: status.alerts.len(),
        emails_queued,
        status,
    })
}

/// 启动后台低频巡检任务（启动 1 分钟后首检，之后每 15 分钟巡检一次）。
pub fn spawn_background_monitor(
    db: Db,
    storage: MediaStorage,
    traffic: TrafficTelemetry,
    started_at: DateTime<FixedOffset>,
    events: AdminEventBus,
) {
    tokio::spawn(async move {
        tokio::time::sleep(MONITOR_INITIAL_DELAY).await;
        let mut interval = tokio::time::interval(MONITOR_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            if let Err(error) = check_and_notify(&db, &storage, &traffic, started_at, &events).await
            {
                tracing::warn!(%error, "background system alert monitor failed");
            }
        }
    });
}

#[allow(clippy::too_many_arguments)]
fn evaluate_alerts(
    now: DateTime<FixedOffset>,
    host: &HostMetrics,
    app: &AppProcessMetrics,
    media_disk: Option<&DiskUsage>,
    processes: &[ServiceProcessInfo],
    db: &DatabaseMetrics,
    traffic: &TrafficSnapshot,
    thresholds: &AlertThresholdsDto,
    mail_on: bool,
) -> Vec<SystemAlertDto> {
    let mut alerts = Vec::new();

    // 1) 磁盘分区占用（0 表示关闭）
    if thresholds.disk_warn_percent > 0 {
        if let Some(disk) = media_disk.filter(|d| d.total_bytes > 0) {
            let warn_pct = f64::from(thresholds.disk_warn_percent);
            let crit_pct = (warn_pct + 10.0).min(98.0);
            if disk.used_percent >= crit_pct || disk.available_bytes < ALERT_DISK_CRIT_AVAIL_BYTES {
                alerts.push(SystemAlertDto {
                    key: "disk",
                    severity: "critical",
                    title: format!("存储空间严重不足（已用 {:.1}%）", disk.used_percent),
                    message: format!(
                        "媒体所在分区 {} 仅剩 {}（共 {}），请尽快清理未使用媒体或待审评论图片并扩容磁盘。",
                        disk.mount_point,
                        human_bytes(disk.available_bytes),
                        human_bytes(disk.total_bytes),
                    ),
                    metric: format!(
                        "{:.1}% · 剩 {}",
                        disk.used_percent,
                        human_bytes(disk.available_bytes)
                    ),
                    action_hash: "#/media",
                });
            } else if disk.used_percent >= warn_pct
                || disk.available_bytes < ALERT_DISK_WARN_AVAIL_BYTES
            {
                alerts.push(SystemAlertDto {
                    key: "disk",
                    severity: "warn",
                    title: format!("存储空间偏紧（已用 {:.1}%）", disk.used_percent),
                    message: format!(
                        "媒体所在分区 {} 当前剩余 {}（共 {}），已达预警线 {}%。",
                        disk.mount_point,
                        human_bytes(disk.available_bytes),
                        human_bytes(disk.total_bytes),
                        thresholds.disk_warn_percent,
                    ),
                    metric: format!(
                        "{:.1}% · 剩 {}",
                        disk.used_percent,
                        human_bytes(disk.available_bytes)
                    ),
                    action_hash: "#/media",
                });
            }
        }
    }

    // 2) 宿主机整机内存（0 表示关闭）
    if thresholds.mem_warn_percent > 0 && host.mem_total_bytes > 0 {
        let warn_pct = f64::from(thresholds.mem_warn_percent);
        let crit_pct = (warn_pct + 10.0).min(98.0);
        if host.mem_used_percent >= crit_pct {
            alerts.push(SystemAlertDto {
                key: "memory",
                severity: "critical",
                title: format!("服务器内存吃紧（已用 {:.1}%）", host.mem_used_percent),
                message: format!(
                    "宿主机可用内存仅剩 {}（总内存 {}），请前往运行状态页排查高内存进程。",
                    human_bytes(host.mem_available_bytes),
                    human_bytes(host.mem_total_bytes),
                ),
                metric: format!(
                    "{:.1}% · 剩 {}",
                    host.mem_used_percent,
                    human_bytes(host.mem_available_bytes)
                ),
                action_hash: "#/status",
            });
        } else if host.mem_used_percent >= warn_pct {
            alerts.push(SystemAlertDto {
                key: "memory",
                severity: "warn",
                title: format!("服务器内存偏高（已用 {:.1}%）", host.mem_used_percent),
                message: format!(
                    "宿主机当前可用内存 {}（总内存 {}），已达预警线 {}%。",
                    human_bytes(host.mem_available_bytes),
                    human_bytes(host.mem_total_bytes),
                    thresholds.mem_warn_percent,
                ),
                metric: format!(
                    "{:.1}% · 剩 {}",
                    host.mem_used_percent,
                    human_bytes(host.mem_available_bytes)
                ),
                action_hash: "#/status",
            });
        }
    }

    // 3) Web 主进程内存 RSS（0 表示关闭）
    if thresholds.app_rss_warn_mb > 0 {
        let warn_bytes = (thresholds.app_rss_warn_mb as u64).saturating_mul(1024 * 1024);
        let crit_bytes = warn_bytes.saturating_mul(3) / 2;
        if app.rss_bytes >= warn_bytes {
            let critical = app.rss_bytes >= crit_bytes;
            alerts.push(SystemAlertDto {
                key: "app_memory",
                severity: if critical { "critical" } else { "warn" },
                title: format!("Web 主进程内存偏高（{}）", human_bytes(app.rss_bytes)),
                message: format!(
                    "yukilog-server 当前常驻内存 {}（峰值 {}），超过设定预警线 {} MB，建议留意是否存在缓存堆积或内存增长。",
                    human_bytes(app.rss_bytes),
                    human_bytes(app.peak_rss_bytes),
                    thresholds.app_rss_warn_mb,
                ),
                metric: format!("{} / 阈值 {} MB", human_bytes(app.rss_bytes), thresholds.app_rss_warn_mb),
                action_hash: "#/status",
            });
        }
    }

    // 4) 待审核评论图片积压（张数 / MB 各自 0 表示关闭）
    let cm = &db.comment_media;
    let cm_count_hit = thresholds.pending_cm_images_warn > 0
        && cm.pending_count >= i64::from(thresholds.pending_cm_images_warn);
    let cm_bytes_hit = thresholds.pending_cm_mb_warn > 0
        && cm.pending_bytes >= i64::from(thresholds.pending_cm_mb_warn) * 1024 * 1024;
    if cm_count_hit || cm_bytes_hit {
        alerts.push(SystemAlertDto {
            key: "pending_comment_media",
            severity: "warn",
            title: format!("待审核评论图片积压（{} 张）", cm.pending_count),
            message: format!(
                "当前有 {} 张待审核评论图片（占用 {}，涉及 {} 条待审评论），请抽空前往评论页审核或清理垃圾图。",
                cm.pending_count,
                human_bytes(cm.pending_bytes.max(0) as u64),
                db.pending_comments,
            ),
            metric: format!(
                "{} 张 · {}",
                cm.pending_count,
                human_bytes(cm.pending_bytes.max(0) as u64)
            ),
            action_hash: "#/comments",
        });
    }

    // 5) 近 15 分钟接口限流拦截激增（疑似被刷接口或恶意爬虫）
    if thresholds.rate_limit_15m_warn > 0
        && traffic.status_429 >= thresholds.rate_limit_15m_warn as u64
    {
        let critical = traffic.status_429 >= (thresholds.rate_limit_15m_warn as u64).saturating_mul(3);
        alerts.push(SystemAlertDto {
            key: "rate_limit_spike",
            severity: if critical { "critical" } else { "warn" },
            title: format!("近 15 分钟接口触发 {} 次限流拦截", traffic.status_429),
            message: format!(
                "近 15 分钟共收到 {} 次动态请求（峰值 {} 次/分），其中 429 拦截 {} 次（评论 {} / 搜索与列表 {} / 登录 {} / 其他 {}），疑似被刷接口或高并发爬虫访问，建议检查 Nginx 日志。",
                traffic.total_requests,
                traffic.peak_rpm,
                traffic.status_429,
                traffic.rate_limits.comment,
                traffic.rate_limits.search_read,
                traffic.rate_limits.login,
                traffic.rate_limits.other,
            ),
            metric: format!("429 ×{} / 15m", traffic.status_429),
            action_hash: "#/status",
        });
    }

    // 6) 近 15 分钟后台登录连续失败（疑似撞库/爆破）
    if thresholds.login_fail_15m_warn > 0
        && traffic.login_failures >= thresholds.login_fail_15m_warn as u64
    {
        let critical =
            traffic.login_failures >= (thresholds.login_fail_15m_warn as u64).saturating_mul(2);
        alerts.push(SystemAlertDto {
            key: "login_bruteforce",
            severity: if critical { "critical" } else { "warn" },
            title: format!("后台登录异常试探（15 分钟失败 {} 次）", traffic.login_failures),
            message: format!(
                "近 15 分钟检测到 {} 次后台管理员登录失败（触发登录限流 {} 次），如非本人操作请留意来源 IP 与密码强度。",
                traffic.login_failures, traffic.rate_limits.login,
            ),
            metric: format!("失败 {} 次 / 15m", traffic.login_failures),
            action_hash: "#/status",
        });
    }

    // 7) 近 15 分钟服务端 5xx 报错
    if thresholds.server_5xx_15m_warn > 0
        && traffic.status_5xx >= thresholds.server_5xx_15m_warn as u64
    {
        let critical =
            traffic.status_5xx >= (thresholds.server_5xx_15m_warn as u64).saturating_mul(3);
        alerts.push(SystemAlertDto {
            key: "server_5xx",
            severity: if critical { "critical" } else { "warn" },
            title: format!("服务端连续出现 5xx 报错（15 分钟 {} 次）", traffic.status_5xx),
            message: format!(
                "近 15 分钟业务接口返回了 {} 次 5xx 服务端错误（总请求 {} 次），请及时查看 journalctl -u yukilog-server 日志排查故障。",
                traffic.status_5xx, traffic.total_requests,
            ),
            metric: format!("5xx ×{} / 15m", traffic.status_5xx),
            action_hash: "#/status",
        });
    }

    // 8) 固定体检：邮件投递失败 / 滞留
    let mq = &db.mail_queue;
    let total_failed = mq.failed_permanent + mq.admin_mail_failed;
    let stale_pending = mq
        .oldest_pending_at
        .is_some_and(|oldest| (now - oldest).num_seconds() >= ALERT_MAIL_STALE_SECS);
    if total_failed > 0 || (mail_on && stale_pending) {
        alerts.push(SystemAlertDto {
            key: "mail_queue",
            severity: "warn",
            title: if total_failed > 0 {
                format!("邮件投递存在失败记录（{total_failed} 封）")
            } else {
                format!("邮件队列积压（{} 封待发超时）", mq.pending)
            },
            message: format!(
                "订阅邮件待发 {} / 失败 {}，管理提醒邮件待发 {} / 失败 {}，请检查 yukilog-mailer 进程与 SMTP 配置。",
                mq.pending, mq.failed_permanent, mq.admin_mail_pending, mq.admin_mail_failed,
            ),
            metric: format!("待发 {} · 失败 {}", mq.pending + mq.admin_mail_pending, total_failed),
            action_hash: "#/subscriptions",
        });
    }

    // 9) 固定体检：开启发信但 yukilog-mailer 离线且有积压
    if mail_on {
        let mailer = processes.iter().find(|p| p.key == "yukilog-mailer");
        if let Some(mailer) = mailer {
            if !mailer.running
                && !mailer.visibility_limited
                && (mq.pending > 0 || mq.admin_mail_pending > 0)
            {
                alerts.push(SystemAlertDto {
                    key: "mailer_offline",
                    severity: "warn",
                    title: "邮件发送进程 yukilog-mailer 未运行".to_owned(),
                    message: "系统已开启邮件投递且队列中存在待发邮件，但未检测到 yukilog-mailer 进程，请检查 systemd 服务状态。".to_owned(),
                    metric: "离线".to_owned(),
                    action_hash: "#/status",
                });
            }
        }
    }

    alerts
}

fn human_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.1} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_configurable_thresholds_and_respects_zero_disable() {
        let now = Utc::now().fixed_offset();
        let host = HostMetrics {
            hostname: "vps".to_owned(),
            kernel: "6.8".to_owned(),
            cpu_cores: 2,
            load_1m: 0.4,
            load_5m: 0.3,
            load_15m: 0.2,
            uptime_secs: 3600,
            mem_total_bytes: 2 * 1024 * 1024 * 1024,
            mem_available_bytes: 150 * 1024 * 1024,
            mem_used_bytes: 1898 * 1024 * 1024,
            mem_used_percent: 92.7,
            swap_total_bytes: 0,
            swap_used_bytes: 0,
        };
        let app = AppProcessMetrics {
            pid: 1,
            uptime_secs: 600,
            rss_bytes: 420 * 1024 * 1024,
            peak_rss_bytes: 450 * 1024 * 1024,
            threads: 8,
            open_fds: 32,
            version: "0.1.0",
        };
        let disk = DiskUsage {
            mount_point: "/".to_owned(),
            filesystem: "/dev/vda1".to_owned(),
            total_bytes: 40 * 1024 * 1024 * 1024,
            used_bytes: 34 * 1024 * 1024 * 1024,
            available_bytes: 6 * 1024 * 1024 * 1024,
            used_percent: 85.0,
        };
        let mut db = DatabaseMetrics::default();
        db.comment_media.pending_count = 60;
        db.comment_media.pending_bytes = 42 * 1024 * 1024;
        db.pending_comments = 25;

        let traffic = TrafficSnapshot {
            window_minutes: 15,
            total_requests: 500,
            peak_rpm: 120,
            status_429: 45,
            status_5xx: 6,
            login_failures: 8,
            rate_limits: Default::default(),
        };

        let defaults = AlertThresholdsDto::default();
        let alerts = evaluate_alerts(now, &host, &app, Some(&disk), &[], &db, &traffic, &defaults, false);
        assert_eq!(alerts.len(), 7);
        assert!(alerts.iter().any(|a| a.key == "disk" && a.severity == "warn"));
        assert!(alerts.iter().any(|a| a.key == "memory" && a.severity == "critical"));
        assert!(alerts.iter().any(|a| a.key == "app_memory" && a.severity == "warn"));
        assert!(alerts.iter().any(|a| a.key == "pending_comment_media"));
        assert!(alerts.iter().any(|a| a.key == "rate_limit_spike"));
        assert!(alerts.iter().any(|a| a.key == "login_bruteforce"));
        assert!(alerts.iter().any(|a| a.key == "server_5xx"));

        // 全部设为 0 时，所有可配告警均关闭
        let disabled = AlertThresholdsDto {
            mem_warn_percent: 0,
            app_rss_warn_mb: 0,
            disk_warn_percent: 0,
            pending_cm_images_warn: 0,
            pending_cm_mb_warn: 0,
            rate_limit_15m_warn: 0,
            login_fail_15m_warn: 0,
            server_5xx_15m_warn: 0,
        };
        let none = evaluate_alerts(now, &host, &app, Some(&disk), &[], &db, &traffic, &disabled, false);
        assert!(none.is_empty());
    }
}
