/** 公开站首页：<yukilog-page-home>
 * 像素级还原原版「夜航」杂志纸面美学：
 * 1) 通透全屏首屏（焦点图层精确框选 + 非焦点双层模糊填充/contain + 8 秒淡切 + 逐字樱粉高亮 + 通透深玻璃语录卡与彩色社交图标 + 底部 ENTER）
 * 2) 无框个人身份带（左头像 hover 蓝双环 + 中名字/简介/樱粉特质 + 右 system.log）
 * 3) 左栏：01 联动标题 + 黑底胶囊排序器 + 精选系列大图进度卡（去重同系列章节）+ 奇偶交替杂志式无框文章流（竖图自动收窄）
 * 4) 右栏：顶 2px 深墨细线无框分区（站点信息 2x2 蓝/粉大字 + 最近动态时间线 + 站点脉搏 + 邮件订阅） */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html } from '../../shared/core/html.js';
import { formatDotDate, formatMonthDay, relTime, textFromHtml, truncate } from '../../shared/core/format.js';
import { navigatePath, parseQuery } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { resolveSocialIcon } from '../../shared/components/icon.js';
import { paletteFor } from '../../shared/components/cover.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';
import { countReadChapters, loadSeriesRead, nextUnreadIndex } from '../state/series-read.js';

const SOCIAL_COLORS = Object.freeze([
  '#8fa3b4',
  '#e3a0ae',
  '#7eb6d9',
  '#9ab7ca',
  '#e8a4b4',
  '#d6a1ae',
  '#f0a65a',
]);

const SORT_TITLES = Object.freeze({
  featured: '精选文章',
  popular: '最热文章',
  recent: '最近文章',
});

