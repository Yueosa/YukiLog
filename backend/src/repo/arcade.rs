use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, Condition, ConnectionTrait, EntityTrait,
    PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Set, prelude::DateTimeWithTimeZone,
};

use crate::{entities::arcade_scores, error::AppError};

pub struct CreateArcadeScore {
    pub game: String,
    pub nickname: String,
    pub score: i32,
    pub max_tile: i32,
    pub moves: i32,
    pub board_size: i16,
    pub ip_hash: String,
}

fn build_top_scores_query(
    game: &str,
    board_size: i16,
    limit: u64,
) -> sea_orm::Select<arcade_scores::Entity> {
    arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .filter(arcade_scores::Column::BoardSize.eq(board_size))
        .order_by_desc(arcade_scores::Column::Score)
        .order_by_desc(arcade_scores::Column::MaxTile)
        .order_by_asc(arcade_scores::Column::CreatedAt)
        .limit(limit)
}

fn build_rank_ahead_query(
    game: &str,
    board_size: i16,
    score: i32,
    max_tile: i32,
    created_at: DateTimeWithTimeZone,
) -> sea_orm::Select<arcade_scores::Entity> {
    let ahead = Condition::any()
        .add(arcade_scores::Column::Score.gt(score))
        .add(
            Condition::all()
                .add(arcade_scores::Column::Score.eq(score))
                .add(arcade_scores::Column::MaxTile.gt(max_tile)),
        )
        .add(
            Condition::all()
                .add(arcade_scores::Column::Score.eq(score))
                .add(arcade_scores::Column::MaxTile.eq(max_tile))
                .add(arcade_scores::Column::CreatedAt.lt(created_at)),
        );
    arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .filter(arcade_scores::Column::BoardSize.eq(board_size))
        .filter(ahead)
}

pub async fn list_top_scores(
    db: &impl ConnectionTrait,
    game: &str,
    board_size: i16,
    limit: u64,
) -> Result<Vec<arcade_scores::Model>, AppError> {
    Ok(build_top_scores_query(game, board_size, limit)
        .all(db)
        .await?)
}

pub async fn count_scores(
    db: &impl ConnectionTrait,
    game: &str,
    board_size: i16,
) -> Result<u64, AppError> {
    Ok(arcade_scores::Entity::find()
        .filter(arcade_scores::Column::Game.eq(game))
        .filter(arcade_scores::Column::BoardSize.eq(board_size))
        .count(db)
        .await?)
}

pub async fn insert_score(
    db: &impl ConnectionTrait,
    input: CreateArcadeScore,
) -> Result<arcade_scores::Model, AppError> {
    Ok(arcade_scores::ActiveModel {
        id: NotSet,
        game: Set(input.game),
        nickname: Set(input.nickname),
        score: Set(input.score),
        max_tile: Set(input.max_tile),
        moves: Set(input.moves),
        board_size: Set(input.board_size),
        ip_hash: Set(input.ip_hash),
        created_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn rank_of_score(
    db: &impl ConnectionTrait,
    game: &str,
    board_size: i16,
    score: i32,
    max_tile: i32,
    created_at: DateTimeWithTimeZone,
) -> Result<u64, AppError> {
    let ahead = build_rank_ahead_query(game, board_size, score, max_tile, created_at)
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
    fn top_scores_query_matches_leaderboard_index_order() {
        let sql = build_top_scores_query("2048", 8, 10)
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(sql.contains(r#"ORDER BY "arcade_scores"."score" DESC, "arcade_scores"."max_tile" DESC, "arcade_scores"."created_at" ASC"#), "unexpected order: {sql}");
        assert!(sql.contains("LIMIT 10"), "unexpected limit: {sql}");
    }

    #[test]
    fn rank_ahead_query_uses_score_max_tile_and_created_at_tie_breakers() {
        let now = Utc::now().fixed_offset();
        let sql = build_rank_ahead_query("2048", 8, 12000, 1024, now)
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(sql.contains(r#""arcade_scores"."score" > 12000"#), "{sql}");
        assert!(sql.contains(r#""arcade_scores"."max_tile" > 1024"#), "{sql}");
        assert!(sql.contains(r#""arcade_scores"."created_at" <"#), "{sql}");
    }
}
