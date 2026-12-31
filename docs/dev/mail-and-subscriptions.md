# 邮件系统 V2 与统一订阅推送架构

YukiLog 的邮件系统遵循**全异步出箱、严禁 Web 请求同步直连 SMTP、双事务无锁投递**三大原则。任何业务写操作仅在数据库事务中写入出箱记录（`dispatch_events`、`email_deliveries` 或 `admin_notifications`），由独立进程 `yukilog-mailer` 异步完成渲染冻结与 SMTP 投递。

---

## 一、模块分层设计

| 模块 | 职责与边界 |
| --- | --- |
| `backend/src/ops/mail/smtp.rs` | 纯 SMTP 传输适配器（`SmtpSender` trait 与 `LettreSmtpSender`）：支持 STARTTLS（默认 587）与 SMTPS 隐式 TLS（465 自动判定或显式配置）、强制超时（默认 20s，裁剪 `5..=120s`）、RFC 8058 `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` 头、三态失败分类（`Retry` / `Permanent` / `Uncertain`）与有界指数退避（`60s` 起步，上限 6 小时）。**零业务与数据库依赖**。 |
| `backend/src/ops/mail/runner.rs` | 通用批处理轮询适配器（`MailBatchRunner`）：有任务 1s 快轮询、空闲按 `YUKILOG_MAILER_POLL_SECS`（默认 5s，裁剪 `1..=300s`）休眠、故障按 `2s → 4s → … → 60s` 指数退避，响应 `Ctrl-C` 优雅退出。 |
| `backend/src/service/mail/worker.rs` | 核心 `MailWorker<S: SmtpSender>`：隔离超时僵尸任务、展开到期蓄水池批次、按严格双事务无锁协议消费 `email_deliveries` 与 `admin_notifications`，并通过 PostgreSQL `NOTIFY` 通知管理端实时刷新 SSE。 |
| `backend/src/service/mail/templates.rs` | 动态安全模板目录（`TEMPLATE_CATALOG`）、`escape_html` 全量转义渲染器、品牌 table 布局 HTML + 纯文本 `multipart/alternative` 生成器与管理端 CRUD/预览服务。 |
| `backend/src/service/mail/rules.rs` | 事件触发规则注册表（`EVENT_RULE_CATALOG`）与开关查询（全局 `YUKILOG_MAIL_ENABLED` 始终优先于单条规则）。 |
| `backend/src/service/mail/outbox.rs` | 事务性邮件入队、邮件中心总览统计、发件箱筛选分页、测试邮件入队与人工重试/取消。 |
| `backend/src/service/dispatch/{mod,enqueue,delivery,query}.rs` | 统一两阶段推送蓄水池（滑动防风暴窗口、动态系列归属裁决、到期展开、立即发出/取消/失败重试及 SQL 下推批次聚合查询）。 |

---

## 二、严格双事务无锁投递状态机（`claim_token`）

为彻底消除 SMTP 网络 I/O 期间长期占用数据库连接与行锁的风险，每封邮件严格按 **三阶段（Tx1 → 无锁 SMTP → Tx2）** 执行：

```mermaid
flowchart LR
    T1["Tx1 短事务\nFOR UPDATE SKIP LOCKED 认领到期主行与兄弟行\n纯读加载上下文/模板(零 FOR SHARE)\n写入随机 claim_token · attempt_count+1\n冻结 frozen_subject/html/text · status='sending'\n立即 COMMIT"] --> IO["Phase 2 无锁 SMTP I/O\n零活跃数据库事务\n调用 SmtpSender::send()"]
    IO -->|"250 成功"| T2OK["Tx2 短事务\nWHERE status='sending' AND claim_token=$tok\n-> status='sent', sent_at=now()"]
    IO -->|"4xx 明确临时拒绝"| T2R["Tx2 短事务\n核对 claim_token\n-> status='failed', next_attempt_at=now()+backoff"]
    IO -->|"5xx 明确永久拒绝"| T2P["Tx2 短事务\n核对 claim_token\n-> status='failed', attempt_count=MAX_ATTEMPTS"]
    IO -->|"超时/断连/不确定"| T2U["Tx2 短事务\n核对 claim_token\n-> status='uncertain' (永不自动重发)"]
```

