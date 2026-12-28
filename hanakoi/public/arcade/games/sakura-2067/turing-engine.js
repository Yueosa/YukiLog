/**
 * 《夜樱 2067》真·图灵机核心引擎、官方/经典预设、纯文本规则解析器与 YKTM1Z 程序码编解码。
 *
 * 统一抽象：
 * - 官方默认《夜樱 6/7 漫游》规则本身也是此通用图灵机引擎的单状态特例（isOfficial = true，唯一计入全站步数榜）；
 * - 支持任意命名状态（上限 12 个 + HALT 停机）、核心字符 {_, 6, 7} 与扩展标记 {*, #, X}、
 *   左右/不动 1~4 格步幅、自定义输入纸带、纸带/二进制/计数/字符串映射输出；
 * - 复用 saves.js 64 位双通道 FNV-1a 校验 + 原生 deflate-raw 压缩，支持 `YKTM1Z.` 短码与 `.json` 跨人分享。
 */

import { computeChecksum } from '../../saves.js';

export const PROGRAM_FORMAT = 'yukilog-turing-program';
export const PROGRAM_VERSION = 1;
export const HALT_STATE = 'HALT';

export const ALLOWED_SYMBOLS = Object.freeze(['_', '6', '7', '*', '#', 'X']);
export const SYMBOL_SET = new Set(ALLOWED_SYMBOLS);
export const OUTPUT_MODES = Object.freeze(['none', 'tape', 'binary67', 'unary7']);
export const EXPR_SET = new Set(['happy', 'shy', 'sleepy']);

const MAX_STATES = 12;
const MAX_RULES = 80;
const MAX_INPUT_LEN = 64;
const MAX_MAPPINGS = 12;

/** 确定性 32 位哈希：为随机 6/7 无限纸带任意整数坐标生成稳定初始符号。 */
export function hashCoordDigit(seed, coord) {
  let h = ((seed >>> 0) ^ Math.imul(coord | 0, 0x9e3779b1)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h & 1) === 0 ? '6' : '7';
}

export function randomSeed32() {
  return (Math.floor(Math.random() * 0x7fffffff) + 2067) >>> 0;
}

export function normalizeSymbol(raw, fallback = '_') {
  const s = String(raw ?? '').trim();
  if (s === '' || s === '·' || s === 'B') return '_';
  const ch = s[0];
  return SYMBOL_SET.has(ch) ? ch : fallback;
}

export function normalizeStateName(raw, fallback = 'q0') {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '')
    .slice(0, 16);
  if (!cleaned) return fallback;
  if (cleaned.toUpperCase() === HALT_STATE) return HALT_STATE;
  return cleaned;
}

/* ==================== 4 个开箱即玩官方 & 经典图灵机预设 ==================== */

