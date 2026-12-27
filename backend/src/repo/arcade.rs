use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, Condition, ConnectionTrait, EntityTrait,
    PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Set,
    prelude::{DateTimeWithTimeZone, Expr, Uuid},
    sea_query::Func,
};

use crate::{entities::arcade_scores, error::AppError};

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
    db: &impl ConnectionTrait,
    game: &str,
    variant: &str,
    limit: u64,
) -> Result<Vec<arcade_scores::Model>, AppError> {
    Ok(build_top_scores_query(game, variant, limit).all(db).await?)
}

pub async fn count_scores(
    db: &impl ConnectionTrait,
    game: &str,
    variant: &str,
) -> Result<u64, AppError> {
    Ok(arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .filter(arcade_scores::Column::Variant.eq(variant))
        .count(db)
        .await?)
}

pub async fn find_top_score(
    db: &impl ConnectionTrait,
    game: &str,
    variant: &str,
) -> Result<Option<arcade_scores::Model>, AppError> {
    Ok(build_top_scores_query(game, variant, 1).one(db).await?)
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
    db: &impl ConnectionTrait,
    game: &str,
    variant: &str,
    nickname: &str,
) -> Result<Vec<arcade_scores::Model>, AppError> {
    let lower = nickname.to_lowercase();
    Ok(build_player_scores_query(game, variant, &lower)
        .all(db)
        .await?)
}

pub async fn insert_score(
    db: &impl ConnectionTrait,
    input: CreateArcadeScore,
) -> Result<arcade_scores::Model, AppError> {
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
    .insert(db)
    .await?)
}

pub async fn update_score(
    db: &impl ConnectionTrait,
    existing_id: Uuid,
    input: CreateArcadeScore,
    created_at: DateTimeWithTimeZone,
) -> Result<arcade_scores::Model, AppError> {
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
    .update(db)
    .await?)
}

pub async fn delete_scores_by_ids(
    db: &impl ConnectionTrait,
    ids: Vec<Uuid>,
) -> Result<(), AppError> {
    if ids.is_empty() {
        return Ok(());
    }
    arcade_scores::Entity::delete_many()
        .filter(arcade_scores::Column::Id.is_in(ids))
        .exec(db)
        .await?;
    Ok(())
}

pub async fn rank_of_score(
    db: &impl ConnectionTrait,
    game: &str,
    variant: &str,
    score: i32,
    created_at: DateTimeWithTimeZone,
) -> Result<u64, AppError> {
    let ahead = build_rank_ahead_query(game, variant, score, created_at)
        .count(db)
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
}
