use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "system_alert_thresholds")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub singleton: bool,
    pub mem_warn_percent: i16,
    pub app_rss_warn_mb: i32,
    pub disk_warn_percent: i16,
    pub pending_cm_images_warn: i32,
    pub pending_cm_mb_warn: i32,
    pub rate_limit_15m_warn: i32,
    pub login_fail_15m_warn: i32,
    pub server_5xx_15m_warn: i32,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
