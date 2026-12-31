/**
 * 夜航电玩厅大厅海报游戏卡与分页网格视图模块（arcade/hub/game-card.js）。
 * - 仅依赖 catalog.js 叶子模块与 saves.js，严格零环状依赖；
 * - 渲染全幅暗夜海报卡（支持实拍封面图、2048 立体棋盘预览、2099 矢量炮台与兜底图标）、榜首记录、存档徽标及分页器。
 */

import { html, renderInto } from '../../../shared/core/html.js';
import { PUBLIC_COPY } from '../../../shared/copy/public.js';
import { formatArcadeNumber } from '../catalog.js';
import { getLastVariant, getPreferredGameSave } from '../saves.js';

function previewTileClass(val) {
  if (!val) return 'preview-tile is-empty';
  if (val >= 2048) return 'preview-tile t-2048';
  if (val >= 1024) return 'preview-tile t-1024';
  if (val >= 512) return 'preview-tile t-512';
  if (val >= 256) return 'preview-tile t-256';
  if (val >= 128) return 'preview-tile t-128';
  if (val >= 64) return 'preview-tile t-64';
  if (val >= 16) return 'preview-tile t-mid';
  return 'preview-tile t-low';
}

export function resolveCardRecord(game, stats) {
  const isMulti = (game.variants?.length || 1) > 1;
  const preferred = getLastVariant(game.id, game.defaultVariant);
  const variantStats = Array.isArray(stats?.variantStats) ? stats.variantStats : [];

  let picked = null;
  if (variantStats.length) {
    picked =
      variantStats.find((s) => s.variant === preferred && s.topScore != null && s.topNickname) ||
      variantStats.find((s) => s.variant === game.defaultVariant && s.topScore != null && s.topNickname) ||
      variantStats
        .filter((s) => s.topScore != null && s.topNickname)
        .sort((a, b) => Date.parse(b.topCreatedAt || 0) - Date.parse(a.topCreatedAt || 0))[0] ||
      null;
  }

  if (picked) {
    return {
      hasTop: true,
      topScore: picked.topScore,
      topNickname: picked.topNickname,
      topVariant: picked.variant,
      topVariantLabel: isMulti
        ? picked.label || game.variantShortName?.(picked.variant) || ''
        : '',
    };
  }

  const fallbackHas = stats?.topScore !== null && stats?.topScore !== undefined && Boolean(stats?.topNickname);
  const fallbackVariant = stats?.topVariant || preferred || game.defaultVariant;
  return {
    hasTop: fallbackHas,
    topScore: stats?.topScore ?? null,
    topNickname: stats?.topNickname || '',
    topVariant: fallbackVariant,
    topVariantLabel:
      fallbackHas && isMulti ? game.variantShortName?.(fallbackVariant) || '' : '',
  };
}

