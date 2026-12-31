/**
 * 《夜樱 1999 · 星夜尖塔》纯原生多层次 SVG 美术库（零外部依赖、100% --yk-color-* Token）：
 * - 9 种星夜敌影立绘（月萤灵 / 冰露史莱姆 / 绯樱火灵 / 绯樱九尾狐 / 星镜石偶 / 紫曜星骑 / 蚀月星巫 / 苍穹禁卫 / 永夜星龙 Boss）；
 * - 10 件星灵遗物徽章、28 张卡牌纹章、夜樱篝火插画。
 */

import { html } from '../../../../shared/core/html.js';

let svgSeq = 0;
function uid(prefix) {
  svgSeq += 1;
  return `${prefix}-${svgSeq}`;
}

function sizeAttr(size) {
  const n = Number(size);
  return Number.isFinite(n) && n > 0 ? String(n) : '';
}

function renderMoonFirefly(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg ${cls}" viewBox="0 0 64 64" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="${id}-a" cx="50%" cy="54%" r="48%">
          <stop offset="0%" stop-color="var(--yk-color-primary-soft)" stop-opacity="0.7" />
          <stop offset="100%" stop-color="var(--yk-color-primary)" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="${id}-b" cx="38%" cy="30%" r="68%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="45%" stop-color="var(--yk-color-primary-soft)" />
          <stop offset="100%" stop-color="var(--yk-color-primary-strong)" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="34" r="28" fill="url(#${id}-a)" />
      <path d="M27 33 C16 20, 5 18, 6 29 C7 36, 17 38, 26 37 Z" fill="var(--yk-color-primary-soft)" fill-opacity="0.78" stroke="var(--yk-color-white)" stroke-width="1" />
      <path d="M37 33 C48 20, 59 18, 58 29 C57 36, 47 38, 38 37 Z" fill="var(--yk-color-primary-soft)" fill-opacity="0.78" stroke="var(--yk-color-white)" stroke-width="1" />
      <path d="M27 22 Q22 12 17 11 M37 22 Q42 12 47 11" stroke="var(--yk-color-primary-soft)" stroke-width="1.8" stroke-linecap="round" />
      <circle cx="17" cy="11" r="3" fill="var(--yk-color-highlight)" />
      <circle cx="47" cy="11" r="3" fill="var(--yk-color-highlight)" />
      <path d="M25 43 C24 51, 28 56, 32 57 C36 56, 40 51, 39 43 Z" fill="url(#${id}-b)" />
      <ellipse cx="32" cy="52" rx="4" ry="3" fill="var(--yk-color-highlight)" />
      <circle cx="32" cy="33" r="13" fill="url(#${id}-b)" stroke="var(--yk-color-white)" stroke-width="1.1" />
      <ellipse cx="27" cy="34" rx="2.9" ry="3.5" fill="var(--yk-color-night-bottom)" />
      <ellipse cx="37" cy="34" rx="2.9" ry="3.5" fill="var(--yk-color-night-bottom)" />
      <circle cx="26" cy="32.5" r="1.3" fill="var(--yk-color-white)" />
      <circle cx="36" cy="32.5" r="1.3" fill="var(--yk-color-white)" />
      <path d="M30 38.5 Q32 40 34 38.5" stroke="var(--yk-color-night-top)" stroke-width="1.2" stroke-linecap="round" />
    </svg>
  `;
}

function renderFrostSlime(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg ${cls}" viewBox="0 0 64 64" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="${id}-j" cx="38%" cy="28%" r="72%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="35%" stop-color="var(--yk-color-primary-soft)" />
          <stop offset="100%" stop-color="var(--yk-color-primary-strong)" />
        </radialGradient>
      </defs>
      <ellipse cx="32" cy="55" rx="20" ry="4" fill="var(--yk-color-night-bottom)" fill-opacity="0.4" />
      <polygon points="22,22 17,11 27,18" fill="var(--yk-color-primary-soft)" stroke="var(--yk-color-white)" stroke-width="0.9" />
      <polygon points="42,22 47,11 37,18" fill="var(--yk-color-primary-soft)" stroke="var(--yk-color-white)" stroke-width="0.9" />
      <polygon points="32,7 37.5,18 32,23 26.5,18" fill="var(--yk-color-white)" stroke="var(--yk-color-primary)" stroke-width="1" />
      <path d="M32 16 C43 16, 54 27, 55 41 C56 51, 46 56, 32 56 C18 56, 8 51, 9 41 C10 27, 21 16, 32 16 Z" fill="url(#${id}-j)" stroke="var(--yk-color-white)" stroke-width="1.3" />
      <path d="M17 31 C20 23, 25 20, 30 20" stroke="var(--yk-color-white)" stroke-width="2.6" stroke-linecap="round" />
      <ellipse cx="24" cy="39.5" rx="3.2" ry="3.8" fill="var(--yk-color-night-bottom)" />
      <ellipse cx="40" cy="39.5" rx="3.2" ry="3.8" fill="var(--yk-color-night-bottom)" />
      <circle cx="23" cy="38" r="1.4" fill="var(--yk-color-white)" />
      <circle cx="39" cy="38" r="1.4" fill="var(--yk-color-white)" />
      <ellipse cx="18" cy="43.5" rx="2.6" ry="1.4" fill="var(--yk-color-secondary)" fill-opacity="0.7" />
      <ellipse cx="46" cy="43.5" rx="2.6" ry="1.4" fill="var(--yk-color-secondary)" fill-opacity="0.7" />
      <path d="M28.5 43.2 Q30.3 45.4 32 43.4 Q33.7 45.4 35.5 43.2" stroke="var(--yk-color-night-top)" stroke-width="1.4" stroke-linecap="round" />
    </svg>
  `;
}

