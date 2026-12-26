use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "email_deliveries")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    /// 订阅者收件人（comment_reply 类型为 NULL，走 recipient_email）
    pub subscriber_id: Option<Uuid>,
    pub kind: String,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub dispatch_id: Option<Uuid>,
    /// comment_reply：被回复的评论（内容在投递时加载）
    pub comment_id: Option<Uuid>,
    /// comment_reply：非订阅者收件人邮箱
    pub recipient_email: Option<String>,
    pub status: String,
    pub attempt_count: i16,
    pub next_attempt_at: DateTimeWithTimeZone,
    pub locked_at: Option<DateTimeWithTimeZone>,
    pub last_error: Option<String>,
    pub created_at: DateTimeWithTimeZone,
    pub sent_at: Option<DateTimeWithTimeZone>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