export function renderCoverArtwork(game) {
  if (game.coverUrl) {
    return html`
      <img class="cover-photo" src="${game.coverUrl}" alt="${game.title}" loading="eager" decoding="async">
      <span class="cover-scrim" aria-hidden="true"></span>
    `;
  }

  if (game.coverKind === 'sakura-2048') {
    const tiles = game.coverTiles || [];
    return html`
      <span class="cover-aurora" aria-hidden="true"></span>
      <span class="cover-stars" aria-hidden="true">
        <span class="cover-star s1">✦</span>
        <span class="cover-star s2">♡</span>
        <span class="cover-star s3">✧</span>
        <span class="cover-star s4">✦</span>
      </span>
      <div class="cover-2048-stage" aria-hidden="true">
        <div class="cover-2048-board">
          ${tiles.map(
            (val) => html`<span class="${previewTileClass(val)}">${val || ''}</span>`,
          )}
        </div>
      </div>
      <span class="cover-scrim" aria-hidden="true"></span>
    `;
  }

  if (game.coverKind === 'sakura-2099') {
    return html`
      <span class="cover-aurora is-2099" aria-hidden="true"></span>
      <div class="cover-2099-stage" aria-hidden="true">
        <svg class="cover-2099-svg" viewBox="0 0 420 260" fill="none">
          <path class="c99-shield-arc" d="M 38 222 Q 210 194 382 222" />
          <path class="c99-wave-arc" d="M 116 184 A 118 118 0 0 1 304 184" />
          <path class="c99-wave-arc is-outer" d="M 82 152 A 164 164 0 0 1 338 152" />

          <line class="c99-laser-glow" x1="210" y1="214" x2="268" y2="82" />
          <line class="c99-laser-core" x1="210" y1="214" x2="268" y2="82" />
          <line class="c99-laser-fork" x1="268" y1="82" x2="334" y2="112" />
          <line class="c99-laser-fork" x1="268" y1="82" x2="220" y2="48" />

          <line class="c99-arrow" x1="202" y1="212" x2="114" y2="92" />
          <line class="c99-arrow is-sub" x1="206" y1="212" x2="154" y2="62" />
          <polyline class="c99-arc" points="218,214 176,154 148,136 116,96" />

          <polygon class="c99-boss" points="268,54 288,68 292,90 274,106 252,102 242,82 250,62" />
          <circle class="c99-boss-core" cx="268" cy="82" r="10" />
          <polygon class="c99-enemy is-sky" points="114,80 126,92 114,104 102,92" />
          <polygon class="c99-enemy is-accent" points="334,100 345,108 345,120 334,126 323,120 323,108" />
          <polygon class="c99-enemy is-warn" points="154,50 163,68 145,68" />
          <circle class="c99-fireball" cx="318" cy="64" r="14" />
          <circle class="c99-fireball-core" cx="318" cy="64" r="6" />

          <circle class="c99-turret-halo" cx="210" cy="222" r="28" />
          <circle class="c99-drone" cx="164" cy="216" r="6" />
          <circle class="c99-drone is-sakura" cx="256" cy="216" r="6" />
          <circle class="c99-turret-core" cx="210" cy="222" r="14" />
        </svg>
      </div>
      <span class="cover-scrim" aria-hidden="true"></span>
    `;
  }

  return html`
    <span class="cover-aurora" aria-hidden="true"></span>
    <span class="cover-fallback-emblem" aria-hidden="true">
      <yukilog-icon name="${game.icon}" size="44"></yukilog-icon>
    </span>
    <span class="cover-scrim" aria-hidden="true"></span>
  `;
}

export function renderGameCard(game, { stats = null, catalogLoading = false } = {}) {
  const c = PUBLIC_COPY.arcade;
  const totalEntries = Number(stats?.totalEntries || 0);
  const hasGuide = Boolean(stats?.guideHtml);
  const rec = resolveCardRecord(game, stats);
  const hasTop = rec.hasTop;
  const savedSlot = getPreferredGameSave(game.id);
  const saveSummary = savedSlot && game.formatSaveSlot ? game.formatSaveSlot(savedSlot.data) : '';

  return html`
    <article class="arcade-card" data-theme="${game.theme || 'sakura'}">
      <div class="arcade-poster" data-play-game="${game.id}">
        ${renderCoverArtwork(game)}

        <div class="poster-top">
          <span class="cover-chips">
            <span class="cover-chip">${game.tag}</span>
            <span class="cover-chip is-mono">${game.variantLabel}</span>
            ${savedSlot
              ? html`
                  <span
                    class="cover-chip is-save"
                    data-tip="${c.resumeCardTip(saveSummary)}"
                    data-tip-pos="bottom"
                  >
                    ${c.resumeCardBadge}
                  </span>
                `
              : ''}
          </span>

          <div class="poster-record ${hasTop ? 'has-top' : ''}">
            ${catalogLoading && !stats
              ? html`<span class="record-loading">…</span>`
              : html`
                  <span class="record-trophy" aria-hidden="true">
                    <yukilog-icon name="trophy" size="13"></yukilog-icon>
                  </span>
                  <span class="record-main">
                    ${hasTop
                      ? rec.topVariantLabel
                        ? c.topRecordWithVariant(
                            rec.topVariantLabel,
                            rec.topNickname,
                            formatArcadeNumber(rec.topScore),
                            game.scoreUnit,
                          )
                        : c.topRecord(
                            rec.topNickname,
                            formatArcadeNumber(rec.topScore),
                            game.scoreUnit,
                          )
                      : c.topRecordEmpty}
                  </span>
                  ${totalEntries > 0
                    ? html`<span class="record-count">${c.entriesStat(totalEntries)}</span>`
                    : ''}
                `}
          </div>
        </div>

        <div class="poster-bottom">
          <div class="poster-meta">
            <div class="arcade-title-row">
              <span class="game-icon-chip" aria-hidden="true">
                <yukilog-icon name="${game.icon}" size="18"></yukilog-icon>
              </span>
              <h2 class="game-title"><span>${game.title}</span></h2>
            </div>
            <p class="game-subtitle">${game.subtitle}</p>
          </div>

          <div class="arcade-actions">
            ${hasGuide
              ? html`
                  <yukilog-button
                    tone="secondary"
                    size="md"
                    icon
                    pill
                    class="poster-btn-guide"
                    data-guide-game="${game.id}"
                    data-tip="${c.guideTip}"
                    aria-label="${c.guideTip}"
                  >
                    <yukilog-icon name="book" size="14"></yukilog-icon>
                  </yukilog-button>
                `
              : ''}
            <yukilog-button
              tone="secondary"
              size="md"
              pill
              class="poster-btn-lb"
              data-lb-game="${game.id}"
            >
              <yukilog-icon name="trophy" size="14"></yukilog-icon>
              <span>${c.leaderboardBtn}</span>
            </yukilog-button>
            <yukilog-button
              tone="primary"
              size="md"
              pill
              class="poster-btn-play"
              data-play-game="${game.id}"
            >
              <yukilog-icon name="play" size="14"></yukilog-icon>
              <span>${c.playBtn}</span>
            </yukilog-button>
          </div>
        </div>
      </div>
    </article>
  `;
}

