/**
 * 《夜樱 1999 · 星夜尖塔》纯无状态视图模板模块：
 * - 负责主舞台外壳、角色骨架、状态芯片、卡牌按钮、战利品/篝火幕间页、牌堆弹窗与结算卡；
 * - 零内部状态、零事件监听，确保宿主组件 sakura-1999.js 保持精炼清晰。
 */

import { html, renderInto } from '../../../../shared/core/html.js';
import { ARCADE_1999_COPY } from '../../copy/arcade-1999.js';
import { FLOORS_1999, MAX_FLOOR_1999, findCard1999, findRelic1999, formatCardDesc, getCardSpec } from './cards.js';
import { renderCampfireSvg, renderCardIconSvg, renderEnemySvg, renderRelicSvg } from './sprites.js';

export function renderStatuses(entity, isPlayer = false) {
  const s = ARCADE_1999_COPY.statuses;
  const items = [];
  if (entity.strength > 0) items.push({ cls: 'is-str', label: `${s.strength.name} +${entity.strength}`, tip: s.strength.tip(entity.strength) });
  if (entity.thorns > 0) items.push({ cls: 'is-thorns', label: `${s.thorns.name} ${entity.thorns}`, tip: s.thorns.tip(entity.thorns) });
  if (isPlayer && entity.echoNext > 0) items.push({ cls: 'is-echo', label: `${s.echo.name} ×${entity.echoNext}`, tip: s.echo.tip() });
  if (entity.vulnerable > 0) items.push({ cls: 'is-vuln', label: `${s.vulnerable.name} ${entity.vulnerable}`, tip: s.vulnerable.tip(entity.vulnerable) });
  if (entity.weak > 0) items.push({ cls: 'is-weak', label: `${s.weak.name} ${entity.weak}`, tip: s.weak.tip(entity.weak) });
  if (!isPlayer && entity.burn > 0) items.push({ cls: 'is-burn', label: `${s.burn.name} ${entity.burn}`, tip: s.burn.tip(entity.burn) });
  if (items.length === 0) return html``;
  return html`<div class="status-row">${items.map((st) => html`<span class="status-chip ${st.cls}" data-tip="${st.tip}">${st.label}</span>`)}</div>`;
}

export function renderCardButton(
  cardInst,
  { playable = true, staticView = false, kbd = '', dataAttr = '', handIdx = -1, preview = null } = {},
) {
  const def = findCard1999(cardInst.id);
  if (!def) return html``;
  const spec = getCardSpec(def, cardInst.upgraded);
  const c = ARCADE_1999_COPY;
  const desc = formatCardDesc(def, cardInst.upgraded, preview);
  const descMod = preview?.mod === 'up' ? 'is-boosted' : preview?.mod === 'down' ? 'is-weakened' : '';
  const isHand = handIdx >= 0;
  return html`
    <button
      type="button"
      class="card-item type-${def.type} rarity-${def.rarity} ${cardInst.upgraded ? 'is-upgraded' : ''} ${!playable ? 'is-unplayable' : ''} ${staticView ? 'is-static' : ''} ${isHand ? 'is-hand-card' : ''}"
      ${isHand ? html`data-hand-idx="${handIdx}"` : ''}
      ${dataAttr ? html`data-card-action="${dataAttr}"` : ''}
      ${!playable && !staticView ? 'aria-disabled="true"' : ''}
    >
      <span class="card-cost ${spec.cost === 0 ? 'is-zero' : ''}">${spec.cost}</span>
      ${kbd ? html`<span class="card-kbd">${kbd}</span>` : ''}
      <div class="card-banner">
        <span class="card-name">${def.name}${cardInst.upgraded ? '+' : ''}</span>
      </div>
      <div class="card-art">${renderCardIconSvg(def.icon, { size: 38 })}</div>
      <div class="card-ribbon">${c.cardTypes[def.type]} · ${c.archetypes[def.archetype]}${def.exhaust ? ` · ${c.exhaustTag}` : ''}</div>
      <div class="card-body">
        <p class="card-desc ${descMod}">${desc}</p>
      </div>
    </button>
  `;
}

