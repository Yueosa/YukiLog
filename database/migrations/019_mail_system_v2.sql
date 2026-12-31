-- 019_mail_system_v2: 邮件系统 V2（模板库、事件触发规则、双事务无锁投递冻结字段、事务性发件箱与外键 SET NULL 审计留存）

CREATE TABLE IF NOT EXISTS mail_templates (
    template_key     text PRIMARY KEY,
    subject_template text NOT NULL,
    body_template    text NOT NULL,
    updated_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT mail_templates_key_length
        CHECK (char_length(template_key) BETWEEN 1 AND 64),
    CONSTRAINT mail_templates_subject_length
        CHECK (char_length(subject_template) BETWEEN 1 AND 240),
    CONSTRAINT mail_templates_body_length
        CHECK (char_length(body_template) BETWEEN 1 AND 20000)
);

DROP TRIGGER IF EXISTS mail_templates_set_updated_at ON mail_templates;
CREATE TRIGGER mail_templates_set_updated_at
BEFORE UPDATE ON mail_templates
FOR EACH ROW EXECUTE FUNCTION yukilog_set_updated_at();

CREATE TABLE IF NOT EXISTS mail_event_rules (
    event_key  text PRIMARY KEY,
    enabled    boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT mail_event_rules_key_length
        CHECK (char_length(event_key) BETWEEN 1 AND 64)
);

DROP TRIGGER IF EXISTS mail_event_rules_set_updated_at ON mail_event_rules;
CREATE TRIGGER mail_event_rules_set_updated_at
BEFORE UPDATE ON mail_event_rules
FOR EACH ROW EXECUTE FUNCTION yukilog_set_updated_at();