function renderPetalWisp(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg ${cls}" viewBox="0 0 64 64" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="${id}-f" cx="45%" cy="40%" r="60%">
          <stop offset="0%" stop-color="var(--yk-color-highlight)" />
          <stop offset="50%" stop-color="var(--yk-color-secondary)" />
          <stop offset="100%" stop-color="var(--yk-color-danger)" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="36" r="24" fill="var(--yk-color-secondary)" fill-opacity="0.22" />
      <path d="M32 8 C42 18, 49 27, 47 40 C46 50, 39 56, 32 56 C25 56, 18 50, 17 40 C15 27, 22 18, 32 8 Z" fill="url(#${id}-f)" stroke="var(--yk-color-white)" stroke-width="1.2" />
      <path d="M32 18 C38 25, 41 32, 39 42 C38 48, 35 51, 32 51 C29 51, 26 48, 25 42 C23 32, 26 25, 32 18 Z" fill="var(--yk-color-highlight)" fill-opacity="0.55" />
      <ellipse cx="26.5" cy="37" rx="2.6" ry="3.4" fill="var(--yk-color-night-bottom)" />
      <ellipse cx="37.5" cy="37" rx="2.6" ry="3.4" fill="var(--yk-color-night-bottom)" />
      <circle cx="25.8" cy="35.6" r="1.1" fill="var(--yk-color-white)" />
      <circle cx="36.8" cy="35.6" r="1.1" fill="var(--yk-color-white)" />
      <path d="M12 24 C15 22, 17 25, 15 28 C12 27, 11 26, 12 24 Z" fill="var(--yk-color-secondary-soft)" />
      <path d="M51 20 C54 18, 56 21, 54 24 C51 23, 50 22, 51 20 Z" fill="var(--yk-color-highlight)" />
    </svg>
  `;
}

function renderSakuraFox(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg ${cls}" viewBox="0 0 64 64" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="${id}-t" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="var(--yk-color-secondary-strong)" />
          <stop offset="65%" stop-color="var(--yk-color-secondary)" />
          <stop offset="100%" stop-color="var(--yk-color-white)" />
        </linearGradient>
        <radialGradient id="${id}-f" cx="42%" cy="32%" r="70%">
          <stop offset="0%" stop-color="var(--yk-color-secondary-soft)" />
          <stop offset="52%" stop-color="var(--yk-color-secondary)" />
          <stop offset="100%" stop-color="var(--yk-color-secondary-strong)" />
        </radialGradient>
      </defs>
      <path d="M29 44 C12 41, 4 30, 8 18 C13 21, 18 27, 25 38 Z" fill="url(#${id}-t)" stroke="var(--yk-color-white)" stroke-opacity="0.55" stroke-width="0.9" />
      <path d="M35 44 C52 41, 60 30, 56 18 C51 21, 46 27, 39 38 Z" fill="url(#${id}-t)" stroke="var(--yk-color-white)" stroke-opacity="0.55" stroke-width="0.9" />
      <path d="M30 42 C21 28, 17 16, 24 9 C29 14, 32 23, 33 37 Z" fill="url(#${id}-t)" stroke="var(--yk-color-white)" stroke-opacity="0.6" stroke-width="0.9" />
      <ellipse cx="32" cy="48.5" rx="11.5" ry="8.5" fill="url(#${id}-f)" />
      <path d="M24 44 C26 52, 29 55, 32 56 C35 55, 38 52, 40 44 L36 47 L32 45 L28 47 Z" fill="var(--yk-color-white)" />
      <path d="M21 28 L17 12 L29 21 Z M43 28 L47 12 L35 21 Z" fill="url(#${id}-f)" stroke="var(--yk-color-white)" stroke-width="1" />
      <path d="M32 20 C40.5 20, 46 26, 45.5 33.5 L48 35.5 L44.5 37.5 C42 42.2, 37.2 44.6, 32 44.6 C26.8 44.6, 22 42.2, 19.5 37.5 L16 35.5 L18.5 33.5 C18 26, 23.5 20, 32 20 Z" fill="url(#${id}-f)" stroke="var(--yk-color-white)" stroke-width="1.1" />
      <polygon points="32,23.5 34.1,26.8 32,30 29.9,26.8" fill="var(--yk-color-highlight)" />
      <ellipse cx="26" cy="34" rx="3" ry="3.5" fill="var(--yk-color-danger)" stroke="var(--yk-color-night-bottom)" stroke-width="1" />
      <ellipse cx="38" cy="34" rx="3" ry="3.5" fill="var(--yk-color-danger)" stroke="var(--yk-color-night-bottom)" stroke-width="1" />
      <circle cx="25" cy="32.6" r="1.2" fill="var(--yk-color-white)" />
      <circle cx="37" cy="32.6" r="1.2" fill="var(--yk-color-white)" />
      <path d="M29.6 39.4 Q31 40.8 32 39.2 Q33 40.8 34.4 39.4" stroke="var(--yk-color-night-top)" stroke-width="1.2" stroke-linecap="round" />
    </svg>
  `;
}

