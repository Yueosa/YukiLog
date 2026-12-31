use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, Condition, ConnectionTrait,
    DatabaseBackend, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Set,
    Statement,
    prelude::{DateTimeWithTimeZone, Expr, Uuid},
    sea_query::Func,
};

use super::{Executor, RepoError};
use crate::entities::{arcade_game_configs, arcade_scores};

pub struct UpsertArcadeGameConfig {
    pub game: String,
    pub enabled: bool,
    pub sort_order: i32,
    pub guide_source: String,
    pub guide_html: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AdminScoreSort {
    ScoreDesc,
    Newest,
    Oldest,
}

#[derive(Clone, Debug, Default)]
pub struct AdminScoreFilter {
    pub game: Option<String>,
    pub variant: Option<String>,
    pub query: Option<String>,
    pub sort: Option<AdminScoreSort>,
    pub page: u64,
    pub page_size: u64,
}

pub struct CreateArcadeScore {
    pub game: String,
    pub variant: String,
    pub nickname: String,
    pub score: i32,
    pub duration_ms: Option<i32>,
    pub meta: serde_json::Value,
    pub max_tile: Option<i32>,
    pub moves: Option<i32>,
    pub board_size: Option<i16>,
    pub ip_hash: String,
}

fn build_top_scores_query(
    game: &str,
    variant: &str,
    limit: u64,
) -> sea_orm::Select<arcade_scores::Entity> {
    arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .filter(arcade_scores::Column::Variant.eq(variant))
        .order_by_desc(arcade_scores::Column::Score)
        .order_by_asc(arcade_scores::Column::CreatedAt)
        .limit(limit)
}

fn build_rank_ahead_query(
    game: &str,
    variant: &str,
    score: i32,
    created_at: DateTimeWithTimeZone,
) -> sea_orm::Select<arcade_scores::Entity> {
    let ahead = Condition::any()
        .add(arcade_scores::Column::Score.gt(score))
        .add(
            Condition::all()
                .add(arcade_scores::Column::Score.eq(score))
                .add(arcade_scores::Column::CreatedAt.lt(created_at)),
        );
    arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .filter(arcade_scores::Column::Variant.eq(variant))
        .filter(ahead)
}

pub async fn list_top_scores(
    db: &impl Executor,
    game: &str,
    variant: &str,
    limit: u64,
) -> Result<Vec<arcade_scores::Model>, RepoError> {
    Ok(build_top_scores_query(game, variant, limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn count_scores(
    db: &impl Executor,
    game: &str,
    variant: &str,
) -> Result<u64, RepoError> {
    Ok(arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .filter(arcade_scores::Column::Variant.eq(variant))
        .count(db.sea_conn())
        .await?)
}

pub async fn find_top_score(
    db: &impl Executor,
    game: &str,
    variant: &str,
) -> Result<Option<arcade_scores::Model>, RepoError> {
    Ok(build_top_scores_query(game, variant, 1)
        .one(db.sea_conn())
        .await?)
}

fn build_player_scores_query(
    game: &str,
    variant: &str,
    nickname_lower: &str,
) -> sea_orm::Select<arcade_scores::Entity> {
    arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .filter(arcade_scores::Column::Variant.eq(variant))
        .filter(Expr::expr(Func::lower(Expr::col(arcade_scores::Column::Nickname))).eq(nickname_lower))
        .order_by_desc(arcade_scores::Column::Score)
        .order_by_asc(arcade_scores::Column::CreatedAt)
}

pub async fn find_player_scores(
    db: &impl Executor,
    game: &str,
    variant: &str,
    nickname: &str,
) -> Result<Vec<arcade_scores::Model>, RepoError> {
    let lower = nickname.to_lowercase();
    Ok(build_player_scores_query(game, variant, &lower)
        .all(db.sea_conn())
        .await?)
}

pub async fn insert_score(
    db: &impl Executor,
    input: CreateArcadeScore,
) -> Result<arcade_scores::Model, RepoError> {
    Ok(arcade_scores::ActiveModel {
        id: NotSet,
        game: Set(input.game),
        variant: Set(input.variant),
        nickname: Set(input.nickname),
        score: Set(input.score),
        duration_ms: Set(input.duration_ms),
        meta: Set(input.meta),
        max_tile: Set(input.max_tile),
        moves: Set(input.moves),
        board_size: Set(input.board_size),
        ip_hash: Set(input.ip_hash),
        created_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn update_score(
    db: &impl Executor,
    existing_id: Uuid,
    input: CreateArcadeScore,
    created_at: DateTimeWithTimeZone,
) -> Result<arcade_scores::Model, RepoError> {
    Ok(arcade_scores::ActiveModel {
        id: Set(existing_id),
        game: Set(input.game),
        variant: Set(input.variant),
        nickname: Set(input.nickname),
        score: Set(input.score),
        duration_ms: Set(input.duration_ms),
        meta: Set(input.meta),
        max_tile: Set(input.max_tile),
        moves: Set(input.moves),
        board_size: Set(input.board_size),
        ip_hash: Set(input.ip_hash),
        created_at: Set(created_at),
    }
    .update(db.sea_conn())
    .await?)
}

pub async fn delete_scores_by_ids(
    db: &impl Executor,
    ids: Vec<Uuid>,
) -> Result<u64, RepoError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let res = arcade_scores::Entity::delete_many()
        .filter(arcade_scores::Column::Id.is_in(ids))
        .exec(db.sea_conn())
        .await?;
    Ok(res.rows_affected)
}

pub async fn find_score_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<arcade_scores::Model>, RepoError> {
    Ok(arcade_scores::Entity::find_by_id(id)
        .one(db.sea_conn())
        .await?)
}

pub async fn delete_score_by_id(db: &impl Executor, id: Uuid) -> Result<u64, RepoError> {
    let res = arcade_scores::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?;
    Ok(res.rows_affected)
}

pub async fn delete_scores_by_game(
    db: &impl Executor,
    game: &str,
    variant: Option<&str>,
) -> Result<u64, RepoError> {
    let mut query =
        arcade_scores::Entity::delete_many().filter(arcade_scores::Column::Game.eq(game));
    if let Some(v) = variant {
        query = query.filter(arcade_scores::Column::Variant.eq(v));
    }
    let res = query.exec(db.sea_conn()).await?;
    Ok(res.rows_affected)
}

pub async fn latest_score_at_for_game(
    db: &impl Executor,
    game: &str,
) -> Result<Option<DateTimeWithTimeZone>, RepoError> {
    let latest = arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .order_by_desc(arcade_scores::Column::CreatedAt)
        .limit(1)
        .one(db.sea_conn())
        .await?;
    Ok(latest.map(|row| row.created_at))
}

pub async fn count_distinct_players(db: &impl Executor) -> Result<u64, RepoError> {
    let row = db
        .sea_conn()
        .query_one(Statement::from_string(
            DatabaseBackend::Postgres,
            "SELECT COUNT(DISTINCT lower(nickname)) AS cnt FROM arcade_scores",
        ))
        .await?;
    let count = row
        .map(|r| r.try_get::<i64>("", "cnt"))
        .transpose()?
        .unwrap_or(0);
    Ok(count.max(0) as u64)
}

fn build_admin_scores_query(filter: &AdminScoreFilter) -> sea_orm::Select<arcade_scores::Entity> {
    let mut select = arcade_scores::Entity::find();
    if let Some(game) = filter.game.as_deref().filter(|s| !s.is_empty()) {
        select = select.filter(arcade_scores::Column::Game.eq(game));
    }
    if let Some(variant) = filter.variant.as_deref().filter(|s| !s.is_empty()) {
        select = select.filter(arcade_scores::Column::Variant.eq(variant));
    }
    if let Some(raw_q) = filter.query.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let lower = raw_q.to_lowercase();
        let escaped = lower
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let pattern = format!("%{escaped}%");
        let cond = Condition::any()
            .add(
                Expr::expr(Func::lower(Expr::col(arcade_scores::Column::Nickname)))
                    .like(pattern.clone()),
            )
            .add(
                Expr::expr(Func::lower(Expr::col(arcade_scores::Column::IpHash))).like(pattern),
            );
        select = select.filter(cond);
    }

    match filter.sort.unwrap_or(AdminScoreSort::Newest) {
        AdminScoreSort::ScoreDesc => select
            .order_by_desc(arcade_scores::Column::Score)
            .order_by_asc(arcade_scores::Column::CreatedAt),
        AdminScoreSort::Newest => select
            .order_by_desc(arcade_scores::Column::CreatedAt)
            .order_by_desc(arcade_scores::Column::Score),
        AdminScoreSort::Oldest => select
            .order_by_asc(arcade_scores::Column::CreatedAt)
            .order_by_desc(arcade_scores::Column::Score),
    }
}

pub async fn list_admin_scores(
    db: &impl Executor,
    filter: &AdminScoreFilter,
) -> Result<(Vec<arcade_scores::Model>, u64), RepoError> {
    let conn = db.sea_conn();
    let base = build_admin_scores_query(filter);
    let total = base.clone().count(conn).await?;
    let page = filter.page.max(1);
    let page_size = filter.page_size.clamp(1, 100);
    let offset = (page - 1).saturating_mul(page_size);
    let items = base.offset(offset).limit(page_size).all(conn).await?;
    Ok((items, total))
}

pub async fn list_game_configs(
    db: &impl Executor,
) -> Result<Vec<arcade_game_configs::Model>, RepoError> {
    Ok(arcade_game_configs::Entity::find()
        .all(db.sea_conn())
        .await?)
}

pub async fn find_game_config(
    db: &impl Executor,
    game: &str,
) -> Result<Option<arcade_game_configs::Model>, RepoError> {
    Ok(arcade_game_configs::Entity::find_by_id(game.to_owned())
        .one(db.sea_conn())
        .await?)
}

pub async fn upsert_game_config(
    db: &impl Executor,
    input: UpsertArcadeGameConfig,
) -> Result<arcade_game_configs::Model, RepoError> {
    let conn = db.sea_conn();
    if let Some(existing) = find_game_config(db, &input.game).await? {
        let mut active: arcade_game_configs::ActiveModel = existing.into();
        active.enabled = Set(input.enabled);
        active.sort_order = Set(input.sort_order);
        active.guide_source = Set(input.guide_source);
        active.guide_html = Set(input.guide_html);
        Ok(active.update(conn).await?)
    } else {
        Ok(arcade_game_configs::ActiveModel {
            game: Set(input.game),
            enabled: Set(input.enabled),
            sort_order: Set(input.sort_order),
            guide_source: Set(input.guide_source),
            guide_html: Set(input.guide_html),
            updated_at: NotSet,
        }
        .insert(conn)
        .await?)
    }
}

pub async fn rank_of_score(
    db: &impl Executor,
    game: &str,
    variant: &str,
    score: i32,
    created_at: DateTimeWithTimeZone,
) -> Result<u64, RepoError> {
    let ahead = build_rank_ahead_query(game, variant, score, created_at)
        .count(db.sea_conn())
        .await?;
    Ok(ahead + 1)
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sea_orm::{DatabaseBackend, QueryTrait};

    use super::*;

    #[test]
    fn top_scores_query_matches_game_variant_index_order() {
        let sql = build_top_scores_query("2048", "8x8", 10)
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(
            sql.contains(r#""arcade_scores"."game" = '2048'"#),
            "missing game filter: {sql}"
        );
        assert!(
            sql.contains(r#""arcade_scores"."variant" = '8x8'"#),
            "missing variant filter: {sql}"
        );
        assert!(
            sql.contains(
                r#"ORDER BY "arcade_scores"."score" DESC, "arcade_scores"."created_at" ASC"#
            ),
            "unexpected order: {sql}"
        );
        assert!(sql.contains("LIMIT 10"), "unexpected limit: {sql}");

        let top_one_sql = build_top_scores_query("2048", "8x8", 1)
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(top_one_sql.contains("LIMIT 1"), "unexpected limit: {top_one_sql}");
    }

    #[test]
    fn rank_ahead_query_uses_score_and_created_at_tie_breaker() {
        let now = Utc::now().fixed_offset();
        let sql = build_rank_ahead_query("2048", "8x8", 12000, now)
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(sql.contains(r#""arcade_scores"."game" = '2048'"#), "{sql}");
        assert!(sql.contains(r#""arcade_scores"."variant" = '8x8'"#), "{sql}");
        assert!(sql.contains(r#""arcade_scores"."score" > 12000"#), "{sql}");
        assert!(sql.contains(r#""arcade_scores"."score" = 12000"#), "{sql}");
        assert!(sql.contains(r#""arcade_scores"."created_at" <"#), "{sql}");
    }

    #[test]
    fn player_scores_query_matches_case_insensitive_nickname_best_index() {
        let sql = build_player_scores_query("2099", "endless", "sakurine")
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(sql.contains(r#""arcade_scores"."game" = '2099'"#), "{sql}");
        assert!(sql.contains(r#""arcade_scores"."variant" = 'endless'"#), "{sql}");
        assert!(sql.contains(r#"LOWER("nickname") = 'sakurine'"#), "{sql}");
        assert!(
            sql.contains(
                r#"ORDER BY "arcade_scores"."score" DESC, "arcade_scores"."created_at" ASC"#
            ),
            "{sql}"
        );
    }

    #[test]
    fn admin_scores_query_applies_filters_search_and_sort_order() {
        let filter = AdminScoreFilter {
            game: Some("2048".to_owned()),
            variant: Some("4x4".to_owned()),
            query: Some("Sakurine".to_owned()),
            sort: Some(AdminScoreSort::ScoreDesc),
            page: 1,
            page_size: 20,
        };
        let sql = build_admin_scores_query(&filter)
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(sql.contains(r#""arcade_scores"."game" = '2048'"#), "{sql}");
        assert!(sql.contains(r#""arcade_scores"."variant" = '4x4'"#), "{sql}");
        assert!(sql.contains(r#"LOWER("nickname") LIKE '%sakurine%'"#), "{sql}");
        assert!(
            sql.contains(
                r#"ORDER BY "arcade_scores"."score" DESC, "arcade_scores"."created_at" ASC"#
            ),
            "{sql}"
        );
    }
}
