#!/usr/bin/env bash
# YukiLog 架构防漂移一键门禁（后端五层数据流边界 + 前端分域 Token / 四层组件 / 懒加载闭环）
# 任何新功能合入 main 前必须保证本脚本全绿退出（exit 0）。

set -Eeuo pipefail

readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
builtin cd -- "$ROOT"

FAILURES=0

pass() {
    printf '  [PASS] %s\n' "$1"
}

fail() {
    printf '  [FAIL] %s\n' "$1" >&2
    FAILURES=$((FAILURES + 1))
}

assert_zero_grep() {
    local label="$1"
    local pattern="$2"
    shift 2
    local out
    out="$(grep -rnE "$pattern" "$@" 2>/dev/null | grep -vE '^[^:]+:[0-9]+:\s*//' || true)"
    if [[ -z "$out" ]]; then
        pass "$label"
    else
        fail "$label"
        printf '%s\n' "$out" | head -n 20 >&2
    fi
}

printf '=== [1/3] 后端五层数据流与零 Panic 门禁 ===\n'
assert_zero_grep "AppError 仅限于 http/ 与 site/ 边界" '\bAppError\b' \
    backend/src/domain backend/src/repo backend/src/ops backend/src/service
assert_zero_grep "domain/service/http/site 零 sea_orm 依赖" '\bsea_orm\b' \
    backend/src/domain backend/src/service backend/src/http backend/src/site
assert_zero_grep "http/ 与 site/ 零 entities:: 引用" '\bentities::' \
    backend/src/http backend/src/site
assert_zero_grep "http/、site/、ops/ 零 repo:: 调用" '\brepo::' \
    backend/src/http backend/src/site backend/src/ops
assert_zero_grep "ops/ 零 service:: 与 entities:: 引用" '\b(service|entities)::' \
    backend/src/ops
assert_zero_grep "repo/ 零 ops:: 反向依赖" '\bops::' \
    backend/src/repo
assert_zero_grep "service/ 零 reqwest 直连外呼" '\breqwest\b' \
    backend/src/service
assert_zero_grep "http/ 零 tokio::fs 直接落盘" 'tokio::fs' \
    backend/src/http
assert_zero_grep "domain/ 与 service/ 零 HTTP serde 派生与属性" '(use serde\b|serde::(Serialize|Deserialize)|#\[serde)' \
    backend/src/domain backend/src/service
assert_zero_grep "backend/src/ 零同步直连 send_direct" '\bsend_direct\b' \
    backend/src
assert_zero_grep "service/dispatch/ 零全表 list_all 加载" '\blist_all' \
    backend/src/service/dispatch
assert_zero_grep "error.rs 零 DbErr / sqlx 泄露" '\b(DbErr|sqlx)\b' \
    backend/src/error.rs

if [[ "${YUKILOG_SKIP_CLIPPY:-0}" != "1" ]]; then
    if CARGO_TARGET_DIR="$ROOT/target" cargo clippy \
        -p yukilog-server -p yukilog-migration \
        --no-deps --offline --lib --bins --quiet >/dev/null 2>&1; then
        pass "cargo clippy（含生产代码零 unwrap/expect 强约束）"
    else
        fail "cargo clippy（请运行 cargo clippy -p yukilog-server -p yukilog-migration --no-deps --offline --lib --bins 查看详情）"
    fi
fi

printf '\n=== [2/3] 前端零构建、语法与四层依赖门禁 ===\n'
if [[ -z "$(find hanakoi -name '*.mjs' ! -path 'hanakoi/vendor/*')" ]]; then
    pass "hanakoi/ 零 .mjs 后缀文件（Nginx 1.18 MIME 红线）"
else
    fail "检测到非法 .mjs 文件"
fi

JS_ERR=0
while IFS= read -r -d '' file; do
    if ! node --check "$file" >/dev/null 2>&1; then
        printf '    syntax error: %s\n' "$file" >&2
        JS_ERR=1
    fi
done < <(find hanakoi -name '*.js' ! -path 'hanakoi/vendor/*' -print0)
if [[ "$JS_ERR" -eq 0 ]]; then
    pass "全仓自有 ESM 语法校验（node --check）"
else
    fail "存在 JS 语法错误"
fi

