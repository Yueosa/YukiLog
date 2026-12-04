#!/usr/bin/env bash
# YukiLog 本地全栈隔离开发与自动清理脚本
#
# 特性：
# - 使用 .build-tmp/local-dev/pgdata 独立用户态 PostgreSQL（监听 127.0.0.1:54329），
#   不依赖也不污染系统 PostgreSQL 实例。
# - stop / Ctrl-C 退出时自动停止全部子进程、关闭临时 PostgreSQL 并删除临时运行态数据，
#   仅保留 .build-tmp/snapshots/ 只读快照缓存（可用 purge 一并清空）。
# - pull-snapshot 通过纯只读 SSH 流式导出线上库与媒体包，远端零磁盘写入、零数据库写入。

set -Eeuo pipefail

readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"

readonly TMP_ROOT="$ROOT/.build-tmp"
readonly SNAPSHOT_DIR="$TMP_ROOT/snapshots"
readonly DB_DUMP_FILE="$SNAPSHOT_DIR/database.dump"
readonly MEDIA_ARCHIVE_FILE="$SNAPSHOT_DIR/media.tar"
readonly LEGACY_MEDIA_ARCHIVE_FILE="$SNAPSHOT_DIR/media.tar.gz"
readonly MEDIA_CACHE_DIR="$SNAPSHOT_DIR/media-cache"
readonly DB_DUMP_TMP="$DB_DUMP_FILE.part"
readonly MEDIA_ARCHIVE_TMP="$MEDIA_ARCHIVE_FILE.part"

readonly RUNTIME_DIR="$TMP_ROOT/local-dev"
readonly PG_DATA_DIR="$RUNTIME_DIR/pgdata"
readonly PG_SOCK_DIR="$RUNTIME_DIR/pgsock"
readonly PG_LOG_FILE="$RUNTIME_DIR/postgres.log"
readonly MEDIA_WORK_DIR="$RUNTIME_DIR/media"
readonly PID_DIR="$RUNTIME_DIR/pids"
readonly LOG_DIR="$RUNTIME_DIR/logs"

readonly PG_HOST="127.0.0.1"
readonly PG_PORT="${YUKILOG_DEV_PG_PORT:-54329}"
readonly PG_DB="${YUKILOG_DEV_PG_DB:-yukilog_dev}"
readonly PG_USER="${USER:-$(id -un)}"
readonly DEV_DATABASE_URL="postgresql://${PG_USER}@${PG_HOST}:${PG_PORT}/${PG_DB}"

readonly BACKEND_HOST="127.0.0.1"
readonly BACKEND_PORT="${YUKILOG_DEV_BACKEND_PORT:-3000}"
readonly FRONTEND_HOST="127.0.0.1"
readonly FRONTEND_PORT="${YUKILOG_DEV_FRONTEND_PORT:-5173}"
readonly DEV_SUBSCRIPTION_SECRET="yukilog-local-dev-secret-not-for-production-0000"

readonly REMOTE_HOST="${YUKILOG_SSH_HOST:-lya@vps}"
readonly REMOTE_PORT="${YUKILOG_SSH_PORT:-2299}"

log() {
    printf '[yukilog-dev] %s\n' "$*"
}

die() {
    printf '[yukilog-dev] 错误：%s\n' "$*" >&2
    exit 1
}

require_cmd() {
    local cmd
    for cmd in "$@"; do
        command -v "$cmd" >/dev/null 2>&1 || die "缺少依赖命令：$cmd"
    done
}

kill_pid_file() {
    local name="$1"
    local pid_file="$PID_DIR/$name.pid"
    if [[ ! -f "$pid_file" ]]; then
        return 0
    fi
    local pid
    pid="$(tr -d '[:space:]' < "$pid_file" || true)"
    rm -f -- "$pid_file"
    if [[ -z "$pid" || ! "$pid" =~ ^[0-9]+$ ]]; then
        return 0
    fi
    if ! kill -0 "$pid" 2>/dev/null; then
        return 0
    fi
    log "停止 $name (PID $pid)..."
    # 若作为独立进程组启动，优先按进程组终止，防止子进程（如 esbuild/vite）残留
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    local i
    for i in {1..20}; do
        if ! kill -0 "$pid" 2>/dev/null; then
            return 0
        fi
        sleep 0.25
    done
    kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
}