ALTER TABLE email_deliveries
    ADD COLUMN IF NOT EXISTS claim_token uuid,
    ADD COLUMN IF NOT EXISTS frozen_subject text,
    ADD COLUMN IF NOT EXISTS frozen_html text,
    ADD COLUMN IF NOT EXISTS frozen_text text,
    ADD COLUMN IF NOT EXISTS friend_link_id uuid REFERENCES friend_links(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS context_json jsonb;

ALTER TABLE email_deliveries
    DROP CONSTRAINT IF EXISTS email_deliveries_article_id_fkey,
    DROP CONSTRAINT IF EXISTS email_deliveries_dynamic_id_fkey,
    DROP CONSTRAINT IF EXISTS email_deliveries_comment_id_fkey;

ALTER TABLE email_deliveries
    ADD CONSTRAINT email_deliveries_article_id_fkey
        FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE SET NULL,
    ADD CONSTRAINT email_deliveries_dynamic_id_fkey
        FOREIGN KEY (dynamic_id) REFERENCES dynamics(id) ON DELETE SET NULL,
    ADD CONSTRAINT email_deliveries_comment_id_fkey
        FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE SET NULL;

ALTER TABLE dispatch_events
    DROP CONSTRAINT IF EXISTS dispatch_events_article_id_fkey,
    DROP CONSTRAINT IF EXISTS dispatch_events_dynamic_id_fkey,
    DROP CONSTRAINT IF EXISTS dispatch_events_target_valid;

ALTER TABLE dispatch_events
    ADD CONSTRAINT dispatch_events_article_id_fkey
        FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE SET NULL,
    ADD CONSTRAINT dispatch_events_dynamic_id_fkey
        FOREIGN KEY (dynamic_id) REFERENCES dynamics(id) ON DELETE SET NULL,
    ADD CONSTRAINT dispatch_events_target_valid
        CHECK (
            (channel = 'article' AND dynamic_id IS NULL AND (article_id IS NOT NULL OR status <> 'pending'))
            OR (channel = 'dynamic' AND article_id IS NULL AND series_id IS NULL AND (dynamic_id IS NOT NULL OR status <> 'pending'))
            OR (channel = 'series' AND dynamic_id IS NULL AND (article_id IS NOT NULL OR series_id IS NOT NULL OR status <> 'pending'))
        );

ALTER TABLE email_deliveries
    DROP CONSTRAINT IF EXISTS email_deliveries_kind_valid,
    DROP CONSTRAINT IF EXISTS email_deliveries_recipient_valid,
    DROP CONSTRAINT IF EXISTS email_deliveries_target_valid;

ALTER TABLE email_deliveries
    ADD CONSTRAINT email_deliveries_kind_valid
        CHECK (
            kind IN (
                'confirm_subscription',
                'comment_reply',
                'comment_approved',
                'article_published',
                'dynamic_published',
                'article_created',
                'article_updated',
                'series_created',
                'series_updated',
                'dynamic_created',
                'dynamic_updated',
                'friend_approved',
                'friend_rejected',
                'friend_auto_hidden',
                'friend_auto_restored',
                'test_email'
            )
        ),
    ADD CONSTRAINT email_deliveries_recipient_valid
        CHECK (
            (
                kind IN (
                    'comment_reply',
                    'comment_approved',
                    'friend_approved',
                    'friend_rejected',
                    'friend_auto_hidden',
                    'friend_auto_restored',
                    'test_email'
                )
                AND subscriber_id IS NULL
                AND recipient_email IS NOT NULL
                AND char_length(recipient_email::text) BETWEEN 3 AND 254
                AND position('@' IN recipient_email::text) > 1
            )
            OR (
                kind NOT IN (
                    'comment_reply',
                    'comment_approved',
                    'friend_approved',
                    'friend_rejected',
                    'friend_auto_hidden',
                    'friend_auto_restored',
                    'test_email'
                )
                AND subscriber_id IS NOT NULL
                AND recipient_email IS NULL
            )
        ),
    ADD CONSTRAINT email_deliveries_target_valid
        CHECK (
            (
                kind = 'confirm_subscription'
                AND article_id IS NULL
                AND series_id IS NULL
                AND dynamic_id IS NULL
                AND comment_id IS NULL
                AND friend_link_id IS NULL
            )
            OR (
                kind = 'comment_reply'
                AND series_id IS NULL
                AND friend_link_id IS NULL
                AND (
                    (comment_id IS NOT NULL AND (article_id IS NOT NULL) <> (dynamic_id IS NOT NULL))
                    OR status <> 'pending'
                )
            )
            OR (
                kind = 'comment_approved'
                AND series_id IS NULL
                AND friend_link_id IS NULL
                AND (
                    comment_id IS NOT NULL
                    OR context_json IS NOT NULL
                    OR status <> 'pending'
                )
            )
            OR (
                kind IN ('article_published', 'article_created', 'article_updated')
                AND dynamic_id IS NULL
                AND comment_id IS NULL
                AND friend_link_id IS NULL
                AND (article_id IS NOT NULL OR status <> 'pending')
            )
            OR (
                kind IN ('series_created', 'series_updated')
                AND dynamic_id IS NULL
                AND comment_id IS NULL
                AND friend_link_id IS NULL
                AND (
                    article_id IS NOT NULL
                    OR series_id IS NOT NULL
                    OR dispatch_id IS NOT NULL
                    OR status <> 'pending'
                )
            )
            OR (
                kind IN ('dynamic_published', 'dynamic_created', 'dynamic_updated')
                AND article_id IS NULL
                AND series_id IS NULL
                AND comment_id IS NULL
                AND friend_link_id IS NULL
                AND (dynamic_id IS NOT NULL OR status <> 'pending')
            )
            OR (
                kind IN ('friend_approved', 'friend_rejected', 'friend_auto_hidden', 'friend_auto_restored')
                AND article_id IS NULL
                AND series_id IS NULL
                AND dynamic_id IS NULL
                AND comment_id IS NULL
                AND (
                    friend_link_id IS NOT NULL
                    OR context_json IS NOT NULL
                    OR status <> 'pending'
                )
            )
            OR (
                kind = 'test_email'
                AND article_id IS NULL
                AND series_id IS NULL
                AND dynamic_id IS NULL
                AND comment_id IS NULL
                AND friend_link_id IS NULL
            )
        );

CREATE UNIQUE INDEX IF NOT EXISTS email_deliveries_comment_approved_uidx
    ON email_deliveries (comment_id)
    WHERE kind = 'comment_approved' AND comment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS email_deliveries_created_idx
    ON email_deliveries (created_at DESC);

ALTER TABLE admin_notifications
    ADD COLUMN IF NOT EXISTS email_claim_token uuid,
    ADD COLUMN IF NOT EXISTS frozen_subject text,
    ADD COLUMN IF NOT EXISTS frozen_html text,
    ADD COLUMN IF NOT EXISTS frozen_text text;
