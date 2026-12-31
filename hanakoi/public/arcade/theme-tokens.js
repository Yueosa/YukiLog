/**
 * 夜航电玩厅统一 Canvas 2D 设计 Token 读取器：
 * - 从宿主元素（支持 Shadow DOM 中 adoptedStyleSheets 载入的 shared/tokens/game.css）与 documentElement
 *   实时读取 --yk-color-* / --yk-game-* / --yk-font-* 变量；
 * - 为《夜樱 2002》《夜樱 2067》《夜樱 2099》提供零硬编码色板的 Canvas 色值与通道混合原语。
 */

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

let probeCtx = null;

function resolveViaProbe(cssColor) {
  if (!cssColor || typeof document === 'undefined') return null;
  if (!probeCtx) {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    probeCtx = c.getContext('2d', { willReadFrequently: true });
  }
  if (!probeCtx) return null;
  probeCtx.clearRect(0, 0, 1, 1);
  probeCtx.fillStyle = cssColor;
  probeCtx.fillRect(0, 0, 1, 1);
  const d = probeCtx.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
}

/** 解析 CSS 颜色字符串（#rgb / #rrggbb / rgb() / color-mix()）为 [r, g, b] 整数三元组。 */
export function parseColorChannels(colorStr, fallback = [126, 182, 217]) {
  const s = String(colorStr || '').trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1];
    if (raw.length === 3) {
      return [
        parseInt(raw[0] + raw[0], 16),
        parseInt(raw[1] + raw[1], 16),
        parseInt(raw[2] + raw[2], 16),
      ];
    }
    return [
      parseInt(raw.slice(0, 2), 16),
      parseInt(raw.slice(2, 4), 16),
      parseInt(raw.slice(4, 6), 16),
    ];
  }
  if (/^rgba?\(/i.test(s)) {
    const nums = s.match(/\d+(?:\.\d+)?/g);
    if (nums && nums.length >= 3) {
      return [Math.round(Number(nums[0])), Math.round(Number(nums[1])), Math.round(Number(nums[2]))];
    }
  }
  const probed = resolveViaProbe(s);
  return probed || fallback;
}

