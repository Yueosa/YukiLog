//! 《夜樱 2099》内置电玩插件：星轨自动防线 Roguelike 塔防成绩与反作弊校验。

use crate::service::ServiceError;

use super::{ArcadeGamePlugin, SubmitArcadeScoreInput, ValidatedPluginPayload};

pub const GAME_2099: &str = "2099";

const VARIANTS: &[&str] = &["endless"];
const WEAPONS: &[&str] = &["bow", "laser", "wave", "fireball", "arc", "blade"];
const BRANCHES: &[(&str, &str)] = &[
    ("bow_ricochet", "bow"),
    ("bow_mark", "bow"),
    ("laser_prism", "laser"),
    ("laser_bomb", "laser"),
    ("wave_quake", "wave"),
    ("wave_kame", "wave"),
    ("fire_inferno", "fireball"),
    ("fire_phoenix", "fireball"),
    ("arc_chain", "arc"),
    ("arc_storm", "arc"),
];

const MAX_SCORE: i32 = 5_000_000;
const MIN_WAVE: i32 = 1;
const MAX_WAVE: i32 = 500;
const MAX_KILLS: i32 = 200_000;

pub struct Sakura2099Plugin;

pub static SAKURA_2099_PLUGIN: Sakura2099Plugin = Sakura2099Plugin;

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