export function renderSpireShellTemplate() {
  const c = ARCADE_1999_COPY;
  return html`
    <div class="spire-shell arcade-dark-scope" id="spire-shell" aria-label="${c.stageAria}">
      <div class="stage-scenery" aria-hidden="true"></div>

      <header class="spire-topbar">
        <div class="topbar-left">
          <yukilog-segmented id="seg-mode" tone="ink" value="classic" data-tip="${c.modeTip}" data-tip-pos="bottom"></yukilog-segmented>
          <div class="floor-title-group">
            <yukilog-badge id="floor-kind-badge" size="xs" tone="primary">F1</yukilog-badge>
            <span class="floor-title" id="floor-title"></span>
          </div>
        </div>
        <nav class="spire-track" id="spire-track" aria-label="${c.spireTrackAria}"></nav>
        <div class="topbar-right">
          <span class="turn-chip" id="turn-chip"></span>
          <div class="relic-tray" id="relic-tray"></div>
          <yukilog-button id="btn-open-deck" size="sm" tone="ghost" pill data-tip="${c.deckBtnTip}" data-tip-pos="bottom"><yukilog-icon name="book" size="14"></yukilog-icon><span id="btn-deck-label">${c.deckBtnLabel(10)}</span></yukilog-button>
          <yukilog-button id="btn-audio" size="sm" tone="ghost" icon pill data-tip="${c.audioOnTip}" data-tip-pos="bottom" aria-label="${c.audioOnTip}"><yukilog-icon name="music" size="15"></yukilog-icon></yukilog-button>
        </div>
      </header>

      <div class="combat-banner" id="combat-banner" hidden aria-live="polite"></div>
      <div class="drag-zone-hint" id="drag-zone-hint" hidden aria-live="polite"></div>
      <div class="fx-layer" id="fx-layer" aria-hidden="true"></div>

      <main class="battle-field" id="battle-field"></main>
      <section class="interlude-panel" id="interlude-panel" hidden></section>

      <svg class="aim-arrow-svg" id="aim-arrow-svg" hidden aria-hidden="true"></svg>
      <div class="aim-dmg-badge" id="aim-dmg-badge" hidden aria-hidden="true"></div>

      <footer class="combat-bottom-hud" id="combat-bottom-hud">
        <div class="corner-left">
          <div class="energy-orb" id="energy-orb" data-tip="${c.energyTip(3, 3)}">
            <span class="energy-val" id="energy-val">3/3</span>
            <span class="energy-sub">${c.energyLabel}</span>
          </div>
          <button type="button" class="pile-btn" id="btn-draw-pile" data-tip="${c.drawPileTip}">
            <span>${c.drawPileLabel}</span><strong id="draw-pile-count">0</strong>
          </button>
        </div>

        <div class="hand-fan-zone">
          <div class="hand-tray" id="hand-tray" role="group" aria-label="${c.handAria}"></div>
          <p class="dock-foot-hint">${c.footHintDesktop}</p>
        </div>

        <div class="corner-right">
          <button type="button" class="end-turn-btn" id="btn-end-turn" data-tip="${c.endTurnTip}">
            <span class="end-turn-text">${c.endTurnBtn}</span>
            <span class="end-turn-kbd">E / Space</span>
          </button>
          <button type="button" class="pile-btn" id="btn-discard-pile" data-tip="${c.discardPileTip}">
            <span>${c.discardPileLabel}</span><strong id="discard-pile-count">0</strong>
          </button>
        </div>
      </footer>

      <div class="modal-overlay" id="pile-modal" hidden></div>
      <div class="modal-overlay" id="result-overlay" hidden></div>
    </div>
  `;
}

