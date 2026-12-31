//! LianMarkup 预览与 Front Matter HTTP DTO。

use serde::{Deserialize, Serialize};

use crate::{domain::front_matter::FrontMatter, markup, service::markup as markup_service};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PreviewRequest {
    pub source: String,
    #[serde(default)]
    pub inspect: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct HeadingDto {
    pub level: u8,
    pub text: String,
    pub id: String,
}

impl From<markup::Heading> for HeadingDto {
    fn from(heading: markup::Heading) -> Self {
        Self {
            level: heading.level,
            text: heading.text,
            id: heading.id,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontMatterDto {
    pub title: Option<String>,
    pub slug: Option<String>,
    pub summary: Option<String>,
    pub category: Option<String>,
    pub series: Option<String>,
    pub tags: Vec<String>,
    pub has_tags: bool,
}

impl From<FrontMatter> for FrontMatterDto {
    fn from(matter: FrontMatter) -> Self {
        Self {
            title: matter.title,
            slug: matter.slug,
            summary: matter.summary,
            category: matter.category,
            series: matter.series,
            tags: matter.tags,
            has_tags: matter.has_tags,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResponse {
    pub html: String,
    pub headings: Vec<HeadingDto>,
    pub notes: Vec<lianmarkup::Note>,
    pub front_matter: Option<FrontMatterDto>,
}

impl From<markup_service::PreviewResponse> for PreviewResponse {
    fn from(resp: markup_service::PreviewResponse) -> Self {
        Self {
            html: resp.html,
            headings: resp.headings.into_iter().map(HeadingDto::from).collect(),
            notes: resp.notes,
            front_matter: resp.front_matter.map(FrontMatterDto::from),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_request_defaults_inspect_and_rejects_unknown_fields() {
        let req: PreviewRequest = serde_json::from_value(serde_json::json!({
            "source": "# Hello"
        }))
        .unwrap();
        assert!(!req.inspect);

        assert!(
            serde_json::from_value::<PreviewRequest>(serde_json::json!({
                "source": "# Hello",
                "extra": 1
            }))
            .is_err()
        );
    }

    #[test]
    fn front_matter_serializes_has_tags_as_camel_case() {
        let dto = FrontMatterDto::from(FrontMatter {
            title: Some("标题".into()),
            has_tags: true,
            ..FrontMatter::default()
        });
        let value = serde_json::to_value(&dto).unwrap();
        assert_eq!(value["hasTags"], true);
        assert!(value.get("has_tags").is_none());
    }
}
