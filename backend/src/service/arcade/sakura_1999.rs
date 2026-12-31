//! 《夜樱 1999》内置电玩插件：十层星夜尖塔爬塔卡牌肉鸽成绩校验。

use crate::service::ServiceError;

use super::{ArcadeGamePlugin, SubmitArcadeScoreInput, ValidatedPluginPayload};

pub const GAME_1999: &str = "1999";

const VARIANTS: &[&str] = &["classic", "expert"];

const MAX_SCORE: i32 = 500_000;
const MIN_FLOOR: i32 = 1;
const MAX_FLOOR: i32 = 10;
const MAX_KILLS: i32 = 30;
const MIN_CLEAR_KILLS: i32 = 7;
const MAX_HP_LEFT: i32 = 150;
const MIN_DECK_SIZE: i32 = 5;
const MAX_DECK_SIZE: i32 = 60;
const DEFAULT_DECK_SIZE: i32 = 10;
const MAX_RELICS: i32 = 12;
const MIN_TURNS: i32 = 1;
const MAX_TURNS: i32 = 300;
const DEFAULT_TURNS: i32 = 1;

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
        "回合制星夜爬塔卡牌，构筑牌组与遗物登顶十层尖塔"
    }

    fn tag(&self) -> &'static str {
        "卡牌"
    }

    fn default_variant(&self) -> &'static str {
        "classic"
    }

    fn variants(&self) -> &'static [&'static str] {
        VARIANTS
    }

    fn variant_label(&self, variant: &str) -> &'static str {
        match variant {
            "classic" => "标准十层",
            "expert" => "深渊进阶",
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
        if !VARIANTS.contains(&variant) {
            return Err(ServiceError::BadRequest("不支持的游戏模式"));
        }

        if input.score <= 0 {
            return Err(ServiceError::BadRequest(
                "还没有收获星辉，先打赢几场星夜对决再上榜吧！",
            ));
        }
        if input.score > MAX_SCORE {
            return Err(ServiceError::BadRequest("星辉得分超出合理范围"));
        }

        let map = require_meta_map(input.meta.as_ref())?;

        let floor = read_i32_field(map, "floor", "尖塔层数数值异常")?;
        if !(MIN_FLOOR..=MAX_FLOOR).contains(&floor) {
            return Err(ServiceError::BadRequest("尖塔层数超出合理范围"));
        }

        let kills = read_i32_field(map, "kills", "击败敌影数异常")?;
        if !(0..=MAX_KILLS).contains(&kills) {
            return Err(ServiceError::BadRequest("击败敌影数超出合理范围"));
        }

        let cleared = read_optional_bool_field(map, "cleared", false, "通关状态异常")?;

        let hp_left = read_optional_i32_field(map, "hpLeft", 0, "剩余生命值异常")?;
        if !(0..=MAX_HP_LEFT).contains(&hp_left) {
            return Err(ServiceError::BadRequest("剩余生命值超出合理范围"));
        }

        let deck_size =
            read_optional_i32_field(map, "deckSize", DEFAULT_DECK_SIZE, "牌组张数异常")?;
        if !(MIN_DECK_SIZE..=MAX_DECK_SIZE).contains(&deck_size) {
            return Err(ServiceError::BadRequest("牌组张数超出合理范围"));
        }

        let relics = read_optional_i32_field(map, "relics", 0, "遗物数量异常")?;
        if !(0..=MAX_RELICS).contains(&relics) {
            return Err(ServiceError::BadRequest("遗物数量超出合理范围"));
        }

        let turns = read_optional_i32_field(map, "turns", DEFAULT_TURNS, "回合数异常")?;
        if !(MIN_TURNS..=MAX_TURNS).contains(&turns) {
            return Err(ServiceError::BadRequest("回合数超出合理范围"));
        }

        if cleared {
            if floor != MAX_FLOOR {
                return Err(ServiceError::BadRequest("通关状态与尖塔层数不匹配"));
            }
            if hp_left < 1 {
                return Err(ServiceError::BadRequest("通关状态下剩余生命值异常"));
            }
            if kills < MIN_CLEAR_KILLS {
                return Err(ServiceError::BadRequest("通关状态下击败敌影数异常"));
            }
        }

        let max_plausible = (floor * 1_500
            + kills * 900
            + if cleared { 15_000 } else { 0 }
            + hp_left * 120
            + relics * 1_200
            + 3_000)
            .min(MAX_SCORE);
        if input.score > max_plausible {
            return Err(ServiceError::BadRequest("星辉得分与战绩不匹配"));
        }

        Ok(ValidatedPluginPayload {
            score: input.score,
            duration_ms: input.duration_ms,
            meta: serde_json::json!({
                "floor": floor,
                "kills": kills,
                "cleared": cleared,
                "hpLeft": hp_left,
                "deckSize": deck_size,
                "relics": relics,
                "turns": turns,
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
    fn metadata_matches_spire_deckbuilder_spec() {
        assert_eq!(SAKURA_1999_PLUGIN.id(), "1999");
        assert_eq!(SAKURA_1999_PLUGIN.name(), "夜樱 1999");
        assert_eq!(
            SAKURA_1999_PLUGIN.subtitle(),
            "回合制星夜爬塔卡牌，构筑牌组与遗物登顶十层尖塔"
        );
        assert_eq!(SAKURA_1999_PLUGIN.tag(), "卡牌");
        assert_eq!(SAKURA_1999_PLUGIN.default_variant(), "classic");
        assert_eq!(SAKURA_1999_PLUGIN.variants(), &["classic", "expert"]);
        assert_eq!(SAKURA_1999_PLUGIN.variant_label("classic"), "标准十层");
        assert_eq!(SAKURA_1999_PLUGIN.variant_label("expert"), "深渊进阶");
        assert_eq!(SAKURA_1999_PLUGIN.variant_label("unknown"), "");
    }

    #[test]
    fn accepts_classic_cleared_run_and_normalizes_meta() {
        let input = sample_input(
            Some("classic"),
            36_500,
            Some(serde_json::json!({
                "floor": 10,
                "kills": 14,
                "cleared": true,
                "hpLeft": 48,
                "deckSize": 17,
                "relics": 3,
                "turns": 34,
                "untrusted": "drop-me"
            })),
            Some(312_000),
        );
        let validated = validate_submission(GAME_1999, &input).expect("valid classic clear");
        assert_eq!(validated.game, "1999");
        assert_eq!(validated.variant, "classic");
        assert_eq!(validated.score, 36_500);
        assert_eq!(validated.duration_ms, Some(312_000));
        assert_eq!(
            validated.meta,
            serde_json::json!({
                "floor": 10,
                "kills": 14,
                "cleared": true,
                "hpLeft": 48,
                "deckSize": 17,
                "relics": 3,
                "turns": 34,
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
            14_200,
            Some(serde_json::json!({
                "floor": 7,
                "kills": 9
            })),
            Some(220_000),
        );
        let validated = validate_submission(GAME_1999, &input).expect("valid expert run");
        assert_eq!(validated.variant, "expert");
        assert_eq!(validated.score, 14_200);
        assert_eq!(
            validated.meta,
            serde_json::json!({
                "floor": 7,
                "kills": 9,
                "cleared": false,
                "hpLeft": 0,
                "deckSize": 10,
                "relics": 0,
                "turns": 1,
            })
        );
    }

    #[test]
    fn accepts_expert_cleared_run() {
        let input = sample_input(
            Some("expert"),
            48_000,
            Some(serde_json::json!({
                "floor": 10,
                "kills": 14,
                "cleared": true,
                "hpLeft": 32,
                "deckSize": 18,
                "relics": 3,
                "turns": 41
            })),
            Some(420_000),
        );
        let validated = validate_submission(GAME_1999, &input).expect("valid expert clear");
        assert_eq!(validated.meta["cleared"], true);
        assert_eq!(validated.meta["floor"], 10);
        assert_eq!(validated.meta["kills"], 14);
    }

    #[test]
    fn rejects_zero_or_negative_score_with_friendly_message() {
        for bad_score in [0, -100] {
            let input = sample_input(
                Some("classic"),
                bad_score,
                Some(serde_json::json!({ "floor": 1, "kills": 0 })),
                None,
            );
            let err = validate_submission(GAME_1999, &input).unwrap_err();
            assert!(matches!(
                err,
                ServiceError::BadRequest("还没有收获星辉，先打赢几场星夜对决再上榜吧！")
            ));
        }
    }

    #[test]
    fn rejects_invalid_variant_or_missing_meta_object() {
        let direct_bad_variant = sample_input(
            Some("nightmare"),
            5_000,
            Some(serde_json::json!({ "floor": 3, "kills": 4 })),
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
    fn rejects_out_of_range_meta_fields() {
        for bad_floor in [0, 11, -1] {
            let input = sample_input(
                Some("classic"),
                3_000,
                Some(serde_json::json!({ "floor": bad_floor, "kills": 2 })),
                None,
            );
            assert!(validate_submission(GAME_1999, &input).is_err());
        }

        for bad_kills in [-1, 31] {
            let input = sample_input(
                Some("classic"),
                3_000,
                Some(serde_json::json!({ "floor": 3, "kills": bad_kills })),
                None,
            );
            assert!(validate_submission(GAME_1999, &input).is_err());
        }

        for bad_hp in [-1, 151] {
            let input = sample_input(
                Some("classic"),
                3_000,
                Some(serde_json::json!({ "floor": 3, "kills": 3, "hpLeft": bad_hp })),
                None,
            );
            assert!(validate_submission(GAME_1999, &input).is_err());
        }

        for bad_deck in [4, 61] {
            let input = sample_input(
                Some("classic"),
                3_000,
                Some(serde_json::json!({ "floor": 3, "kills": 3, "deckSize": bad_deck })),
                None,
            );
            assert!(validate_submission(GAME_1999, &input).is_err());
        }

        for bad_relics in [-1, 13] {
            let input = sample_input(
                Some("classic"),
                3_000,
                Some(serde_json::json!({ "floor": 3, "kills": 3, "relics": bad_relics })),
                None,
            );
            assert!(validate_submission(GAME_1999, &input).is_err());
        }

        for bad_turns in [0, 301] {
            let input = sample_input(
                Some("classic"),
                3_000,
                Some(serde_json::json!({ "floor": 3, "kills": 3, "turns": bad_turns })),
                None,
            );
            assert!(validate_submission(GAME_1999, &input).is_err());
        }
    }

    #[test]
    fn rejects_forged_cleared_flag_conditions() {
        // Floor != 10
        let early_clear = sample_input(
            Some("classic"),
            20_000,
            Some(serde_json::json!({
                "floor": 9,
                "kills": 12,
                "cleared": true,
                "hpLeft": 30
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &early_clear).is_err());

        // hpLeft == 0
        let zero_hp_clear = sample_input(
            Some("classic"),
            20_000,
            Some(serde_json::json!({
                "floor": 10,
                "kills": 12,
                "cleared": true,
                "hpLeft": 0
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &zero_hp_clear).is_err());

        // kills < 7
        let low_kills_clear = sample_input(
            Some("classic"),
            20_000,
            Some(serde_json::json!({
                "floor": 10,
                "kills": 6,
                "cleared": true,
                "hpLeft": 25
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &low_kills_clear).is_err());

        // Non-boolean cleared
        let bad_cleared_type = sample_input(
            Some("classic"),
            5_000,
            Some(serde_json::json!({
                "floor": 2,
                "kills": 3,
                "cleared": "true"
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &bad_cleared_type).is_err());
    }

    #[test]
    fn rejects_inflated_score_above_plausible_ceiling_or_max_score() {
        // floor=4, kills=6, cleared=false, hpLeft=40, relics=1 =>
        // 6_000 + 5_400 + 0 + 4_800 + 1_200 + 3_000 = 20_400
        let at_limit = sample_input(
            Some("classic"),
            20_400,
            Some(serde_json::json!({
                "floor": 4,
                "kills": 6,
                "cleared": false,
                "hpLeft": 40,
                "relics": 1
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &at_limit).is_ok());

        let over_limit = sample_input(
            Some("classic"),
            20_401,
            Some(serde_json::json!({
                "floor": 4,
                "kills": 6,
                "cleared": false,
                "hpLeft": 40,
                "relics": 1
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
                "floor": 10,
                "kills": 30,
                "cleared": true,
                "hpLeft": 150,
                "relics": 12
            })),
            None,
        );
        assert!(validate_submission(GAME_1999, &over_max).is_err());
    }
}