export function renderBattleFieldSkeleton(engine, poses) {
  const c = ARCADE_1999_COPY;
  return html`
    <div class="hero-side" id="hero-drop-zone">
      <div class="actor-stage hero-actors">
        <span class="floor-shadow is-hero" aria-hidden="true"></span>
        <span class="drop-ring is-hero" aria-hidden="true"></span>
        <button type="button" class="hero-sprite-btn" id="btn-pet-lya" data-tip="${c.heroPetHint}" aria-label="${c.heroName}">
          <span class="lya-sprite ${poses.lya !== 'idle' ? `is-${poses.lya}` : ''}" id="lya-sprite"></span>
        </button>
        <button type="button" class="hero-sprite-btn" id="btn-pet-cat" data-tip="${c.heroPetHint}" aria-label="${c.catName}">
          <span class="cat-sprite ${poses.cat !== 'idle' ? `is-${poses.cat}` : ''}" id="cat-sprite"></span>
        </button>
      </div>
      <div class="unit-hud">
        <div class="unit-hud-head">
          <span class="unit-name">${c.heroName}</span>
          <span id="hero-block-slot"></span>
        </div>
        <div class="hp-bar-wrap">
          <div class="hp-bar-fill" id="hero-hp-fill"></div>
          <span class="hp-bar-text" id="hero-hp-text"></span>
        </div>
        <div id="hero-status-slot"></div>
      </div>
    </div>

    <div class="enemy-side">
      ${engine.enemies.map((enemy) => {
        const isBoss = enemy.tier === 'boss';
        return html`
          <button
            type="button"
            class="enemy-unit ${isBoss ? 'is-boss' : ''}"
            data-enemy-uid="${enemy.uid}"
            data-tip="${c.targetTip}"
          >
            <div class="enemy-head-float" data-slot="intent"></div>
            <div class="enemy-sprite-box">
              <span class="floor-shadow ${isBoss ? 'is-boss' : ''}" aria-hidden="true"></span>
              <span class="drop-ring is-enemy" aria-hidden="true"></span>
              ${renderEnemySvg(enemy.sprite, { size: isBoss ? 216 : 156 })}
            </div>
            <div class="unit-hud">
              <div class="unit-hud-head">
                <span class="unit-name">${enemy.name}</span>
                <span data-slot="block"></span>
              </div>
              <div class="hp-bar-wrap">
                <div class="hp-bar-fill is-enemy" data-slot="hp-fill"></div>
                <span class="hp-bar-text" data-slot="hp-text"></span>
              </div>
              <div data-slot="statuses"></div>
            </div>
          </button>
        `;
      })}
    </div>
  `;
}

export function renderRewardSheet(engine, formatNum) {
  const c = ARCADE_1999_COPY;
  const recap = engine.lastBattleRecap;
  return html`
    <div class="interlude-sheet">
      <div class="interlude-head">
        <yukilog-badge size="sm" tone="secondary">${c.rewardBadge(engine.floor)}</yukilog-badge>
        <h3 class="interlude-title">${c.rewardTitle}</h3>
        <div class="interlude-pills">
          ${recap.scoreGain > 0 ? html`<yukilog-badge size="xs" tone="primary">${c.rewardScoreGain(formatNum(recap.scoreGain))}</yukilog-badge>` : ''}
          ${recap.flawless ? html`<yukilog-badge size="xs" tone="warn">${c.rewardFlawlessBadge}</yukilog-badge>` : ''}
          ${recap.bloodPetalHeal > 0 ? html`<yukilog-badge size="xs" tone="success">${c.rewardBloodPetalNote(recap.bloodPetalHeal)}</yukilog-badge>` : ''}
        </div>
      </div>
      ${!engine.relicClaimed && engine.relicDraft.length > 0 ? html`
        <section class="reward-section">
          <h4 class="reward-sec-title">${c.rewardRelicHeading}</h4>
          <div class="relic-draft-row">
            ${engine.relicDraft.map((rid) => {
              const r = findRelic1999(rid);
              return r ? html`
                <button type="button" class="relic-choice-btn" data-pick-relic="${rid}">
                  <span class="relic-choice-icon">${renderRelicSvg(r.icon, { size: 24 })}</span>
                  <span class="relic-choice-body"><span class="relic-choice-name">${r.name}</span><span class="relic-choice-desc">${r.desc}</span></span>
                </button>
              ` : '';
            })}
          </div>
        </section>
      ` : ''}
      ${!engine.cardClaimed && engine.rewardDraft.length > 0 ? html`
        <section class="reward-section">
          <h4 class="reward-sec-title">${c.rewardCardHeading}</h4>
          <div class="card-draft-grid">${engine.rewardDraft.map((cid) => renderCardButton({ id: cid, upgraded: false }, { playable: true, dataAttr: `pick-card:${cid}` }))}</div>
        </section>
      ` : ''}
      <div class="reward-actions">
        ${!engine.cardClaimed ? html`<yukilog-button id="btn-skip-card" tone="ghost" size="sm" pill><span>${c.rewardSkipBtn}</span></yukilog-button>` : ''}
      </div>
    </div>
  `;
}

