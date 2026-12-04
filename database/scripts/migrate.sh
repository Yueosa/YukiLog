#!/usr/bin/env bash
# 纯 psql 顺序版本化迁移入口（与 yukilog-migration 共享同一 yukilog_schema_migrations 表与校验和格式）。
# 用法：DATABASE_URL=postgresql://... ./database/scripts/migrate.sh [up|status]

set -Eeuo pipefail

readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly MIGRATIONS_DIR="$(cd -- "$SCRIPT_DIR/../migrations" && pwd)"
readonly LOCK_KEY="6437134263235086129" # 0x59554B494C4F4731 ("YUKILOG1")
readonly CMD="${1:-up}"

: "${DATABASE_URL:?缺少环境变量 DATABASE_URL}"
command -v psql >/dev/null || { echo "缺少 psql" >&2; exit 1; }
command -v sha256sum >/dev/null || { echo "缺少 sha256sum" >&2; exit 1; }

ensure_table_and_adopt() {
    local base_file="$MIGRATIONS_DIR/000_base.sql"
    local base_sum
    base_sum="$(sha256sum "$base_file" | awk '{print $1}')"
    local ch_file="$MIGRATIONS_DIR/001_add_series_chapters.sql"
    local ch_sum=""
    [[ -f "$ch_file" ]] && ch_sum="$(sha256sum "$ch_file" | awk '{print $1}')"

    psql "$DATABASE_URL" --set=ON_ERROR_STOP=1 -q -o /dev/null <<SQL
BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(${LOCK_KEY});
CREATE TABLE IF NOT EXISTS yukilog_schema_migrations (
    version    varchar(32) PRIMARY KEY,
    name       varchar(200) NOT NULL UNIQUE,
    checksum   char(64) NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
);
DO \$\$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM yukilog_schema_migrations)
       AND to_regclass('public.site_settings') IS NOT NULL
       AND to_regclass('public.articles') IS NOT NULL THEN
        INSERT INTO yukilog_schema_migrations (version, name, checksum)
        VALUES ('000', '000_base', '${base_sum}');
        IF '${ch_sum}' <> '' AND to_regclass('public.series_chapters') IS NOT NULL THEN
            INSERT INTO yukilog_schema_migrations (version, name, checksum)
            VALUES ('001', '001_add_series_chapters', '${ch_sum}');
        END IF;
    END IF;
END
\$\$;
COMMIT;
SQL
}

run_status() {
    ensure_table_and_adopt
    local file name version applied
    for file in "$MIGRATIONS_DIR"/[0-9][0-9][0-9]_*.sql; do
        [[ -f "$file" ]] || continue
        name="$(basename "$file" .sql)"
        version="${name%%_*}"
        applied="$(psql "$DATABASE_URL" -Atc "SELECT applied_at FROM yukilog_schema_migrations WHERE version = '${version}'")"
        if [[ -n "$applied" ]]; then
            printf '[applied] %-3s %-36s %s\n' "$version" "$name" "$applied"
        else
            printf '[pending] %-3s %s\n' "$version" "$name"
        fi
    done
}

run_up() {
    ensure_table_and_adopt
    local file name version checksum recorded applied_count=0
    for file in "$MIGRATIONS_DIR"/[0-9][0-9][0-9]_*.sql; do
        [[ -f "$file" ]] || continue
        name="$(basename "$file" .sql)"
        version="${name%%_*}"
        checksum="$(sha256sum "$file" | awk '{print $1}')"
        recorded="$(psql "$DATABASE_URL" -Atc "SELECT trim(checksum) FROM yukilog_schema_migrations WHERE version = '${version}'")"
        if [[ -n "$recorded" ]]; then
            if [[ "$recorded" != "$checksum" ]]; then
                printf '校验和不匹配：%s（库中 %s，文件 %s）\n' "$name" "$recorded" "$checksum" >&2
                exit 1
            fi
            continue
        fi
        {
            printf 'BEGIN;\n'
            printf "SET LOCAL client_min_messages = warning;\n"
            printf "SET LOCAL lock_timeout = '5s';\n"
            printf 'SELECT pg_advisory_xact_lock(%s);\n' "$LOCK_KEY"
            cat "$file"
            printf "\nINSERT INTO yukilog_schema_migrations (version, name, checksum) VALUES ('%s', '%s', '%s');\n" \
                "$version" "$name" "$checksum"
            printf 'COMMIT;\n'
        } | psql "$DATABASE_URL" --set=ON_ERROR_STOP=1 -q -o /dev/null
        printf 'Applied migration: %s\n' "$name"
        applied_count=$((applied_count + 1))
    done
    if (( applied_count == 0 )); then
        printf 'Database is up to date.\n'
    fi
}

case "$CMD" in
    up)     run_up ;;
    status) run_status ;;
    *)      printf '用法：DATABASE_URL=... %s [up|status]\n' "$0" >&2; exit 2 ;;
esac