stop_postgres() {
    if [[ -f "$PG_DATA_DIR/postmaster.pid" ]]; then
        log "关闭本地临时 PostgreSQL..."
        pg_ctl -D "$PG_DATA_DIR" -m fast stop >/dev/null 2>&1 || \
            pg_ctl -D "$PG_DATA_DIR" -m immediate stop >/dev/null 2>&1 || true
    fi
}

cleanup_runtime() {
    kill_pid_file "frontend"
    kill_pid_file "backend"
    stop_postgres
    if [[ -d "$RUNTIME_DIR" ]]; then
        log "清理临时运行目录：$RUNTIME_DIR"
        rm -rf -- "$RUNTIME_DIR"
    fi
}

cleanup_pull_tmp() {
    rm -f -- "$DB_DUMP_TMP" "$MEDIA_ARCHIVE_TMP"
    unset PULL_SUDO_PASS 2>/dev/null || true
}

format_bytes() {
    local bytes="$1"
    awk -v b="$bytes" 'BEGIN {
        if (b >= 1073741824) printf "%.2f GB", b / 1073741824;
        else if (b >= 1048576) printf "%.1f MB", b / 1048576;
        else if (b >= 1024) printf "%.1f KB", b / 1024;
        else printf "%d B", b;
    }'
}

cmd_pull_snapshot() {
    require_cmd ssh pg_restore tar awk
    local pull_db=true
    local pull_media=true
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --db-only) pull_media=false ;;
            --media-only) pull_db=false ;;
            *) die "未知参数：$1（支持 --db-only / --media-only）" ;;
        esac
        shift
    done

    mkdir -p -- "$SNAPSHOT_DIR"
    chmod 700 "$SNAPSHOT_DIR"

    log "即将通过只读 SSH 连接 ${REMOTE_HOST}:${REMOTE_PORT} 导出线上快照："
    [[ "$pull_db" == true ]] && log "  - 数据库快照 -> $DB_DUMP_FILE"
    [[ "$pull_media" == true ]] && log "  - 媒体归档   -> $MEDIA_ARCHIVE_FILE"
    log "远端严格只读：不修改生产库、不写入远端磁盘、不重启服务。"

    PULL_SUDO_PASS=""
    read -rsp "[yukilog-dev] 请输入远端服务器 ${REMOTE_HOST} 的 sudo 密码（仅在本地内存使用）: " PULL_SUDO_PASS
    printf '\n'
    [[ -n "$PULL_SUDO_PASS" ]] || die "未输入 sudo 密码，已取消。"

    trap cleanup_pull_tmp EXIT INT TERM

    if [[ "$pull_db" == true ]]; then
        log "正在流式导出线上 PostgreSQL（只读 pg_dump）..."
        printf '%s\n' "$PULL_SUDO_PASS" | ssh -T -p "$REMOTE_PORT" "$REMOTE_HOST" \
            'sudo -S -p "" sh -c '\''set -eu; set -a; . /etc/yukilog/yukilog.env; set +a; exec pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL"'\''' \
            > "$DB_DUMP_TMP"
        pg_restore --list "$DB_DUMP_TMP" >/dev/null || die "导出的数据库快照校验失败，已中止。"
        mv -f -- "$DB_DUMP_TMP" "$DB_DUMP_FILE"
        chmod 600 "$DB_DUMP_FILE"
        log "数据库快照已就绪：$(du -h "$DB_DUMP_FILE" | cut -f1)"
    fi

    if [[ "$pull_media" == true ]]; then
        log "正在统计线上媒体目录体积..."
        local total_bytes
        total_bytes="$(printf '%s\n' "$PULL_SUDO_PASS" | ssh -T -p "$REMOTE_PORT" "$REMOTE_HOST" \
            'sudo -S -p "" du -sb /var/lib/yukilog/media | cut -f1' | tr -d '[:space:]')"
        if [[ "$total_bytes" =~ ^[0-9]+$ ]]; then
            log "线上媒体总大小约 $(format_bytes "$total_bytes")，开始不二次压缩流式拉取（tar）..."
        else
            total_bytes=0
            log "开始流式拉取线上媒体目录（tar）..."
        fi

        local start_ts
        start_ts="$(date +%s)"
        : > "$MEDIA_ARCHIVE_TMP"
        (
            printf '%s\n' "$PULL_SUDO_PASS" | ssh -T -p "$REMOTE_PORT" "$REMOTE_HOST" \
                'sudo -S -p "" tar -C /var/lib/yukilog -cf - media' \
                > "$MEDIA_ARCHIVE_TMP"
        ) &
        local stream_pid=$!

        while kill -0 "$stream_pid" 2>/dev/null; do
            local got elapsed rate pct
            got="$(stat -c '%s' "$MEDIA_ARCHIVE_TMP" 2>/dev/null || echo 0)"
            elapsed=$(( $(date +%s) - start_ts ))
            (( elapsed < 1 )) && elapsed=1
            rate=$(( got / elapsed ))
            if (( total_bytes > 0 )); then
                pct=$(( got * 100 / total_bytes ))
                (( pct > 100 )) && pct=100
                printf '\r[yukilog-dev] 媒体进度：%s / %s (%d%%) · %s/s   ' \
                    "$(format_bytes "$got")" "$(format_bytes "$total_bytes")" "$pct" "$(format_bytes "$rate")"
            else
                printf '\r[yukilog-dev] 媒体已拉取：%s · %s/s   ' \
                    "$(format_bytes "$got")" "$(format_bytes "$rate")"
            fi
            sleep 1
        done
        printf '\n'
        wait "$stream_pid" || die "媒体拉取过程出错，已中止。"

        tar -tf "$MEDIA_ARCHIVE_TMP" >/dev/null || die "拉取的媒体归档校验失败，已中止。"
        mv -f -- "$MEDIA_ARCHIVE_TMP" "$MEDIA_ARCHIVE_FILE"
        rm -rf -- "$LEGACY_MEDIA_ARCHIVE_FILE" "$MEDIA_CACHE_DIR"
        chmod 600 "$MEDIA_ARCHIVE_FILE"
        log "媒体归档已就绪：$(/usr/bin/du -h "$MEDIA_ARCHIVE_FILE" | cut -f1)"
    fi

    cleanup_pull_tmp
    trap - EXIT INT TERM
    log "线上快照拉取并校验完成！"
}