export function renderCampfireSheet(engine, smithMode) {
  const c = ARCADE_1999_COPY;
  const healAmt = Math.round(engine.maxHp * 0.35);
  const upgradable = engine.getUpgradableDeckCards();
  if (smithMode) {
    return html`
      <div class="interlude-sheet">
        <div class="interlude-head">
          <yukilog-badge size="sm" tone="warn">${c.campfireBadge(engine.floor)}</yukilog-badge>
          <h3 class="interlude-title">${c.campfireSmithModalTitle}</h3>
          <p class="interlude-sub">${c.campfireSmithConfirmHint}</p>
        </div>
        <div class="smith-grid">${upgradable.map((card) => renderCardButton({ id: card.id, upgraded: true }, { playable: true, dataAttr: `smith:${card.uid}` }))}</div>
        <div class="reward-actions"><yukilog-button id="btn-smith-back" tone="ghost" size="sm" pill><span>${c.campfireSmithCancel}</span></yukilog-button></div>
      </div>
    `;
  }
  return html`
    <div class="interlude-sheet">
      <div class="interlude-head">
        <yukilog-badge size="sm" tone="warn">${c.campfireBadge(engine.floor)}</yukilog-badge>
        <h3 class="interlude-title">${c.campfireTitle}</h3>
        <p class="interlude-sub">${c.campfireDesc}</p>
      </div>
      <div class="campfire-scene">
        <span class="lya-sprite is-rest" aria-hidden="true"></span>
        ${renderCampfireSvg({ size: 88 })}
        <span class="cat-sprite is-rest" aria-hidden="true"></span>
      </div>
      <div class="campfire-choices">
        <div class="camp-card is-rest">
          <h4>${c.campfireRestTitle}</h4>
          <p>${c.campfireRestDesc(healAmt, engine.hp, engine.maxHp)}</p>
          <yukilog-button id="btn-camp-rest" tone="primary" size="md" pill><yukilog-icon name="heart" size="14"></yukilog-icon><span>${c.campfireRestBtn(healAmt)}</span></yukilog-button>
        </div>
        <div class="camp-card is-smith">
          <h4>${c.campfireSmithTitle}</h4>
          <p>${c.campfireSmithDesc(upgradable.length)}</p>
          <yukilog-button id="btn-camp-smith" tone="secondary" size="md" pill ${upgradable.length === 0 ? 'disabled' : ''}><yukilog-icon name="bolt" size="14"></yukilog-icon><span>${c.campfireSmithBtn}</span></yukilog-button>
        </div>
      </div>
    </div>
  `;
}

export function renderPileSheet(title, list) {
  const c = ARCADE_1999_COPY;
  return html`
    <div class="pile-card-sheet">
      <div class="pile-head">
        <h3 class="pile-title">${title}</h3>
        <yukilog-button id="btn-close-pile" tone="ghost" size="sm" pill><yukilog-icon name="close" size="14"></yukilog-icon><span>${c.pileCloseBtn}</span></yukilog-button>
      </div>
      ${list.length > 0
        ? html`<div class="pile-grid">${list.map((card) => renderCardButton(card, { playable: true, staticView: true }))}</div>`
        : html`<p class="pile-empty">${c.pileEmptyText}</p>`}
    </div>
  `;
}

