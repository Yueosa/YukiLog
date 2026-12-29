/**
 * 夜航电玩厅前端可插拔游戏注册表（Arcade Game Plugin Registry）。
 *
 * ===== 游戏插件接入契约（Game Plugin Contract） =====
 * 未来新增《夜航幸存者》《挂机炮台》等小游戏时，只需：
 * 1. 在 `hanakoi/public/arcade/games/<game>.js` + `.css` 实现自定义元素 `<yukilog-game-xxx>`；
 *    - 接收属性 `fullscreen`（全屏沉浸舞台标记）与可选属性/属性器 `paused`（抽屉打开时暂停键盘响应）；
 *    - 暴露公共方法：`restart()`、`getState()`、`exportSave()`、`importSave(slot)`，若支持撤回则额外暴露 `undo()`；
 *    - 通过 `this.emit(...)`（bubbles: true, composed: true）派发标准事件：
 *      * `'arcade-state'`：{ score, canSubmit, canUndo, variant, durationMs, meta, metrics: [{ key, label, value, tone }] }
 *      * `'arcade-gameover'`：{ score, variant, durationMs, meta }
 *      * `'arcade-open-leaderboard'`：请求大厅打开全站榜单抽屉并聚焦昵称输入；
 *    - 严格零排行榜 UI，全站榜单与本地存档统一由 `<yukilog-arcade-hub>` 与 `saves.js` 托管。
 * 2. 在下方 `ARCADE_GAMES` 注册声明式元数据、`theme` 主题色、封面图 `coverUrl` 或视觉艺术封面 `coverKind`
 *    与 `loader: () => import('./games/<game>.js')` 懒加载入口，并提供 `formatMetrics(entry)` 与 `formatRunSummary(state)`。
 */

import { PUBLIC_COPY } from '../../shared/copy/public.js';

export function formatArcadeNumber(value) {
  return Number(value || 0).toLocaleString('en-US');
}

function maxTileBadgeTone(tile) {
  if (tile >= 2048) return 'warn';
  if (tile >= 256) return 'secondary';
  if (tile >= 32) return 'primary';
  return 'default';
}

const copy2048 = PUBLIC_COPY.arcade.games.sakura2048;
const copy2099 = PUBLIC_COPY.arcade.games.sakura2099;
const copy1999 = PUBLIC_COPY.arcade.games.sakura1999;
const copy2002 = PUBLIC_COPY.arcade.games.sakura2002;
const copy2067 = PUBLIC_COPY.arcade.games.sakura2067;

function weaponLabel2099(weaponId) {
  return copy2099.weapons?.[weaponId]?.shortName || copy2099.weapons?.[weaponId]?.name || '';
}

function weaponTone2099(weaponId) {
  if (weaponId === 'laser' || weaponId === 'arc') return 'primary';
  if (weaponId === 'blade') return 'secondary';
  if (weaponId === 'fireball') return 'warn';
  return 'primary';
}

