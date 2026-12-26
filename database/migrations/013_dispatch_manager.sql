-- 013_dispatch_manager: 订阅偏好二次确认缓冲字段、推送蓄水池 dispatch_events 与 email_deliveries 批次化扩展

ALTER TABLE subscribers
    ADD COLUMN IF NOT EXISTS pending_subscribe_articles boolean,
    ADD COLUMN IF NOT EXISTS pending_subscribe_dynamics boolean,
    ADD COLUMN IF NOT EXISTS pending_subscribe_series boolean;

ALTER TABLE subscribers
    DROP CONSTRAINT IF EXISTS subscribers_pending_prefs_valid;

ALTER TABLE subscribers
    ADD CONSTRAINT subscribers_pending_prefs_valid
        CHECK (
            (
                pending_subscribe_articles IS NULL
                AND pending_subscribe_dynamics IS NULL
                AND pending_subscribe_series IS NULL
            )
            OR (
                pending_subscribe_articles IS NOT NULL
                AND pending_subscribe_dynamics IS NOT NULL
                AND pending_subscribe_series IS NOT NULL
                AND (
                    pending_subscribe_articles
                    OR pending_subscribe_dynamics
                    OR pending_subscribe_series
                )
            )
        );

CREATE TABLE IF NOT EXISTS dispatch_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    channel text NOT NULL,
    action text NOT NULL,
    article_id uuid REFERENCES articles(id) ON DELETE CASCADE,
    series_id uuid REFERENCES series(id) ON DELETE SET NULL,
    dynamic_id uuid REFERENCES dynamics(id) ON DELETE CASCADE,
    target_title text,
    update_note text,
    status text NOT NULL DEFAULT 'pending',
    scheduled_at timestamptz NOT NULL,
    max_scheduled_at timestamptz NOT NULL,
    dispatched_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT dispatch_events_channel_valid
        CHECK (channel IN ('article', 'series', 'dynamic')),
    CONSTRAINT dispatch_events_action_valid
        CHECK (action IN ('created', 'updated')),
    CONSTRAINT dispatch_events_target_title_length
        CHECK (target_title IS NULL OR char_length(target_title) <= 240),
    CONSTRAINT dispatch_events_update_note_length
        CHECK (update_note IS NULL OR char_length(update_note) <= 500),
    CONSTRAINT dispatch_events_status_valid
        CHECK (status IN ('pending', 'dispatched', 'cancelled')),
    CONSTRAINT dispatch_events_target_valid
        CHECK (
            (channel = 'article' AND article_id IS NOT NULL AND dynamic_id IS NULL)
            OR (channel = 'dynamic' AND dynamic_id IS NOT NULL AND article_id IS NULL AND series_id IS NULL)
            OR (channel = 'series' AND dynamic_id IS NULL AND (article_id IS NOT NULL OR series_id IS NOT NULL OR status <> 'pending'))
        ),
    CONSTRAINT dispatch_events_state_times_valid
        CHECK (
            (status = 'dispatched' AND dispatched_at IS NOT NULL)
            OR (status IN ('pending', 'cancelled') AND dispatched_at IS NULL)
        )
);

DROP TRIGGER IF EXISTS dispatch_events_set_updated_at ON dispatch_events;
CREATE TRIGGER dispatch_events_set_updated_at
BEFORE UPDATE ON dispatch_events
FOR EACH ROW EXECUTE FUNCTION yukilog_set_updated_at();

CREATE UNIQUE INDEX IF NOT EXISTS dispatch_events_pending_article_uidx
    ON dispatch_events (article_id)
    WHERE status = 'pending' AND article_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS dispatch_events_pending_dynamic_uidx
    ON dispatch_events (dynamic_id)
    WHERE status = 'pending' AND dynamic_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS dispatch_events_pending_series_uidx
    ON dispatch_events (series_id)
    WHERE status = 'pending' AND channel = 'series' AND article_id IS NULL AND series_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS dispatch_events_due_idx
    ON dispatch_events (scheduled_at, created_at)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS dispatch_events_created_idx
    ON dispatch_events (created_at DESC);

ALTER TABLE email_deliveries
    ADD COLUMN IF NOT EXISTS dispatch_id uuid REFERENCES dispatch_events(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS series_id uuid REFERENCES series(id) ON DELETE SET NULL;

ALTER TABLE email_deliveries
    DROP CONSTRAINT IF EXISTS email_deliveries_kind_valid;

ALTER TABLE email_deliveries
    ADD CONSTRAINT email_deliveries_kind_valid
        CHECK (
            kind IN (
                'confirm_subscription',
                'comment_reply',
                'article_published',
                'dynamic_published',
                'article_created',
                'article_updated',
                'series_created',
                'series_updated',
                'dynamic_created',
                'dynamic_updated'
            )
        );

ALTER TABLE email_deliveries
    DROP CONSTRAINT IF EXISTS email_deliveries_target_valid;

ALTER TABLE email_deliveries
    ADD CONSTRAINT email_deliveries_target_valid
        CHECK (
            (kind = 'confirm_subscription' AND article_id IS NULL AND series_id IS NULL AND dynamic_id IS NULL AND comment_id IS NULL)
            OR (kind = 'comment_reply' AND comment_id IS NOT NULL AND (article_id IS NOT NULL) <> (dynamic_id IS NOT NULL))
            OR (kind IN ('article_published', 'article_created', 'article_updated') AND article_id IS NOT NULL AND dynamic_id IS NULL AND comment_id IS NULL)
            OR (kind IN ('series_created', 'series_updated') AND dynamic_id IS NULL AND comment_id IS NULL AND (article_id IS NOT NULL OR series_id IS NOT NULL OR dispatch_id IS NOT NULL))
            OR (kind IN ('dynamic_published', 'dynamic_created', 'dynamic_updated') AND dynamic_id IS NOT NULL AND article_id IS NULL AND series_id IS NULL AND comment_id IS NULL)
        );

DROP INDEX IF EXISTS email_deliveries_subscriber_article_uidx;
DROP INDEX IF EXISTS email_deliveries_subscriber_dynamic_uidx;

CREATE UNIQUE INDEX IF NOT EXISTS email_deliveries_legacy_subscriber_article_uidx
    ON email_deliveries (subscriber_id, article_id)
    WHERE article_id IS NOT NULL AND dispatch_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS email_deliveries_legacy_subscriber_dynamic_uidx
    ON email_deliveries (subscriber_id, dynamic_id)
    WHERE dynamic_id IS NOT NULL AND dispatch_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS email_deliveries_dispatch_subscriber_uidx
    ON email_deliveries (dispatch_id, subscriber_id)
    WHERE dispatch_id IS NOT NULL AND subscriber_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS email_deliveries_dispatch_idx
    ON email_deliveries (dispatch_id)
    WHERE dispatch_id IS NOT NULL;