export const TURING_PRESETS = Object.freeze([
  Object.freeze({
    id: 'official-67',
    isOfficial: true,
    name: '夜樱 6/7 漫游',
    author: 'YukiLog',
    description: '官方计榜标准规则：无限随机 6/7 纸带，踩 6 翻 7 向右跑 4 格，踩 7 翻 6 向左跑 3 格。',
    initialState: 'q0',
    tapeMode: 'random67',
    defaultBlank: '6',
    inputTape: '',
    startPos: 0,
    outputMode: 'none',
    transitions: Object.freeze([
      Object.freeze({ state: 'q0', read: '6', write: '7', dir: 'R', stride: 4, nextState: 'q0' }),
      Object.freeze({ state: 'q0', read: '7', write: '6', dir: 'L', stride: 3, nextState: 'q0' }),
    ]),
    outputMappings: Object.freeze([]),
  }),
  Object.freeze({
    id: 'preset-inc',
    isOfficial: false,
    name: '二进制 +1 计数器',
    author: 'Lya',
    description: '把 6 当作 0、7 当作 1：输入 7677（即二进制 1011 = 11），小恋跑完进位后停机输出 7766（= 12）！',
    initialState: 'seek',
    tapeMode: 'custom',
    defaultBlank: '_',
    inputTape: '7677',
    startPos: 0,
    outputMode: 'binary67',
    transitions: Object.freeze([
      Object.freeze({ state: 'seek', read: '6', write: '6', dir: 'R', stride: 1, nextState: 'seek' }),
      Object.freeze({ state: 'seek', read: '7', write: '7', dir: 'R', stride: 1, nextState: 'seek' }),
      Object.freeze({ state: 'seek', read: '_', write: '_', dir: 'L', stride: 1, nextState: 'add' }),
      Object.freeze({ state: 'add', read: '7', write: '6', dir: 'L', stride: 1, nextState: 'add' }),
      Object.freeze({ state: 'add', read: '6', write: '7', dir: 'S', stride: 0, nextState: HALT_STATE }),
      Object.freeze({ state: 'add', read: '_', write: '7', dir: 'S', stride: 0, nextState: HALT_STATE }),
    ]),
    outputMappings: Object.freeze([]),
  }),
  Object.freeze({
    id: 'preset-pal',
    isOfficial: false,
    name: '6/7 回文检测机',
    author: 'Lya',
    description: '左右来回核对纸带首尾是否对称（试试改输入 6776 或 6767），停机时小恋会念出映射结论！',
    initialState: 'start',
    tapeMode: 'custom',
    defaultBlank: '_',
    inputTape: '6776',
    startPos: 0,
    outputMode: 'tape',
    transitions: Object.freeze([
      Object.freeze({ state: 'start', read: '6', write: '_', dir: 'R', stride: 1, nextState: 'go6' }),
      Object.freeze({ state: 'start', read: '7', write: '_', dir: 'R', stride: 1, nextState: 'go7' }),
      Object.freeze({ state: 'start', read: '_', write: '7', dir: 'S', stride: 0, nextState: HALT_STATE }),
      Object.freeze({ state: 'go6', read: '6', write: '6', dir: 'R', stride: 1, nextState: 'go6' }),
      Object.freeze({ state: 'go6', read: '7', write: '7', dir: 'R', stride: 1, nextState: 'go6' }),
      Object.freeze({ state: 'go6', read: '_', write: '_', dir: 'L', stride: 1, nextState: 'chk6' }),
      Object.freeze({ state: 'chk6', read: '6', write: '_', dir: 'L', stride: 1, nextState: 'back' }),
      Object.freeze({ state: 'chk6', read: '_', write: '7', dir: 'S', stride: 0, nextState: HALT_STATE }),
      Object.freeze({ state: 'chk6', read: '7', write: '_', dir: 'L', stride: 1, nextState: 'wipe' }),
      Object.freeze({ state: 'go7', read: '6', write: '6', dir: 'R', stride: 1, nextState: 'go7' }),
      Object.freeze({ state: 'go7', read: '7', write: '7', dir: 'R', stride: 1, nextState: 'go7' }),
      Object.freeze({ state: 'go7', read: '_', write: '_', dir: 'L', stride: 1, nextState: 'chk7' }),
      Object.freeze({ state: 'chk7', read: '7', write: '_', dir: 'L', stride: 1, nextState: 'back' }),
      Object.freeze({ state: 'chk7', read: '_', write: '7', dir: 'S', stride: 0, nextState: HALT_STATE }),
      Object.freeze({ state: 'chk7', read: '6', write: '_', dir: 'L', stride: 1, nextState: 'wipe' }),
      Object.freeze({ state: 'back', read: '6', write: '6', dir: 'L', stride: 1, nextState: 'back' }),
      Object.freeze({ state: 'back', read: '7', write: '7', dir: 'L', stride: 1, nextState: 'back' }),
      Object.freeze({ state: 'back', read: '_', write: '_', dir: 'R', stride: 1, nextState: 'start' }),
      Object.freeze({ state: 'wipe', read: '6', write: '_', dir: 'L', stride: 1, nextState: 'wipe' }),
      Object.freeze({ state: 'wipe', read: '7', write: '_', dir: 'L', stride: 1, nextState: 'wipe' }),
      Object.freeze({ state: 'wipe', read: '_', write: '6', dir: 'S', stride: 0, nextState: HALT_STATE }),
    ]),
    outputMappings: Object.freeze([
      Object.freeze({ match: '7', text: '✦ 验证通过！这条星轨是完美的回文', expr: 'happy' }),
      Object.freeze({ match: '6', text: '✗ 咦，首尾好像不太对称呢…', expr: 'shy' }),
    ]),
  }),
  Object.freeze({
    id: 'preset-bb3',
    isOfficial: false,
    name: '3 状态忙碌海狸 BB-3',
    author: 'Tibor Radó',
    description: '计算机科学经典名作：从全空白纸带起步，仅 3 个状态 6 条规则，跑满 13 步写下 6 枚 7 后优雅停机。',
    initialState: 'A',
    tapeMode: 'custom',
    defaultBlank: '_',
    inputTape: '',
    startPos: 0,
    outputMode: 'unary7',
    transitions: Object.freeze([
      Object.freeze({ state: 'A', read: '_', write: '7', dir: 'R', stride: 1, nextState: 'B' }),
      Object.freeze({ state: 'A', read: '7', write: '7', dir: 'L', stride: 1, nextState: 'C' }),
      Object.freeze({ state: 'B', read: '_', write: '7', dir: 'L', stride: 1, nextState: 'A' }),
      Object.freeze({ state: 'B', read: '7', write: '7', dir: 'R', stride: 1, nextState: 'B' }),
      Object.freeze({ state: 'C', read: '_', write: '7', dir: 'L', stride: 1, nextState: 'B' }),
      Object.freeze({ state: 'C', read: '7', write: '7', dir: 'S', stride: 0, nextState: HALT_STATE }),
    ]),
    outputMappings: Object.freeze([
      Object.freeze({ match: '777777', text: '✦ BB-3 停机！13 步写下 6 枚星砖，触达三态极限', expr: 'happy' }),
    ]),
  }),
]);