run_low_prio() {
    local prefix=()
    command -v ionice >/dev/null 2>&1 && prefix+=(ionice -c 3)
    command -v nice >/dev/null 2>&1 && prefix+=(nice -n 15)
    "${prefix[@]}" "$@"
}

build_rust_binaries() {
    local skip_build="${1:-false}"
    local mig_bin="$ROOT/target/debug/yukilog-migration"
    local srv_bin="$ROOT/target/debug/yukilog-server"
    if [[ "$skip_build" == true && -x "$mig_bin" && -x "$srv_bin" ]]; then
        log "跳过编译，复用已有二进制（--no-build）。"
        return 0
    fi
    require_cmd cargo
    local jobs="${YUKILOG_DEV_JOBS:-3}"
    log "低优先级增量构建后端与迁移工具（jobs=${jobs}，避免抢占桌面资源）..."
    (
        cd -- "$ROOT"
        run_low_prio cargo build --quiet --jobs "$jobs" \
            -p yukilog-migration -p yukilog-server \
            --bin yukilog-migration --bin yukilog-server
    )
}

prepare_postgres() {
    require_cmd initdb pg_ctl psql createdb pg_restore
    mkdir -p -- "$PG_DATA_DIR" "$PG_SOCK_DIR" "$PID_DIR" "$LOG_DIR" "$MEDIA_WORK_DIR"
    chmod 700 "$PG_DATA_DIR" "$PG_SOCK_DIR"

    log "初始化独立用户态 PostgreSQL ($PG_HOST:$PG_PORT)..."
    initdb \
        --pgdata="$PG_DATA_DIR" \
        --username="$PG_USER" \
        --encoding=UTF8 \
        --auth=trust \
        --no-sync \
        --no-instructions \
        >"$LOG_DIR/initdb.log" 2>&1

    pg_ctl -D "$PG_DATA_DIR" -l "$PG_LOG_FILE" \
        -o "-h $PG_HOST -p $PG_PORT -k $PG_SOCK_DIR -c shared_buffers=32MB -c max_connections=20 -c fsync=off -c synchronous_commit=off -c full_page_writes=off" \
        start >/dev/null

    createdb -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" "$PG_DB"

    local mig_bin="$ROOT/target/debug/yukilog-migration"
    if [[ -f "$DB_DUMP_FILE" ]]; then
        log "导入线上数据库快照：$DB_DUMP_FILE"
        pg_restore \
            --host="$PG_HOST" \
            --port="$PG_PORT" \
            --username="$PG_USER" \
            --dbname="$PG_DB" \
            --no-owner \
            --no-privileges \
            --exit-on-error \
            "$DB_DUMP_FILE"
        log "线上数据库快照导入完成，执行待应用版本迁移..."
        env DATABASE_URL="$DEV_DATABASE_URL" "$mig_bin" up
        log "线上数据库快照与顺序迁移已就绪。"
    else
        log "未找到线上快照（$DB_DUMP_FILE），执行基线迁移生成本地种子库..."
        env DATABASE_URL="$DEV_DATABASE_URL" "$mig_bin" up
        log "基线种子库初始化完成。"
    fi
}

