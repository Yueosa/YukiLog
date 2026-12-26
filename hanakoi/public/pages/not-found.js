/**
 * 公开站标志性「4 [摸摸头头像] 4」治愈彩蛋页：<yukilog-page-not-found>
 * - 通透居中开放舞台（无双层后台卡片套壳）+ 天蓝 × 樱粉柔光氛围；
 * - 中央视觉锚点：巨幅渐变「4」+ 可摸头头像圆环「0」+ 巨幅渐变「4」，点击摸头弹跳腮红、飘落星心粒子并依次弹出 6 枚带真实站标的彩蛋胶囊；
 * - 3 枚主行动胶囊：返回首页 / 全站随机跳转（文章+系列+动态统一随机池）/ 来玩游戏！（直达 /arcade）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { textFromHtml, truncate } from '../../shared/core/format.js';
import {
  animateEntrance,
  isReducedMotion,
  notifyBootPageReady,
  onPageReveal,
} from '../../shared/core/motion.js';
import { navigatePath } from '../../shared/core/router.js';
import { shortDynamicId } from '../../shared/core/yukilog-share.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';

const sheet = await loadStyleSheet(new URL('./not-found.css', import.meta.url));

const PARTICLE_GLYPHS = Object.freeze(['♡', '✦', '✧', '♪']);
const PARTICLE_TONES = Object.freeze(['tone-sakura', 'tone-sky', 'tone-accent', 'tone-gold']);

export class YukilogPageNotFound extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['missing-path'];

  #shellMounted = false;
  #site = null;
  #revealed = isReducedMotion();
  #patCount = 0;
  #unlockedDrops = 0;
  #lastPulsedIdx = -1;
  #randomLoading = false;
  #patTimer = 0;
  #pulseTimers = new Map();
  #particleTimers = new Set();

  set site(val) {
    if (val === this.#site) return;
    this.#site = val || null;
    this.#syncSite();
  }
  get site() {
    return this.#site;
  }

  onConnect() {
    this.#syncDocumentTitle();
    onPageReveal(() => this.#playEntrance(), { signal: this.signal });
    notifyBootPageReady();
  }

  onDisconnect() {
    clearTimeout(this.#patTimer);
    for (const timer of this.#pulseTimers.values()) clearTimeout(timer);
    this.#pulseTimers.clear();
    for (const timer of this.#particleTimers) clearTimeout(timer);
    this.#particleTimers.clear();
  }

  attributeChangedCallback(name, oldVal, nextVal) {
    if (name === 'missing-path') {
      if (oldVal !== nextVal && this.#shellMounted) {
        this.#syncMissingPath();
      }
      return;
    }
    super.attributeChangedCallback(name, oldVal, nextVal);
  }

  #syncDocumentTitle() {
    const siteTitle = this.#site?.siteTitle || COMMON_COPY.brand;
    document.title = `${PUBLIC_COPY.notFound.pageTitle} · ${siteTitle}`;
  }

  #syncSite() {
    this.#syncDocumentTitle();
    const ownerName = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    const avatarUrl = this.#site?.avatarUrl || '';

    const avatar = this.$('#pat-avatar');
    if (avatar) {
      avatar.name = ownerName;
      avatar.alt = ownerName;
      avatar.src = avatarUrl;
    }

    const trigger = this.$('#pat-trigger');
    if (trigger) {
      trigger.setAttribute('aria-label', PUBLIC_COPY.notFound.patAria(ownerName));
    }
  }

  #syncMissingPath() {
    const host = this.$('#missing-path-host');
    if (!host) return;
    const missing = (this.getAttribute('missing-path') || '').trim();
    if (!missing) {
      host.replaceChildren();
      return;
    }
    renderInto(
      host,
      html`
        <div class="missing-path-pill">
          <yukilog-icon name="activity" size="13"></yukilog-icon>
          <span>${PUBLIC_COPY.notFound.missingPathPrefix}</span>
          <code>${missing}</code>
        </div>
      `,
    );
  }

  #playEntrance() {
    if (this.#revealed) return;
    this.#revealed = true;
    const stage = this.$('.not-found-stage');
    stage?.classList.remove('is-staging');

    const blocks = this.$$('.stage-inner > .reveal-block');
    if (blocks.length) {
      animateEntrance(blocks, {
        dx: 0,
        dy: 18,
        stagger: 75,
        duration: 460,
        delayBase: 30,
        scale: 0.985,
      });
    }
  }

  #handlePat() {
    this.#patCount += 1;
    const c = PUBLIC_COPY.notFound;

    const trigger = this.$('#pat-trigger');
    if (trigger) {
      clearTimeout(this.#patTimer);
      trigger.classList.remove('is-patted');
      void trigger.offsetWidth;
      trigger.classList.add('is-patted');
      this.#patTimer = setTimeout(() => {
        trigger.classList.remove('is-patted');
      }, 450);
    }

    const badge = this.$('#pat-count-badge');
    if (badge) {
      badge.hidden = false;
      badge.textContent = c.patCount(this.#patCount);
    }

    const bubble = this.$('#pat-bubble');
    if (bubble && c.patLines.length) {
      bubble.textContent = c.patLines[this.#patCount % c.patLines.length];
    }

    this.#spawnPatParticles();
    this.#popOrPulseDrop();
  }

  #popOrPulseDrop() {
    const c = PUBLIC_COPY.notFound;
    const sites = c.patSites;
    const cloud = this.$('#pat-drops-cloud');
    if (!cloud || !sites.length) return;

    const hint = this.$('#pat-drop-hint');
    if (hint) hint.hidden = true;

    if (this.#unlockedDrops < sites.length) {
      const idx = this.#unlockedDrops;
      const site = sites[idx];
      this.#unlockedDrops += 1;
      cloud.hidden = false;

      const tmp = document.createElement('div');
      renderInto(
        tmp,
        html`
          <a
            class="pat-drop-pill"
            href="${site.url}"
            target="_blank"
            rel="noopener noreferrer"
            data-site-index="${idx}"
            data-tip="${c.offSiteOpenTip(site.name)}"
          >
            <span class="drop-icon-box" aria-hidden="true">
              <yukilog-icon class="drop-fallback-icon" name="${site.fallbackIcon}" size="18"></yukilog-icon>
              ${site.favicons.length
                ? html`<img
                    class="drop-favicon"
                    src="${site.favicons[0]}"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    alt=""
                  >`
                : ''}
            </span>
            <span class="drop-text">
              <strong class="drop-name">${site.name}</strong>
              <span class="drop-desc">${site.desc}</span>
            </span>
            <yukilog-icon class="drop-arrow" name="arrow-up-right" size="14"></yukilog-icon>
          </a>
        `,
      );
      const pill = tmp.firstElementChild;
      if (pill) {
        cloud.append(pill);
        this.#attachFaviconLoader(pill, site.favicons);
      }
      return;
    }

    const pills = [...cloud.querySelectorAll('.pat-drop-pill')];
    if (!pills.length) return;
    let pickIdx = Math.floor(Math.random() * pills.length);
    if (pills.length > 1 && pickIdx === this.#lastPulsedIdx) {
      pickIdx = (pickIdx + 1) % pills.length;
    }
    this.#lastPulsedIdx = pickIdx;
    const target = pills[pickIdx];
    const prevTimer = this.#pulseTimers.get(target);
    if (prevTimer) clearTimeout(prevTimer);
    target.classList.remove('is-pulsing');
    void target.offsetWidth;
    target.classList.add('is-pulsing');
    const timer = setTimeout(() => {
      target.classList.remove('is-pulsing');
      this.#pulseTimers.delete(target);
    }, 680);
    this.#pulseTimers.set(target, timer);
  }

  #attachFaviconLoader(pill, favicons) {
    const img = pill.querySelector('.drop-favicon');
    const fallback = pill.querySelector('.drop-fallback-icon');
    if (!img || !Array.isArray(favicons) || !favicons.length) {
      img?.remove();
      return;
    }

    let idx = 0;
    const advance = () => {
      idx += 1;
      if (idx < favicons.length) {
        img.src = favicons[idx];
      } else {
        img.remove();
        fallback?.classList.remove('is-hidden');
      }
    };

    const markLoaded = () => {
      if (!img.naturalWidth) {
        advance();
        return;
      }
      img.classList.add('is-loaded');
      fallback?.classList.add('is-hidden');
    };

    img.addEventListener('load', markLoaded, { signal: this.signal });
    img.addEventListener('error', advance, { signal: this.signal });
    if (img.complete) {
      if (img.naturalWidth > 0) markLoaded();
      else advance();
    }
  }

  #spawnPatParticles() {
    const host = this.$('#pat-particles');
    if (!host) return;
    const count = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i += 1) {
      const span = document.createElement('span');
      const tone = PARTICLE_TONES[(this.#patCount + i) % PARTICLE_TONES.length];
      const glyph = PARTICLE_GLYPHS[Math.floor(Math.random() * PARTICLE_GLYPHS.length)];
      const dx = Math.round((Math.random() - 0.5) * 140);
      const dy = Math.round(-52 - Math.random() * 48);
      const rot = Math.round((Math.random() - 0.5) * 52);
      const delay = i * 42;

      span.className = `pat-particle ${tone}`;
      span.textContent = glyph;
      span.style.setProperty('--dx', `${dx}px`);
      span.style.setProperty('--dy', `${dy}px`);
      span.style.setProperty('--rot', `${rot}deg`);
      span.style.setProperty('--delay', `${delay}ms`);
      host.append(span);

      const cleanup = () => {
        span.remove();
        clearTimeout(timer);
        this.#particleTimers.delete(timer);
      };
      const timer = setTimeout(cleanup, 1200 + delay);
      this.#particleTimers.add(timer);
      span.addEventListener('animationend', cleanup, { once: true });
    }
  }

  async #openRandomDestination() {
    if (this.#randomLoading) return;
    this.#randomLoading = true;
    const btn = this.$('#btn-random-jump');
    if (btn) btn.loading = true;
    const c = PUBLIC_COPY.notFound;

    try {
      const [artRes, serRes, dynRes] = await Promise.allSettled([
        publicApi.articles({ sort: 'recent', pageSize: 50 }),
        publicApi.seriesList(),
        publicApi.dynamics({ pageSize: 20 }),
      ]);

      const pool = [];
      if (artRes.status === 'fulfilled') {
        for (const item of artRes.value?.items || []) {
          if (!item?.slug) continue;
          pool.push({
            kindLabel: c.randomKindArticle,
            title: item.title || item.slug,
            path: `/articles/${encodeURIComponent(item.slug)}`,
          });
        }
      }
      if (serRes.status === 'fulfilled') {
        for (const item of serRes.value?.items || []) {
          if (!item?.slug) continue;
          pool.push({
            kindLabel: c.randomKindSeries,
            title: item.name || item.title || item.slug,
            path: `/series/${encodeURIComponent(item.slug)}`,
          });
        }
      }
      if (dynRes.status === 'fulfilled') {
        for (const item of dynRes.value?.items || []) {
          const shortId = shortDynamicId(item);
          if (!shortId) continue;
          const preview = truncate(textFromHtml(item.contentHtml || ''), 24);
          pool.push({
            kindLabel: c.randomKindDynamic,
            title: preview || item.mood || c.randomDynamicFallback(shortId),
            path: `/dynamics/${encodeURIComponent(shortId)}`,
          });
        }
      }

      if (!pool.length) {
        const firstRejected = [artRes, serRes, dynRes].find((r) => r.status === 'rejected');
        if (firstRejected) {
          toast.error(firstRejected.reason?.message || COMMON_COPY.status.networkError);
        } else {
          toast.info(c.randomEmpty);
        }
        return;
      }

      const pick = pool[Math.floor(Math.random() * pool.length)];
      toast.info(c.randomToast(pick.kindLabel, pick.title));
      if (pick.path.startsWith('/dynamics/')) {
        // 避开公开动态列表接口 300ms 同 IP 限流窗口，确保落页聚焦零 429
        await new Promise((resolve) => setTimeout(resolve, 340));
        if (!this.isConnected) return;
      }
      navigatePath(pick.path);
    } finally {
      this.#randomLoading = false;
      if (btn) btn.loading = false;
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.notFound;
    const ownerName = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    const avatarUrl = this.#site?.avatarUrl || '';

    return html`
      <main class="not-found-stage ${this.#revealed ? '' : 'is-staging'}">
        <div class="stage-ambient" aria-hidden="true"></div>

        <div class="stage-inner">
          <section class="emblem-404 reveal-block" aria-label="${c.emblemAria}">
            <span class="digit-4 is-left" aria-hidden="true">4</span>

            <div class="pat-orb-wrap">
              <button
                type="button"
                class="pat-orb"
                id="pat-trigger"
                data-tip="${c.patTip}"
                aria-label="${c.patAria(ownerName)}"
              >
                <span class="pat-halo-ring" aria-hidden="true"></span>
                <span class="pat-avatar-frame">
                  <yukilog-avatar
                    id="pat-avatar"
                    size="120"
                    name="${ownerName}"
                    src="${avatarUrl}"
                    alt="${ownerName}"
                  ></yukilog-avatar>
                </span>
                <span class="pat-blush" aria-hidden="true"></span>
                <span class="pat-heart-pill" aria-hidden="true">
                  <yukilog-icon name="heart" size="13"></yukilog-icon>
                </span>
              </button>
              <div class="pat-particles" id="pat-particles" aria-hidden="true"></div>
            </div>

            <span class="digit-4 is-right" aria-hidden="true">4</span>
          </section>

          <section class="speech-block reveal-block">
            <p class="pat-bubble" id="pat-bubble" aria-live="polite">${c.patLines[0]}</p>
            <yukilog-badge id="pat-count-badge" size="xs" tone="secondary" hidden></yukilog-badge>
            <div class="missing-path-host" id="missing-path-host"></div>
          </section>

          <nav class="action-row reveal-block" aria-label="${c.emblemAria}">
            <yukilog-button tone="ink" size="lg" pill href="/" data-spa>
              <yukilog-icon name="home" size="16"></yukilog-icon>
              <span>${c.actionHome}</span>
            </yukilog-button>
            <yukilog-button id="btn-random-jump" tone="primary" size="lg" pill>
              <yukilog-icon name="shuffle" size="16"></yukilog-icon>
              <span>${c.actionRandom}</span>
            </yukilog-button>
            <yukilog-button tone="secondary" size="lg" pill href="/arcade" data-spa>
              <yukilog-icon name="grid-2" size="16"></yukilog-icon>
              <span>${c.actionArcade}</span>
            </yukilog-button>
          </nav>

          <section class="pat-drops-zone reveal-block" aria-label="${c.patDropsAria}">
            <p class="pat-drop-hint" id="pat-drop-hint">${c.patDropHint}</p>
            <div class="pat-drops-cloud" id="pat-drops-cloud" hidden></div>
          </section>
        </div>
      </main>
    `;
  }

  onRendered() {
    this.#syncSite();
    this.#syncMissingPath();

    this.$('#pat-trigger')?.addEventListener('click', () => this.#handlePat(), { signal: this.signal });
    this.$('#btn-random-jump')?.addEventListener('click', () => void this.#openRandomDestination(), {
      signal: this.signal,
    });
  }
}

defineElement('yukilog-page-not-found', YukilogPageNotFound);
