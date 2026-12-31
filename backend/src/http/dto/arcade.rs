//! 电玩厅（公开目录/排行榜/提交成绩 + 管理端游戏配置/榜单管理）HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::arcade::{
    AdminArcadeGameItem, AdminArcadeOverviewResponse as ServiceAdminArcadeOverviewResponse,
    AdminArcadeScoreItem, AdminArcadeScoresQuery,
    AdminArcadeScoresResponse as ServiceAdminArcadeScoresResponse, AdminArcadeVariantOption,
    ArcadeCatalogResponse as ServiceArcadeCatalogResponse, ArcadeGameCatalogItem,
    ArcadeLeaderboardResponse as ServiceArcadeLeaderboardResponse, ArcadeScoreEntry,
    ArcadeVariantSummary, BatchDeleteArcadeScoresInput, ClearArcadeScoresInput,
    DeleteArcadeScoresResult, ScoreRecordStatus, SubmitArcadeScoreInput,
    SubmitArcadeScoreResponse as ServiceSubmitArcadeScoreResponse, UpdateArcadeGameConfigInput,
};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardQuery {
    #[serde(default)]
    pub variant: Option<String>,
    #[serde(default, alias = "board_size")]
    pub board_size: Option<i16>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeVariantSummaryDto {
    pub variant: &'static str,
    pub label: &'static str,
    pub total_entries: u64,
    pub top_score: Option<i32>,
    pub top_nickname: Option<String>,
    pub top_created_at: Option<DateTime<FixedOffset>>,
}

impl From<ArcadeVariantSummary> for ArcadeVariantSummaryDto {
    fn from(summary: ArcadeVariantSummary) -> Self {
        Self {
            variant: summary.variant,
            label: summary.label,
            total_entries: summary.total_entries,
            top_score: summary.top_score,
            top_nickname: summary.top_nickname,
            top_created_at: summary.top_created_at,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeGameCatalogItemDto {
    pub id: &'static str,
    pub name: &'static str,
    pub subtitle: &'static str,
    pub tag: &'static str,
    pub default_variant: &'static str,
    pub variants: &'static [&'static str],
    pub score_label: &'static str,
    pub score_unit: &'static str,
    pub sort_order: i32,
    pub guide_html: String,
    pub total_entries: u64,
    pub top_score: Option<i32>,
    pub top_nickname: Option<String>,
    pub top_variant: Option<&'static str>,
    pub variant_stats: Vec<ArcadeVariantSummaryDto>,
}

impl From<ArcadeGameCatalogItem> for ArcadeGameCatalogItemDto {
    fn from(item: ArcadeGameCatalogItem) -> Self {
        Self {
            id: item.id,
            name: item.name,
            subtitle: item.subtitle,
            tag: item.tag,
            default_variant: item.default_variant,
            variants: item.variants,
            score_label: item.score_label,
            score_unit: item.score_unit,
            sort_order: item.sort_order,
            guide_html: item.guide_html,
            total_entries: item.total_entries,
            top_score: item.top_score,
            top_nickname: item.top_nickname,
            top_variant: item.top_variant,
            variant_stats: item
                .variant_stats
                .into_iter()
                .map(ArcadeVariantSummaryDto::from)
                .collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeCatalogResponse {
    pub games: Vec<ArcadeGameCatalogItemDto>,
}

impl From<ServiceArcadeCatalogResponse> for ArcadeCatalogResponse {
    fn from(resp: ServiceArcadeCatalogResponse) -> Self {
        Self {
            games: resp
                .games
                .into_iter()
                .map(ArcadeGameCatalogItemDto::from)
                .collect(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeVariantOptionDto {
    pub id: &'static str,
    pub label: &'static str,
}

impl From<AdminArcadeVariantOption> for AdminArcadeVariantOptionDto {
    fn from(option: AdminArcadeVariantOption) -> Self {
        Self {
            id: option.id,
            label: option.label,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeGameItemDto {
    pub id: &'static str,
    pub name: &'static str,
    pub subtitle: &'static str,
    pub tag: &'static str,
    pub default_variant: &'static str,
    pub variants: Vec<AdminArcadeVariantOptionDto>,
    pub score_label: &'static str,
    pub score_unit: &'static str,
    pub enabled: bool,
    pub sort_order: i32,
    pub guide_source: String,
    pub guide_html: String,
    pub updated_at: Option<DateTime<FixedOffset>>,
    pub total_entries: u64,
    pub top_score: Option<i32>,
    pub top_nickname: Option<String>,
    pub top_variant: Option<&'static str>,
    pub latest_score_at: Option<DateTime<FixedOffset>>,
    pub variant_stats: Vec<ArcadeVariantSummaryDto>,
}

impl From<AdminArcadeGameItem> for AdminArcadeGameItemDto {
    fn from(item: AdminArcadeGameItem) -> Self {
        Self {
            id: item.id,
            name: item.name,
            subtitle: item.subtitle,
            tag: item.tag,
            default_variant: item.default_variant,
            variants: item
                .variants
                .into_iter()
                .map(AdminArcadeVariantOptionDto::from)
                .collect(),
            score_label: item.score_label,
            score_unit: item.score_unit,
            enabled: item.enabled,
            sort_order: item.sort_order,
            guide_source: item.guide_source,
            guide_html: item.guide_html,
            updated_at: item.updated_at,
            total_entries: item.total_entries,
            top_score: item.top_score,
            top_nickname: item.top_nickname,
            top_variant: item.top_variant,
            latest_score_at: item.latest_score_at,
            variant_stats: item
                .variant_stats
                .into_iter()
                .map(ArcadeVariantSummaryDto::from)
                .collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeOverviewResponse {
    pub total_games: usize,
    pub enabled_games: usize,
    pub total_entries: u64,
    pub unique_players: u64,
    pub games: Vec<AdminArcadeGameItemDto>,
}

impl From<ServiceAdminArcadeOverviewResponse> for AdminArcadeOverviewResponse {
    fn from(resp: ServiceAdminArcadeOverviewResponse) -> Self {
        Self {
            total_games: resp.total_games,
            enabled_games: resp.enabled_games,
            total_entries: resp.total_entries,
            unique_players: resp.unique_players,
            games: resp
                .games
                .into_iter()
                .map(AdminArcadeGameItemDto::from)
                .collect(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateArcadeGameConfigRequest {
    pub enabled: bool,
    #[serde(default)]
    pub sort_order: Option<i32>,
    #[serde(default)]
    pub guide_source: String,
}

impl From<UpdateArcadeGameConfigRequest> for UpdateArcadeGameConfigInput {
    fn from(req: UpdateArcadeGameConfigRequest) -> Self {
        Self {
            enabled: req.enabled,
            sort_order: req.sort_order,
            guide_source: req.guide_source,
        }
    }
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeScoresQueryRequest {
    #[serde(default)]
    pub game: Option<String>,
    #[serde(default)]
    pub variant: Option<String>,
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub page: Option<u64>,
    #[serde(default, alias = "page_size")]
    pub page_size: Option<u64>,
}

impl From<AdminArcadeScoresQueryRequest> for AdminArcadeScoresQuery {
    fn from(query: AdminArcadeScoresQueryRequest) -> Self {
        Self {
            game: query.game,
            variant: query.variant,
            q: query.q,
            sort: query.sort,
            page: query.page,
            page_size: query.page_size,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeScoreItemDto {
    pub id: Uuid,
    pub game: String,
    pub game_name: String,
    pub variant: String,
    pub variant_label: String,
    pub nickname: String,
    pub score: i32,
    pub score_label: &'static str,
    pub score_unit: &'static str,
    pub duration_ms: Option<i32>,
    pub meta: serde_json::Value,
    pub ip_hash_short: String,
    pub created_at: DateTime<FixedOffset>,
    pub rank: u64,
}

impl From<AdminArcadeScoreItem> for AdminArcadeScoreItemDto {
    fn from(item: AdminArcadeScoreItem) -> Self {
        Self {
            id: item.id,
            game: item.game,
            game_name: item.game_name,
            variant: item.variant,
            variant_label: item.variant_label,
            nickname: item.nickname,
            score: item.score,
            score_label: item.score_label,
            score_unit: item.score_unit,
            duration_ms: item.duration_ms,
            meta: item.meta,
            ip_hash_short: item.ip_hash_short,
            created_at: item.created_at,
            rank: item.rank,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeScoresResponse {
    pub items: Vec<AdminArcadeScoreItemDto>,
    pub total: u64,
    pub page: u64,
    pub page_size: u64,
    pub total_pages: u64,
}

impl From<ServiceAdminArcadeScoresResponse> for AdminArcadeScoresResponse {
    fn from(resp: ServiceAdminArcadeScoresResponse) -> Self {
        Self {
            items: resp
                .items
                .into_iter()
                .map(AdminArcadeScoreItemDto::from)
                .collect(),
            total: resp.total,
            page: resp.page,
            page_size: resp.page_size,
            total_pages: resp.total_pages,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDeleteArcadeScoresRequest {
    pub ids: Vec<Uuid>,
}

impl From<BatchDeleteArcadeScoresRequest> for BatchDeleteArcadeScoresInput {
    fn from(req: BatchDeleteArcadeScoresRequest) -> Self {
        Self { ids: req.ids }
    }
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ClearArcadeScoresRequest {
    #[serde(default)]
    pub variant: Option<String>,
}

impl From<ClearArcadeScoresRequest> for ClearArcadeScoresInput {
    fn from(req: ClearArcadeScoresRequest) -> Self {
        Self {
            variant: req.variant,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteArcadeScoresResponse {
    pub deleted: u64,
}

impl From<DeleteArcadeScoresResult> for DeleteArcadeScoresResponse {
    fn from(res: DeleteArcadeScoresResult) -> Self {
        Self {
            deleted: res.deleted,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeScoreEntryDto {
    pub id: Uuid,
    pub game: String,
    pub variant: String,
    pub nickname: String,
    pub score: i32,
    pub duration_ms: Option<i32>,
    pub meta: serde_json::Value,
    pub max_tile: Option<i32>,
    pub moves: Option<i32>,
    pub board_size: Option<i16>,
    pub created_at: DateTime<FixedOffset>,
    pub rank: u64,
}

impl From<ArcadeScoreEntry> for ArcadeScoreEntryDto {
    fn from(entry: ArcadeScoreEntry) -> Self {
        Self {
            id: entry.id,
            game: entry.game,
            variant: entry.variant,
            nickname: entry.nickname,
            score: entry.score,
            duration_ms: entry.duration_ms,
            meta: entry.meta,
            max_tile: entry.max_tile,
            moves: entry.moves,
            board_size: entry.board_size,
            created_at: entry.created_at,
            rank: entry.rank,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeLeaderboardResponse {
    pub game: String,
    pub variant: String,
    pub score_label: &'static str,
    pub score_unit: &'static str,
    pub items: Vec<ArcadeScoreEntryDto>,
    pub total_entries: u64,
}

impl From<ServiceArcadeLeaderboardResponse> for ArcadeLeaderboardResponse {
    fn from(resp: ServiceArcadeLeaderboardResponse) -> Self {
        Self {
            game: resp.game,
            variant: resp.variant,
            score_label: resp.score_label,
            score_unit: resp.score_unit,
            items: resp
                .items
                .into_iter()
                .map(ArcadeScoreEntryDto::from)
                .collect(),
            total_entries: resp.total_entries,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitArcadeScoreRequest {
    pub nickname: String,
    pub score: i32,
    #[serde(default)]
    pub variant: Option<String>,
    #[serde(default, alias = "duration_ms")]
    pub duration_ms: Option<i32>,
    #[serde(default)]
    pub meta: Option<serde_json::Value>,
    #[serde(default, alias = "max_tile")]
    pub max_tile: Option<i32>,
    #[serde(default)]
    pub moves: Option<i32>,
    #[serde(default, alias = "board_size")]
    pub board_size: Option<i16>,
}

impl From<SubmitArcadeScoreRequest> for SubmitArcadeScoreInput {
    fn from(req: SubmitArcadeScoreRequest) -> Self {
        Self {
            nickname: req.nickname,
            score: req.score,
            variant: req.variant,
            duration_ms: req.duration_ms,
            meta: req.meta,
            max_tile: req.max_tile,
            moves: req.moves,
            board_size: req.board_size,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ScoreRecordStatusDto {
    Created,
    Improved,
    KeptBest,
}

impl From<ScoreRecordStatus> for ScoreRecordStatusDto {
    fn from(status: ScoreRecordStatus) -> Self {
        match status {
            ScoreRecordStatus::Created => Self::Created,
            ScoreRecordStatus::Improved => Self::Improved,
            ScoreRecordStatus::KeptBest => Self::KeptBest,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitArcadeScoreResponse {
    pub entry: ArcadeScoreEntryDto,
    pub leaderboard: Vec<ArcadeScoreEntryDto>,
    pub total_entries: u64,
    pub record_status: ScoreRecordStatusDto,
    pub previous_best_score: Option<i32>,
}

impl From<ServiceSubmitArcadeScoreResponse> for SubmitArcadeScoreResponse {
    fn from(resp: ServiceSubmitArcadeScoreResponse) -> Self {
        Self {
            entry: resp.entry.into(),
            leaderboard: resp
                .leaderboard
                .into_iter()
                .map(ArcadeScoreEntryDto::from)
                .collect(),
            total_entries: resp.total_entries,
            record_status: resp.record_status.into(),
            previous_best_score: resp.previous_best_score,
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;

    use super::*;
    use crate::service::arcade::{sakura_2048::GAME_2048, validate_submission};

    #[test]
    fn deserializes_camel_case_and_serializes_generic_dtos() {
        let parsed: SubmitArcadeScoreRequest = serde_json::from_value(serde_json::json!({
            "nickname": "夜樱",
            "score": 4096,
            "variant": "8x8",
            "durationMs": 55000,
            "meta": { "maxTile": 256, "moves": 140 }
        }))
        .unwrap();
        let service_input = SubmitArcadeScoreInput::from(parsed);
        assert_eq!(service_input.variant.as_deref(), Some("8x8"));
        assert_eq!(service_input.duration_ms, Some(55000));
        assert!(validate_submission(GAME_2048, &service_input).is_ok());

        let resp = ArcadeLeaderboardResponse::from(ServiceArcadeLeaderboardResponse {
            game: GAME_2048.to_owned(),
            variant: "8x8".to_owned(),
            score_label: "得分",
            score_unit: "分",
            items: vec![ArcadeScoreEntry {
                id: Uuid::nil(),
                game: GAME_2048.to_owned(),
                variant: "8x8".to_owned(),
                nickname: "夜樱".to_owned(),
                score: 4096,
                duration_ms: Some(55000),
                meta: serde_json::json!({ "maxTile": 256, "moves": 140 }),
                max_tile: Some(256),
                moves: Some(140),
                board_size: Some(8),
                created_at: Utc::now().fixed_offset(),
                rank: 1,
            }],
            total_entries: 1,
        });
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["variant"], "8x8");
        assert_eq!(json["scoreLabel"], "得分");
        assert_eq!(json["totalEntries"], 1);
        assert_eq!(json["items"][0]["durationMs"], 55000);
        assert_eq!(json["items"][0]["meta"]["maxTile"], 256);
        assert_eq!(json["items"][0]["maxTile"], 256);
        assert_eq!(json["items"][0]["boardSize"], 8);
        assert_eq!(json["items"][0]["rank"], 1);

        let now = Utc::now().fixed_offset();
        let catalog = ArcadeCatalogResponse::from(ServiceArcadeCatalogResponse {
            games: vec![ArcadeGameCatalogItem {
                id: "2048",
                name: "夜樱 2048",
                subtitle: "8×8 扩展棋盘 · Z 键单步撤回",
                tag: "益智",
                default_variant: "8x8",
                variants: &["8x8", "4x4"],
                score_label: "得分",
                score_unit: "分",
                sort_order: 0,
                guide_html: String::new(),
                total_entries: 5,
                top_score: Some(24860),
                top_nickname: Some("Sakurine".to_owned()),
                top_variant: Some("8x8"),
                variant_stats: vec![
                    ArcadeVariantSummary {
                        variant: "8x8",
                        label: "8×8",
                        total_entries: 3,
                        top_score: Some(24860),
                        top_nickname: Some("Sakurine".to_owned()),
                        top_created_at: Some(now),
                    },
                    ArcadeVariantSummary {
                        variant: "4x4",
                        label: "4×4",
                        total_entries: 2,
                        top_score: Some(12400),
                        top_nickname: Some("夜樱".to_owned()),
                        top_created_at: Some(now),
                    },
                ],
            }],
        });
        let catalog_json = serde_json::to_value(&catalog).unwrap();
        assert_eq!(catalog_json["games"][0]["defaultVariant"], "8x8");
        assert_eq!(catalog_json["games"][0]["scoreLabel"], "得分");
        assert_eq!(catalog_json["games"][0]["totalEntries"], 5);
        assert_eq!(catalog_json["games"][0]["topScore"], 24860);
        assert_eq!(catalog_json["games"][0]["topNickname"], "Sakurine");
        assert_eq!(catalog_json["games"][0]["topVariant"], "8x8");
        assert_eq!(catalog_json["games"][0]["variantStats"][1]["variant"], "4x4");
        assert_eq!(catalog_json["games"][0]["variantStats"][1]["label"], "4×4");
        assert_eq!(
            catalog_json["games"][0]["variantStats"][1]["topScore"],
            12400
        );
    }

    #[test]
    fn serializes_submit_response_with_record_status_and_previous_best() {
        let entry = ArcadeScoreEntry {
            id: Uuid::nil(),
            game: "2099".to_owned(),
            variant: "endless".to_owned(),
            nickname: "999".to_owned(),
            score: 85_159,
            duration_ms: Some(420_000),
            meta: serde_json::json!({ "wave": 20, "kills": 744, "weapon": "arc" }),
            max_tile: None,
            moves: None,
            board_size: None,
            created_at: Utc::now().fixed_offset(),
            rank: 1,
        };
        let improved = SubmitArcadeScoreResponse::from(ServiceSubmitArcadeScoreResponse {
            entry: entry.clone(),
            leaderboard: vec![entry],
            total_entries: 1,
            record_status: ScoreRecordStatus::Improved,
            previous_best_score: Some(84_037),
        });
        let json = serde_json::to_value(&improved).unwrap();
        assert_eq!(json["recordStatus"], "improved");
        assert_eq!(json["previousBestScore"], 84_037);
        assert_eq!(json["totalEntries"], 1);
        assert_eq!(
            serde_json::to_value(ScoreRecordStatusDto::KeptBest).unwrap(),
            "kept_best"
        );
    }
}
