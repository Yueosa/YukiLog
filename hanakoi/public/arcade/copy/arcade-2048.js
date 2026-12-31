/** 《夜樱 2048》UI 文案字典（简洁克制、零营销味）。 */

export const ARCADE_2048_COPY = Object.freeze({
  title: '夜樱 2048',
  subtitle: '滑动合并相同数字，在大盘或经典棋盘里挑战更高分数',
  tag: '益智',
  variantLabel: '8×8 / 4×4',
  variant8x8Label: '8×8 巨盘',
  variant8x8Short: '8×8',
  variant4x4Label: '4×4 经典',
  variant4x4Short: '4×4',
  runSummary: (score, maxTile, moves) => `当前 ${score} 分 · 最大 ${maxTile} · ${moves} 步`,
  runSummaryIdle: '合并至少一对数字方块后，即可提交成绩',
  movesUnit: (n) => `${n} 步`,
  scoreUnit: (formatted) => `${formatted} 分`,
  maxTileUnit: (n) => `方块 ${n}`,

  scoreLabel: '得分',
  maxTileLabel: '最大方块',
  movesLabel: '步数',
  undoDoneToast: '已撤回上一步',

  variantAria: '切换棋盘尺寸',
  variantOptions: Object.freeze([
    Object.freeze({ value: '8x8', label: '8×8 大盘' }),
    Object.freeze({ value: '4x4', label: '4×4 经典' }),
  ]),
  variantLabels: Object.freeze({
    '8x8': '8×8',
    '4x4': '4×4',
  }),
  variantSwitchedToast: (label) => `已切换为 ${label} 棋盘`,
  boardAria: (label) => `夜樱 2048 ${label} 棋盘`,

  audioOnTip: '静音（快捷键 M）',
  audioOffTip: '开启音效（快捷键 M）',
  audioPowerSaveTip: '省电模式已暂停音效',

  powerSaveOnLabel: '省电已开',
  powerSaveOffLabel: '省电模式',
  powerSaveOnTip: '省电模式已开：关闭画布特效与音效并启用 OLED 极暗底色（快捷键 P）',
  powerSaveOffTip: '开启省电模式：关闭画布特效、音效与重绘，大幅降低手机耗电（快捷键 P）',
  powerSaveEnabledToast: '已开启省电模式（已关闭特效与音效，大幅降低耗电）',
  powerSaveDisabledToast: '已关闭省电模式，恢复夜樱特效与音效',
  powerSaveAudioLockedToast: '当前处于省电模式，关闭省电即可恢复音效',

  goalArrow: '→',
  goalCur: (val) => `当前 ${val}`,
  goalNext: (val) => `目标 ${val}`,
  goalMaxed: '最高阶',
  goalAria: '下一目标进度',
  comboBadge: (n) => `连消 ×${n}`,
  multiMergeCallout: (count) => {
    if (count >= 5) return `${count} 连合并！`;
    if (count >= 4) return `四连合并！`;
    return `三连合并！`;
  },
  dangerTip: '空位不多了，注意留出合并空间',

  milestoneKicker: '新方块',
  milestoneBanner: (_tierName, val) => `合成 ${val}！`,

  controlsLegend: '方向键 / WASD / 触控滑动 · Z 撤回 · M 静音 · P 省电',
  mobileUndoBtn: '撤回一步',
  mobileUndoEmpty: '暂无撤回',
  mobileRestartLabel: '重开',
  mobileAudioOn: '音效',
  mobileAudioOff: '静音',

  gameOverTitle: '没有可移动的格子了',
  gameOverSubtitle: (variantLabel, score) => `${variantLabel} 棋盘 · 得分 ${score}`,
  recapRankLabel: '评价',
  recapMaxTileLabel: '最大方块',
  recapMaxComboLabel: '最高连消',
  recapMovesLabel: '步数',
  recapComboValue: (n) => (n >= 2 ? `×${n}` : '—'),
  gameOverSubmitBtn: '提交成绩',
  gameOverRestartBtn: '再来一局',

  tierNames: Object.freeze({
    2: '当前',
    4: '当前',
    8: '当前',
    16: '当前',
    32: '当前',
    64: '当前',
    128: '当前',
    256: '当前',
    512: '当前',
    1024: '当前',
    2048: '当前',
    4096: '当前',
    8192: '当前',
    16384: '当前',
    32768: '当前',
    65536: '当前',
  }),

  rankTitle(maxTile) {
    if (maxTile >= 32768) return 'S+';
    if (maxTile >= 8192) return 'S';
    if (maxTile >= 2048) return 'A+';
    if (maxTile >= 1024) return 'A';
    if (maxTile >= 256) return 'B';
    return 'C';
  },
});
