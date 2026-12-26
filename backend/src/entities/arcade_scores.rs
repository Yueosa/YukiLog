use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "arcade_scores")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub game: String,
    pub variant: String,
    pub nickname: String,
    pub score: i32,
    pub duration_ms: Option<i32>,
    #[sea_orm(column_type = "JsonBinary")]
    pub meta: Json,
    pub max_tile: Option<i32>,
    pub moves: Option<i32>,
    pub board_size: Option<i16>,
    pub ip_hash: String,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
