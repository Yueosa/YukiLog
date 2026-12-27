#!/usr/bin/env bash
# YukiLog 云端一键安装 / 平滑更新脚本（Git Pull 模式）
#
# 典型工作流：
#   本地 git push → 云端直接执行（任意目录均可，默认自动以原仓库属主 git pull --ff-only）：
#     sudo ~/YukiLog/ops/deploy-from-git.sh
#   首次跑完后已自动注册全局命令 /usr/local/sbin/yukilog-update，以后只需：
#     sudo yukilog-update
#   （如需跳过拉取直接部署本地提交，可传 --no-pull）
#
# 自动模式判定：
#   - /etc/yukilog/yukilog.env 不存在 → 【首次安装模式 (install)】
#       1) 引导 ./ops/bootstrap-host.sh（初始化依赖、用户、PostgreSQL、env、systemd、nginx）
#       2) 调用 ./ops/build-release.sh 编译 Rust 后端 + 打包纯原生 hanakoi/（零 Node.js）
#       3) 调用 /usr/local/sbin/yukilog-deploy 完成首次迁移、上线与健康检查
#       4) 输出创建首个管理员与开启 HTTPS 的指引
#   - /etc/yukilog/yukilog.env 已存在 → 【平滑更新模式 (update)】
#       1) 同步最新运维脚本 (/usr/local/sbin/yukilog-*)、systemd unit 与 Nginx 配置（含校验回滚保护）
#       2) 确保 /etc/yukilog/yukilog.env 已配置 YUKILOG_WEB_DIR=/var/www/yukilog/current/hanakoi
#       3) 编译发布包（复用构建缓存加速增量编译，自动控制并行数防小内存 OOM）
#       4) 调用 /usr/local/sbin/yukilog-deploy：全量备份 → 顺序数据库迁移 → 原子切换 → 健康检查（失败自动回滚）→ reload nginx

set -Eeuo pipefail
umask 022

readonly OPS_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly ROOT="$(cd -- "$OPS_DIR/.." && pwd)"
readonly ENV_FILE="/etc/yukilog/yukilog.env"
readonly BOOTSTRAP_CONF="/etc/yukilog/bootstrap.conf"
readonly NGINX_AVAILABLE="/etc/nginx/sites-available/yukilog-blog.conf"
readonly NGINX_ENABLED="/etc/nginx/sites-enabled/yukilog-blog.conf"
readonly INCOMING_DIR="/var/www/yukilog/incoming"
readonly BUILD_CACHE_ROOT="${YUKILOG_BUILD_ROOT:-/var/www/yukilog/build-cache}"

