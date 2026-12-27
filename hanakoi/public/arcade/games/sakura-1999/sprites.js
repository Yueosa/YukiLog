/**
 * 《夜樱 1999》手绘多层次二次元风格 SVG 星灵立绘与星盘徽章库。
 * - 全套立绘与封面 `1999.webp` 呼应：月萤灵 / 冰露史莱姆 / 绯樱九尾狐 / 紫曜星骑 / 流金星穹龙；
 * - 100% 消费站内 `--yk-color-*` 设计 Token，零硬编码色值；
 * - 每次渲染自动分配唯一渐变 ID，彻底杜绝 Shadow DOM 同屏多例渲染冲突。
 */

import { html } from '../../../../shared/core/html.js';

let svgIdSeq = 0;

function nextUid(prefix) {
  svgIdSeq += 1;
  return `${prefix}-${svgIdSeq}`;
}

function sizeAttrs(size) {
  if (!size) return '';
  const n = Number(size);
  return Number.isFinite(n) && n > 0 ? String(n) : '';
}

/** Lv.1 月萤灵：冰蓝半透蝶翼萤火精灵 + 星光触须 + 亮眸 */
function renderLv1MoonFirefly(id, size, cls) {
  const s = sizeAttrs(size);
  return html`
    <svg
      class="yk-spirit-svg is-lv1 ${cls}"
      viewBox="0 0 64 64"
      ${s ? html`width="${s}" height="${s}"` : ''}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="${id}-aura" cx="50%" cy="54%" r="48%">
          <stop offset="0%" stop-color="var(--yk-color-primary-soft)" stop-opacity="0.72" />
          <stop offset="56%" stop-color="var(--yk-color-primary)" stop-opacity="0.28" />
          <stop offset="100%" stop-color="var(--yk-color-primary)" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="${id}-wing" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-white)" stop-opacity="0.92" />
          <stop offset="48%" stop-color="var(--yk-color-primary-soft)" stop-opacity="0.72" />
          <stop offset="100%" stop-color="var(--yk-color-primary)" stop-opacity="0.45" />
        </linearGradient>
        <radialGradient id="${id}-body" cx="38%" cy="30%" r="68%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="36%" stop-color="var(--yk-color-primary-soft)" />
          <stop offset="78%" stop-color="var(--yk-color-primary)" />
          <stop offset="100%" stop-color="var(--yk-color-primary-strong)" />
        </radialGradient>
        <radialGradient id="${id}-orb" cx="40%" cy="35%" r="65%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="65%" stop-color="var(--yk-color-highlight)" />
          <stop offset="100%" stop-color="var(--yk-color-primary)" />
        </radialGradient>
      </defs>

      <!-- 冰蓝星萤柔光晕 -->
      <circle cx="32" cy="35" r="28" fill="url(#${id}-aura)" />

      <!-- 左半透精灵蝶翼（上下双叶 + 脉络） -->
      <path
        d="M27 33 C17 20, 5 18, 6 29 C7 36, 17 38, 26 37 Z"
        fill="url(#${id}-wing)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.78"
        stroke-width="1.1"
      />
      <path
        d="M26 38 C16 39, 10 47, 15 52 C20 55, 26 48, 28 42 Z"
        fill="url(#${id}-wing)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.65"
        stroke-width="1"
      />
      <path d="M24 34 Q15 28 10 27" stroke="var(--yk-color-white)" stroke-opacity="0.65" stroke-width="0.9" stroke-linecap="round" />

      <!-- 右半透精灵蝶翼 -->
      <path
        d="M37 33 C47 20, 59 18, 58 29 C57 36, 47 38, 38 37 Z"
        fill="url(#${id}-wing)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.78"
        stroke-width="1.1"
      />
      <path
        d="M38 38 C48 39, 54 47, 49 52 C44 55, 38 48, 36 42 Z"
        fill="url(#${id}-wing)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.65"
        stroke-width="1"
      />
      <path d="M40 34 Q49 28 54 27" stroke="var(--yk-color-white)" stroke-opacity="0.65" stroke-width="0.9" stroke-linecap="round" />

      <!-- 俏皮星光触须与发光星珠 -->
      <path d="M27 22 Q23 12 18 11" stroke="var(--yk-color-primary-soft)" stroke-width="1.8" stroke-linecap="round" />
      <path d="M37 22 Q41 12 46 11" stroke="var(--yk-color-primary-soft)" stroke-width="1.8" stroke-linecap="round" />
      <circle cx="17.5" cy="10.5" r="3.2" fill="url(#${id}-orb)" />
      <circle cx="46.5" cy="10.5" r="3.2" fill="url(#${id}-orb)" />
      <circle cx="17.5" cy="10.5" r="1.2" fill="var(--yk-color-white)" />
      <circle cx="46.5" cy="10.5" r="1.2" fill="var(--yk-color-white)" />

      <!-- 小巧柔光尾部与躯干 -->
      <path
        d="M25 43 C24 51, 28 56, 32 57 C36 56, 40 51, 39 43 Z"
        fill="url(#${id}-body)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.55"
        stroke-width="0.9"
      />
      <ellipse cx="32" cy="52" rx="4.2" ry="3" fill="var(--yk-color-highlight)" fill-opacity="0.78" />

      <!-- 圆润萤火精灵头部 -->
      <circle
        cx="32"
        cy="33"
        r="13.2"
        fill="url(#${id}-body)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.72"
        stroke-width="1.15"
      />
      <!-- 额顶弧形高光 -->
      <ellipse cx="27.5" cy="25.2" rx="4.6" ry="2.2" transform="rotate(-18 27.5 25.2)" fill="var(--yk-color-white)" fill-opacity="0.72" />

      <!-- 二次元高光大眸 -->
      <ellipse cx="26.8" cy="34.2" rx="3.1" ry="3.7" fill="var(--yk-color-hero-bg-bottom)" />
      <ellipse cx="37.2" cy="34.2" rx="3.1" ry="3.7" fill="var(--yk-color-hero-bg-bottom)" />
      <path d="M24.8 36.2 Q26.8 37.8 28.8 36.2" stroke="var(--yk-color-primary)" stroke-width="1.3" stroke-linecap="round" />
      <path d="M35.2 36.2 Q37.2 37.8 39.2 36.2" stroke="var(--yk-color-primary)" stroke-width="1.3" stroke-linecap="round" />
      <circle cx="25.7" cy="32.7" r="1.35" fill="var(--yk-color-white)" />
      <circle cx="36.1" cy="32.7" r="1.35" fill="var(--yk-color-white)" />
      <circle cx="28.1" cy="35.6" r="0.65" fill="var(--yk-color-primary-soft)" />
      <circle cx="38.5" cy="35.6" r="0.65" fill="var(--yk-color-primary-soft)" />

      <!-- 粉嫩颊晕与柔笑 -->
      <ellipse cx="22.3" cy="37.2" rx="2.2" ry="1.2" fill="var(--yk-color-secondary)" fill-opacity="0.58" />
      <ellipse cx="41.7" cy="37.2" rx="2.2" ry="1.2" fill="var(--yk-color-secondary)" fill-opacity="0.58" />
      <path d="M30.4 38.4 Q32 39.9 33.6 38.4" stroke="var(--yk-color-hero-bg-top)" stroke-width="1.2" stroke-linecap="round" />

      <!-- 飘浮星尘四角星 -->
      <path d="M12 16 L13 18.4 L15.4 19.4 L13 20.4 L12 22.8 L11 20.4 L8.6 19.4 L11 18.4 Z" fill="var(--yk-color-white)" fill-opacity="0.88" />
      <path d="M52 46 L52.8 47.8 L54.6 48.6 L52.8 49.4 L52 51.2 L51.2 49.4 L49.4 48.6 L51.2 47.8 Z" fill="var(--yk-color-highlight)" fill-opacity="0.92" />
    </svg>
  `;
}

