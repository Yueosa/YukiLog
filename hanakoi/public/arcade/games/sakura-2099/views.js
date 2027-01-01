/**
 * 《夜樱 2099》纯视图渲染模块（零状态、零副作用、零引擎引用）。
 * - 收敛选武卡片、进化进度条、波次/派生/Boss 抽卡弹窗、右栏构筑列表与战败复盘卡；
 * - 所有进度条宽度改由调用方通过 DOM `data-bar-pct` 写入 `style.width`，彻底杜绝静态内联 `style="..."`。
 */

import { html } from '../../../../shared/core/html.js';
import { ARCADE_2099_COPY } from '../../copy/arcade-2099.js';
import {
  BRANCH_ULTIMATE_THRESHOLD,
  BRANCH_UNLOCK_THRESHOLD,
  findCard2099,
  findRelic2099,
} from './cards.js';
import { WEAPONS_2099, findBranch2099, findWeapon2099, getWeaponBranches2099 } from './weapons.js';

export function formatStatValue(key, stats) {
  if (!stats) return '—';
  switch (key) {
    case 'damage': return String(stats.damage);
    case 'fireRate': return `${stats.fireRate.toFixed(2)}/s`;
    case 'critChance': return `${Math.round(stats.critChance * 100)}%`;
    case 'projectiles': return String(stats.projectiles);
    case 'pierce': return String(stats.pierce);
    case 'bounce': return String(stats.bounce);
    case 'prismForks': return String(stats.prismForks);
    case 'maxHeat': return `${stats.maxHeat.toFixed(1)}×`;
    case 'knockback': return String(stats.knockback);
    case 'waveWidth': return stats.branchId === 'wave_kame' ? `${stats.waveKameWidth}px` : `${stats.waveWidth}°`;
    case 'blastRadius': return `${stats.blastRadius}px`;
    case 'burnDps': return `${stats.burnDps}/s`;
    case 'chainCount': return String(stats.chainCount);
    case 'shockAmp': return `+${Math.round(stats.shockAmp * 100)}%`;
    default: return '—';
  }
}

export function rarityTone(rarity) {
  if (rarity === 'mythic') return 'warn';
  if (rarity === 'epic') return 'secondary';
  if (rarity === 'rare') return 'primary';
  return 'default';
}

export function weaponBadgeTone(tone) {
  return tone === 'accent' ? 'primary' : tone || 'primary';
}

function renderRatingDots(score) {
  return html`
    <span class="rating-dots" aria-hidden="true">
      ${[1, 2, 3, 4, 5].map((i) => html`<span class="rating-dot ${i <= score ? 'is-on' : ''}"></span>`)}
    </span>
  `;
}

export function renderWeaponGridView() {
  const c = ARCADE_2099_COPY;
  return html`
    ${WEAPONS_2099.map(
      (w) => html`
        <button
          type="button"
          class="weapon-card tone-${w.tone}"
          data-weapon-id="${w.id}"
          data-pick-weapon="${w.id}"
        >
          <div class="weapon-card-head">
            <span class="weapon-glyph" aria-hidden="true">${w.glyph}</span>
            <div class="weapon-name-col">
              <strong class="weapon-name">${w.name}</strong>
              <yukilog-badge size="xs" tone="${weaponBadgeTone(w.tone)}">${w.role}</yukilog-badge>
            </div>
          </div>
          <p class="weapon-desc">${w.desc}</p>
          <div class="weapon-ratings">
            <span class="rating-row"><em>${c.ratingSingle}</em>${renderRatingDots(w.ratings.single)}</span>
            <span class="rating-row"><em>${c.ratingCrowd}</em>${renderRatingDots(w.ratings.crowd)}</span>
            <span class="rating-row"><em>${c.ratingControl}</em>${renderRatingDots(w.ratings.control)}</span>
          </div>
          <div class="weapon-meta">
            <span>${c.selectBranchesPrefix}${w.branches}</span>
            <span>${c.selectOverdrivePrefix}${w.overdrive}</span>
          </div>
        </button>
      `,
    )}
  `;
}