export function getOfficialProgram() {
  return cloneProgram(TURING_PRESETS[0]);
}

export function findPreset(id) {
  const hit = TURING_PRESETS.find((p) => p.id === id);
  return hit ? cloneProgram(hit) : null;
}

export function cloneProgram(p) {
  return {
    id: String(p.id || 'custom'),
    isOfficial: Boolean(p.isOfficial),
    name: String(p.name || '自定义图灵机').slice(0, 32),
    author: String(p.author || '').slice(0, 24),
    description: String(p.description || '').slice(0, 140),
    initialState: normalizeStateName(p.initialState, 'q0'),
    tapeMode: p.tapeMode === 'random67' ? 'random67' : 'custom',
    defaultBlank: normalizeSymbol(p.defaultBlank, '_'),
    inputTape: String(p.inputTape || '').slice(0, MAX_INPUT_LEN),
    startPos: Number.isInteger(Number(p.startPos)) ? Math.max(-32, Math.min(32, Number(p.startPos))) : 0,
    outputMode: OUTPUT_MODES.includes(p.outputMode) ? p.outputMode : 'tape',
    transitions: (p.transitions || []).map((t) => ({
      state: normalizeStateName(t.state, 'q0'),
      read: normalizeSymbol(t.read, '_'),
      write: normalizeSymbol(t.write, '_'),
      dir: t.dir === 'L' || t.dir === 'R' ? t.dir : 'S',
      stride: t.dir === 'S' ? 0 : Math.max(1, Math.min(4, Math.round(Number(t.stride) || 1))),
      nextState: normalizeStateName(t.nextState, HALT_STATE),
    })),
    outputMappings: (p.outputMappings || []).map((m) => ({
      match: String(m.match ?? '').trim().slice(0, 48),
      text: String(m.text ?? '').trim().slice(0, 80),
      expr: EXPR_SET.has(m.expr) ? m.expr : 'happy',
    })),
  };
}

/** 严格判断一个程序是否等价于官方计榜规则（防篡改官方榜）。 */
export function isOfficialProgramSpec(p) {
  if (!p || p.tapeMode !== 'random67' || p.initialState !== 'q0' || p.startPos !== 0) return false;
  if (!Array.isArray(p.transitions) || p.transitions.length !== 2) return false;
  const r6 = p.transitions.find((t) => t.state === 'q0' && t.read === '6');
  const r7 = p.transitions.find((t) => t.state === 'q0' && t.read === '7');
  if (!r6 || !r7) return false;
  return (
    r6.write === '7' && r6.dir === 'R' && r6.stride === 4 && r6.nextState === 'q0' &&
    r7.write === '6' && r7.dir === 'L' && r7.stride === 3 && r7.nextState === 'q0'
  );
}