/** Lv.2 冰露史莱姆：透亮冰蓝菱晶史莱姆 + 体内樱花瓣 + 俏皮双眸 */
function renderLv2FrostSlime(id, size, cls) {
  const s = sizeAttrs(size);
  return html`
    <svg
      class="yk-spirit-svg is-lv2 ${cls}"
      viewBox="0 0 64 64"
      ${s ? html`width="${s}" height="${s}"` : ''}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="${id}-aura" cx="50%" cy="58%" r="48%">
          <stop offset="0%" stop-color="var(--yk-color-primary)" stop-opacity="0.55" />
          <stop offset="100%" stop-color="var(--yk-color-primary)" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="${id}-jelly" cx="38%" cy="28%" r="72%">
          <stop offset="0%" stop-color="var(--yk-color-white)" stop-opacity="0.95" />
          <stop offset="28%" stop-color="var(--yk-color-primary-soft)" stop-opacity="0.88" />
          <stop offset="72%" stop-color="var(--yk-color-primary)" stop-opacity="0.86" />
          <stop offset="100%" stop-color="var(--yk-color-primary-strong)" stop-opacity="0.96" />
        </radialGradient>
        <linearGradient id="${id}-crystal" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="55%" stop-color="var(--yk-color-primary-soft)" />
          <stop offset="100%" stop-color="var(--yk-color-primary-strong)" />
        </linearGradient>
        <linearGradient id="${id}-petal" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-secondary-soft)" />
          <stop offset="55%" stop-color="var(--yk-color-secondary)" />
          <stop offset="100%" stop-color="var(--yk-color-secondary-strong)" />
        </linearGradient>
      </defs>

      <!-- 寒晶底晕与底座微影 -->
      <ellipse cx="32" cy="40" rx="27" ry="20" fill="url(#${id}-aura)" />
      <ellipse cx="32" cy="55.5" rx="20" ry="3.8" fill="var(--yk-color-hero-bg-bottom)" fill-opacity="0.34" />

      <!-- 顶部菱晶冰冠（左中右三枚晶体） -->
      <polygon points="22,22 17,11 27,18" fill="url(#${id}-crystal)" stroke="var(--yk-color-white)" stroke-opacity="0.85" stroke-width="0.9" />
      <polygon points="42,22 47,11 37,18" fill="url(#${id}-crystal)" stroke="var(--yk-color-white)" stroke-opacity="0.85" stroke-width="0.9" />
      <polygon points="32,7 37.5,18 32,23 26.5,18" fill="url(#${id}-crystal)" stroke="var(--yk-color-white)" stroke-width="1.1" />
      <line x1="32" y1="8.5" x2="32" y2="21.5" stroke="var(--yk-color-white)" stroke-opacity="0.7" stroke-width="0.9" />

      <!-- 透亮果冻状史莱姆主体 -->
      <path
        d="M32 16 C43 16, 54 27, 55 41 C56 51, 46 56, 32 56 C18 56, 8 51, 9 41 C10 27, 21 16, 32 16 Z"
        fill="url(#${id}-jelly)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.82"
        stroke-width="1.35"
      />

      <!-- 冰晶内折棱面（折射感） -->
      <polygon points="15,43 22,28 28,45" fill="var(--yk-color-white)" fill-opacity="0.16" />
      <polygon points="49,43 43,29 36,46" fill="var(--yk-color-primary-strong)" fill-opacity="0.18" />

      <!-- 悬浮在透亮体内的绯樱花瓣（核心记忆点！） -->
      <g transform="translate(38.5 27) rotate(22)">
        <path
          d="M0 -7 C4.5 -5.5, 6 0.5, 0 6.5 C-6 0.5, -4.5 -5.5, 0 -7 Z"
          fill="url(#${id}-petal)"
          fill-opacity="0.92"
          stroke="var(--yk-color-white)"
          stroke-opacity="0.75"
          stroke-width="0.75"
        />
        <path d="M0 -7 L0 -4.2" stroke="var(--yk-color-primary-soft)" stroke-width="1.1" stroke-linecap="round" />
      </g>
      <!-- 悬浮冰露气泡 -->
      <circle cx="19.5" cy="30" r="2.2" fill="var(--yk-color-white)" fill-opacity="0.55" />
      <circle cx="46.5" cy="44" r="1.7" fill="var(--yk-color-white)" fill-opacity="0.5" />

      <!-- 果冻顶弧镜面高光与底缘反光 -->
      <path
        d="M17 31 C19.5 23.5, 25 20.5, 30 20"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.9"
        stroke-width="2.8"
        stroke-linecap="round"
      />
      <path
        d="M17 49.5 Q32 54 47 49.5"
        stroke="var(--yk-color-primary-soft)"
        stroke-opacity="0.72"
        stroke-width="1.8"
        stroke-linecap="round"
      />

      <!-- 俏皮闪亮双眸 -->
      <ellipse cx="24.2" cy="39.5" rx="3.4" ry="4" fill="var(--yk-color-hero-bg-bottom)" />
      <ellipse cx="39.8" cy="39.5" rx="3.4" ry="4" fill="var(--yk-color-hero-bg-bottom)" />
      <ellipse cx="24.2" cy="41.4" rx="2.1" ry="1.2" fill="var(--yk-color-primary)" />
      <ellipse cx="39.8" cy="41.4" rx="2.1" ry="1.2" fill="var(--yk-color-primary)" />
      <circle cx="22.9" cy="37.8" r="1.5" fill="var(--yk-color-white)" />
      <circle cx="38.5" cy="37.8" r="1.5" fill="var(--yk-color-white)" />
      <circle cx="25.6" cy="40.8" r="0.7" fill="var(--yk-color-white)" />
      <circle cx="41.2" cy="40.8" r="0.7" fill="var(--yk-color-white)" />

      <!-- 樱粉腮红与俏皮猫嘴 -->
      <ellipse cx="18.2" cy="43.5" rx="2.9" ry="1.5" fill="var(--yk-color-secondary)" fill-opacity="0.65" />
      <ellipse cx="45.8" cy="43.5" rx="2.9" ry="1.5" fill="var(--yk-color-secondary)" fill-opacity="0.65" />
      <path
        d="M28.6 43.2 Q30.3 45.4 32 43.4 Q33.7 45.4 35.4 43.2"
        stroke="var(--yk-color-hero-bg-top)"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />

      <!-- 菱晶闪光星 -->
      <path d="M53 20 L54 22.5 L56.5 23.5 L54 24.5 L53 27 L52 24.5 L49.5 23.5 L52 22.5 Z" fill="var(--yk-color-white)" />
      <circle cx="11.5" cy="22.5" r="1.4" fill="var(--yk-color-primary-soft)" />
    </svg>
  `;
}

