//! 《夜樱 2048》内置电玩插件：校验棋盘规格、2 的幂方块与步数/得分合理性。

use crate::service::ServiceError;

use super::{ArcadeGamePlugin, SubmitArcadeScoreInput, ValidatedPluginPayload};

pub const GAME_2048: &str = "2048";

const VARIANTS: &[&str] = &["8x8", "4x4"];
const MAX_SCORE: i32 = 10_000_000;
const MIN_MAX_TILE: i32 = 4;
const MAX_MAX_TILE: i32 = 1_048_576;
const MIN_MOVES: i32 = 1;
const MAX_MOVES: i32 = 200_000;

pub struct Sakura2048Plugin;

pub static SAKURA_2048_PLUGIN: Sakura2048Plugin = Sakura2048Plugin;

fn extract_meta_i32(
    meta: Option<&serde_json::Value>,
    keys: &[&str],
    err_msg: &'static str,
) -> Result<Option<i32>, ServiceError> {
    let Some(value) = meta else {
        return Ok(None);
    };
    if value.is_null() {
        return Ok(None);
    }
    let Some(map) = value.as_object() else {
        return Err(ServiceError::BadRequest("成绩扩展数据格式无效"));
    };
    let mut found: Option<i32> = None;
    for key in keys {
        if let Some(raw) = map.get(*key) {
            if raw.is_null() {
                continue;
            }
            let parsed = raw
                .as_i64()
                .and_then(|n| i32::try_from(n).ok())
                .ok_or(ServiceError::BadRequest(err_msg))?;
            if let Some(prev) = found {
                if prev != parsed {
                    return Err(ServiceError::BadRequest(err_msg));
                }
            } else {
                found = Some(parsed);
            }
        }
    }
    Ok(found)
}

fn resolve_metric(
    from_meta: Option<i32>,
    from_top: Option<i32>,
    err_msg: &'static str,
) -> Result<i32, ServiceError> {
    match (from_meta, from_top) {
        (Some(meta_val), Some(top_val)) if meta_val != top_val => {
            Err(ServiceError::BadRequest(err_msg))
        }
        (Some(val), _) | (None, Some(val)) => Ok(val),
        (None, None) => Err(ServiceError::BadRequest(err_msg)),
    }
}

impl ArcadeGamePlugin for Sakura2048Plugin {
    fn id(&self) -> &'static str {
        GAME_2048
    }

    fn name(&self) -> &'static str {
        "夜樱 2048"
    }

    fn subtitle(&self) -> &'static str {
        "滑动合并相同数字，在大盘或经典棋盘里挑战更高分数"
    }

    fn tag(&self) -> &'static str {
        "益智"
    }

    fn default_variant(&self) -> &'static str {
        "8x8"
    }

    fn variants(&self) -> &'static [&'static str] {
        VARIANTS
    }

    fn variant_label(&self, variant: &str) -> &'static str {
        match variant {
            "4x4" => "4×4",
            "8x8" => "8×8",
            _ => "",
        }
    }

    fn score_label(&self) -> &'static str {
        "得分"
    }

    fn resolve_legacy_variant(
        &self,
        board_size: Option<i16>,
    ) -> Result<Option<&'static str>, ServiceError> {
        match board_size {
            None => Ok(None),
            Some(4) => Ok(Some("4x4")),
            Some(8) => Ok(Some("8x8")),
            Some(_) => Err(ServiceError::BadRequest("不支持的棋盘尺寸")),
        }
    }

    fn validate_payload(
        &self,
        variant: &str,
        input: &SubmitArcadeScoreInput,
    ) -> Result<ValidatedPluginPayload, ServiceError> {
        let board_size: i16 = match variant {
            "4x4" => 4,
            "8x8" => 8,
            _ => return Err(ServiceError::BadRequest("不支持的游戏模式")),
        };

        if input.score == 0 {
            return Err(ServiceError::BadRequest("还没有得分，先滑两步再上榜吧！"));
        }
        if input.score < 0 || input.score > MAX_SCORE {
            return Err(ServiceError::BadRequest("得分超出合理范围"));
        }
        if input.score % 2 != 0 {
            return Err(ServiceError::BadRequest("得分数值异常"));
        }

        let meta_max_tile = extract_meta_i32(
            input.meta.as_ref(),
            &["maxTile", "max_tile"],
            "最大方块数值异常",
        )?;
        let max_tile = resolve_metric(meta_max_tile, input.max_tile, "最大方块数值异常")?;

        if max_tile < MIN_MAX_TILE
            || max_tile > MAX_MAX_TILE
            || !(max_tile as u32).is_power_of_two()
        {
            return Err(ServiceError::BadRequest("最大方块数值异常"));
        }

        let meta_moves = extract_meta_i32(input.meta.as_ref(), &["moves"], "步数超出合理范围")?;
        let moves = resolve_metric(meta_moves, input.moves, "步数超出合理范围")?;

        if !(MIN_MOVES..=MAX_MOVES).contains(&moves) {
            return Err(ServiceError::BadRequest("步数超出合理范围"));
        }
        // 即使开局两枚 4 且每步都刷出 4，合成 max_tile 至少需要 max_tile / 4 - 2 步
        let min_moves = ((max_tile / 4) - 2).max(1);
        if moves < min_moves {
            return Err(ServiceError::BadRequest("步数与最大方块不匹配"));
        }

        if max_tile >= 8 && input.score < max_tile {
            return Err(ServiceError::BadRequest("得分与最大方块不匹配"));
        }
        let max_plausible_score =
            (i64::from(moves) * i64::from(max_tile) * 2).min(i64::from(MAX_SCORE)) as i32;
        if input.score > max_plausible_score {
            return Err(ServiceError::BadRequest("得分与步数不匹配"));
        }

        Ok(ValidatedPluginPayload {
            score: input.score,
            duration_ms: input.duration_ms,
            meta: serde_json::json!({
                "maxTile": max_tile,
                "moves": moves,
            }),
            legacy_max_tile: Some(max_tile),
            legacy_moves: Some(moves),
            legacy_board_size: Some(board_size),
        })
    }
}
