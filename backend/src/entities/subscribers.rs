use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "subscribers")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub email: String,
    pub subscribe_articles: bool,
    pub subscribe_dynamics: bool,
    pub subscribe_series: bool,
    pub pending_subscribe_articles: Option<bool>,
    pub pending_subscribe_dynamics: Option<bool>,
    pub pending_subscribe_series: Option<bool>,
    pub status: String,
    pub token_nonce: Vec<u8>,
    pub confirmation_sent_at: Option<DateTimeWithTimeZone>,
    pub confirmed_at: Option<DateTimeWithTimeZone>,
    pub unsubscribed_at: Option<DateTimeWithTimeZone>,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