prepare_media() {
    mkdir -p -- "$MEDIA_WORK_DIR/assets" "$MEDIA_WORK_DIR/staging"
    local archive=""
    if [[ -f "$MEDIA_ARCHIVE_FILE" ]]; then
        archive="$MEDIA_ARCHIVE_FILE"
    elif [[ -f "$LEGACY_MEDIA_ARCHIVE_FILE" ]]; then
        archive="$LEGACY_MEDIA_ARCHIVE_FILE"
    fi

    if [[ -n "$archive" ]]; then
        if [[ ! -d "$MEDIA_CACHE_DIR/media" || "$archive" -nt "$MEDIA_CACHE_DIR/.stamp" ]]; then
            log "首次解压媒体快照至缓存目录（后续启动将零拷贝硬链接秒启）..."
            rm -rf -- "$MEDIA_CACHE_DIR"
            mkdir -p -- "$MEDIA_CACHE_DIR"
            if [[ "$archive" == *.tar.gz ]]; then
                run_low_prio tar -xzf "$archive" -C "$MEDIA_CACHE_DIR"
            else
                run_low_prio tar -xf "$archive" -C "$MEDIA_CACHE_DIR"
            fi
            touch "$MEDIA_CACHE_DIR/.stamp"
        fi
        rm -rf -- "$MEDIA_WORK_DIR"
        cp -al "$MEDIA_CACHE_DIR/media" "$MEDIA_WORK_DIR"
        mkdir -p -- "$MEDIA_WORK_DIR/assets" "$MEDIA_WORK_DIR/staging"
    else
        log "未找到媒体归档（$MEDIA_ARCHIVE_FILE），使用空本地媒体目录。"
    fi
}

wait_http_ready() {
    local url="$1"
    local label="$2"
    local attempts="${3:-60}"
    local i
    for ((i = 1; i <= attempts; i++)); do
        if curl --silent --fail "$url" >/dev/null 2>&1; then
            log "$label 已就绪：$url"
            return 0
        fi
        sleep 0.5
    done
    die "$label 启动超时：$url（请检查 $LOG_DIR 下的日志）"
}

start_backend() {
    local public_origin="$1"
    require_cmd curl

    local web_dir="$ROOT/web/dist"
    if [[ -f "$ROOT/hanakoi/public/app.js" ]]; then
        web_dir="$ROOT/hanakoi"
    fi

    local server_bin="$ROOT/target/debug/yukilog-server"
    log "启动 Rust 后端（http://${BACKEND_HOST}:${BACKEND_PORT}，origin=${public_origin}）..."
    setsid env \
        DATABASE_URL="$DEV_DATABASE_URL" \
        YUKILOG_LISTEN_ADDR="${BACKEND_HOST}:${BACKEND_PORT}" \
        YUKILOG_PUBLIC_ORIGIN="$public_origin" \
        YUKILOG_MEDIA_DIR="$MEDIA_WORK_DIR" \
        YUKILOG_WEB_DIR="$web_dir" \
        YUKILOG_SUBSCRIPTION_SECRET="$DEV_SUBSCRIPTION_SECRET" \
        RUST_LOG="yukilog_server=info,tower_http=info" \
        "$server_bin" \
        >"$LOG_DIR/backend.log" 2>&1 < /dev/null &
    printf '%s\n' "$!" > "$PID_DIR/backend.pid"

    wait_http_ready "http://${BACKEND_HOST}:${BACKEND_PORT}/health/ready" "Rust 后端" 60
}

