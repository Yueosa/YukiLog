/** 《夜樱 1999 · 星夜尖塔》十层肉鸽构筑卡牌 UI 文案字典。 */

export const ARCADE_1999_COPY = Object.freeze({
  title: '夜樱 1999',
  subtitle: '回合制星夜爬塔卡牌，构筑牌组与遗物登顶十层尖塔',
  tag: '卡牌',

  scoreLabel: '得分',
  floorLabel: '层数',
  hpLabel: '生命',
  deckLabel: '牌组',

  scoreUnit: (formatted) => `${formatted} 分`,
  floorUnit: (floor, max = 10) => `第 ${floor}/${max} 层`,
  floorShort: (floor) => `F${floor}`,
  killsUnit: (n) => `击败 ${n} 敌`,
  deckUnit: (n) => `${n} 张`,
  relicsUnit: (n) => `${n} 遗物`,
  turnsUnit: (n) => `第 ${n} 回合`,
  hpUnit: (hp, max) => `${hp} / ${max}`,
  durationUnit: (sec) => {
    const safe = Math.max(0, Math.floor(sec));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return m > 0 ? `${m}分${String(s).padStart(2, '0')}秒` : `${s}秒`;
  },

  runSummary: (score, floor, kills, cleared) =>
    cleared
      ? `登顶通关 · ${score} 分 · 第 ${floor} 层 · 击败 ${kills} 敌`
      : `${score} 分 · 第 ${floor} 层 · 击败 ${kills} 敌`,
  runSummaryIdle: '出牌迎战十层星夜尖塔，击败敌影得分即可上榜',

  modes: Object.freeze([
    Object.freeze({
      value: 'classic',
      label: '标准十层',
      variantLabel: '标准十层',
      shortLabel: '标准',
    }),
    Object.freeze({
      value: 'expert',
      label: '深渊进阶',
      variantLabel: '深渊进阶',
      shortLabel: '深渊',
    }),
  ]),

  stageAria: '夜樱 1999 星夜尖塔卡牌舞台',
  handAria: '当前手牌',
  spireTrackAria: '十层尖塔攀登进度',

  audioOnTip: '静音（快捷键 M）',
  audioOffTip: '开启音效（快捷键 M）',
  modeTip: '切换难度（双模式独立存档）',
  deckBtnLabel: (n) => `牌组 ${n}`,
  deckBtnTip: '查看当前完整牌组',
  drawPileLabel: '抽牌堆',
  drawPileTip: '点击查看抽牌堆剩余卡牌',
  discardPileLabel: '弃牌堆',
  discardPileTip: '点击查看弃牌堆卡牌',
  exhaustPileLabel: '消耗堆',
  energyLabel: '星能',
  energyTip: (cur, max) => `当前可用星能 ${cur} / ${max}（每回合开始自动回满）`,
  endTurnBtn: '结束回合',
  endTurnTip: '结束本回合并由敌方行动（快捷键 E 或 空格）',
  enemyTurnLabel: '敌方行动中…',
  comboCountBadge: (n) => `本回合已出 ${n} 张`,
  heroName: '小恋 & 哈基米',
  catName: '哈基米',
  petCatMeow: '喵~',
  heroPetHint: '点击小恋或哈基米互动',
  targetTip: '点击切换主攻击目标',
  targetActiveBadge: '主目标',
  eliteBadge: '精英',
  bossBadge: '终局首领',

  cardTypes: Object.freeze({
    attack: '攻击',
    skill: '技能',
    power: '能力',
  }),

  archetypes: Object.freeze({
    starter: '初始',
    combo: '飞刃连击',
    burst: '破甲重击',
    guard: '坚盾反击',
    arcane: '星能法术',
  }),

  rarities: Object.freeze({
    starter: '基础',
    common: '普通',
    uncommon: '稀有',
    rare: '星辉',
  }),

  exhaustTag: '消耗',
  upgradedTag: '已锻造',

  cards: Object.freeze({
    // 4 张初始牌
    star_slash: Object.freeze({ name: '星刃斩', flavor: '轻巧挥出星光弧刃' }),
    moon_shield: Object.freeze({ name: '月华护盾', flavor: '凝结静谧月光屏障' }),
    sakura_cleave: Object.freeze({ name: '樱落重斩', flavor: '花影聚势劈裂防线' }),
    hakimi_pounce: Object.freeze({ name: '哈基米扑挠', flavor: '白团子飞扑挠脸并叼回一牌' }),

    // 飞刃连击流（5）
    petal_flurry: Object.freeze({ name: '樱瓣连斩', flavor: '连续落樱刃影触发力量加成' }),
    night_breeze_blade: Object.freeze({ name: '夜风疾刃', flavor: '连击蓄势后愈发锐利' }),
    combo_finisher: Object.freeze({ name: '连携终结', flavor: '本回合出牌越多，终结越致命' }),
    blossom_storm: Object.freeze({ name: '花舞风暴', flavor: '漫天绯樱横扫全体敌影' }),
    swift_stride: Object.freeze({ name: '疾走抽牌', flavor: '轻盈换步补充手牌节奏' }),

    // 破甲重击流（5）
    starfall_smash: Object.freeze({ name: '星陨重劈', flavor: '倾泻星穹重压的一击' }),
    crimson_shatter: Object.freeze({ name: '绯月破甲', flavor: '撕裂敌甲令后续伤害倍增' }),
    sword_focus: Object.freeze({ name: '剑意凝聚', flavor: '本场战斗永久提升攻击力量' }),
    starcore_overload: Object.freeze({ name: '星核超载', flavor: '释放星核爆发高额力量与星能' }),
    void_sever: Object.freeze({ name: '断空斩', flavor: '倍幅引爆自身全部力量增益' }),

    // 坚盾反击流（5）
    crystal_bastion: Object.freeze({ name: '琉璃壁垒', flavor: '筑起晶莹厚重的星夜城墙' }),
    star_thorns: Object.freeze({ name: '星反甲', flavor: '来犯敌影都将尝到星棘反噬' }),
    shield_slam: Object.freeze({ name: '盾击冲击', flavor: '以当前全部格挡值化作重击' }),
    eternal_barrier: Object.freeze({ name: '永夜结界', flavor: '构筑护盾并压制敌方全体攻势' }),
    frost_veil: Object.freeze({ name: '寒霜护幕', flavor: '稳守同时顺滑滤牌过牌' }),

    // 星能法术流（9）
    starlight_meditation: Object.freeze({ name: '星辉冥想', flavor: '短暂静心汲取星能与灵感' }),
    sakura_burn: Object.freeze({ name: '樱火灼烧', flavor: '点燃无视护盾的绯色星炎' }),
    star_thunder: Object.freeze({ name: '星雷齐鸣', flavor: '召唤落雷震慑全体敌影' }),
    daifuku_heal: Object.freeze({ name: '大福治愈', flavor: '分享一颗软糯草莓大福回血' }),
    orbit_echo: Object.freeze({ name: '星轨回响', flavor: '下一张打出的卡牌将触发两次' }),
    spacetime_fold: Object.freeze({ name: '时空折叠', flavor: '折叠夜色瞬息补充大量手牌' }),
    hakimi_cheer: Object.freeze({ name: '哈基米助威', flavor: '小猫加油！攻防与手牌齐齐提振' }),
    crescent_reap: Object.freeze({ name: '残月收割', flavor: '斩杀敌影时回复生命并返还星能' }),
    starfall_finale: Object.freeze({ name: '星渊终章', flavor: '倾尽星海之力降下终焉星雨' }),
  }),

  relics: Object.freeze({
    sakura_pendant: Object.freeze({
      name: '夜樱吊坠',
      desc: '每场战斗首回合获得 +1 星能',
    }),
    hakimi_bell: Object.freeze({
      name: '哈基米铃铛',
      desc: '每打出 3 张攻击牌，哈基米追加 4 点伤害',
    }),
    moon_mirror: Object.freeze({
      name: '月华古镜',
      desc: '每回合开始获得 4 点格挡',
    }),
    blood_petal: Object.freeze({
      name: '绯樱露瓣',
      desc: '每场战斗胜利后回复 8 点生命',
    }),
    star_prism: Object.freeze({
      name: '星芒棱镜',
      desc: '每回合首次施加易伤或虚弱时额外 +1 层',
    }),
    whetstone_charm: Object.freeze({
      name: '磨刀星符',
      desc: '每场战斗开始获得 +2 力量',
    }),
    feather_fan: Object.freeze({
      name: '夜羽星扇',
      desc: '每回合多抽 1 张牌',
    }),
    phoenix_ember: Object.freeze({
      name: '不死樱烬',
      desc: '首次濒死时免死并回复 20 点生命（每局 1 次）',
    }),
    combo_core: Object.freeze({
      name: '连携星核',
      desc: '单回合打满 4 张牌时获得 +1 星能',
    }),
    dragon_scale: Object.freeze({
      name: '苍穹龙鳞',
      desc: '单次受到大于 10 点生命伤害时减免 3 点',
    }),
  }),

  enemies: Object.freeze({
    moon_firefly: Object.freeze({ name: '月萤灵', title: '星尘游萤' }),
    frost_slime: Object.freeze({ name: '冰露史莱姆', title: '寒晶黏灵' }),
    petal_wisp: Object.freeze({ name: '绯樱火灵', title: '夜风花魂' }),
    sakura_fox: Object.freeze({ name: '绯樱九尾狐', title: '幻月妖狐' }),
    mirror_golem: Object.freeze({ name: '星镜石偶', title: '反伤壁垒' }),
    astral_knight: Object.freeze({ name: '紫曜星骑', title: '断月精英' }),
    eclipse_witch: Object.freeze({ name: '蚀月星巫', title: '暗影咒术师' }),
    star_sentinel: Object.freeze({ name: '苍穹禁卫', title: '塔顶守望者' }),
    eternal_star_dragon: Object.freeze({
      name: '永夜星龙',
      title: '苍穹噬月者',
    }),
  }),

  floors: Object.freeze([
    Object.freeze({ floor: 1, name: '星门初阶', kind: 'normal' }),
    Object.freeze({ floor: 2, name: '寒露长廊', kind: 'normal' }),
    Object.freeze({ floor: 3, name: '绯樱回廊', kind: 'normal' }),
    Object.freeze({ floor: 4, name: '断月精英庭', kind: 'elite' }),
    Object.freeze({ floor: 5, name: '夜樱篝火', kind: 'campfire' }),
    Object.freeze({ floor: 6, name: '星镜中枢', kind: 'normal' }),
    Object.freeze({ floor: 7, name: '双星精英殿', kind: 'elite' }),
    Object.freeze({ floor: 8, name: '星穹篝火', kind: 'campfire' }),
    Object.freeze({ floor: 9, name: '苍穹前哨', kind: 'vanguard' }),
    Object.freeze({ floor: 10, name: '永夜龙座', kind: 'boss' }),
  ]),

  floorKindTip: Object.freeze({
    normal: '星夜战斗',
    elite: '精英强敌 · 必掉遗物与高稀有卡牌',
    campfire: '夜樱篝火 · 回血或锻造升级卡牌',
    vanguard: '塔顶前哨 · 战前终极遗物补给',
    boss: '终局首领 · 永夜星龙',
  }),

  intents: Object.freeze({
    attack: (dmg) => ({ label: `${dmg}`, tip: `意图：下回合将发动攻击，预计造成 ${dmg} 点伤害` }),
    multi: (dmg, hits) => ({
      label: `${dmg}×${hits}`,
      tip: `意图：下回合将发动 ${hits} 连击，每击预计造成 ${dmg} 点伤害（共 ${dmg * hits}）`,
    }),
    attackDebuff: (dmg, debuffText) => ({
      label: `${dmg} + ☣`,
      tip: `意图：攻击造成 ${dmg} 点伤害，并施加${debuffText}`,
    }),
    block: (blk) => ({ label: `护盾 ${blk}`, tip: `意图：下回合获得 ${blk} 点格挡` }),
    buff: (str, blk) => ({
      label: blk > 0 ? `蓄力 + 盾` : `蓄力强化`,
      tip:
        blk > 0
          ? `意图：获得 ${blk} 点格挡，并提升 ${str} 点力量`
          : `意图：凝聚星威，永久提升 ${str} 点力量`,
    }),
    debuff: (debuffText) => ({
      label: `诅咒削弱`,
      tip: `意图：施加${debuffText}，削弱你的攻防`,
    }),
    thorns: (blk, th) => ({
      label: `反甲壁垒`,
      tip: `意图：获得 ${blk} 点格挡与 ${th} 层反甲`,
    }),
  }),

  enemyTurnBanner: '敌方回合',
  playerTurnBanner: (turn) => `你的回合 · 第 ${turn} 回合`,
  enemyBurnBanner: (name, dmg) => `${name} 受到 ${dmg} 点灼烧伤害`,
  enemyActionBanner: (name, action) => `${name} · ${action}`,
  enemyActions: Object.freeze({
    attack: (dmg) => `发动攻击（${dmg} 伤害）`,
    multi: (dmg, hits) => `${hits} 连击（${dmg}×${hits}）`,
    attackDebuff: (dmg, debuffText) => `攻击 ${dmg} 并施加${debuffText}`,
    block: (blk) => `凝结护盾 +${blk}`,
    buff: (str, blk) =>
      blk > 0 ? `蓄力强化（力量 +${str} · 护盾 +${blk}）` : `蓄力强化（力量 +${str}）`,
    debuff: (debuffText) => `施放诅咒（${debuffText}）`,
    thorns: (blk, th) => `构筑反甲壁垒（护盾 +${blk} · 反甲 +${th}）`,
    fallback: () => '正在蓄势',
  }),

  intentFallback: Object.freeze({ label: '蓄势', tip: '敌影正在蓄势' }),
  debuffWeakLayers: (n) => `${n} 层虚弱`,
  debuffVulnLayers: (n) => `${n} 层易伤`,
  debuffJoiner: '与',
  debuffGeneric: '负面状态',
  rewardScoreGain: (formatted) => `+${formatted} 分`,
  aimBurnPreview: (n) => `🔥 +${n} 灼烧`,

  floats: Object.freeze({
    burnDmg: (dmg) => `灼烧 -${dmg}`,
    thornsDmg: (dmg) => `反伤 -${dmg}`,
    blocked: '格挡',
    fullBlock: '完全格挡',
    blockGain: (n) => `+${n} 盾`,
    healGain: (n) => `+${n} 血`,
    strengthGain: (n) => `力量 +${n}`,
    thornsGain: (n) => `反甲 +${n}`,
    energyGain: (n) => `星能 +${n}`,
    echoReady: '星轨回响',
    vulnGain: (n) => `易伤 +${n}`,
    weakGain: (n) => `虚弱 +${n}`,
    burnGain: (n) => `灼烧 +${n}`,
    relicWhetstone: '+2 力量',
    relicPendant: '+1 星能',
    relicMoonMirror: '+4 格挡',
    relicComboCore: '+1 星能',
    relicHakimiBell: '哈基米 -4',
    relicStarPrism: '状态 +1',
    relicDragonScale: '减伤 -3',
    relicPhoenix: '浴火重生 +20',
    relicBloodPetal: (n) => `生命 +${n}`,
  }),

  statuses: Object.freeze({
    strength: Object.freeze({ name: '力量', tip: (v) => `力量 +${v}：每次攻击伤害额外 +${v}` }),
    vulnerable: Object.freeze({ name: '易伤', tip: (v) => `易伤 ${v} 回合：受到的攻击伤害 +50%` }),
    weak: Object.freeze({ name: '虚弱', tip: (v) => `虚弱 ${v} 回合：造成的攻击伤害 -25%` }),
    thorns: Object.freeze({ name: '反甲', tip: (v) => `反甲 ${v}：受到攻击时反击攻击者 ${v} 点伤害` }),
    burn: Object.freeze({ name: '灼烧', tip: (v) => `灼烧 ${v}：敌方回合开始时直接受到 ${v} 点无视格挡伤害（随后 -1）` }),
    echo: Object.freeze({ name: '回响', tip: () => '星轨回响：本回合打出的下一张牌将连续发动 2 次' }),
    block: Object.freeze({ name: '格挡', tip: (v) => `格挡 ${v}：优先抵消本轮敌方攻击伤害` }),
  }),

  // 战斗事件飘字 / 提示条
  bannerBossPhase2: '永夜星龙觉醒！获得 +3 力量与 +14 格挡！',
  bannerHakimiBell: '哈基米铃铛响起！追击造成 4 点伤害',
  bannerComboCore: '连携星核共鸣！获得 +1 点星能',
  bannerPhoenix: '不死樱烬绽放！免除致命伤并回复 20 生命',
  bannerNeedEnergy: '星能不足，试试 0 费牌或点击「结束回合」',
  bannerReapBonus: (heal) => `残月收割成功！生命 +${heal}，星能 +1`,
  bannerEchoTriggered: (name) => `星轨回响触发 · 再次施放「${name}」！`,

  // 战利品界面
  rewardBadge: (floor) => `第 ${floor} 层突破`,
  rewardTitle: '星夜战利品',
  rewardRelicHeading: '星灵遗物（2 选 1）',
  rewardRelicClaimed: (name) => `已装备遗物：${name}`,
  rewardCardHeading: '构筑新牌（3 选 1）',
  rewardCardClaimed: (name) => `已收入牌组：${name}`,
  rewardSkipBtn: '跳过选牌（+250 分）',
  rewardNextFloorBtn: (nextFloor) => `前往第 ${nextFloor} 层`,
  rewardFlawlessBadge: '无伤完美 +200 分',
  rewardBloodPetalNote: (hp) => `绯樱露瓣回复 +${hp} 生命`,

  // 篝火界面
  campfireBadge: (floor) => `第 ${floor} 层 · 休息营地`,
  campfireTitle: '夜樱篝火',
  campfireDesc: '星光与暖火之间，选择回复状态或将一张卡牌锻造为 + 强化版。',
  campfireRestTitle: '篝火小憩',
  campfireRestDesc: (heal, cur, max) =>
    cur >= max ? '生命已满，建议选择星火锻牌强化牌组' : `回复 35% 最大生命（+${heal} HP）`,
  campfireRestBtn: (heal) => `休息回血 +${heal}`,
  campfireSmithTitle: '星火锻牌',
  campfireSmithDesc: (upgradableCount) =>
    upgradableCount > 0
      ? `从牌组中选择 1 张卡牌升级为 + 版本（可锻造 ${upgradableCount} 张）`
      : '牌组已全部锻造完毕，享受篝火小憩吧！',
  campfireSmithBtn: '选择锻造卡牌',
  campfireSmithModalTitle: '选择要锻造的卡牌',
  campfireSmithCancel: '返回营地',
  campfireSmithConfirmHint: '点击任意卡牌立即升级并进入下一层',

  // 牌堆查看器
  pileTitleDeck: (n) => `完整牌组（${n} 张）`,
  pileTitleDraw: (n) => `抽牌堆（${n} 张 · 乱序预览）`,
  pileTitleDiscard: (n) => `弃牌堆（${n} 张）`,
  pileEmptyText: '当前牌堆为空',
  pileCloseBtn: '关闭',

  // 结算浮层
  victoryBadge: '登顶通关',
  victoryTitle: '永夜星龙已破，登顶尖塔！',
  victoryDesc: (modeName, scoreText) => `小恋与哈基米征服了 ${modeName} 全部十层尖塔，最终得分 ${scoreText}！`,
  gameOverBadge: '攀登止步',
  gameOverTitle: '星辉暂歇',
  gameOverDesc: (floor, kills, scoreText) =>
    `止步于第 ${floor} 层，共击败 ${kills} 名敌影，本局得分 ${scoreText}`,

  recapScore: '最终得分',
  recapFloor: '到达层数',
  recapKills: '击败敌影',
  recapHp: '剩余生命',
  recapBuild: '牌组 / 遗物',
  recapTime: '用时 / 回合',
  recapBuildVal: (deck, relics) => `${deck} 牌 · ${relics} 遗物`,
  recapTimeVal: (dur, turns) => `${dur} · ${turns} 回合`,

  overlaySubmitBtn: '提交成绩',
  overlayRetryBtn: '再攀一塔',
  overlaySwitchModeBtn: (label) => `换${label}`,

  // 拖拽释放提示与底部简明提示
  dragHintEnemy: '拖到敌影身上释放攻击',
  dragHintSelf: '拖到小恋身上或战场释放',
  dragHintAll: '拖入战场横扫全体敌影',
  dragReadyRelease: '松手释放',
  footHintDesktop: '拖牌到敌影 / 小恋身上释放 · 快捷键 1–9 出牌 · E / 空格 结束回合 · M 静音',
  footHintMobile: '拖拽或点选卡牌释放 · 点敌影切换目标',
});
