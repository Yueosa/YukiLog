//! 《夜樱 2077》内置电玩插件：星夜割草幸存者成绩与反作弊校验。

use crate::service::ServiceError;

use super::{ArcadeGamePlugin, SubmitArcadeScoreInput, ValidatedPluginPayload};

pub const GAME_2077: &str = "2077";

const VARIANTS: &[&str] = &["standard", "endless"];

const MAX_SCORE: i32 = 5_000_000;
const MIN_DURATION_MS: i32 = 3_000;
const MAX_DURATION_MS: i32 = 3_600_000;

const MIN_KILLS: i64 = 1;
const MAX_KILLS: i64 = 200_000;
const MIN_LEVEL: i64 = 1;
const MAX_LEVEL: i64 = 200;
const MAX_EVOLUTIONS: i64 = 6;
const MAX_BOSSES: i64 = 50;
const MAX_WEAPONS: usize = 6;
const MAX_WEAPON_ID_LEN: usize = 32;

pub struct Sakura2077Plugin;

pub static SAKURA_2077_PLUGIN: Sakura2077Plugin = Sakura2077Plugin;

fn require_meta_map(
    meta: Option<&serde_json::Value>,
) -> Result<&serde_json::Map<String, serde_json::Value>, ServiceError> {
    meta.and_then(serde_json::Value::as_object)
        .ok_or(ServiceError::BadRequest("成绩扩展数据缺失或格式无效"))
}

fn read_i64_field(
    map: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    err_msg: &'static str,
) -> Result<i64, ServiceError> {
    map.get(key)
        .and_then(serde_json::Value::as_i64)
        .ok_or(ServiceError::BadRequest(err_msg))
}

