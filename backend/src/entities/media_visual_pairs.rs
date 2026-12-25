use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "media_visual_pairs")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub media_a_id: Uuid,
    #[sea_orm(primary_key, auto_increment = false)]
    pub media_b_id: Uuid,
    pub decision: Option<String>,
    pub refined_is_match: Option<bool>,
    pub refined_similarity: Option<i16>,
    pub refine_level: i16,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
