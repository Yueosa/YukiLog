//! 系统运行状态、预警阈值与健康探针 HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use crate::{
    ops::{
        system::{AppProcessMetrics, DirUsage, DiskUsage, HostMetrics, ServiceProcessInfo},
        traffic::TrafficSnapshot,
    },
    service::system::{
        AlertThresholdsDto as ServiceAlertThresholds, CommentMediaStats, MailQueueStats,
        RuntimeWorkloadDto, StorageBreakdownDto, SystemAlertCheckResult, SystemAlertDto,
        SystemStatusDto,
    },
};

#[derive(Debug, Serialize)]
pub struct LiveResponse {
    pub service: &'static str,
    pub status: &'static str,
}

#[derive(Debug, Serialize)]
pub struct ReadyResponse {
    pub service: &'static str,
    pub status: &'static str,
    pub database: &'static str,
}

#[derive(Clone, Debug, Serialize)]
pub struct CommentMediaStatsResponse {
    pub total_count: i64,
    pub total_bytes: i64,
    pub pending_count: i64,
    pub pending_bytes: i64,
    pub visible_count: i64,
    pub visible_bytes: i64,
    pub hidden_count: i64,
    pub hidden_bytes: i64,
}

impl From<CommentMediaStats> for CommentMediaStatsResponse {
    fn from(stats: CommentMediaStats) -> Self {
        Self {
            total_count: stats.total_count,
            total_bytes: stats.total_bytes,
            pending_count: stats.pending_count,
            pending_bytes: stats.pending_bytes,
            visible_count: stats.visible_count,
            visible_bytes: stats.visible_bytes,
            hidden_count: stats.hidden_count,
            hidden_bytes: stats.hidden_bytes,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct MailQueueStatsResponse {
    pub pending: i64,
    pub sending: i64,
    pub failed_permanent: i64,
    pub sent_last_24h: i64,
    pub last_sent_at: Option<DateTime<FixedOffset>>,
    pub oldest_pending_at: Option<DateTime<FixedOffset>>,
    pub admin_mail_pending: i64,
    pub admin_mail_failed: i64,
}

impl From<MailQueueStats> for MailQueueStatsResponse {
    fn from(stats: MailQueueStats) -> Self {
        Self {
            pending: stats.pending,
            sending: stats.sending,
            failed_permanent: stats.failed_permanent,
            sent_last_24h: stats.sent_last_24h,
            last_sent_at: stats.last_sent_at,
            oldest_pending_at: stats.oldest_pending_at,
            admin_mail_pending: stats.admin_mail_pending,
            admin_mail_failed: stats.admin_mail_failed,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct StorageBreakdownResponse {
    pub database_bytes: i64,
    pub media_library_count: i64,
    pub media_library_original_bytes: i64,
    pub media_library_disk: DirUsage,
    pub comment_media_disk: DirUsage,
    pub comment_media: CommentMediaStatsResponse,
    pub staging_dir: DirUsage,
    pub media_disk: Option<DiskUsage>,
    pub root_disk: Option<DiskUsage>,
}

impl From<StorageBreakdownDto> for StorageBreakdownResponse {
    fn from(dto: StorageBreakdownDto) -> Self {
        Self {
            database_bytes: dto.database_bytes,
            media_library_count: dto.media_library_count,
            media_library_original_bytes: dto.media_library_original_bytes,
            media_library_disk: dto.media_library_disk,
            comment_media_disk: dto.comment_media_disk,
            comment_media: dto.comment_media.into(),
            staging_dir: dto.staging_dir,
            media_disk: dto.media_disk,
            root_disk: dto.root_disk,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct RuntimeWorkloadResponse {
    pub db_latency_ms: u64,
    pub mail_enabled: bool,
    pub alert_mail_configured: bool,
    pub pending_comments: i64,
    pub total_comments: i64,
    pub unread_notifications: i64,
    pub active_sessions: i64,
    pub mail_queue: MailQueueStatsResponse,
}

impl From<RuntimeWorkloadDto> for RuntimeWorkloadResponse {
    fn from(dto: RuntimeWorkloadDto) -> Self {
        Self {
            db_latency_ms: dto.db_latency_ms,
            mail_enabled: dto.mail_enabled,
            alert_mail_configured: dto.alert_mail_configured,
            pending_comments: dto.pending_comments,
            total_comments: dto.total_comments,
            unread_notifications: dto.unread_notifications,
            active_sessions: dto.active_sessions,
            mail_queue: dto.mail_queue.into(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct SystemAlertResponse {
    pub key: &'static str,
    pub severity: &'static str,
    pub title: String,
    pub message: String,
    pub metric: String,
    pub action_hash: &'static str,
}

impl From<SystemAlertDto> for SystemAlertResponse {
    fn from(dto: SystemAlertDto) -> Self {
        Self {
            key: dto.key,
            severity: dto.severity,
            title: dto.title,
            message: dto.message,
            metric: dto.metric,
            action_hash: dto.action_hash,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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

impl From<ServiceAlertThresholds> for AlertThresholdsDto {
    fn from(dto: ServiceAlertThresholds) -> Self {
        Self {
            mem_warn_percent: dto.mem_warn_percent,
            app_rss_warn_mb: dto.app_rss_warn_mb,
            disk_warn_percent: dto.disk_warn_percent,
            pending_cm_images_warn: dto.pending_cm_images_warn,
            pending_cm_mb_warn: dto.pending_cm_mb_warn,
            rate_limit_15m_warn: dto.rate_limit_15m_warn,
            login_fail_15m_warn: dto.login_fail_15m_warn,
            server_5xx_15m_warn: dto.server_5xx_15m_warn,
        }
    }
}

impl From<AlertThresholdsDto> for ServiceAlertThresholds {
    fn from(dto: AlertThresholdsDto) -> Self {
        Self {
            mem_warn_percent: dto.mem_warn_percent,
            app_rss_warn_mb: dto.app_rss_warn_mb,
            disk_warn_percent: dto.disk_warn_percent,
            pending_cm_images_warn: dto.pending_cm_images_warn,
            pending_cm_mb_warn: dto.pending_cm_mb_warn,
            rate_limit_15m_warn: dto.rate_limit_15m_warn,
            login_fail_15m_warn: dto.login_fail_15m_warn,
            server_5xx_15m_warn: dto.server_5xx_15m_warn,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct SystemStatusResponse {
    pub collected_at: DateTime<FixedOffset>,
    pub overall_health: &'static str,
    pub host: HostMetrics,
    pub app: AppProcessMetrics,
    pub processes: Vec<ServiceProcessInfo>,
    pub storage: StorageBreakdownResponse,
    pub workload: RuntimeWorkloadResponse,
    pub traffic: TrafficSnapshot,
    pub alerts: Vec<SystemAlertResponse>,
    pub thresholds: AlertThresholdsDto,
}

impl From<SystemStatusDto> for SystemStatusResponse {
    fn from(dto: SystemStatusDto) -> Self {
        Self {
            collected_at: dto.collected_at,
            overall_health: dto.overall_health,
            host: dto.host,
            app: dto.app,
            processes: dto.processes,
            storage: dto.storage.into(),
            workload: dto.workload.into(),
            traffic: dto.traffic,
            alerts: dto
                .alerts
                .into_iter()
                .map(SystemAlertResponse::from)
                .collect(),
            thresholds: dto.thresholds.into(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct SystemAlertCheckResponse {
    pub status: SystemStatusResponse,
    pub triggered_alerts: usize,
    pub emails_queued: usize,
}

impl From<SystemAlertCheckResult> for SystemAlertCheckResponse {
    fn from(res: SystemAlertCheckResult) -> Self {
        Self {
            status: res.status.into(),
            triggered_alerts: res.triggered_alerts,
            emails_queued: res.emails_queued,
        }
    }
}
