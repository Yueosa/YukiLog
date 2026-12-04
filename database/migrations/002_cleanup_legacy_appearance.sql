-- 002_cleanup_legacy_appearance: 移除过时外观与布局配置（theme / shell_layout），将首屏大标题与高亮字提升为一等字段

ALTER TABLE site_settings
    ADD COLUMN hero_title varchar(40) NOT NULL DEFAULT '欢迎来看恋的博客',
    ADD COLUMN hero_title_accent varchar(8) NOT NULL DEFAULT '恋',
    ADD CONSTRAINT site_settings_hero_title_length
        CHECK (char_length(btrim(hero_title)) BETWEEN 1 AND 40),
    ADD CONSTRAINT site_settings_hero_title_accent_length
        CHECK (char_length(hero_title_accent) <= 8);

-- 若旧库曾在 theme.parts.hero-title 中定制过文字或高亮字符，无损迁移至一等字段
UPDATE site_settings
SET
    hero_title = CASE
        WHEN jsonb_typeof(theme -> 'parts' -> 'hero-title' -> 'text') = 'string'
             AND char_length(btrim(theme -> 'parts' -> 'hero-title' ->> 'text')) BETWEEN 1 AND 40
        THEN btrim(theme -> 'parts' -> 'hero-title' ->> 'text')
        ELSE hero_title
    END,
    hero_title_accent = CASE
        WHEN jsonb_typeof(theme -> 'parts' -> 'hero-title' -> 'accent') = 'string'
             AND char_length(theme -> 'parts' -> 'hero-title' ->> 'accent') <= 8
        THEN theme -> 'parts' -> 'hero-title' ->> 'accent'
        ELSE hero_title_accent
    END;

ALTER TABLE site_settings
    DROP CONSTRAINT IF EXISTS site_settings_theme_object,
    DROP CONSTRAINT IF EXISTS site_settings_shell_layout_object,
    DROP COLUMN theme,
    DROP COLUMN shell_layout;