### 关键安全不变量

1. **零长事务 / 零 `FOR SHARE`**：Tx1 纯读订阅者、文章、动态、评论与模板信息并冻结渲染产物后立即提交，SMTP 发送期间不会阻塞访客退订、文章撤回或偏好修改。
2. **乐观令牌防并发覆盖**：Tx2 仅在 `status = 'sending' AND claim_token = $token` 匹配时回写终态；若期间该行因超过 15 分钟被隔离为 `uncertain` 或被人工取消，Tx2 安全空操作不覆写状态。
3. **保守防重复投递**：
   - 仅明确的 SMTP `4xx` 临时拒绝自动重试（最多 `MAX_DELIVERY_ATTEMPTS = 10` 次，从 60 秒指数退避至上限 6 小时）；
   - 网络断开、超时或 Worker 崩溃导致超过 **15 分钟** 仍停留在 `sending` 的记录由 `quarantine_stale` 隔离为 `uncertain`；
   - **`uncertain` 绝不自动重试**，须站长核对后在后台手动确认可能重复投递风险方可触发重试。

---

## 三、订阅体系与两阶段推送蓄水池（Dispatch Manager）

### 1. 双确认与偏好变更安全机制

- 读者提交邮箱与频道勾选（`subscribe_articles` / `subscribe_series` / `subscribe_dynamics`，至少选一项；邮箱本地部分支持单字符如 `i@yeastar.xin`）时，事务先按规范化邮箱获取 PostgreSQL transaction advisory lock 防止并发首次创建竞态，且对外响应永不泄露该地址是否已订阅。
- **HMAC 签名令牌**：每位订阅者存 16 字节随机 `nonce`，由 `YUKILOG_SUBSCRIPTION_SECRET`（≥ 32 字节）签发带用途隔离的确认/退订令牌；重订阅自动轮换 `nonce` 使旧链接立即失效。
- **已激活订阅者偏好变更**：不会静默吞掉、也不会在确认前覆盖原偏好，而是暂存到 `subscribers.pending_subscribe_*` 并发送 `confirm_preference_change` 确认信，点击确认链接后原子生效。
- **RFC 8058 一键退订**：所有面向订阅者的内容更新邮件均自动注入 `List-Unsubscribe: <{origin}/subscriptions/unsubscribe/{token}>` 与 `List-Unsubscribe-Post: List-Unsubscribe=One-Click` 头；事务性邮件与确认信不注入退订头。

### 2. 两阶段蓄水池防风暴流程

1. **阶段一 · 蓄水池（`dispatch_events.status = 'pending'`）**：
   - 文章/动态首次发布（`created`）或站长点击「推送更新通知」（`updated`，可附 ≤ 500 字 `update_note`）仅创建/复用 `dispatch_events` 批次并进入合并窗口（默认 `YUKILOG_MAIL_DIGEST_DELAY_SECS = 600` 秒）。
   - 窗口内连续入池多个事件时，同池 `pending` 事件的 `scheduled_at` 同步后滑，但受 `max_scheduled_at = min(3 * delay, 1800)`（且不小于 `delay`）封顶防止无限饥饿。
   - **动态归属裁决**：独立文章首推入池为 `article · created`，若窗口内被收纳进系列则自动升级为 `series · created`（移出则降级）；窗口内撤回草稿自动 `cancelled`；同目标重复点击「推送更新」回显并覆盖既有 `update_note` 而非拼接或双发；新建空系列或将历史老文编入系列不自动触发推送。
   - **逃生舱**：站长可在倒计时内查看预计受众数，一键「立即发出」或「取消批次」。
