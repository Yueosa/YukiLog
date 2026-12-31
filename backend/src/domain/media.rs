//! 评论媒体附件领域值对象（零 ORM / I/O 依赖，供 `ops::media`、`repo::comment_media` 与 `service` 共享）。

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommentMediaRecord {
    pub storage_key: String,
    pub thumb_key: Option<String>,
    pub media_type: String,
    /// 该附件在磁盘上的总占用（展示图 + 缩略图，供运行状态页精确统计）。
    pub byte_size: i64,
    pub width: i32,
    pub height: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommentMediaFiles {
    pub storage_key: String,
    pub thumb_key: Option<String>,
}
