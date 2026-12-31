/**
 * 游戏厅管理 Tab 1 左侧轨道：游戏卡片列表渲染与快速上下架/排序操作（games-tab.js）。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';

export const COVER_MAP = Object.freeze({
  2048: '/static/public/arcade/art/2048.webp',
  2099: '/static/public/arcade/art/2099.webp',
  1999: '/static/public/arcade/art/1999.webp',
  2002: '/static/public/arcade/art/2002.webp',
  2067: '/static/public/arcade/art/2067.webp',
});

export function fmtArcadeNumber(n) {
  return new Intl.NumberFormat('zh-CN').format(Number(n) || 0);
}

export function patchGameInOverview(overview, updated) {
  if (!overview || !updated?.id) return overview;
  const nextGames = (overview.games || []).map((g) => (g.id === updated.id ? updated : g));
  nextGames.sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    ...overview,
    enabledGames: nextGames.filter((g) => g.enabled).length,
    totalEntries: nextGames.reduce((sum, g) => sum + Number(g.totalEntries || 0), 0),
    games: nextGames,
  };
}

export function renderGamesList({
  host,
  signal,
  loading,
  error,
  overview,
  selectedGameId,
  onRetry,
  onSelectGame,
  onToggleEnabled,
  onMoveOrder,
  onJumpScores,
}) {
  if (!host) return;
  const c = ADMIN_COPY.arcade;

  if (loading && !overview) {
    renderInto(host, html`<yukilog-skeleton lines="5" height="64"></yukilog-skeleton>`);
    return;
  }
  if (error && !overview) {
    renderInto(
      host,
      html`
        <yukilog-empty text="${c.loadFailed}" variant="surface">
          <yukilog-button id="btn-retry-ov" size="sm" tone="primary" pill>
            <span>${c.retryBtn}</span>
          </yukilog-button>
        </yukilog-empty>
      `,
    );
    host.querySelector('#btn-retry-ov')?.addEventListener('click', () => onRetry?.(), { signal });
    return;
  }

  const games = overview?.games || [];
  renderInto(
    host,
    html`
      <div class="game-list">
        ${games.map((g, idx) => {
          const active = g.id === selectedGameId;
          const hasGuide = Boolean(g.guideSource?.trim());
          const topText =
            g.topScore != null && g.topNickname
              ? c.topSummary(g.topNickname, fmtArcadeNumber(g.topScore), g.scoreUnit)
              : c.noRecordYet;
          return html`
            <article class="game-item ${active ? 'is-active' : ''} ${g.enabled ? '' : 'is-disabled'}" data-select-game="${g.id}">
              <div class="game-thumb-wrap">
                <yukilog-cover src="${COVER_MAP[g.id] || ''}" alt="${g.name}" aspect="16/10"></yukilog-cover>
              </div>

              <div class="game-item-main">
                <div class="game-item-head">
                  <strong class="game-item-title">${g.name}</strong>
                  <yukilog-badge size="xs" tone="${g.enabled ? 'success' : 'default'}">
                    ${g.enabled ? c.statusEnabled : c.statusDisabled}
                  </yukilog-badge>
                </div>

                <div class="game-item-meta">
                  <yukilog-badge size="xs" tone="${hasGuide ? 'primary' : 'default'}">
                    ${hasGuide ? c.hasGuideBadge : c.noGuideBadge}
                  </yukilog-badge>
                  <span class="game-item-stat">${c.entriesCount(g.totalEntries)}</span>
                </div>

                <p class="game-item-top">${topText}</p>

                <div class="game-item-foot" data-stop-select>
                  <yukilog-toggle
                    size="sm"
                    ${g.enabled ? 'checked' : ''}
                    data-toggle-game="${g.id}"
                    aria-label="${g.name} ${c.fieldEnabled}"
                  ></yukilog-toggle>

                  <div class="game-item-btns">
                    <yukilog-button
                      size="xs"
                      tone="ghost"
                      icon
                      pill
                      data-move-up="${g.id}"
                      data-tip="${c.moveUpTip}"
                      ${idx === 0 ? 'disabled' : ''}
                    >
                      <yukilog-icon name="arrow-up" size="13"></yukilog-icon>
                    </yukilog-button>
                    <yukilog-button
                      size="xs"
                      tone="ghost"
                      icon
                      pill
                      data-move-down="${g.id}"
                      data-tip="${c.moveDownTip}"
                      ${idx === games.length - 1 ? 'disabled' : ''}
                    >
                      <yukilog-icon name="chevron-down" size="13"></yukilog-icon>
                    </yukilog-button>
                    <yukilog-button size="xs" tone="secondary" pill data-jump-scores="${g.id}">
                      <yukilog-icon name="trophy" size="12"></yukilog-icon>
                      <span>${c.viewScoresBtn}</span>
                    </yukilog-button>
                  </div>
                </div>
              </div>
            </article>
          `;
        })}
      </div>
    `,
  );

  const opts = { signal };
  for (const card of host.querySelectorAll('[data-select-game]')) {
    card.addEventListener(
      'click',
      (event) => {
        if (event.target?.closest?.('[data-stop-select]')) return;
        onSelectGame?.(card.dataset.selectGame);
      },
      opts,
    );
  }
  for (const tog of host.querySelectorAll('[data-toggle-game]')) {
    tog.checked = Boolean(games.find((g) => g.id === tog.dataset.toggleGame)?.enabled);
    tog.addEventListener(
      'change',
      (event) => {
        event.stopPropagation();
        onToggleEnabled?.(tog.dataset.toggleGame, Boolean(event.detail?.checked ?? tog.checked));
      },
      opts,
    );
  }
  for (const btn of host.querySelectorAll('[data-move-up]')) {
    btn.addEventListener('click', () => onMoveOrder?.(btn.dataset.moveUp, -1), opts);
  }
  for (const btn of host.querySelectorAll('[data-move-down]')) {
    btn.addEventListener('click', () => onMoveOrder?.(btn.dataset.moveDown, 1), opts);
  }
  for (const btn of host.querySelectorAll('[data-jump-scores]')) {
    btn.addEventListener('click', () => onJumpScores?.(btn.dataset.jumpScores, 'all'), opts);
  }
}

export async function moveArcadeGameOrder({ overview, gameId, delta, selectedGameId, currentDraft, onReload }) {
  const games = overview?.games || [];
  const idx = games.findIndex((g) => g.id === gameId);
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= games.length) return;

  const reordered = [...games];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, moved);

  adminStore.markLocal('arcade');
  try {
    await Promise.all(
      reordered.map((g, order) => {
        if (g.sortOrder === order) return Promise.resolve();
        const isCurrent = g.id === selectedGameId;
        return adminApi.updateArcadeGame(g.id, {
          enabled: g.enabled,
          sortOrder: order,
          guideSource: isCurrent && currentDraft ? currentDraft.guideSource : g.guideSource,
        });
      }),
    );
    await onReload?.();
    toast.success(ADMIN_COPY.arcade.reorderedToast);
  } catch (error) {
    toast.error(error?.message || ADMIN_COPY.arcade.loadFailed);
  }
}