function renderMirrorGolem(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg ${cls}" viewBox="0 0 64 64" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="${id}-g" x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-primary-soft)" />
          <stop offset="50%" stop-color="var(--yk-color-primary-strong)" />
          <stop offset="100%" stop-color="var(--yk-color-night-top)" />
        </linearGradient>
      </defs>
      <polygon points="32,6 52,18 56,42 32,58 8,42 12,18" fill="url(#${id}-g)" stroke="var(--yk-color-white)" stroke-width="1.4" />
      <polygon points="32,12 46,21 48,39 32,51 16,39 18,21" fill="var(--yk-color-night-bottom)" fill-opacity="0.45" stroke="var(--yk-color-primary)" stroke-width="1" />
      <polygon points="32,20 40,32 32,44 24,32" fill="var(--yk-color-highlight)" stroke="var(--yk-color-white)" stroke-width="1.1" />
      <circle cx="32" cy="32" r="3.6" fill="var(--yk-color-white)" />
      <path d="M10 16 L4 11 M54 16 L60 11 M10 46 L4 51 M54 46 L60 51" stroke="var(--yk-color-primary-soft)" stroke-width="2" stroke-linecap="round" />
    </svg>
  `;
}

function renderAstralKnight(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg ${cls}" viewBox="0 0 64 64" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="${id}-c" x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-accent)" />
          <stop offset="100%" stop-color="var(--yk-color-night-top)" />
        </linearGradient>
        <linearGradient id="${id}-h" x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-accent-soft)" />
          <stop offset="50%" stop-color="var(--yk-color-accent)" />
          <stop offset="100%" stop-color="var(--yk-color-accent-strong)" />
        </linearGradient>
      </defs>
      <path d="M8 42 C10 31, 54 19, 56 29" stroke="var(--yk-color-highlight)" stroke-opacity="0.7" stroke-width="2.2" stroke-linecap="round" />
      <path d="M17 37 C14 45, 13 53, 18 57 L24 52 L28 58 L32 53 L36 58 L40 52 L46 57 C51 53, 50 45, 47 37 Z" fill="url(#${id}-c)" stroke="var(--yk-color-accent-soft)" stroke-width="1" />
      <path d="M22 23 C14 18, 12 9, 20 5 C17 11, 20 16, 26 19 Z M42 23 C50 18, 52 9, 44 5 C47 11, 44 16, 38 19 Z" fill="url(#${id}-h)" stroke="var(--yk-color-white)" stroke-width="1" />
      <path d="M32 14 C40 14, 45 20, 44.5 28.5 C44 35.2, 38.5 39.5, 32 41 C25.5 39.5, 20 35.2, 19.5 28.5 C19 20, 24 14, 32 14 Z" fill="url(#${id}-h)" stroke="var(--yk-color-white)" stroke-width="1.2" />
      <path d="M22 28 Q32 25.4 42 28 C41 33.4, 37 36, 32 37 C27 36, 23 33.4, 22 28 Z" fill="var(--yk-color-night-bottom)" />
      <path d="M24.8 30.8 L29.6 32.1 L25.6 33.4 Z M39.2 30.8 L34.4 32.1 L38.4 33.4 Z" fill="var(--yk-color-highlight)" />
      <path d="M56 29 C57 38, 12 52, 8 42" stroke="var(--yk-color-secondary)" stroke-width="2.4" stroke-linecap="round" />
    </svg>
  `;
}