impl ArcadeGamePlugin for Sakura2099Plugin {
    fn id(&self) -> &'static str {
        GAME_2099
    }

    fn name(&self) -> &'static str {
        "夜樱 2099"
    }

    fn subtitle(&self) -> &'static str {
        "选一把主武器自动迎敌，叠卡解锁双路线派生与终极进化"
    }

    fn tag(&self) -> &'static str {
        "塔防肉鸽"
    }

    fn default_variant(&self) -> &'static str {
        "endless"
    }

    fn variants(&self) -> &'static [&'static str] {
        VARIANTS
    }

    fn variant_label(&self, variant: &str) -> &'static str {
        match variant {
            "endless" => "闯关升级",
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
        if variant != "endless" {
            return Err(ServiceError::BadRequest("不支持的游戏模式"));
        }

        if input.score <= 0 {
            return Err(ServiceError::BadRequest("还没有战绩，先打掉几只敌人再上榜吧！"));
        }
        if input.score > MAX_SCORE {
            return Err(ServiceError::BadRequest("战绩分超出合理范围"));
        }

        let map = require_meta_map(input.meta.as_ref())?;
        let wave = read_i32_field(map, "wave", "波次数值异常")?;
        if !(MIN_WAVE..=MAX_WAVE).contains(&wave) {
            return Err(ServiceError::BadRequest("波次超出合理范围"));
        }

        let kills = read_i32_field(map, "kills", "击杀数异常")?;
        if !(0..=MAX_KILLS).contains(&kills) {
            return Err(ServiceError::BadRequest("击杀数超出合理范围"));
        }
        let max_kills_for_wave = wave.saturating_mul(420).saturating_add(80);
        if kills > max_kills_for_wave {
            return Err(ServiceError::BadRequest("击杀数与波次不匹配"));
        }

        let weapon = map
            .get("weapon")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|id| WEAPONS.contains(id))
            .ok_or(ServiceError::BadRequest("无效的主武器类型"))?;

        let branch = match map.get("branch") {
            None | Some(serde_json::Value::Null) => None,
            Some(raw) => {
                let id = raw
                    .as_str()
                    .map(str::trim)
                    .filter(|b| BRANCHES.iter().any(|(bid, wid)| *bid == *b && *wid == weapon))
                    .ok_or(ServiceError::BadRequest("无效的武器派生路线"))?;
                Some(id)
            }
        };

        let relics = read_optional_i32_field(map, "relics", 0, "遗物数量异常")?;
        let max_relics = (wave / 5).saturating_add(2).min(64);
        if relics < 0 || relics > max_relics {
            return Err(ServiceError::BadRequest("遗物数量与波次不匹配"));
        }

        let cards = read_optional_i32_field(map, "cards", 0, "强化卡数量异常")?;
        let max_cards = wave.saturating_add(8).min(600);
        if cards < 0 || cards > max_cards {
            return Err(ServiceError::BadRequest("强化卡数量与波次不匹配"));
        }

        let max_plausible_score = (i64::from(kills) * 420
            + i64::from(wave) * 3_200
            + i64::from(relics) * 2_000
            + 2_500)
            .min(i64::from(MAX_SCORE)) as i32;
        if input.score > max_plausible_score {
            return Err(ServiceError::BadRequest("战绩分与波次/击杀不匹配"));
        }

        let mut meta_out = serde_json::json!({
            "wave": wave,
            "kills": kills,
            "weapon": weapon,
            "relics": relics,
            "cards": cards,
        });
        if let (Some(branch_id), Some(obj)) = (branch, meta_out.as_object_mut()) {
            obj.insert("branch".to_owned(), serde_json::Value::String(branch_id.to_owned()));
        }

        Ok(ValidatedPluginPayload {
            score: input.score,
            duration_ms: input.duration_ms,
            meta: meta_out,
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
        score: i32,
        meta: serde_json::Value,
        duration_ms: Option<i32>,
    ) -> SubmitArcadeScoreInput {
        SubmitArcadeScoreInput {
            nickname: "Sakurine".to_owned(),
            score,
            variant: Some("endless".to_owned()),
            duration_ms,
            meta: Some(meta),
            max_tile: None,
            moves: None,
            board_size: None,
        }
    }

    #[test]
    fn accepts_valid_sakura_2099_run() {
        let input = sample_input(
            18_640,
            serde_json::json!({
                "wave": 11,
                "kills": 246,
                "weapon": "laser",
                "relics": 2,
                "cards": 10
            }),
            Some(295_000),
        );
        let validated = validate_submission(GAME_2099, &input).expect("valid 2099 run");
        assert_eq!(validated.game, "2099");
        assert_eq!(validated.variant, "endless");
        assert_eq!(validated.score, 18_640);
        assert_eq!(validated.meta["wave"], 11);
        assert_eq!(validated.meta["kills"], 246);
        assert_eq!(validated.meta["weapon"], "laser");
        assert_eq!(validated.meta["relics"], 2);
        assert_eq!(validated.meta["cards"], 10);
        assert!(validated.legacy_max_tile.is_none());
    }

    #[test]
    fn rejects_unknown_weapon_or_inflated_score() {
        let bad_weapon = sample_input(
            500,
            serde_json::json!({ "wave": 2, "kills": 14, "weapon": "nuke" }),
            None,
        );
        assert!(validate_submission(GAME_2099, &bad_weapon).is_err());

        let inflated = sample_input(
            999_999,
            serde_json::json!({ "wave": 1, "kills": 5, "weapon": "bow" }),
            None,
        );
        assert!(validate_submission(GAME_2099, &inflated).is_err());

        let bad_relics = sample_input(
            1_000,
            serde_json::json!({ "wave": 3, "kills": 20, "weapon": "arc", "relics": 8 }),
            None,
        );
        assert!(validate_submission(GAME_2099, &bad_relics).is_err());

        let with_branch = sample_input(
            24_000,
            serde_json::json!({
                "wave": 12,
                "kills": 280,
                "weapon": "wave",
                "branch": "wave_kame",
                "relics": 2,
                "cards": 12
            }),
            Some(540_000),
        );
        let validated = validate_submission(GAME_2099, &with_branch).expect("valid 2099 branch");
        assert_eq!(validated.meta["branch"], "wave_kame");

        let mismatched_branch = sample_input(
            24_000,
            serde_json::json!({
                "wave": 12,
                "kills": 280,
                "weapon": "bow",
                "branch": "wave_kame",
                "relics": 2,
                "cards": 12
            }),
            None,
        );
        assert!(validate_submission(GAME_2099, &mismatched_branch).is_err());
    }
}
