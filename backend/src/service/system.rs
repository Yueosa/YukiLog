//! 系统运行状态聚合、存储占用观测、相关进程体检与后台预警巡检服务（零 HTTP 依赖）。

use std::time::{Duration, Instant};

use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::DatabaseConnection;
use serde::Serialize;

use crate::{
    error::AppError,
    ops::{
        events::{AdminEvent, AdminEventBus},
        media::MediaStorage,
        system::{
            AppProcessMetrics, DirUsage, DiskUsage, HostMetrics, ServiceProcessInfo,
            collect_system_metrics,
        },
    },
    repo::{
        self,
        system::{CommentMediaStats, DatabaseMetrics, MailQueueStats},
    },
    service::{notifications, subscriptions::mail_enabled},
};

const ALERT_DISK_WARN_PCT: f64 = 80.0;
const ALERT_DISK_CRIT_PCT: f64 = 90.0;
const ALERT_DISK_WARN_AVAIL_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const ALERT_DISK_CRIT_AVAIL_BYTES: u64 = 1024 * 1024 * 1024;
const ALERT_MEM_WARN_PCT: f64 = 82.0;
const ALERT_MEM_CRIT_PCT: f64 = 90.0;
const ALERT_PENDING_CM_MEDIA_COUNT: i64 = 50;
const ALERT_PENDING_CM_MEDIA_BYTES: i64 = 30 * 1024 * 1024;
const ALERT_MAIL_STALE_SECS: i64 = 30 * 60;
const MONITOR_INITIAL_DELAY: Duration = Duration::from_secs(60);
const MONITOR_INTERVAL: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Debug, Serialize)]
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

#[derive(Clone, Debug, Serialize)]
pub struct RuntimeWorkloadDto {
    pub db_latency_ms: u64,
    pub mail_enabled: bool,
    pub pending_comments: i64,
    pub total_comments: i64,
    pub unread_notifications: i64,
    pub active_sessions: i64,
    pub mail_queue: MailQueueStats,
}

#[derive(Clone, Debug, Serialize)]
pub struct SystemAlertDto {
    pub key: &'static str,
    pub severity: &'static str,
    pub title: String,
    pub message: String,
    pub metric: String,
    pub action_hash: &'static str,
}

#[derive(Clone, Debug, Serialize)]
pub struct AlertThresholdsDto {
    pub disk_warn_percent: f64,
    pub disk_crit_percent: f64,
    pub mem_warn_percent: f64,
    pub mem_crit_percent: f64,
    pub pending_comment_images_warn: i64,
    pub pending_comment_bytes_warn: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct SystemStatusDto {
    pub collected_at: DateTime<FixedOffset>,
    pub overall_health: &'static str,
    pub host: HostMetrics,
    pub app: AppProcessMetrics,
    pub processes: Vec<ServiceProcessInfo>,
    pub storage: StorageBreakdownDto,
    pub workload: RuntimeWorkloadDto,
    pub alerts: Vec<SystemAlertDto>,
    pub thresholds: AlertThresholdsDto,
}

#[derive(Clone, Debug, Serialize)]
pub struct SystemAlertCheckResult {
    pub status: SystemStatusDto,
    pub triggered_alerts: usize,
    pub emails_queued: usize,
}

pub async fn snapshot(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    started_at: DateTime<FixedOffset>,
) -> Result<SystemStatusDto, AppError> {
    let now = Utc::now().fixed_offset();
    let app_uptime_secs = (now - started_at).num_seconds().max(0) as u64;

    let db_timer = Instant::now();
    let (os_raw, db_metrics) = tokio::join!(
        collect_system_metrics(
            storage.public_dir().to_owned(),
            storage.staging_dir().to_owned(),
            app_uptime_secs,
        ),
        repo::system::fetch_database_metrics(db),
    );
    let db_latency_ms = db_timer.elapsed().as_millis() as u64;
    let db_metrics = db_metrics?;

    let mail_on = mail_enabled();
    let alerts = evaluate_alerts(
        now,
        &os_raw.host,
        os_raw.media_disk.as_ref(),
        &os_raw.processes,
        &db_metrics,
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
            pending_comments: db_metrics.pending_comments,
            total_comments: db_metrics.total_comments,
            unread_notifications: db_metrics.unread_notifications,
            active_sessions: db_metrics.active_sessions,
            mail_queue: db_metrics.mail_queue,
        },
        alerts,
        thresholds: AlertThresholdsDto {
            disk_warn_percent: ALERT_DISK_WARN_PCT,
            disk_crit_percent: ALERT_DISK_CRIT_PCT,
            mem_warn_percent: ALERT_MEM_WARN_PCT,
            mem_crit_percent: ALERT_MEM_CRIT_PCT,
            pending_comment_images_warn: ALERT_PENDING_CM_MEDIA_COUNT,
            pending_comment_bytes_warn: ALERT_PENDING_CM_MEDIA_BYTES,
        },
    })
}