export function renderResultCard(engine, { formatNum, getModeMeta, durationSec }) {
  const c = ARCADE_1999_COPY;
  const isWin = engine.phase === 'victory';
  const otherMode = getModeMeta(engine.variant === 'classic' ? 'expert' : 'classic');
  const scoreText = formatNum(engine.score);
  const durText = c.durationUnit(durationSec);
  return html`
    <div class="result-card ${isWin ? 'is-victory' : ''}">
      ${isWin ? renderEnemySvg('eternal_star_dragon', { size: 78 }) : renderCampfireSvg({ size: 64 })}
      <yukilog-badge size="sm" tone="${isWin ? 'warn' : 'danger'}">${isWin ? c.victoryBadge : c.gameOverBadge}</yukilog-badge>
      <h3 class="result-title">${isWin ? c.victoryTitle : c.gameOverTitle}</h3>
      <p class="result-desc">${isWin ? c.victoryDesc(getModeMeta(engine.variant).variantLabel, scoreText) : c.gameOverDesc(engine.floor, engine.kills, scoreText)}</p>
      <div class="recap-grid">
        <div class="recap-pill is-highlight"><span class="recap-k">${c.recapScore}</span><strong class="recap-v">${scoreText}</strong></div>
        <div class="recap-pill"><span class="recap-k">${c.recapFloor}</span><strong class="recap-v">${c.floorUnit(engine.floor, MAX_FLOOR_1999)}</strong></div>
        <div class="recap-pill"><span class="recap-k">${c.recapKills}</span><strong class="recap-v">${c.killsUnit(engine.kills)}</strong></div>
        <div class="recap-pill"><span class="recap-k">${c.recapHp}</span><strong class="recap-v">${c.hpUnit(engine.hp, engine.maxHp)}</strong></div>
        <div class="recap-pill"><span class="recap-k">${c.recapBuild}</span><strong class="recap-v">${c.recapBuildVal(engine.deck.length, engine.relics.length)}</strong></div>
        <div class="recap-pill"><span class="recap-k">${c.recapTime}</span><strong class="recap-v">${c.recapTimeVal(durText, engine.turns)}</strong></div>
      </div>
      <div class="result-actions">
        ${engine.score > 0 ? html`<yukilog-button id="btn-res-submit" tone="primary" size="md" pill><yukilog-icon name="trophy" size="14"></yukilog-icon><span>${c.overlaySubmitBtn}</span></yukilog-button>` : ''}
        <yukilog-button id="btn-res-retry" tone="ink" size="md" pill><yukilog-icon name="refresh" size="14"></yukilog-icon><span>${c.overlayRetryBtn}</span></yukilog-button>
        <yukilog-button id="btn-res-switch" tone="secondary" size="md" pill><yukilog-icon name="shuffle" size="14"></yukilog-icon><span>${c.overlaySwitchModeBtn(otherMode.label)}</span></yukilog-button>
      </div>
    </div>
  `;
}

export function renderSpireTrack(engine) {
  const c = ARCADE_1999_COPY;
  const icons = { boss: '👑', elite: '★', campfire: '🔥', vanguard: '⚔', normal: '' };
  return html`${FLOORS_1999.map((f, idx) => {
    const cleared = f.floor < engine.floor || (engine.cleared && f.floor === MAX_FLOOR_1999);
    const current = !engine.cleared && f.floor === engine.floor;
    const tip = `${c.floorUnit(f.floor, MAX_FLOOR_1999)} · ${c.floors[idx].name}（${c.floorKindTip[f.kind]}）`;
    return html`
      ${idx > 0 ? html`<span class="spire-sep ${cleared ? 'is-cleared' : ''}" aria-hidden="true"></span>` : ''}
      <span class="spire-node is-${f.kind} ${cleared ? 'is-cleared' : ''} ${current ? 'is-current' : ''}" data-tip="${tip}" data-tip-pos="bottom">${icons[f.kind]}${f.floor}</span>
    `;
  })}`;
}

export function renderRelicTray(engine) {
  return html`${engine.relics.map((id) => {
    const relic = findRelic1999(id);
    if (!relic) return '';
    const spent = id === 'phoenix_ember' && engine.phoenixUsed;
    const counter = id === 'hakimi_bell' ? `${engine.attacksPlayedCombat % 3}/3` : '';
    return html`
      <span class="relic-chip ${spent ? 'is-spent' : ''}" data-relic-id="${id}" data-tip="${relic.name}：${relic.desc}" data-tip-pos="bottom">
        ${renderRelicSvg(relic.icon, { size: 18 })}
        ${counter ? html`<span class="relic-counter">${counter}</span>` : ''}
      </span>
    `;
  })}`;
}