function renderEclipseWitch(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg ${cls}" viewBox="0 0 64 64" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="${id}-w" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-secondary)" />
          <stop offset="50%" stop-color="var(--yk-color-accent)" />
          <stop offset="100%" stop-color="var(--yk-color-night-bottom)" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="34" r="24" fill="var(--yk-color-accent)" fill-opacity="0.2" />
      <path d="M12 27 L32 6 L52 27 Q32 31 12 27 Z" fill="url(#${id}-w)" stroke="var(--yk-color-highlight)" stroke-width="1.2" />
      <path d="M18 40 C16 49, 20 56, 32 58 C44 56, 48 49, 46 40 L32 34 Z" fill="url(#${id}-w)" stroke="var(--yk-color-white)" stroke-opacity="0.5" stroke-width="1" />
      <circle cx="32" cy="33" r="10.5" fill="var(--yk-color-night-bottom)" stroke="var(--yk-color-secondary)" stroke-width="1.2" />
      <circle cx="28" cy="33" r="2.2" fill="var(--yk-color-highlight)" />
      <circle cx="36" cy="33" r="2.2" fill="var(--yk-color-highlight)" />
      <path d="M49 38 A6 6 0 1 1 55 44 A4.5 4.5 0 1 0 49 38 Z" fill="var(--yk-color-highlight)" />
    </svg>
  `;
}

function renderStarSentinel(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg ${cls}" viewBox="0 0 64 64" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="${id}-s" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-highlight)" />
          <stop offset="50%" stop-color="var(--yk-color-primary)" />
          <stop offset="100%" stop-color="var(--yk-color-accent-strong)" />
        </linearGradient>
      </defs>
      <path d="M32 6 L54 16 V34 C54 46, 44 54, 32 59 C20 54, 10 46, 10 34 V16 Z" fill="url(#${id}-s)" stroke="var(--yk-color-white)" stroke-width="1.4" />
      <path d="M32 13 L47 20 V33 C47 42, 40 48, 32 52 C24 48, 17 42, 17 33 V20 Z" fill="var(--yk-color-night-bottom)" stroke="var(--yk-color-highlight)" stroke-width="1.1" />
      <path d="M24 29 L32 23 L40 29 L32 41 Z" fill="var(--yk-color-secondary)" stroke="var(--yk-color-white)" stroke-width="1" />
      <circle cx="32" cy="30" r="2.6" fill="var(--yk-color-highlight)" />
    </svg>
  `;
}