/** Lv.3 绯樱九尾狐：樱粉蓬松多尾小狐狸 + 绯红眼眸 + 飘浮花瓣（呼应封面！） */
function renderLv3SakuraFox(id, size, cls) {
  const s = sizeAttrs(size);
  return html`
    <svg
      class="yk-spirit-svg is-lv3 ${cls}"
      viewBox="0 0 64 64"
      ${s ? html`width="${s}" height="${s}"` : ''}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="${id}-aura" cx="50%" cy="52%" r="48%">
          <stop offset="0%" stop-color="var(--yk-color-hero-accent-glow)" stop-opacity="0.62" />
          <stop offset="65%" stop-color="var(--yk-color-secondary)" stop-opacity="0.24" />
          <stop offset="100%" stop-color="var(--yk-color-secondary)" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="${id}-tail" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="var(--yk-color-secondary-strong)" />
          <stop offset="56%" stop-color="var(--yk-color-secondary)" />
          <stop offset="86%" stop-color="var(--yk-color-secondary-soft)" />
          <stop offset="100%" stop-color="var(--yk-color-white)" />
        </linearGradient>
        <radialGradient id="${id}-fur" cx="42%" cy="32%" r="70%">
          <stop offset="0%" stop-color="var(--yk-color-secondary-soft)" />
          <stop offset="48%" stop-color="var(--yk-color-secondary)" />
          <stop offset="100%" stop-color="var(--yk-color-secondary-strong)" />
        </radialGradient>
        <radialGradient id="${id}-eye" cx="50%" cy="40%" r="60%">
          <stop offset="0%" stop-color="var(--yk-color-danger)" />
          <stop offset="72%" stop-color="var(--yk-color-secondary-strong)" />
          <stop offset="100%" stop-color="var(--yk-color-hero-bg-bottom)" />
        </radialGradient>
      </defs>

      <!-- 绯樱星辉光晕 -->
      <circle cx="32" cy="34" r="28" fill="url(#${id}-aura)" />

      <!-- 蓬松九尾扇形尾羽（5 缕交错层叠，尖端乳白渐变） -->
      <path d="M29 44 C12 41, 4 30, 8 18 C13 21, 18 27, 25 38 Z" fill="url(#${id}-tail)" stroke="var(--yk-color-white)" stroke-opacity="0.55" stroke-width="0.85" />
      <path d="M28 47 C9 49, 5 39, 10 31 C16 33, 21 37, 27 42 Z" fill="url(#${id}-tail)" stroke="var(--yk-color-white)" stroke-opacity="0.55" stroke-width="0.85" />
      <path d="M35 44 C52 41, 60 30, 56 18 C51 21, 46 27, 39 38 Z" fill="url(#${id}-tail)" stroke="var(--yk-color-white)" stroke-opacity="0.55" stroke-width="0.85" />
      <path d="M36 47 C55 49, 59 39, 54 31 C48 33, 43 37, 37 42 Z" fill="url(#${id}-tail)" stroke="var(--yk-color-white)" stroke-opacity="0.55" stroke-width="0.85" />
      <path d="M30 42 C21 28, 17 16, 24 9 C29 14, 32 23, 33 37 Z" fill="url(#${id}-tail)" stroke="var(--yk-color-white)" stroke-opacity="0.6" stroke-width="0.85" />

      <!-- 坐姿小狐狸躯干与雪白蓬松胸毛 -->
      <ellipse cx="32" cy="48.5" rx="11.5" ry="8.5" fill="url(#${id}-fur)" stroke="var(--yk-color-white)" stroke-opacity="0.45" stroke-width="0.9" />
      <path
        d="M24 44 C26 52, 29 55, 32 56 C35 55, 38 52, 40 44 L36 47 L32 45 L28 47 Z"
        fill="var(--yk-color-white)"
        fill-opacity="0.94"
      />
      <!-- 小前爪 -->
      <ellipse cx="26.5" cy="54.2" rx="3.2" ry="2.2" fill="var(--yk-color-secondary-soft)" stroke="var(--yk-color-secondary-strong)" stroke-opacity="0.4" stroke-width="0.7" />
      <ellipse cx="37.5" cy="54.2" rx="3.2" ry="2.2" fill="var(--yk-color-secondary-soft)" stroke="var(--yk-color-secondary-strong)" stroke-opacity="0.4" stroke-width="0.7" />

      <!-- 灵动尖狐耳（左、右 + 柔绒耳内） -->
      <path d="M21 28 L17 12 L29 21 Z" fill="url(#${id}-fur)" stroke="var(--yk-color-white)" stroke-opacity="0.6" stroke-width="1" stroke-linejoin="round" />
      <path d="M22 25 L19.5 16 L26.5 21.5 Z" fill="var(--yk-color-white)" fill-opacity="0.88" />
      <path d="M43 28 L47 12 L35 21 Z" fill="url(#${id}-fur)" stroke="var(--yk-color-white)" stroke-opacity="0.6" stroke-width="1" stroke-linejoin="round" />
      <path d="M42 25 L44.5 16 L37.5 21.5 Z" fill="var(--yk-color-white)" fill-opacity="0.88" />

      <!-- 精致狐狸头部轮廓（带两侧颊毛） -->
      <path
        d="M32 20 C40.5 20, 46 26, 45.5 33.5 L48 35.5 L44.5 37.5 C42 42.2, 37.2 44.6, 32 44.6 C26.8 44.6, 22 42.2, 19.5 37.5 L16 35.5 L18.5 33.5 C18 26, 23.5 20, 32 20 Z"
        fill="url(#${id}-fur)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.72"
        stroke-width="1.1"
        stroke-linejoin="round"
      />
      <!-- 面颊雪白柔毛 -->
      <path d="M20.5 36.5 Q25 42.5 32 43 Q39 42.5 43.5 36.5 Q39 39.5 32 39.2 Q25 39.5 20.5 36.5 Z" fill="var(--yk-color-white)" fill-opacity="0.82" />
      <!-- 额间星樱菱印 -->
      <polygon points="32,23.5 34.1,26.8 32,30 29.9,26.8" fill="var(--yk-color-highlight)" stroke="var(--yk-color-white)" stroke-width="0.6" />

      <!-- 绯红二次元晶亮双眸 -->
      <ellipse cx="26" cy="34" rx="3.2" ry="3.7" fill="var(--yk-color-hero-bg-bottom)" />
      <ellipse cx="38" cy="34" rx="3.2" ry="3.7" fill="var(--yk-color-hero-bg-bottom)" />
      <ellipse cx="26.1" cy="34.9" rx="2.4" ry="2.4" fill="url(#${id}-eye)" />
      <ellipse cx="37.9" cy="34.9" rx="2.4" ry="2.4" fill="url(#${id}-eye)" />
      <circle cx="25" cy="32.4" r="1.3" fill="var(--yk-color-white)" />
      <circle cx="36.8" cy="32.4" r="1.3" fill="var(--yk-color-white)" />
      <circle cx="27.4" cy="35.8" r="0.65" fill="var(--yk-color-highlight)" />
      <circle cx="39.2" cy="35.8" r="0.65" fill="var(--yk-color-highlight)" />

      <!-- 小鼻与灵狐浅笑 -->
      <polygon points="32,37.8 30.8,36.6 33.2,36.6" fill="var(--yk-color-secondary-strong)" />
      <path d="M29.6 39.4 Q31 40.8 32 39.2 Q33 40.8 34.4 39.4" stroke="var(--yk-color-hero-bg-top)" stroke-width="1.15" stroke-linecap="round" />

      <!-- 环绕飘浮樱花瓣 -->
      <path d="M11 10 C13.8 9.2, 15.6 11.4, 14 14.2 C11.4 13.8, 10 12, 11 10 Z" fill="var(--yk-color-hero-accent-glow)" />
      <path d="M54 47 C56.8 46.5, 58.2 48.6, 56.5 51.2 C54 50.8, 52.8 49, 54 47 Z" fill="var(--yk-color-secondary-soft)" />
      <path d="M51 9 L51.9 11.1 L54 12 L51.9 12.9 L51 15 L50.1 12.9 L48 12 L50.1 11.1 Z" fill="var(--yk-color-highlight)" />
    </svg>
  `;
}

