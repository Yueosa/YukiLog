use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "dynamic_likes")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub dynamic_id: Uuid,
    #[sea_orm(primary_key, auto_increment = false)]
    pub visitor_token_hash: Vec<u8>,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
