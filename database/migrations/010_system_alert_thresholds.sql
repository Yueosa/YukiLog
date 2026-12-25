-- 系统运行状态可配置预警阈值单行表（填 0 表示关闭对应告警，修改即时生效）。

CREATE TABLE IF NOT EXISTS system_alert_thresholds (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    mem_warn_percent smallint NOT NULL DEFAULT 82
        CHECK (mem_warn_percent BETWEEN 0 AND 99),
    app_rss_warn_mb integer NOT NULL DEFAULT 384
        CHECK (app_rss_warn_mb BETWEEN 0 AND 65536),
    disk_warn_percent smallint NOT NULL DEFAULT 80
        CHECK (disk_warn_percent BETWEEN 0 AND 99),
    pending_cm_images_warn integer NOT NULL DEFAULT 50
        CHECK (pending_cm_images_warn BETWEEN 0 AND 100000),
    pending_cm_mb_warn integer NOT NULL DEFAULT 30
        CHECK (pending_cm_mb_warn BETWEEN 0 AND 102400),
    rate_limit_15m_warn integer NOT NULL DEFAULT 30
        CHECK (rate_limit_15m_warn BETWEEN 0 AND 100000),
    login_fail_15m_warn integer NOT NULL DEFAULT 5
        CHECK (login_fail_15m_warn BETWEEN 0 AND 10000),
    server_5xx_15m_warn integer NOT NULL DEFAULT 5
        CHECK (server_5xx_15m_warn BETWEEN 0 AND 100000),
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO system_alert_thresholds (singleton)
VALUES (true)
ON CONFLICT (singleton) DO NOTHING;

DROP TRIGGER IF EXISTS system_alert_thresholds_set_updated_at ON system_alert_thresholds;
CREATE TRIGGER system_alert_thresholds_set_updated_at
    BEFORE UPDATE ON system_alert_thresholds
    FOR EACH ROW EXECUTE FUNCTION yukilog_set_updated_at();
