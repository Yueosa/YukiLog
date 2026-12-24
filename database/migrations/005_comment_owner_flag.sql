-- 评论表新增「站长本人」鉴权标记，彻底取代按昵称字符串比对的易伪造判断。
-- 仅后端校验管理员登录会话后才会写入 true；历史已公开且昵称等于站长名的评论一次性回填。

ALTER TABLE comments
    ADD COLUMN IF NOT EXISTS is_owner boolean NOT NULL DEFAULT false;

UPDATE comments
SET is_owner = true
WHERE status = 'visible'
  AND btrim(display_name) <> ''
  AND btrim(display_name) = (
      SELECT btrim(owner_name)
      FROM site_settings
      WHERE singleton = true
      LIMIT 1
  );