function renderEternalStarDragon(id, s, cls) {
  return html`
    <svg class="yk-enemy-svg is-boss ${cls}" viewBox="0 0 72 72" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="${id}-a" cx="50%" cy="48%" r="50%">
          <stop offset="0%" stop-color="var(--yk-color-highlight)" stop-opacity="0.72" />
          <stop offset="55%" stop-color="var(--yk-color-warn)" stop-opacity="0.28" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="${id}-w" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-white)" />
          <stop offset="35%" stop-color="var(--yk-color-highlight)" />
          <stop offset="80%" stop-color="var(--yk-color-secondary)" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" />
        </linearGradient>
        <linearGradient id="${id}-g" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-highlight)" />
          <stop offset="52%" stop-color="var(--yk-color-warn-soft)" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" />
        </linearGradient>
      </defs>
      <circle cx="36" cy="36" r="33" fill="url(#${id}-a)" />
      <path d="M30 40 C18 28, 10 15, 4 18 C6 28, 9 37, 13 44 C11 47, 14 51, 19 49 C23 47, 27 46, 30 47 Z" fill="url(#${id}-w)" stroke="var(--yk-color-white)" stroke-width="1.2" />
      <path d="M42 40 C54 28, 62 15, 68 18 C66 28, 63 37, 59 44 C61 47, 58 51, 53 49 C49 47, 45 46, 42 47 Z" fill="url(#${id}-w)" stroke="var(--yk-color-white)" stroke-width="1.2" />
      <path d="M28 15 L29.5 8 L33 12 L36 5.5 L39 12 L42.5 8 L44 15 Z" fill="var(--yk-color-highlight)" stroke="var(--yk-color-warn)" stroke-width="1" />
      <path d="M29 41 C26 49, 27 60, 36 63 C45 60, 46 49, 43 41 Z" fill="url(#${id}-g)" stroke="var(--yk-color-white)" stroke-width="1.2" />
      <path d="M28 24 C22 20, 20 13, 24 10 C25 16, 27 19, 31 22 Z M44 24 C50 20, 52 13, 48 10 C47 16, 45 19, 41 22 Z" fill="var(--yk-color-highlight)" stroke="var(--yk-color-warn)" stroke-width="0.9" />
      <path d="M36 19 C43.5 19, 48.5 24.5, 48 32 C47.5 38.5, 42.5 43.5, 36 45 C29.5 43.5, 24.5 38.5, 24 32 C23.5 24.5, 28.5 19, 36 19 Z" fill="url(#${id}-g)" stroke="var(--yk-color-white)" stroke-width="1.3" />
      <polygon points="36,21.5 39,26.5 36,31.5 33,26.5" fill="var(--yk-color-white)" stroke="var(--yk-color-primary)" stroke-width="1" />
      <ellipse cx="30" cy="34" rx="3.2" ry="3.6" fill="var(--yk-color-night-bottom)" />
      <ellipse cx="42" cy="34" rx="3.2" ry="3.6" fill="var(--yk-color-night-bottom)" />
      <circle cx="30" cy="34.5" r="1.9" fill="var(--yk-color-danger)" />
      <circle cx="42" cy="34.5" r="1.9" fill="var(--yk-color-danger)" />
      <circle cx="29" cy="32.8" r="1.1" fill="var(--yk-color-white)" />
      <circle cx="41" cy="32.8" r="1.1" fill="var(--yk-color-white)" />
      <path d="M12 56 L13.4 59 L16.4 60.4 L13.4 61.8 L12 64.8 L10.6 61.8 L7.6 60.4 L10.6 59 Z" fill="var(--yk-color-highlight)" />
      <path d="M59 12 L60.1 14.5 L62.6 15.6 L60.1 16.7 L59 19.2 L57.9 16.7 L55.4 15.6 L57.9 14.5 Z" fill="var(--yk-color-white)" />
    </svg>
  `;
}

/** 渲染敌影立绘（9 种敌影全覆盖）。 */
export function renderEnemySvg(spriteKey, { size = 84, className = '' } = {}) {
  const s = sizeAttr(size);
  const id = uid(spriteKey || 'en');
  switch (spriteKey) {
    case 'moon_firefly': return renderMoonFirefly(id, s, className);
    case 'frost_slime': return renderFrostSlime(id, s, className);
    case 'petal_wisp': return renderPetalWisp(id, s, className);
    case 'sakura_fox': return renderSakuraFox(id, s, className);
    case 'mirror_golem': return renderMirrorGolem(id, s, className);
    case 'astral_knight': return renderAstralKnight(id, s, className);
    case 'eclipse_witch': return renderEclipseWitch(id, s, className);
    case 'star_sentinel': return renderStarSentinel(id, s, className);
    case 'eternal_star_dragon': return renderEternalStarDragon(id, s, className);
    default: return renderMoonFirefly(id, s, className);
  }
}

