//! 可插拔电玩厅后端管理服务：游戏插件注册表、通用排行榜查询与成绩反作弊校验。

pub mod sakura_1999;
pub mod sakura_2002;
pub mod sakura_2048;
pub mod sakura_2067;
pub mod sakura_2099;

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{DatabaseConnection, TransactionTrait, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{
    entities::{arcade_game_configs, arcade_scores},
    error::AppError,
    markup, repo,
};

pub const TOP_LIMIT: u64 = 10;

const MAX_NICKNAME_CHARS: usize = 24;
const MAX_DURATION_MS: i32 = 86_400_000;
const MAX_GUIDE_SOURCE_CHARS: usize = 20_000;
const MAX_BATCH_DELETE_SCORES: usize = 200;

/// 插件单局成绩校验后的标准化载荷（向数据库落库使用）。
#[derive(Clone, Debug, PartialEq)]
pub struct ValidatedPluginPayload {
    pub score: i32,
    pub duration_ms: Option<i32>,
    pub meta: serde_json::Value,
    pub legacy_max_tile: Option<i32>,
    pub legacy_moves: Option<i32>,
    pub legacy_board_size: Option<i16>,
}

/// 可插拔电玩游戏后端插件抽象：每款游戏实现独立元数据与反作弊规则。
pub trait ArcadeGamePlugin: Send + Sync {
    fn id(&self) -> &'static str;
    fn name(&self) -> &'static str;
    fn subtitle(&self) -> &'static str;
    fn tag(&self) -> &'static str;
    fn default_variant(&self) -> &'static str;
    fn variants(&self) -> &'static [&'static str];
    fn variant_label(&self, _variant: &str) -> &'static str {
        ""
    }
    fn score_label(&self) -> &'static str;
    fn score_unit(&self) -> &'static str {
        "分"
    }

    /// 将历史兼容查询参数（如 `board_size`）映射到规范 `variant`；新游戏保持默认 `Ok(None)` 即可。
    fn resolve_legacy_variant(
        &self,
        _board_size: Option<i16>,
    ) -> Result<Option<&'static str>, AppError> {
        Ok(None)
    }

    fn validate_payload(
        &self,
        variant: &str,
        input: &SubmitArcadeScoreInput,
    ) -> Result<ValidatedPluginPayload, AppError>;
}

/// 全局已注册电玩游戏插件列表（新增游戏只需实现 `ArcadeGamePlugin` 并注册于此）。
pub static PLUGINS: &[&dyn ArcadeGamePlugin] = &[
    &sakura_2048::SAKURA_2048_PLUGIN,
    &sakura_2099::SAKURA_2099_PLUGIN,
    &sakura_1999::SAKURA_1999_PLUGIN,
    &sakura_2002::SAKURA_2002_PLUGIN,
    &sakura_2067::SAKURA_2067_PLUGIN,
];