const STYLES = `
:host {
  display: block;
}

/* ---------- 沉浸式首屏 ---------- */
.hero {
  position: relative;
  display: grid;
  min-height: 100dvh;
  place-items: center;
  overflow: hidden;
  isolation: isolate;
  background:
    radial-gradient(circle at 70% 18%, rgb(74 147 194 / 24%), transparent 46%),
    linear-gradient(180deg, #122539, #0e1d30);
  color: #eef3f8;
}
.hero::before {
  position: absolute;
  z-index: -1;
  inset: 0;
  content: '';
  background: linear-gradient(
    180deg,
    rgb(6 14 26 / 30%),
    rgb(6 14 26 / 8%) 45%,
    rgb(9 17 30 / 42%) 100%
  );
}
/* 三层叠加流动波浪：各自周期/速度/方向不同，与下方纸面无缝衔接（纯 CSS 动画，零 JS 开销） */
.hero-waves {
  position: absolute;
  z-index: 1;
  right: 0;
  bottom: 0;
  left: 0;
  height: 96px;
  overflow: hidden;
  pointer-events: none;
}
.hero-waves .wave {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 200%;
  height: 100%;
  animation: hero-wave-slide linear infinite;
}
.hero-waves .wave-back {
  fill: rgb(255 255 255 / 28%);
  animation-duration: 26s;
  animation-direction: reverse;
}
.hero-waves .wave-mid {
  fill: rgb(255 255 255 / 45%);
  animation-duration: 17s;
}
.hero-waves .wave-front {
  fill: var(--yk-color-page);
  animation-duration: 11s;
}
@keyframes hero-wave-slide {
  to {
    transform: translateX(-50%);
  }
}
.hero-bg-stack {
  position: absolute;
  z-index: -2;
  inset: 0;
}
.hero-bg-static {
  position: absolute;
  z-index: -2;
  inset: 0;
}
.hero-bg-layer {
  position: absolute;
  inset: 0;
  background-position: center;
  background-size: contain;
  background-repeat: no-repeat;
  opacity: 0;
  transition: opacity 1400ms ease;
}
.hero-bg-layer.blur {
  background-size: cover;
  scale: 1.08;
  filter: blur(42px) brightness(0.72);
}
.hero-bg-layer.active {
  opacity: 1;
}
.hero-inner {
  position: relative;
  z-index: 2;
  display: flex;
  width: min(680px, 88vw);
  align-items: center;
  flex-direction: column;
  gap: 5.5vh;
  text-align: center;
}
.hero h1 {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: clamp(30px, 5.2vw, 64px);
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1.15;
  text-shadow: 0 6px 40px rgb(0 0 0 / 50%);
  white-space: nowrap;
}
.hero-char {
  display: inline-block;
  animation: hero-char-in 700ms cubic-bezier(0.22, 0.61, 0.36, 1) both;
  animation-delay: calc(var(--char-index) * 55ms);
}
.hero-char.is-accent {
  color: var(--yk-color-secondary);
}
@keyframes hero-char-in {
  from { opacity: 0; translate: 0 22px; }
  to { opacity: 1; translate: 0 0; }
}
.welcome-quote {
  display: flex;
  max-width: 100%;
  align-items: center;
  flex-direction: column;
  gap: 18px;
  padding: 24px 36px 20px;
  border: 1px solid rgb(255 255 255 / 8%);
  border-radius: 24px;
  background: rgb(6 12 22 / 55%);
  backdrop-filter: blur(8px);
}
.quote-text {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: 17px;
  line-height: 1.9;
  color: rgb(255 255 255 / 88%);
  text-align: center;
}
.social-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px 18px;
}
.social-icon {
  display: grid;
  width: 34px;
  height: 34px;
  place-items: center;
  border-radius: 50%;
  transition: filter 300ms ease, transform 300ms cubic-bezier(0.22, 0.61, 0.36, 1);
}
.social-icon:hover {
  filter: brightness(1.35);
  transform: translateY(-2px) scale(1.1);
}
.enter-button {
  position: absolute;
  inset: auto 0 0 0;
  z-index: 2;
  height: 24vh;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 0 28px;
  border: 0;
  background: none;
  cursor: pointer;
}
.enter-guide {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 6px;
  color: rgb(238 243 248 / 92%);
  pointer-events: none;
  filter: drop-shadow(0 2px 12px rgb(9 17 30 / 65%));
}
.enter-guide span {
  font-family: var(--yk-font-mono);
  font-size: 11px;
  letter-spacing: 0.3em;
  text-indent: 0.3em;
}
.enter-guide yukilog-icon {
  animation: enter-bob 2.4s ease-in-out infinite;
}
@keyframes enter-bob {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(7px); }
}

/* ---------- 个人身份带（无框纸面 + 底边分割线） ---------- */
.grid-identity {
  display: grid;
  width: min(1180px, calc(100% - 64px));
  margin: 0 auto;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 40px;
  align-items: center;
  padding: 44px 0;
  border-bottom: 1px solid var(--yk-color-border);
  scroll-margin-top: 88px;
}
.id-avatar {
  width: 76px;
  height: 76px;
  border-radius: 50%;
  object-fit: cover;
  display: grid;
  place-items: center;
  background: linear-gradient(145deg, var(--yk-color-secondary), var(--yk-color-primary));
  color: #ffffff;
  font-family: var(--yk-font-serif);
  font-size: 28px;
  box-shadow: 0 10px 28px color-mix(in srgb, var(--yk-color-secondary) 22%, transparent);
  transition: box-shadow 350ms ease;
}
.id-avatar:hover {
  box-shadow:
    0 0 0 4px var(--yk-color-page),
    0 0 0 6px var(--yk-color-primary);
}
.id-who {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.id-name {
  margin: 0;
  color: var(--yk-color-ink);
  font-family: var(--yk-font-serif);
  font-size: 24px;
  font-weight: 700;
  line-height: 1.35;
}
.id-bio {
  margin: 0;
  color: var(--yk-color-ink-muted);
  font-size: 14px;
  line-height: 1.8;
}
.id-traits {
  color: var(--yk-color-secondary-strong);
  font-size: 11px;
  letter-spacing: 0.14em;
}
.profile-log {
  margin: 0;
  color: var(--yk-color-ink-muted);
  font-family: var(--yk-font-mono);
  font-size: 11.5px;
  line-height: 1.9;
  text-align: right;
  white-space: pre-line;
}

/* ---------- 正文双栏舞台 ---------- */
.grid-feed-rail {
  display: grid;
  width: min(1180px, calc(100% - 64px));
  margin: 0 auto;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 64px;
  align-items: start;
  padding: 72px 0 96px;
}

/* 01 刊头 + 排序切换 */
.masthead-minimal {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 12px 20px;
  margin-bottom: 40px;
}
.masthead-minimal .kicker {
  margin: 0;
  color: var(--yk-color-secondary-strong);
  font-family: var(--yk-font-mono);
  font-size: 12px;
  letter-spacing: 0.08em;
}
.masthead-minimal h2 {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: 32px;
  font-weight: 700;
}
.sort-tabs {
  display: flex;
  gap: 6px;
  margin: 0 0 0 auto;
  padding: 4px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
}
.sort-tabs button {
  padding: 6px 16px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--yk-color-ink-muted);
  font-size: 12.5px;
  transition: color 250ms ease, background 250ms ease;
}
.sort-tabs button:hover {
  color: var(--yk-color-ink);
}
.sort-tabs button[aria-pressed='true'] {
  background: var(--yk-color-ink);
  color: #ffffff;
}

/* 精选系列大图进度卡 */
.series-spot {
  display: block;
  margin-bottom: 56px;
}
.series-spot-cover {
  display: block;
  overflow: hidden;
  border-radius: 14px;
  aspect-ratio: 21 / 9;
  transition:
    translate 450ms cubic-bezier(0.22, 0.61, 0.36, 1),
    box-shadow 450ms ease;
}
.series-spot-cover img,
.series-spot-fallback {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.series-spot:hover .series-spot-cover {
  translate: 0 -6px;
  box-shadow: 0 22px 44px -14px rgb(74 147 194 / 38%);
}
.series-spot-body {
  margin-top: 18px;
}
.series-spot-body .meta {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
  color: var(--yk-color-ink-faint);
  font-size: 12px;
}
.series-spot-body .meta .cat {
  color: var(--yk-color-secondary-strong);
  font-weight: 600;
  letter-spacing: 0.1em;
}
.series-spot-body h3 {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: 25px;
  font-weight: 700;
  line-height: 1.45;
}
.series-spot-body h3 a,
.article-copy h3 a {
  background-image: linear-gradient(currentColor, currentColor);
  background-repeat: no-repeat;
  background-size: 0 1.5px;
  background-position: 0 97%;
  transition: background-size 400ms cubic-bezier(0.22, 0.61, 0.36, 1);
}
.series-spot-body h3 a:hover,
.article-copy h3 a:hover {
  background-size: 100% 1.5px;
}
.series-spot-body .summary {
  margin: 10px 0 0;
  color: var(--yk-color-ink-muted);
  font-size: 14.5px;
  line-height: 1.95;
}
.series-spot-body .foot {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 16px;
}
.series-spot-progress {
  max-width: 240px;
  flex: 0 1 240px;
}
.series-spot-progress .bar {
  height: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--yk-color-surface-muted);
}
.series-spot-progress .bar i {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--yk-color-primary), var(--yk-color-secondary));
  transition: width 400ms ease;
}
.series-spot-progress .num {
  margin-top: 6px;
  color: var(--yk-color-ink-faint);
  font-size: 11.5px;
}
.series-spot-cta {
  margin-left: auto;
  flex-shrink: 0;
  padding: 9px 20px;
  border-radius: 999px;
  background: var(--yk-color-ink);
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  transition: background 250ms ease, transform 250ms ease;
}
.series-spot-cta:hover {
  background: var(--yk-color-primary-strong);
  transform: translateX(2px);
}

/* 奇偶交替无框杂志文章流 */
.feed-alternating {
  display: flex;
  flex-direction: column;
  gap: 56px;
}
.feed-alternating .article {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
  gap: 32px;
  align-items: start;
}
.feed-alternating .article.is-reversed {
  grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
}
.feed-alternating .article:has(yukilog-cover[orientation='portrait']) {
  grid-template-columns: minmax(0, 4fr) minmax(0, 8fr);
}
.feed-alternating .article.is-reversed:has(yukilog-cover[orientation='portrait']) {
  grid-template-columns: minmax(0, 8fr) minmax(0, 4fr);
}
.feed-alternating .article.is-reversed .article-cover {
  order: 2;
}
.feed-alternating .article.no-cover {
  grid-template-columns: 1fr;
}
.article-cover {
  display: block;
  overflow: hidden;
  border-radius: 14px;
  transition:
    translate 450ms cubic-bezier(0.22, 0.61, 0.36, 1),
    box-shadow 450ms ease;
}
.article-cover yukilog-cover {
  border-radius: 14px;
}
.article:hover .article-cover {
  translate: 0 -6px;
  box-shadow: 0 22px 44px -14px rgb(74 147 194 / 38%);
}
.article.is-reversed:hover .article-cover {
  box-shadow: 0 22px 44px -14px rgb(213 127 149 / 38%);
}
.article-copy {
  min-width: 0;
}
.article-copy .meta {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  color: var(--yk-color-ink-faint);
  font-size: 12px;
}
.article-copy .meta .cat {
  color: var(--yk-color-primary-strong);
  font-weight: 600;
  letter-spacing: 0.1em;
}
.article.is-reversed .article-copy .meta .cat {
  color: var(--yk-color-secondary-strong);
}
.article-copy h3 {
  margin: 0;
  font-family: var(--yk-font-serif);
  font-size: 25px;
  font-weight: 700;
  line-height: 1.45;
}
.article-copy .summary {
  margin: 10px 0 0;
  color: var(--yk-color-ink-muted);
  font-size: 14.5px;
  line-height: 1.95;
}
.article-copy .foot {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-top: 14px;
  color: var(--yk-color-ink-faint);
  font-size: 12px;
}
.article-copy .foot .tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  margin-right: auto;
}
.article-copy .foot .tags a:hover {
  color: var(--yk-color-primary-strong);
}
.feed-more {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 32px;
  color: var(--yk-color-ink-muted);
  font-size: 12px;
  letter-spacing: 0.18em;
  transition: color 250ms ease;
}
.feed-more span {
  transition: translate 250ms ease;
}
.feed-more:hover {
  color: var(--yk-color-primary-strong);
}
.feed-more:hover span {
  translate: 4px 0;
}

/* ---------- 右侧栏（无框顶 2px 深墨细线） ---------- */
.rail {
  display: flex;
  flex-direction: column;
  gap: 32px;
  position: sticky;
  top: 88px;
}
.rail-block {
  padding-top: 18px;
  border-top: 2px solid var(--yk-color-ink);
}
.rail-kicker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0 0 18px;
  color: var(--yk-color-ink);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.22em;
}
.strip-more {
  color: var(--yk-color-ink-muted);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.14em;
  transition: color 250ms ease, translate 250ms ease;
}
a.rail-kicker:hover .strip-more {
  color: var(--yk-color-primary-strong);
  translate: 3px 0;
}
.stats-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px 12px;
}
.stat strong {
  display: block;
  font-family: var(--yk-font-serif);
  font-size: 26px;
  font-weight: 700;
}
.stat:nth-child(1) strong { color: var(--yk-color-primary-strong); }
.stat:nth-child(2) strong { color: var(--yk-color-secondary-strong); }
.stat span {
  color: var(--yk-color-ink-faint);
  font-size: 11.5px;
}
.dynamic-item,
.pulse-item {
  display: block;
  padding: 13px 0;
  border-bottom: 1px dashed var(--yk-color-border);
  color: var(--yk-color-ink-muted);
  font-size: 13.5px;
  line-height: 1.75;
  transition: color 250ms ease, translate 250ms ease;
}
.dynamic-item:last-child,
.pulse-item:last-child {
  border-bottom: 0;
}
.dynamic-item:hover {
  color: var(--yk-color-ink);
  translate: 4px 0;
}
.pulse-item:hover {
  color: var(--yk-color-ink);
}
.dynamic-item time,
.pulse-item time {
  display: block;
  margin-bottom: 2px;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-mono);
  font-size: 10.5px;
}
.pulse-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 8px;
  border-radius: 50%;
  translate: 0 -1px;
}
.pulse-dot.pulse-comment { background: var(--yk-color-primary); }
.pulse-dot.pulse-friend { background: var(--yk-color-secondary); }
.pulse-text strong { color: var(--yk-color-ink); font-weight: 600; }

.sub-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.sub-form input[type='email'] {
  width: 100%;
  padding: 10px 14px;
  border: 1px solid var(--yk-color-border);
  border-radius: 10px;
  background: var(--yk-color-surface);
  font-size: 13.5px;
}
.sub-form input[type='email']:focus {
  outline: none;
  border-color: var(--yk-color-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--yk-color-primary) 18%, transparent);
}
.sub-checks {
  display: flex;
  gap: 16px;
}
.sub-submit {
  align-self: flex-start;
  padding: 9px 24px;
  border: 0;
  border-radius: 999px;
  background: var(--yk-color-ink);
  color: #ffffff;
  font-size: 12.5px;
  letter-spacing: 0.12em;
  transition: background 200ms ease, translate 200ms ease;
}
.sub-submit:hover {
  background: var(--yk-color-primary-strong);
  translate: 0 -1px;
}

@media (max-width: 1080px) {
  .grid-feed-rail {
    grid-template-columns: 1fr;
  }
  .rail {
    position: static;
  }
  .grid-identity {
    grid-template-columns: auto minmax(0, 1fr);
  }
  .profile-log {
    display: none;
  }
}
@media (max-width: 760px) {
  .grid-identity,
  .grid-feed-rail {
    width: min(100% - 40px, 1180px);
  }
  .feed-alternating .article,
  .feed-alternating .article.is-reversed,
  .feed-alternating .article:has(yukilog-cover[orientation='portrait']),
  .feed-alternating .article.is-reversed:has(yukilog-cover[orientation='portrait']) {
    grid-template-columns: 1fr;
  }
  .feed-alternating .article.is-reversed .article-cover {
    order: 0;
  }
  .feed-alternating .article-cover:has(yukilog-cover[orientation='portrait']) {
    width: min(320px, 88%);
    margin-inline: auto;
  }
  .series-spot-cover {
    aspect-ratio: 16 / 9;
  }
  .series-spot-body .foot {
    flex-direction: column;
    align-items: stretch;
  }
  .series-spot-progress {
    max-width: none;
  }
  .series-spot-cta {
    margin-left: 0;
    text-align: center;
  }
}
@media (max-width: 640px) {
  .hero-waves {
    height: 60px;
  }
  .hero h1 {
    font-size: clamp(25px, 7.4vw, 48px);
  }
  .welcome-quote {
    gap: 12px;
    padding: 16px 20px 14px;
    border-radius: 18px;
  }
  .quote-text {
    font-size: 15px;
  }
}
`;