assert_zero_grep "零残留旧 tokens.css / arcade-dark.css 引用" '(tokens\.css|arcade-dark\.css)' \
    backend/src hanakoi/admin hanakoi/public hanakoi/shared hanakoi/yuki-editor
assert_zero_grep "零残留旧 components/ 路径引用" '(shared|public|admin)/components/' \
    backend/src hanakoi/admin hanakoi/public hanakoi/shared hanakoi/yuki-editor
assert_zero_grep "页面与电玩厅零原生 <select> 标签" '<select\b' \
    hanakoi/admin/pages hanakoi/public/pages hanakoi/public/arcade/hub
assert_zero_grep "页面容器动画零 fill: 'both'" "fill:[[:space:]]*['\"]both['\"]" \
    hanakoi/admin/pages hanakoi/public/pages hanakoi/public/shell hanakoi/public/arcade/hub

printf '\n=== [3/3] 前端静态闭包、分层边界、文件规模与 CSS Token 门禁 ===\n'
if node - <<'NODE'
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const errors = [];

function walk(dir, ext) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full.includes(`${path.sep}vendor`) || full.includes(`${path.sep}lianmarkup`)) continue;
      out.push(...walk(full, ext));
    } else if (entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/');
}

const STATIC_IMPORT_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
const NEW_URL_RE = /new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;

const allJs = walk(path.join(ROOT, 'hanakoi'), '.js');
const staticGraph = new Map();
const fullGraph = new Map();

function stripJsComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

for (const file of allJs) {
  const src = stripJsComments(fs.readFileSync(file, 'utf8'));
  const sDeps = [];
  const fDeps = [];
  for (const m of src.matchAll(STATIC_IMPORT_RE)) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(target)) errors.push(`断链静态 import: ${rel(file)} -> ${spec}`);
    else { sDeps.push(target); fDeps.push(target); }
  }
  for (const m of src.matchAll(DYNAMIC_IMPORT_RE)) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(target)) errors.push(`断链动态 import: ${rel(file)} -> ${spec}`);
    else fDeps.push(target);
  }
  for (const m of src.matchAll(NEW_URL_RE)) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(target)) errors.push(`断链 new URL 资源: ${rel(file)} -> ${spec}`);
  }
  staticGraph.set(file, sDeps);
  fullGraph.set(file, fDeps);
}

function closure(entryRel) {
  const start = path.join(ROOT, entryRel);
  const seen = new Set();
  const stack = [start];
  while (stack.length) {
    const cur = stack.pop();
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of staticGraph.get(cur) || []) stack.push(next);
  }
  return [...seen].map(rel);
}

// 1. Public & Admin static closure gates
const pubClosure = closure('hanakoi/public/app.js');
for (const bad of pubClosure.filter((p) =>
  p.startsWith('hanakoi/admin/') ||
  p === 'hanakoi/shared/copy/admin.js' ||
  p.includes('/arcade/copy/') ||
  p.includes('shared/lianmarkup/editor.js')
)) {
  errors.push(`公开站入口静态闭包泄漏: ${bad}`);
}

const admClosure = closure('hanakoi/admin/app.js');
for (const bad of admClosure.filter((p) =>
  p.startsWith('hanakoi/admin/pages/') ||
  p.startsWith('hanakoi/yuki-editor/') ||
  p.includes('shared/lianmarkup/editor.js')
)) {
  errors.push(`管理端入口未懒加载泄漏: ${bad}`);
}

// 2. Layer boundary gates
for (const file of allJs) {
  const r = rel(file);
  const deps = (staticGraph.get(file) || []).map(rel);
  if (r.startsWith('hanakoi/shared/ui/')) {
    for (const d of deps) {
      if (d.includes('/widgets/') || d.startsWith('hanakoi/public/') || d.startsWith('hanakoi/admin/') || d === 'hanakoi/shared/copy/admin.js' || d === 'hanakoi/shared/copy/public.js') {
        errors.push(`L1 shared/ui 反向依赖: ${r} -> ${d}`);
      }
    }
  }
  if (r.startsWith('hanakoi/shared/core/')) {
    for (const d of deps) {
      if (d.startsWith('hanakoi/shared/lianmarkup/') || d === 'hanakoi/shared/copy/admin.js' || d === 'hanakoi/shared/copy/public.js' || d.startsWith('hanakoi/shared/ui/') || d.startsWith('hanakoi/shared/widgets/')) {
        errors.push(`shared/core 越层依赖: ${r} -> ${d}`);
      }
    }
  }
  if (r === 'hanakoi/admin/state/store.js') {
    for (const d of deps) {
      if (d.includes('/ui/') || d.includes('/widgets/')) {
        errors.push(`store.js 反向依赖 UI 组件: ${d}`);
      }
    }
  }
}