/// 按游戏 ID 查找已注册插件；未知游戏返回 `404 NotFound`。
pub fn find_plugin(game: &str) -> Result<&'static dyn ArcadeGamePlugin, AppError> {
    PLUGINS
        .iter()
        .copied()
        .find(|plugin| plugin.id() == game)
        .ok_or(AppError::NotFound)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeVariantSummary {
    pub variant: &'static str,
    pub label: &'static str,
    pub total_entries: u64,
    pub top_score: Option<i32>,
    pub top_nickname: Option<String>,
    pub top_created_at: Option<DateTime<FixedOffset>>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeGameCatalogItem {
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
    pub variant_stats: Vec<ArcadeVariantSummary>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeVariantOption {
    pub id: &'static str,
    pub label: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeGameItem {
    pub id: &'static str,
    pub name: &'static str,
    pub subtitle: &'static str,
    pub tag: &'static str,
    pub default_variant: &'static str,
    pub variants: Vec<AdminArcadeVariantOption>,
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
    pub variant_stats: Vec<ArcadeVariantSummary>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeOverviewResponse {
    pub total_games: usize,
    pub enabled_games: usize,
    pub total_entries: u64,
    pub unique_players: u64,
    pub games: Vec<AdminArcadeGameItem>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateArcadeGameConfigInput {
    pub enabled: bool,
    #[serde(default)]
    pub sort_order: Option<i32>,
    #[serde(default)]
    pub guide_source: String,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeScoresQuery {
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

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeScoreItem {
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminArcadeScoresResponse {
    pub items: Vec<AdminArcadeScoreItem>,
    pub total: u64,
    pub page: u64,
    pub page_size: u64,
    pub total_pages: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDeleteArcadeScoresInput {
    pub ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ClearArcadeScoresInput {
    #[serde(default)]
    pub variant: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteArcadeScoresResult {
    pub deleted: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeCatalogResponse {
    pub games: Vec<ArcadeGameCatalogItem>,
}

/// 各游戏各模式当前全站第 #1 名纪录（供首页「站点脉搏」展示，每个游戏/模式至多 1 条防刷屏）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArcadeChampionRecord {
    pub game_id: &'static str,
    pub game_name: &'static str,
    pub variant: &'static str,
    pub variant_label: &'static str,
    pub multi_variant: bool,
    pub nickname: String,
    pub score: i32,
    pub score_unit: &'static str,
    pub created_at: DateTime<FixedOffset>,
}

impl ArcadeChampionRecord {
    /// 脉搏展示标题：多模式游戏附带模式短名（如 `夜樱 2048 · 4×4`），单模式游戏保持原名。
    pub fn display_title(&self) -> String {
        if self.multi_variant && !self.variant_label.is_empty() {
            format!("{} · {}", self.game_name, self.variant_label)
        } else {
            self.game_name.to_owned()
        }
    }

    /// 脉搏点击直达链接：多模式游戏附带 `variant` 参数，自动落入对应模式机台。
    pub fn target_url(&self) -> String {
        if self.multi_variant {
            format!("/arcade?game={}&variant={}", self.game_id, self.variant)
        } else {
            format!("/arcade?game={}", self.game_id)
        }
    }
}

/// 将正整数分数格式化为千分位字符串（如 `12480` → `12,480`），供 SSR 与日志复用。
pub fn format_score_thousands(score: i32) -> String {
    let negative = score < 0;
    let digits = score.unsigned_abs().to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3 + usize::from(negative));
    if negative {
        out.push('-');
    }
    for (idx, ch) in digits.chars().enumerate() {
        if idx > 0 && (digits.len() - idx) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArcadeScoreEntry {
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

impl ArcadeScoreEntry {
    fn from_model(model: arcade_scores::Model, rank: u64) -> Self {
        Self {
            id: model.id,
            game: model.game,
            variant: model.variant,
            nickname: model.nickname,
            score: model.score,
            duration_ms: model.duration_ms,
            meta: model.meta,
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
    pub variant: String,
    pub score_label: &'static str,
    pub score_unit: &'static str,
    pub items: Vec<ArcadeScoreEntry>,
    pub total_entries: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitArcadeScoreInput {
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

/// 单次成绩提交与该玩家历史最佳成绩的比对结果。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ScoreRecordStatus {
    /// 该昵称在此游戏/模式下首次上榜
    Created,
    /// 超过该昵称历史最高分，已覆盖更新原纪录
    Improved,
    /// 未超过该昵称历史最高分，保留原最高纪录
    KeptBest,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitArcadeScoreResponse {
    pub entry: ArcadeScoreEntry,
    pub leaderboard: Vec<ArcadeScoreEntry>,
    pub total_entries: u64,
    pub record_status: ScoreRecordStatus,
    pub previous_best_score: Option<i32>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ValidatedArcadeScore {
    pub game: &'static str,
    pub variant: &'static str,
    pub nickname: String,
    pub score: i32,
    pub duration_ms: Option<i32>,
    pub meta: serde_json::Value,
    pub legacy_max_tile: Option<i32>,
    pub legacy_moves: Option<i32>,
    pub legacy_board_size: Option<i16>,
}

fn validate_duration_ms(duration_ms: Option<i32>) -> Result<Option<i32>, AppError> {
    if let Some(ms) = duration_ms {
        if !(0..=MAX_DURATION_MS).contains(&ms) {
            return Err(AppError::BadRequest("对局时长超出合理范围"));
        }
    }
    Ok(duration_ms)
}

fn resolve_variant(
    plugin: &dyn ArcadeGamePlugin,
    variant: Option<&str>,
    board_size: Option<i16>,
) -> Result<&'static str, AppError> {
    let legacy_variant = plugin.resolve_legacy_variant(board_size)?;
    let requested = variant.map(str::trim).filter(|raw| !raw.is_empty());

    match (requested, legacy_variant) {
        (Some(req), Some(legacy)) => {
            let matched = plugin
                .variants()
                .iter()
                .copied()
                .find(|candidate| *candidate == req)
                .ok_or(AppError::BadRequest("不支持的游戏模式"))?;
            if matched != legacy {
                return Err(AppError::BadRequest("游戏模式参数冲突"));
            }
            Ok(matched)
        }
        (Some(req), None) => plugin
            .variants()
            .iter()
            .copied()
            .find(|candidate| *candidate == req)
            .ok_or(AppError::BadRequest("不支持的游戏模式")),
        (None, Some(legacy)) => plugin
            .variants()
            .iter()
            .copied()
            .find(|candidate| *candidate == legacy)
            .ok_or(AppError::BadRequest("不支持的游戏模式")),
        (None, None) => Ok(plugin.default_variant()),
    }
}

/// 解析查询参数中的游戏模式（优先 `variant`，向下兼容旧版 `board_size`）。
pub fn resolve_query_variant(
    game: &str,
    variant: Option<&str>,
    board_size: Option<i16>,
) -> Result<&'static str, AppError> {
    let plugin = find_plugin(game)?;
    resolve_variant(plugin, variant, board_size)
}

async fn load_config_map(
    db: &DatabaseConnection,
) -> Result<HashMap<String, arcade_game_configs::Model>, AppError> {
    let rows = repo::arcade::list_game_configs(db).await?;
    Ok(rows.into_iter().map(|row| (row.game.clone(), row)).collect())
}

async fn ensure_game_enabled(db: &DatabaseConnection, game: &str) -> Result<(), AppError> {
    if let Some(cfg) = repo::arcade::find_game_config(db, game).await? {
        if !cfg.enabled {
            return Err(AppError::NotFound);
        }
    }
    Ok(())
}

fn default_sort_order_for_plugin(game: &str) -> i32 {
    PLUGINS
        .iter()
        .position(|plugin| plugin.id() == game)
        .unwrap_or(0) as i32
}

async fn build_variant_stats(
    db: &DatabaseConnection,
    plugin: &dyn ArcadeGamePlugin,
) -> Result<(Vec<ArcadeVariantSummary>, u64, Option<i32>, Option<String>, Option<&'static str>), AppError> {
    let default_variant = plugin.default_variant();
    let variants = plugin.variants();
    let mut variant_stats = Vec::with_capacity(variants.len());
    let mut total_entries: u64 = 0;

    for &variant in variants {
        let count = repo::arcade::count_scores(db, plugin.id(), variant).await?;
        let top = repo::arcade::find_top_score(db, plugin.id(), variant).await?;
        total_entries = total_entries.saturating_add(count);
        let (top_score, top_nickname, top_created_at) = match top {
            Some(row) => (Some(row.score), Some(row.nickname), Some(row.created_at)),
            None => (None, None, None),
        };
        variant_stats.push(ArcadeVariantSummary {
            variant,
            label: plugin.variant_label(variant),
            total_entries: count,
            top_score,
            top_nickname,
            top_created_at,
        });
    }

    // 兼容顶层 topScore/topNickname：优先取默认模式榜首，默认模式暂无记录时回退至最新有成绩的模式
    let headline = variant_stats
        .iter()
        .find(|stat| stat.variant == default_variant && stat.top_score.is_some())
        .or_else(|| {
            variant_stats
                .iter()
                .filter(|stat| stat.top_score.is_some())
                .max_by_key(|stat| stat.top_created_at)
        });
    let (top_score, top_nickname, top_variant) = match headline {
        Some(stat) => (stat.top_score, stat.top_nickname.clone(), Some(stat.variant)),
        None => (None, None, None),
    };
    Ok((variant_stats, total_entries, top_score, top_nickname, top_variant))
}

/// 列出所有已上架电玩游戏及其全模式大厅统计数据（含排序、说明 HTML、分模式榜首与总记录数）。
pub async fn list_games(db: &DatabaseConnection) -> Result<ArcadeCatalogResponse, AppError> {
    let configs = load_config_map(db).await?;
    let mut games_with_idx = Vec::with_capacity(PLUGINS.len());

    for (idx, plugin) in PLUGINS.iter().enumerate() {
        let cfg = configs.get(plugin.id());
        let enabled = cfg.map(|c| c.enabled).unwrap_or(true);
        if !enabled {
            continue;
        }
        let sort_order = cfg.map(|c| c.sort_order).unwrap_or(idx as i32);
        let guide_html = cfg.map(|c| c.guide_html.clone()).unwrap_or_default();
        let (variant_stats, total_entries, top_score, top_nickname, top_variant) =
            build_variant_stats(db, *plugin).await?;

        games_with_idx.push((
            sort_order,
            idx,
            ArcadeGameCatalogItem {
                id: plugin.id(),
                name: plugin.name(),
                subtitle: plugin.subtitle(),
                tag: plugin.tag(),
                default_variant: plugin.default_variant(),
                variants: plugin.variants(),
                score_label: plugin.score_label(),
                score_unit: plugin.score_unit(),
                sort_order,
                guide_html,
                total_entries,
                top_score,
                top_nickname,
                top_variant,
                variant_stats,
            },
        ));
    }

    games_with_idx.sort_by_key(|(order, idx, _)| (*order, *idx));
    let games = games_with_idx.into_iter().map(|(_, _, item)| item).collect();
    Ok(ArcadeCatalogResponse { games })
}

/// 列出全部已上架电玩游戏各模式的当前榜首（第 #1 名）纪录；已下架或无成绩的模式不输出。
pub async fn list_top_champions(
    db: &DatabaseConnection,
) -> Result<Vec<ArcadeChampionRecord>, AppError> {
    let configs = load_config_map(db).await?;
    let mut champions = Vec::new();
    for plugin in PLUGINS {
        if configs.get(plugin.id()).is_some_and(|c| !c.enabled) {
            continue;
        }
        let variants = plugin.variants();
        let multi_variant = variants.len() > 1;
        for &variant in variants {
            if let Some(top) = repo::arcade::find_top_score(db, plugin.id(), variant).await? {
                champions.push(ArcadeChampionRecord {
                    game_id: plugin.id(),
                    game_name: plugin.name(),
                    variant,
                    variant_label: plugin.variant_label(variant),
                    multi_variant,
                    nickname: top.nickname,
                    score: top.score,
                    score_unit: plugin.score_unit(),
                    created_at: top.created_at,
                });
            }
        }
    }
    Ok(champions)
}

/// 通用成绩提交校验：检查游戏插件存在性、昵称、对局时长、模式变体并委托对应插件执行反作弊校验。
pub fn validate_submission(
    game: &str,
    input: &SubmitArcadeScoreInput,
) -> Result<ValidatedArcadeScore, AppError> {
    let plugin = find_plugin(game)?;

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

    validate_duration_ms(input.duration_ms)?;

    if let Some(meta) = &input.meta {
        if !meta.is_null() && !meta.is_object() {
            return Err(AppError::BadRequest("成绩扩展数据格式无效"));
        }
    }

    let variant = resolve_variant(plugin, input.variant.as_deref(), input.board_size)?;
    let payload = plugin.validate_payload(variant, input)?;
    validate_duration_ms(payload.duration_ms)?;

    Ok(ValidatedArcadeScore {
        game: plugin.id(),
        variant,
        nickname,
        score: payload.score,
        duration_ms: payload.duration_ms,
        meta: payload.meta,
        legacy_max_tile: payload.legacy_max_tile,
        legacy_moves: payload.legacy_moves,
        legacy_board_size: payload.legacy_board_size,
    })
}

/// 获取指定游戏及模式变体的排行榜（下架游戏返回 404）。
pub async fn leaderboard(
    db: &DatabaseConnection,
    game: &str,
    variant: Option<&str>,
    limit: u64,
) -> Result<ArcadeLeaderboardResponse, AppError> {
    let plugin = find_plugin(game)?;
    ensure_game_enabled(db, plugin.id()).await?;
    let variant = resolve_variant(plugin, variant, None)?;
    let rows = repo::arcade::list_top_scores(db, plugin.id(), variant, limit).await?;
    let total_entries = repo::arcade::count_scores(db, plugin.id(), variant).await?;
    let items = rows
        .into_iter()
        .enumerate()
        .map(|(idx, model)| ArcadeScoreEntry::from_model(model, (idx + 1) as u64))
        .collect();
    Ok(ArcadeLeaderboardResponse {
        game: plugin.id().to_owned(),
        variant: variant.to_owned(),
        score_label: plugin.score_label(),
        score_unit: plugin.score_unit(),
        items,
        total_entries,
    })
}

/// 校验并提交一条游戏成绩（按 `game + variant + lower(nickname)` 择优保留最高分防刷榜），
/// 返回生效的最佳记录、当前排名与最新 Top 榜单。
pub async fn submit_score(
    db: &DatabaseConnection,
    game: &str,
    input: SubmitArcadeScoreInput,
    ip_hash: String,
) -> Result<SubmitArcadeScoreResponse, AppError> {
    let validated = validate_submission(game, &input)?;
    ensure_game_enabled(db, validated.game).await?;
    let tx = db.begin().await?;

    let mut existing = repo::arcade::find_player_scores(
        &tx,
        validated.game,
        validated.variant,
        &validated.nickname,
    )
    .await?;

    // 清理可能残余的同昵称历史低分重复行，确保单玩家仅占 1 席
    if existing.len() > 1 {
        let stale_ids = existing.split_off(1).into_iter().map(|row| row.id).collect();
        repo::arcade::delete_scores_by_ids(&tx, stale_ids).await?;
    }

    let create_payload = repo::arcade::CreateArcadeScore {
        game: validated.game.to_owned(),
        variant: validated.variant.to_owned(),
        nickname: validated.nickname,
        score: validated.score,
        duration_ms: validated.duration_ms,
        meta: validated.meta,
        max_tile: validated.legacy_max_tile,
        moves: validated.legacy_moves,
        board_size: validated.legacy_board_size,
        ip_hash,
    };

    let (active_row, record_status, previous_best_score) = match existing.into_iter().next() {
        None => {
            let inserted = repo::arcade::insert_score(&tx, create_payload).await?;
            (inserted, ScoreRecordStatus::Created, None)
        }
        Some(best) if validated.score > best.score => {
            let prev = best.score;
            let updated = repo::arcade::update_score(
                &tx,
                best.id,
                create_payload,
                Utc::now().fixed_offset(),
            )
            .await?;
            (updated, ScoreRecordStatus::Improved, Some(prev))
        }
        Some(best) => {
            let prev = best.score;
            (best, ScoreRecordStatus::KeptBest, Some(prev))
        }
    };

    let rank = repo::arcade::rank_of_score(
        &tx,
        validated.game,
        validated.variant,
        active_row.score,
        active_row.created_at,
    )
    .await?;
    let total_entries = repo::arcade::count_scores(&tx, validated.game, validated.variant).await?;
    let top_rows =
        repo::arcade::list_top_scores(&tx, validated.game, validated.variant, TOP_LIMIT).await?;
    tx.commit().await?;

    let leaderboard = top_rows
        .into_iter()
        .enumerate()
        .map(|(idx, model)| ArcadeScoreEntry::from_model(model, (idx + 1) as u64))
        .collect();

    Ok(SubmitArcadeScoreResponse {
        entry: ArcadeScoreEntry::from_model(active_row, rank),
        leaderboard,
        total_entries,
        record_status,
        previous_best_score,
    })
}

/* ==================== 管理后台电玩厅配置与榜单管理 ==================== */

fn validate_config_input(
    game: &str,
    input: &UpdateArcadeGameConfigInput,
) -> Result<(i32, String, String), AppError> {
    let sort_order = input
        .sort_order
        .unwrap_or_else(|| default_sort_order_for_plugin(game));
    if !(-999..=999).contains(&sort_order) {
        return Err(AppError::BadRequest("排序权重需在 -999 至 999 之间"));
    }
    let trimmed = input.guide_source.trim();
    if trimmed.chars().count() > MAX_GUIDE_SOURCE_CHARS {
        return Err(AppError::BadRequest("游戏说明内容不能超过 20000 字"));
    }
    let guide_source = if trimmed.is_empty() {
        String::new()
    } else {
        input.guide_source.clone()
    };
    let guide_html = if guide_source.trim().is_empty() {
        String::new()
    } else {
        markup::render(&guide_source).html
    };
    Ok((sort_order, guide_source, guide_html))
}

async fn build_admin_game_item(
    db: &DatabaseConnection,
    plugin: &dyn ArcadeGamePlugin,
    default_idx: usize,
    cfg: Option<&arcade_game_configs::Model>,
) -> Result<AdminArcadeGameItem, AppError> {
    let (variant_stats, total_entries, top_score, top_nickname, top_variant) =
        build_variant_stats(db, plugin).await?;
    let latest_score_at = repo::arcade::latest_score_at_for_game(db, plugin.id()).await?;
    let variants = plugin
        .variants()
        .iter()
        .map(|&v| AdminArcadeVariantOption {
            id: v,
            label: plugin.variant_label(v),
        })
        .collect();

    Ok(AdminArcadeGameItem {
        id: plugin.id(),
        name: plugin.name(),
        subtitle: plugin.subtitle(),
        tag: plugin.tag(),
        default_variant: plugin.default_variant(),
        variants,
        score_label: plugin.score_label(),
        score_unit: plugin.score_unit(),
        enabled: cfg.map(|c| c.enabled).unwrap_or(true),
        sort_order: cfg.map(|c| c.sort_order).unwrap_or(default_idx as i32),
        guide_source: cfg.map(|c| c.guide_source.clone()).unwrap_or_default(),
        guide_html: cfg.map(|c| c.guide_html.clone()).unwrap_or_default(),
        updated_at: cfg.map(|c| c.updated_at),
        total_entries,
        top_score,
        top_nickname,
        top_variant,
        latest_score_at,
        variant_stats,
    })
}

/// 管理端：列出全部已注册游戏（含已下架项）的配置、玩法说明源码与统计摘要。
pub async fn admin_list_games(
    db: &DatabaseConnection,
) -> Result<AdminArcadeOverviewResponse, AppError> {
    let configs = load_config_map(db).await?;
    let mut rows = Vec::with_capacity(PLUGINS.len());
    let mut enabled_games: usize = 0;
    let mut total_entries: u64 = 0;

    for (idx, plugin) in PLUGINS.iter().enumerate() {
        let cfg = configs.get(plugin.id());
        let item = build_admin_game_item(db, *plugin, idx, cfg).await?;
        if item.enabled {
            enabled_games += 1;
        }
        total_entries = total_entries.saturating_add(item.total_entries);
        rows.push((item.sort_order, idx, item));
    }

    rows.sort_by_key(|(order, idx, _)| (*order, *idx));
    let games = rows.into_iter().map(|(_, _, item)| item).collect();
    let unique_players = repo::arcade::count_distinct_players(db).await?;

    Ok(AdminArcadeOverviewResponse {
        total_games: PLUGINS.len(),
        enabled_games,
        total_entries,
        unique_players,
        games,
    })
}

/// 管理端：更新指定游戏的上架状态、排序权重与 LianMarkup 玩法/制作说明。
pub async fn admin_update_game_config(
    db: &DatabaseConnection,
    game: &str,
    input: UpdateArcadeGameConfigInput,
) -> Result<AdminArcadeGameItem, AppError> {
    let plugin = find_plugin(game)?;
    let (sort_order, guide_source, guide_html) = validate_config_input(plugin.id(), &input)?;
    let saved = repo::arcade::upsert_game_config(
        db,
        repo::arcade::UpsertArcadeGameConfig {
            game: plugin.id().to_owned(),
            enabled: input.enabled,
            sort_order,
            guide_source,
            guide_html,
        },
    )
    .await?;
    let default_idx = PLUGINS
        .iter()
        .position(|p| p.id() == plugin.id())
        .unwrap_or(0);
    build_admin_game_item(db, plugin, default_idx, Some(&saved)).await
}

/// 管理端：分页查询电玩厅游玩/上榜记录（支持按游戏、模式、玩家昵称搜索与多维排序）。
pub async fn admin_list_scores(
    db: &DatabaseConnection,
    query: AdminArcadeScoresQuery,
) -> Result<AdminArcadeScoresResponse, AppError> {
    let game_filter = query
        .game
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(str::to_owned);
    if let Some(ref g) = game_filter {
        find_plugin(g)?;
    }

    let variant_filter = query
        .variant
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(str::to_owned);
    if let (Some(g), Some(v)) = (&game_filter, &variant_filter) {
        let plugin = find_plugin(g)?;
        if !plugin.variants().contains(&v.as_str()) {
            return Err(AppError::BadRequest("不支持的游戏模式"));
        }
    }

    let sort = match query.sort.as_deref().unwrap_or("newest") {
        "score_desc" => repo::arcade::AdminScoreSort::ScoreDesc,
        "oldest" => repo::arcade::AdminScoreSort::Oldest,
        _ => repo::arcade::AdminScoreSort::Newest,
    };
    let page = query.page.unwrap_or(1).max(1);
    let page_size = query.page_size.unwrap_or(20).clamp(5, 100);

    let filter = repo::arcade::AdminScoreFilter {
        game: game_filter,
        variant: variant_filter,
        query: query.q,
        sort: Some(sort),
        page,
        page_size,
    };

    let (rows, total) = repo::arcade::list_admin_scores(db, &filter).await?;
    let mut items = Vec::with_capacity(rows.len());
    for row in rows {
        let plugin = find_plugin(&row.game).ok();
        let rank =
            repo::arcade::rank_of_score(db, &row.game, &row.variant, row.score, row.created_at)
                .await?;
        let game_name = plugin
            .map(|p| p.name().to_owned())
            .unwrap_or_else(|| row.game.clone());
        let variant_label = plugin
            .map(|p| {
                let lbl = p.variant_label(&row.variant);
                if lbl.is_empty() {
                    row.variant.clone()
                } else {
                    lbl.to_owned()
                }
            })
            .unwrap_or_else(|| row.variant.clone());
        let ip_hash_short: String = row.ip_hash.chars().take(8).collect();

        items.push(AdminArcadeScoreItem {
            id: row.id,
            game: row.game,
            game_name,
            variant: row.variant,
            variant_label,
            nickname: row.nickname,
            score: row.score,
            score_label: plugin.map(|p| p.score_label()).unwrap_or("得分"),
            score_unit: plugin.map(|p| p.score_unit()).unwrap_or("分"),
            duration_ms: row.duration_ms,
            meta: row.meta,
            ip_hash_short,
            created_at: row.created_at,
            rank,
        });
    }

    let total_pages = if total == 0 {
        1
    } else {
        total.div_ceil(page_size)
    };

    Ok(AdminArcadeScoresResponse {
        items,
        total,
        page,
        page_size,
        total_pages,
    })
}

/// 管理端：删除单条上榜成绩。
pub async fn admin_delete_score(db: &DatabaseConnection, id: Uuid) -> Result<(), AppError> {
    let deleted = repo::arcade::delete_score_by_id(db, id).await?;
    if deleted == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

/// 管理端：批量删除选中的上榜成绩。
pub async fn admin_batch_delete_scores(
    db: &DatabaseConnection,
    input: BatchDeleteArcadeScoresInput,
) -> Result<DeleteArcadeScoresResult, AppError> {
    if input.ids.is_empty() {
        return Err(AppError::BadRequest("请至少选择一条记录"));
    }
    if input.ids.len() > MAX_BATCH_DELETE_SCORES {
        return Err(AppError::BadRequest("单次最多批量删除 200 条记录"));
    }
    let deleted = repo::arcade::delete_scores_by_ids(db, input.ids).await?;
    Ok(DeleteArcadeScoresResult { deleted })
}

/// 管理端：清空指定游戏（或指定模式）的全部榜单记录。
pub async fn admin_clear_scores(
    db: &DatabaseConnection,
    game: &str,
    input: ClearArcadeScoresInput,
) -> Result<DeleteArcadeScoresResult, AppError> {
    let plugin = find_plugin(game)?;
    let variant = match input
        .variant
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
    {
        Some(v) => Some(resolve_variant(plugin, Some(v), None)?),
        None => None,
    };
    let deleted = repo::arcade::delete_scores_by_game(db, plugin.id(), variant).await?;
    Ok(DeleteArcadeScoresResult { deleted })
}

#[cfg(test)]
mod tests {
    use super::*;
    use sakura_2048::GAME_2048;

    fn mk_legacy_input(
        nickname: &str,
        score: i32,
        max_tile: i32,
        moves: i32,
        board_size: Option<i16>,
    ) -> SubmitArcadeScoreInput {
        SubmitArcadeScoreInput {
            nickname: nickname.to_owned(),
            score,
            variant: None,
            duration_ms: None,
            meta: None,
            max_tile: Some(max_tile),
            moves: Some(moves),
            board_size,
        }
    }

    fn mk_meta_input(
        nickname: &str,
        score: i32,
        variant: Option<&str>,
        duration_ms: Option<i32>,
        meta: serde_json::Value,
    ) -> SubmitArcadeScoreInput {
        SubmitArcadeScoreInput {
            nickname: nickname.to_owned(),
            score,
            variant: variant.map(str::to_owned),
            duration_ms,
            meta: Some(meta),
            max_tile: None,
            moves: None,
            board_size: None,
        }
    }

    #[test]
    fn registry_finds_2048_plugin_and_rejects_unknown_game() {
        let plugin = find_plugin(GAME_2048).expect("2048 plugin must be registered");
        assert_eq!(plugin.id(), "2048");
        assert_eq!(plugin.name(), "夜樱 2048");
        assert_eq!(
            plugin.subtitle(),
            "滑动合并相同数字，在大盘或经典棋盘里挑战更高分数"
        );
        assert_eq!(plugin.tag(), "益智");
        assert_eq!(plugin.default_variant(), "8x8");
        assert_eq!(plugin.variants(), &["8x8", "4x4"]);
        assert_eq!(plugin.score_label(), "得分");

        let plugin_1999 = find_plugin(sakura_1999::GAME_1999).expect("1999 plugin must be registered");
        assert_eq!(plugin_1999.id(), "1999");
        assert_eq!(plugin_1999.name(), "夜樱 1999");
        assert_eq!(
            plugin_1999.subtitle(),
            "结合数字推理与打怪升级，从低到高清空整盘怪物"
        );
        assert_eq!(plugin_1999.tag(), "扫雷");
        assert_eq!(plugin_1999.default_variant(), "classic");
        assert_eq!(plugin_1999.variants(), &["classic", "expert"]);
        assert_eq!(plugin_1999.score_label(), "得分");

        let plugin_2002 = find_plugin(sakura_2002::GAME_2002).expect("2002 plugin must be registered");
        assert_eq!(plugin_2002.id(), "2002");
        assert_eq!(plugin_2002.name(), "夜樱 2002");
        assert_eq!(
            plugin_2002.subtitle(),
            "敲出屏幕上的英文单词发射激光，在目标撞线前守住防线"
        );
        assert_eq!(plugin_2002.tag(), "打字");
        assert_eq!(plugin_2002.default_variant(), "geek");
        assert_eq!(plugin_2002.variants(), &["geek", "starlight"]);
        assert_eq!(plugin_2002.score_label(), "得分");
        assert_eq!(plugin_2002.score_unit(), "分");

        let plugin_2067 = find_plugin(sakura_2067::GAME_2067).expect("2067 plugin must be registered");
        assert_eq!(plugin_2067.id(), "2067");
        assert_eq!(plugin_2067.name(), "夜樱 2067");
        assert_eq!(plugin_2067.tag(), "图灵机");
        assert_eq!(plugin_2067.default_variant(), "infinite");
        assert_eq!(plugin_2067.variants(), &["infinite"]);
        assert_eq!(plugin_2067.variant_label("infinite"), "无限纸带");
        assert_eq!(plugin_2067.score_label(), "步数");
        assert_eq!(plugin_2067.score_unit(), "步");

        let err = find_plugin("unknown-game").err().expect("unknown game must fail");
        assert!(matches!(err, AppError::NotFound));
    }

    #[test]
    fn resolves_variants_and_rejects_invalid_or_conflicting_modes() {
        assert_eq!(resolve_query_variant("2048", None, None).unwrap(), "8x8");
        assert_eq!(resolve_query_variant("2048", Some("4x4"), None).unwrap(), "4x4");
        assert_eq!(resolve_query_variant("2048", Some("8x8"), Some(8)).unwrap(), "8x8");
        assert_eq!(resolve_query_variant("2048", None, Some(4)).unwrap(), "4x4");
        assert_eq!(resolve_query_variant("2048", Some("   "), Some(4)).unwrap(), "4x4");

        assert!(matches!(
            resolve_query_variant("unknown", None, None),
            Err(AppError::NotFound)
        ));
        assert!(matches!(
            resolve_query_variant("2048", Some("6x6"), None),
            Err(AppError::BadRequest("不支持的游戏模式"))
        ));
        assert!(matches!(
            resolve_query_variant("2048", None, Some(6)),
            Err(AppError::BadRequest("不支持的棋盘尺寸"))
        ));
        assert!(matches!(
            resolve_query_variant("2048", Some("4x4"), Some(8)),
            Err(AppError::BadRequest("游戏模式参数冲突"))
        ));
    }

    #[test]
    fn accepts_both_new_meta_json_and_legacy_top_level_2048_payloads() {
        // Legacy top-level format
        let minimal = validate_submission(
            GAME_2048,
            &mk_legacy_input("  夜樱\t访客\n ", 4, 4, 1, None),
        )
        .unwrap();
        assert_eq!(minimal.game, "2048");
        assert_eq!(minimal.variant, "8x8");
        assert_eq!(minimal.nickname, "夜樱访客");
        assert_eq!(minimal.legacy_board_size, Some(8));
        assert_eq!(minimal.legacy_max_tile, Some(4));
        assert_eq!(minimal.legacy_moves, Some(1));
        assert_eq!(minimal.meta, serde_json::json!({ "maxTile": 4, "moves": 1 }));

        // Legacy 4x4 board_size
        let lucky_eight =
            validate_submission(GAME_2048, &mk_legacy_input("Lucky", 8, 8, 1, Some(4))).unwrap();
        assert_eq!(lucky_eight.variant, "4x4");
        assert_eq!(lucky_eight.legacy_board_size, Some(4));

        // New generic meta payload with camelCase maxTile + durationMs + extraneous untrusted key stripped
        let generic = validate_submission(
            GAME_2048,
            &mk_meta_input(
                "Sakurine",
                24_860,
                Some("8x8"),
                Some(128_500),
                serde_json::json!({ "maxTile": 2048, "moves": 860, "extra": "ignored" }),
            ),
        )
        .unwrap();
        assert_eq!(generic.variant, "8x8");
        assert_eq!(generic.score, 24_860);
        assert_eq!(generic.duration_ms, Some(128_500));
        assert_eq!(
            generic.meta,
            serde_json::json!({ "maxTile": 2048, "moves": 860 })
        );
        assert_eq!(generic.legacy_max_tile, Some(2048));
        assert_eq!(generic.legacy_moves, Some(860));
        assert_eq!(generic.legacy_board_size, Some(8));

        // New generic meta payload with snake_case max_tile
        let snake_meta = validate_submission(
            GAME_2048,
            &mk_meta_input(
                "夜樱",
                128,
                Some("4x4"),
                Some(0),
                serde_json::json!({ "max_tile": 64, "moves": 30 }),
            ),
        )
        .unwrap();
        assert_eq!(snake_meta.variant, "4x4");
        assert_eq!(snake_meta.legacy_board_size, Some(4));
        assert_eq!(snake_meta.meta, serde_json::json!({ "maxTile": 64, "moves": 30 }));

        // Exact 24 Unicode chars accepted
        let nick_24 = "樱".repeat(24);
        assert!(validate_submission(GAME_2048, &mk_legacy_input(&nick_24, 128, 64, 30, None)).is_ok());
    }

    #[test]
    fn rejects_unknown_game_and_invalid_variant_or_duration_or_meta_shape() {
        let valid_2048 = mk_legacy_input("玩家", 16, 8, 4, None);
        assert!(matches!(
            validate_submission("survivor", &valid_2048),
            Err(AppError::NotFound)
        ));

        let bad_variant = mk_meta_input(
            "玩家",
            16,
            Some("16x16"),
            None,
            serde_json::json!({ "maxTile": 8, "moves": 4 }),
        );
        assert!(matches!(
            validate_submission(GAME_2048, &bad_variant),
            Err(AppError::BadRequest("不支持的游戏模式"))
        ));

        let bad_duration_neg = mk_meta_input(
            "玩家",
            16,
            Some("8x8"),
            Some(-1),
            serde_json::json!({ "maxTile": 8, "moves": 4 }),
        );
        assert!(matches!(
            validate_submission(GAME_2048, &bad_duration_neg),
            Err(AppError::BadRequest("对局时长超出合理范围"))
        ));

        let bad_duration_huge = mk_meta_input(
            "玩家",
            16,
            Some("8x8"),
            Some(86_400_001),
            serde_json::json!({ "maxTile": 8, "moves": 4 }),
        );
        assert!(matches!(
            validate_submission(GAME_2048, &bad_duration_huge),
            Err(AppError::BadRequest("对局时长超出合理范围"))
        ));

        let non_object_meta = mk_meta_input(
            "玩家",
            16,
            Some("8x8"),
            None,
            serde_json::json!(["bad"]),
        );
        assert!(matches!(
            validate_submission(GAME_2048, &non_object_meta),
            Err(AppError::BadRequest("成绩扩展数据格式无效"))
        ));

        // Missing moves in meta + top-level
        let missing_moves = mk_meta_input(
            "玩家",
            16,
            Some("8x8"),
            None,
            serde_json::json!({ "maxTile": 8 }),
        );
        assert!(validate_submission(GAME_2048, &missing_moves).is_err());

        // Mismatched meta vs top-level maxTile
        let conflicting = SubmitArcadeScoreInput {
            nickname: "玩家".to_owned(),
            score: 128,
            variant: Some("8x8".to_owned()),
            duration_ms: None,
            meta: Some(serde_json::json!({ "maxTile": 64, "moves": 30 })),
            max_tile: Some(32),
            moves: Some(30),
            board_size: None,
        };
        assert!(validate_submission(GAME_2048, &conflicting).is_err());
    }

    #[test]
    fn rejects_zero_score_with_friendly_message() {
        let err = validate_submission(GAME_2048, &mk_legacy_input("玩家", 0, 4, 1, None))
            .unwrap_err();
        assert!(matches!(
            err,
            AppError::BadRequest("还没有得分，先滑两步再上榜吧！")
        ));
    }

    #[test]
    fn rejects_invalid_nicknames_and_board_sizes() {
        assert!(validate_submission(GAME_2048, &mk_legacy_input("   \n\t  ", 16, 8, 4, None)).is_err());
        assert!(validate_submission(GAME_2048, &mk_legacy_input(&"花".repeat(25), 16, 8, 4, None)).is_err());
        assert!(validate_submission(GAME_2048, &mk_legacy_input("玩家", 16, 8, 4, Some(6))).is_err());
        assert!(validate_submission(GAME_2048, &mk_legacy_input("玩家", 16, 8, 4, Some(16))).is_err());
    }

    #[test]
    fn rejects_non_power_of_two_and_out_of_range_max_tile() {
        for bad_tile in [0, 1, 2, 3, 6, 12, 100, 2000, 2_097_152] {
            assert!(
                validate_submission(GAME_2048, &mk_legacy_input("玩家", 4096, bad_tile, 1000, None))
                    .is_err(),
                "max_tile={bad_tile} should be rejected"
            );
        }
    }

    #[test]
    fn rejects_odd_scores_and_impossible_score_or_moves_ratios() {
        // Odd score
        assert!(validate_submission(GAME_2048, &mk_legacy_input("玩家", 101, 32, 20, None)).is_err());
        // Negative or > 10_000_000 score
        assert!(validate_submission(GAME_2048, &mk_legacy_input("玩家", -4, 4, 1, None)).is_err());
        assert!(
            validate_submission(GAME_2048, &mk_legacy_input("玩家", 10_000_002, 65536, 100_000, None))
                .is_err()
        );
        // Moves <= 0 or > 200_000
        assert!(validate_submission(GAME_2048, &mk_legacy_input("玩家", 16, 8, 0, None)).is_err());
        assert!(validate_submission(GAME_2048, &mk_legacy_input("玩家", 16, 8, 200_001, None)).is_err());
        // Impossible moves for reaching 2048 (needs >= 510 moves)
        assert!(validate_submission(GAME_2048, &mk_legacy_input("作弊者", 20_000, 2048, 100, None)).is_err());
        // Score below max_tile when max_tile >= 8
        assert!(validate_submission(GAME_2048, &mk_legacy_input("作弊者", 1024, 2048, 600, None)).is_err());
        // Absurd score in 1 move
        assert!(validate_submission(GAME_2048, &mk_legacy_input("作弊者", 9_999_998, 8, 1, None)).is_err());
    }

    #[test]
    fn deserializes_camel_case_and_serializes_generic_dtos() {
        let parsed: SubmitArcadeScoreInput = serde_json::from_value(serde_json::json!({
            "nickname": "夜樱",
            "score": 4096,
            "variant": "8x8",
            "durationMs": 55000,
            "meta": { "maxTile": 256, "moves": 140 }
        }))
        .unwrap();
        assert_eq!(parsed.variant.as_deref(), Some("8x8"));
        assert_eq!(parsed.duration_ms, Some(55000));
        assert!(validate_submission(GAME_2048, &parsed).is_ok());

        let resp = ArcadeLeaderboardResponse {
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
                created_at: chrono::Utc::now().fixed_offset(),
                rank: 1,
            }],
            total_entries: 1,
        };
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["variant"], "8x8");
        assert_eq!(json["scoreLabel"], "得分");
        assert_eq!(json["totalEntries"], 1);
        assert_eq!(json["items"][0]["durationMs"], 55000);
        assert_eq!(json["items"][0]["meta"]["maxTile"], 256);
        assert_eq!(json["items"][0]["maxTile"], 256);
        assert_eq!(json["items"][0]["boardSize"], 8);
        assert_eq!(json["items"][0]["rank"], 1);

        let now = chrono::Utc::now().fixed_offset();
        let catalog = ArcadeCatalogResponse {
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
        };
        let catalog_json = serde_json::to_value(&catalog).unwrap();
        assert_eq!(catalog_json["games"][0]["defaultVariant"], "8x8");
        assert_eq!(catalog_json["games"][0]["scoreLabel"], "得分");
        assert_eq!(catalog_json["games"][0]["totalEntries"], 5);
        assert_eq!(catalog_json["games"][0]["topScore"], 24860);
        assert_eq!(catalog_json["games"][0]["topNickname"], "Sakurine");
        assert_eq!(catalog_json["games"][0]["topVariant"], "8x8");
        assert_eq!(catalog_json["games"][0]["variantStats"][1]["variant"], "4x4");
        assert_eq!(catalog_json["games"][0]["variantStats"][1]["label"], "4×4");
        assert_eq!(catalog_json["games"][0]["variantStats"][1]["topScore"], 12400);

        let champ_4x4 = ArcadeChampionRecord {
            game_id: "2048",
            game_name: "夜樱 2048",
            variant: "4x4",
            variant_label: "4×4",
            multi_variant: true,
            nickname: "Sakurine".to_owned(),
            score: 12400,
            score_unit: "分",
            created_at: now,
        };
        assert_eq!(champ_4x4.display_title(), "夜樱 2048 · 4×4");
        assert_eq!(champ_4x4.target_url(), "/arcade?game=2048&variant=4x4");

        let champ_2099 = ArcadeChampionRecord {
            game_id: "2099",
            game_name: "夜樱 2099",
            variant: "endless",
            variant_label: "闯关升级",
            multi_variant: false,
            nickname: "Sakurine".to_owned(),
            score: 85159,
            score_unit: "分",
            created_at: now,
        };
        assert_eq!(champ_2099.display_title(), "夜樱 2099");
        assert_eq!(champ_2099.target_url(), "/arcade?game=2099");
    }

    #[test]
    fn format_score_thousands_formats_cleanly() {
        assert_eq!(format_score_thousands(0), "0");
        assert_eq!(format_score_thousands(42), "42");
        assert_eq!(format_score_thousands(999), "999");
        assert_eq!(format_score_thousands(1000), "1,000");
        assert_eq!(format_score_thousands(12480), "12,480");
        assert_eq!(format_score_thousands(1234567), "1,234,567");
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
        let improved = SubmitArcadeScoreResponse {
            entry: entry.clone(),
            leaderboard: vec![entry],
            total_entries: 1,
            record_status: ScoreRecordStatus::Improved,
            previous_best_score: Some(84_037),
        };
        let json = serde_json::to_value(&improved).unwrap();
        assert_eq!(json["recordStatus"], "improved");
        assert_eq!(json["previousBestScore"], 84_037);
        assert_eq!(json["totalEntries"], 1);
        assert_eq!(
            serde_json::to_value(ScoreRecordStatus::KeptBest).unwrap(),
            "kept_best"
        );
    }

    #[test]
    fn validates_and_renders_arcade_game_config_input() {
        let valid = UpdateArcadeGameConfigInput {
            enabled: true,
            sort_order: Some(2),
            guide_source: "## 玩法\n\n按 `Space` 推进一步。".to_owned(),
        };
        let (order, src, html) = validate_config_input("2067", &valid).unwrap();
        assert_eq!(order, 2);
        assert!(src.contains("Space"));
        assert!(html.contains("<h2") && html.contains("<code>Space</code>"));

        let blank = UpdateArcadeGameConfigInput {
            enabled: false,
            sort_order: None,
            guide_source: "   \n  ".to_owned(),
        };
        let (def_order, empty_src, empty_html) = validate_config_input("2048", &blank).unwrap();
        assert_eq!(def_order, 0);
        assert!(empty_src.is_empty());
        assert!(empty_html.is_empty());

        let bad_order = UpdateArcadeGameConfigInput {
            enabled: true,
            sort_order: Some(1200),
            guide_source: String::new(),
        };
        assert!(matches!(
            validate_config_input("2048", &bad_order),
            Err(AppError::BadRequest("排序权重需在 -999 至 999 之间"))
        ));

        let too_long = UpdateArcadeGameConfigInput {
            enabled: true,
            sort_order: Some(0),
            guide_source: "测".repeat(MAX_GUIDE_SOURCE_CHARS + 1),
        };
        assert!(matches!(
            validate_config_input("2048", &too_long),
            Err(AppError::BadRequest("游戏说明内容不能超过 20000 字"))
        ));
    }
}
