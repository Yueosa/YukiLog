//! 邮件系统 V2 业务服务层：模板库、事件触发规则、事务性发件箱与严格双事务无锁投递 Worker。

pub mod outbox;
pub mod rules;
pub mod templates;
pub mod worker;

pub use outbox::{
    MailOverview, MailQueueCounts, OutboxItemDto, OutboxListDto, OutboxListQuery, SendTestEmailDto,
};
pub use rules::MailEventRuleDto;
pub use templates::{MailPreviewDto, MailTemplateDto, MailTemplateVariableDto, RenderedMail};
pub use worker::{MailWorker, MailWorkerError};
