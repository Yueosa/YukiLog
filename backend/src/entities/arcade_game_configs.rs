use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "arcade_game_configs")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub game: String,
    pub enabled: bool,
    pub sort_order: i32,
    pub guide_source: String,
    pub guide_html: String,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
