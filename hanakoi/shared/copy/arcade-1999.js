/** 《夜樱 1999》等级扫雷（Mamono Sweeper）UI 文案字典（简洁清晰、零营销味）。 */

export const ARCADE_1999_COPY = Object.freeze({
  title: '夜樱 1999',
  subtitle: '结合数字推理与打怪升级，从低到高清空整盘怪物',
  tag: '扫雷',

  scoreLabel: '得分',
  levelLabel: '等级',
  remainLabel: '剩余',

  scoreUnit: (formatted) => `${formatted} 分`,
  levelUnit: (lv) => `Lv.${lv}`,
  remainUnit: (n) => `${n} 只`,
  capturedCountUnit: (n) => `击败 ${n} 只`,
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
      ? `通关 · ${score} 分 · Lv.${level} · 清空 ${defeated} 只`
      : `${score} 分 · Lv.${level} · 已击败 ${defeated} 只`,
  runSummaryIdle: '点击棋盘开局，击败怪物得分后即可提交成绩',
  mobileViewportHint: '小屏格子较密，建议横屏或使用电脑游玩',

  modes: Object.freeze([
    Object.freeze({
      value: 'classic',
      label: '标准 16×16',
      variantLabel: '标准 16×16',
      shortLabel: '标准盘',
    }),
    Object.freeze({
      value: 'expert',
      label: '大图 20×16',
      variantLabel: '大图 20×16',
      shortLabel: '大盘',
    }),
  ]),

  railAria: '状态与怪物表',
  boardAria: '夜樱 1999 等级扫雷棋盘',

  audioOnTip: '静音（快捷键 M）',
  audioOffTip: '开启音效（快捷键 M）',
  modeTip: '切换棋盘尺寸（会重开本局）',

  heroTitle: '玩家',
  heroExpLabel: '经验',
  heroExpProgress: (cur, need) => `${cur} / ${need} EXP`,
  heroExpMax: (cur) => `满级 · ${cur} EXP`,
  heroMaxBadge: '满级',
  heroHpLabel: '生命',
  heroHpTip: (hp, max) => `剩余 ${hp} / ${max} 点生命（点到比你等级高的怪会扣等级差血量）`,
  streakBadge: (n) => `${n} 连击`,

  brushHeading: '标记',
  brushExplore: '翻格',
  brushExploreTip: '正常模式：左键翻格、打怪或快捷连开',
  brushMarkLabel: (lv) => `Lv.${lv}`,
  brushMarkTip: (lv, name) => `标记 Lv.${lv}（${name}）：左键直接贴标，右键也可循环切换`,
  brushActiveBanner: (lv, name) => `当前标记：Lv.${lv} ${name}（点「翻格」或再点怪物行切回）`,

  codexHeading: '怪物表',
  codexRemainSummary: (remain, total) => `剩 ${remain} / ${total}`,
  codexExpTag: (exp) => `EXP +${exp}`,
  codexMarkedTag: (n) => `标 ${n}`,
  codexCanCapture: '可打',
  codexNeedLevel: (lv) => `需 Lv.${lv}`,
  codexCleared: '已清完',
  codexRowTip: (lv, name, exp) => `点击切换 Lv.${lv} ${name} 标记笔（击败得 ${exp} EXP）`,
  codexRowAria: (lv, name, remain) => `Lv.${lv} ${name}，棋盘剩余 ${remain} 只`,

  spirits: Object.freeze({
    1: Object.freeze({ lv: 1, name: '蓝萤', exp: 1 }),
    2: Object.freeze({ lv: 2, name: '冰史莱姆', exp: 2 }),
    3: Object.freeze({ lv: 3, name: '小狐狸', exp: 4 }),
    4: Object.freeze({ lv: 4, name: '暗骑士', exp: 8 }),
    5: Object.freeze({ lv: 5, name: '金龙', exp: 16 }),
  }),

  firstClickHint: '第一下保证安全 · 左键翻格/打怪 · 右键或悬停按 1–5 标记等级',
  playingHint: '亮绿框数字 = 周围怪全打得过 · 点击亮框或 0 格快捷连开',

  guideLine1: '数字 = 周围未击败怪物的等级之和 · 点亮框或 0 格快捷连开',
  guideLine2: '右键自动从高一阶起标（Shift 反向）· 悬停按 1–5 速标、按 0 清除',

  levelUpTitle: (lv) => `升级了 · Lv.${lv}`,
  levelUpDesc: (lv, name) => `现在可以直接打 Lv.${lv} ${name} 了`,
  hurtTitle: (lv, name, dmg) => `踩到 Lv.${lv} ${name} · 生命 -${dmg}`,
  hurtDesc: '这只怪已显示在盘面上，升级后再回来收掉它',
  needLevelTitle: (lv, name) => `需要升到 Lv.${lv} 才能打 ${name}`,
  markProtectedTip: (lv) => `这格标了 Lv.${lv}，右键或按 0 取消标记后再点`,

  victoryBadge: '已通关',
  victoryTitle: '全部清空，通关！',
  victoryDesc: (modeName, scoreText) => `${modeName} 怪物已全部清完，最终得分 ${scoreText}！`,
  gameOverBadge: '游戏结束',
  gameOverTitle: '生命耗尽',
  gameOverDesc: (defeated, total, scoreText) =>
    `本局击败 ${defeated} / ${total} 只，得分 ${scoreText}`,

  recapScore: '最终得分',
  recapLevel: '最终等级',
  recapDefeated: '已击败',
  recapHp: '剩余生命',
  recapTime: '用时',
  recapClearBonus: '通关加分',

  overlaySubmitBtn: '提交成绩',
  overlayRetryBtn: '再来一局',
  overlaySwitchModeBtn: (label) => `换${label}`,
  overlayInspectBtn: '看一眼棋盘',
  inspectReopenBtn: '返回结算',

  cellAriaHidden: (r, c, mark) =>
    mark > 0 ? `第 ${r} 行第 ${c} 列，标记 Lv.${mark}` : `第 ${r} 行第 ${c} 列，未翻开`,
  cellAriaRevealed: (r, c, sum) =>
    sum > 0
      ? `第 ${r} 行第 ${c} 列，周围未击败怪物等级之和 ${sum}`
      : `第 ${r} 行第 ${c} 列，周围安全`,
  cellAriaExposed: (r, c, lv, name, canCapture) =>
    canCapture
      ? `第 ${r} 行第 ${c} 列，Lv.${lv} ${name}，点击可击败`
      : `第 ${r} 行第 ${c} 列，Lv.${lv} ${name}，需升至 Lv.${lv}`,
});
