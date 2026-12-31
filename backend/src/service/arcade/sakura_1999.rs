//! 《夜樱 1999》内置电玩插件：星图魔物扫雷与 5 阶星灵推理收服成绩校验。

use crate::service::ServiceError;

use super::{ArcadeGamePlugin, SubmitArcadeScoreInput, ValidatedPluginPayload};

pub const GAME_1999: &str = "1999";

const VARIANTS: &[&str] = &["classic", "expert"];
const CLASSIC_TOTAL_MONSTERS: i32 = 35;
const EXPERT_TOTAL_MONSTERS: i32 = 52;

const MAX_SCORE: i32 = 500_000;
const MIN_LEVEL: i32 = 1;
const MAX_LEVEL: i32 = 5;
const MAX_DEFEATED: i32 = 60;
const MAX_HP_LEFT: i32 = 10;
const MAX_MISTAKES: i32 = 30;

pub struct Sakura1999Plugin;

pub static SAKURA_1999_PLUGIN: Sakura1999Plugin = Sakura1999Plugin;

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

fn read_optional_bool_field(
    map: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    default: bool,
    err_msg: &'static str,
) -> Result<bool, ServiceError> {
    match map.get(key) {
        None | Some(serde_json::Value::Null) => Ok(default),
        Some(raw) => raw.as_bool().ok_or(ServiceError::BadRequest(err_msg)),
    }
}