/* ==================== 纯文本规则解析与格式化 ==================== */

/** 将规则数组格式化为简洁可读的多行代码（每行：state, read -> write, R1, nextState）。 */
export function formatRulesText(transitions) {
  if (!Array.isArray(transitions)) return '';
  return transitions
    .map((t) => {
      const move = t.dir === 'S' ? 'S' : `${t.dir}${t.stride || 1}`;
      return `${t.state}, ${t.read} -> ${t.write}, ${move}, ${t.nextState}`;
    })
    .join('\n');
}

/** 解析用户手写的多行图灵机转移规则，返回 { ok, rules, errorLine, errorMsg }。 */
export function parseRulesText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const rules = [];
  const seenKeys = new Set();
  const states = new Set();

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].replace(/\/\/.*$/, '').trim();
    if (!raw) continue;

    const arrowParts = raw.split(/\s*(?:->|→)\s*/);
    if (arrowParts.length !== 2) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行缺少 -> 分隔符` };
    }
    const lhs = arrowParts[0].split(/[,\s]+/).filter(Boolean);
    const rhs = arrowParts[1].split(/[,\s]+/).filter(Boolean);
    if (lhs.length !== 2) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行左侧需为「状态, 脚下符号」` };
    }
    if (rhs.length !== 3) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行右侧需为「写入符号, 方向步数, 下一状态」` };
    }

    const state = normalizeStateName(lhs[0], '');
    const read = normalizeSymbol(lhs[1], '');
    const write = normalizeSymbol(rhs[0], '');
    const moveMatch = /^([LRS])([1-4])?$/i.exec(rhs[1]);
    const nextState = normalizeStateName(rhs[2], '');

    if (!state || state === HALT_STATE) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行起始状态名无效` };
    }
    if (!read || !SYMBOL_SET.has(read)) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行读入符号仅支持 _ 6 7 * # X` };
    }
    if (!write || !SYMBOL_SET.has(write)) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行写入符号仅支持 _ 6 7 * # X` };
    }
    if (!moveMatch) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行方向步数需为 L/R/S 及 1~4（如 R1、L3、S）` };
    }
    if (!nextState) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行下一状态名无效` };
    }

    const dir = moveMatch[1].toUpperCase();
    const stride = dir === 'S' ? 0 : Number(moveMatch[2] || 1);
    const key = `${state}::${read}`;
    if (seenKeys.has(key)) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `第 ${i + 1} 行重复定义了 (${state}, ${read})` };
    }
    seenKeys.add(key);
    states.add(state);
    if (nextState !== HALT_STATE) states.add(nextState);

    if (states.size > MAX_STATES) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `最多支持 ${MAX_STATES} 个状态` };
    }
    if (rules.length >= MAX_RULES) {
      return { ok: false, rules: [], errorLine: i + 1, errorMsg: `最多支持 ${MAX_RULES} 条转移规则` };
    }

    rules.push({ state, read, write, dir, stride, nextState });
  }

  if (rules.length === 0) {
    return { ok: false, rules: [], errorLine: 1, errorMsg: '至少需要填写 1 条转移规则' };
  }
  return { ok: true, rules, errorLine: 0, errorMsg: '' };
}

