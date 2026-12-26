//! 404 彩蛋《夜樱 2048》排行榜业务服务与成绩合法性校验。

use chrono::{DateTime, FixedOffset};
use sea_orm::{DatabaseConnection, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{entities::arcade_scores, error::AppError, repo};

pub const GAME_2048: &str = "2048";
pub const DEFAULT_BOARD_SIZE: i16 = 8;
pub const TOP_LIMIT: u64 = 10;

const MAX_NICKNAME_CHARS: usize = 24;
const MAX_SCORE: i32 = 10_000_000;
const MIN_MAX_TILE: i32 = 4;
const MAX_MAX_TILE: i32 = 1_048_576;
const MIN_MOVES: i32 = 1;
const MAX_MOVES: i32 = 200_000;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeScoreEntry {
    pub id: Uuid,
    pub nickname: String,
    pub score: i32,
    pub max_tile: i32,
    pub moves: i32,
    pub board_size: i16,
    pub created_at: DateTime<FixedOffset>,
    pub rank: u64,
}

impl ArcadeScoreEntry {
    fn from_model(model: arcade_scores::Model, rank: u64) -> Self {
        Self {
            id: model.id,
            nickname: model.nickname,
            score: model.score,
            max_tile: model.max_tile,
            moves: model.moves,
            board_size: model.board_size,
            created_at: model.created_at,
            rank,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeLeaderboardResponse {
    pub game: String,
    pub board_size: i16,
    pub items: Vec<ArcadeScoreEntry>,
    pub total_entries: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitArcadeScoreInput {
    pub nickname: String,
    pub score: i32,
    #[serde(alias = "max_tile")]
    pub max_tile: i32,
    pub moves: i32,
    #[serde(default, alias = "board_size")]
    pub board_size: Option<i16>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitArcadeScoreResponse {
    pub entry: ArcadeScoreEntry,
    pub leaderboard: Vec<ArcadeScoreEntry>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ValidatedArcadeScore {
    pub nickname: String,
    pub score: i32,
    pub max_tile: i32,
    pub moves: i32,
    pub board_size: i16,
}

pub fn validate_board_size(board_size: i16) -> Result<i16, AppError> {
    if matches!(board_size, 4 | 8) {
        Ok(board_size)
    } else {
        Err(AppError::BadRequest("不支持的棋盘尺寸"))
    }
}

/// 严格校验《夜樱 2048》成绩合法性，拦截空白昵称、非 2 的幂方块与数学上不可能的步数/得分组合。
pub fn validate_submission(input: &SubmitArcadeScoreInput) -> Result<ValidatedArcadeScore, AppError> {
    let cleaned: String = input
        .nickname
        .chars()
        .filter(|ch| !ch.is_control())
        .collect();
    let nickname = cleaned.trim().to_owned();
    let nick_chars = nickname.chars().count();
    if nick_chars == 0 {
        return Err(AppError::BadRequest("请填写昵称后再上榜"));
    }
    if nick_chars > MAX_NICKNAME_CHARS {
        return Err(AppError::BadRequest("昵称不能超过 24 个字符"));
    }

    let board_size = validate_board_size(input.board_size.unwrap_or(DEFAULT_BOARD_SIZE))?;

    if input.score == 0 {
        return Err(AppError::BadRequest("还没有得分，先滑两步再上榜吧！"));
    }
    if input.score < 0 || input.score > MAX_SCORE {
        return Err(AppError::BadRequest("得分超出合理范围"));
    }
    if input.score % 2 != 0 {
        return Err(AppError::BadRequest("得分数值异常"));
    }

    if input.max_tile < MIN_MAX_TILE
        || input.max_tile > MAX_MAX_TILE
        || !(input.max_tile as u32).is_power_of_two()
    {
        return Err(AppError::BadRequest("最大方块数值异常"));
    }

    if !(MIN_MOVES..=MAX_MOVES).contains(&input.moves) {
        return Err(AppError::BadRequest("步数超出合理范围"));
    }
    // 即使开局两枚 4 且每步都刷出 4，合成 max_tile 至少需要 max_tile / 4 - 2 步
    let min_moves = ((input.max_tile / 4) - 2).max(1);
    if input.moves < min_moves {
        return Err(AppError::BadRequest("步数与最大方块不匹配"));
    }

    if input.max_tile >= 8 && input.score < input.max_tile {
        return Err(AppError::BadRequest("得分与最大方块不匹配"));
    }
    let max_plausible_score =
        (i64::from(input.moves) * i64::from(input.max_tile) * 2).min(i64::from(MAX_SCORE)) as i32;
    if input.score > max_plausible_score {
        return Err(AppError::BadRequest("得分与步数不匹配"));
    }

    Ok(ValidatedArcadeScore {
        nickname,
        score: input.score,
        max_tile: input.max_tile,
        moves: input.moves,
        board_size,
    })
}

pub async fn leaderboard(
    db: &DatabaseConnection,
    game: &str,
    board_size: i16,
    limit: u64,
) -> Result<ArcadeLeaderboardResponse, AppError> {
    let board_size = validate_board_size(board_size)?;
    let rows = repo::arcade::list_top_scores(db, game, board_size, limit).await?;
    let total_entries = repo::arcade::count_scores(db, game, board_size).await?;
    let items = rows
        .into_iter()
        .enumerate()
        .map(|(idx, model)| ArcadeScoreEntry::from_model(model, (idx + 1) as u64))
        .collect();
    Ok(ArcadeLeaderboardResponse {
        game: game.to_owned(),
        board_size,
        items,
        total_entries,
    })
}

pub async fn submit_score(
    db: &DatabaseConnection,
    game: &str,
    input: SubmitArcadeScoreInput,
    ip_hash: String,
) -> Result<SubmitArcadeScoreResponse, AppError> {
    let validated = validate_submission(&input)?;
    let inserted = repo::arcade::insert_score(
        db,
        repo::arcade::CreateArcadeScore {
            game: game.to_owned(),
            nickname: validated.nickname,
            score: validated.score,
            max_tile: validated.max_tile,
            moves: validated.moves,
            board_size: validated.board_size,
            ip_hash,
        },
    )
    .await?;

    let rank = repo::arcade::rank_of_score(
        db,
        game,
        validated.board_size,
        inserted.score,
        inserted.max_tile,
        inserted.created_at,
    )
    .await?;
    let top_rows = repo::arcade::list_top_scores(db, game, validated.board_size, TOP_LIMIT).await?;
    let leaderboard = top_rows
        .into_iter()
        .enumerate()
        .map(|(idx, model)| ArcadeScoreEntry::from_model(model, (idx + 1) as u64))
        .collect();

    Ok(SubmitArcadeScoreResponse {
        entry: ArcadeScoreEntry::from_model(inserted, rank),
        leaderboard,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_input(
        nickname: &str,
        score: i32,
        max_tile: i32,
        moves: i32,
        board_size: Option<i16>,
    ) -> SubmitArcadeScoreInput {
        SubmitArcadeScoreInput {
            nickname: nickname.to_owned(),
            score,
            max_tile,
            moves,
            board_size,
        }
    }

    #[test]
    fn accepts_legitimate_2048_runs_and_sanitizes_nickname() {
        // Minimal 1-move merge (2+2 -> 4)
        let minimal = validate_submission(&mk_input("  夜樱\t访客\n ", 4, 4, 1, None)).unwrap();
        assert_eq!(minimal.nickname, "夜樱访客");
        assert_eq!(minimal.board_size, 8);

        // 1-move two 4s -> 8
        let lucky_eight = validate_submission(&mk_input("Lucky", 8, 8, 1, Some(4))).unwrap();
        assert_eq!(lucky_eight.board_size, 4);

        // Typical 2048 game on 8x8 board
        let classic = validate_submission(&mk_input("Sakurine", 24_860, 2048, 860, Some(8))).unwrap();
        assert_eq!(classic.score, 24_860);
        assert_eq!(classic.max_tile, 2048);

        // Exact 24 Unicode chars accepted
        let nick_24 = "樱".repeat(24);
        assert!(validate_submission(&mk_input(&nick_24, 128, 64, 30, None)).is_ok());
    }

    #[test]
    fn rejects_zero_score_with_friendly_message() {
        let err = validate_submission(&mk_input("玩家", 0, 4, 1, None)).unwrap_err();
        assert!(matches!(
            err,
            AppError::BadRequest("还没有得分，先滑两步再上榜吧！")
        ));
    }

    #[test]
    fn rejects_invalid_nicknames_and_board_sizes() {
        assert!(validate_submission(&mk_input("   \n\t  ", 16, 8, 4, None)).is_err());
        assert!(validate_submission(&mk_input(&"花".repeat(25), 16, 8, 4, None)).is_err());
        assert!(validate_submission(&mk_input("玩家", 16, 8, 4, Some(6))).is_err());
        assert!(validate_submission(&mk_input("玩家", 16, 8, 4, Some(16))).is_err());
    }

    #[test]
    fn rejects_non_power_of_two_and_out_of_range_max_tile() {
        for bad_tile in [0, 1, 2, 3, 6, 12, 100, 2000, 2_097_152] {
            assert!(
                validate_submission(&mk_input("玩家", 4096, bad_tile, 1000, None)).is_err(),
                "max_tile={bad_tile} should be rejected"
            );
        }
    }

    #[test]
    fn rejects_odd_scores_and_impossible_score_or_moves_ratios() {
        // Odd score
        assert!(validate_submission(&mk_input("玩家", 101, 32, 20, None)).is_err());
        // Negative or > 10_000_000 score
        assert!(validate_submission(&mk_input("玩家", -4, 4, 1, None)).is_err());
        assert!(validate_submission(&mk_input("玩家", 10_000_002, 65536, 100_000, None)).is_err());
        // Moves <= 0 or > 200_000
        assert!(validate_submission(&mk_input("玩家", 16, 8, 0, None)).is_err());
        assert!(validate_submission(&mk_input("玩家", 16, 8, 200_001, None)).is_err());
        // Impossible moves for reaching 2048 (needs >= 510 moves)
        assert!(validate_submission(&mk_input("作弊者", 20_000, 2048, 100, None)).is_err());
        // Score below max_tile when max_tile >= 8
        assert!(validate_submission(&mk_input("作弊者", 1024, 2048, 600, None)).is_err());
        // Absurd score in 1 move
        assert!(validate_submission(&mk_input("作弊者", 9_999_998, 8, 1, None)).is_err());
    }

    #[test]
    fn deserializes_camel_case_and_serializes_response_camel_case() {
        let parsed: SubmitArcadeScoreInput = serde_json::from_value(serde_json::json!({
            "nickname": "夜樱",
            "score": 4096,
            "maxTile": 256,
            "moves": 140,
            "boardSize": 8
        }))
        .unwrap();
        assert_eq!(parsed.max_tile, 256);
        assert_eq!(parsed.board_size, Some(8));

        let resp = ArcadeLeaderboardResponse {
            game: GAME_2048.to_owned(),
            board_size: 8,
            items: vec![ArcadeScoreEntry {
                id: Uuid::nil(),
                nickname: "夜樱".to_owned(),
                score: 4096,
                max_tile: 256,
                moves: 140,
                board_size: 8,
                created_at: chrono::Utc::now().fixed_offset(),
                rank: 1,
            }],
            total_entries: 1,
        };
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["boardSize"], 8);
        assert_eq!(json["totalEntries"], 1);
        assert_eq!(json["items"][0]["maxTile"], 256);
        assert_eq!(json["items"][0]["rank"], 1);
    }
}