export class YukilogPageHome extends YukilogElement {
  static styles = [STYLES];

  #site = null;
  #sort = 'featured';
  #articles = [];
  #totalArticles = 0;
  #featuredSeries = null;
  #featuredChapters = null;
  #dynamics = [];
  #pulse = [];
  #bgIndex = 0;
  #bgTimer = 0;
  #retained = new Set();
  #retainedImages = [];
  #loading = true;
  #subEmail = '';
  #subArticles = true;
  #subDynamics = false;

  set site(value) {
    if (value === this.#site) return;
    this.#site = value;
    if (value?.heroBackgrounds?.length) {
      this.#seedHeroBackgrounds(value.heroBackgrounds);
    }
    this.requestRender();
  }

  onConnect() {
    const sortParam = parseQuery().get('sort');
    if (sortParam && SORT_TITLES[sortParam]) this.#sort = sortParam;
    void this.#load();
  }

  onDisconnect() {
    clearInterval(this.#bgTimer);
  }

  #retainImage(url) {
    if (this.#retained.has(url)) return Promise.resolve();
    return new Promise((resolve) => {
      const img = new Image();
      this.#retainedImages.push(img);
      img.onload = () => {
        this.#retained.add(url);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = url;
    });
  }

  #seedHeroBackgrounds(bgs) {
    clearInterval(this.#bgTimer);
    this.#bgIndex = Math.floor(Math.random() * bgs.length);
    const active = bgs[this.#bgIndex];
    void this.#retainImage(active.url).then(() => {
      for (const item of bgs) {
        if (item.url !== active.url) void this.#retainImage(item.url);
      }
      if (this.#site?.mastheadUrl) void this.#retainImage(this.#site.mastheadUrl);
      this.requestRender();
    });
    if (bgs.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#bgTimer = setInterval(() => {
        const len = this.#site?.heroBackgrounds?.length || 1;
        if (len <= 1) return;
        this.#bgIndex = (this.#bgIndex + 1) % len;
        this.#updateActiveBgLayers();
      }, 8000);
    }
  }

  #updateActiveBgLayers() {
    for (const el of this.$$('.hero-bg-layer[data-bg-index]')) {
      el.classList.toggle('active', Number(el.dataset.bgIndex) === this.#bgIndex);
    }
  }

  async #load() {
    this.#loading = true;
    this.requestRender();
    try {
      const pageSize = this.#sort === 'featured' ? 50 : 12;
      const [arts, sers, dyns, pls] = await Promise.all([
        publicApi.articles({ sort: this.#sort, pageSize }),
        publicApi.seriesList(),
        publicApi.dynamics({ pageSize: 4 }),
        publicApi.pulse(),
      ]);
      this.#articles = arts.items || [];
      this.#totalArticles = arts.total || this.#articles.length;
      this.#featuredSeries = (sers.items || []).find((s) => s.featured) || null;
      this.#dynamics = dyns.items || [];
      this.#pulse = pls.items || [];

      if (this.#featuredSeries) {
        void publicApi.seriesDetail(this.#featuredSeries.slug).then((detail) => {
          this.#featuredChapters = detail.chapters || [];
          this.requestRender();
        }).catch(() => {});
      }
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.networkError);
    } finally {
      this.#loading = false;
      this.requestRender();
    }
  }

