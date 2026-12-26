use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "dispatch_events")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub channel: String,
    pub action: String,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub target_title: Option<String>,
    pub update_note: Option<String>,
    pub status: String,
    pub scheduled_at: DateTimeWithTimeZone,
    pub max_scheduled_at: DateTimeWithTimeZone,
    pub dispatched_at: Option<DateTimeWithTimeZone>,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