export const ARCADE_GAMES = Object.freeze([
  Object.freeze({
    id: '2048',
    title: copy2048.title,
    subtitle: copy2048.subtitle,
    tag: copy2048.tag,
    icon: 'gamepad',
    theme: 'sakura',
    coverUrl: '/static/public/arcade/art/2048.webp',
    coverKind: 'sakura-2048',
    coverTiles: Object.freeze([
      2048, 1024, 512, 128,
      256, 64, 32, 16,
      64, 16, 8, 4,
      8, 4, 2, 0,
    ]),
    defaultVariant: '8x8',
    variants: Object.freeze([
      Object.freeze({ value: '8x8', label: copy2048.variant8x8Label, shortLabel: copy2048.variant8x8Short }),
      Object.freeze({ value: '4x4', label: copy2048.variant4x4Label, shortLabel: copy2048.variant4x4Short }),
    ]),
    variantLabel: copy2048.variantLabel,
    elementTag: 'yukilog-game-2048',
    supportsUndo: true,
    mobileSupported: true,
    hasMobileThumbDock: true,
    loader: () => import('./games/sakura-2048.js'),
    variantDisplayName(variant) {
      return variant === '4x4' ? copy2048.variant4x4Label : copy2048.variant8x8Label;
    },
    variantShortName(variant) {
      return variant === '4x4' ? copy2048.variant4x4Short : copy2048.variant8x8Short;
    },
    formatSaveSlot(slot) {
      if (!slot) return '';
      return copy2048.runSummary(formatArcadeNumber(slot.score), slot.maxTile || 0, slot.moves || 0);
    },
    formatRunSummary(state) {
      if (!state || Number(state.score) <= 0) {
        return copy2048.runSummaryIdle;
      }
      const maxTile = Number(state.meta?.maxTile || 0);
      const moves = Number(state.meta?.moves || 0);
      return copy2048.runSummary(formatArcadeNumber(state.score), maxTile, moves);
    },
    formatMetrics(entry) {
      const maxTile =
        Number(entry?.meta?.maxTile ?? entry?.meta?.max_tile ?? entry?.maxTile ?? 0) || 0;
      const rawMoves = entry?.meta?.moves ?? entry?.moves;
      const movesNum = rawMoves !== null && rawMoves !== undefined ? Number(rawMoves) : null;
      return {
        scoreText: copy2048.scoreUnit(formatArcadeNumber(entry?.score)),
        badgeText: maxTile > 0 ? copy2048.maxTileUnit(maxTile) : '',
        badgeTone: maxTileBadgeTone(maxTile),
        detailText: movesNum !== null && Number.isFinite(movesNum) ? copy2048.movesUnit(movesNum) : '',
      };
    },
  }),
  Object.freeze({
    id: '2099',
    title: copy2099.title,
    subtitle: copy2099.subtitle,
    tag: copy2099.tag,
    icon: 'activity',
    theme: 'accent',
    coverUrl: '/static/public/arcade/art/2099.webp',
    coverKind: 'sakura-2099',
    defaultVariant: 'endless',
    variants: Object.freeze([
      Object.freeze({ value: 'endless', label: copy2099.variantLabel, shortLabel: copy2099.variantLabel }),
    ]),
    variantLabel: copy2099.variantLabel,
    elementTag: 'yukilog-game-2099',
    supportsUndo: false,
    mobileSupported: false,
    loader: () => import('./games/sakura-2099/sakura-2099.js'),
    variantDisplayName() {
      return copy2099.variantLabel;
    },
    variantShortName() {
      return copy2099.variantLabel;
    },
    formatSaveSlot(slot) {
      if (!slot) return '';
      const wName = weaponLabel2099(slot.weaponId) || copy2099.weapons.bow.shortName;
      return copy2099.runSummary(formatArcadeNumber(slot.score), slot.wave || 1, slot.kills || 0, wName);
    },
    formatRunSummary(state) {
      if (!state || Number(state.score) <= 0) {
        return copy2099.runSummaryIdle;
      }
      const wave = Number(state.meta?.wave || 1);
      const kills = Number(state.meta?.kills || 0);
      const wName = weaponLabel2099(state.meta?.weapon) || copy2099.weapons.bow.shortName;
      return copy2099.runSummary(formatArcadeNumber(state.score), wave, kills, wName);
    },
    formatMetrics(entry) {
      const wave = Number(entry?.meta?.wave || 0);
      const kills = Number(entry?.meta?.kills || 0);
      const weaponId = entry?.meta?.weapon || '';
      const weaponName = weaponLabel2099(weaponId);
      const detailParts = [];
      if (wave > 0) detailParts.push(copy2099.waveUnit(wave));
      if (kills > 0) detailParts.push(copy2099.killsUnit(kills));
      return {
        scoreText: copy2099.scoreUnit(formatArcadeNumber(entry?.score)),
        badgeText: weaponName,
        badgeTone: weaponTone2099(weaponId),
        detailText: detailParts.join(' · '),
      };
    },
  }),
  Object.freeze({
    id: '1999',
    title: copy1999.title,
    subtitle: copy1999.subtitle,
    tag: copy1999.tag,
    icon: 'grid-3',
    theme: 'sakura',
    coverUrl: '/static/public/arcade/art/1999.webp',
    coverKind: 'sakura-1999',
    defaultVariant: 'classic',
    variants: Object.freeze(
      copy1999.modes.map((m) =>
        Object.freeze({
          value: m.value,
          label: m.label,
          shortLabel: m.value === 'expert' ? '深渊' : '标准',
        }),
      ),
    ),
    variantLabel: copy1999.modes.map((m) => (m.value === 'expert' ? '深渊' : '标准')).join(' / '),
    elementTag: 'yukilog-game-1999',
    supportsUndo: false,
    mobileSupported: false,
    loader: () => import('./games/sakura-1999/sakura-1999.js'),
    variantDisplayName(variant) {
      const m = copy1999.modes.find((item) => item.value === variant);
      return m ? m.label : copy1999.modes[0].label;
    },
    variantShortName(variant) {
      return variant === 'expert' ? '深渊' : '标准';
    },
    formatSaveSlot(slot) {
      if (!slot) return '';
      return copy1999.runSummary(
        formatArcadeNumber(slot.score),
        slot.level || 1,
        slot.defeated || 0,
        false,
      );
    },
    formatRunSummary(state) {
      if (!state || Number(state.score) <= 0) {
        return copy1999.runSummaryIdle;
      }
      const level = Number(state.meta?.level || 1);
      const defeated = Number(state.meta?.defeated || 0);
      const cleared = Boolean(state.meta?.cleared);
      return copy1999.runSummary(formatArcadeNumber(state.score), level, defeated, cleared);
    },
    formatMetrics(entry) {
      const level = Number(entry?.meta?.level || 1);
      const defeated = Number(entry?.meta?.defeated || 0);
      const cleared = Boolean(entry?.meta?.cleared);
      const detailParts = [copy1999.levelUnit(level)];
      if (defeated > 0) detailParts.push(copy1999.capturedCountUnit(defeated));
      return {
        scoreText: copy1999.scoreUnit(formatArcadeNumber(entry?.score)),
        badgeText: cleared ? copy1999.victoryBadge : copy1999.levelUnit(level),
        badgeTone: cleared ? 'warn' : 'primary',
        detailText: detailParts.join(' · '),
      };
    },
  }),
  Object.freeze({
    id: '2002',
    title: copy2002.title,
    subtitle: copy2002.subtitle,
    tag: copy2002.tag,
    icon: 'sliders',
    theme: 'accent',
    coverUrl: '/static/public/arcade/art/2002.webp',
    coverKind: 'sakura-2002',
    defaultVariant: 'geek',
    variants: Object.freeze([
      Object.freeze({ value: 'geek', label: copy2002.variants.geek.label, shortLabel: '极客' }),
      Object.freeze({ value: 'starlight', label: copy2002.variants.starlight.label, shortLabel: '星夜' }),
    ]),
    variantLabel: '极客 / 星夜',
    elementTag: 'yukilog-game-2002',
    supportsUndo: false,
    mobileSupported: false,
    loader: () => import('./games/sakura-2002/sakura-2002.js'),
    variantDisplayName(variant) {
      return copy2002.variants[variant]?.label || copy2002.variants.geek.label;
    },
    variantShortName(variant) {
      return variant === 'starlight' ? '星夜' : '极客';
    },
    formatSaveSlot(slot) {
      if (!slot) return '';
      const vLabel = copy2002.variants[slot.variant]?.label || copy2002.variants.geek.label;
      const wpm = slot.typingElapsedSec > 0 ? Math.round((slot.correctKeys / 5) / (slot.typingElapsedSec / 60)) : 0;
      return copy2002.runSummary(
        formatArcadeNumber(slot.score),
        wpm,
        slot.wave || 1,
        slot.words || 0,
        vLabel,
      );
    },
    formatRunSummary(state) {
      if (!state || Number(state.score) <= 0 || state.canSubmit === false) {
        return copy2002.runSummaryIdle;
      }
      const wpm = Number(state.meta?.wpm || 0);
      const wave = Number(state.meta?.wave || 1);
      const words = Number(state.meta?.words || 0);
      const vLabel = copy2002.variants[state.variant]?.label || copy2002.variants.geek.label;
      return copy2002.runSummary(formatArcadeNumber(state.score), wpm, wave, words, vLabel);
    },
    formatMetrics(entry) {
      const wpm = Number(entry?.meta?.wpm || 0);
      const wave = Number(entry?.meta?.wave || 0);
      const accuracy = Number(entry?.meta?.accuracy ?? 0);
      const detailParts = [];
      if (wave > 0) detailParts.push(copy2002.waveUnit(wave));
      if (accuracy > 0) detailParts.push(`${accuracy}%`);
      return {
        scoreText: copy2002.scoreUnit(formatArcadeNumber(entry?.score)),
        badgeText: wpm > 0 ? copy2002.wpmUnit(wpm) : '',
        badgeTone: wpm >= 75 ? 'warn' : wpm >= 45 ? 'secondary' : 'primary',
        detailText: detailParts.join(' · '),
      };
    },
  }),
  Object.freeze({
    id: '2067',
    title: copy2067.title,
    subtitle: copy2067.subtitle,
    tag: copy2067.tag,
    icon: 'shuffle',
    theme: 'sakura',
    scoreUnit: copy2067.scoreUnit,
    coverUrl: '/static/public/arcade/art/2067.webp',
    coverKind: 'sakura-2067',
    defaultVariant: 'infinite',
    variants: Object.freeze([
      Object.freeze({
        value: 'infinite',
        label: copy2067.variantLabel,
        shortLabel: copy2067.variantLabel,
      }),
    ]),
    variantLabel: copy2067.variantLabel,
    elementTag: 'yukilog-game-2067',
    supportsUndo: false,
    mobileSupported: true,
    loader: () => import('./games/sakura-2067/sakura-2067.js'),
    variantDisplayName() {
      return copy2067.variantLabel;
    },
    variantShortName() {
      return copy2067.variantLabel;
    },
    formatSaveSlot(slot) {
      if (!slot) return '';
      return copy2067.runSummaryInfinite(formatArcadeNumber(slot.steps || 0), slot.maxDistance || 0);
    },
    formatRunSummary(state) {
      if (state?.meta?.sandbox) {
        return copy2067.runSummarySandbox;
      }
      if (!state || Number(state.score) <= 0 || state.canSubmit === false) {
        return copy2067.runSummaryIdle;
      }
      return copy2067.runSummaryInfinite(
        formatArcadeNumber(state.score),
        Number(state.meta?.maxDistance || 0),
      );
    },
    formatMetrics(entry) {
      const maxDist = Number(entry?.meta?.maxDistance || 0);
      const sixCount = Number(entry?.meta?.sixCount || 0);
      const sevenCount = Number(entry?.meta?.sevenCount || 0);
      const detailParts = [];
      if (sixCount + sevenCount > 0) {
        detailParts.push(copy2067.sixSevenUnit(sixCount, sevenCount));
      }
      return {
        scoreText: copy2067.stepsUnit(formatArcadeNumber(entry?.score)),
        badgeText: maxDist > 0 ? copy2067.maxDistUnit(maxDist) : '',
        badgeTone: 'primary',
        detailText: detailParts.join(' · '),
      };
    },
  }),
]);

export function findArcadeGame(id) {
  return ARCADE_GAMES.find((game) => game.id === id) || null;
}