export function withAlpha(channels, alpha) {
  const a = clamp(alpha, 0, 1);
  return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${a.toFixed(3)})`;
}

export function mixChannels(a, b, weightB = 0.5) {
  const t = clamp(weightB, 0, 1);
  return [
    Math.round(a[0] * (1 - t) + b[0] * t),
    Math.round(a[1] * (1 - t) + b[1] * t),
    Math.round(a[2] * (1 - t) + b[2] * t),
  ];
}

export function mixRgb(colorA, colorB, weightB = 0.5) {
  const ch = mixChannels(parseColorChannels(colorA), parseColorChannels(colorB), weightB);
  return `rgb(${ch[0]}, ${ch[1]}, ${ch[2]})`;
}

function createTokenReader(el) {
  const rootEl = typeof document !== 'undefined' ? document.documentElement : null;
  const hostCs = el && typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
  const rootCs = rootEl && typeof getComputedStyle === 'function' ? getComputedStyle(rootEl) : null;
  return (name, fallback = '') => {
    const v = hostCs?.getPropertyValue(name)?.trim() || rootCs?.getPropertyValue(name)?.trim();
    return v || fallback;
  };
}

/** 读取跨游戏通用的「夜航电玩厅」设计 Token 色板与字体栈（供 2002 / 2099 等 Canvas 引擎复用）。 */
export function readArcadePalette(el = null) {
  const pick = createTokenReader(el);
  const bgTop = pick('--yk-color-hero-bg-top') || pick('--yk-color-night-top');
  const bgBottom = pick('--yk-color-hero-bg-bottom') || pick('--yk-color-night-bottom');
  const primary = pick('--yk-color-primary');
  const primaryStrong = pick('--yk-color-primary-strong');
  const secondary = pick('--yk-color-secondary');
  const secondaryStrong = pick('--yk-color-secondary-strong');
  const accent = pick('--yk-color-accent');
  const warn = pick('--yk-color-warn');
  const highlight = pick('--yk-color-highlight');
  const danger = pick('--yk-color-danger');
  const success = pick('--yk-color-success');
  const white = pick('--yk-color-white');
  const ink = pick('--yk-color-ink');
  const inkInverse = pick('--yk-color-ink-inverse');
  const glow = pick('--yk-color-hero-accent-glow') || secondary;

  return {
    bgTop,
    bgBottom,
    primary,
    primaryStrong,
    secondary,
    secondaryStrong,
    accent,
    warn,
    highlight,
    danger,
    success,
    white,
    ink,
    inkInverse,
    glow,
    burnBright: mixRgb(highlight, warn, 0.45),
    healBright: mixRgb(success, white, 0.46),
    dangerBright: mixRgb(danger, white, 0.4),
    hullPrimary: mixRgb(ink, primary, 0.24),
    hullSecondary: mixRgb(ink, secondaryStrong, 0.24),
    hullAccent: mixRgb(ink, accent, 0.24),
    hullDanger: mixRgb(ink, danger, 0.26),
    hullHighlight: mixRgb(ink, highlight, 0.22),
    ch: {
      bgTop: parseColorChannels(bgTop, [18, 37, 57]),
      bgBottom: parseColorChannels(bgBottom, [14, 29, 48]),
      primary: parseColorChannels(primary, [126, 182, 217]),
      primaryStrong: parseColorChannels(primaryStrong, [74, 147, 194]),
      secondary: parseColorChannels(secondary, [232, 164, 180]),
      secondaryStrong: parseColorChannels(secondaryStrong, [213, 127, 149]),
      accent: parseColorChannels(accent, [92, 124, 250]),
      warn: parseColorChannels(warn, [204, 122, 50]),
      highlight: parseColorChannels(highlight, [255, 243, 196]),
      danger: parseColorChannels(danger, [201, 74, 74]),
      success: parseColorChannels(success, [70, 150, 97]),
      white: parseColorChannels(white, [255, 255, 255]),
      ink: parseColorChannels(ink, [28, 39, 51]),
      inkInverse: parseColorChannels(inkInverse, [244, 247, 250]),
      glow: parseColorChannels(glow, [244, 183, 198]),
    },
    fontMono: pick('--yk-font-mono', 'ui-monospace, monospace'),
    fontSerif: pick('--yk-font-serif', 'system-ui, sans-serif'),
    fontSans: pick('--yk-font-sans', 'system-ui, sans-serif'),
  };
}

/** 读取《夜樱 2067》星海夜空、流星樱瓣与图灵纸带专属 Canvas Token 色板。 */
export function readSakura2067Palette(el = null) {
  const pick = createTokenReader(el);
  const ch = (name, fb) => parseColorChannels(pick(name), fb);

  const white = pick('--yk-color-white');
  const whiteCh = parseColorChannels(white, [255, 255, 255]);
  const starPinkCh = ch('--yk-game-star-pink', [255, 214, 234]);
  const starBlueCh = ch('--yk-game-star-blue', [220, 236, 255]);

  return {
    white,
    whiteCh,
    sky: [
      pick('--yk-game-sky-0'),
      pick('--yk-game-sky-1'),
      pick('--yk-game-sky-2'),
      pick('--yk-game-sky-3'),
    ],
    milkyCoreCh: ch('--yk-game-milky-core', [155, 194, 255]),
    milkyMidCh: ch('--yk-game-milky-mid', [164, 134, 218]),
    milkyEdgeCh: ch('--yk-game-milky-edge', [15, 22, 48]),
    sakuraMistCh: ch('--yk-game-sakura-mist', [246, 166, 206]),
    starPinkCh,
    starBlueCh,
    cloudCh: ch('--yk-game-cloud', [150, 182, 232]),
    sea: [
      pick('--yk-game-sea-0'),
      pick('--yk-game-sea-1'),
      pick('--yk-game-sea-2'),
      pick('--yk-game-sea-3'),
    ],
    horizonCoreCh: ch('--yk-game-horizon-core', [195, 224, 255]),
    horizonGlowCh: ch('--yk-game-horizon-glow', [146, 186, 245]),
    horizonLineCh: ch('--yk-game-horizon-line', [202, 226, 255]),
    petal: pick('--yk-game-petal'),
    meteorTones: [
      white,
      pick('--yk-game-meteor-blue'),
      pick('--yk-game-meteor-pink'),
      pick('--yk-game-meteor-gold'),
    ],
    twinkleTones: [
      pick('--yk-game-star-pink'),
      pick('--yk-game-meteor-blue'),
      white,
    ],
    sparks: {
      sakura: [pick('--yk-game-spark-sakura'), pick('--yk-game-spark-sakura-soft'), white],
      ice: [pick('--yk-game-spark-ice'), pick('--yk-game-spark-ice-soft'), white],
      gold: [pick('--yk-game-spark-gold'), pick('--yk-game-spark-gold-pink'), pick('--yk-game-spark-gold-ice')],
    },
    originGold: pick('--yk-game-origin-gold'),
    coordActive: pick('--yk-game-coord-active'),
    coordMutedCh: ch('--yk-game-coord-muted', [186, 206, 242]),
    head6Ch: ch('--yk-game-head-6', [255, 186, 220]),
    head7Ch: ch('--yk-game-head-7', [166, 218, 255]),
    headOtherCh: ch('--yk-game-head-other', [255, 226, 160]),
    tape: {
      ink: pick('--yk-game-tape-ink'),
      inkWarm: pick('--yk-game-tape-ink-warm'),
      inkTeal: pick('--yk-game-tape-ink-teal'),
      textLightCh: ch('--yk-game-tape-text-light', [252, 252, 255]),
      s6: {
        sideA: ch('--yk-game-tape-6-side', [222, 114, 168]),
        sideI: ch('--yk-game-tape-6-side-dim', [170, 92, 138]),
        topA: ch('--yk-game-tape-6-top', [255, 206, 230]),
        topI: ch('--yk-game-tape-6-top-dim', [244, 168, 206]),
        botA: ch('--yk-game-tape-6-bot', [232, 134, 184]),
        botI: ch('--yk-game-tape-6-bot-dim', [186, 108, 154]),
        edgeI: starPinkCh,
        refl: ch('--yk-game-tape-6-refl', [246, 152, 196]),
      },
      s7: {
        sideA: ch('--yk-game-tape-7-side', [92, 160, 232]),
        sideI: ch('--yk-game-tape-7-side-dim', [68, 122, 188]),
        topA: ch('--yk-game-tape-7-top', [198, 234, 255]),
        topI: ch('--yk-game-tape-7-top-dim', [142, 198, 248]),
        botA: ch('--yk-game-tape-7-bot', [116, 178, 242]),
        botI: ch('--yk-game-tape-7-bot-dim', [84, 138, 204]),
        edgeI: ch('--yk-game-horizon-line', [202, 232, 255]),
        refl: ch('--yk-game-tape-7-refl', [136, 196, 250]),
      },
      star: {
        side: ch('--yk-game-tape-star-side', [198, 156, 78]),
        topA: ch('--yk-game-tape-star-top', [255, 234, 170]),
        topI: ch('--yk-game-tape-star-top-dim', [244, 204, 122]),
        botA: ch('--yk-game-tape-star-bot', [232, 180, 92]),
        botI: ch('--yk-game-tape-star-bot-dim', [198, 152, 74]),
        edge: ch('--yk-game-tape-star-edge', [255, 244, 202]),
        refl: ch('--yk-game-tape-star-refl', [248, 212, 136]),
      },
      hash: {
        side: ch('--yk-game-tape-hash-side', [136, 102, 196]),
        topA: ch('--yk-game-tape-hash-top', [222, 198, 255]),
        topI: ch('--yk-game-tape-hash-top-dim', [182, 152, 238]),
        botA: ch('--yk-game-tape-hash-bot', [164, 128, 224]),
        botI: ch('--yk-game-tape-hash-bot-dim', [128, 98, 186]),
        edge: ch('--yk-game-tape-hash-edge', [232, 214, 255]),
        text: pick('--yk-game-tape-hash-text'),
      },
      x: {
        side: ch('--yk-game-tape-x-side', [72, 166, 146]),
        topA: ch('--yk-game-tape-x-top', [178, 244, 226]),
        topI: ch('--yk-game-tape-x-top-dim', [124, 214, 192]),
        botA: ch('--yk-game-tape-x-bot', [98, 196, 172]),
        botI: ch('--yk-game-tape-x-bot-dim', [78, 158, 138]),
        edge: ch('--yk-game-tape-x-edge', [206, 252, 238]),
        text: pick('--yk-game-tape-x-text'),
      },
      blank: {
        sideA: ch('--yk-game-tape-blank-side', [96, 118, 168]),
        sideI: ch('--yk-game-tape-blank-side-dim', [38, 52, 92]),
        topA: ch('--yk-game-tape-blank-top', [138, 164, 218]),
        topI: ch('--yk-game-tape-blank-top-dim', [62, 82, 132]),
        botA: ch('--yk-game-tape-blank-bot', [92, 116, 166]),
        botI: ch('--yk-game-tape-blank-bot-dim', [42, 60, 104]),
        edgeA: starBlueCh,
        edgeI: ch('--yk-game-tape-blank-edge', [170, 196, 246]),
        refl: ch('--yk-game-tape-blank-refl', [110, 140, 200]),
        text: ch('--yk-game-tape-blank-text', [184, 206, 244]),
      },
    },
    fontMono: pick('--yk-font-mono', 'ui-monospace, monospace'),
    fontSans: pick('--yk-font-sans', 'system-ui, sans-serif'),
  };
}
