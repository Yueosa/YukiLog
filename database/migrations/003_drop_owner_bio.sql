-- YukiLog 增量迁移 003：移除不再使用的 site_settings.owner_bio（个人描述）列。
-- 说明：个人身份区已收拢为全站顶部三胶囊（头像 + 名字 / 导航 / 特质标签），不再存储个人长段描述。

ALTER TABLE site_settings DROP COLUMN IF EXISTS owner_bio;
