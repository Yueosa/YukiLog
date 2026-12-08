use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "articles")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub category_id: Uuid,
    pub cover_media_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub title: String,
    pub slug: String,
    pub summary: Option<String>,
    pub body_markdown: String,
    pub status: String,
    pub allow_comments: bool,
    pub published_at: Option<DateTimeWithTimeZone>,
    pub featured_at: Option<DateTimeWithTimeZone>,
    pub series_order: Option<i32>,
    pub series_title: Option<String>,
    pub chapter_id: Option<Uuid>,
    pub section_number: Option<i32>,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(has_one = "super::article_metrics::Entity")]
    ArticleMetrics,
}

impl Related<super::article_metrics::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::ArticleMetrics.def()
    }
}

impl ActiveModelBehavior for ActiveModel {}
