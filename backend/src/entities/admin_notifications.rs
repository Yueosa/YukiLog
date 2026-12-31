use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "admin_notifications")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub account_id: Uuid,
    pub kind: String,
    pub article_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub title: String,
    pub message: String,
    pub target_url: String,
    pub aggregation_key: Option<String>,
    pub event_count: i32,
    pub read_at: Option<DateTimeWithTimeZone>,
    pub email_status: String,
    pub email_due_at: Option<DateTimeWithTimeZone>,
    pub email_attempt_count: i16,
    pub email_locked_at: Option<DateTimeWithTimeZone>,
    pub email_claim_token: Option<Uuid>,
    pub frozen_subject: Option<String>,
    pub frozen_html: Option<String>,
    pub frozen_text: Option<String>,
    pub email_last_error: Option<String>,
    pub emailed_event_count: i32,
    pub email_sent_at: Option<DateTimeWithTimeZone>,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