export function renderEvoPanelView(weaponId, branchId, stats) {
  const c = ARCADE_2099_COPY;
  const branch = findBranch2099(branchId);
  const isUlt = Boolean(branch && stats.branchUltimate);
  let labelText = '';
  let pct = 0;
  let stateClass = 'is-base';

  if (!branch) {
    const cur = Math.min(BRANCH_UNLOCK_THRESHOLD, stats.weaponUpgradeCount || 0);
    labelText = c.evoPhaseUnlockLabel(cur, BRANCH_UNLOCK_THRESHOLD);
    pct = Math.round((cur / BRANCH_UNLOCK_THRESHOLD) * 100);
    stateClass = 'is-base';
  } else if (!isUlt) {
    const cur = Math.min(BRANCH_ULTIMATE_THRESHOLD, stats.branchCardCount || 0);
    labelText = c.evoPhaseUltimateLabel(cur, BRANCH_ULTIMATE_THRESHOLD);
    pct = Math.round((cur / BRANCH_ULTIMATE_THRESHOLD) * 100);
    stateClass = 'is-branch';
  } else {
    labelText = c.evoPhaseMaxLabel;
    pct = 100;
    stateClass = 'is-ultimate';
  }

  const routes = branch ? [branch] : getWeaponBranches2099(weaponId);

  return {
    pct,
    content: html`
      <div class="rail-evo-head">
        <span class="rail-evo-phase">${labelText}</span>
        <span class="rail-evo-pct">${pct}%</span>
      </div>
      <div class="rail-evo-track">
        <div class="rail-evo-fill ${stateClass}" id="rail-evo-fill"></div>
      </div>
      <div class="rail-evo-routes">
        ${!branch
          ? routes.map(
              (b) => html`
                <span class="rail-evo-chip" data-tip="${b.tagline}：${b.desc}" data-tip-pos="left">
                  ${b.name}
                </span>
              `,
            )
          : html`
              <span
                class="rail-evo-chip ${isUlt ? 'is-awakened' : 'is-next-ult'}"
                data-tip="${branch.ultimateDesc}"
                data-tip-pos="left"
              >
                ✦ ${branch.ultimateName}
              </span>
            `}
      </div>
    `,
  };
}

export function renderBuildListView(cardCounts, ownedRelics, stats) {
  const c = ARCADE_2099_COPY;
  const synergies = stats?.synergies || [];
  const evoSet = new Set(stats?.evolvedUniversals || []);
  const relics = [...ownedRelics.entries()]
    .map(([id, lv]) => ({ relic: findRelic2099(id), lv }))
    .filter((item) => item.relic);
  const cards = [...cardCounts.entries()]
    .map(([id, count]) => ({
      card: findCard2099(id),
      count,
      evolved: evoSet.has(id),
    }))
    .filter((item) => item.card)
    .sort((a, b) => {
      const rank = (it) => (it.evolved ? 0 : it.card.scope === 'branch' ? 1 : it.card.scope === 'weapon' ? 2 : 3);
      return rank(a) - rank(b) || b.count - a.count;
    });

  if (cards.length === 0 && relics.length === 0 && synergies.length === 0) {
    return html`<p class="build-empty">${c.buildEmpty}</p>`;
  }

  return html`
    ${synergies.map(
      (syn) => html`
        <div class="build-item is-synergy" data-tip="${syn.desc}" data-tip-pos="left">
          <span class="build-icon" aria-hidden="true">
            <yukilog-icon name="trophy" size="14"></yukilog-icon>
          </span>
          <span class="build-name">${syn.name}</span>
          <yukilog-badge size="xs" tone="secondary">${c.synergyTag}</yukilog-badge>
        </div>
      `,
    )}
    ${relics.map(
      ({ relic, lv }) => html`
        <div class="build-item is-mythic" data-tip="${relic.desc}" data-tip-pos="left">
          <span class="build-icon" aria-hidden="true">
            <yukilog-icon name="${relic.icon}" size="14"></yukilog-icon>
          </span>
          <span class="build-name">${relic.name}</span>
          <yukilog-badge size="xs" tone="warn">
            ${lv > 1 ? `Lv.${lv}` : c.relicTag}
          </yukilog-badge>
        </div>
      `,
    )}
    ${cards.map(
      ({ card, count, evolved }) => html`
        <div
          class="build-item is-${card.rarity} is-scope-${card.scope} ${evolved ? 'is-evolved' : ''}"
          data-tip="${evolved && card.evoDesc ? `${card.evoDesc}｜${card.desc}` : card.desc}"
          data-tip-pos="left"
        >
          <span class="build-icon" aria-hidden="true">
            <yukilog-icon name="${card.icon}" size="14"></yukilog-icon>
          </span>
          <span class="build-name">${evolved && card.evoName ? card.evoName : card.name}</span>
          <yukilog-badge size="xs" tone="${evolved ? 'warn' : rarityTone(card.rarity)}">
            ${evolved ? `${c.evoUniversalBadge} ${c.stackBadge(count)}` : c.stackBadge(count)}
          </yukilog-badge>
        </div>
      `,
    )}
  `;
}