fn read_optional_i64_field(
    map: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    default: i64,
    err_msg: &'static str,
) -> Result<i64, ServiceError> {
    match map.get(key) {
        None | Some(serde_json::Value::Null) => Ok(default),
        Some(raw) => raw.as_i64().ok_or(ServiceError::BadRequest(err_msg)),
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

fn read_optional_weapons(
    map: &serde_json::Map<String, serde_json::Value>,
) -> Result<Vec<String>, ServiceError> {
    let raw_list = match map.get("weapons") {
        None | Some(serde_json::Value::Null) => return Ok(Vec::new()),
        Some(raw) => raw
            .as_array()
            .ok_or(ServiceError::BadRequest("武器列表格式无效"))?,
    };

    if raw_list.len() > MAX_WEAPONS {
        return Err(ServiceError::BadRequest("携带武器数量超出上限"));
    }

    let mut weapons = Vec::with_capacity(raw_list.len());
    for item in raw_list {
        let Some(text) = item.as_str() else {
            return Err(ServiceError::BadRequest("武器标识格式无效"));
        };
        let id = text.trim();
        if id.is_empty()
            || id.len() > MAX_WEAPON_ID_LEN
            || !id.bytes().all(|b| b.is_ascii_graphic())
        {
            return Err(ServiceError::BadRequest("武器标识格式无效"));
        }
        weapons.push(id.to_owned());
    }
    Ok(weapons)
}

impl ArcadeGamePlugin for Sakura2077Plugin {
    fn id(&self) -> &'static str {
        GAME_2077
    }

    fn name(&self) -> &'static str {
        "夜樱 2077"
    }

    fn subtitle(&self) -> &'static str {
        "小恋与哈基米在星夜里走位割草，捡经验升级、开宝箱合超武"
    }

    fn tag(&self) -> &'static str {
        "幸存者"
    }

    fn default_variant(&self) -> &'static str {
        "standard"
    }

    fn variants(&self) -> &'static [&'static str] {
        VARIANTS
    }

    fn variant_label(&self, variant: &str) -> &'static str {
        match variant {
            "standard" => "10分钟标准",
            "endless" => "无尽夜潮",
            _ => "",
        }
    }

    fn score_label(&self) -> &'static str {
        "得分"
    }

    fn score_unit(&self) -> &'static str {
        "分"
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
                "还没有击退夜影，先割几波怪再上榜吧！",
            ));
        }
        if input.score > MAX_SCORE {
            return Err(ServiceError::BadRequest("战绩分超出合理范围"));
        }

        let Some(duration_ms) = input.duration_ms else {
            return Err(ServiceError::BadRequest("缺少对局时长数据"));
        };
        if !(MIN_DURATION_MS..=MAX_DURATION_MS).contains(&duration_ms) {
            return Err(ServiceError::BadRequest("对局时长超出合理范围"));
        }

        let map = require_meta_map(input.meta.as_ref())?;

        let kills = read_i64_field(map, "kills", "击杀数异常")?;
        if !(MIN_KILLS..=MAX_KILLS).contains(&kills) {
            return Err(ServiceError::BadRequest("击杀数超出合理范围"));
        }

        let level = read_i64_field(map, "level", "等级数值异常")?;
        if !(MIN_LEVEL..=MAX_LEVEL).contains(&level) {
            return Err(ServiceError::BadRequest("等级超出合理范围"));
        }

        let evolutions = read_optional_i64_field(map, "evolutions", 0, "超武进化数异常")?;
        if !(0..=MAX_EVOLUTIONS).contains(&evolutions) {
            return Err(ServiceError::BadRequest("超武进化数超出合理范围"));
        }

        let bosses = read_optional_i64_field(map, "bosses", 0, "首领击杀数异常")?;
        if !(0..=MAX_BOSSES).contains(&bosses) {
            return Err(ServiceError::BadRequest("首领击杀数超出合理范围"));
        }

        let cleared = read_optional_bool_field(map, "cleared", false, "通关状态异常")?;
        let weapons = read_optional_weapons(map)?;

        let duration_secs = i64::from(duration_ms) / 1_000;
        let max_kills_for_duration = duration_secs * 180 + 120;
        if kills > max_kills_for_duration {
            return Err(ServiceError::BadRequest("击杀数与对局时长不匹配"));
        }

        // Generous ceiling so high-evolution runs never false-reject while blocking trivial score forgery.
        let clear_bonus = if cleared { 50_000 } else { 0 };
        let max_plausible_score = (kills * 600
            + bosses * 25_000
            + level * 2_000
            + evolutions * 15_000
            + duration_secs * 150
            + clear_bonus
            + 3_000)
            .min(i64::from(MAX_SCORE));
        if i64::from(input.score) > max_plausible_score {
            return Err(ServiceError::BadRequest("战绩分与击杀/时长不匹配"));
        }

        Ok(ValidatedPluginPayload {
            score: input.score,
            duration_ms: Some(duration_ms),
            meta: serde_json::json!({
                "kills": kills,
                "level": level,
                "evolutions": evolutions,
                "bosses": bosses,
                "cleared": cleared,
                "weapons": weapons,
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
        duration_ms: Option<i32>,
        meta: Option<serde_json::Value>,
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
    fn accepts_valid_standard_cleared_run_and_normalizes_meta() {
        let input = sample_input(
            Some("standard"),
            268_400,
            Some(600_000),
            Some(serde_json::json!({
                "kills": 2_400,
                "level": 45,
                "evolutions": 5,
                "bosses": 3,
                "cleared": true,
                "weapons": [
                    "sakura_kunai",
                    "star-orbit",
                    "catSlash",
                    "moon_beam",
                    "petal_whip",
                    "prism_ring"
                ],
                "untrusted": "drop-me"
            })),
        );
        let validated = validate_submission(GAME_2077, &input).expect("valid standard clear");
        assert_eq!(validated.game, "2077");
        assert_eq!(validated.variant, "standard");
        assert_eq!(validated.score, 268_400);
        assert_eq!(validated.duration_ms, Some(600_000));
        assert_eq!(
            validated.meta,
            serde_json::json!({
                "kills": 2_400,
                "level": 45,
                "evolutions": 5,
                "bosses": 3,
                "cleared": true,
                "weapons": [
                    "sakura_kunai",
                    "star-orbit",
                    "catSlash",
                    "moon_beam",
                    "petal_whip",
                    "prism_ring"
                ],
            })
        );
        assert!(validated.legacy_max_tile.is_none());
        assert!(validated.legacy_moves.is_none());
        assert!(validated.legacy_board_size.is_none());
    }

    #[test]
    fn accepts_valid_endless_and_default_variant_with_optional_defaults() {
        let endless = sample_input(
            Some("endless"),
            1_850_000,
            Some(1_800_000),
            Some(serde_json::json!({
                "kills": 12_500,
                "level": 110,
                "evolutions": 6,
                "bosses": 14,
                "cleared": false,
                "weapons": ["evo_sakura_storm", "evo_hakimi_cannon"]
            })),
        );
        let validated_endless = validate_submission(GAME_2077, &endless).expect("valid endless run");
        assert_eq!(validated_endless.variant, "endless");
        assert_eq!(validated_endless.score, 1_850_000);
        assert_eq!(validated_endless.meta["evolutions"], 6);
        assert_eq!(validated_endless.meta["bosses"], 14);
        assert_eq!(validated_endless.meta["cleared"], false);

        // Default variant + optional fields omitted or null
        let max_len_weapon = "w".repeat(MAX_WEAPON_ID_LEN);
        let minimal = sample_input(
            None,
            420,
            Some(MIN_DURATION_MS),
            Some(serde_json::json!({
                "kills": 1,
                "level": 1,
                "evolutions": null,
                "bosses": null,
                "cleared": null,
                "weapons": [format!("  {max_len_weapon}  ")]
            })),
        );
        let validated_minimal =
            validate_submission(GAME_2077, &minimal).expect("valid minimal default run");
        assert_eq!(validated_minimal.variant, "standard");
        assert_eq!(validated_minimal.duration_ms, Some(MIN_DURATION_MS));
        assert_eq!(
            validated_minimal.meta,
            serde_json::json!({
                "kills": 1,
                "level": 1,
                "evolutions": 0,
                "bosses": 0,
                "cleared": false,
                "weapons": [max_len_weapon],
            })
        );

        // Max duration boundary with weapons omitted
        let long_run = sample_input(
            Some("endless"),
            5_000_000,
            Some(MAX_DURATION_MS),
            Some(serde_json::json!({
                "kills": 50_000,
                "level": 200,
                "evolutions": 6,
                "bosses": 50
            })),
        );
        let validated_long = validate_submission(GAME_2077, &long_run).expect("valid max-cap run");
        assert_eq!(validated_long.meta["weapons"], serde_json::json!([]));
    }

    #[test]
    fn rejects_invalid_variant_score_and_duration_bounds() {
        let base_meta = serde_json::json!({ "kills": 20, "level": 3 });

        let bad_variant = sample_input(
            Some("nightmare"),
            1_000,
            Some(30_000),
            Some(base_meta.clone()),
        );
        assert!(matches!(
            SAKURA_2077_PLUGIN.validate_payload("nightmare", &bad_variant),
            Err(ServiceError::BadRequest("不支持的游戏模式"))
        ));
        assert!(matches!(
            validate_submission(GAME_2077, &bad_variant),
            Err(ServiceError::BadRequest("不支持的游戏模式"))
        ));

        for bad_score in [0, -100] {
            let input = sample_input(
                Some("standard"),
                bad_score,
                Some(30_000),
                Some(base_meta.clone()),
            );
            assert!(matches!(
                validate_submission(GAME_2077, &input),
                Err(ServiceError::BadRequest(
                    "还没有击退夜影，先割几波怪再上榜吧！"
                ))
            ));
        }

        let over_max_score = sample_input(
            Some("endless"),
            5_000_001,
            Some(1_800_000),
            Some(serde_json::json!({ "kills": 50_000, "level": 120, "bosses": 20 })),
        );
        assert!(matches!(
            validate_submission(GAME_2077, &over_max_score),
            Err(ServiceError::BadRequest("战绩分超出合理范围"))
        ));

        // Missing duration_ms rejected
        let missing_duration = sample_input(Some("standard"), 1_000, None, Some(base_meta.clone()));
        assert!(matches!(
            validate_submission(GAME_2077, &missing_duration),
            Err(ServiceError::BadRequest("缺少对局时长数据"))
        ));

        // Out-of-bounds duration_ms rejected (0ms, 2999ms, > 3_600_000ms)
        for bad_duration in [0, 2_999, 3_600_001] {
            let input = sample_input(
                Some("standard"),
                1_000,
                Some(bad_duration),
                Some(base_meta.clone()),
            );
            assert!(
                matches!(
                    validate_submission(GAME_2077, &input),
                    Err(ServiceError::BadRequest("对局时长超出合理范围"))
                ),
                "duration_ms={bad_duration} must be rejected"
            );
        }
    }

    #[test]
    fn rejects_impossible_score_to_kills_ratio_and_kill_rate() {
        // Trivial forgery: max score with 1 kill
        let trivial_cheat = sample_input(
            Some("standard"),
            5_000_000,
            Some(60_000),
            Some(serde_json::json!({
                "kills": 1,
                "level": 1
            })),
        );
        assert!(matches!(
            validate_submission(GAME_2077, &trivial_cheat),
            Err(ServiceError::BadRequest("战绩分与击杀/时长不匹配"))
        ));

        // Even with every other meta field maxed out, kills=1 cannot reach 5_000_000
        let padded_cheat = sample_input(
            Some("endless"),
            5_000_000,
            Some(MAX_DURATION_MS),
            Some(serde_json::json!({
                "kills": 1,
                "level": 200,
                "evolutions": 6,
                "bosses": 50,
                "cleared": true
            })),
        );
        assert!(matches!(
            validate_submission(GAME_2077, &padded_cheat),
            Err(ServiceError::BadRequest("战绩分与击杀/时长不匹配"))
        ));

        // Exact ceiling check: kills=10 (6_000) + level=3 (6_000) + 30s (4_500) + buffer (3_000) = 19_500
        let at_limit = sample_input(
            Some("standard"),
            19_500,
            Some(30_000),
            Some(serde_json::json!({ "kills": 10, "level": 3 })),
        );
        assert!(validate_submission(GAME_2077, &at_limit).is_ok());

        let over_limit = sample_input(
            Some("standard"),
            19_501,
            Some(30_000),
            Some(serde_json::json!({ "kills": 10, "level": 3 })),
        );
        assert!(matches!(
            validate_submission(GAME_2077, &over_limit),
            Err(ServiceError::BadRequest("战绩分与击杀/时长不匹配"))
        ));

        // Impossible kill rate in 3 seconds (max_kills_for_duration = 3 * 180 + 120 = 660)
        let impossible_kills = sample_input(
            Some("standard"),
            50_000,
            Some(3_000),
            Some(serde_json::json!({ "kills": 661, "level": 5 })),
        );
        assert!(matches!(
            validate_submission(GAME_2077, &impossible_kills),
            Err(ServiceError::BadRequest("击杀数与对局时长不匹配"))
        ));
    }

    #[test]
    fn rejects_malformed_or_out_of_range_meta_fields() {
        // Missing meta
        let no_meta = sample_input(Some("standard"), 1_000, Some(30_000), None);
        assert!(validate_submission(GAME_2077, &no_meta).is_err());

        let bad_metas = [
            // Missing or out-of-range kills
            serde_json::json!({ "level": 1 }),
            serde_json::json!({ "kills": 0, "level": 1 }),
            serde_json::json!({ "kills": -5, "level": 1 }),
            serde_json::json!({ "kills": 200_001, "level": 1 }),
            serde_json::json!({ "kills": "10", "level": 1 }),
            serde_json::json!({ "kills": 10.5, "level": 1 }),
            // Missing or out-of-range level
            serde_json::json!({ "kills": 10 }),
            serde_json::json!({ "kills": 10, "level": 0 }),
            serde_json::json!({ "kills": 10, "level": 201 }),
            serde_json::json!({ "kills": 10, "level": "5" }),
            // Out-of-range or wrong-type evolutions
            serde_json::json!({ "kills": 10, "level": 2, "evolutions": -1 }),
            serde_json::json!({ "kills": 10, "level": 2, "evolutions": 7 }),
            serde_json::json!({ "kills": 10, "level": 2, "evolutions": "2" }),
            // Out-of-range or wrong-type bosses
            serde_json::json!({ "kills": 10, "level": 2, "bosses": -1 }),
            serde_json::json!({ "kills": 10, "level": 2, "bosses": 51 }),
            serde_json::json!({ "kills": 10, "level": 2, "bosses": true }),
            // Wrong-type cleared
            serde_json::json!({ "kills": 10, "level": 2, "cleared": "true" }),
            serde_json::json!({ "kills": 10, "level": 2, "cleared": 1 }),
            // Malformed weapons
            serde_json::json!({ "kills": 10, "level": 2, "weapons": "sakura_kunai" }),
            serde_json::json!({ "kills": 10, "level": 2, "weapons": [123] }),
            serde_json::json!({
                "kills": 10,
                "level": 2,
                "weapons": ["w1", "w2", "w3", "w4", "w5", "w6", "w7"]
            }),
            serde_json::json!({ "kills": 10, "level": 2, "weapons": [""] }),
            serde_json::json!({ "kills": 10, "level": 2, "weapons": ["   "] }),
            serde_json::json!({ "kills": 10, "level": 2, "weapons": ["a".repeat(33)] }),
            serde_json::json!({ "kills": 10, "level": 2, "weapons": ["樱花刃"] }),
            serde_json::json!({ "kills": 10, "level": 2, "weapons": ["star orb"] }),
            serde_json::json!({ "kills": 10, "level": 2, "weapons": ["star\norb"] }),
        ];

        for meta in bad_metas {
            let input = sample_input(Some("standard"), 1_000, Some(60_000), Some(meta.clone()));
            assert!(
                validate_submission(GAME_2077, &input).is_err(),
                "meta={meta} must be rejected"
            );
        }
    }
}
