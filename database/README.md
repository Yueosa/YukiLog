# YukiLog Database (`database/`)

顺序版本化 PostgreSQL 数据库目录，独立于后端与应用代码。

## 目录结构

```text
database/
  migrations/
    000_base.sql                   # 完整初始基线与默认种子（冻结不改）
    001_add_series_chapters.sql    # 系列章/节编排结构
    002_cleanup_legacy_appearance.sql # 清理历史外观与部件配置列
    003_drop_owner_bio.sql         # 移除已废弃的 owner_bio 列
    004_friend_health_and_series_sub.sql # 友链 24h 健康巡检列与独立系列订阅列
    005_comment_owner_flag.sql     # 评论站长本人鉴权标记与历史公开评论回填
    006_media_perceptual_hash.sql  # 媒体资产 64 位梯度感知哈希（dHash）列与索引
    007_media_visual_fingerprint.sql # 媒体资产 208 字节多维视觉指纹（双向 H+V dHash + 8×8 RGB）
    008_comment_media.sql          # 评论区独立图片附件表 comment_media 与纯图评论约束放宽
    009_system_alert_notifications.sql # 系统运行状态预警通知类型与管理员预警邮件开关
    010_system_alert_thresholds.sql    # 系统预警阈值单行配置表 system_alert_thresholds
    011_media_visual_pairs.sql         # 媒体库三级视觉复核缓存与人工同图/非重复裁决表
    012_friend_bond_config.sql         # 友链特别同行者单选标记
    013_dispatch_manager.sql           # 统一推送批次管理器与订阅偏好二次确认
    014_arcade_scores.sql              # 夜航电玩厅排行榜基础表
    015_comment_reply_to.sql           # 楼中楼评论精准回复目标关联列
    016_arcade_game_manager.sql        # 可插拔多游戏变体与 JSONB 扩展成绩结构
    017_arcade_best_score_per_player.sql # 单玩家同游戏同模式最高分去重唯一约束
    018_arcade_game_configs.sql        # 电玩厅游戏上下架开关、排序权重与 LianMarkup 玩法说明配置表
    019_mail_system_v2.sql             # 邮件系统 V2（模板库、事件规则、双事务冻结快照与外键 SET NULL 审计留存）
  scripts/
    migrate.sh                     # 纯 psql 按序执行脚本（无需 Rust 也可直接运行）
  src/
    lib.rs                         # yukilog-migration 顺序执行引擎（生产部署与测试复用）
    main.rs                        # CLI：up / status / verify / fresh
```

## 版本管理约定

1. 迁移文件严格按 `NNN_description.sql` 三位递增编号命名（`000`、`001`、`002`……）。
2. 已发布的编号文件永不原地篡改；后续任何表结构调整一律新增下一个编号文件，并在 `database/src/lib.rs` 的 `MIGRATIONS` 清单登记（单元测试会自动校验目录与清单严格一致）。
3. 迁移 SQL 文件内部不写 `BEGIN`/`COMMIT`：由迁移引擎为每个文件统一开启事务、`SET LOCAL lock_timeout = '5s'`、获取 PostgreSQL advisory lock，并在同一事务中将版本号与 SHA-256 校验和写入 `yukilog_schema_migrations`。
4. 首次接管已有生产旧库（尚未创建 `yukilog_schema_migrations` 但已存在核心表）时，自动将已落库的 `000_base` 登记为已执行，随后顺序执行增量版本。

## 常用命令

```bash
# Rust CLI（生产 ops/yukilog-deploy 自动调用）
DATABASE_URL=postgresql://... cargo run -p yukilog-migration -- up
DATABASE_URL=postgresql://... cargo run -p yukilog-migration -- status
DATABASE_URL=postgresql://... cargo run -p yukilog-migration -- verify

# 纯 psql 脚本（无 Rust 环境也可独立运行）
DATABASE_URL=postgresql://... ./database/scripts/migrate.sh status
DATABASE_URL=postgresql://... ./database/scripts/migrate.sh up
```

完整表结构总览与完整性约束设计见 [数据库架构文档](../docs/dev/database.md)，新增迁移流程见 [新功能开发规范](../docs/dev/new-feature-playbook.md)。