/** 渲染卡牌精致纹章图标（按流派/卡牌语义绘制）。 */
export function renderCardIconSvg(icon, { size = 28 } = {}) {
  const s = sizeAttr(size);
  const wrap = (inner) => html`
    <svg class="yk-card-icon-svg" viewBox="0 0 36 36" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      ${inner}
    </svg>
  `;
  switch (icon) {
    case 'slash':
    case 'wind':
    case 'sever':
      return wrap(html`
        <path d="M7 29 L29 7" stroke="var(--yk-color-secondary)" stroke-width="3" stroke-linecap="round" />
        <path d="M12 24 C17 16, 22 11, 29 7 C25 14, 20 19, 12 24 Z" fill="var(--yk-color-white)" />
        <path d="M23 23 L29 29" stroke="var(--yk-color-highlight)" stroke-width="2" stroke-linecap="round" />
      `);
    case 'cleave':
    case 'shatter':
    case 'meteor':
    case 'finale':
      return wrap(html`
        <path d="M6 26 Q18 6 30 14" stroke="var(--yk-color-highlight)" stroke-width="3" stroke-linecap="round" />
        <polygon points="18,6 21,15 30,18 21,21 18,30 15,21 6,18 15,15" fill="var(--yk-color-secondary)" stroke="var(--yk-color-white)" stroke-width="1.2" />
      `);
    case 'flurry':
    case 'storm':
    case 'finisher':
      return wrap(html`
        <path d="M6 22 L24 8 M11 28 L29 14 M16 31 L31 20" stroke="var(--yk-color-hero-accent-glow)" stroke-width="2.4" stroke-linecap="round" />
        <circle cx="27" cy="9" r="2.5" fill="var(--yk-color-highlight)" />
      `);
    case 'paw':
    case 'cheer':
      return wrap(html`
        <ellipse cx="18" cy="23" rx="7.5" ry="6" fill="var(--yk-color-secondary-soft)" stroke="var(--yk-color-secondary)" stroke-width="1.4" />
        <circle cx="10.5" cy="14" r="3" fill="var(--yk-color-secondary)" />
        <circle cx="16" cy="10.5" r="3" fill="var(--yk-color-secondary)" />
        <circle cx="22" cy="10.5" r="3" fill="var(--yk-color-secondary)" />
        <circle cx="26.5" cy="14.5" r="2.8" fill="var(--yk-color-secondary)" />
      `);
    case 'shield':
    case 'bastion':
    case 'barrier':
    case 'veil':
      return wrap(html`
        <path d="M18 5 L30 10 V19 C30 25, 25 29.5, 18 32 C11 29.5, 6 25, 6 19 V10 Z" fill="var(--yk-color-primary)" fill-opacity="0.35" stroke="var(--yk-color-primary-soft)" stroke-width="2" />
        <path d="M18 11 L23 18 L18 25 L13 18 Z" fill="var(--yk-color-white)" />
      `);
    case 'thorns':
    case 'slam':
      return wrap(html`
        <path d="M18 5 L29 11 V20 C29 25, 24 29, 18 31 C12 29, 7 25, 7 20 V11 Z" fill="var(--yk-color-accent)" fill-opacity="0.35" stroke="var(--yk-color-highlight)" stroke-width="1.8" />
        <path d="M18 9 L21 17 L28 18 L21 20 L18 27 L15 20 L8 18 L15 17 Z" fill="var(--yk-color-highlight)" />
      `);
    case 'focus':
    case 'core':
      return wrap(html`
        <circle cx="18" cy="18" r="11" stroke="var(--yk-color-warn)" stroke-width="2" stroke-dasharray="4 3" />
        <polygon points="18,8 23,18 18,28 13,18" fill="var(--yk-color-highlight)" stroke="var(--yk-color-white)" stroke-width="1.2" />
      `);
    case 'burn':
      return wrap(html`
        <path d="M18 5 C25 12, 28 18, 26 25 C25 29, 22 32, 18 32 C14 32, 11 29, 10 25 C8 18, 12 13, 18 5 Z" fill="var(--yk-color-danger)" stroke="var(--yk-color-highlight)" stroke-width="1.4" />
        <path d="M18 14 C21 18, 22 22, 21 26 C20 28, 19 29, 18 29 C17 29, 16 28, 15 26 C14 22, 15 18, 18 14 Z" fill="var(--yk-color-highlight)" />
      `);
    case 'thunder':
      return wrap(html`
        <polygon points="21,4 9,19 17,19 14,32 27,16 19,16" fill="var(--yk-color-highlight)" stroke="var(--yk-color-primary-soft)" stroke-width="1.3" stroke-linejoin="round" />
      `);
    case 'daifuku':
      return wrap(html`
        <path d="M8 23 C8 15, 13 11, 18 11 C23 11, 28 15, 28 23 C28 27.5, 24 29, 18 29 C12 29, 8 27.5, 8 23 Z" fill="var(--yk-color-white)" stroke="var(--yk-color-secondary)" stroke-width="1.6" />
        <circle cx="18" cy="11" r="4" fill="var(--yk-color-danger)" />
        <path d="M15 8 L18 10 L21 8" stroke="var(--yk-color-success)" stroke-width="1.6" stroke-linecap="round" />
      `);
    case 'reap':
      return wrap(html`
        <path d="M24 7 A12 12 0 1 0 28 26 A9.5 9.5 0 1 1 24 7 Z" fill="var(--yk-color-secondary)" stroke="var(--yk-color-white)" stroke-width="1.3" />
        <circle cx="24" cy="17" r="2.2" fill="var(--yk-color-highlight)" />
      `);
    default: // draw / meditate / echo / fold
      return wrap(html`
        <circle cx="18" cy="18" r="12" stroke="var(--yk-color-primary)" stroke-width="1.8" />
        <ellipse cx="18" cy="18" rx="12" ry="5" transform="rotate(-28 18 18)" stroke="var(--yk-color-highlight)" stroke-width="1.6" />
        <circle cx="18" cy="18" r="3.2" fill="var(--yk-color-white)" />
      `);
  }
}