2. **阶段二 · 到期展开与分节合批**：
   - `MailWorker::run_batch()` 先调用 `service::dispatch::expand_due_events` 认领到期批次，复核目标实时发布态与 `series_id` 后按受众规则批量展开至 `email_deliveries`：
     - 独立文章：`subscribe_articles`；
     - 系列内文章：`subscribe_articles OR subscribe_series`（由 `(dispatch_id, subscriber_id)` 唯一索引严格去重，同人只发 1 封）；
     - 纯系列公告：`subscribe_series`；
     - 动态：`subscribe_dynamics`。
   - 同一订阅者在同一时间窗命中多条到期内容时，Worker 自动认领兄弟行合并为一封 `digest_published` 分节合集邮件（按系列/文章/动态分区并突出展示 `update_note`）。

---

## 四、全站事件触发规则矩阵

权威定义见 `backend/src/service/mail/rules.rs`（`EVENT_RULE_CATALOG`）。当全局 `YUKILOG_MAIL_ENABLED != true` 时，全部规则强制返回关闭。

| `event_key` | 分类 | 默认 | 可在 `#/mail` 开关 | 触发时机与收件人 |
| --- | --- | --- | --- | --- |
| `friend_approved` | 访客/友链 | 开启 | 是 | 友链申请审核通过并公开展示 → 申请邮箱 |
| `friend_rejected` | 访客/友链 | 开启 | 是 | 退回友链申请并勾选发信 → 申请邮箱（可选退回附言） |
| `friend_auto_hidden` | 访客/友链 | 开启 | 是 | 健康巡检连续失败 3 次自动隐藏 → 友链申请邮箱 |
| `friend_auto_restored` | 访客/友链 | 开启 | 是 | 自动隐藏的友链复测恢复并重新上架 → 友链申请邮箱 |
| `comment_approved` | 访客/友链 | 开启 | 是 | 访客一级评论审核公开 → 评论者邮箱（每条评论至多 1 封） |
| `comment_reply` | 访客/友链 | 开启 | 是 | 留有邮箱的评论收到公开回复（含楼中楼精准 `reply_to_comment_id`）→ 被回复者邮箱（排除自己回复自己） |
| `confirm_subscription` | 核心订阅 | 开启 | 否（核心常开） | 新订阅双确认 / 已激活订阅者偏好变更确认 → 订阅邮箱 |
| `content_dispatch` | 核心订阅 | 开启 | 否（核心常开） | 文章/系列/动态蓄水池到期展开与合批推送 → 匹配活跃订阅者 |

此外，**站长管理提醒**由 `admin_accounts` 个人设置控制（独立配置通知邮箱、评论/友链/点赞/系统预警四类开关与 `immediate` / `hourly` / `daily` 汇总频率；全局关闭发信时站内通知正常落库并将邮件态标为 `suppressed` 不积压）。

---

## 五、动态安全模板目录与管理端邮件中心（`#/mail`）

所有模板定义集中在 `backend/src/service/mail/templates.rs`（`TEMPLATE_CATALOG`），用户覆写持久化于 `mail_templates`，动态消费 `site_settings.site_title`；所有模板字面量与 `{{var}}` 占位符在渲染 HTML 前一律经过 `escape_html`，仅系统生成的安全块（`{{extra_block}}` / `{{cta_button}}`）直出，空可选段落自动折叠。

- **订阅类模板**：`confirm_subscription`、`confirm_preference_change`、`article_published`、`dynamic_published`、`series_update`、`digest_published`；
- **访客与友链事务模板**：`comment_approved`、`comment_reply`、`friend_approved`、`friend_rejected`、`friend_auto_hidden`、`friend_auto_restored`；
- **站长管理通知模板**：`admin_notification`、`admin_notification_digest`。

管理后台 **邮件中心（`/admin/#/mail`）** 对应 [`docs/dev/api.md`](api.md) 中的 `/api/admin/mail/*` 端点，一站式提供总览与 SMTP 诊断、规则开关、模板编辑/样例预览/测试发信/恢复默认以及统一发件箱检索与人工重试/取消。
