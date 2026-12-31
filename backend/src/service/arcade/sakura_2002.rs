//! 《夜樱 2002》内置电玩插件：终端星流打字防线成绩与反作弊校验。

use crate::service::ServiceError;

use super::{ArcadeGamePlugin, SubmitArcadeScoreInput, ValidatedPluginPayload};

pub const GAME_2002: &str = "2002";

const VARIANTS: &[&str] = &["geek", "starlight", "poetry", "cyber"];

const MAX_SCORE: i32 = 2_000_000;
const MIN_WAVE: i32 = 1;
const MAX_WAVE: i32 = 200;
const MIN_WORDS: i32 = 1;
const MAX_WORDS: i32 = 20_000;
const MIN_WPM: i32 = 1;
const MAX_WPM: i32 = 320;
const MIN_ACCURACY: i32 = 0;
const MAX_ACCURACY: i32 = 100;
const MAX_COMBO: i32 = 50_000;
const MAX_EMP_USED: i32 = 500;

pub struct Sakura2002Plugin;

pub static SAKURA_2002_PLUGIN: Sakura2002Plugin = Sakura2002Plugin;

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

impl ArcadeGamePlugin for Sakura2002Plugin {
    fn id(&self) -> &'static str {
        GAME_2002
    }

    fn name(&self) -> &'static str {
        "夜樱 2002"
    }

    fn subtitle(&self) -> &'static str {
        "中英双模星空打字防线，敲击拼音或汉字发射激光守住防线"
    }

    fn tag(&self) -> &'static str {
        "打字"
    }

    fn default_variant(&self) -> &'static str {
        "geek"
    }

    fn variants(&self) -> &'static [&'static str] {
        VARIANTS
    }

    fn variant_label(&self, variant: &str) -> &'static str {
        match variant {
            "geek" => "极客",
            "starlight" => "星夜",
            "poetry" => "古风",
            "cyber" => "赛博",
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
                "还没有击落词舰，先敲完几个词条再上榜吧！",
            ));
        }
        if input.score > MAX_SCORE {
            return Err(ServiceError::BadRequest("战绩分超出合理范围"));
        }

        let map = require_meta_map(input.meta.as_ref())?;

        let wave = read_i32_field(map, "wave", "波次数值异常")?;
        if !(MIN_WAVE..=MAX_WAVE).contains(&wave) {
            return Err(ServiceError::BadRequest("波次超出合理范围"));
        }

        let words = read_i32_field(map, "words", "击落词条数异常")?;
        if words < MIN_WORDS {
            return Err(ServiceError::BadRequest("还没有击落词舰，先敲完几个词条再上榜吧！"));
        }
        if words > MAX_WORDS {
            return Err(ServiceError::BadRequest("击落词条数超出合理范围"));
        }
        let max_words_for_wave = wave.saturating_mul(120).saturating_add(60);
        if words > max_words_for_wave {
            return Err(ServiceError::BadRequest("击落词条数与波次不匹配"));
        }

        let wpm = read_i32_field(map, "wpm", "输入速度数值异常")?;
        if !(MIN_WPM..=MAX_WPM).contains(&wpm) {
            return Err(ServiceError::BadRequest("输入速度超出合理范围"));
        }

        let accuracy = read_i32_field(map, "accuracy", "准确率数值异常")?;
        if !(MIN_ACCURACY..=MAX_ACCURACY).contains(&accuracy) {
            return Err(ServiceError::BadRequest("准确率超出合理范围"));
        }

        let max_combo = read_optional_i32_field(map, "maxCombo", 0, "最高连击数异常")?;
        if !(0..=MAX_COMBO).contains(&max_combo) {
            return Err(ServiceError::BadRequest("最高连击数超出合理范围"));
        }

        let emp_used = read_optional_i32_field(map, "empUsed", 0, "脉冲使用次数异常")?;
        if !(0..=MAX_EMP_USED).contains(&emp_used) {
            return Err(ServiceError::BadRequest("脉冲使用次数超出合理范围"));
        }

        let max_plausible = (i64::from(words) * 900
            + i64::from(wave) * 4_000
            + i64::from(max_combo) * 160
            + 4_000)
            .min(i64::from(MAX_SCORE)) as i32;
        if input.score > max_plausible {
            return Err(ServiceError::BadRequest("战绩分与词条/波次不匹配"));
        }

        Ok(ValidatedPluginPayload {
            score: input.score,
            duration_ms: input.duration_ms,
            meta: serde_json::json!({
                "wave": wave,
                "words": words,
                "wpm": wpm,
                "accuracy": accuracy,
                "maxCombo": max_combo,
                "empUsed": emp_used,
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
    fn accepts_valid_geek_and_starlight_runs() {
        let geek = sample_input(
            Some("geek"),
            48_200,
            Some(serde_json::json!({
                "wave": 7,
                "words": 92,
                "wpm": 86,
                "accuracy": 97,
                "maxCombo": 148,
                "empUsed": 2,
                "extra": "ignored"
            })),
            Some(186_000),
        );
        let validated_geek = validate_submission(GAME_2002, &geek).expect("valid geek run");
        assert_eq!(validated_geek.game, "2002");
        assert_eq!(validated_geek.variant, "geek");
        assert_eq!(validated_geek.score, 48_200);
        assert_eq!(validated_geek.duration_ms, Some(186_000));
        assert_eq!(
            validated_geek.meta,
            serde_json::json!({
                "wave": 7,
                "words": 92,
                "wpm": 86,
                "accuracy": 97,
                "maxCombo": 148,
                "empUsed": 2,
            })
        );
        assert!(validated_geek.legacy_max_tile.is_none());
        assert!(validated_geek.legacy_moves.is_none());
        assert!(validated_geek.legacy_board_size.is_none());

        // Starlight run omitting optional maxCombo & empUsed defaults them to 0
        let starlight = sample_input(
            Some("starlight"),
            12_600,
            Some(serde_json::json!({
                "wave": 3,
                "words": 32,
                "wpm": 64,
                "accuracy": 100
            })),
            Some(95_000),
        );
        let validated_starlight =
            validate_submission(GAME_2002, &starlight).expect("valid starlight run");
        assert_eq!(validated_starlight.variant, "starlight");
        assert_eq!(
            validated_starlight.meta,
            serde_json::json!({
                "wave": 3,
                "words": 32,
                "wpm": 64,
                "accuracy": 100,
                "maxCombo": 0,
                "empUsed": 0,
            })
        );
    }

    #[test]
    fn accepts_valid_poetry_and_cyber_runs_and_exposes_metadata() {
        assert_eq!(
            SAKURA_2002_PLUGIN.variants(),
            &["geek", "starlight", "poetry", "cyber"]
        );
        assert_eq!(
            SAKURA_2002_PLUGIN.subtitle(),
            "中英双模星空打字防线，敲击拼音或汉字发射激光守住防线"
        );
        assert_eq!(SAKURA_2002_PLUGIN.variant_label("geek"), "极客");
        assert_eq!(SAKURA_2002_PLUGIN.variant_label("starlight"), "星夜");
        assert_eq!(SAKURA_2002_PLUGIN.variant_label("poetry"), "古风");
        assert_eq!(SAKURA_2002_PLUGIN.variant_label("cyber"), "赛博");
        assert_eq!(SAKURA_2002_PLUGIN.variant_label("unknown"), "");

        let poetry = sample_input(
            Some("poetry"),
            36_400,
            Some(serde_json::json!({
                "wave": 6,
                "words": 68,
                "wpm": 78,
                "accuracy": 96,
                "maxCombo": 124,
                "empUsed": 2
            })),
            Some(164_000),
        );
        let validated_poetry = validate_submission(GAME_2002, &poetry).expect("valid poetry run");
        assert_eq!(validated_poetry.game, "2002");
        assert_eq!(validated_poetry.variant, "poetry");
        assert_eq!(validated_poetry.score, 36_400);
        assert_eq!(
            validated_poetry.meta,
            serde_json::json!({
                "wave": 6,
                "words": 68,
                "wpm": 78,
                "accuracy": 96,
                "maxCombo": 124,
                "empUsed": 2,
            })
        );

        let cyber = sample_input(
            Some("cyber"),
            19_800,
            Some(serde_json::json!({
                "wave": 4,
                "words": 44,
                "wpm": 72,
                "accuracy": 94
            })),
            Some(112_000),
        );
        let validated_cyber = validate_submission(GAME_2002, &cyber).expect("valid cyber run");
        assert_eq!(validated_cyber.variant, "cyber");
        assert_eq!(validated_cyber.score, 19_800);
        assert_eq!(
            validated_cyber.meta,
            serde_json::json!({
                "wave": 4,
                "words": 44,
                "wpm": 72,
                "accuracy": 94,
                "maxCombo": 0,
                "empUsed": 0,
            })
        );

        // Anti-cheat ceiling still applies to poetry & cyber variants
        let inflated_poetry = sample_input(
            Some("poetry"),
            20_201,
            Some(serde_json::json!({
                "wave": 1,
                "words": 10,
                "wpm": 65,
                "accuracy": 95,
                "maxCombo": 20
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &inflated_poetry).is_err());

        let bad_wpm_cyber = sample_input(
            Some("cyber"),
            5_000,
            Some(serde_json::json!({
                "wave": 2,
                "words": 15,
                "wpm": 321,
                "accuracy": 95
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &bad_wpm_cyber).is_err());
    }

    #[test]
    fn rejects_zero_or_negative_score_with_friendly_message() {
        for bad_score in [0, -50] {
            let input = sample_input(
                Some("geek"),
                bad_score,
                Some(serde_json::json!({
                    "wave": 1,
                    "words": 1,
                    "wpm": 40,
                    "accuracy": 90
                })),
                None,
            );
            let err = validate_submission(GAME_2002, &input).unwrap_err();
            assert!(matches!(
                err,
                ServiceError::BadRequest("还没有击落词舰，先敲完几个词条再上榜吧！")
            ));
        }
    }

    #[test]
    fn rejects_invalid_variant_and_missing_meta() {
        let bad_variant = sample_input(
            Some("zen"),
            5_000,
            Some(serde_json::json!({
                "wave": 1,
                "words": 10,
                "wpm": 60,
                "accuracy": 95
            })),
            None,
        );
        assert!(matches!(
            SAKURA_2002_PLUGIN.validate_payload("zen", &bad_variant),
            Err(ServiceError::BadRequest("不支持的游戏模式"))
        ));
        assert!(matches!(
            validate_submission(GAME_2002, &bad_variant),
            Err(ServiceError::BadRequest("不支持的游戏模式"))
        ));

        let missing_meta = sample_input(Some("geek"), 5_000, None, None);
        assert!(validate_submission(GAME_2002, &missing_meta).is_err());
    }

    #[test]
    fn rejects_impossible_wpm_accuracy_wave_words_and_optionals() {
        // WPM out of range (0 or > 320)
        for bad_wpm in [0, 321, -10] {
            let input = sample_input(
                Some("geek"),
                5_000,
                Some(serde_json::json!({
                    "wave": 2,
                    "words": 15,
                    "wpm": bad_wpm,
                    "accuracy": 95
                })),
                None,
            );
            assert!(
                validate_submission(GAME_2002, &input).is_err(),
                "wpm={bad_wpm} must be rejected"
            );
        }

        // Accuracy out of range (< 0 or > 100)
        for bad_acc in [-1, 101] {
            let input = sample_input(
                Some("starlight"),
                5_000,
                Some(serde_json::json!({
                    "wave": 2,
                    "words": 15,
                    "wpm": 75,
                    "accuracy": bad_acc
                })),
                None,
            );
            assert!(
                validate_submission(GAME_2002, &input).is_err(),
                "accuracy={bad_acc} must be rejected"
            );
        }

        // Wave out of range
        for bad_wave in [0, 201] {
            let input = sample_input(
                Some("geek"),
                5_000,
                Some(serde_json::json!({
                    "wave": bad_wave,
                    "words": 10,
                    "wpm": 75,
                    "accuracy": 95
                })),
                None,
            );
            assert!(validate_submission(GAME_2002, &input).is_err());
        }

        // Words exceeding wave * 120 + 60 (wave=1 allows at most 180)
        let too_many_words = sample_input(
            Some("geek"),
            50_000,
            Some(serde_json::json!({
                "wave": 1,
                "words": 181,
                "wpm": 110,
                "accuracy": 98
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &too_many_words).is_err());

        // Words == 0 rejected
        let zero_words = sample_input(
            Some("geek"),
            100,
            Some(serde_json::json!({
                "wave": 1,
                "words": 0,
                "wpm": 50,
                "accuracy": 100
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &zero_words).is_err());

        // Optional bounds: maxCombo > 50_000, empUsed > 500
        let bad_combo = sample_input(
            Some("geek"),
            10_000,
            Some(serde_json::json!({
                "wave": 3,
                "words": 20,
                "wpm": 80,
                "accuracy": 95,
                "maxCombo": 50_001
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &bad_combo).is_err());

        let bad_emp = sample_input(
            Some("geek"),
            10_000,
            Some(serde_json::json!({
                "wave": 3,
                "words": 20,
                "wpm": 80,
                "accuracy": 95,
                "empUsed": 501
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &bad_emp).is_err());
    }

    #[test]
    fn rejects_inflated_score_above_plausible_ceiling_or_max_score() {
        // words=10, wave=1, maxCombo=20 => max_plausible = 9_000 + 4_000 + 3_200 + 4_000 = 20_200
        let at_limit = sample_input(
            Some("geek"),
            20_200,
            Some(serde_json::json!({
                "wave": 1,
                "words": 10,
                "wpm": 65,
                "accuracy": 95,
                "maxCombo": 20
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &at_limit).is_ok());

        let inflated = sample_input(
            Some("geek"),
            20_201,
            Some(serde_json::json!({
                "wave": 1,
                "words": 10,
                "wpm": 65,
                "accuracy": 95,
                "maxCombo": 20
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &inflated).is_err());

        let over_max = sample_input(
            Some("starlight"),
            2_000_001,
            Some(serde_json::json!({
                "wave": 100,
                "words": 5_000,
                "wpm": 180,
                "accuracy": 99,
                "maxCombo": 10_000
            })),
            None,
        );
        assert!(validate_submission(GAME_2002, &over_max).is_err());
    }
}
