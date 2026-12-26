# 邮件订阅与统一推送管理器

公开页面（首页内联订阅盒与全站 `<yukilog-subscribe-modal>`）和 `POST /api/subscriptions` 都可以提交邮箱以及文章/系列/动态三项独立偏好（`subscribe_articles`、`subscribe_series`、`subscribe_dynamics`，至少勾选一项；邮箱本地部分支持单字符如 `i@yeastar.xin`）。响应始终只表示“请求已接受”，不会暴露邮箱是否已经订阅。相同 IP 与邮箱组合一分钟只能提交一次。写入事务先按规范化邮箱获取 PostgreSQL transaction advisory lock，避免多个 Web 实例同时首次创建同一地址时竞争。

- **已激活订阅者偏好变更二次确认**：若已确认（`active`）的订阅者再次提交不同的频道勾选组合，系统不会静默吞掉、也不会在确认前篡改现有偏好，而是将新偏好暂存于 `subscribers.pending_subscribe_*` 并补发一封偏好变更确认信；点击确认链接后方才原子生效（若勾选未变或仍在 10 分钟确认信冷却期内则静默幂等跳过）。

## 两阶段统一推送管理器（Dispatch Manager，`service/dispatch.rs`）

全部文章、系列与动态的自动创建首推和站长手动更新补推统一由一等公民表 `dispatch_events` 与 `service/dispatch.rs` 编排，彻底解耦内容写入与具体收件人展开：

1. **阶段一 · 蓄水池与滑动防风暴（`status = 'pending'`）**：
   - 文章/动态首次发布（`action = 'created'`）或站长在后台点击「推送更新通知」（`action = 'updated'`，支持已发布文章、含已发布文章的系列、已发布动态，可附最长 500 字 `update_note`）时，仅写入一条 `dispatch_events` 批次并进入合并窗口（默认 `YUKILOG_MAIL_DIGEST_DELAY_SECS=600` 秒即 10 分钟）；
   - 窗口内连续入池多个事件时，同池全部 `pending` 事件的 `scheduled_at` 同步向后滑动，但受 `max_scheduled_at`（默认 3 倍窗口、上限 30 分钟）封顶防止无限延后；
   - **同目标复用与附言覆盖**：同一目标在窗口内再次点击「推送更新」会复现已有 `update_note` 供编辑，再次提交直接**覆盖原附言**并复用同一 `pending` 批次（绝不拼接、绝不双发）；窗口内撤回草稿自动取消该 `pending` 批次；
   - **动态归属裁决**：独立文章首次发布入池为 `article · created`，若 10 分钟窗口内经文章编辑页或系列章节编排被收纳进某个系列，该 `pending` 批次自动升级为 `series · created`（移出系列则自动降级回 `article · created`），手动更新补推同理联动；新建空系列或整理历史已发布老文进系列**绝不**自动创建推送；
   - **逃生舱操作**：蓄水期内站长可在弹窗或 `#/subscriptions?tab=deliveries` 实时查看倒计时与预计受众人数，随时一键「立即发出」（跳过剩余窗口立刻展开入队）或「取消批次」。
2. **阶段二 · 到期展开与分节合批（`yukilog-mailer`）**：
   - `MailWorker::run_batch()` 每轮先调用 `service::dispatch::expand_due_events` 原子认领所有到期 `pending` 批次，二次核对目标实时发布状态与 `series_id` 后，按频道受众规则批量展开至 `email_deliveries`（`next_attempt_at = now()`）：
     - 独立文章（`channel = 'article'`）：`subscribe_articles`；
     - 系列内文章（`channel = 'series'` 且带 `article_id`）：`subscribe_articles OR subscribe_series`（由 `(dispatch_id, subscriber_id)` 唯一索引严格去重，绝不双发）；
     - 纯系列更新（`channel = 'series'` 且无 `article_id`）：仅 `subscribe_series`；
     - 动态（`channel = 'dynamic'`）：仅 `subscribe_dynamics`；
   - 同一订阅者在窗口内命中的多条到期内容（含新发布与更新补推）由 `MailWorker` 自动整合为一封分节清晰的更新合集邮件（按「系列更新 / 文章更新 / 动态更新」分区），单篇与合集邮件均在正文醒目展示站长填写的 `update_note` 附言。

## 令牌

每位订阅者保存一个 16 字节随机 nonce。确认和退订令牌包含订阅者 UUID、nonce 和
用途，再使用 `YUKILOG_SUBSCRIPTION_SECRET` 做 HMAC-SHA-256 签名。密钥至少
32 字节，令牌使用 URL-safe Base64：

- 确认令牌只能用于确认；
- 退订令牌只能用于退订；
- 重新订阅会轮换 nonce，旧链接立即失效；
- 数据库和日志都不保存令牌明文。

确认链接为 `GET /subscriptions/confirm/{token}`。退订链接先显示确认页面，再通过
`POST /subscriptions/unsubscribe/{token}` 改变状态；JSON 客户端可以调用
`POST /api/subscriptions/unsubscribe`。

## SMTP worker

`yukilog-mailer` 是独立进程，不阻塞 Web 请求。它通过单条 PostgreSQL
`UPDATE ... FOR UPDATE SKIP LOCKED` 每次只领取一个任务，并把状态改为
`sending` 后提交。SMTP 明确返回临时拒绝时使用从 60 秒开始的指数退避，最多尝试
10 次；永久拒绝不自动重试。

网络中断、超时或 worker 在 SMTP 成功后、数据库提交前退出时，系统无法判断收件
服务器是否已经接受邮件。锁定超过 15 分钟的 `sending` 任务因此改为
`uncertain`，绝不自动重发；管理员核对后才能手工重试。重试 `uncertain` 任务时
后台必须显示重复投递警告。发送期间会锁定订阅者和投递行，退订、撤回或管理员取消
会与发送串行化。

所需环境变量：

- `DATABASE_URL`
- `YUKILOG_PUBLIC_ORIGIN`
- `YUKILOG_SUBSCRIPTION_SECRET`
- `YUKILOG_MAIL_ENABLED`（只有精确设置为 `true` 才允许启动 worker）
- `YUKILOG_SMTP_HOST`
- `YUKILOG_SMTP_PORT`（默认 `587`）
- `YUKILOG_SMTP_USERNAME`
- `YUKILOG_SMTP_PASSWORD`
- `YUKILOG_SMTP_FROM`（例如 `YukiLog <blog@example.com>`）

SMTP 固定使用 STARTTLS。密码只从进程环境读取，不进入数据库、日志或配置 API。

## 管理员提醒

评论、友链申请和真正新增的点赞会先写入 `admin_notifications`，因此邮件关闭时站内
消息仍然完整。管理员可以分别开关三类邮件，并选择立即、一小时后或一天后发送。
同一篇文章的未读点赞合并计数，邮件只发送尚未投递的新增数量。

管理员提醒与订阅邮件共用相同的保守状态机：明确的 SMTP 4xx 才自动重试；永久拒绝
停止自动重试；网络错误或崩溃窗口进入 `uncertain` 并等待人工确认。全局
`YUKILOG_MAIL_ENABLED` 仍优先于账号设置。全局关闭时产生的站内消息直接标记为
`suppressed`，以后开启邮件也不会补发历史积压。

全局邮件关闭时，公开邮件订阅接口返回 `503`，公开页隐藏订阅表单，内容发布也不会
建立订阅投递任务。RSS 始终可用。这样在灰度测试期间不会累积一批未来突然发出的
确认信或内容通知。