/** Lv.4 紫曜星骑：靛紫新月角幽灵骑士 + 悬浮星环 + 凌厉星眸 */
function renderLv4AstralKnight(id, size, cls) {
  const s = sizeAttrs(size);
  return html`
    <svg
      class="yk-spirit-svg is-lv4 ${cls}"
      viewBox="0 0 64 64"
      ${s ? html`width="${s}" height="${s}"` : ''}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="${id}-aura" cx="50%" cy="50%" r="48%">
          <stop offset="0%" stop-color="var(--yk-color-accent)" stop-opacity="0.62" />
          <stop offset="68%" stop-color="var(--yk-color-accent-strong)" stop-opacity="0.22" />
          <stop offset="100%" stop-color="var(--yk-color-accent)" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="${id}-cloak" x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-accent)" />
          <stop offset="52%" stop-color="var(--yk-color-accent-strong)" />
          <stop offset="100%" stop-color="var(--yk-color-hero-bg-top)" />
        </linearGradient>
        <linearGradient id="${id}-helm" x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-accent-soft)" />
          <stop offset="42%" stop-color="var(--yk-color-accent)" />
          <stop offset="100%" stop-color="var(--yk-color-accent-strong)" />
        </linearGradient>
        <linearGradient id="${id}-ring" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-primary-soft)" />
          <stop offset="50%" stop-color="var(--yk-color-highlight)" />
          <stop offset="100%" stop-color="var(--yk-color-secondary)" />
        </linearGradient>
      </defs>

      <!-- 靛紫星曜领域光晕 -->
      <circle cx="32" cy="33" r="28" fill="url(#${id}-aura)" />

      <!-- 悬浮星环（后半弧） -->
      <path
        d="M8 42 C10 31, 54 19, 56 29"
        stroke="url(#${id}-ring)"
        stroke-opacity="0.72"
        stroke-width="2.2"
        stroke-linecap="round"
      />

      <!-- 飘逸星曜披风与幽灵下摆 -->
      <path
        d="M17 37 C14 45, 13 53, 18 57 L24 52 L28 58 L32 53 L36 58 L40 52 L46 57 C51 53, 50 45, 47 37 Z"
        fill="url(#${id}-cloak)"
        stroke="var(--yk-color-accent-soft)"
        stroke-opacity="0.58"
        stroke-width="1.05"
        stroke-linejoin="round"
      />
      <!-- 披风星光内衬 -->
      <path
        d="M23 41 L32 51 L41 41"
        stroke="var(--yk-color-accent-soft)"
        stroke-opacity="0.45"
        stroke-width="1.2"
        stroke-linecap="round"
      />

      <!-- 护肩星甲 -->
      <path d="M14 39 C15 33, 21 31, 25 34 L22 41 Z" fill="url(#${id}-helm)" stroke="var(--yk-color-white)" stroke-opacity="0.65" stroke-width="0.9" />
      <path d="M50 39 C49 33, 43 31, 39 34 L42 41 Z" fill="url(#${id}-helm)" stroke="var(--yk-color-white)" stroke-opacity="0.65" stroke-width="0.9" />

      <!-- 新月双角（向星穹弯曲） -->
      <path
        d="M22 23 C14 18, 12 9, 20 5 C17 11, 20 16, 26 19 Z"
        fill="url(#${id}-helm)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.82"
        stroke-width="1"
        stroke-linejoin="round"
      />
      <path
        d="M42 23 C50 18, 52 9, 44 5 C47 11, 44 16, 38 19 Z"
        fill="url(#${id}-helm)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.82"
        stroke-width="1"
        stroke-linejoin="round"
      />

      <!-- 星骑头盔 -->
      <path
        d="M32 14 C40 14, 45 20, 44.5 28.5 C44 35.2, 38.5 39.5, 32 41 C25.5 39.5, 20 35.2, 19.5 28.5 C19 20, 24 14, 32 14 Z"
        fill="url(#${id}-helm)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.76"
        stroke-width="1.15"
      />
      <!-- 额顶新月菱徽 -->
      <polygon points="32,16.5 34.6,20.8 32,24.2 29.4,20.8" fill="var(--yk-color-highlight)" stroke="var(--yk-color-white)" stroke-width="0.7" />

      <!-- 暗夜面甲与双道发光星瞳 -->
      <path
        d="M22.2 28.2 Q32 25.4 41.8 28.2 C41 33.4, 37.2 36.2, 32 37.2 C26.8 36.2, 23 33.4, 22.2 28.2 Z"
        fill="var(--yk-color-hero-bg-bottom)"
        stroke="var(--yk-color-accent-soft)"
        stroke-opacity="0.55"
        stroke-width="0.8"
      />
      <path d="M24.8 30.8 L29.6 32.1 L25.6 33.4 Z" fill="var(--yk-color-highlight)" />
      <path d="M39.2 30.8 L34.4 32.1 L38.4 33.4 Z" fill="var(--yk-color-highlight)" />
      <circle cx="27.2" cy="32" r="0.95" fill="var(--yk-color-white)" />
      <circle cx="36.8" cy="32" r="0.95" fill="var(--yk-color-white)" />

      <!-- 胸前悬浮星核 -->
      <polygon points="32,41.5 35.5,45.5 32,49.5 28.5,45.5" fill="var(--yk-color-primary-soft)" stroke="var(--yk-color-white)" stroke-width="0.9" />
      <polygon points="32,43.4 33.8,45.5 32,47.6 30.2,45.5" fill="var(--yk-color-white)" />

      <!-- 悬浮星环（前半弧交叉掠过身前） -->
      <path
        d="M56 29 C57 38, 12 52, 8 42"
        stroke="url(#${id}-ring)"
        stroke-width="2.4"
        stroke-linecap="round"
      />
      <!-- 环上运行的亮星节点 -->
      <path d="M51 34.5 L52.3 37.3 L55.1 38.6 L52.3 39.9 L51 42.7 L49.7 39.9 L46.9 38.6 L49.7 37.3 Z" fill="var(--yk-color-white)" />
      <circle cx="12" cy="43.5" r="2.2" fill="var(--yk-color-primary-soft)" />
    </svg>
  `;
}

