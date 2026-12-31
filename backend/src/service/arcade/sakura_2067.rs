//! 《夜樱 2067》内置电玩插件：无限纸带单键 6/7 图灵机漫游步数与统计反作弊校验。

use crate::service::ServiceError;

use super::{ArcadeGamePlugin, SubmitArcadeScoreInput, ValidatedPluginPayload};

pub const GAME_2067: &str = "2067";

const VARIANTS: &[&str] = &["infinite"];
const MAX_STEP_STRIDE: i64 = 4;
const MAX_STEPS: i32 = 500_000;
const MIN_MS_PER_STEP_CEILING: i64 = 15;

pub struct Sakura2067Plugin;

pub static SAKURA_2067_PLUGIN: Sakura2067Plugin = Sakura2067Plugin;

fn require_meta_map<'a>(
    meta: Option<&'a serde_json::Value>,
) -> Result<&'a serde_json::Map<String, serde_json::Value>, ServiceError> {
    meta.and_then(serde_json::Value::as_object)
        .ok_or(ServiceError::BadRequest("成绩扩展数据缺失或格式无效"))
}

fn read_i32_field(
    map: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    err_msg: &'static str,
) -> Result<i32, ServiceError> {
    map.get(key)
        .and_then(serde_json::Value::as_i64)
        .and_then(|v| i32::try_from(v).ok())
        .ok_or(ServiceError::BadRequest(err_msg))
}

fn read_optional_i32_field(
    map: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    default: i32,
    err_msg: &'static str,
) -> Result<i32, ServiceError> {
    match map.get(key) {
        None | Some(serde_json::Value::Null) => Ok(default),
        Some(raw) => raw
            .as_i64()
            .and_then(|v| i32::try_from(v).ok())
            .ok_or(ServiceError::BadRequest(err_msg)),
    }
}