/// 立即执行一次状态采样并把命中的预警写入站内通知与邮件提醒队列（同 key 24h 邮件去重）。
pub async fn check_and_notify(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    started_at: DateTime<FixedOffset>,
    events: &AdminEventBus,
) -> Result<SystemAlertCheckResult, AppError> {
    let status = snapshot(db, storage, started_at).await?;
    let mut emails_queued = 0_usize;

    for alert in &status.alerts {
        match notifications::upsert_system_alert(db, alert.key, &alert.title, &alert.message).await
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
    db: DatabaseConnection,
    storage: MediaStorage,
    started_at: DateTime<FixedOffset>,
    events: AdminEventBus,
) {
    tokio::spawn(async move {
        tokio::time::sleep(MONITOR_INITIAL_DELAY).await;
        let mut interval = tokio::time::interval(MONITOR_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            if let Err(error) = check_and_notify(&db, &storage, started_at, &events).await {
                tracing::warn!(%error, "background system alert monitor failed");
            }
        }
    });
}

fn evaluate_alerts(
    now: DateTime<FixedOffset>,
    host: &HostMetrics,
    media_disk: Option<&DiskUsage>,
    processes: &[ServiceProcessInfo],
    db: &DatabaseMetrics,
    mail_on: bool,
) -> Vec<SystemAlertDto> {
    let mut alerts = Vec::new();

    if let Some(disk) = media_disk {
        if disk.total_bytes > 0 {
            if disk.used_percent >= ALERT_DISK_CRIT_PCT
                || disk.available_bytes < ALERT_DISK_CRIT_AVAIL_BYTES
            {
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
                    metric: format!("{:.1}% · 剩 {}", disk.used_percent, human_bytes(disk.available_bytes)),
                    action_hash: "#/media",
                });
            } else if disk.used_percent >= ALERT_DISK_WARN_PCT
                || disk.available_bytes < ALERT_DISK_WARN_AVAIL_BYTES
            {
                alerts.push(SystemAlertDto {
                    key: "disk",
                    severity: "warn",
                    title: format!("存储空间偏紧（已用 {:.1}%）", disk.used_percent),
                    message: format!(
                        "媒体所在分区 {} 当前剩余 {}（共 {}），建议关注媒体库与备份占用。",
                        disk.mount_point,
                        human_bytes(disk.available_bytes),
                        human_bytes(disk.total_bytes),
                    ),
                    metric: format!("{:.1}% · 剩 {}", disk.used_percent, human_bytes(disk.available_bytes)),
                    action_hash: "#/media",
                });
            }
        }
    }

    if host.mem_total_bytes > 0 {
        if host.mem_used_percent >= ALERT_MEM_CRIT_PCT {
            alerts.push(SystemAlertDto {
                key: "memory",
                severity: "critical",
                title: format!("服务器内存吃紧（已用 {:.1}%）", host.mem_used_percent),
                message: format!(
                    "宿主机可用内存仅剩 {}（总内存 {}），请前往运行状态页排查高内存进程。",
                    human_bytes(host.mem_available_bytes),
                    human_bytes(host.mem_total_bytes),
                ),
                metric: format!("{:.1}% · 剩 {}", host.mem_used_percent, human_bytes(host.mem_available_bytes)),
                action_hash: "#/status",
            });
        } else if host.mem_used_percent >= ALERT_MEM_WARN_PCT {
            alerts.push(SystemAlertDto {
                key: "memory",
                severity: "warn",
                title: format!("服务器内存偏高（已用 {:.1}%）", host.mem_used_percent),
                message: format!(
                    "宿主机当前可用内存 {}（总内存 {}），建议留意数据库与服务内存占用。",
                    human_bytes(host.mem_available_bytes),
                    human_bytes(host.mem_total_bytes),
                ),
                metric: format!("{:.1}% · 剩 {}", host.mem_used_percent, human_bytes(host.mem_available_bytes)),
                action_hash: "#/status",
            });
        }
    }

    let cm = &db.comment_media;
    if cm.pending_count >= ALERT_PENDING_CM_MEDIA_COUNT
        || cm.pending_bytes >= ALERT_PENDING_CM_MEDIA_BYTES
    {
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
            metric: format!("{} 张 · {}", cm.pending_count, human_bytes(cm.pending_bytes.max(0) as u64)),
            action_hash: "#/comments",
        });
    }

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

    if mail_on {
        let mailer = processes.iter().find(|p| p.key == "yukilog-mailer");
        if let Some(mailer) = mailer {
            if !mailer.running && !mailer.visibility_limited && (mq.pending > 0 || mq.admin_mail_pending > 0) {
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
    fn evaluates_disk_memory_and_pending_comment_media_alerts() {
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

        let alerts = evaluate_alerts(now, &host, Some(&disk), &[], &db, false);
        assert_eq!(alerts.len(), 3);
        assert!(alerts.iter().any(|a| a.key == "disk" && a.severity == "warn"));
        assert!(alerts.iter().any(|a| a.key == "memory" && a.severity == "critical"));
        assert!(alerts.iter().any(|a| a.key == "pending_comment_media" && a.severity == "warn"));
    }
}