/** Lv.5 流金星穹龙：流金加冕星光飞龙 + 展开光翼 + 额间菱晶（呼应封面！） */
function renderLv5CelestialDragon(id, size, cls) {
  const s = sizeAttrs(size);
  return html`
    <svg
      class="yk-spirit-svg is-lv5 ${cls}"
      viewBox="0 0 64 64"
      ${s ? html`width="${s}" height="${s}"` : ''}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="${id}-aura" cx="50%" cy="48%" r="50%">
          <stop offset="0%" stop-color="var(--yk-color-highlight)" stop-opacity="0.72" />
          <stop offset="56%" stop-color="var(--yk-color-warn)" stop-opacity="0.28" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="${id}-wing" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="35%" stop-color="var(--yk-color-highlight)" />
          <stop offset="82%" stop-color="var(--yk-color-warn-soft)" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" />
        </linearGradient>
        <linearGradient id="${id}-gold" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-highlight)" />
          <stop offset="52%" stop-color="var(--yk-color-warn-soft)" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" />
        </linearGradient>
        <linearGradient id="${id}-crown" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="45%" stop-color="var(--yk-color-highlight)" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" />
        </linearGradient>
      </defs>

      <!-- 流金星穹圣辉 -->
      <circle cx="32" cy="33" r="29" fill="url(#${id}-aura)" />

      <!-- 展开的星光龙翼（左翼 + 右翼 + 光脉） -->
      <path
        d="M27 36 C17 26, 10 15, 4 17 C6 25, 8 33, 12 39 C10 41, 12 45, 17 44 C20 42, 24 41, 27 42 Z"
        fill="url(#${id}-wing)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.88"
        stroke-width="1.1"
        stroke-linejoin="round"
      />
      <path d="M25 36 L9 22 M24 38 L12 31 M25 40 L16 39" stroke="var(--yk-color-warn)" stroke-opacity="0.45" stroke-width="0.95" stroke-linecap="round" />

      <path
        d="M37 36 C47 26, 54 15, 60 17 C58 25, 56 33, 52 39 C54 41, 52 45, 47 44 C44 42, 40 41, 37 42 Z"
        fill="url(#${id}-wing)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.88"
        stroke-width="1.1"
        stroke-linejoin="round"
      />
      <path d="M39 36 L55 22 M40 38 L52 31 M39 40 L48 39" stroke="var(--yk-color-warn)" stroke-opacity="0.45" stroke-width="0.95" stroke-linecap="round" />

      <!-- 悬浮流金三尖王冠（居中加冕，呼应封面） -->
      <path
        d="M25.5 13 L26.5 6.8 L29.6 10.2 L32 4.8 L34.4 10.2 L37.5 6.8 L38.5 13 Z"
        fill="url(#${id}-crown)"
        stroke="var(--yk-color-warn)"
        stroke-opacity="0.72"
        stroke-width="0.9"
        stroke-linejoin="round"
      />
      <circle cx="32" cy="9.9" r="1.25" fill="var(--yk-color-white)" />

      <!-- 龙身与卷曲星芒龙尾 -->
      <path
        d="M38 51 C46 53, 54 50, 56 44 C53 48, 47 48, 42 46"
        stroke="url(#${id}-gold)"
        stroke-width="3.6"
        stroke-linecap="round"
      />
      <polygon points="56.5,43.5 60,42 57.5,46.5 54,45.5" fill="var(--yk-color-highlight)" />
      <path
        d="M26 37 C23 44, 24 54, 32 56.5 C40 54, 41 44, 38 37 Z"
        fill="url(#${id}-gold)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.78"
        stroke-width="1.1"
      />
      <!-- 胸腹流金鳞纹 -->
      <path d="M29 42 Q32 44 35 42 M28.5 46.5 Q32 48.5 35.5 46.5 M29.5 51 Q32 52.8 34.5 51" stroke="var(--yk-color-white)" stroke-opacity="0.82" stroke-width="1.15" stroke-linecap="round" />

      <!-- 优雅双曲龙角 -->
      <path d="M25 22 C20 18, 18 12, 21 9 C22 14, 24 17, 28 20 Z" fill="url(#${id}-crown)" stroke="var(--yk-color-warn)" stroke-opacity="0.55" stroke-width="0.85" />
      <path d="M39 22 C44 18, 46 12, 43 9 C42 14, 40 17, 36 20 Z" fill="url(#${id}-crown)" stroke="var(--yk-color-warn)" stroke-opacity="0.55" stroke-width="0.85" />

      <!-- 威仪神圣龙首 -->
      <path
        d="M32 17.5 C38.5 17.5, 43 22.5, 42.5 29 C42 34.5, 37.5 39, 32 40.5 C26.5 39, 22 34.5, 21.5 29 C21 22.5, 25.5 17.5, 32 17.5 Z"
        fill="url(#${id}-gold)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.88"
        stroke-width="1.2"
      />
      <!-- 额间星光菱晶（封面灵魂细节！） -->
      <polygon points="32,19.8 34.8,24.2 32,28.4 29.2,24.2" fill="var(--yk-color-white)" stroke="var(--yk-color-primary)" stroke-width="0.9" />
      <polygon points="32,21.5 33.4,24.2 32,26.6 30.6,24.2" fill="var(--yk-color-primary-soft)" />

      <!-- 金曜龙眸与高光 -->
      <ellipse cx="26.5" cy="30.8" rx="2.9" ry="3.3" fill="var(--yk-color-hero-bg-bottom)" />
      <ellipse cx="37.5" cy="30.8" rx="2.9" ry="3.3" fill="var(--yk-color-hero-bg-bottom)" />
      <ellipse cx="26.6" cy="31.5" rx="1.8" ry="2" fill="var(--yk-color-warn)" />
      <ellipse cx="37.4" cy="31.5" rx="1.8" ry="2" fill="var(--yk-color-warn)" />
      <circle cx="25.6" cy="29.6" r="1.15" fill="var(--yk-color-white)" />
      <circle cx="36.4" cy="29.6" r="1.15" fill="var(--yk-color-white)" />

      <!-- 柔和龙吻弧线 -->
      <path d="M29.4 36.2 Q32 37.8 34.6 36.2" stroke="var(--yk-color-warn)" stroke-width="1.2" stroke-linecap="round" />

      <!-- 环绕流金星芒 -->
      <path d="M10 49 L11.1 51.6 L13.7 52.7 L11.1 53.8 L10 56.4 L8.9 53.8 L6.3 52.7 L8.9 51.6 Z" fill="var(--yk-color-highlight)" />
      <path d="M51 11 L51.9 13 L53.9 13.9 L51.9 14.8 L51 16.8 L50.1 14.8 L48.1 13.9 L50.1 13 Z" fill="var(--yk-color-white)" />
    </svg>
  `;
}