/** 渲染 10 件星灵遗物徽章图标。 */
export function renderRelicSvg(icon, { size = 20 } = {}) {
  const s = sizeAttr(size);
  const wrap = (inner) => html`
    <svg class="yk-relic-svg" viewBox="0 0 28 28" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      ${inner}
    </svg>
  `;
  switch (icon) {
    case 'pendant':
      return wrap(html`
        <path d="M14 4 L19 13 L14 24 L9 13 Z" fill="var(--yk-color-secondary)" stroke="var(--yk-color-white)" stroke-width="1.3" />
        <circle cx="14" cy="13" r="2.4" fill="var(--yk-color-highlight)" />
      `);
    case 'bell':
      return wrap(html`
        <circle cx="14" cy="15" r="8.5" fill="var(--yk-color-highlight)" stroke="var(--yk-color-warn)" stroke-width="1.5" />
        <line x1="8" y1="16" x2="20" y2="16" stroke="var(--yk-color-night-bottom)" stroke-width="1.5" />
        <circle cx="14" cy="19" r="2" fill="var(--yk-color-night-bottom)" />
      `);
    case 'mirror':
      return wrap(html`
        <circle cx="14" cy="14" r="9.5" fill="var(--yk-color-primary-soft)" fill-opacity="0.35" stroke="var(--yk-color-primary)" stroke-width="1.8" />
        <path d="M10 10 L17 17 M11 16 L16 11" stroke="var(--yk-color-white)" stroke-width="1.4" stroke-linecap="round" />
      `);
    case 'petal':
      return wrap(html`
        <path d="M14 4 C20 8, 22 16, 14 24 C6 16, 8 8, 14 4 Z" fill="var(--yk-color-danger)" stroke="var(--yk-color-secondary-soft)" stroke-width="1.3" />
      `);
    case 'prism':
      return wrap(html`
        <polygon points="14,4 24,22 4,22" fill="var(--yk-color-accent)" fill-opacity="0.5" stroke="var(--yk-color-white)" stroke-width="1.5" />
        <circle cx="14" cy="16" r="2.5" fill="var(--yk-color-highlight)" />
      `);
    case 'charm':
      return wrap(html`
        <polygon points="14,3 22,14 14,25 6,14" fill="var(--yk-color-warn)" stroke="var(--yk-color-highlight)" stroke-width="1.4" />
        <path d="M14 8 V20 M10 14 H18" stroke="var(--yk-color-white)" stroke-width="1.6" stroke-linecap="round" />
      `);
    case 'fan':
      return wrap(html`
        <path d="M4 18 A12 12 0 0 1 24 18 L14 23 Z" fill="var(--yk-color-primary)" stroke="var(--yk-color-white)" stroke-width="1.3" />
        <path d="M14 23 L14 9 M14 23 L8 12 M14 23 L20 12" stroke="var(--yk-color-highlight)" stroke-width="1.1" />
      `);
    case 'ember':
      return wrap(html`
        <path d="M14 3 C20 9, 22 15, 20 21 C19 24, 16.5 25, 14 25 C11.5 25, 9 24, 8 21 C6 15, 9 9, 14 3 Z" fill="var(--yk-color-danger)" stroke="var(--yk-color-highlight)" stroke-width="1.3" />
        <circle cx="14" cy="18" r="3" fill="var(--yk-color-highlight)" />
      `);
    case 'combo':
      return wrap(html`
        <circle cx="14" cy="14" r="9" stroke="var(--yk-color-accent)" stroke-width="2" stroke-dasharray="5 3" />
        <polygon points="14,7 16.5,12 21.5,14 16.5,16 14,21 11.5,16 6.5,14 11.5,12" fill="var(--yk-color-highlight)" />
      `);
    default: // scale
      return wrap(html`
        <path d="M14 4 L23 11 L20 23 H8 L5 11 Z" fill="var(--yk-color-secondary-strong)" stroke="var(--yk-color-highlight)" stroke-width="1.4" />
        <path d="M9 14 Q14 19 19 14" stroke="var(--yk-color-white)" stroke-width="1.5" stroke-linecap="round" />
      `);
  }
}