/** 原地增量更新血条、护盾、状态与聚光态，绝不重建精灵节点以免打断动画与血条缓动。 */
export function syncCombatArenaDom(host, engine, activeEnemyUid) {
  const c = ARCADE_1999_COPY;
  const heroPct = engine.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((engine.hp / engine.maxHp) * 100))) : 0;
  const heroFill = host.querySelector('#hero-hp-fill');
  if (heroFill) {
    heroFill.style.width = `${heroPct}%`;
    heroFill.classList.toggle('is-low', heroPct <= 30);
  }
  const heroHpText = host.querySelector('#hero-hp-text');
  if (heroHpText) heroHpText.textContent = `♥ ${c.hpUnit(engine.hp, engine.maxHp)}`;
  const heroBlock = host.querySelector('#hero-block-slot');
  if (heroBlock) {
    renderInto(
      heroBlock,
      engine.block > 0 ? html`<span class="block-pill" data-tip="${c.statuses.block.tip(engine.block)}">🛡 ${engine.block}</span>` : html``,
    );
  }
  const heroStatus = host.querySelector('#hero-status-slot');
  if (heroStatus) renderInto(heroStatus, renderStatuses(engine, true));

  const selected = engine.getSelectedEnemy();
  const livingCount = engine.getLivingEnemies().length;
  for (const enemy of engine.enemies) {
    const unit = host.querySelector(`[data-enemy-uid="${enemy.uid}"]`);
    if (!unit) continue;
    const pct = enemy.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((enemy.hp / enemy.maxHp) * 100))) : 0;
    const isTarget = !enemy.dead && selected?.uid === enemy.uid;
    const intent = engine.getEnemyIntentInfo(enemy);

    unit.classList.toggle('is-targeted', isTarget);
    unit.classList.toggle('is-dead', enemy.dead);
    unit.classList.toggle('is-turn-active', activeEnemyUid === enemy.uid && !enemy.dead);
    unit.classList.toggle('is-turn-waiting', Boolean(activeEnemyUid) && activeEnemyUid !== enemy.uid && !enemy.dead);
    unit.setAttribute('data-tip', enemy.dead ? enemy.name : c.targetTip);

    const intentSlot = unit.querySelector('[data-slot="intent"]');
    if (intentSlot) {
      const intentSig = enemy.dead
        ? 'dead'
        : `${intent.kind}|${intent.icon}|${intent.label}|${intent.tip}|${isTarget && livingCount > 1 ? 1 : 0}`;
      if (intentSlot.dataset.sig !== intentSig) {
        intentSlot.dataset.sig = intentSig;
        renderInto(
          intentSlot,
          html`
            ${!enemy.dead ? html`<span class="intent-pill is-${intent.kind}" data-tip="${intent.tip}"><span>${intent.icon}</span><span>${intent.label}</span></span>` : ''}
            ${isTarget && livingCount > 1 ? html`<span class="target-reticle">${c.targetActiveBadge}</span>` : ''}
          `,
        );
      }
    }

    const blkSlot = unit.querySelector('[data-slot="block"]');
    if (blkSlot) {
      renderInto(
        blkSlot,
        enemy.block > 0 ? html`<span class="block-pill" data-tip="${c.statuses.block.tip(enemy.block)}">🛡 ${enemy.block}</span>` : html``,
      );
    }

    const fill = unit.querySelector('[data-slot="hp-fill"]');
    if (fill) fill.style.width = `${pct}%`;
    const hpTxt = unit.querySelector('[data-slot="hp-text"]');
    if (hpTxt) hpTxt.textContent = c.hpUnit(enemy.hp, enemy.maxHp);
    const stSlot = unit.querySelector('[data-slot="statuses"]');
    if (stSlot) renderInto(stSlot, renderStatuses(enemy, false));
  }
}

