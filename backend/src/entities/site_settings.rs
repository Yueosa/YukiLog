use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "site_settings")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub singleton: bool,
    pub site_title: String,
    pub site_description: Option<String>,
    pub owner_name: String,
    pub avatar_media_id: Option<Uuid>,
    pub avatar_external_url: Option<String>,
    pub masthead_media_id: Option<Uuid>,
    pub hero_background_media_ids: Json,
    pub hero_title: String,
    pub hero_title_accent: String,
    pub hero_quote: Option<String>,
    pub social_links: Json,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