/** 渲染夜樱篝火暖光 SVG。 */
export function renderCampfireSvg({ size = 76 } = {}) {
  const s = sizeAttr(size);
  const id = uid('fire');
  return html`
    <svg class="yk-campfire-svg" viewBox="0 0 80 80" ${s ? html`width="${s}" height="${s}"` : ''} fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="${id}-glow" cx="50%" cy="54%" r="48%">
          <stop offset="0%" stop-color="var(--yk-color-highlight)" stop-opacity="0.7" />
          <stop offset="55%" stop-color="var(--yk-color-warn)" stop-opacity="0.28" />
          <stop offset="100%" stop-color="var(--yk-color-warn)" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="${id}-flame" x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stop-color="var(--yk-color-highlight)" />
          <stop offset="55%" stop-color="var(--yk-color-warn)" />
          <stop offset="100%" stop-color="var(--yk-color-danger)" />
        </linearGradient>
      </defs>
      <circle cx="40" cy="44" r="34" fill="url(#${id}-glow)" />
      <path d="M40 12 C52 24, 58 35, 55 49 C53 56, 47 61, 40 61 C33 61, 27 56, 25 49 C22 35, 28 24, 40 12 Z" fill="url(#${id}-flame)" />
      <path d="M40 26 C46 34, 48 42, 46 51 C45 55, 43 57, 40 57 C37 57, 35 55, 34 51 C32 42, 34 34, 40 26 Z" fill="var(--yk-color-highlight)" />
      <rect x="18" y="56" width="44" height="7" rx="3.5" transform="rotate(-11 40 60)" fill="var(--yk-color-warn)" stroke="var(--yk-color-night-bottom)" stroke-width="1.2" />
      <rect x="18" y="56" width="44" height="7" rx="3.5" transform="rotate(11 40 60)" fill="var(--yk-color-secondary-strong)" stroke="var(--yk-color-night-bottom)" stroke-width="1.2" />
      <circle cx="26" cy="24" r="2" fill="var(--yk-color-highlight)" />
      <circle cx="56" cy="28" r="1.8" fill="var(--yk-color-secondary-soft)" />
      <circle cx="48" cy="14" r="1.5" fill="var(--yk-color-white)" />
    </svg>
  `;
}