impl ArcadeGamePlugin for Sakura2067Plugin {
    fn id(&self) -> &'static str {
        GAME_2067
    }

    fn name(&self) -> &'static str {
        "夜樱 2067"
    }

    fn subtitle(&self) -> &'static str {
        "单键空格驱动的 6/7 无限纸带图灵机，陪小恋在星夜漫步"
    }

    fn tag(&self) -> &'static str {
        "图灵机"
    }

    fn default_variant(&self) -> &'static str {
        "infinite"
    }

    fn variants(&self) -> &'static [&'static str] {
        VARIANTS
    }

    fn variant_label(&self, variant: &str) -> &'static str {
        match variant {
            "infinite" => "无限纸带",
            _ => "",
        }
    }

    fn score_label(&self) -> &'static str {
        "步数"
    }

    fn score_unit(&self) -> &'static str {
        "步"
    }

    fn validate_payload(
        &self,
        variant: &str,
        input: &SubmitArcadeScoreInput,
    ) -> Result<ValidatedPluginPayload, ServiceError> {
        if variant != "infinite" {
            return Err(ServiceError::BadRequest("不支持的游戏模式"));
        }

        let steps = input.score;
        if steps <= 0 {
            return Err(ServiceError::BadRequest(
                "还没有出发，先按几下空格陪小恋走走吧！",
            ));
        }
        if steps > MAX_STEPS {
            return Err(ServiceError::BadRequest("步数超出合理范围"));
        }

        let map = require_meta_map(input.meta.as_ref())?;

        let flips = read_optional_i32_field(map, "flips", steps, "翻转次数异常")?;
        if flips != steps {
            return Err(ServiceError::BadRequest("翻转次数与步数不匹配"));
        }

        let six_count = read_i32_field(map, "sixCount", "数字 6 计数异常")?;
        let seven_count = read_i32_field(map, "sevenCount", "数字 7 计数异常")?;
        if six_count < 0 || seven_count < 0 {
            return Err(ServiceError::BadRequest("纸带数字计数超出合理范围"));
        }
        if i64::from(six_count) + i64::from(seven_count) != i64::from(steps) {
            return Err(ServiceError::BadRequest("纸带数字计数与总步数不匹配"));
        }

        let max_distance = read_optional_i32_field(map, "maxDistance", 0, "最远探索距离异常")?;
        let max_plausible_dist = i64::from(steps) * MAX_STEP_STRIDE;
        if max_distance < 0 || i64::from(max_distance) > max_plausible_dist {
            return Err(ServiceError::BadRequest("最远探索距离与步数不匹配"));
        }

        let auto_steps = read_optional_i32_field(map, "autoSteps", 0, "自动漫游步数异常")?;
        if auto_steps < 0 || auto_steps > steps {
            return Err(ServiceError::BadRequest("自动漫游步数超出合理范围"));
        }

        if let Some(ms) = input.duration_ms {
            if steps >= 30 {
                let min_plausible_ms = i64::from(steps - 10) * MIN_MS_PER_STEP_CEILING;
                if i64::from(ms) < min_plausible_ms {
                    return Err(ServiceError::BadRequest("步数与对局时长不匹配"));
                }
            }
        }

        Ok(ValidatedPluginPayload {
            score: steps,
            duration_ms: input.duration_ms,
            meta: serde_json::json!({
                "flips": flips,
                "maxDistance": max_distance,
                "sixCount": six_count,
                "sevenCount": seven_count,
                "autoSteps": auto_steps,
            }),
            legacy_max_tile: None,
            legacy_moves: None,
            legacy_board_size: None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::arcade::validate_submission;

    fn sample_input(
        variant: Option<&str>,
        score: i32,
        meta: Option<serde_json::Value>,
        duration_ms: Option<i32>,
    ) -> SubmitArcadeScoreInput {
        SubmitArcadeScoreInput {
            nickname: "Lya".to_owned(),
            score,
            variant: variant.map(str::to_owned),
            duration_ms,
            meta,
            max_tile: None,
            moves: None,
            board_size: None,
        }
    }

    #[test]
    fn accepts_valid_infinite_run_and_normalizes_meta() {
        let input = sample_input(
            Some("infinite"),
            206,
            Some(serde_json::json!({
                "flips": 206,
                "maxDistance": 148,
                "sixCount": 109,
                "sevenCount": 97,
                "autoSteps": 80,
                "untrusted": true
            })),
            Some(92_000),
        );
        let validated = validate_submission(GAME_2067, &input).expect("valid infinite run");
        assert_eq!(validated.game, "2067");
        assert_eq!(validated.variant, "infinite");
        assert_eq!(validated.score, 206);
        assert_eq!(validated.duration_ms, Some(92_000));
        assert_eq!(
            validated.meta,
            serde_json::json!({
                "flips": 206,
                "maxDistance": 148,
                "sixCount": 109,
                "sevenCount": 97,
                "autoSteps": 80,
            })
        );
    }

    #[test]
    fn accepts_default_variant_with_optional_defaults() {
        let input = sample_input(
            None,
            67,
            Some(serde_json::json!({
                "sixCount": 39,
                "sevenCount": 28,
                "maxDistance": 54
            })),
            Some(31_000),
        );
        let validated = validate_submission(GAME_2067, &input).expect("valid default infinite run");
        assert_eq!(validated.variant, "infinite");
        assert_eq!(validated.score, 67);
        assert_eq!(
            validated.meta,
            serde_json::json!({
                "flips": 67,
                "maxDistance": 54,
                "sixCount": 39,
                "sevenCount": 28,
                "autoSteps": 0,
            })
        );
    }

    #[test]
    fn rejects_unsupported_variant_zero_or_huge_steps() {
        let old_ring = sample_input(
            Some("ring"),
            10,
            Some(serde_json::json!({ "sixCount": 6, "sevenCount": 4 })),
            Some(5_000),
        );
        assert!(matches!(
            validate_submission(GAME_2067, &old_ring),
            Err(ServiceError::BadRequest("不支持的游戏模式"))
        ));

        for bad in [0, -5] {
            let input = sample_input(
                Some("infinite"),
                bad,
                Some(serde_json::json!({ "sixCount": 0, "sevenCount": 0 })),
                None,
            );
            assert!(matches!(
                validate_submission(GAME_2067, &input),
                Err(ServiceError::BadRequest(
                    "还没有出发，先按几下空格陪小恋走走吧！"
                ))
            ));
        }

        let too_many = sample_input(
            Some("infinite"),
            500_001,
            Some(serde_json::json!({ "sixCount": 250_000, "sevenCount": 250_001 })),
            Some(20_000_000),
        );
        assert!(validate_submission(GAME_2067, &too_many).is_err());
    }

    #[test]
    fn rejects_inconsistent_counts_distance_or_duration() {
        let bad_sum = sample_input(
            Some("infinite"),
            10,
            Some(serde_json::json!({ "sixCount": 6, "sevenCount": 3 })),
            Some(5_000),
        );
        assert!(validate_submission(GAME_2067, &bad_sum).is_err());

        let bad_flips = sample_input(
            Some("infinite"),
            10,
            Some(serde_json::json!({ "flips": 9, "sixCount": 5, "sevenCount": 5 })),
            Some(5_000),
        );
        assert!(validate_submission(GAME_2067, &bad_flips).is_err());

        let bad_dist = sample_input(
            Some("infinite"),
            10,
            Some(serde_json::json!({ "sixCount": 10, "sevenCount": 0, "maxDistance": 41 })),
            Some(5_000),
        );
        assert!(validate_submission(GAME_2067, &bad_dist).is_err());

        let bad_auto = sample_input(
            Some("infinite"),
            10,
            Some(serde_json::json!({ "sixCount": 5, "sevenCount": 5, "autoSteps": 11 })),
            Some(5_000),
        );
        assert!(validate_submission(GAME_2067, &bad_auto).is_err());

        let too_fast = sample_input(
            Some("infinite"),
            1_000,
            Some(serde_json::json!({ "sixCount": 500, "sevenCount": 500, "maxDistance": 120 })),
            Some(100),
        );
        assert!(matches!(
            validate_submission(GAME_2067, &too_fast),
            Err(ServiceError::BadRequest("步数与对局时长不匹配"))
        ));
    }
}