/** 校验并归一化一个完整图灵机程序配置。 */
export function validateTuringProgram(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!Array.isArray(raw.transitions) || raw.transitions.length === 0 || raw.transitions.length > MAX_RULES) {
    return null;
  }

  const states = new Set();
  const seen = new Set();
  const transitions = [];
  for (const t of raw.transitions) {
    if (!t || typeof t !== 'object') return null;
    const state = normalizeStateName(t.state, '');
    const read = normalizeSymbol(t.read, '');
    const write = normalizeSymbol(t.write, '');
    const dir = t.dir === 'L' || t.dir === 'R' ? t.dir : t.dir === 'S' ? 'S' : '';
    const stride = dir === 'S' ? 0 : Math.round(Number(t.stride) || 1);
    const nextState = normalizeStateName(t.nextState, '');
    if (!state || state === HALT_STATE || !read || !write || !dir || !nextState) return null;
    if (dir !== 'S' && (stride < 1 || stride > 4)) return null;
    const key = `${state}::${read}`;
    if (seen.has(key)) return null;
    seen.add(key);
    states.add(state);
    if (nextState !== HALT_STATE) states.add(nextState);
    if (states.size > MAX_STATES) return null;
    transitions.push({ state, read, write, dir, stride, nextState });
  }

  const initialState = normalizeStateName(raw.initialState, transitions[0].state);
  const tapeMode = raw.tapeMode === 'random67' ? 'random67' : 'custom';
  const defaultBlank = normalizeSymbol(raw.defaultBlank, tapeMode === 'random67' ? '6' : '_');
  const rawInput = String(raw.inputTape || '').slice(0, MAX_INPUT_LEN);
  let inputTape = '';
  for (const ch of rawInput) {
    if (SYMBOL_SET.has(ch)) inputTape += ch;
  }
  const startPos = Number.isInteger(Number(raw.startPos))
    ? Math.max(-32, Math.min(32, Number(raw.startPos)))
    : 0;
  const outputMode = OUTPUT_MODES.includes(raw.outputMode) ? raw.outputMode : 'tape';

  const outputMappings = [];
  if (Array.isArray(raw.outputMappings)) {
    for (const m of raw.outputMappings.slice(0, MAX_MAPPINGS)) {
      if (!m || typeof m !== 'object') continue;
      const match = String(m.match ?? '').trim().slice(0, 48);
      const text = String(m.text ?? '').trim().slice(0, 80);
      if (!match || !text) continue;
      outputMappings.push({
        match,
        text,
        expr: EXPR_SET.has(m.expr) ? m.expr : 'happy',
      });
    }
  }

  const normalized = {
    id: String(raw.id || 'custom').slice(0, 32),
    isOfficial: false,
    name: String(raw.name || '自定义图灵机').trim().slice(0, 32) || '自定义图灵机',
    author: String(raw.author || '').trim().slice(0, 24),
    description: String(raw.description || '').trim().slice(0, 140),
    initialState,
    tapeMode,
    defaultBlank,
    inputTape,
    startPos,
    outputMode,
    transitions,
    outputMappings,
  };
  normalized.isOfficial = isOfficialProgramSpec(normalized);
  if (normalized.isOfficial) {
    normalized.id = 'official-67';
    normalized.outputMode = 'none';
  }
  return normalized;
}

/** 查询当前状态 + 脚下符号对应的转移规则。 */
export function lookupTransition(program, state, symbol) {
  if (!program || state === HALT_STATE) return null;
  return program.transitions.find((t) => t.state === state && t.read === symbol) || null;
}

/* ==================== 纸带输出提取与映射计算 ==================== */

/** 从稀疏纸带提取非空连续输出片段，并执行二进制/计数解码与自定义字符串映射。 */
export function evaluateTapeOutput(program, cellMap) {
  if (!program || program.outputMode === 'none') {
    return { rawSlice: '', decodedText: '', matchedMapping: null };
  }

  const blank = program.defaultBlank || '_';
  const nonBlankCoords = [];
  for (const [coord, sym] of cellMap.entries()) {
    if (sym !== blank) nonBlankCoords.push(coord);
  }

  let rawSlice = '';
  if (nonBlankCoords.length > 0) {
    nonBlankCoords.sort((a, b) => a - b);
    const lo = nonBlankCoords[0];
    const hi = nonBlankCoords[nonBlankCoords.length - 1];
    const span = Math.min(96, hi - lo + 1);
    for (let i = 0; i < span; i += 1) {
      rawSlice += cellMap.get(lo + i) ?? blank;
    }
  }

  let decodedText = '';
  if (program.outputMode === 'binary67') {
    if (rawSlice && /^[67]+$/.test(rawSlice)) {
      const bin = rawSlice.replace(/6/g, '0').replace(/7/g, '1');
      if (bin.length <= 52) {
        decodedText = String(parseInt(bin, 2));
      } else {
        decodedText = `0b${bin.slice(0, 16)}…`;
      }
    } else if (rawSlice) {
      decodedText = rawSlice;
    }
  } else if (program.outputMode === 'unary7') {
    let count7 = 0;
    for (const ch of rawSlice) {
      if (ch === '7') count7 += 1;
    }
    decodedText = `${count7} 枚 7`;
  } else {
    decodedText = rawSlice;
  }

  let matchedMapping = null;
  if (Array.isArray(program.outputMappings) && program.outputMappings.length > 0) {
    matchedMapping =
      program.outputMappings.find((m) => m.match === rawSlice) ||
      program.outputMappings.find((m) => decodedText && m.match === decodedText) ||
      program.outputMappings.find((m) => m.match === '*') ||
      null;
  }

  return { rawSlice, decodedText, matchedMapping };
}

