/**
 * 夜航电玩厅纯游戏目录元数据与格式化叶子模块（Arcade Catalog Leaf）。
 * - 仅依赖 ./copy/arcade-*.js 域内本地文案，严格零 games/* 或 registry.js 依赖，彻底杜绝环状导入；
 * - 供 registry.js、save-modal.js、hub.js 以及各游戏插件安全消费。
 */

import { ARCADE_1999_COPY as copy1999 } from './copy/arcade-1999.js';
import { ARCADE_2002_COPY as copy2002 } from './copy/arcade-2002.js';
import { ARCADE_2048_COPY as copy2048 } from './copy/arcade-2048.js';
import { ARCADE_2067_COPY as copy2067 } from './copy/arcade-2067.js';
import { ARCADE_2077_COPY as copy2077 } from './copy/arcade-2077.js';
import { ARCADE_2099_COPY as copy2099 } from './copy/arcade-2099.js';

export function formatArcadeNumber(value) {
  return Number(value || 0).toLocaleString('en-US');
}

function formatClockSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function maxTileBadgeTone(tile) {
  if (tile >= 2048) return 'warn';
  if (tile >= 256) return 'secondary';
  if (tile >= 32) return 'primary';
  return 'default';
}

function weaponLabel2099(weaponId, branchId = null) {
  const bName = branchId ? copy2099.branches?.[branchId]?.shortName || copy2099.branches?.[branchId]?.name || '' : '';
  if (bName) return bName;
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
    variantDisplayName() {
      return copy2099.variantLabel;
    },
    variantShortName() {
      return copy2099.variantLabel;
    },
    formatSaveSlot(slot) {
      if (!slot) return '';
      const wName = weaponLabel2099(slot.weaponId, slot.branchId) || copy2099.weapons.bow.shortName;
      return copy2099.runSummary(formatArcadeNumber(slot.score), slot.wave || 1, slot.kills || 0, wName);
    },
    formatRunSummary(state) {
      if (!state || Number(state.score) <= 0) {
        return copy2099.runSummaryIdle;
      }
      const wave = Number(state.meta?.wave || 1);
      const kills = Number(state.meta?.kills || 0);
      const wName = weaponLabel2099(state.meta?.weapon, state.meta?.branch) || copy2099.weapons.bow.shortName;
      return copy2099.runSummary(formatArcadeNumber(state.score), wave, kills, wName);
    },
    formatMetrics(entry) {
      const wave = Number(entry?.meta?.wave || 0);
      const kills = Number(entry?.meta?.kills || 0);
      const weaponId = entry?.meta?.weapon || '';
      const branchId = entry?.meta?.branch || null;
      const weaponName = weaponLabel2099(weaponId, branchId);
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
    icon: 'series',
    theme: 'sakura',
    coverUrl: '/static/public/arcade/art/1999.webp',
    coverKind: 'sakura-1999',
    defaultVariant: 'classic',
    variants: Object.freeze(
      copy1999.modes.map((m) =>
        Object.freeze({
          value: m.value,
          label: m.label,
          shortLabel: m.shortLabel || (m.value === 'expert' ? '深渊' : '标准'),
        }),
      ),
    ),
    variantLabel: copy1999.modes
      .map((m) => m.shortLabel || (m.value === 'expert' ? '深渊' : '标准'))
      .join(' / '),
    elementTag: 'yukilog-game-1999',
    supportsUndo: false,
    mobileSupported: true,
    variantDisplayName(variant) {
      const m = copy1999.modes.find((item) => item.value === variant);
      return m ? m.label : copy1999.modes[0].label;
    },
    variantShortName(variant) {
      const m = copy1999.modes.find((item) => item.value === variant);
      return m?.shortLabel || (variant === 'expert' ? '深渊' : '标准');
    },
    formatSaveSlot(slot) {
      if (!slot) return '';
      return copy1999.runSummary(
        formatArcadeNumber(slot.score),
        slot.floor || 1,
        slot.kills || 0,
        false,
      );
    },
    formatRunSummary(state) {
      if (!state || Number(state.score) <= 0) {
        return copy1999.runSummaryIdle;
      }
      const floor = Number(state.meta?.floor || 1);
      const kills = Number(state.meta?.kills || 0);
      const cleared = Boolean(state.meta?.cleared);
      return copy1999.runSummary(formatArcadeNumber(state.score), floor, kills, cleared);
    },
    formatMetrics(entry) {
      const m = entry?.meta && typeof entry.meta === 'object' ? entry.meta : {};
      const cleared = Boolean(m.cleared);
      const isSpire = 'floor' in m || 'kills' in m;
      const floor = Number(m.floor || m.level || 1);
      const kills = Number(m.kills ?? m.defeated ?? m.killed ?? 0);
      const relics = Number(m.relics || 0);
      const detailParts = [isSpire ? copy1999.floorUnit(floor) : `Lv.${floor}`];
      if (kills > 0) detailParts.push(copy1999.killsUnit(kills));
      if (relics > 0) detailParts.push(copy1999.relicsUnit(relics));
      return {
        scoreText: copy1999.scoreUnit(formatArcadeNumber(entry?.score)),
        badgeText: cleared
          ? copy1999.victoryBadge
          : isSpire
            ? copy1999.floorShort(floor)
            : `Lv.${floor}`,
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
    icon: 'keyboard',
    theme: 'accent',
    coverUrl: '/static/public/arcade/art/2002.webp',
    coverKind: 'sakura-2002',
    defaultVariant: 'geek',
    variants: Object.freeze([
      Object.freeze({ value: 'geek', label: copy2002.variants.geek.label, shortLabel: copy2002.variants.geek.shortLabel }),
      Object.freeze({ value: 'starlight', label: copy2002.variants.starlight.label, shortLabel: copy2002.variants.starlight.shortLabel }),
      Object.freeze({ value: 'poetry', label: copy2002.variants.poetry.label, shortLabel: copy2002.variants.poetry.shortLabel }),
      Object.freeze({ value: 'cyber', label: copy2002.variants.cyber.label, shortLabel: copy2002.variants.cyber.shortLabel }),
    ]),
    variantLabel: ['geek', 'starlight', 'poetry', 'cyber']
      .map((v) => copy2002.variants[v].shortLabel)
      .join(' / '),
    elementTag: 'yukilog-game-2002',
    supportsUndo: false,
    mobileSupported: false,
    variantDisplayName(variant) {
      return copy2002.variants[variant]?.label || copy2002.variants.geek.label;
    },
    variantShortName(variant) {
      return copy2002.variants[variant]?.shortLabel || copy2002.variants.geek.shortLabel;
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
  Object.freeze({
    id: '2077',
    title: copy2077.title,
    subtitle: copy2077.subtitle,
    tag: copy2077.tag,
    icon: 'bolt',
    theme: 'sakura',
    coverUrl: '/static/public/arcade/art/2077.webp',
    coverKind: 'sakura-2077',
    defaultVariant: 'standard',
    variants: Object.freeze([
      Object.freeze({
        value: 'standard',
        label: copy2077.variantStandardLabel,
        shortLabel: copy2077.variantStandardShort,
      }),
      Object.freeze({
        value: 'endless',
        label: copy2077.variantEndlessLabel,
        shortLabel: copy2077.variantEndlessShort,
      }),
    ]),
    variantLabel: copy2077.variantLabel,
    elementTag: 'yukilog-game-2077',
    supportsUndo: false,
    mobileSupported: true,
    variantDisplayName(variant) {
      return variant === 'endless' ? copy2077.variantEndlessLabel : copy2077.variantStandardLabel;
    },
    variantShortName(variant) {
      return variant === 'endless' ? copy2077.variantEndlessShort : copy2077.variantStandardShort;
    },
    formatSaveSlot(slot) {
      if (!slot) return '';
      return copy2077.runSummary(
        formatArcadeNumber(slot.score),
        formatClockSec(slot.elapsedSec || 0),
        slot.kills || 0,
        slot.level || 1,
        slot.evolutions || 0,
      );
    },
    formatRunSummary(state) {
      if (!state || Number(state.score) <= 0 || state.canSubmit === false) {
        return copy2077.runSummaryIdle;
      }
      const sec = Math.floor(Number(state.durationMs || 0) / 1000);
      return copy2077.runSummary(
        formatArcadeNumber(state.score),
        formatClockSec(sec),
        Number(state.meta?.kills || 0),
        Number(state.meta?.level || 1),
        Number(state.meta?.evolutions || 0),
      );
    },
    formatMetrics(entry) {
      const kills = Number(entry?.meta?.kills || 0);
      const level = Number(entry?.meta?.level || 1);
      const evos = Number(entry?.meta?.evolutions || 0);
      const cleared = Boolean(entry?.meta?.cleared);
      const durSec = Math.floor(Number(entry?.durationMs ?? entry?.duration_ms ?? 0) / 1000);
      const detailParts = [];
      if (durSec > 0) detailParts.push(formatClockSec(durSec));
      if (kills > 0) detailParts.push(copy2077.killsUnit(formatArcadeNumber(kills)));
      if (evos > 0) detailParts.push(copy2077.evoUnit(evos));
      return {
        scoreText: copy2077.scoreUnit(formatArcadeNumber(entry?.score)),
        badgeText: cleared ? copy2077.clearedBadge : copy2077.levelUnit(level),
        badgeTone: cleared ? 'warn' : evos >= 3 ? 'secondary' : 'primary',
        detailText: detailParts.join(' · '),
      };
    },
  }),
]);

export function findArcadeGame(id) {
  return ARCADE_GAMES.find((game) => game.id === id) || null;
}