/** 渲染底部手牌扇面、星能晶球与牌堆计数，并按需触发新回合逐张发牌动效。 */
export function syncHandDockDom(hud, engine, { busy = false, dealAnim = false } = {}) {
  const c = ARCADE_1999_COPY;
  const orb = hud.querySelector('#energy-orb');
  if (orb) {
    orb.classList.toggle('is-empty', engine.energy <= 0);
    orb.setAttribute('data-tip', c.energyTip(engine.energy, engine.maxEnergy));
  }
  const setText = (sel, val) => {
    const el = hud.querySelector(sel);
    if (el) el.textContent = String(val);
  };
  setText('#energy-val', `${engine.energy}/${engine.maxEnergy}`);
  setText('#draw-pile-count', engine.drawPile.length);
  setText('#discard-pile-count', engine.discardPile.length);

  const tray = hud.querySelector('#hand-tray');
  if (!tray) return;
  const target = engine.getSelectedEnemy();
  const n = engine.hand.length;
  renderInto(
    tray,
    html`${engine.hand.map((card, idx) =>
      renderCardButton(card, {
        playable: !busy && engine.canPlayHandIndex(idx),
        kbd: idx < 9 ? String(idx + 1) : '',
        handIdx: idx,
        preview: engine.previewCardDamage(card, target),
      }),
    )}`,
  );

  // 计算杀戮尖塔式扇面弧线角度、抛物线落差与多牌重叠
  const mid = (n - 1) / 2;
  const angleStep = n <= 1 ? 0 : Math.min(4.2, 22 / Math.max(4, n));
  const arcStep = n <= 1 ? 0 : Math.min(4.5, 22 / Math.max(4, n));
  const overlap = n <= 5 ? -6 : -Math.min(48, 8 + (n - 5) * 10);
  tray.style.setProperty('--fan-overlap', `${overlap}px`);
  tray.querySelectorAll('.card-item[data-hand-idx]').forEach((el, idx) => {
    const offset = idx - mid;
    el.style.setProperty('--fan-rot', `${(offset * angleStep).toFixed(2)}deg`);
    el.style.setProperty('--fan-y', `${(offset * offset * arcStep).toFixed(1)}px`);
    el.style.setProperty('--fan-idx', String(idx));
    if (dealAnim) {
      el.style.setProperty('--deal-delay', `${idx * 65}ms`);
      el.classList.add('is-dealing');
      el.addEventListener('animationend', () => el.classList.remove('is-dealing'), { once: true });
    }
  });
}

/** 同步顶栏当前层名、层类型徽章、Boss 舞台红晕与回合连击芯片。 */
export function syncArenaHeaderDom(root, engine) {
  const c = ARCADE_1999_COPY;
  const floorSpec = FLOORS_1999[engine.floor - 1] || FLOORS_1999[0];
  const copyFloor = c.floors[engine.floor - 1] || c.floors[0];
  root.querySelector('#spire-shell')?.classList.toggle('is-boss-stage', floorSpec.kind === 'boss');

  const titleEl = root.querySelector('#floor-title');
  if (titleEl) titleEl.textContent = `${c.floorUnit(engine.floor, MAX_FLOOR_1999)} · ${copyFloor.name}`;

  const badge = root.querySelector('#floor-kind-badge');
  if (badge) {
    const tones = { boss: 'danger', elite: 'warn', campfire: 'success', vanguard: 'secondary', normal: 'primary' };
    badge.setAttribute('tone', tones[floorSpec.kind] || 'primary');
    badge.textContent =
      floorSpec.kind === 'boss'
        ? c.bossBadge
        : floorSpec.kind === 'elite'
          ? c.eliteBadge
          : c.floorShort(engine.floor);
  }

  const turnChip = root.querySelector('#turn-chip');
  if (turnChip) {
    turnChip.hidden = engine.phase !== 'combat';
    turnChip.textContent =
      engine.cardsPlayedThisTurn > 0
        ? `${c.turnsUnit(engine.combatTurn)} · ${c.comboCountBadge(engine.cardsPlayedThisTurn)}`
        : c.turnsUnit(engine.combatTurn);
  }
}
