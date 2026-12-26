/** 《夜樱 2099》星轨自动防线专属 UI 与图鉴文案字典。 */

export const ARCADE_2099_COPY = Object.freeze({
  title: '夜樱 2099',
  subtitle: '星轨自动防线 · 6 大主武器 × 跨界遗物构筑',
  tag: '塔防肉鸽',
  variantLabel: '无尽星轨',
  scoreLabel: '战绩',
  waveLabel: '波次',
  killsLabel: '击杀',
  waveUnit: (n) => `第 ${n} 波`,
  killsUnit: (n) => `${n} 击杀`,
  scoreUnit: (formatted) => `${formatted} 分`,
  runSummary: (score, wave, kills, weaponName) =>
    `战绩 ${score} 分 · 第 ${wave} 波 · ${kills} 击杀（${weaponName}）`,
  runSummaryIdle: '选一把主武器开战，击败敌人获取战绩后即可提交上榜',

  selectHeading: '选择你的星轨主武装',
  selectLead: '每把武器拥有独立物理手感、双分支专属卡与过载必杀形态；第 5 波击败星渊 Boss 还可解锁跨流派副武装遗物。',
  selectStartBtn: '出击守线',
  selectOverdrivePrefix: '过载形态：',
  selectBranchesPrefix: '推荐流派：',

  railControlsAria: '战术控制',
  speedLabel: (x) => `${x}×`,
  speedTip: '切换战斗倍速（1× / 2×）',
  audioOnTip: '静音音效',
  audioOffTip: '开启合成音效',
  targetAria: '自动锁敌策略',
  targets: Object.freeze([
    Object.freeze({ value: 'nearest', label: '最近' }),
    Object.freeze({ value: 'strongest', label: '最肉' }),
    Object.freeze({ value: 'lowest', label: '残血' }),
  ]),
  shieldLabel: '防线护盾',
  overdriveLabel: '樱核过载',
  overdriveActiveLabel: '过载爆发中',
  overdriveReadyHint: '打怪自动充能 · 满槽触发 6s 过载',
  focusHint: '按住战场任意位置可临时手动集火 · 点击流星 ✦ 领补给',

  statsHeading: '实时武装属性',
  statLabels: Object.freeze({
    damage: '单发伤害',
    fireRate: '攻击频率',
    critChance: '暴击率',
    critMult: '暴击倍率',
    projectiles: '齐射/光束',
    overdriveCharge: '过载效率',
    pierce: '穿透上限',
    bounce: '弹壁反射',
    prismForks: '棱镜折射',
    maxHeat: '蓄热倍率',
    knockback: '击退力度',
    waveWidth: '波纹范围',
    blastRadius: '爆裂半径',
    burnDps: '焦土灼烧',
    chainCount: '连锁跳跃',
    shockAmp: '感电易伤',
    bladeCount: '星刃数量',
    dwellTime: '悬停绞杀',
  }),

  buildHeading: '本局构筑',
  buildCount: (cards, relics) => (relics > 0 ? `${relics} 遗物 · ${cards} 卡` : `${cards} 张强化卡`),
  buildEmpty: '清空第 1 波后即可抽取首张强化卡',
  relicTag: '遗物',
  stackBadge: (n) => `×${n}`,

  draftWaveTitle: (wave) => `第 ${wave} 波防线守住！`,
  draftWaveLead: '挑选 1 张强化卡升级你的防线构筑',
  draftBossTitle: (bossName) => `星渊巨兽「${bossName}」已击破！`,
  draftBossLead: '从 3 件金色星渊遗物中择一装配至炮台',
  draftRerollBtn: (left) => `换一批 (${left})`,
  draftRerollUsed: '本波已刷新',
  draftLevelNext: (cur, next) => (cur > 0 ? `Lv.${cur} → Lv.${next}` : '新获取'),
  draftExclusiveTag: '专属',
  draftUniversalTag: '通用',
  draftMythicTag: '星渊遗物',
  rarityLabels: Object.freeze({
    common: '普通',
    rare: '稀有',
    epic: '史诗',
    mythic: '遗物',
  }),

  waveBanner: (wave) => `第 ${wave} 波来袭`,
  bossBanner: (wave, name) => `第 ${wave} 波 · BOSS「${name}」降临`,
  eventBanners: Object.freeze({
    rush: '星象异常 · 流星疾潮（高速怪群 · 过载充能 ×2）',
    armored: '星象异常 · 岩盾方阵（重装精英 · 击杀战绩 +50%）',
    bounty: '星象异常 · 星尘赏金（点击飘过流星 ✦ 获取丰厚补给！）',
  }),
  meteorOverdriveToast: '捕获流星！过载充能 +35%',
  meteorHealToast: '捕获流星！防线护盾回复',
  meteorBonusToast: '捕获流星！战绩 +300',

  gameOverTitle: '星轨防线失守',
  gameOverDesc: (wave, kills, score) => `坚守至第 ${wave} 波 · 击毁 ${kills} 目标 · 战绩 ${score} 分`,
  gameOverSubmitBtn: '提交战绩上榜',
  gameOverRestartBtn: '换把武器再来',
  gameOverQuickRetryBtn: '同武器再战',

  bossNames: Object.freeze([
    '苍穹哨卫',
    '绯月棱核',
    '霜环巨舰',
    '雷渊观测者',
    '终焉星冕',
  ]),

  weapons: Object.freeze({
    bow: Object.freeze({
      name: '星翎长弓',
      shortName: '星翎弓',
      role: '穿透弹壁',
      desc: '极速星光箭矢穿透成排敌群，碰壁镜像弹射、越穿越痛。',
      branches: '弹壁箭雨 / 巨箭贯星',
      overdrive: '星箭狂澜（多箭齐发 + 全程弹壁）',
    }),
    laser: Object.freeze({
      name: '极光射线',
      shortName: '极光束',
      role: '三阶灼烧',
      desc: '瞬发持续光束锁定目标自动升阶，折射副激光熔毁重甲。',
      branches: '三棱折射网 / 熔核殉爆',
      overdrive: '绯樱超新星（全屏穿透粗光柱）',
    }),
    wave: Object.freeze({
      name: '潮汐冲击波',
      shortName: '冲击波',
      role: '击退碰撞',
      desc: '扇形扩散新月环强力推开怪潮，撞击同伴触发台球多米诺。',
      branches: '重力奇点 / 双生海啸',
      overdrive: '满月海啸（高频宽幅双色连推）',
    }),
    fireball: Object.freeze({
      name: '绯樱火球',
      shortName: '绯火球',
      role: '焦土尸爆',
      desc: '爆裂火球留下燃烧焦土，引燃敌群后触发满屏连环殉爆。',
      branches: '炼狱焦土 / 连环尸爆',
      overdrive: '流星火雨（高射速子母火流星）',
    }),
    arc: Object.freeze({
      name: '雷鸣电弧',
      shortName: '雷电弧',
      role: '链式感电',
      desc: '高频锯齿闪电在敌群间疯狂弹跳并挂感电易伤，召唤雷云。',
      branches: '超导折返链 / 高压雷云',
      overdrive: '雷暴星网（全场感电同步爆雷）',
    }),
    blade: Object.freeze({
      name: '浮游星刃',
      shortName: '浮游刃',
      role: '回旋切割',
      desc: '自旋绯樱星刃飞出并弧线倒飞回收，去返双段绞杀敌阵。',
      branches: '悬停电锯 / 护体星环',
      overdrive: '双刃风暴（双螺旋巨刃收割）',
    }),
  }),

  cards: Object.freeze({
    // 通用卡（12）
    u_dmg: Object.freeze({ name: '火力增幅', desc: '基础伤害 +24%，稳定拉高全武器输出。' }),
    u_rate: Object.freeze({ name: '超频装填', desc: '攻击频率 +20%，弹幕节奏肉眼变快。' }),
    u_crit: Object.freeze({ name: '弱点洞察', desc: '暴击率 +11%，暴击倍率 +35%。' }),
    u_multi: Object.freeze({ name: '双联齐射', desc: '每次发射数量 +1（单发伤害微调至 86%），总火力飙升。' }),
    u_shield: Object.freeze({ name: '星穹护盾', desc: '护盾上限 +35 并立即回复 45 点防线护盾。' }),
    u_frost: Object.freeze({ name: '寒霜涂层', desc: '所有攻击附带冰霜减速，敌人移速额外降低 18%。' }),
    u_exec: Object.freeze({ name: '斩杀芯片', desc: '对生命低于 45% 的目标额外造成 +35% 伤害。' }),
    u_overdrive: Object.freeze({ name: '热核加速', desc: '过载充能效率 +32%，过载持续时间 +1.2 秒。' }),
    u_boss_slayer: Object.freeze({ name: '破甲穿芯', desc: '对岩盾精英与 Boss 额外造成 +40% 伤害。' }),
    u_crit_surge: Object.freeze({ name: '暴击回能', desc: '暴击率 +8%，且每次暴击额外提供过载充能。' }),
    u_vamp: Object.freeze({ name: '能量虹吸', desc: '每击杀 12 只敌人自动修复 5 点防线护盾。' }),
    u_nova: Object.freeze({ name: '过载余震', desc: '每次进入或结束樱核过载时，释放一圈清场星震波。' }),

    // 弓箭专属（4）
    bow_pierce: Object.freeze({ name: '贯星穿云', desc: '穿透次数 +2，且每多穿透 1 个敌人伤害递增 +16%。' }),
    bow_bounce: Object.freeze({ name: '弹壁星箭', desc: '箭矢命中左右战场边界时镜像反弹（反射次数 +2），满屏弹珠穿射。' }),
    bow_fan: Object.freeze({ name: '散羽星雨', desc: '齐射箭矢 +2 并呈优雅扇形覆盖更宽星域。' }),
    bow_burst: Object.freeze({ name: '穿心星爆', desc: '弓箭暴击时在命中处绽放冰蓝星爆，溅射周围敌人。' }),

    // 激光专属（4）
    laser_prism: Object.freeze({ name: '棱镜折射', desc: '主光束命中时向附近敌人折射 +2 条副激光，织成光束网。' }),
    laser_heat: Object.freeze({ name: '熔核蓄热', desc: '激光三阶蓄热增伤上限 +75%，持续照射迅速融化 Boss。' }),
    laser_detonate: Object.freeze({ name: '过热殉爆', desc: '被极光灼烧致死的敌人发生热能爆裂，伤害周围目标。' }),
    laser_beam: Object.freeze({ name: '双子聚焦', desc: '额外开启 +1 条独立主激光束同时锁定其他敌人。' }),

    // 冲击波专属（4）
    wave_aftershock: Object.freeze({ name: '双生余震', desc: '每次释放冲击波 0.24 秒后追加一道绯樱二次余波。' }),
    wave_domino: Object.freeze({ name: '多米诺撞击', desc: '击退力度 +38%，敌人被推撞到同伴时碰撞伤害翻倍。' }),
    wave_vortex: Object.freeze({ name: '重力奇点', desc: '波峰边缘生成短暂星轨引力涡旋，拉聚怪群并减速。' }),
    wave_wide: Object.freeze({ name: '满月星环', desc: '冲击波扇形角与推进射程大幅扩展，横扫更宽防线。' }),

    // 火球专属（4）
    fire_cluster: Object.freeze({ name: '子母烟花弹', desc: '主火球炸开后四散裂出 +3 颗小火球二次轰炸。' }),
    fire_scorch: Object.freeze({ name: '绯樱炼狱', desc: '燃烧焦土半径 +35%、持续时间 +2 秒、焦土灼烧伤 +45%。' }),
    fire_corpse: Object.freeze({ name: '连环殉爆', desc: '带有燃烧状态的敌人死亡时原地再次引爆，引发全屏链式烟花！' }),
    fire_meteor: Object.freeze({ name: '巨型流星', desc: '火球体积与爆炸半径 +36%，基础爆裂伤害 +38%。' }),

    // 雷鸣电弧专属（4）
    arc_chain: Object.freeze({ name: '高频跳链', desc: '链式闪电跳跃次数 +3，且每次跳跃几乎不衰减。' }),
    arc_rebound: Object.freeze({ name: '超导折返', desc: '闪电允许在少量精英与 Boss 之间来回折返电击，单体暴涨。' }),
    arc_cloud: Object.freeze({ name: '高压雷云', desc: '暴击或高连跳时在敌群上空召出持续落雷云轰击区域。' }),
    arc_shock: Object.freeze({ name: '感电超载', desc: '感电易伤额外 +22%，感电目标死亡时向附近溅射电弧。' }),

    // 浮游星刃专属（4）
    blade_hover: Object.freeze({ name: '悬停电锯', desc: '星刃飞抵最远端时悬停原地高速绞杀 +0.9 秒再弧线返航。' }),
    blade_orbit: Object.freeze({ name: '护体星环', desc: '召唤 +2 把环绕炮台高速公转的贴身护体星刃。' }),
    blade_split: Object.freeze({ name: '幻影分身刃', desc: '星刃返程瞬间分裂出 1 把绯樱幻影副刃扩大收割面。' }),
    blade_giant: Object.freeze({ name: '巨轮星镰', desc: '星刃半径与切割伤害 +34%，回程必定触发高额暴击。' }),
  }),

  relics: Object.freeze({
    sub_laser: Object.freeze({
      name: '浮游棱镜副炮',
      desc: '在炮台左翼装配独立悬浮棱镜，自动持续照射最肉敌人并附加灼烧。',
    }),
    sub_wave: Object.freeze({
      name: '潮汐护卫环',
      desc: '每 2.4 秒自动从炮台释放一圈蓝粉击退星环，强力保护防线。',
    }),
    sub_arc: Object.freeze({
      name: '雷暴浮游塔',
      desc: '在炮台右翼装配高压雷塔，自动释放 4 跳链式闪电并挂感电易伤。',
    }),
    sub_blade: Object.freeze({
      name: '永恒轨道星刃',
      desc: '召唤 3 把绯樱护体飞刃围绕炮台高速公转，贴脸即刻绞碎。',
    }),
    twin_drones: Object.freeze({
      name: '双翼星光浮游炮',
      desc: '炮台左右展开双翼浮游炮，同步倾泻高射速星光弹幕协同输出。',
    }),
    cryo_field: Object.freeze({
      name: '零度星域力场',
      desc: '战场下半区永久张开冰蓝减速力场：敌人移速 -38%、受暴击伤害 +28%。',
    }),
    perpetual_core: Object.freeze({
      name: '永动樱核',
      desc: '过载时长 +3 秒、充能效率 +45%，每次过载收尾释放全屏绯樱星震。',
    }),
    weapon_awakening: Object.freeze({
      name: '终极武装觉醒',
      desc: '全面觉醒当前主武器：伤害 +40%、攻速 +25% 并解锁该武器终局特效！',
    }),
  }),
});
