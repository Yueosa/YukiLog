/** 公开站文章阅读页：<yukilog-page-article>
 * 还原原版夜航阅读体验：
 * - 720px 正文居中 + 左 sticky 进度轨目录（01/02 编号 + 渐变轨 + 已读百分比）+ 右旁注栏
 * - 刊头左蓝条 kicker + <yukilog-cover adaptive> 头图 + 共享 <yukilog-prose> 正文
 * - 文末「— 完 —」、胶囊标签、点赞、.series-box 系列导航卡、上下篇
 * - 收起态评论引导条 + 展开表单 + 两级评论树
 * - 右下角「阅读工具」圆球（系列选集双列弹窗 + 宽屏三档布局预设） + 自动记录 seriesRead 进度。 */

import { YukilogElement, defineElement } from '../../shared/core/element.js';
import { html, rawHtml } from '../../shared/core/html.js';
import { formatDate, formatDotDate } from '../../shared/core/format.js';
import { navigatePath } from '../../shared/core/router.js';
import { PUBLIC_COPY } from '../../shared/copy/public.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { publicApi } from '../api/client.js';
import { loadSeriesRead, markChapterRead } from '../state/series-read.js';

const LAYOUT_KEY = 'yukilog.articleLayout';

const STYLES = `
:host {
  display: block;
}
.inner-page {
  width: min(1180px, calc(100% - 64px));
  min-height: 100dvh;
  margin: 0 auto;
  padding: 120px 0 96px;
}
.article-page {
  position: relative;
  width: min(720px, 100%);
  margin: 0 auto;
}
.post-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 34px;
  color: var(--yk-color-ink-muted);
  font-size: 13px;
  transition: color 250ms ease, transform 250ms ease;
}
.post-back:hover {
  color: var(--yk-color-primary-strong);
  transform: translateX(-3px);
}
.post-head {
  margin-bottom: 40px;
}
.post-kicker {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 16px;
  color: var(--yk-color-primary-strong);
  font-family: var(--yk-font-mono);
  font-size: 11px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
}
.post-kicker::before {
  content: '';
  width: 22px;
  height: 2px;
  background: var(--yk-color-primary);
}
.post-kicker .cat {
  color: var(--yk-color-secondary-strong);
}
.article-page h1 {
  margin: 0 0 18px;
  font-family: var(--yk-font-serif);
  font-size: clamp(30px, 4vw, 40px);
  font-weight: 700;
  line-height: 1.4;
  letter-spacing: 0.01em;
}
.post-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  margin: 0;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-mono);
  font-size: 12px;
  letter-spacing: 0.05em;
}
.post-meta .dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--yk-color-border);
}
.post-summary {
  margin: 18px 0 0;
  padding-left: 14px;
  border-left: 2px solid color-mix(in srgb, var(--yk-color-primary) 45%, transparent);
  color: var(--yk-color-ink-muted);
  font-size: 15px;
  line-height: 1.9;
}
.post-cover {
  margin: 0 0 38px;
  overflow: hidden;
  border-radius: 14px;
}

/* 左侧目录（宽屏绝对定位 sticky + 进度轨） */
.rail-kicker {
  margin: 0 0 14px;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-mono);
  font-size: 10px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
}
.post-toc {
  position: absolute;
  top: 0;
  right: calc(100% + 42px);
  width: 210px;
  height: 100%;
}
.post-toc-sticky {
  position: sticky;
  top: 108px;
  max-height: calc(100dvh - 140px);
  overflow: auto;
}
.toc {
  position: relative;
  display: flex;
  flex-direction: column;
  padding-left: 16px;
}
.toc::before {
  content: '';
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  width: 1px;
  background: var(--yk-color-border);
}
.toc-progress {
  position: absolute;
  top: 4px;
  left: 0;
  width: 1px;
  height: 0;
  background: linear-gradient(var(--yk-color-primary), var(--yk-color-secondary));
  transition: height 120ms linear;
}
.post-toc-item {
  position: relative;
  display: flex;
  align-items: baseline;
  gap: 9px;
  padding: 6px 0;
  color: var(--yk-color-ink-faint);
  font-size: 12.5px;
  line-height: 1.55;
  transition: color 250ms ease, transform 250ms ease;
}
.post-toc-item .no {
  color: var(--yk-color-border-strong);
  font-family: var(--yk-font-mono);
  font-size: 10px;
  transition: color 250ms ease;
}
.post-toc-item.level-3 { padding-left: 14px; font-size: 12px; }
.post-toc-item.level-4 { padding-left: 26px; font-size: 11.5px; }
.post-toc-item:hover { color: var(--yk-color-ink); transform: translateX(3px); }
.post-toc-item.is-active { color: var(--yk-color-primary-strong); font-weight: 600; }
.post-toc-item.is-active .no { color: var(--yk-color-primary); }
.post-toc-item.is-active::before {
  content: '';
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: -17px;
  width: 3px;
  border-radius: 2px;
  background: var(--yk-color-primary);
}
.toc-foot {
  margin: 16px 0 0;
  padding-left: 16px;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-mono);
  font-size: 10px;
  letter-spacing: 0.1em;
}
.toc-foot b { color: var(--yk-color-ink-muted); font-weight: 600; }

.post-toc-mobile {
  display: none;
  margin: 0 0 32px;
  border: 1px solid var(--yk-color-border);
  border-radius: 13px;
  background: var(--yk-color-surface);
}
.post-toc-mobile summary {
  padding: 13px 18px;
  color: var(--yk-color-ink-muted);
  font-family: var(--yk-font-mono);
  font-size: 12px;
  letter-spacing: 0.14em;
  cursor: pointer;
}
.toc-mobile-list {
  display: flex;
  flex-direction: column;
  padding: 2px 18px 14px;
}

/* 右侧旁注栏 */
.post-notes {
  position: absolute;
  top: 0;
  left: calc(100% + 42px);
  width: 240px;
  height: 100%;
}
.post-notes-sticky {
  position: sticky;
  top: 108px;
  max-height: calc(100dvh - 140px);
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.note-card {
  padding: 12px 14px;
  border: 1px solid var(--yk-color-border);
  border-radius: 10px;
  background: var(--yk-color-surface);
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--yk-color-ink-muted);
}
.note-card.is-flash {
  border-color: var(--yk-color-secondary-strong);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--yk-color-secondary) 28%, transparent);
}
.note-idx {
  font-family: var(--yk-font-mono);
  color: var(--yk-color-secondary-strong);
  font-weight: 700;
  margin-right: 6px;
}

/* 三档布局切换（宽屏） */
@media (min-width: 1500px) {
  .article-page[data-layout='wide'] { width: min(880px, 100%); }
  .article-page[data-layout='wide'] .post-toc { right: calc(100% + 46px); width: 230px; }
  .article-page[data-layout='wide'] .post-notes { left: calc(100% + 46px); width: 270px; }
}
@media (min-width: 1340px) {
  .inner-page.is-full-compact { width: calc(100% - 72px); max-width: none; }
  .article-page[data-layout='full-compact'] { width: 60%; }
  .article-page[data-layout='full-compact'] .post-toc { right: calc(100% + 3.4%); width: 30%; }
  .article-page[data-layout='full-compact'] .post-notes { left: calc(100% + 3.4%); width: 30%; }
}

/* 文末 */
.post-end {
  display: flex;
  align-items: center;
  gap: 18px;
  margin: 64px 0 0;
  color: var(--yk-color-ink-faint);
  font-family: var(--yk-font-serif);
  font-size: 13px;
  letter-spacing: 0.5em;
}
.post-end::before,
.post-end::after {
  content: '';
  flex: 1;
  border-top: 1px solid var(--yk-color-border);
}
.post-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 28px;
}
.post-tag {
  padding: 4px 12px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  color: var(--yk-color-ink-muted);
  font-size: 12px;
  transition: color 250ms ease, border-color 250ms ease;
}
.post-tag:hover {
  border-color: var(--yk-color-primary);
  color: var(--yk-color-primary-strong);
}
.post-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  margin-top: 28px;
}
.post-like {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 9px 20px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  background: var(--yk-color-surface);
  color: var(--yk-color-ink-muted);
  font-size: 13px;
  transition: border-color 220ms ease, color 220ms ease, background 220ms ease;
}
.post-like:hover { border-color: var(--yk-color-secondary); color: var(--yk-color-secondary-strong); }
.post-like.liked {
  border-color: var(--yk-color-secondary);
  background: var(--yk-color-secondary-soft);
  color: var(--yk-color-secondary-strong);
}

/* 系列导航卡 */
.series-box {
  margin-top: 32px;
  overflow: hidden;
  border: 1px solid var(--yk-color-border);
  border-radius: 18px;
  background: var(--yk-color-surface);
  box-shadow: 0 2px 14px rgb(28 39 51 / 5%);
}
.series-box-head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 16px 22px;
  border-bottom: 1px dashed var(--yk-color-border);
}
.series-box-kicker { color: var(--yk-color-secondary-strong); font-size: 11.5px; font-weight: 600; letter-spacing: 0.22em; }
.series-box-name { font-family: var(--yk-font-serif); font-size: 16px; font-weight: 700; }
.series-box-head:hover .series-box-name { color: var(--yk-color-primary-strong); }
.series-box-pos { margin-left: auto; color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); font-size: 12px; }
.series-box-nav { display: grid; grid-template-columns: 1fr 1fr; }
.series-box-item { display: grid; gap: 4px; padding: 14px 22px; }
.series-box-item + .series-box-item { border-left: 1px dashed var(--yk-color-border); }
.series-box-item.next { text-align: right; }
.series-box-item:not(.is-empty):hover .series-box-item-title { color: var(--yk-color-primary-strong); }
.series-box-item-kicker { color: var(--yk-color-ink-faint); font-size: 11.5px; }
.series-box-item-title { font-family: var(--yk-font-serif); font-size: 14px; font-weight: 600; }
.series-box-item.is-empty .series-box-item-title { color: var(--yk-color-ink-faint); font-weight: 400; }

/* 全站上下篇 */
.post-nav {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  margin-top: 32px;
}
.post-nav-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 18px 20px;
  border: 1px solid var(--yk-color-border);
  border-radius: 13px;
  background: var(--yk-color-surface);
  transition: border-color 250ms ease, transform 250ms ease, box-shadow 250ms ease;
}
.post-nav-item:hover {
  border-color: color-mix(in srgb, var(--yk-color-primary) 55%, transparent);
  box-shadow: 0 12px 28px rgb(28 39 51 / 9%);
  transform: translateY(-3px);
}
.post-nav-item.older { align-items: flex-end; text-align: right; }
.post-nav-kicker { color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); font-size: 10.5px; letter-spacing: 0.18em; }
.post-nav-title { font-family: var(--yk-font-serif); font-size: 15.5px; font-weight: 700; line-height: 1.55; }
.post-nav-item:hover .post-nav-title { color: var(--yk-color-primary-strong); }

/* 评论区（收起引导条 + 展开表单 + 细虚线列表） */
.comments { margin-top: 72px; }
.comments-head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--yk-color-border);
}
.comments-head h2 { margin: 0; font-family: var(--yk-font-serif); font-size: 24px; font-weight: 700; }
.comments-count { color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); font-size: 12px; }
.comment-compose {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin-top: 24px;
  padding: 12px 18px;
  border: 1px solid var(--yk-color-border);
  border-radius: 999px;
  background: transparent;
  color: var(--yk-color-ink-faint);
  font-size: 13.5px;
  text-align: left;
  transition: border-color 250ms ease, color 250ms ease;
}
.comment-compose:hover { border-color: var(--yk-color-primary); color: var(--yk-color-ink-muted); }
.comment-compose-hint { flex: 1; }
.comment-form { margin-top: 24px; }
.comment-form-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-bottom: 14px; }
.comment-form label { display: flex; flex-direction: column; gap: 6px; color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); font-size: 11px; letter-spacing: 0.1em; }
.comment-form input,
.comment-form textarea {
  width: 100%;
  padding: 10px 14px;
  border: 1px solid var(--yk-color-border);
  border-radius: 10px;
  background: transparent;
  color: var(--yk-color-ink);
  font-size: 14px;
}
.comment-form input:focus,
.comment-form textarea:focus {
  outline: none;
  border-color: var(--yk-color-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--yk-color-primary) 18%, transparent);
}
.comment-form textarea { min-height: 110px; resize: vertical; line-height: 1.8; }
.comment-form-foot { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 14px; }
.comment-note { margin: 0; color: var(--yk-color-ink-faint); font-size: 12px; }
.comment-form-actions { display: flex; align-items: center; gap: 12px; }
.comment-cancel { padding: 8px 10px; border: 0; background: none; color: var(--yk-color-ink-faint); font-size: 13px; }
.comment-cancel:hover { color: var(--yk-color-ink); }
.comment-submit {
  padding: 10px 24px;
  border: 0;
  border-radius: 999px;
  background: var(--yk-color-ink);
  color: #ffffff;
  font-size: 13.5px;
  letter-spacing: 0.08em;
  transition: background 250ms ease, transform 250ms ease;
}
.comment-submit:hover { background: var(--yk-color-primary-strong); transform: translateY(-1px); }
.reply-banner { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; font-size: 12.5px; color: var(--yk-color-primary-strong); }

.comment-list,
.comment-children { margin: 20px 0 0; padding: 0; list-style: none; }
.comment { padding: 22px 0; border-bottom: 1px dashed var(--yk-color-border); }
.comment-list > .comment:last-child { border-bottom: 0; }
.comment-children { margin-top: 16px; padding-left: 20px; border-left: 2px solid var(--yk-color-border); }
.comment-children .comment { padding: 12px 0 0; border-bottom: 0; }
.comment header { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.comment-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  object-fit: cover;
  background: linear-gradient(145deg, var(--yk-color-primary), var(--yk-color-secondary));
  color: #ffffff;
  display: grid;
  place-items: center;
  font-family: var(--yk-font-serif);
  font-size: 14px;
  flex: none;
}
.comment-line { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.comment-name { font-size: 14px; font-weight: 700; color: var(--yk-color-ink); }
.comment time { color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); font-size: 11px; }
.comment-reply-btn { margin-left: auto; border: 0; background: none; color: var(--yk-color-ink-faint); font-size: 12px; }
.comment-reply-btn:hover { color: var(--yk-color-primary-strong); }
.comment p { margin: 0; font-size: 14.5px; line-height: 1.9; white-space: pre-wrap; }

/* 右下角「阅读工具」浮球 + 浮层 + 选集弹窗 */
.layout-switch { position: fixed; z-index: 61; right: 80px; bottom: 22px; }
.layout-fab {
  display: grid;
  width: 46px;
  height: 46px;
  place-items: center;
  border: 1px solid var(--yk-color-border);
  border-radius: 50%;
  background: var(--yk-color-surface);
  box-shadow: 0 8px 24px rgb(28 39 51 / 16%);
  color: var(--yk-color-ink-muted);
  transition: color 220ms ease, transform 220ms ease;
}
.layout-fab:hover { color: var(--yk-color-primary-strong); transform: translateY(-2px); }
.layout-menu {
  position: absolute;
  right: 0;
  bottom: 58px;
  width: 236px;
  padding: 12px;
  border: 1px solid var(--yk-color-border);
  border-radius: 14px;
  background: var(--yk-color-surface);
  box-shadow: 0 16px 42px rgb(28 39 51 / 18%);
  display: grid;
  gap: 8px;
}
.episode-open {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--yk-color-border);
  border-radius: 11px;
  background: var(--yk-color-surface);
  font-size: 13.5px;
}
.episode-open:hover { border-color: var(--yk-color-primary); background: var(--yk-color-surface-muted); }
.episode-open-pos { margin-left: auto; color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); font-size: 11.5px; }
.layout-menu-kicker { margin: 2px 4px 4px; color: var(--yk-color-ink-faint); font-family: var(--yk-font-mono); font-size: 10px; letter-spacing: 0.24em; text-transform: uppercase; }
.layout-options { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.layout-option {
  display: grid;
  gap: 3px;
  justify-items: center;
  padding: 8px 4px;
  border: 1px solid var(--yk-color-border);
  border-radius: 10px;
  background: var(--yk-color-surface);
  font-size: 12.5px;
}
.layout-option.active {
  border-color: var(--yk-color-primary-strong);
  background: var(--yk-color-primary-soft);
  color: var(--yk-color-primary-strong);
  font-weight: 600;
}
.layout-option small { font-family: var(--yk-font-mono); font-size: 10px; color: var(--yk-color-ink-faint); }
.layout-menu-section { display: none; }
@media (min-width: 1340px) { .layout-menu-section { display: block; } }
@media (max-width: 1339.5px) { .layout-switch:not(.has-episodes) { display: none; } }

.episode-mask {
  position: fixed;
  z-index: 200;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  background: rgb(24 32 40 / 42%);
  backdrop-filter: blur(6px);
}
.episode-modal {
  width: 640px;
  max-width: 100%;
  max-height: min(80vh, 720px);
  overflow-y: auto;
  padding: 26px 30px 22px;
  border-radius: 20px;
  background: var(--yk-color-surface);
  box-shadow: 0 18px 60px rgb(24 32 40 / 25%);
}
.episode-head { display: flex; align-items: baseline; gap: 12px; margin-bottom: 14px; }
.episode-head h3 { margin: 0; font-family: var(--yk-font-serif); font-size: 18px; }
.episode-close { margin-left: auto; border: 0; background: none; color: var(--yk-color-ink-faint); padding: 4px 8px; font-size: 18px; }
.episode-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.ep {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 10px 14px;
  border: 1px solid var(--yk-color-border);
  border-radius: 12px;
  font-size: 13.5px;
}
.ep:hover { border-color: var(--yk-color-primary); background: var(--yk-color-surface-muted); }
.ep .no { color: var(--yk-color-primary-strong); font-family: var(--yk-font-mono); font-size: 11px; font-weight: 700; }
.ep.read .t { color: var(--yk-color-ink-faint); }
.ep.read .no::after { content: ' ✓'; color: var(--yk-color-secondary-strong); }
.ep.now { border-color: var(--yk-color-secondary); background: var(--yk-color-secondary-soft); }
.ep.now .t, .ep.now .no { color: var(--yk-color-secondary-strong); font-weight: 600; }

@media (max-width: 1339px) {
  .post-toc, .post-notes { display: none; }
  .post-toc-mobile { display: block; }
}
@media (max-width: 760px) {
  .inner-page { width: min(100% - 40px, 1180px); padding-top: 104px; }
  .comment-form-grid, .post-nav, .series-box-nav, .episode-grid { grid-template-columns: 1fr; }
  .series-box-item + .series-box-item { border-left: 0; border-top: 1px dashed var(--yk-color-border); }
  .series-box-item.next, .post-nav-item.older { align-items: flex-start; text-align: left; }
}
`;

