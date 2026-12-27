/** 《夜樱 1999》星图魔物扫雷（Mamono Sweeper）专属 UI 与图鉴文案字典。 */

export const ARCADE_1999_COPY = Object.freeze({
  title: '夜樱 1999',
  subtitle: '星图魔物扫雷 · 动态剩余星阶求和 × 五阶星灵收服',
  tag: '星图扫雷',

  scoreLabel: '星辉',
  levelLabel: '星阶',
  remainLabel: '余灵',

  scoreUnit: (formatted) => `${formatted} 星辉`,
  levelUnit: (lv) => `Lv.${lv}`,
  remainUnit: (n) => `${n} 只`,
  capturedCountUnit: (n) => `收服 ${n} 灵`,
  defeatedUnit: (done, total) => `${done} / ${total}`,
  hpUnit: (hp, max) => `${hp} / ${max}`,
  durationUnit: (sec) => {
    const safe = Math.max(0, Math.floor(sec));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return m > 0 ? `${m}分${String(s).padStart(2, '0')}秒` : `${s}秒`;
  },

  runSummary: (score, level, defeated, cleared) =>
    cleared
      ? `全图通关 · ${score} 星辉 · 达成 Lv.${level} · 收服 ${defeated} 只星灵`
      : `${score} 星辉 · 当前 Lv.${level} · 已收服 ${defeated} 只星灵`,
  runSummaryIdle: '点击星盘展开安全星域，收服星灵积累星辉后即可提交上榜',

  modes: Object.freeze([
    Object.freeze({
      value: 'classic',
      label: '标准 16×16',
      variantLabel: '标准星图 16×16',
      shortLabel: '标准星图',
    }),
    Object.freeze({
      value: 'expert',
      label: '深渊 20×16',
      variantLabel: '深渊星域 20×16',
      shortLabel: '深渊星域',
    }),
  ]),

  railAria: '星灵图鉴与战况面板',
  boardAria: '夜樱 1999 星图魔物扫雷棋盘',

  audioOnTip: '静音星铃合成音效（快捷键 M）',
  audioOffTip: '开启星铃合成音效（快捷键 M）',
  modeTip: '切换星盘规格（切换后立即开启新星图）',

  heroTitle: '观星使',
  heroExpLabel: '星阶经验',
  heroExpProgress: (cur, need) => `${cur} / ${need} EXP`,
  heroExpMax: (cur) => `满阶 · ${cur} EXP`,
  heroMaxBadge: '满阶星冕',
  heroHpLabel: '星盾生命',
  heroHpTip: (hp, max) => `剩余 ${hp} / ${max} 点星盾（误触高阶星灵会扣除等级差伤害：星灵星阶 − 当前星阶）`,
  streakBadge: (n) => `${n} 连收`,

  brushHeading: '星印画笔',
  brushExplore: '探索',
  brushExploreTip: '探索模式：左键翻格、收服星灵或快捷连开',
  brushMarkLabel: (lv) => `Lv.${lv}`,
  brushMarkTip: (lv, name) => `星印笔 Lv.${lv}（${name}）：左键直接落印，右键随时循环切换`,
  brushActiveBanner: (lv, name) => `星印模式：Lv.${lv} ${name}（点击「探索」或再点图鉴行切回）`,

  codexHeading: '星灵图鉴',
  codexRemainSummary: (remain, total) => `余 ${remain} / ${total}`,
  codexExpTag: (exp) => `EXP +${exp}`,
  codexMarkedTag: (n) => `标 ${n}`,
  codexCanCapture: '可收服',
  codexNeedLevel: (lv) => `需 Lv.${lv}`,
  codexCleared: '已收完',
  codexRowTip: (lv, name, exp) => `点击切换 Lv.${lv} ${name} 星印笔（收服得 ${exp} EXP）`,
  codexRowAria: (lv, name, remain) => `Lv.${lv} ${name}，棋盘剩余 ${remain} 只`,

  spirits: Object.freeze({
    1: Object.freeze({ lv: 1, name: '月萤灵', exp: 1 }),
    2: Object.freeze({ lv: 2, name: '冰露史莱姆', exp: 2 }),
    3: Object.freeze({ lv: 3, name: '绯樱九尾狐', exp: 4 }),
    4: Object.freeze({ lv: 4, name: '紫曜星骑', exp: 8 }),
    5: Object.freeze({ lv: 5, name: '流金星穹龙', exp: 16 }),
  }),

  firstClickHint: '首击必开安全星域 · 左键探索收服 · 右键或悬停按 1–5 落星印',
  playingHint: '绿框数字 = 周围星灵全可直收 · 虚线蓝框或 0 格均可一键连开',
  guideLine1: '左键探索与收服 · 点绿框安全数字或虚线可推算格快捷连开',
  guideLine2: '右键默认标高一阶星印（Shift 反向）· 悬停按 1–5 速标 / 0 清除',

  levelUpTitle: (lv) => `星阶晋升 · Lv.${lv}`,
  levelUpDesc: (lv, name) => `现已可直收 Lv.${lv} ${name}！`,
  hurtTitle: (lv, name, dmg) => `遭遇 Lv.${lv} ${name} · 星盾 -${dmg}`,
  hurtDesc: '该星灵已现形驻留星盘，晋升至对应星阶后可一击收服',
  needLevelTitle: (lv, name) => `需晋升至 Lv.${lv} 方可收服 ${name}`,
  markProtectedTip: (lv) => `已标为高阶 Lv.${lv} 星印，右键或按 0 解除后再探索`,

  victoryBadge: '全星域澄明',
  victoryTitle: '星图归寂 · 满阶通关！',
  victoryDesc: (modeName, scoreText) => `${modeName} 全部星灵均已收服，共斩获 ${scoreText} 星辉！`,
  gameOverBadge: '星盾碎裂',
  gameOverTitle: '星轨中断 · 暂歇再战',
  gameOverDesc: (defeated, total, scoreText) =>
    `本局已收服 ${defeated} / ${total} 只星灵，累计获得 ${scoreText} 星辉`,

  recapScore: '最终星辉',
  recapLevel: '达成星阶',
  recapDefeated: '收服星灵',
  recapHp: '剩余星盾',
  recapTime: '星盘耗时',
  recapClearBonus: '通关加分',

  overlaySubmitBtn: '提交星辉上榜',
  overlayRetryBtn: '再开一局',
  overlaySwitchModeBtn: (label) => `挑战${label}`,
  overlayInspectBtn: '检视星盘',
  inspectReopenBtn: '返回结算卡',

  cellAriaHidden: (r, c, mark) =>
    mark > 0 ? `第 ${r} 行第 ${c} 列，已标 Lv.${mark} 星印` : `第 ${r} 行第 ${c} 列，未探索星格`,
  cellAriaRevealed: (r, c, sum) =>
    sum > 0
      ? `第 ${r} 行第 ${c} 列，周围剩余星灵等级之和 ${sum}`
      : `第 ${r} 行第 ${c} 列，周围已无剩余星灵`,
  cellAriaExposed: (r, c, lv, name, canCapture) =>
    canCapture
      ? `第 ${r} 行第 ${c} 列，已现形 Lv.${lv} ${name}，点击立即收服`
      : `第 ${r} 行第 ${c} 列，已现形 Lv.${lv} ${name}，需升至 Lv.${lv}`,
});