start_frontend() {
    if [[ -f "$ROOT/hanakoi/public/app.js" && ! -d "$ROOT/web" ]]; then
        log "已切换至零构建纯原生前端 hanakoi/，由后端直接托管，无需前端开发服。"
        return 0
    fi
    require_cmd pnpm
    log "启动前端开发服（http://${FRONTEND_HOST}:${FRONTEND_PORT}，代理至后端 :${BACKEND_PORT}）..."
    setsid nice -n 10 bash -c "cd '$ROOT/web' && exec pnpm vite --host '$FRONTEND_HOST' --port '$FRONTEND_PORT' --strictPort" \
        >"$LOG_DIR/frontend.log" 2>&1 < /dev/null &
    printf '%s\n' "$!" > "$PID_DIR/frontend.pid"

    wait_http_ready "http://${FRONTEND_HOST}:${FRONTEND_PORT}/" "前端开发服" 60
}

cmd_start() {
    local backend_only=false
    local foreground=false
    local no_build=false
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --backend-only) backend_only=true ;;
            --fg|--foreground) foreground=true ;;
            --no-build) no_build=true ;;
            *) die "未知参数：$1" ;;
        esac
        shift
    done

    # 启动前先自动清理任何残留实例，避免端口或孤儿进程冲突
    cleanup_runtime

    if [[ "$foreground" == true ]]; then
        trap 'printf "\n"; cleanup_runtime; exit 0' INT TERM EXIT
    else
        trap 'log "启动过程失败，自动回滚清理..."; cleanup_runtime; exit 1' ERR
    fi

    local public_origin="http://${BACKEND_HOST}:${BACKEND_PORT}"
    if [[ "$backend_only" != true && -d "$ROOT/web" && ! -f "$ROOT/hanakoi/public/app.js" ]]; then
        public_origin="http://${FRONTEND_HOST}:${FRONTEND_PORT}"
    fi

    build_rust_binaries "$no_build"
    prepare_postgres
    prepare_media
    start_backend "$public_origin"
    if [[ "$backend_only" != true ]]; then
        start_frontend
    fi

    if [[ "$foreground" != true ]]; then
        trap - ERR
    fi

    printf '\n'
    log "本地隔离全栈环境已启动："
    log "  PostgreSQL : $DEV_DATABASE_URL"
    log "  后端 / SSR : http://${BACKEND_HOST}:${BACKEND_PORT}/ （书简版加 ?ssr=1）"
    if [[ "$backend_only" != true && -d "$ROOT/web" ]]; then
        log "  前端开发服 : http://${FRONTEND_HOST}:${FRONTEND_PORT}/ （管理端 /admin 或 #/）"
    fi
    log "  日志目录   : $LOG_DIR"

    if [[ "$foreground" == true ]]; then
        log "当前为前台模式，按 Ctrl-C 将自动停止所有服务并清理临时数据库。"
        while true; do
            sleep 2
            local bpid
            bpid="$(cat "$PID_DIR/backend.pid" 2>/dev/null || true)"
            if [[ -n "$bpid" ]] && ! kill -0 "$bpid" 2>/dev/null; then
                die "Rust 后端进程意外退出，请检查 $LOG_DIR/backend.log"
            fi
        done
    else
        log "结束联调后请运行：$0 stop（将自动关闭所有进程并清理临时 PostgreSQL）"
    fi
}

cmd_stop() {
    cleanup_runtime
    log "本地隔离环境已全部停止并清理完毕。"
}