/** 按星灵阶级 1–5 渲染高质量二次元多层次 SVG 立绘。 */
export function renderSpiritSvg(level, { size = 0, className = '' } = {}) {
  const lv = Number(level);
  const id = nextUid(`sp${lv}`);
  switch (lv) {
    case 1:
      return renderLv1MoonFirefly(id, size, className);
    case 2:
      return renderLv2FrostSlime(id, size, className);
    case 3:
      return renderLv3SakuraFox(id, size, className);
    case 4:
      return renderLv4AstralKnight(id, size, className);
    case 5:
      return renderLv5CelestialDragon(id, size, className);
    default:
      return html``;
  }
}

/** 渲染晶莹星盾心形徽章（满盾发光 / 碎盾镂空）。 */
export function renderShieldHeartSvg({ filled = true, size = 20, className = '' } = {}) {
  const id = nextUid('sh');
  const s = sizeAttrs(size);
  if (!filled) {
    return html`
      <svg
        class="yk-shield-svg is-empty ${className}"
        viewBox="0 0 28 28"
        ${s ? html`width="${s}" height="${s}"` : ''}
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M14 24.2 C14 24.2, 4 17.8, 4 10.4 C4 6.7, 6.9 4.2, 10.1 4.2 C12 4.2, 13.3 5.2, 14 6.5 C14.7 5.2, 16 4.2, 17.9 4.2 C21.1 4.2, 24 6.7, 24 10.4 C24 17.8, 14 24.2, 14 24.2 Z"
          fill="var(--yk-color-surface-muted)"
          stroke="var(--yk-color-border-strong)"
          stroke-width="1.5"
          stroke-linejoin="round"
        />
        <path
          d="M14 7.5 L12.4 12.2 L15.4 14.5 L13.4 19.6"
          stroke="var(--yk-color-ink-faint)"
          stroke-width="1.35"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    `;
  }

  return html`
    <svg
      class="yk-shield-svg is-filled ${className}"
      viewBox="0 0 28 28"
      ${s ? html`width="${s}" height="${s}"` : ''}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="${id}-heart" x1="15%" y1="10%" x2="85%" y2="95%">
          <stop offset="0%" stop-color="var(--yk-color-hero-accent-glow)" />
          <stop offset="48%" stop-color="var(--yk-color-secondary-strong)" />
          <stop offset="100%" stop-color="var(--yk-color-primary-strong)" />
        </linearGradient>
      </defs>
      <path
        d="M14 24.2 C14 24.2, 4 17.8, 4 10.4 C4 6.7, 6.9 4.2, 10.1 4.2 C12 4.2, 13.3 5.2, 14 6.5 C14.7 5.2, 16 4.2, 17.9 4.2 C21.1 4.2, 24 6.7, 24 10.4 C24 17.8, 14 24.2, 14 24.2 Z"
        fill="url(#${id}-heart)"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.72"
        stroke-width="1.2"
        stroke-linejoin="round"
      />
      <path
        d="M8 10.4 C8 8.3, 9.5 7, 11.2 7"
        stroke="var(--yk-color-white)"
        stroke-opacity="0.88"
        stroke-width="1.65"
        stroke-linecap="round"
      />
      <path
        d="M14 11.4 L14.9 13.4 L16.9 14.3 L14.9 15.2 L14 17.2 L13.1 15.2 L11.1 14.3 L13.1 13.4 Z"
        fill="var(--yk-color-highlight)"
        fill-opacity="0.95"
      />
    </svg>
  `;
}

