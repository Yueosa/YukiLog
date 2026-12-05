#!/usr/bin/env bash
# 单向同步上游 ../LianMarkup 的 Rust 解析器、测试、样文、共享零构建正文/编辑器层与静态 vendor。
# 严格遵守双仓库规则：上游是唯一修改点，YukiLog 内只同步不修改。

set -Eeuo pipefail

readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
readonly UPSTREAM="${LIANMARKUP_UPSTREAM:-$(cd -- "$ROOT/../LianMarkup" && pwd)}"

[[ -d "$UPSTREAM/src" && -d "$UPSTREAM/shared" && -d "$UPSTREAM/vendor" ]] \
    || { printf '错误：未找到有效上游仓库：%s\n' "$UPSTREAM" >&2; exit 1; }

readonly UPSTREAM_SHA="$(git -C "$UPSTREAM" rev-parse --short HEAD)"
readonly UPSTREAM_FULL="$(git -C "$UPSTREAM" rev-parse HEAD)"

printf '[sync-lianmarkup] 上游仓库：%s (%s)\n' "$UPSTREAM" "$UPSTREAM_SHA"

# 1. Rust 解析器、测试与样文 -> lianmarkup/
rm -rf -- "$ROOT/lianmarkup/src" "$ROOT/lianmarkup/tests" "$ROOT/lianmarkup/shared"
mkdir -p -- "$ROOT/lianmarkup/src" "$ROOT/lianmarkup/tests" "$ROOT/lianmarkup/examples" "$ROOT/lianmarkup/shared"
cp "$UPSTREAM/src/"*.rs "$ROOT/lianmarkup/src/"
cp "$UPSTREAM/tests/"*.rs "$ROOT/lianmarkup/tests/"
cp "$UPSTREAM/examples/first-post.ly" "$ROOT/lianmarkup/examples/first-post.ly"
cp "$UPSTREAM/shared/"* "$ROOT/lianmarkup/shared/"

# 2. 共享纯原生正文/编辑器前端层 -> hanakoi/shared/lianmarkup/（只读镜像）
rm -rf -- "$ROOT/hanakoi/shared/lianmarkup"
mkdir -p -- "$ROOT/hanakoi/shared/lianmarkup"
cp "$UPSTREAM/shared/"* "$ROOT/hanakoi/shared/lianmarkup/"

# 3. 锁死版本的静态懒加载 vendor（katex + mermaid + codemirror6，YukiLog 服务端已用 ammonia 消毒，无需 dompurify）
rm -rf -- "$ROOT/hanakoi/vendor/katex" "$ROOT/hanakoi/vendor/mermaid" "$ROOT/hanakoi/vendor/codemirror"
mkdir -p -- "$ROOT/hanakoi/vendor"
cp -r "$UPSTREAM/vendor/katex" "$ROOT/hanakoi/vendor/katex"
cp -r "$UPSTREAM/vendor/mermaid" "$ROOT/hanakoi/vendor/mermaid"
cp -r "$UPSTREAM/vendor/codemirror" "$ROOT/hanakoi/vendor/codemirror"
cp "$UPSTREAM/vendor/VERSIONS.txt" "$ROOT/hanakoi/vendor/VERSIONS.txt"

cat > "$ROOT/lianmarkup/UPSTREAM_REV" <<EOF
upstream_commit=$UPSTREAM_FULL
upstream_short=$UPSTREAM_SHA
synced_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF

printf '[sync-lianmarkup] 验证内嵌 lianmarkup crate 测试...\n'
(
    cd -- "$ROOT"
    CARGO_TARGET_DIR="$ROOT/target" cargo test --quiet -p lianmarkup
)

printf '[sync-lianmarkup] 同步完成！上游提交：%s\n' "$UPSTREAM_SHA"
printf '[sync-lianmarkup] 提示：请按双仓库规则单独提交同步 commit：\n'
printf '  git add lianmarkup hanakoi/shared/lianmarkup hanakoi/vendor && git commit -m "chore(lianmarkup): sync upstream at %s"\n' "$UPSTREAM_SHA"