cmd_status() {
    local pg_up="stopped"
    if [[ -f "$PG_DATA_DIR/postmaster.pid" ]] && pg_isready -h "$PG_HOST" -p "$PG_PORT" >/dev/null 2>&1; then
        pg_up="running ($PG_HOST:$PG_PORT/$PG_DB)"
    fi
    local backend_up="stopped"
    if [[ -f "$PID_DIR/backend.pid" ]] && kill -0 "$(cat "$PID_DIR/backend.pid")" 2>/dev/null; then
        backend_up="running (PID $(cat "$PID_DIR/backend.pid"), :$BACKEND_PORT)"
    fi
    local frontend_up="stopped"
    if [[ -f "$PID_DIR/frontend.pid" ]] && kill -0 "$(cat "$PID_DIR/frontend.pid")" 2>/dev/null; then
        frontend_up="running (PID $(cat "$PID_DIR/frontend.pid"), :$FRONTEND_PORT)"
    fi
    local snap_db="缺失"
    [[ -f "$DB_DUMP_FILE" ]] && snap_db="就绪 ($(du -h "$DB_DUMP_FILE" | cut -f1))"
    local snap_media="缺失"
    if [[ -f "$MEDIA_ARCHIVE_FILE" ]]; then
        snap_media="就绪 ($(du -h "$MEDIA_ARCHIVE_FILE" | cut -f1))"
    elif [[ -f "$LEGACY_MEDIA_ARCHIVE_FILE" ]]; then
        snap_media="就绪 ($(du -h "$LEGACY_MEDIA_ARCHIVE_FILE" | cut -f1))"
    fi

    printf 'PostgreSQL : %s\n' "$pg_up"
    printf 'Backend    : %s\n' "$backend_up"
    printf 'Frontend   : %s\n' "$frontend_up"
    printf 'DB 快照    : %s\n' "$snap_db"
    printf '媒体归档   : %s\n' "$snap_media"
}

cmd_psql() {
    [[ -f "$PG_DATA_DIR/postmaster.pid" ]] || die "本地临时 PostgreSQL 未运行，请先执行 $0 start"
    exec psql "$DEV_DATABASE_URL" "$@"
}

cmd_create_admin() {
    [[ -f "$PG_DATA_DIR/postmaster.pid" ]] || die "本地临时 PostgreSQL 未运行，请先执行 $0 start"
    [[ $# -eq 2 ]] || die "用法：$0 create-admin <username> <display-name>"
    (
        cd -- "$ROOT"
        env DATABASE_URL="$DEV_DATABASE_URL" cargo run --quiet -p yukilog-server --bin yukilog-admin -- create-admin "$1" "$2"
    )
}

cmd_purge() {
    cleanup_runtime
    if [[ -d "$SNAPSHOT_DIR" ]]; then
        log "删除本地离线快照缓存：$SNAPSHOT_DIR"
        rm -rf -- "$SNAPSHOT_DIR"
    fi
    log "已彻底清空全部本地临时数据与快照。"
}

usage() {
    cat <<EOF
用法：$0 <命令> [参数]

命令：
  pull-snapshot [--db-only|--media-only]
                             通过只读 SSH 从线上服务器流式拉取数据库与媒体快照到本地 .build-tmp/snapshots/（带实时进度）
  start [--fg] [--backend-only] [--no-build]
                             低优先级增量构建并启动隔离环境；--fg 为前台模式（Ctrl-C 自动清理），--no-build 复用已有二进制秒启
  stop                       优雅停止所有本地开发进程、关闭临时 PostgreSQL 并删除临时运行目录
  status                     查看本地服务与离线快照状态
  psql [psql参数...]         连接到正在运行的本地临时 PostgreSQL
  create-admin <用户名> <显示名>
                             在本地临时库创建测试管理员账号
  purge                      停止服务并彻底删除临时运行态与离线快照缓存
EOF
}

main() {
    local subcmd="${1:-}"
    shift || true
    case "$subcmd" in
        pull-snapshot) cmd_pull_snapshot "$@" ;;
        start)         cmd_start "$@" ;;
        stop)          cmd_stop "$@" ;;
        status)        cmd_status "$@" ;;
        psql)          cmd_psql "$@" ;;
        create-admin)  cmd_create_admin "$@" ;;
        purge)         cmd_purge "$@" ;;
        -h|--help|"")  usage ;;
        *)             die "未知命令：$subcmd（运行 $0 --help 查看帮助）" ;;
    esac
}

main "$@"