impl ArcadeGamePlugin for Sakura1999Plugin {
    fn id(&self) -> &'static str {
        GAME_1999
    }

    fn name(&self) -> &'static str {
        "夜樱 1999"
    }

    fn subtitle(&self) -> &'static str {
        "结合数字推理与打怪升级，从低到高清空整盘怪物"
    }

    fn tag(&self) -> &'static str {
        "扫雷"
    }

    fn default_variant(&self) -> &'static str {
        "classic"
    }

    fn variants(&self) -> &'static [&'static str] {
        VARIANTS
    }

    fn variant_label(&self, variant: &str) -> &'static str {
        match variant {
            "classic" => "标准",
            "expert" => "深渊",
            _ => "",
        }
    }

    fn score_label(&self) -> &'static str {
        "得分"
    }

    fn validate_payload(
        &self,
        variant: &str,
        input: &SubmitArcadeScoreInput,
    ) -> Result<ValidatedPluginPayload, ServiceError> {
        let total_monsters = match variant {
            "classic" => CLASSIC_TOTAL_MONSTERS,
            "expert" => EXPERT_TOTAL_MONSTERS,
            _ => return Err(ServiceError::BadRequest("不支持的游戏模式")),
        };

        if input.score <= 0 {
            return Err(ServiceError::BadRequest(
                "还没有收获星辉，先收服几只星灵再上榜吧！",
            ));
        }
        if input.score > MAX_SCORE {
            return Err(ServiceError::BadRequest("星辉得分超出合理范围"));
        }

        let map = require_meta_map(input.meta.as_ref())?;

        let level = read_i32_field(map, "level", "星灵等阶数值异常")?;
        if !(MIN_LEVEL..=MAX_LEVEL).contains(&level) {
            return Err(ServiceError::BadRequest("星灵等阶超出合理范围"));
        }

        let defeated = read_i32_field(map, "defeated", "收服星灵数异常")?;
        if !(0..=MAX_DEFEATED).contains(&defeated) {
            return Err(ServiceError::BadRequest("收服星灵数超出合理范围"));
        }
        if defeated > total_monsters {
            return Err(ServiceError::BadRequest("收服星灵数超出当前模式上限"));
        }

        let cleared = read_optional_bool_field(map, "cleared", false, "通关状态异常")?;

        let hp_left = read_optional_i32_field(map, "hpLeft", 0, "剩余生命值异常")?;
        if !(0..=MAX_HP_LEFT).contains(&hp_left) {
            return Err(ServiceError::BadRequest("剩余生命值超出合理范围"));
        }

        let mistakes = read_optional_i32_field(map, "mistakes", 0, "失误次数异常")?;
        if !(0..=MAX_MISTAKES).contains(&mistakes) {
            return Err(ServiceError::BadRequest("失误次数超出合理范围"));
        }

        if cleared {
            if defeated != total_monsters {
                return Err(ServiceError::BadRequest("通关状态与收服星灵数不匹配"));
            }
            if hp_left < 1 {
                return Err(ServiceError::BadRequest("通关状态下剩余生命值异常"));
            }
        }

        let max_plausible = defeated * 1_400
            + level * 4_000
            + if cleared { 22_000 } else { 0 }
            + hp_left * 2_000
            + 3_000;
        if input.score > max_plausible {
            return Err(ServiceError::BadRequest("星辉得分与战绩不匹配"));
        }

        Ok(ValidatedPluginPayload {
            score: input.score,
            duration_ms: input.duration_ms,
            meta: serde_json::json!({
                "level": level,
                "defeated": defeated,
                "cleared": cleared,
                "hpLeft": hp_left,
                "mistakes": mistakes,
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
            nickname: "Sakurine".to_owned(),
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
    fn accepts_classic_cleared_run_and_normalizes_meta() {
        let input = sample_input(
            Some("classic"),
            98_400,
            Some(serde_json::json!({
                "level": 5,
                "defeated": 35,
                "cleared": true,
                "hpLeft": 4,
                "mistakes": 1,
                "untrusted": "drop-me"
            })),
            Some(214_000),
        );
        let validated = validate_submission(GAME_1999, &input).expect("valid classic clear");
        assert_eq!(validated.game, "1999");
        assert_eq!(validated.variant, "classic");
        assert_eq!(validated.score, 98_400);
        assert_eq!(validated.duration_ms, Some(214_000));
        assert_eq!(
            validated.meta,
            serde_json::json!({
                "level": 5,
                "defeated": 35,
                "cleared": true,
                "hpLeft": 4,
                "mistakes": 1,
            })
        );
        assert!(validated.legacy_max_tile.is_none());
        assert!(validated.legacy_moves.is_none());
        assert!(validated.legacy_board_size.is_none());
    }

    #[test]
    fn accepts_expert_non_cleared_run_with_optional_defaults() {
        let input = sample_input(
            Some("expert"),
            62_500,
            Some(serde_json::json!({
                "level": 4,
                "defeated": 41
            })),
            Some(305_000),
        );
        let validated = validate_submission(GAME_1999, &input).expect("valid expert run");
        assert_eq!(validated.variant, "expert");
        assert_eq!(validated.score, 62_500);
        assert_eq!(
            validated.meta,
            serde_json::json!({
                "level": 4,
                "defeated": 41,
                "cleared": false,
                "hpLeft": 0,
                "mistakes": 0,
            })
        );
    }

    #[test]
    fn accepts_expert_cleared_run_with_exact_monster_count() {
        let input = sample_input(
            Some("expert"),
            125_000,
            Some(serde_json::json!({
                "level": 5,
                "defeated": 52,
                "cleared": true,
                "hpLeft": 5,
                "mistakes": 2
            })),
            Some(420_000),
        );
        let validated = validate_submission(GAME_1999, &input).expect("valid expert clear");
        assert_eq!(validated.meta["cleared"], true);
        assert_eq!(validated.meta["defeated"], 52);
    }

    #[test]
    fn rejects_zero_or_negative_score_with_friendly_message() {
        for bad_score in [0, -100] {
            let input = sample_input(
                Some("classic"),
                bad_score,
                Some(serde_json::json!({ "level": 1, "defeated": 0 })),
                None,
            );
            let err = validate_submission(GAME_1999, &input).unwrap_err();
            assert!(matches!(
                err,
                ServiceError::BadRequest("还没有收获星辉，先收服几只星灵再上榜吧！")
            ));
        }
    }

    #[test]
    fn rejects_invalid_variant_or_missing_meta_object() {
        let direct_bad_variant = sample_input(
            Some("nightmare"),
            5_000,
            Some(serde_json::json!({ "level": 2, "defeated": 5 })),
            None,
        );
        assert!(matches!(
            SAKURA_1999_PLUGIN.validate_payload("nightmare", &direct_bad_variant),
            Err(ServiceError::BadRequest("不支持的游戏模式"))
        ));
        assert!(matches!(
            validate_submission(GAME_1999, &direct_bad_variant),
            Err(ServiceError::BadRequest("不支持的游戏模式"))
        ));

        let missing_meta = sample_input(Some("classic"), 5_000, None, None);
        assert!(validate_submission(GAME_1999, &missing_meta).is_err());
    }

    #[test]
    fn rejects_out_of_range_level_defeated_hp_and_mistakes() {
        for bad_level in [0, 6, -1] {
            let input = sample_input(
                Some("classic"),
                5_000,
                Some(serde_json::json!({ "level": bad_level, "defeated": 3 })),
                None,
            );
            assert!(
                validate_submission(GAME_1999, &input).is_err(),
                "level={bad_level} must be rejected"
            );
        }

        // Classic max defeated is 35
        let classic_overflow = sample_input(
            Some("classic"),
            30_000,
            Some(serde_json::json!({ "level": 4, "defeated": 36 })),
            None,
        );
        assert!(validate_submission(GAME_1999, &classic_overflow).is_err());

        // Expert max defeated is 52
        let expert_overflow = sample_input(
            Some("expert"),
            40_000,
            Some(serde_json::json!({ "level": 5, "defeated": 53 })),
            None,
        );
        assert!(validate_submission(GAME_1999, &expert_overflow).is_err());

        // Negative defeated, hpLeft > 10, mistakes > 30
        let neg_defeated = sample_input(
            Some("classic"),
            1_000,
            Some(serde_json::json!({ "level": 1, "defeated": -1 })),
            None,
        );
        assert!(validate_submission(GAME_1999, &neg_defeated).is_err());

        let bad_hp = sample_input(
            Some("classic"),
            5_000,
            Some(serde_json::json!({ "level": 2, "defeated": 4, "hpLeft": 11 })),
            None,
        );
        assert!(validate_submission(GAME_1999, &bad_hp).is_err());

        let bad_mistakes = sample_input(
            Some("classic"),
            5_000,
            Some(serde_json::json!({ "level": 2, "defeated": 4, "mistakes": 31 })),
            None,
        );
        assert!(validate_submission(GAME_1999, &bad_mistakes).is_err());
    }

    #[test]
    fn rejects_forged_cleared_flag_or_zero_hp_on_clear() {
        // Claimed cleared on classic without defeating all 35 monsters
        let fake_classic_clear = sample_input(
            Some("classic"),
            60_000,
            Some(serde_json::json!({
                "level": 5,
                "defeated": 34,
                "cleared": true,
                "hpLeft": 3
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &fake_classic_clear).is_err());

        // Claimed cleared on expert with only classic monster count (35 instead of 52)
        let fake_expert_clear = sample_input(
            Some("expert"),
            60_000,
            Some(serde_json::json!({
                "level": 5,
                "defeated": 35,
                "cleared": true,
                "hpLeft": 3
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &fake_expert_clear).is_err());

        // Claimed cleared with 0 hpLeft
        let zero_hp_clear = sample_input(
            Some("classic"),
            60_000,
            Some(serde_json::json!({
                "level": 5,
                "defeated": 35,
                "cleared": true,
                "hpLeft": 0
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &zero_hp_clear).is_err());

        // Non-boolean cleared type
        let bad_cleared_type = sample_input(
            Some("classic"),
            5_000,
            Some(serde_json::json!({
                "level": 2,
                "defeated": 5,
                "cleared": "true"
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &bad_cleared_type).is_err());
    }

    #[test]
    fn rejects_inflated_score_above_plausible_ceiling_or_max_score() {
        // defeated=5, level=2, cleared=false, hpLeft=1 => max_plausible = 7_000 + 8_000 + 0 + 2_000 + 3_000 = 20_000
        let at_limit = sample_input(
            Some("classic"),
            20_000,
            Some(serde_json::json!({
                "level": 2,
                "defeated": 5,
                "cleared": false,
                "hpLeft": 1
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &at_limit).is_ok());

        let over_limit = sample_input(
            Some("classic"),
            20_001,
            Some(serde_json::json!({
                "level": 2,
                "defeated": 5,
                "cleared": false,
                "hpLeft": 1
            })),
            None,
        );
        assert!(matches!(
            validate_submission(GAME_1999, &over_limit),
            Err(ServiceError::BadRequest("星辉得分与战绩不匹配"))
        ));

        let over_max = sample_input(
            Some("expert"),
            500_001,
            Some(serde_json::json!({
                "level": 5,
                "defeated": 52,
                "cleared": true,
                "hpLeft": 10
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &over_max).is_err());
    }
}