/* ==================== YKTM1Z 程序分享码 & .json 编解码 ==================== */

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url) {
  const clean = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (clean.length % 4)) % 4;
  const binary = atob(clean + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function compressDeflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    await writer.write(bytes);
    await writer.close();
    return new Uint8Array(await new Response(stream.readable).arrayBuffer());
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') return null;
  try {
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    await writer.write(bytes);
    await writer.close();
    return new Uint8Array(await new Response(stream.readable).arrayBuffer());
  } catch {
    return null;
  }
}

export function encodeProgramJson(program) {
  const clean = validateTuringProgram(program);
  if (!clean) return '';
  const canonical = JSON.stringify(clean);
  const checksum = computeChecksum(`tm::${canonical}`);
  return JSON.stringify(
    {
      format: PROGRAM_FORMAT,
      version: PROGRAM_VERSION,
      exportedAt: new Date().toISOString(),
      checksum,
      program: clean,
    },
    null,
    2,
  );
}

export async function encodeProgramCode(program) {
  const clean = validateTuringProgram(program);
  if (!clean) return '';
  const canonical = JSON.stringify(clean);
  const checksum = computeChecksum(`tm::${canonical}`);
  const rawBytes = new TextEncoder().encode(canonical);
  const compressed = await compressDeflateRaw(rawBytes);
  if (compressed && compressed.length < rawBytes.length) {
    return `YKTM1Z.${checksum}.${bytesToBase64Url(compressed)}`;
  }
  return `YKTM1.${checksum}.${bytesToBase64Url(rawBytes)}`;
}

/** 解析 YKTM1Z / YKTM1 短程序码或 .json 图灵程序文件并严格校验签名与结构。 */
export async function parseProgramInput(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { ok: false, reason: 'empty' };

  let canonical = '';
  let expectedChecksum = '';

  if (trimmed.startsWith('YKTM1Z.') || trimmed.startsWith('YKTM1.')) {
    const parts = trimmed.replace(/\s+/g, '').split('.');
    if (parts.length !== 3) return { ok: false, reason: 'format' };
    const [prefix, checksum, b64] = parts;
    if (!checksum || checksum.length > 20 || !/^[0-9a-f-]+$/i.test(checksum)) {
      return { ok: false, reason: 'format' };
    }
    expectedChecksum = checksum.toLowerCase();
    try {
      const bytes = base64UrlToBytes(b64);
      const plainBytes = prefix === 'YKTM1Z' ? await decompressDeflateRaw(bytes) : bytes;
      if (!plainBytes) return { ok: false, reason: 'decompress' };
      canonical = new TextDecoder().decode(plainBytes);
    } catch {
      return { ok: false, reason: 'decode' };
    }
  } else {
    try {
      const obj = JSON.parse(trimmed);
      if (obj?.format === PROGRAM_FORMAT && obj?.program && typeof obj?.checksum === 'string') {
        expectedChecksum = obj.checksum.toLowerCase();
        canonical = JSON.stringify(obj.program);
      } else {
        return { ok: false, reason: 'format' };
      }
    } catch {
      return { ok: false, reason: 'json' };
    }
  }

  const actualChecksum = computeChecksum(`tm::${canonical}`);
  if (actualChecksum !== expectedChecksum) {
    return { ok: false, reason: 'checksum' };
  }

  try {
    const parsed = JSON.parse(canonical);
    const clean = validateTuringProgram(parsed);
    if (!clean) return { ok: false, reason: 'invalid' };
    return { ok: true, program: clean };
  } catch {
    return { ok: false, reason: 'json' };
  }
}
