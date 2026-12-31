use serde::{Deserialize, Serialize};

use super::ServiceError;
use crate::{
    domain::front_matter::{self, FrontMatter},
    markup,
};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PreviewRequest {
    pub source: String,
    #[serde(default)]
    pub inspect: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResponse {
    pub html: String,
    pub headings: Vec<markup::Heading>,
    pub notes: Vec<lianmarkup::Note>,
    pub front_matter: Option<FrontMatter>,
}

/// 渲染 LianMarkup 草稿并同步解析 Front Matter 元数据（供管理端写作工作台预览与元数据差异导入）。
pub async fn render_preview(source: String, inspect: bool) -> Result<PreviewResponse, ServiceError> {
    tokio::task::spawn_blocking(move || {
        let front_matter = front_matter::extract(&source);
        let rendered = if inspect {
            markup::inspect(&source)
        } else {
            markup::render_preview(&source)
        };
        PreviewResponse {
            html: rendered.html,
            headings: rendered.headings,
            notes: rendered.notes,
            front_matter,
        }
    })
    .await
    .map_err(|_| ServiceError::Internal("正文预览失败"))
}