export function renderDraftOverlayView({ draft, weaponId, branchId, curStats, cardCounts, ownedRelics }) {
  const c = ARCADE_2099_COPY;
  const kind = draft.kind;
  const isBoss = kind === 'boss';
  const isBranch = kind === 'branch';
  const weapon = findWeapon2099(weaponId);
  const branch = findBranch2099(branchId);

  const headBadgeText = isBranch
    ? c.draftBranchBadge
    : isBoss
      ? c.draftMythicTag
      : c.waveUnit(draft.wave);
  const headTitle = isBranch
    ? c.draftBranchTitle(weapon.name)
    : isBoss
      ? c.draftBossTitle(draft.bossName)
      : c.draftWaveTitle(draft.wave);
  const headLead = isBranch ? c.draftBranchLead : isBoss ? c.draftBossLead : c.draftWaveLead;

  const wUpCount = curStats?.weaponUpgradeCount || 0;
  const bCardCount = curStats?.branchCardCount || 0;
  const isUltDone = Boolean(branch && curStats?.branchUltimate);
  let headerProgText = '';
  let headerProgPct = 0;
  let headerProgState = 'is-base';
  if (kind === 'wave') {
    if (!branch) {
      headerProgText = c.draftHeaderUnlock(wUpCount, BRANCH_UNLOCK_THRESHOLD);
      headerProgPct = Math.min(100, Math.round((wUpCount / BRANCH_UNLOCK_THRESHOLD) * 100));
      headerProgState = 'is-base';
    } else if (!isUltDone) {
      headerProgText = c.draftHeaderUltimate(branch.name, bCardCount, BRANCH_ULTIMATE_THRESHOLD, branch.ultimateName);
      headerProgPct = Math.min(100, Math.round((bCardCount / BRANCH_ULTIMATE_THRESHOLD) * 100));
      headerProgState = 'is-branch';
    } else {
      headerProgText = c.draftHeaderMax(branch.ultimateName);
      headerProgPct = 100;
      headerProgState = 'is-ultimate';
    }
  }

  return html`
    <div class="draft-panel ${isBoss ? 'is-boss' : ''} ${isBranch ? 'is-branch' : ''}">
      <header class="draft-head">
        <yukilog-badge size="sm" tone="${isBoss || isBranch ? 'warn' : 'secondary'}">
          ${headBadgeText}
        </yukilog-badge>
        <h3 class="draft-title">${headTitle}</h3>
        <p class="draft-lead">${headLead}</p>
        ${headerProgText
          ? html`
              <div class="draft-progress-strip ${headerProgState}">
                <span class="draft-progress-text">${headerProgText}</span>
                <div class="draft-progress-bar">
                  <span class="draft-progress-fill ${headerProgState}" data-bar-pct="${headerProgPct}"></span>
                </div>
              </div>
            `
          : ''}
      </header>

      <div class="draft-cards ${isBranch ? 'is-branch' : ''}">
        ${isBranch
          ? draft.options.map(
              (opt, idx) => html`
                <button
                  type="button"
                  class="draft-card is-branch-card tone-${opt.tone}"
                  data-draft-id="${opt.id}"
                >
                  <div class="draft-card-top">
                    <span class="draft-card-icon" aria-hidden="true">
                      <yukilog-icon name="${opt.icon}" size="18"></yukilog-icon>
                    </span>
                    <div class="draft-card-tags">
                      <yukilog-badge size="xs" tone="${weaponBadgeTone(opt.tone)}">
                        ${c.draftBranchTag}
                      </yukilog-badge>
                    </div>
                  </div>
                  <strong class="draft-card-name">${opt.name}</strong>
                  <span class="draft-branch-tagline">${opt.tagline}</span>
                  <p class="draft-card-desc">${opt.desc}</p>
                  <div class="draft-ult-preview">
                    <strong>${c.draftBranchUltPrefix}${opt.ultimateName}</strong>
                    <span>${opt.ultimateDesc}</span>
                  </div>
                  <div class="draft-card-foot">
                    <span class="draft-card-lv">${opt.shortName}</span>
                    <span class="draft-key-hint" aria-hidden="true">${idx + 1}</span>
                  </div>
                </button>
              `,
            )
          : draft.options.map((opt, idx) => {
              const owned = isBoss ? ownedRelics.get(opt.id) || 0 : cardCounts.get(opt.id) || 0;
              const scopeKey = isBoss ? 'relic' : opt.scope || 'universal';
              const scopeLabel = isBoss
                ? c.draftMythicTag
                : opt.scope === 'branch'
                  ? c.branchCardTag
                  : opt.scope === 'weapon'
                    ? c.weaponCardTag
                    : c.universalCardTag;
              const scopeTone = isBoss
                ? 'warn'
                : opt.scope === 'branch'
                  ? 'primary'
                  : opt.scope === 'weapon'
                    ? 'secondary'
                    : 'success';

              let progText = '';
              let progTone = 'is-subtle';
              let isMilestone = false;

              if (isBoss) {
                progText = c.cardProgRelic;
                progTone = 'is-gold';
              } else if (opt.scope === 'weapon') {
                if (!branch) {
                  const nextW = wUpCount + 1;
                  if (nextW >= BRANCH_UNLOCK_THRESHOLD) {
                    progText = c.cardProgUnlockReady(BRANCH_UNLOCK_THRESHOLD);
                    progTone = 'is-gold';
                    isMilestone = true;
                  } else {
                    progText = c.cardProgUnlock(wUpCount, nextW, BRANCH_UNLOCK_THRESHOLD);
                    progTone = 'is-weapon';
                  }
                } else {
                  progText = c.cardProgWeaponDone;
                  progTone = 'is-subtle';
                }
              } else if (opt.scope === 'branch') {
                if (!isUltDone && branch) {
                  const nextB = bCardCount + 1;
                  if (nextB >= BRANCH_ULTIMATE_THRESHOLD) {
                    progText = c.cardProgUltReady(branch.ultimateName, BRANCH_ULTIMATE_THRESHOLD);
                    progTone = 'is-gold';
                    isMilestone = true;
                  } else {
                    progText = c.cardProgUlt(bCardCount, nextB, BRANCH_ULTIMATE_THRESHOLD);
                    progTone = 'is-branch';
                  }
                } else {
                  progText = c.cardProgUltDone;
                  progTone = 'is-branch';
                }
              } else if (opt.scope === 'universal') {
                if (opt.evoLevel && owned + 1 === opt.evoLevel) {
                  progText = c.cardProgUniReady(opt.evoName, opt.evoDesc);
                  progTone = 'is-gold';
                  isMilestone = true;
                } else if (opt.evoLevel && owned < opt.evoLevel) {
                  progText = c.cardProgUni(owned, owned + 1, opt.evoLevel, opt.evoName);
                  progTone = 'is-universal';
                } else {
                  progText = c.cardProgUniDone(opt.evoName || opt.name);
                  progTone = 'is-gold';
                }
              }

              const alreadyEvolved =
                !isBoss && opt.scope === 'universal' && opt.evoLevel && owned >= opt.evoLevel;

              return html`
                <button
                  type="button"
                  class="draft-card is-${opt.rarity} is-scope-${scopeKey} ${isMilestone ? 'is-evolve-next' : ''}"
                  data-draft-id="${opt.id}"
                >
                  <div class="draft-card-top">
                    <span class="draft-card-icon" aria-hidden="true">
                      <yukilog-icon name="${opt.icon}" size="18"></yukilog-icon>
                    </span>
                    <div class="draft-card-tags">
                      <yukilog-badge size="xs" tone="${scopeTone}">
                        ${scopeLabel}
                      </yukilog-badge>
                      ${isMilestone
                        ? html`<yukilog-badge size="xs" tone="warn">✦ 觉醒</yukilog-badge>`
                        : ''}
                    </div>
                  </div>
                  <strong class="draft-card-name">
                    ${alreadyEvolved && opt.evoName ? `${opt.name} · ${opt.evoName}` : opt.name}
                  </strong>
                  <p class="draft-card-desc">${opt.desc}</p>
                  ${progText
                    ? html`<div class="draft-card-prog ${progTone}">${progText}</div>`
                    : ''}
                  <div class="draft-card-foot">
                    <span class="draft-card-lv">${c.draftLevelNext(owned, owned + 1)}</span>
                    <span class="draft-key-hint" aria-hidden="true">${idx + 1}</span>
                  </div>
                </button>
              `;
            })}
      </div>

      ${kind === 'wave'
        ? html`
            <footer class="draft-foot">
              <yukilog-button
                id="btn-draft-reroll"
                size="sm"
                tone="secondary"
                pill
                ?disabled="${draft.rerollsLeft <= 0}"
              >
                <yukilog-icon name="refresh" size="13"></yukilog-icon>
                <span>
                  ${draft.rerollsLeft > 0 ? c.draftRerollBtn(draft.rerollsLeft) : c.draftRerollUsed}
                </span>
              </yukilog-button>
            </footer>
          `
        : ''}
    </div>
  `;
}