export function renderPlayableGrid({
  host,
  pagerHost,
  headStat,
  mobileNote,
  games,
  enabledCount,
  page,
  pageSize,
  catalogById,
  catalogLoading,
  signal,
  onOpenGuide,
  onOpenLeaderboard,
  onPlayGame,
  onPageChange,
}) {
  if (!host) return { page, totalPages: 1 };
  const c = PUBLIC_COPY.arcade;
  const hiddenDesktopCount = Math.max(0, enabledCount - games.length);

  if (headStat) headStat.textContent = c.totalGamesStat(games.length);
  if (mobileNote) {
    mobileNote.hidden = hiddenDesktopCount === 0;
    if (hiddenDesktopCount > 0) {
      mobileNote.textContent = c.mobileDesktopOnlyNote(hiddenDesktopCount);
    }
  }

  if (games.length === 0) {
    host.classList.add('is-single');
    renderInto(host, html`<yukilog-empty text="${c.lobbyEmpty}" variant="surface"></yukilog-empty>`);
    pagerHost?.replaceChildren();
    return { page: 1, totalPages: 1 };
  }

  const totalPages = Math.max(1, Math.ceil(games.length / pageSize));
  const clampedPage = Math.max(1, Math.min(page, totalPages));
  const start = (clampedPage - 1) * pageSize;
  const pageGames = games.slice(start, start + pageSize);
  host.classList.toggle('is-single', pageGames.length === 1 && totalPages === 1);

  const byId = new Map(games.map((g) => [g.id, g]));
  renderInto(
    host,
    html`${pageGames.map((game) =>
      renderGameCard(game, {
        stats: catalogById.get(game.id) || null,
        catalogLoading,
      }),
    )}`,
  );

  const opts = { signal };
  for (const btn of host.querySelectorAll('[data-guide-game]')) {
    btn.addEventListener(
      'click',
      (event) => {
        event.stopPropagation();
        const game = byId.get(btn.dataset.guideGame);
        if (game) onOpenGuide?.(game);
      },
      opts,
    );
  }

  for (const btn of host.querySelectorAll('[data-lb-game]')) {
    btn.addEventListener(
      'click',
      (event) => {
        event.stopPropagation();
        const game = byId.get(btn.dataset.lbGame);
        if (!game) return;
        const stats = catalogById.get(game.id) || null;
        const rec = resolveCardRecord(game, stats);
        onOpenLeaderboard?.(game, {
          initialVariant: rec.hasTop ? rec.topVariant : getLastVariant(game.id, game.defaultVariant),
        });
      },
      opts,
    );
  }

  for (const el of host.querySelectorAll('[data-play-game]')) {
    el.addEventListener(
      'click',
      (event) => {
        if (event.target?.closest?.('[data-lb-game], [data-guide-game]')) return;
        event.stopPropagation();
        const game = byId.get(el.dataset.playGame);
        if (game) onPlayGame?.(game);
      },
      opts,
    );
  }

  if (pagerHost) {
    if (totalPages > 1) {
      renderInto(
        pagerHost,
        html`<yukilog-pager page="${clampedPage}" total-pages="${totalPages}" scope="arcade-lobby"></yukilog-pager>`,
      );
      pagerHost.querySelector('yukilog-pager')?.addEventListener(
        'page-change',
        (event) => {
          const next = Number(event.detail?.page);
          if (next && next !== clampedPage) {
            onPageChange?.(next);
          }
        },
        opts,
      );
    } else {
      pagerHost.replaceChildren();
    }
  }

  return { page: clampedPage, totalPages };
}