C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'; C_CYAN=$'\033[36m'
C_BOLD=$'\033[1m'; C_NC=$'\033[0m'

info()  { printf '%s[+]%s %s\n' "$C_GREEN" "$C_NC" "$*"; }
step()  { printf '\n%s==> %s%s\n' "$C_CYAN$C_BOLD" "$*" "$C_NC"; }
warn()  { printf '%s[!]%s %s\n' "$C_YELLOW" "$C_NC" "$*" >&2; }
die()   { printf '%s[x]%s %s\n' "$C_RED" "$C_NC" "$*" >&2; exit 1; }

usage() {
    cat <<EOF
用法：sudo $0 [选项]

选项：
  --no-pull           跳过自动 git pull --ff-only，直接部署当前工作区提交
  --pull              显式开启部署前自动拉取（现已为默认行为，保留兼容）
  --no-nginx-sync     更新模式下跳过 Nginx 模板同步（若手工改过 nginx 配置可用）
  --jobs <N>          指定 Cargo 编译并发数（默认按 CPU 核数自动限制为 1~2 防小内存 OOM）
  --version <VER>     手动指定发布版本号（默认自动生成 YYYYMMDDTHHMMSSZ-<gitsha>）
  -h, --help          显示帮助

环境变量（首次安装模式可传给 bootstrap-host.sh）：
  YUKILOG_DOMAIN, YUKILOG_CERT_EMAIL, YUKILOG_INSTALL_POSTGRES, YUKILOG_DATABASE_URL
EOF
}

ORIG_ARGS=("$@")
DO_PULL=true
SYNC_NGINX=true
BUILD_JOBS="${CARGO_BUILD_JOBS:-}"
CUSTOM_VERSION=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --pull) DO_PULL=true ;;
        --no-pull) DO_PULL=false ;;
        --no-nginx-sync) SYNC_NGINX=false ;;
        --jobs)
            shift
            [[ $# -gt 0 && "$1" =~ ^[1-9][0-9]*$ ]] || die "--jobs 需要正整数"
            BUILD_JOBS="$1"
            ;;
        --version)
            shift
            [[ $# -gt 0 ]] || die "--version 缺少参数"
            CUSTOM_VERSION="$1"
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            die "未知参数：$1（运行 $0 --help 查看帮助）"
            ;;
    esac
    shift
done

[[ $EUID -eq 0 ]] || die "请以 root 运行（例如：sudo $0）"

# 探测仓库属主与 cargo/rustup 工具链（sudo 常会重置 PATH）
readonly REPO_OWNER="$(stat -c '%U' "$ROOT")"
detect_cargo_in_path() {
    local sudo_home="" owner_home=""
    if [[ -n "${SUDO_USER:-}" ]]; then
        sudo_home="$(getent passwd "$SUDO_USER" | cut -d: -f6 || true)"
    fi
    if [[ -n "$REPO_OWNER" && "$REPO_OWNER" != "root" ]]; then
        owner_home="$(getent passwd "$REPO_OWNER" | cut -d: -f6 || true)"
    fi

    if ! command -v cargo >/dev/null 2>&1; then
        local candidates=()
        [[ -n "$sudo_home" ]] && candidates+=("$sudo_home/.cargo/bin")
        [[ -n "$owner_home" ]] && candidates+=("$owner_home/.cargo/bin")
        candidates+=("/root/.cargo/bin" "/usr/local/cargo/bin")

        local dir found=false
        for dir in "${candidates[@]}"; do
            if [[ -x "$dir/cargo" ]]; then
                export PATH="$dir:$PATH"
                info "已自动定位 Rust 工具链：$dir"
                found=true
                break
            fi
        done
        [[ "$found" == true ]] || die "未找到 cargo！请先安装 Rust 工具链（如 rustup），或把 cargo 所在目录加入 PATH。"
    fi

    # sudo 下 HOME 常为 /root，导致 rustup 找不到原用户的默认工具链；自动补齐 RUSTUP_HOME
    if [[ -z "${RUSTUP_HOME:-}" ]]; then
        local r_candidates=()
        [[ -n "$sudo_home" ]] && r_candidates+=("$sudo_home/.rustup")
        [[ -n "$owner_home" ]] && r_candidates+=("$owner_home/.rustup")
        r_candidates+=("/root/.rustup" "/usr/local/rustup")

        local rdir
        for rdir in "${r_candidates[@]}"; do
            if [[ -f "$rdir/settings.toml" || -d "$rdir/toolchains" ]]; then
                export RUSTUP_HOME="$rdir"
                info "已自动定位 RUSTUP_HOME：$rdir"
                break
            fi
        done
    fi
}

git_in_repo() {
    if [[ "$REPO_OWNER" != "root" ]]; then
        runuser -u "$REPO_OWNER" -- git -C "$ROOT" "$@"
    else
        git -C "$ROOT" "$@"
    fi
}

git_pull_if_requested() {
    if [[ "$DO_PULL" != true ]]; then
        return 0
    fi
    step "拉取最新代码（git pull --ff-only）"
    local before_sha after_sha
    before_sha="$(git_in_repo rev-parse HEAD 2>/dev/null || true)"
    git_in_repo pull --ff-only
    after_sha="$(git_in_repo rev-parse HEAD 2>/dev/null || true)"
    # 若拉取产生了新提交（含本脚本自身可能已更新），立即以最新脚本从头重入并跳过二次拉取
    if [[ -n "$before_sha" && -n "$after_sha" && "$before_sha" != "$after_sha" ]]; then
        info "已更新代码（${before_sha:0:8} → ${after_sha:0:8}），自动切换至新版部署脚本执行…"
        exec "$OPS_DIR/deploy-from-git.sh" ${ORIG_ARGS[@]+"${ORIG_ARGS[@]}"} --no-pull
    fi
}

install_update_shortcut() {
    install -d -m 755 /etc/yukilog
    printf '%s\n' "$ROOT" > /etc/yukilog/repo-path
    chmod 644 /etc/yukilog/repo-path
    install -m 755 "$OPS_DIR/yukilog-update" /usr/local/sbin/yukilog-update
}

resolve_domain() {
    local domain=""
    if [[ -r "$BOOTSTRAP_CONF" ]]; then
        # shellcheck disable=SC1090
        domain="$(bash -c 'source "$1" >/dev/null 2>&1; printf "%s" "${DOMAIN:-}"' _ "$BOOTSTRAP_CONF")"
    fi
    if [[ -z "$domain" && -r "$ENV_FILE" ]]; then
        local origin
        origin="$(grep -E '^YUKILOG_PUBLIC_ORIGIN=' "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '[:space:]"'"'" || true)"
        domain="${origin#https://}"
        domain="${domain#http://}"
        domain="${domain%%/*}"
        domain="${domain%%:*}"
    fi
    printf '%s' "$domain"
}

sync_ops_and_services() {
    step "同步最新运维脚本与 systemd 服务定义"
    install_update_shortcut
    install -m 755 "$OPS_DIR/yukilog-deploy" /usr/local/sbin/yukilog-deploy
    install -m 755 "$OPS_DIR/yukilog-backup" /usr/local/sbin/yukilog-backup
    install -m 755 "$OPS_DIR/yukilog-restore" /usr/local/sbin/yukilog-restore
    install -m 755 "$OPS_DIR/enable-https.sh" /usr/local/sbin/yukilog-enable-https
    if [[ -d /etc/letsencrypt/renewal-hooks/deploy ]]; then
        install -m 755 "$OPS_DIR/certbot-reload-nginx" /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
    fi

    local unit_changed=false
    for unit in yukilog-server.service yukilog-mailer.service; do
        if ! cmp -s "$OPS_DIR/systemd/$unit" "/etc/systemd/system/$unit" 2>/dev/null; then
            install -m 644 "$OPS_DIR/systemd/$unit" "/etc/systemd/system/$unit"
            unit_changed=true
        fi
    done
    if [[ "$unit_changed" == true ]]; then
        systemctl daemon-reload
        info "已更新 systemd unit 并执行 daemon-reload"
    fi

    # 确保旧机升级时环境文件显式指向 current/hanakoi
    if [[ -f "$ENV_FILE" ]]; then
        if grep -qE '^YUKILOG_WEB_DIR=' "$ENV_FILE"; then
            sed -i 's|^YUKILOG_WEB_DIR=.*|YUKILOG_WEB_DIR=/var/www/yukilog/current/hanakoi|' "$ENV_FILE"
        else
            printf '\nYUKILOG_WEB_DIR=/var/www/yukilog/current/hanakoi\n' >> "$ENV_FILE"
        fi
        chmod 600 "$ENV_FILE"
    fi

    if [[ "$SYNC_NGINX" == true ]]; then
        local domain
        domain="$(resolve_domain)"
        if [[ -z "$domain" ]]; then
            warn "未能推断站点域名，跳过 Nginx 模板同步。"
            return 0
        fi
        install -d -m 755 /usr/local/lib/yukilog/nginx
        sed "s/blog\.yeastar\.xin/$domain/g" "$OPS_DIR/nginx/yukilog.conf" \
            > /usr/local/lib/yukilog/nginx/yukilog.conf
        chmod 644 /usr/local/lib/yukilog/nginx/yukilog.conf

        local src_tpl="$OPS_DIR/nginx/yukilog-http-bootstrap.conf"
        if [[ -s "/etc/letsencrypt/live/$domain/fullchain.pem" ]]; then
            src_tpl="$OPS_DIR/nginx/yukilog.conf"
        fi

        local rendered tmp_backup
        rendered="$(mktemp)"
        sed "s/blog\.yeastar\.xin/$domain/g" "$src_tpl" > "$rendered"
        if ! cmp -s "$rendered" "$NGINX_AVAILABLE" 2>/dev/null; then
            tmp_backup="$(mktemp)"
            [[ -f "$NGINX_AVAILABLE" ]] && cp -a "$NGINX_AVAILABLE" "$tmp_backup"
            install -m 644 "$rendered" "$NGINX_AVAILABLE"
            ln -sfn "$NGINX_AVAILABLE" "$NGINX_ENABLED"
            if nginx -t >/dev/null 2>&1; then
                info "已同步最新 Nginx 配置（域名：$domain）并通过 nginx -t 校验"
            else
                warn "新 Nginx 模板校验失败，已自动回滚旧配置！"
                [[ -s "$tmp_backup" ]] && install -m 644 "$tmp_backup" "$NGINX_AVAILABLE"
                rm -f -- "$rendered" "$tmp_backup"
                die "请检查 $NGINX_AVAILABLE 或传入 --no-nginx-sync 跳过 Nginx 同步。"
            fi
            rm -f -- "$tmp_backup"
        else
            info "Nginx 配置已是最新（域名：$domain）"
        fi
        rm -f -- "$rendered"
    fi
}

build_and_deploy() {
    detect_cargo_in_path

    local sha version jobs
    sha="$(git_in_repo rev-parse --short=12 HEAD)"
    version="${CUSTOM_VERSION:-$(date -u +%Y%m%dT%H%M%SZ)-${sha}}"
    if [[ -n "$BUILD_JOBS" ]]; then
        jobs="$BUILD_JOBS"
    else
        local cpus
        cpus="$(nproc 2>/dev/null || echo 2)"
        (( cpus > 2 )) && jobs=2 || jobs="$cpus"
    fi

    step "构建发布包（版本：$version，并发 jobs=$jobs，零 Node.js）"
    mkdir -p -- "$INCOMING_DIR" "$BUILD_CACHE_ROOT"
    YUKILOG_BUILD_ROOT="$BUILD_CACHE_ROOT" \
    CARGO_HOME="${CARGO_HOME:-$BUILD_CACHE_ROOT/cargo-home}" \
    CARGO_BUILD_JOBS="$jobs" \
        "$OPS_DIR/build-release.sh" "$version" "$INCOMING_DIR"

    local archive="$INCOMING_DIR/yukilog-$version.tar.gz"
    step "原子切换上线（含备份、顺序数据库迁移与健康探针）"
    /usr/local/sbin/yukilog-deploy "$archive"
}

main() {
    git_pull_if_requested

    local branch commit_msg
    branch="$(git_in_repo rev-parse --abbrev-ref HEAD 2>/dev/null || echo detached)"
    commit_msg="$(git_in_repo log -1 --oneline 2>/dev/null || echo unknown)"
    info "仓库目录：$ROOT"
    info "当前版本：$branch @ $commit_msg"

    if [[ ! -f "$ENV_FILE" ]]; then
        step "检测到未初始化环境（缺少 $ENV_FILE）→ 进入【首次安装模式】"
        "$OPS_DIR/bootstrap-host.sh"
        install_update_shortcut
        build_and_deploy
        cat <<EOF

${C_GREEN}${C_BOLD}YukiLog 首次安装与上线已完成！${C_NC}
后续仅需两步收尾：
  1. 创建首个管理员账号：
     sudo bash -c 'set -a; source /etc/yukilog/yukilog.env; set +a; \\
       exec /var/www/yukilog/current/bin/yukilog-admin create-admin <username> <display-name>'
  2. 签发并启用 HTTPS（若尚未配置证书）：
     sudo yukilog-enable-https
以后日常更新在服务器任意目录只需一行：sudo yukilog-update
EOF
    else
        step "检测到已有生产环境（$ENV_FILE）→ 进入【平滑更新模式】"
        sync_ops_and_services
        build_and_deploy
        printf '\n%s%sYukiLog 平滑更新完成！%s\n' "$C_GREEN" "$C_BOLD" "$C_NC"
    fi
}

main "$@"
