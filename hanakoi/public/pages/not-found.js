/**
 * 公开站治愈系 404「摸摸头」页：<yukilog-page-not-found>
 * - Section 1：交互式「摸摸头」头像舞台（弹跳腮红 + 漂浮星心粒子 + 治愈台词轮播 + 快捷操作）；
 * - Section 2：《夜樱 2048（8×8 + Z 单步撤回）》+ 全站实时数据库排行榜；
 * - Section 3：「迷路传送门」（站内 3 条快捷航道 + 9 个异世界彩蛋传送点）；
 * - 持久化外壳架构，路由更新 missing-path 或异步到达 site 绝不销毁运行中的 2048 棋局。
 */

import '../components/arcade-2048.js';
import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import {
  animateEntrance,
  isReducedMotion,
  notifyBootPageReady,
  onPageReveal,
} from '../../shared/core/motion.js';
import { navigatePath } from '../../shared/core/router.js';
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
  #randomLoading = false;
  #patTimer = 0;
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

    const arcade = this.$('#arcade-2048');
    if (arcade) {
      arcade.site = this.#site;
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
    const page = this.$('.not-found-page');
    page?.classList.remove('is-staging');

    const sections = this.$$('.not-found-page > section');
    if (sections.length) {
      animateEntrance(sections, {
        dx: 0,
        dy: 20,
        stagger: 85,
        duration: 480,
        delayBase: 40,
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
      badge.textContent = c.patCount(this.#patCount);
    }

    const bubble = this.$('#pat-bubble');
    if (bubble && c.patLines.length) {
      bubble.textContent = c.patLines[this.#patCount % c.patLines.length];
    }

    this.#spawnPatParticles();
  }

  #spawnPatParticles() {
    const host = this.$('#pat-particles');
    if (!host) return;
    const count = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i += 1) {
      const span = document.createElement('span');
      const tone = PARTICLE_TONES[(this.#patCount + i) % PARTICLE_TONES.length];
      const glyph = PARTICLE_GLYPHS[Math.floor(Math.random() * PARTICLE_GLYPHS.length)];
      const dx = Math.round((Math.random() - 0.5) * 116);
      const dy = Math.round(-44 - Math.random() * 44);
      const rot = Math.round((Math.random() - 0.5) * 48);
      const delay = i * 45;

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

  async #openRandomArticle() {
    if (this.#randomLoading) return;
    this.#randomLoading = true;
    const heroBtn = this.$('#btn-hero-random');
    const portalBtn = this.$('#btn-portal-random');
    if (heroBtn) heroBtn.loading = true;
    if (portalBtn) portalBtn.disabled = true;

    try {
      const res = await publicApi.articles({ sort: 'recent', pageSize: 50 });
      const items = (res?.items || []).filter((item) => item && item.slug);
      if (!items.length) {
        toast.info(PUBLIC_COPY.notFound.randomEmpty);
        return;
      }
      const pick = items[Math.floor(Math.random() * items.length)];
      toast.info(PUBLIC_COPY.notFound.randomToast(pick.title || pick.slug));
      navigatePath(`/articles/${encodeURIComponent(pick.slug)}`);
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#randomLoading = false;
      if (heroBtn) heroBtn.loading = false;
      if (portalBtn) portalBtn.disabled = false;
    }
  }

  template() {
    if (this.#shellMounted) return null;
    this.#shellMounted = true;
    const c = PUBLIC_COPY.notFound;
    const ownerName = this.#site?.ownerName || PUBLIC_COPY.identity.defaultOwner;
    const avatarUrl = this.#site?.avatarUrl || '';

    return html`
      <main class="not-found-page ${this.#revealed ? '' : 'is-staging'}">
        <section class="hero-section">
          <yukilog-card padding="lg">
            <div class="healing-hero">
              <div class="pat-column">
                <div class="pat-stage-wrap">
                  <button
                    type="button"
                    class="pat-stage"
                    id="pat-trigger"
                    data-tip="${c.patTip}"
                    aria-label="${c.patAria(ownerName)}"
                  >
                    <span class="pat-halo-outer" aria-hidden="true"></span>
                    <span class="pat-halo-inner" aria-hidden="true"></span>
                    <span class="pat-blush" aria-hidden="true"></span>
                    <yukilog-avatar
                      id="pat-avatar"
                      size="xl"
                      name="${ownerName}"
                      src="${avatarUrl}"
                      alt="${ownerName}"
                    ></yukilog-avatar>
                    <span class="pat-hand-pill" aria-hidden="true">
                      <yukilog-icon name="heart" size="12"></yukilog-icon>
                    </span>
                  </button>
                  <div class="pat-particles" id="pat-particles" aria-hidden="true"></div>
                </div>

                <yukilog-badge id="pat-count-badge" tone="secondary" size="sm">
                  ${c.patCount(0)}
                </yukilog-badge>
                <p class="pat-bubble" id="pat-bubble" aria-live="polite">${c.patLines[0]}</p>
              </div>

              <div class="hero-copy">
                <yukilog-badge tone="primary" size="sm">${c.kicker}</yukilog-badge>
                <h1 class="hero-title">${c.heading}</h1>
                <p class="hero-lead">${c.lead}</p>
                <div class="missing-path-host" id="missing-path-host"></div>
                <div class="hero-actions">
                  <yukilog-button tone="ink" size="md" pill href="/" data-spa>
                    <yukilog-icon name="home" size="15"></yukilog-icon>
                    <span>${c.actionHome}</span>
                  </yukilog-button>
                  <yukilog-button id="btn-hero-random" tone="primary" size="md" pill>
                    <yukilog-icon name="shuffle" size="15"></yukilog-icon>
                    <span>${c.actionRandom}</span>
                  </yukilog-button>
                  <yukilog-button tone="secondary" size="md" pill href="/search" data-spa>
                    <yukilog-icon name="search" size="15"></yukilog-icon>
                    <span>${c.actionSearch}</span>
                  </yukilog-button>
                </div>
              </div>
            </div>
          </yukilog-card>
        </section>

        <section class="arcade-section" id="arcade-section">
          <yukilog-arcade-2048 id="arcade-2048"></yukilog-arcade-2048>
        </section>

        <section class="portals-section" id="portals-section">
          <header class="section-head">
            <div class="section-title-row">
              <h2 class="section-title">${c.portalsHeading}</h2>
              <yukilog-badge tone="secondary" size="sm">
                ${c.portalsInSiteLabel} · ${c.portalsOffSiteLabel}
              </yukilog-badge>
            </div>
            <p class="section-subtitle">${c.portalsSubtitle}</p>
          </header>

          <div class="portals-insite-grid" aria-label="${c.portalsInSiteAria}">
            ${c.inSitePortals.map(
              (item) => html`
                <yukilog-card interactive padding="md">
                  ${item.key === 'random'
                    ? html`
                        <button type="button" class="portal-link" id="btn-portal-random">
                          <div class="portal-top">
                            <span class="portal-icon-box" aria-hidden="true">
                              <yukilog-icon name="${item.icon}" size="18"></yukilog-icon>
                            </span>
                            <div class="portal-meta-head">
                              <h3 class="portal-name">${item.title}</h3>
                              <yukilog-badge size="xs" tone="secondary">${item.badge}</yukilog-badge>
                            </div>
                            <yukilog-icon class="portal-arrow" name="arrow-up-right" size="14"></yukilog-icon>
                          </div>
                          <p class="portal-desc">${item.desc}</p>
                        </button>
                      `
                    : html`
                        <a class="portal-link" href="${item.href}" data-spa>
                          <div class="portal-top">
                            <span class="portal-icon-box" aria-hidden="true">
                              <yukilog-icon name="${item.icon}" size="18"></yukilog-icon>
                            </span>
                            <div class="portal-meta-head">
                              <h3 class="portal-name">${item.title}</h3>
                              <yukilog-badge size="xs" tone="primary">${item.badge}</yukilog-badge>
                            </div>
                            <yukilog-icon class="portal-arrow" name="arrow-up-right" size="14"></yukilog-icon>
                          </div>
                          <p class="portal-desc">${item.desc}</p>
                        </a>
                      `}
                </yukilog-card>
              `,
            )}
          </div>

          <div class="portals-offsite-grid" aria-label="${c.portalsOffSiteAria}">
            ${c.offSitePortals.map(
              (item) => html`
                <yukilog-card interactive padding="md">
                  <a
                    class="portal-link is-external"
                    href="${item.url}"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-tip="${c.offSiteOpenTip(item.name)}"
                  >
                    <div class="portal-top">
                      <span class="portal-icon-box" aria-hidden="true">
                        <yukilog-icon name="${item.icon}" size="18"></yukilog-icon>
                      </span>
                      <div class="portal-meta-head">
                        <h3 class="portal-name">${item.name}</h3>
                        <yukilog-badge size="xs" tone="default">${item.badge}</yukilog-badge>
                      </div>
                      <yukilog-icon class="portal-arrow" name="arrow-up-right" size="14"></yukilog-icon>
                    </div>
                    <p class="portal-desc">${item.desc}</p>
                    <span class="portal-host">${item.host}</span>
                  </a>
                </yukilog-card>
              `,
            )}
          </div>
        </section>
      </main>
    `;
  }

  onRendered() {
    this.#syncSite();
    this.#syncMissingPath();

    this.$('#pat-trigger')?.addEventListener('click', () => this.#handlePat(), { signal: this.signal });
    this.$('#btn-hero-random')?.addEventListener('click', () => void this.#openRandomArticle(), {
      signal: this.signal,
    });
    this.$('#btn-portal-random')?.addEventListener('click', () => void this.#openRandomArticle(), {
      signal: this.signal,
    });

    for (const a of this.$$('a.portal-link[data-spa]')) {
      a.addEventListener(
        'click',
        (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          navigatePath(a.getAttribute('href'));
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-page-not-found', YukilogPageNotFound);