// 3. Arcade cycle detection
const arcadeFiles = allJs.filter((f) => rel(f).startsWith('hanakoi/public/arcade/'));
const visiting = new Set();
const visited = new Set();
function dfs(node, trail) {
  if (visiting.has(node)) {
    errors.push(`public/arcade 循环依赖: ${[...trail, rel(node)].join(' -> ')}`);
    return;
  }
  if (visited.has(node)) return;
  visiting.add(node);
  for (const next of fullGraph.get(node) || []) {
    if (rel(next).startsWith('hanakoi/public/arcade/')) dfs(next, [...trail, rel(node)]);
  }
  visiting.delete(node);
  visited.add(node);
}
for (const f of arcadeFiles) dfs(f, []);

// 4. Page & shell file line budget (< 1,000 lines)
const budgetedDirs = [
  'hanakoi/admin/pages',
  'hanakoi/public/pages',
  'hanakoi/public/shell',
  'hanakoi/public/arcade/hub',
];
for (const dir of budgetedDirs) {
  for (const f of walk(path.join(ROOT, dir), '.js')) {
    const lines = fs.readFileSync(f, 'utf8').split('\n').length;
    if (lines >= 1000) errors.push(`页面/壳层文件超 1000 行上限 (${lines} 行): ${rel(f)}`);
  }
}

// 5. Owned CSS token definition & usage check
const tokenFiles = walk(path.join(ROOT, 'hanakoi/shared/tokens'), '.css');
const definedTokens = new Set();
for (const tf of tokenFiles) {
  const css = fs.readFileSync(tf, 'utf8');
  for (const m of css.matchAll(/(--yk-[a-z0-9-]+)\s*:/g)) definedTokens.add(m[1]);
}
const allCss = walk(path.join(ROOT, 'hanakoi'), '.css').filter((f) => !rel(f).startsWith('hanakoi/shared/tokens/'));
for (const cf of allCss) {
  const raw = fs.readFileSync(cf, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const localDefs = new Set();
  for (const m of raw.matchAll(/(--yk-[a-z0-9-]+)\s*:/g)) localDefs.add(m[1]);
  for (const m of raw.matchAll(/var\(\s*(--yk-[a-z0-9-]+)\s*([,)])/g)) {
    if (m[2] === ',') continue; // 带显式兜底值的组件入参属性（如 var(--yk-avatar-size, 40px)）
    if (!definedTokens.has(m[1]) && !localDefs.has(m[1])) {
      errors.push(`未定义 Token ${m[1]}: ${rel(cf)}`);
    }
  }
  if (/:\s*#[0-9a-fA-F]{3,8}\b/.test(raw)) {
    errors.push(`CSS 含裸十六进制色值: ${rel(cf)}`);
  }
  if (/(?:^|[;\s{])z-index\s*:\s*-?[0-9]+/m.test(raw)) {
    errors.push(`CSS 含野生数字 z-index: ${rel(cf)}`);
  }
}

if (errors.length > 0) {
  for (const e of errors.slice(0, 30)) console.error('  [FAIL]', e);
  process.exit(1);
}
console.log(`  [PASS] 静态闭包、分层边界、无环依赖、页面规模(<1000行)与 CSS Token 校验全部通过（扫描 ${allJs.length} JS / ${allCss.length} CSS）`);
NODE
then
    :
else
    FAILURES=$((FAILURES + 1))
fi

printf '\n'
if [[ "$FAILURES" -eq 0 ]]; then
    printf '[check-architecture] 全部架构门禁 PASSED!\n'
    exit 0
else
    printf '[check-architecture] 检测到 %d 项架构门禁失败！\n' "$FAILURES" >&2
    exit 1
fi