  async #changeSort(nextSort) {
    if (nextSort === this.#sort) return;
    this.#sort = nextSort;
    window.history.replaceState(null, '', nextSort === 'featured' ? '/' : `/?sort=${nextSort}`);
    this.requestRender();
    try {
      const res = await publicApi.articles({ sort: this.#sort, pageSize: this.#sort === 'featured' ? 50 : 12 });
      this.#articles = res.items || [];
      this.#totalArticles = res.total || this.#articles.length;
      this.requestRender();
    } catch (error) {
      toast.error(error?.message || COMMON_COPY.status.networkError);
    }
  }

  #renderFeaturedSeriesCard() {
    if (this.#sort !== 'featured' || !this.#featuredSeries) return '';
    const ser = this.#featuredSeries;
    const chapters = this.#featuredChapters;
    const readMap = loadSeriesRead();
    const readSlugs = readMap[ser.slug] || [];
    const total = chapters?.length ?? ser.chapterCount;
    const readCount = chapters
      ? countReadChapters(readMap, ser.slug, chapters.map((c) => c.slug))
      : 0;
    const percent = total > 0 ? Math.round((readCount / total) * 100) : 0;

    let ctaHref = `/series/${ser.slug}`;
    let ctaLabel = '进入系列 →';
    if (chapters?.length) {
      const nextIdx = nextUnreadIndex(chapters.map((c) => c.slug), readSlugs);
      if (readCount === 0) {
        ctaHref = `/articles/${chapters[0].slug}`;
        ctaLabel = '从第一章开始读 →';
      } else if (nextIdx >= 0) {
        ctaHref = `/articles/${chapters[nextIdx].slug}`;
        ctaLabel = `继续阅读 · 第 ${nextIdx + 1} 章 →`;
      } else {
        ctaHref = `/articles/${chapters[0].slug}`;
        ctaLabel = '从头再读一遍 →';
      }
    }

    return html`
      <section class="series-spot">
        <a class="series-spot-cover" href="/series/${ser.slug}" data-spa aria-label="${ser.name}">
          ${ser.coverUrl
            ? html`<img src="${ser.coverUrl}" alt="">`
            : html`<div class="series-spot-fallback" style="background:${paletteFor(ser.slug)}"></div>`}
        </a>
        <div class="series-spot-body">
          <div class="meta">
            <span class="cat">系列</span>
            <span>${readCount > 0 ? `你已读 ${readCount} / ${total} 章` : `共 ${total} 章`}</span>
          </div>
          <h3><a href="/series/${ser.slug}" data-spa>${ser.name}</a></h3>
          ${ser.description ? html`<p class="summary">${ser.description}</p>` : ''}
          <div class="foot">
            <div class="series-spot-progress" aria-hidden="true">
              <div class="bar"><i style="width:${percent}%"></i></div>
              <div class="num">${readCount > 0 ? `阅读进度 ${percent}%` : '还没有开始读'}</div>
            </div>
            <a class="series-spot-cta" href="${ctaHref}" data-spa>${ctaLabel}</a>
          </div>
        </div>
      </section>
    `;
  }

  template() {
    const s = this.#site;
    const h = PUBLIC_COPY.hero;
    const idCopy = PUBLIC_COPY.identity;
    const artCopy = PUBLIC_COPY.articles;

    const heroTitle = s?.heroTitle || h.defaultTitle;
    const accentSet = new Set([...(s?.heroTitleAccent ?? h.defaultAccent)]);
    const quote = s?.heroQuote || s?.siteDescription || h.defaultQuote;
    const bgs = s?.heroBackgrounds || [];
    const socialLinks = [...(s?.socialLinks || []), { label: 'RSS', url: '/feed.xml' }];

    // 精选流过滤已属于精选系列的章节，避免与顶部精选系列大卡重复刷屏
    let visibleArticles = this.#articles;
    if (this.#sort === 'featured' && this.#featuredChapters?.length) {
      const slugSet = new Set(this.#featuredChapters.map((c) => c.slug));
      visibleArticles = visibleArticles.filter((a) => !slugSet.has(a.slug));
    }
    const feedItems = visibleArticles.slice(0, 6);
    const hasFeaturedSpot = this.#sort === 'featured' && Boolean(this.#featuredSeries);

    return html`
      <section class="hero">
        ${bgs.length
          ? html`
              <div class="hero-bg-stack" role="img" aria-label="首屏背景">
                ${bgs.map((item, idx) => {
                  if (item.position) return '';
                  const showImg = idx === this.#bgIndex || this.#retained.has(item.url);
                  const style = showImg ? `background-image:url('${item.url}')` : '';
                  const activeCls = idx === this.#bgIndex ? ' active' : '';
                  return html`
                    <div class="hero-bg-layer blur${activeCls}" data-bg-index="${idx}" style="${style}" aria-hidden="true"></div>
                    <div class="hero-bg-layer${activeCls}" data-bg-index="${idx}" style="${style}"></div>
                  `;
                })}
              </div>
              <div class="hero-bg-static" aria-hidden="true">
                ${bgs.map((item, idx) => {
                  if (!item.position) return '';
                  const showImg = idx === this.#bgIndex || this.#retained.has(item.url);
                  const parts = [
                    `background-position:${item.position}`,
                    `background-size:${item.size || 'cover'}`,
                  ];
                  if (showImg) parts.push(`background-image:url('${item.url}')`);
                  const activeCls = idx === this.#bgIndex ? ' active' : '';
                  return html`<div class="hero-bg-layer${activeCls}" data-bg-index="${idx}" style="${parts.join(';')}"></div>`;
                })}
              </div>
            `
          : ''}

        <div class="hero-inner">
          <h1>
            ${[...heroTitle].map(
              (ch, i) => html`<span class="hero-char ${accentSet.has(ch) ? 'is-accent' : ''}" style="--char-index:${i}">${ch}</span>`,
            )}
          </h1>
          <div class="welcome-quote">
            <p class="quote-text">${quote}</p>
            <nav class="social-row" aria-label="社交链接">
              ${socialLinks.map(
                (link, idx) => html`
                  <a
                    class="social-icon"
                    href="${link.url}"
                    target="${/^https?:/.test(link.url) ? '_blank' : '_self'}"
                    rel="me noopener noreferrer"
                    title="${link.label}"
                    aria-label="${link.label}"
                    style="color:${SOCIAL_COLORS[idx % SOCIAL_COLORS.length]}"
                  >
                    <yukilog-icon name="${resolveSocialIcon(link.label)}" size="19"></yukilog-icon>
                  </a>
                `,
              )}
            </nav>
          </div>
        </div>

        <div class="hero-waves" aria-hidden="true">
          <svg class="wave wave-back" viewBox="0 0 1400 90" preserveAspectRatio="none">
            <path d="M0 52 C 70 32, 130 66, 210 50 S 350 30, 430 52 S 590 72, 700 52 C 770 32, 830 66, 910 50 S 1050 30, 1130 52 S 1290 72, 1400 52 L1400 90 L0 90 Z"></path>
          </svg>
          <svg class="wave wave-mid" viewBox="0 0 1200 90" preserveAspectRatio="none">
            <path d="M0 60 C 60 44, 120 74, 200 58 S 340 38, 440 62 S 560 48, 600 60 C 660 44, 720 74, 800 58 S 940 38, 1040 62 S 1160 48, 1200 60 L1200 90 L0 90 Z"></path>
          </svg>
          <svg class="wave wave-front" viewBox="0 0 1600 90" preserveAspectRatio="none">
            <path d="M0 64 C 90 46, 170 76, 280 60 S 460 40, 580 64 S 730 52, 800 64 C 890 46, 970 76, 1080 60 S 1260 40, 1380 64 S 1530 52, 1600 64 L1600 90 L0 90 Z"></path>
          </svg>
        </div>

        <button class="enter-button" type="button" data-act="enter" aria-label="${h.enterAria}">
          <span class="enter-guide">
            <span>${h.enter}</span>
            <yukilog-icon name="chevron-down" size="26"></yukilog-icon>
          </span>
        </button>
      </section>

      ${s
        ? html`
            <section class="grid-identity" id="home-main">
              ${s.avatarUrl
                ? html`<img class="id-avatar" src="${s.avatarUrl}" alt="${s.ownerName}">`
                : html`<div class="id-avatar">${(s.ownerName || '恋').slice(0, 1)}</div>`}
              <div class="id-who">
                <h2 class="id-name">${s.ownerName}</h2>
                <p class="id-bio">${s.ownerBio}</p>
                <div class="id-traits">${idCopy.traits}</div>
              </div>
              <pre class="profile-log">${idCopy.sysLog}</pre>
            </section>
          `
        : ''}

      <div class="grid-feed-rail">
        <main>
          <header class="masthead-minimal">
            <p class="kicker">01</p>
            <h2>${SORT_TITLES[this.#sort] || SORT_TITLES.featured}</h2>
            <div class="sort-tabs" role="group" aria-label="文章排序">
              ${[
                ['featured', artCopy.sortFeatured],
                ['popular', artCopy.sortPopular],
                ['recent', artCopy.sortRecent],
              ].map(
                ([val, label]) => html`
                  <button type="button" data-sort="${val}" aria-pressed="${this.#sort === val ? 'true' : 'false'}">${label}</button>
                `,
              )}
            </div>
          </header>

          ${this.#renderFeaturedSeriesCard()}

          ${this.#loading
            ? html`<yukilog-skeleton lines="6" height="28"></yukilog-skeleton>`
            : feedItems.length
              ? html`
                  <div class="feed-alternating">
                    ${feedItems.map((art, index) => {
                      // 如果上方放了精选系列大卡，第一篇普通文章设为右图（与原版图 4 节奏完全一致）
                      const reversed = hasFeaturedSpot ? index % 2 === 0 : index % 2 === 1;
                      return html`
                        <article class="article ${reversed ? 'is-reversed' : ''} ${art.coverUrl ? '' : 'no-cover'}">
                          ${art.coverUrl
                            ? html`
                                <a class="article-cover" href="/articles/${art.slug}" data-spa aria-label="${art.title}">
                                  <yukilog-cover src="${art.coverUrl}" alt="${art.title}" seed="${art.slug}" adaptive-ratio></yukilog-cover>
                                </a>
                              `
                            : ''}
                          <div class="article-copy">
                            <div class="meta">
                              ${art.category
                                ? html`<a class="cat" href="/articles?category=${art.category.slug}" data-spa>${art.category.name}</a>`
                                : ''}
                              <time>${formatDotDate(art.publishedAt)}</time>
                            </div>
                            <h3><a href="/articles/${art.slug}" data-spa>${art.title}</a></h3>
                            ${art.summary ? html`<p class="summary">${art.summary}</p>` : ''}
                            <div class="foot">
                              <div class="tags">
                                ${(art.tags || []).map(
                                  (t) => html`<a href="/articles?tag=${t.slug}" data-spa>#${t.name}</a>`,
                                )}
                              </div>
                              <span>${art.views} ${artCopy.viewsUnit}</span>
                              <span>${art.likes} ${artCopy.likesUnit}</span>
                            </div>
                          </div>
                        </article>
                      `;
                    })}
                  </div>
                  ${this.#totalArticles > feedItems.length
                    ? html`<a class="feed-more" href="/articles" data-spa>${idCopy.allArticles} <span aria-hidden="true">›</span></a>`
                    : ''}
                `
              : html`<yukilog-empty text="${artCopy.empty}"></yukilog-empty>`}
        </main>

        <aside class="rail">
          ${s
            ? html`
                <section class="rail-block">
                  <p class="rail-kicker">${idCopy.statsKicker}</p>
                  <div class="stats-grid">
                    <div class="stat"><strong>${s.articleCount}</strong><span>${idCopy.statArticles}</span></div>
                    <div class="stat"><strong>${s.dynamicCount}</strong><span>${idCopy.statDynamics}</span></div>
                    <div class="stat"><strong>${s.friendCount}</strong><span>${idCopy.statFriends}</span></div>
                    <div class="stat"><strong>${s.totalViews}</strong><span>${idCopy.statViews}</span></div>
                  </div>
                </section>
              `
            : ''}

          ${this.#dynamics.length
            ? html`
                <section class="rail-block">
                  <a class="rail-kicker" href="/dynamics" data-spa>
                    <span>${idCopy.recentDynamicsKicker}</span>
                    <span class="strip-more">${idCopy.allDynamics}</span>
                  </a>
                  ${this.#dynamics.map(
                    (dyn) => html`
                      <a class="dynamic-item" href="/dynamics#dynamic-${dyn.id}" data-spa>
                        <time>${formatMonthDay(dyn.createdAt)}</time>
                        <span>${truncate(textFromHtml(dyn.contentHtml), 50)}</span>
                      </a>
                    `,
                  )}
                </section>
              `
            : ''}

          ${this.#pulse.length
            ? html`
                <section class="rail-block">
                  <p class="rail-kicker">${idCopy.pulseKicker}</p>
                  ${this.#pulse.map(
                    (item) => html`
                      <a
                        class="pulse-item"
                        href="${item.targetUrl}"
                        ${/^https?:/.test(item.targetUrl) ? 'target="_blank" rel="noopener noreferrer"' : 'data-spa'}
                      >
                        <time>${relTime(item.createdAt)}</time>
                        <span class="pulse-text">
                          <span class="pulse-dot pulse-${item.kind}" aria-hidden="true"></span>
                          ${item.kind === 'comment'
                            ? html`<strong>${item.author}</strong> 评论了${item.targetTitle ? html`《${item.targetTitle}》` : '一条动态'}`
                            : html`<strong>${item.author}</strong> 加入了友链`}
                        </span>
                      </a>
                    `,
                  )}
                </section>
              `
            : ''}

          ${s?.mailEnabled
            ? html`
                <section class="rail-block">
                  <p class="rail-kicker">${PUBLIC_COPY.subscribe.title}</p>
                  <form class="sub-form" id="sub-form">
                    <input type="email" placeholder="${PUBLIC_COPY.subscribe.emailPlaceholder}" value="${this.#subEmail}" required>
                    <div class="sub-checks">
                      <yukilog-checkbox label="${PUBLIC_COPY.subscribe.articles}" data-sc="articles" ${this.#subArticles ? 'checked' : ''}></yukilog-checkbox>
                      <yukilog-checkbox label="${PUBLIC_COPY.subscribe.dynamics}" data-sc="dynamics" ${this.#subDynamics ? 'checked' : ''}></yukilog-checkbox>
                    </div>
                    <button class="sub-submit" type="submit">${PUBLIC_COPY.subscribe.submit}</button>
                  </form>
                </section>
              `
            : ''}
        </aside>
      </div>
    `;
  }

  onRendered() {
    this.$('[data-act="enter"]')?.addEventListener(
      'click',
      () => {
        const hero = this.$('.hero');
        window.scrollTo({
          top: hero?.offsetHeight ?? window.innerHeight,
          behavior: 'smooth',
        });
      },
      { signal: this.signal },
    );

    for (const btn of this.$$('[data-sort]')) {
      btn.addEventListener('click', () => void this.#changeSort(btn.dataset.sort), { signal: this.signal });
    }

    for (const a of this.$$('a[data-spa]')) {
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

    const subForm = this.$('#sub-form');
    if (subForm) {
      subForm.querySelector('input[type="email"]')?.addEventListener('input', (e) => { this.#subEmail = e.target.value; }, { signal: this.signal });
      subForm.querySelector('[data-sc="articles"]')?.addEventListener('change', (e) => { this.#subArticles = e.detail.checked; }, { signal: this.signal });
      subForm.querySelector('[data-sc="dynamics"]')?.addEventListener('change', (e) => { this.#subDynamics = e.detail.checked; }, { signal: this.signal });
      subForm.addEventListener(
        'submit',
        async (event) => {
          event.preventDefault();
          if (!this.#subArticles && !this.#subDynamics) {
            toast.error(PUBLIC_COPY.subscribe.selectOne);
            return;
          }
          try {
            await publicApi.subscribe({
              email: this.#subEmail.trim(),
              subscribe_articles: this.#subArticles,
              subscribe_dynamics: this.#subDynamics,
            });
            this.#subEmail = '';
            toast.success(PUBLIC_COPY.subscribe.submitted);
            this.requestRender();
          } catch (err) {
            toast.error(err?.message || COMMON_COPY.status.unknownError);
          }
        },
        { signal: this.signal },
      );
    }
  }
}

defineElement('yukilog-page-home', YukilogPageHome);
