#!/usr/bin/env bash
# YukiLog 临时隔离 PostgreSQL 集成测试运行器
#
# 特性：
# - 在 .build-tmp/test-pg/ 下初始化独立用户态 PostgreSQL（fsync=off, synchronous_commit=off）
# - 自动寻找可用本地端口，绝不触碰系统 PostgreSQL 或本地开发库
# - 运行 `cargo test --workspace --offline -- --ignored`，支持透传额外过滤参数
# - 退出时（含 Ctrl-C / 失败）通过 EXIT trap 自动停库并彻底清理 .build-tmp/test-pg/

set -Eeuo pipefail

readonly SCRIPT_DIR="$(builtin cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly ROOT="$(builtin cd -- "$SCRIPT_DIR/.." && pwd)"

readonly PG_ROOT="$ROOT/.build-tmp/test-pg"
readonly PG_DATA_DIR="$PG_ROOT/pgdata"
readonly PG_SOCK_DIR="$PG_ROOT/pgsock"
readonly PG_LOG_FILE="$PG_ROOT/postgres.log"
readonly INITDB_LOG_FILE="$PG_ROOT/initdb.log"

readonly PG_HOST="127.0.0.1"
readonly PG_DB="yukilog_test"
readonly PG_USER="${USER:-$(id -un)}"

log() {
    printf '[yukilog-test-pg] %s\n' "$*"
}

die() {
    printf '[yukilog-test-pg] 错误：%s\n' "$*" >&2
    exit 1
}

require_cmd() {
    local cmd
    for cmd in "$@"; do
        command -v "$cmd" >/dev/null 2>&1 || die "缺少依赖命令：$cmd"
    done
}

pick_free_port() {
    local candidate="${YUKILOG_TEST_PG_PORT:-54339}"
    while (( candidate < 55000 )); do
        if ! (echo >/dev/tcp/"$PG_HOST"/"$candidate") >/dev/null 2>&1; then
            printf '%s\n' "$candidate"
            return 0
        fi
        candidate=$((candidate + 1))
    done
    die "在 54339..54999 范围内未找到可用本地端口"
}

cleanup() {
    local status=$?
    if [[ -f "$PG_DATA_DIR/postmaster.pid" ]]; then
        log "停止临时测试 PostgreSQL..."
        pg_ctl -D "$PG_DATA_DIR" -m fast stop >/dev/null 2>&1 || \
            pg_ctl -D "$PG_DATA_DIR" -m immediate stop >/dev/null 2>&1 || true
    fi
    if [[ -d "$PG_ROOT" ]]; then
        rm -rf -- "$PG_ROOT"
    fi
    exit "$status"
}

main() {
    require_cmd initdb pg_ctl createdb cargo

    if [[ -f "$PG_DATA_DIR/postmaster.pid" ]]; then
        pg_ctl -D "$PG_DATA_DIR" -m immediate stop >/dev/null 2>&1 || true
    fi
    rm -rf -- "$PG_ROOT"
    mkdir -p -- "$PG_DATA_DIR" "$PG_SOCK_DIR"
    chmod 700 "$PG_DATA_DIR" "$PG_SOCK_DIR"

    trap cleanup EXIT INT TERM

    local pg_port
    pg_port="$(pick_free_port)"

    log "初始化隔离 PostgreSQL ($PG_HOST:$pg_port)..."
    initdb \
        --pgdata="$PG_DATA_DIR" \
        --username="$PG_USER" \
        --encoding=UTF8 \
        --auth=trust \
        --no-sync \
        --no-instructions \
        >"$INITDB_LOG_FILE" 2>&1

    pg_ctl -D "$PG_DATA_DIR" -l "$PG_LOG_FILE" \
        -o "-h $PG_HOST -p $pg_port -k $PG_SOCK_DIR -c shared_buffers=64MB -c max_connections=200 -c fsync=off -c synchronous_commit=off -c full_page_writes=off" \
        start >/dev/null

    createdb -h "$PG_HOST" -p "$pg_port" -U "$PG_USER" "$PG_DB"

    export YUKILOG_TEST_DATABASE_URL="postgresql://${PG_USER}@${PG_HOST}:${pg_port}/${PG_DB}"
    export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$ROOT/target}"

    log "运行 PostgreSQL 集成测试（$YUKILOG_TEST_DATABASE_URL）..."
    builtin cd -- "$ROOT"
    cargo test --workspace --offline -- --ignored "$@"
}

main "$@"