export function renderGameOverView(state, recap, fallbackWeaponId) {
  const c = ARCADE_2099_COPY;
  const wave = state.meta?.wave || 1;
  const kills = state.meta?.kills || 0;
  const scoreText = Number(state.score || 0).toLocaleString('en-US');
  const weapon = findWeapon2099(recap?.weaponId || state.meta?.weapon || fallbackWeaponId);
  const branch = findBranch2099(recap?.branchId || state.meta?.branch || null);
  const weaponDisplay = branch
    ? recap?.branchUltimate
      ? `${weapon.shortName} · ✦${branch.ultimateName}`
      : `${weapon.shortName} · ${branch.name}`
    : weapon.name;
  const dmg = recap?.dmgBreakdown || { main: 1, dot: 0, relic: 0 };
  const totalDmg = Math.max(1, (dmg.main || 0) + (dmg.dot || 0) + (dmg.relic || 0));
  const pct = (v) => Math.round(((v || 0) / totalDmg) * 100);

  return html`
    <div class="gameover-card">
      <h3 class="gameover-title">${c.gameOverTitle}</h3>
      <p class="gameover-desc">${c.gameOverDesc(wave, kills, scoreText)}</p>

      <div class="recap-grid">
        <div class="recap-pill">
          <span class="recap-k">${c.recapWeapon}</span>
          <strong class="recap-v">${weaponDisplay}</strong>
        </div>
        <div class="recap-pill">
          <span class="recap-k">${c.recapBosses}</span>
          <strong class="recap-v">${recap?.bossesKilled || 0}</strong>
        </div>
        <div class="recap-pill">
          <span class="recap-k">${c.recapMaxCrit}</span>
          <strong class="recap-v">${(recap?.maxCrit || 0).toLocaleString('en-US')}</strong>
        </div>
      </div>

      <div class="recap-split">
        <span class="recap-k">${c.recapDamageSplit}</span>
        <div class="recap-bar">
          <span class="recap-seg is-main" data-bar-pct="${pct(dmg.main)}"></span>
          <span class="recap-seg is-dot" data-bar-pct="${pct(dmg.dot)}"></span>
          <span class="recap-seg is-relic" data-bar-pct="${pct(dmg.relic)}"></span>
        </div>
        <div class="recap-legend">
          <span>${c.recapDmgMain} ${pct(dmg.main)}%</span>
          ${dmg.dot > 0 ? html`<span>${c.recapDmgDot} ${pct(dmg.dot)}%</span>` : ''}
          ${dmg.relic > 0 ? html`<span>${c.recapDmgRelic} ${pct(dmg.relic)}%</span>` : ''}
        </div>
      </div>

      <div class="gameover-actions">
        <yukilog-button id="btn-go-submit" tone="primary" size="md" pill>
          <yukilog-icon name="trophy" size="14"></yukilog-icon>
          <span>${c.gameOverSubmitBtn}</span>
        </yukilog-button>
        <yukilog-button id="btn-go-quick" tone="ink" size="md" pill>
          <yukilog-icon name="refresh" size="14"></yukilog-icon>
          <span>${c.gameOverQuickRetryBtn}</span>
        </yukilog-button>
        <yukilog-button id="btn-go-switch" tone="secondary" size="md" pill>
          <yukilog-icon name="gamepad" size="14"></yukilog-icon>
          <span>${c.gameOverRestartBtn}</span>
        </yukilog-button>
      </div>
    </div>
  `;
}
