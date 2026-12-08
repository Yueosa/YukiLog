use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "dynamic_media")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub dynamic_id: Uuid,
    #[sea_orm(primary_key, auto_increment = false)]
    pub media_id: Uuid,
    pub position: i16,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::dynamics::Entity",
        from = "Column::DynamicId",
        to = "super::dynamics::Column::Id"
    )]
    Dynamics,
    #[sea_orm(
        belongs_to = "super::media_assets::Entity",
        from = "Column::MediaId",
        to = "super::media_assets::Column::Id"
    )]
    MediaAssets,
}

impl Related<super::dynamics::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::Dynamics.def()
    }
}

impl Related<super::media_assets::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::MediaAssets.def()
    }
}

impl ActiveModelBehavior for ActiveModel {}