export class YukilogPageArticle extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['slug'];

  #article = null;
  #seriesChapters = [];
  #metrics = null;
  #comments = [];
  #loading = true;
  #activeHeading = '';
  #readPct = 0;
  #composeOpen = false;
  #replyTo = null;
  #toolsOpen = false;
  #episodesOpen = false;
  #layout = 'compact';
  #form = { display_name: '', email: '', website: '', content: '' };

  onConnect() {
    try {
      const saved = localStorage.getItem(LAYOUT_KEY);
      if (saved === 'compact' || saved === 'wide' || saved === 'full-compact') this.#layout = saved;
    } catch {}
    window.addEventListener('scroll', this.#onScroll, { passive: true, signal: this.signal });
    void this.#load();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'slug' && oldVal !== newVal && this.isConnected) {
      void this.#load();
      return;
    }
    super.attributeChangedCallback();
  }

  #onScroll = () => {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const pct = scrollable > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / scrollable) * 100))) : 0;
    this.#readPct = pct;
    const track = this.$('.toc-progress');
    if (track) track.style.height = `calc(${pct}% - 8px)`;
    const pctEl = this.$('.toc-foot b');
    if (pctEl) pctEl.textContent = `${pct}%`;

    const prose = this.$('yukilog-prose');
    const headings = prose?.root?.querySelectorAll('h2[id], h3[id], h4[id]') || [];
    let current = '';
    for (const h of headings) {
      if (h.getBoundingClientRect().top <= 130) current = h.id;
    }
    if (current && current !== this.#activeHeading) {
      this.#activeHeading = current;
      for (const link of this.$$('.post-toc-item')) {
        link.classList.toggle('is-active', link.dataset.target === current);
      }
    }
  };

  async #load() {
    const slug = this.getAttribute('slug');
    if (!slug) return;
    this.#loading = true;
    this.#article = null;
    this.#seriesChapters = [];
    this.#composeOpen = false;
    this.#replyTo = null;
    this.#episodesOpen = false;
    this.requestRender();

    try {
      const [detail, commentsRes] = await Promise.all([
        publicApi.articleDetail(slug),
        publicApi.articleComments(slug),
      ]);
      this.#article = detail;
      this.#comments = commentsRes.items || [];
      this.#metrics = { view_count: detail.views, like_count: detail.likes, liked: false };
      this.#loading = false;
      document.title = `${detail.title} · YukiLog`;

      if (detail.series?.slug) {
        markChapterRead(detail.series.slug, detail.slug);
        void publicApi.seriesDetail(detail.series.slug).then((s) => {
          this.#seriesChapters = s.chapters || [];
          this.requestRender();
        }).catch(() => {});
      }

      this.requestRender();
      void publicApi.recordArticleView(detail.id).then((m) => {
        this.#metrics = m;
        this.requestRender();
      }).catch(() => {});
    } catch (err) {
      this.#loading = false;
      toast.error(err?.message || '文章不存在或尚未发布');
      this.requestRender();
    }
  }

  async #toggleLike() {
    if (!this.#article || !this.#metrics) return;
    try {
      this.#metrics = this.#metrics.liked
        ? await publicApi.unlikeArticle(this.#article.id)
        : await publicApi.likeArticle(this.#article.id);
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  async #submitComment(event) {
    event.preventDefault();
    if (!this.#article) return;
    if (!this.#form.display_name.trim() || !this.#form.content.trim()) {
      return toast.error('请填写昵称和评论内容');
    }
    try {
      await publicApi.createArticleComment(this.#article.id, {
        parent_id: this.#replyTo?.id || null,
        display_name: this.#form.display_name.trim(),
        email: this.#form.email.trim() || null,
        website: this.#form.website.trim() || null,
        content: this.#form.content.trim(),
      });
      this.#form.content = '';
      this.#replyTo = null;
      this.#composeOpen = false;
      toast.success(PUBLIC_COPY.comments.submitted);
      this.requestRender();
    } catch (err) {
      toast.error(err?.message || COMMON_COPY.status.unknownError);
    }
  }

  template() {
    const c = PUBLIC_COPY.articles;
    const cm = PUBLIC_COPY.comments;
    if (this.#loading) {
      return html`<main class="inner-page"><div class="article-page"><yukilog-skeleton lines="8" height="24"></yukilog-skeleton></div></main>`;
    }
    const art = this.#article;
    if (!art) {
      return html`<main class="inner-page"><div class="article-page"><yukilog-empty text="未找到这篇文章"></yukilog-empty></div></main>`;
    }

    const roots = this.#comments.filter((item) => !item.parentId);
    const childrenByParent = new Map();
    for (const item of this.#comments) {
      if (!item.parentId) continue;
      const list = childrenByParent.get(item.parentId) || [];
      list.push(item);
      childrenByParent.set(item.parentId, list);
    }

    let h2Counter = 0;
    const tocItems = (art.headings || []).map((h) => ({
      ...h,
      no: h.level === 2 ? String(++h2Counter).padStart(2, '0') : '',
    }));

    const readSlugs = art.series ? (loadSeriesRead()[art.series.slug] || []) : [];
    const currentPos = art.series?.order != null ? art.series.order + 1 : null;

    return html`
      <main class="inner-page ${this.#layout === 'full-compact' ? 'is-full-compact' : ''}">
        <div class="article-page" data-layout="${this.#layout}">
          ${tocItems.length > 1
            ? html`
                <aside class="post-toc">
                  <div class="post-toc-sticky">
                    <p class="rail-kicker">${c.tocTitle}</p>
                    <nav class="toc" aria-label="文章目录">
                      <span class="toc-progress" aria-hidden="true"></span>
                      ${tocItems.map(
                        (h) => html`
                          <a class="post-toc-item level-${h.level}" href="#${h.id}" data-target="${h.id}">
                            ${h.no ? html`<span class="no">${h.no}</span>` : ''}
                            <span>${h.text}</span>
                          </a>
                        `,
                      )}
                    </nav>
                    <p class="toc-foot">已读 <b>${this.#readPct}%</b></p>
                  </div>
                </aside>
              `
            : ''}

          <a class="post-back" href="/articles" data-spa>← ${c.backToList}</a>

          <header class="post-head">
            <p class="post-kicker">
              ${art.category ? html`<a class="cat" href="/articles?category=${art.category.slug}" data-spa>${art.category.name}</a>` : 'ARTICLE'}
            </p>
            <h1>${art.title}</h1>
            <p class="post-meta">
              <time>${formatDotDate(art.publishedAt)}</time>
              <span class="dot"></span>
              <span>${this.#metrics?.view_count ?? art.views} ${c.viewsUnit}</span>
              <span class="dot"></span>
              <span>${this.#metrics?.like_count ?? art.likes} ${c.likesUnit}</span>
            </p>
            ${art.summary ? html`<p class="post-summary">${art.summary}</p>` : ''}
          </header>

          ${tocItems.length > 1
            ? html`
                <details class="post-toc-mobile">
                  <summary>${c.tocTitle}（${tocItems.length}）</summary>
                  <div class="toc-mobile-list">
                    ${tocItems.map(
                      (h) => html`
                        <a class="post-toc-item level-${h.level}" href="#${h.id}" data-target="${h.id}">
                          ${h.no ? html`<span class="no">${h.no}</span>` : ''}
                          <span>${h.text}</span>
                        </a>
                      `,
                    )}
                  </div>
                </details>
              `
            : ''}

          ${art.coverUrl
            ? html`<div class="post-cover"><yukilog-cover src="${art.coverUrl}" alt="${art.title}" seed="${art.slug}" adaptive></yukilog-cover></div>`
            : ''}

          <yukilog-prose></yukilog-prose>

          <p class="post-end" aria-hidden="true">完</p>

          ${art.tags?.length
            ? html`<div class="post-tags">
                ${art.tags.map((t) => html`<a class="post-tag" href="/articles?tag=${t.slug}" data-spa>#${t.name}</a>`)}
              </div>`
            : ''}

          <div class="post-foot">
            <span class="post-meta">最后更新于 ${formatDotDate(art.updatedAt)}</span>
            <button class="post-like ${this.#metrics?.liked ? 'liked' : ''}" type="button" data-act="like">
              <yukilog-icon name="heart" size="15"></yukilog-icon>
              <span>${this.#metrics?.liked ? c.likedButton : c.likeButton} · ${this.#metrics?.like_count ?? art.likes}</span>
            </button>
          </div>

          ${art.series
            ? html`
                <section class="series-box">
                  <a class="series-box-head" href="/series/${art.series.slug}" data-spa>
                    <span class="series-box-kicker">系列</span>
                    <span class="series-box-name">${art.series.name}</span>
                    <span class="series-box-pos">${currentPos ? `${currentPos} / ` : ''}${art.series.total} 章</span>
                  </a>
                  <div class="series-box-nav">
                    ${art.series.prev
                      ? html`<a class="series-box-item prev" href="/articles/${art.series.prev.slug}" data-spa><span class="series-box-item-kicker">← 上一章</span><span class="series-box-item-title">${art.series.prev.seriesTitle || art.series.prev.title}</span></a>`
                      : html`<div class="series-box-item is-empty"><span class="series-box-item-kicker">← 上一章</span><span class="series-box-item-title">这是系列的起点</span></div>`}
                    ${art.series.next
                      ? html`<a class="series-box-item next" href="/articles/${art.series.next.slug}" data-spa><span class="series-box-item-kicker">下一章 →</span><span class="series-box-item-title">${art.series.next.seriesTitle || art.series.next.title}</span></a>`
                      : html`<div class="series-box-item next is-empty"><span class="series-box-item-kicker">下一章 →</span><span class="series-box-item-title">已读到最新一章</span></div>`}
                  </div>
                </section>
              `
            : ''}

          <nav class="post-nav" aria-label="相邻文章">
            ${art.prev
              ? html`<a class="post-nav-item" href="/articles/${art.prev.slug}" data-spa><span class="post-nav-kicker">← ${c.prevArticle}</span><span class="post-nav-title">${art.prev.title}</span></a>`
              : html`<div></div>`}
            ${art.next
              ? html`<a class="post-nav-item older" href="/articles/${art.next.slug}" data-spa><span class="post-nav-kicker">${c.nextArticle} →</span><span class="post-nav-title">${art.next.title}</span></a>`
              : html`<div></div>`}
          </nav>

          <section class="comments" id="comments">
            <header class="comments-head">
              <h2>${cm.title}</h2>
              <span class="comments-count">${cm.count(this.#comments.length)}</span>
            </header>

            ${art.allowComments
              ? this.#composeOpen || this.#replyTo
                ? html`
                    <form class="comment-form" id="comment-form">
                      ${this.#replyTo
                        ? html`<div class="reply-banner"><span>${cm.replyingTo(this.#replyTo.name)}</span><button type="button" class="comment-cancel" data-act="cancel-reply">${cm.cancelReply}</button></div>`
                        : ''}
                      <div class="comment-form-grid">
                        <label>${cm.fieldName}<input data-cf="display_name" required placeholder="${cm.fieldNamePlaceholder}" value="${this.#form.display_name}"></label>
                        <label>${cm.fieldEmail}<input type="email" data-cf="email" placeholder="${cm.fieldEmailPlaceholder}" value="${this.#form.email}"></label>
                        <label>${cm.fieldWebsite}<input type="url" data-cf="website" placeholder="${cm.fieldWebsitePlaceholder}" value="${this.#form.website}"></label>
                      </div>
                      <label>${cm.fieldContent}<textarea data-cf="content" required placeholder="${cm.fieldContentPlaceholder}">${this.#form.content}</textarea></label>
                      <div class="comment-form-foot">
                        <p class="comment-note">${cm.note}</p>
                        <div class="comment-form-actions">
                          <button type="button" class="comment-cancel" data-act="close-compose">先不写了</button>
                          <button type="submit" class="comment-submit">${cm.submit}</button>
                        </div>
                      </div>
                    </form>
                  `
                : html`
                    <button type="button" class="comment-compose" data-act="open-compose">
                      <yukilog-icon name="comment" size="16"></yukilog-icon>
                      <span class="comment-compose-hint">写下你的想法…</span>
                      <yukilog-icon name="chevron-down" size="15"></yukilog-icon>
                    </button>
                  `
              : html`<p class="comment-note" style="margin-top:20px">${cm.closed}</p>`}

            ${roots.length
              ? html`
                  <ol class="comment-list">
                    ${roots.map(
                      (item) => html`
                        <li class="comment">
                          <header>
                            ${item.avatarUrl
                              ? html`<img class="comment-avatar" src="${item.avatarUrl}" alt="" loading="lazy">`
                              : html`<span class="comment-avatar">${item.displayName.slice(0, 1)}</span>`}
                            <div>
                              <div class="comment-line">
                                <span class="comment-name">${item.displayName}</span>
                                <time>${formatDate(item.createdAt, { withTime: true })}</time>
                              </div>
                            </div>
                            ${art.allowComments
                              ? html`<button type="button" class="comment-reply-btn" data-reply="${item.id}" data-rname="${item.displayName}">${cm.reply}</button>`
                              : ''}
                          </header>
                          <p>${rawHtml(item.contentHtml)}</p>
                          ${(childrenByParent.get(item.id) || []).length
                            ? html`
                                <ol class="comment-children">
                                  ${childrenByParent.get(item.id).map(
                                    (child) => html`
                                      <li class="comment">
                                        <header>
                                          ${child.avatarUrl
                                            ? html`<img class="comment-avatar" src="${child.avatarUrl}" alt="" loading="lazy">`
                                            : html`<span class="comment-avatar">${child.displayName.slice(0, 1)}</span>`}
                                          <div class="comment-line">
                                            <span class="comment-name">${child.displayName}</span>
                                            <time>${formatDate(child.createdAt, { withTime: true })}</time>
                                          </div>
                                        </header>
                                        <p>${rawHtml(child.contentHtml)}</p>
                                      </li>
                                    `,
                                  )}
                                </ol>
                              `
                            : ''}
                        </li>
                      `,
                    )}
                  </ol>
                `
              : html`<p class="comment-note" style="margin-top:24px">${cm.empty}</p>`}
          </section>

          ${art.notes?.length
            ? html`
                <aside class="post-notes">
                  <div class="post-notes-sticky">
                    <p class="rail-kicker">${c.notesTitle}</p>
                    ${art.notes.map(
                      (note) => html`
                        <div class="note-card" data-note="${note.anchor}">
                          <span class="note-idx">[${note.anchor.replace(/^note-/, '')}]</span>
                          <span>${rawHtml(note.html)}</span>
                        </div>
                      `,
                    )}
                  </div>
                </aside>
              `
            : ''}
        </div>
      </main>

      <div class="layout-switch ${art.series ? 'has-episodes' : ''}">
        <button class="layout-fab" type="button" data-act="toggle-tools" aria-label="阅读工具" title="阅读工具">
          <yukilog-icon name="sliders" size="18"></yukilog-icon>
        </button>
        ${this.#toolsOpen
          ? html`
              <div class="layout-menu">
                ${art.series
                  ? html`
                      <button type="button" class="episode-open" data-act="open-episodes">
                        <yukilog-icon name="series" size="16"></yukilog-icon>
                        <span>选集目录</span>
                        <span class="episode-open-pos">${currentPos ? `${currentPos}/` : ''}${art.series.total}</span>
                      </button>
                    `
                  : ''}
                <div class="layout-menu-section">
                  <p class="layout-menu-kicker">阅读版面</p>
                  <div class="layout-options">
                    ${[
                      ['compact', '标准', '720'],
                      ['wide', '宽松', '880'],
                      ['full-compact', '全宽', '60%'],
                    ].map(
                      ([id, name, desc]) => html`
                        <button type="button" class="layout-option ${this.#layout === id ? 'active' : ''}" data-layout-opt="${id}">
                          <span>${name}</span><small>${desc}</small>
                        </button>
                      `,
                    )}
                  </div>
                </div>
              </div>
            `
          : ''}
      </div>

      ${this.#episodesOpen && art.series
        ? html`
            <div class="episode-mask" data-act="close-episodes">
              <div class="episode-modal" data-stop>
                <div class="episode-head">
                  <h3>${art.series.name}</h3>
                  <span class="episode-open-pos">${this.#seriesChapters.length} 章</span>
                  <button type="button" class="episode-close" data-act="close-episodes" aria-label="关闭">×</button>
                </div>
                <div class="episode-grid">
                  ${this.#seriesChapters.map(
                    (ch, idx) => html`
                      <a
                        class="ep ${ch.slug === art.slug ? 'now' : ''} ${readSlugs.includes(ch.slug) ? 'read' : ''}"
                        href="/articles/${ch.slug}"
                        data-spa
                      >
                        <span class="no">${String(idx + 1).padStart(2, '0')}</span>
                        <span class="t">${ch.seriesTitle || ch.title}</span>
                      </a>
                    `,
                  )}
                </div>
              </div>
            </div>
          `
        : ''}
    `;
  }

  onRendered() {
    const prose = this.$('yukilog-prose');
    if (prose && this.#article) {
      prose.contentHtml = this.#article.html;
      prose.addEventListener(
        'note-click',
        (e) => {
          const card = this.$(`[data-note="${CSS.escape(e.detail.anchor)}"]`);
          if (!card) return;
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          card.classList.add('is-flash');
          setTimeout(() => card.classList.remove('is-flash'), 1200);
        },
        { signal: this.signal },
      );
    }

    for (const link of this.$$('.post-toc-item')) {
      link.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          const target = this.$('yukilog-prose')?.root?.getElementById(link.dataset.target);
          target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
        { signal: this.signal },
      );
    }

    this.$('[data-act="like"]')?.addEventListener('click', () => void this.#toggleLike(), { signal: this.signal });
    this.$('[data-act="open-compose"]')?.addEventListener('click', () => { this.#composeOpen = true; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="close-compose"]')?.addEventListener('click', () => { this.#composeOpen = false; this.#replyTo = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="cancel-reply"]')?.addEventListener('click', () => { this.#replyTo = null; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="toggle-tools"]')?.addEventListener('click', () => { this.#toolsOpen = !this.#toolsOpen; this.requestRender(); }, { signal: this.signal });
    this.$('[data-act="open-episodes"]')?.addEventListener('click', () => { this.#toolsOpen = false; this.#episodesOpen = true; this.requestRender(); }, { signal: this.signal });
    for (const el of this.$$('[data-act="close-episodes"]')) {
      el.addEventListener('click', () => { this.#episodesOpen = false; this.requestRender(); }, { signal: this.signal });
    }
    this.$('[data-stop]')?.addEventListener('click', (e) => e.stopPropagation(), { signal: this.signal });

    for (const btn of this.$$('[data-layout-opt]')) {
      btn.addEventListener('click', () => {
        this.#layout = btn.dataset.layoutOpt;
        try { localStorage.setItem(LAYOUT_KEY, this.#layout); } catch {}
        this.#toolsOpen = false;
        this.requestRender();
      }, { signal: this.signal });
    }

    const form = this.$('#comment-form');
    if (form) {
      for (const key of ['display_name', 'email', 'website', 'content']) {
        form.querySelector(`[data-cf="${key}"]`)?.addEventListener('input', (e) => { this.#form[key] = e.target.value; }, { signal: this.signal });
      }
      form.addEventListener('submit', (e) => void this.#submitComment(e), { signal: this.signal });
    }

    for (const btn of this.$$('[data-reply]')) {
      btn.addEventListener('click', () => {
        this.#replyTo = { id: btn.dataset.reply, name: btn.dataset.rname };
        this.#composeOpen = true;
        this.requestRender();
      }, { signal: this.signal });
    }

    for (const a of this.$$('a[data-spa]')) {
      a.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        this.#episodesOpen = false;
        navigatePath(a.getAttribute('href'));
      }, { signal: this.signal });
    }
  }
}

defineElement('yukilog-page-article', YukilogPageArticle);
