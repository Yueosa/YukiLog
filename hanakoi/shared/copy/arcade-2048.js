/** 《夜樱 2048》暗夜琉璃双模升级版专属 UI 文案与阶位字典。 */

export const ARCADE_2048_COPY = Object.freeze({
  scoreLabel: '得分',
  maxTileLabel: '最大方块',
  movesLabel: '步数',
  undoDoneToast: '已撤回上一步',

  variantAria: '切换棋盘规格',
  variantOptions: Object.freeze([
    Object.freeze({ value: '8x8', label: '8×8 巨盘' }),
    Object.freeze({ value: '4x4', label: '4×4 经典' }),
  ]),
  variantLabels: Object.freeze({
    '8x8': '8×8',
    '4x4': '4×4',
  }),
  variantSwitchedToast: (label) => `已切换至 ${label} 棋盘，新开一局`,
  boardAria: (label) => `夜樱 2048 ${label} 棋盘`,

  audioOnTip: '静音合成音效（快捷键 M）',
  audioOffTip: '开启合成音效（快捷键 M）',

  goalArrow: '→',
  goalMaxed: '星穹极境',
  goalAria: '下一阶夜樱目标进度',
  comboBadge: (n) => `连绽 ×${n}`,
  multiMergeCallout: (count) => {
    if (count >= 5) return `万樱齐绽 ×${count}！`;
    if (count >= 4) return `夜樱风暴 ×${count}！`;
    return `花吹雪 ×${count}！`;
  },
  dangerTip: '余格告急 · 注意留出合流通道',

  milestoneKicker: '星辉突破',
  milestoneBanner: (tierName, val) => `初次绽放 · ${tierName} ${val}`,

  controlsLegend: '方向键 / WASD / 触控滑动 · Z 撤回 · M 静音',

  gameOverTitle: '夜樱满盘 · 终局战绩',
  gameOverSubtitle: (variantLabel, score) => `${variantLabel} 模式 · 最终得分 ${score}`,
  recapRankLabel: '夜樱段位',
  recapMaxTileLabel: '最大方块',
  recapMaxComboLabel: '最高连绽',
  recapMovesLabel: '有效步数',
  recapComboValue: (n) => (n >= 2 ? `×${n}` : '—'),
  gameOverSubmitBtn: '提交上榜',
  gameOverRestartBtn: '再来一局',

  tierNames: Object.freeze({
    2: '初雪',
    4: '冰晶',
    8: '微澜',
    16: '雾海',
    32: '浅樱',
    64: '绯霞',
    128: '绯夜',
    256: '流金',
    512: '炽樱',
    1024: '星华',
    2048: '夜樱满开',
    4096: '星樱紫穹',
    8192: '极光沧海',
    16384: '月华鎏金',
    32768: '绯日赤霄',
    65536: '星穹虹辉',
  }),

  rankTitle(maxTile) {
    if (maxTile >= 65536) return '星穹织梦者';
    if (maxTile >= 16384) return '月华逐光者';
    if (maxTile >= 4096) return '紫穹观星师';
    if (maxTile >= 2048) return '夜樱满开之主';
    if (maxTile >= 512) return '流金赏樱客';
    if (maxTile >= 128) return '绯夜漫步者';
    if (maxTile >= 32) return '雾海寻芳人';
    return '初雪踏春客';
  },
});