/** 渲染浑天星盘徽章（呼应 1999.webp 的鎏金星盘浑仪）。 */
export function renderAstrolabeBadgeSvg({ size = 28, className = '' } = {}) {
  const id = nextUid('ast');
  const s = sizeAttrs(size);
  return html`
    <svg
      class="yk-astrolabe-svg ${className}"
      viewBox="0 0 40 40"
      ${s ? html`width="${s}" height="${s}"` : ''}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="${id}-rim" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-primary-strong)" />
          <stop offset="50%" stop-color="var(--yk-color-secondary-strong)" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" />
        </linearGradient>
        <radialGradient id="${id}-core" cx="45%" cy="40%" r="60%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="55%" stop-color="var(--yk-color-highlight)" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" />
        </radialGradient>
      </defs>

      <circle cx="20" cy="20" r="16.5" stroke="url(#${id}-rim)" stroke-width="1.7" />
      <circle cx="20" cy="20" r="12.5" stroke="var(--yk-color-primary)" stroke-opacity="0.55" stroke-width="1" stroke-dasharray="2.5 2.5" />
      <ellipse cx="20" cy="20" rx="16" ry="6.2" transform="rotate(-26 20 20)" stroke="var(--yk-color-warn)" stroke-opacity="0.72" stroke-width="1.2" />
      <path
        d="M20 6 L22.2 17.8 L34 20 L22.2 22.2 L20 34 L17.8 22.2 L6 20 L17.8 17.8 Z"
        fill="url(#${id}-core)"
        stroke="var(--yk-color-warn)"
        stroke-opacity="0.45"
        stroke-width="0.7"
      />
      <circle cx="20" cy="20" r="2.8" fill="var(--yk-color-white)" />
    </svg>
  `;
}
