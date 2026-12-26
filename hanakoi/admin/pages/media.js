/**
 * 管理端媒体库页：<yukilog-admin-media>
 * - 顶栏：毛玻璃胶囊滑块 <yukilog-tabs>（媒体库 / 正文外链扫描）+ 双 Tab 通用实时搜索；
 * - 媒体库：等高双联入库舱（左点击/拖拽/粘贴多文件上传、右 URL 悬浮完整无裁切预览框）+ 用途分类 / 排序 / 完整适配与铺满裁切切换 +
 *   视口自适应 4:3 画框网格（支持图片 / GIF / 视频 / 音频完整预览与 .ly 引用复制）+ 未使用媒体批量勾选删除 + 吸底共享翻页；
 * - 正文外链扫描：自动按后缀区分图片/视频/音频做预览退避（零破图）、合并去重引用出处（文章/动态均直达编辑页）、
 *   支持重新扫描、一键「拉取并替换正文」与「拉取入库」等宽双闭环操作（含外链音频拉取）。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatBytes } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { confirmModal } from '../../shared/components/confirm-modal.js';
import { adminApi } from '../api/client.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';
import { createMediaUploadQueue } from '../state/upload-batch.js';
import {
  buildMediaCategoryOptions,
  classifyMediaList,
  describeMediaRefs,
  matchesMediaCategory,
} from '../state/media-usage.js';

const DEFAULT_LIB_PAGE_SIZE = 12;
const DEFAULT_EXT_PAGE_SIZE = 8;
const BULK_DELETE_CONCURRENCY = 3;
const FIT_STORAGE_KEY = 'yukilog:admin:media-fit';

const EXT_FILTER_ORDER = Object.freeze(['all', 'image', 'gif', 'video', 'audio', 'article', 'dynamic']);
const QUERY_DEFAULTS = Object.freeze({
  tab: 'library',
  cat: 'all',
  kind: 'all',
  sort: 'newest',
  q: '',
  page: 1,
  extFilter: 'all',
  extQ: '',
  extPage: 1,
});
const VALID_TABS = new Set(['library', 'external']);
const VALID_KINDS = new Set(['all', 'image', 'video', 'audio']);
const VALID_SORTS = new Set(['newest', 'size_desc', 'size_asc']);
const VALID_EXT_FILTERS = new Set(EXT_FILTER_ORDER);

const sheet = await loadStyleSheet(new URL('./media.css', import.meta.url));

function parsePageParam(raw) {
  const n = Number.parseInt(raw || '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function readStoredFitMode() {
  try {
    return sessionStorage.getItem(FIT_STORAGE_KEY) === 'cover' ? 'cover' : 'contain';
  } catch {
    return 'contain';
  }
}

function writeStoredFitMode(mode) {
  try {
    sessionStorage.setItem(FIT_STORAGE_KEY, mode === 'cover' ? 'cover' : 'contain');
  } catch {
    // 忽略隐私模式存储限制
  }
}

function parseHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u;
  } catch {
    return null;
  }
  return null;
}

function detectMediaKindFromUrl(url) {
  let pathname = '';
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    pathname = String(url || '').toLowerCase();
  }
  if (/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/.test(pathname)) return 'audio';
  if (/\.(mp4|webm|mov|m4v)$/.test(pathname)) return 'video';
  if (/\.gif$/.test(pathname)) return 'gif';
  return 'image';
}

function isImageLikeKind(kind) {
  return kind === 'image' || kind === 'gif';
}

function canFetchExternalKind(url, kind) {
  if (kind === 'video') {
    let pathname = '';
    try {
      pathname = new URL(url).pathname.toLowerCase();
    } catch {
      pathname = '';
    }
    return /\.(mp4|webm)$/.test(pathname);
  }
  return true;
}

/** 对同一 URL 下的重复引用（例如文章内源码示例+渲染各出现一次）按 (kind, id) 合并去重并累计次数。 */
function dedupeUsages(usages) {
  const map = new Map();
  for (const u of usages || []) {
    const key = `${u.kind}:${u.id}`;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, { ...u, count: 1 });
    }
  }
  return [...map.values()];
}

function resolveMediaUrl(item) {
  return item?.url || (item?.storage_key ? `/media/${item.storage_key}` : '');
}

function resolveAudioFormatLabel(item) {
  const mime = String(item?.media_type || '').toLowerCase();
  const name = String(item?.original_name || '').toLowerCase();
  const extMatch = name.match(/\.([a-z0-9]+)$/);
  if (extMatch) {
    const ext = extMatch[1];
    if (['mp3', 'ogg', 'wav', 'flac', 'm4a', 'aac', 'opus', 'weba'].includes(ext)) {
      return ext.toUpperCase();
    }
  }
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3';
  if (mime.includes('ogg')) return 'OGG';
  if (mime.includes('wav')) return 'WAV';
  if (mime.includes('flac')) return 'FLAC';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'M4A';
  if (mime.includes('aac')) return 'AAC';
  if (mime.includes('opus')) return 'OPUS';
  if (mime.startsWith('audio/')) {
    const sub = mime.slice('audio/'.length).split(';')[0].replace(/^x-/, '').toUpperCase();
    if (sub) return sub;
  }
  return ADMIN_COPY.media.audioBadge;
}

function buildLySnippet(item) {
  const alt = (item.original_name || ADMIN_COPY.media.defaultAlt).replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '');
  const mediaUrl = resolveMediaUrl(item);
  if (item.media_type?.startsWith('video/')) {
    return `![${alt}](${mediaUrl}){type=video}`;
  }
  if (item.media_type?.startsWith('audio/')) {
    return `![${alt}](${mediaUrl}){type=audio}`;
  }
  return `![${alt}](${mediaUrl})`;
}

/** 根据原始宽高解析直观构图标签（横图 / 竖图 / 方图）。 */
function resolveAspectHint(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!(w > 0 && h > 0)) return null;
  const ratio = w / h;
  if (ratio > 1.08) return { key: 'landscape', label: ADMIN_COPY.media.ratioLandscape };
  if (ratio < 0.92) return { key: 'portrait', label: ADMIN_COPY.media.ratioPortrait };
  return { key: 'square', label: ADMIN_COPY.media.ratioSquare };
}

/** 收集媒体被引用的精确来源与可直达解绑入口链接。 */
function collectMediaRefLinks(item, store) {
  if (!item?.id) return [];
  const u = ADMIN_COPY.media.usageLabels;
  const cats = ADMIN_COPY.media.categories;
  const links = [];
  const seen = new Set();
  const push = (label, href) => {
    if (!label) return;
    const key = `${href}|${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ label, href });
  };

  const settings = store?.settings;
  if (settings) {
    const heroList = Array.isArray(settings.heroBackgroundMediaIds) ? settings.heroBackgroundMediaIds : [];
    for (const entry of heroList) {
      const id = typeof entry === 'string' ? entry : entry?.mediaId;
      if (id === item.id) push(cats.hero, '#/settings');
    }
    if (settings.mastheadMediaId === item.id) {
      push(cats.masthead, '#/settings');
    }
    if (settings.avatarMediaId === item.id) {
      push(u.siteAvatar, '#/settings');
    }
  }

  for (const art of store?.articles || []) {
    if (art.cover_media_id === item.id) {
      push(u.articleCover(art.title), `#/articles/${art.id}`);
    }
  }

  for (const s of store?.series || []) {
    if (s.cover_media_id === item.id) {
      push(u.seriesCover(s.name), `#/series/${s.id}`);
    }
  }

  for (const dyn of store?.dynamics || []) {
    const snippet = String(dyn.content_markdown || '').replace(/\s+/g, ' ').slice(0, 18);
    if ((dyn.media || []).some((m) => m.id === item.id)) {
      push(u.dynamicMedia(snippet || dyn.id.slice(0, 8)), `#/dynamics/${dyn.id}`);
    }
  }

  for (const fr of store?.friends || []) {
    if (fr.avatar_media_id === item.id) {
      push(u.friendAvatar(fr.name), '#/friends');
    }
  }

  const needles = [item.url, item.card_url, item.thumb_url].filter(Boolean);
  if (needles.length) {
    for (const art of store?.articles || []) {
      if (art.body_markdown && needles.some((n) => art.body_markdown.includes(n))) {
        push(u.articleBody(art.title), `#/articles/${art.id}`);
      }
    }
    for (const dyn of store?.dynamics || []) {
      if (dyn.content_markdown && needles.some((n) => dyn.content_markdown.includes(n))) {
        const snippet = dyn.content_markdown.replace(/\s+/g, ' ').slice(0, 18);
        push(u.dynamicBody(snippet || dyn.id.slice(0, 8)), `#/dynamics/${dyn.id}`);
      }
    }
  }

  return links;
}

export class YukilogAdminMedia extends YukilogElement {
  static styles = [sheet];
  static observedAttributes = ['tab'];

  #mounted = false;
  #tab = 'library';
  #category = 'all';
  #mediaKind = 'all';
  #sort = 'newest';
  #fitMode = readStoredFitMode();
  #query = '';
  #page = 1;
  #totalPages = 1;
  #libPageSize = DEFAULT_LIB_PAGE_SIZE;

  #selectedUnused = new Set();
  #bulkDeleting = false;
  #lastPageItems = [];

  #extFilter = 'all';
  #extQuery = '';
  #extPage = 1;
  #extTotalPages = 1;
  #extPageSize = DEFAULT_EXT_PAGE_SIZE;
  #replacingUrls = new Set();

  #libFit = null;
  #extFit = null;
  #libFitReady = false;
  #extFitReady = false;
  #pinnedLibPage = 0;
  #pinnedExtPage = 0;

  #fetchUrl = '';
  #fetchPreviewOpen = false;
  #fetching = false;
  #uploadState = null;
  #uploadQueue = null;
  #runFreshCount = 0;
  #runDupCount = 0;
  #runSingleDupItem = null;
  #runSimilarMatches = [];
  #freshIds = new Set();
  #externalRefs = null;
  #loadingExternal = false;
  #pendingSimilar = null;
  #previewTimer = 0;

  #applyParams(params, { fallbackTab = 'library', pinPages = false } = {}) {
    const rawTab = params.get('tab') || '';
    const nextTab = VALID_TABS.has(rawTab)
      ? rawTab
      : VALID_TABS.has(fallbackTab)
        ? fallbackTab
        : QUERY_DEFAULTS.tab;
    const nextCat = params.get('cat') || QUERY_DEFAULTS.cat;
    const rawKind = params.get('kind') || '';
    const nextKind = VALID_KINDS.has(rawKind) ? rawKind : QUERY_DEFAULTS.kind;
    const rawSort = params.get('sort') || '';
    const nextSort = VALID_SORTS.has(rawSort) ? rawSort : QUERY_DEFAULTS.sort;
    const nextQuery = params.get('q') || QUERY_DEFAULTS.q;
    const nextPage = parsePageParam(params.get('page'));

    const rawExtFilter = params.get('extFilter') || '';
    const nextExtFilter = VALID_EXT_FILTERS.has(rawExtFilter) ? rawExtFilter : QUERY_DEFAULTS.extFilter;
    const nextExtQuery = params.get('extQ') || QUERY_DEFAULTS.extQ;
    const nextExtPage = parsePageParam(params.get('extPage'));

    const tabChanged = nextTab !== this.#tab;
    const libChanged =
      nextCat !== this.#category ||
      nextKind !== this.#mediaKind ||
      nextSort !== this.#sort ||
      nextQuery !== this.#query ||
      nextPage !== this.#page;
    const extChanged =
      nextExtFilter !== this.#extFilter ||
      nextExtQuery !== this.#extQuery ||
      nextExtPage !== this.#extPage;

    this.#tab = nextTab;
    this.#category = nextCat;
    this.#mediaKind = nextKind;
    this.#sort = nextSort;
    this.#query = nextQuery;
    this.#page = nextPage;
    this.#extFilter = nextExtFilter;
    this.#extQuery = nextExtQuery;
    this.#extPage = nextExtPage;
    this.#pinnedLibPage = pinPages && nextPage > 1 ? nextPage : 0;
    this.#pinnedExtPage = pinPages && nextExtPage > 1 ? nextExtPage : 0;

    return { tabChanged, libChanged, extChanged };
  }

  #syncHash() {
    writeHashParams(
      '#/media',
      {
        tab: this.#tab,
        cat: this.#category,
        kind: this.#mediaKind,
        sort: this.#sort,
        q: this.#query,
        page: this.#page,
        extFilter: this.#extFilter,
        extQ: this.#extQuery,
        extPage: this.#extPage,
      },
      QUERY_DEFAULTS,
    );
  }

  #syncLibraryControls() {
    const sortSelect = this.$('#media-sort');
    if (sortSelect && sortSelect.value !== this.#sort) sortSelect.value = this.#sort;
    const kindSeg = this.$('#media-kind-seg');
    if (kindSeg && kindSeg.value !== this.#mediaKind) kindSeg.value = this.#mediaKind;
    const search = this.$('#media-search');
    if (this.#tab === 'library' && search && search.value !== this.#query) {
      search.value = this.#query;
    }
  }

  onRouteQueryChange(params) {
    const diff = this.#applyParams(params);
    if (!this.#mounted) return;
    if (!diff.tabChanged && !diff.libChanged && !diff.extChanged) return;

    if (diff.tabChanged) {
      this.#closeFetchPreview();
      this.#syncTabs();
      this.#syncTabPanes();
      this.#syncLibraryControls();
      if (this.#tab === 'external') void this.#loadExternalRefs();
      else this.#renderLibrary(0, false);
      this.#remeasureActiveTab();
      return;
    }

    if (this.#tab === 'library' && diff.libChanged) {
      this.#syncLibraryControls();
      this.#renderLibrary(0, true);
    } else if (this.#tab === 'external' && diff.extChanged) {
      this.#syncTabPanes();
      this.#renderExternal(0, true);
    }
  }

  onConnect() {
    const initTab = this.getAttribute('tab') === 'external' ? 'external' : 'library';
    this.#applyParams(readHashParams(), { fallbackTab: initTab, pinPages: true });

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;
        if (this.#mounted) {
          this.#syncTabs();
          if (this.#tab === 'library') this.#renderLibrary(0, false);
        }
      },
      { signal: this.signal },
    );

    // 点击 URL 拉取区外部自动收起悬浮预览框
    document.addEventListener(
      'mousedown',
      (event) => {
        if (!this.#fetchPreviewOpen) return;
        const zone = this.$('#fetch-zone');
        if (zone && !event.composedPath().includes(zone)) {
          this.#closeFetchPreview();
        }
      },
      { signal: this.signal },
    );

    // 键盘 ← / → 翻页 + ESC 收起 URL 预览浮窗
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.#fetchPreviewOpen) {
          this.#closeFetchPreview();
          return;
        }
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (
          document.querySelector('yukilog-confirm-modal[open]') ||
          this.$('#media-similar-modal')?.open ||
          this.$('#media-video-modal')?.open
        ) {
          return;
        }
        const target = e.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;

        if (this.#tab === 'library') {
          if (e.key === 'ArrowLeft' && this.#page > 1) {
            e.preventDefault();
            this.#goPage(this.#page - 1);
          } else if (e.key === 'ArrowRight' && this.#page < this.#totalPages) {
            e.preventDefault();
            this.#goPage(this.#page + 1);
          }
        } else if (this.#tab === 'external') {
          if (e.key === 'ArrowLeft' && this.#extPage > 1) {
            e.preventDefault();
            this.#goExtPage(this.#extPage - 1);
          } else if (e.key === 'ArrowRight' && this.#extPage < this.#extTotalPages) {
            e.preventDefault();
            this.#goExtPage(this.#extPage + 1);
          }
        }
      },
      { signal: this.signal },
    );

    // 支持页面内直接 Ctrl+V 粘贴剪贴板图片快速上传
    window.addEventListener(
      'paste',
      (event) => {
        if (this.#tab !== 'library') return;
        const target = event.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
        const files = [...(event.clipboardData?.files || [])].filter(
          (f) => f.type.startsWith('image/') || f.type.startsWith('video/') || f.type.startsWith('audio/'),
        );
        if (files.length) {
          event.preventDefault();
          void this.#uploadFiles(files);
        }
      },
      { signal: this.signal },
    );
  }

  onDisconnect() {
    if (this.#previewTimer) clearTimeout(this.#previewTimer);
    this.#uploadQueue?.destroy();
    this.#uploadQueue = null;
    this.#uploadState = null;
    this.#stopPreviewMedia();
    this.#libFit?.disconnect();
    this.#libFit = null;
    this.#extFit?.disconnect();
    this.#extFit = null;
  }

  attributeChangedCallback(name, _old, next) {
    if (name === 'tab') {
      const normalized = next === 'external' ? 'external' : 'library';
      if (normalized !== this.#tab) {
        this.#tab = normalized;
        if (this.#mounted) {
          this.#closeFetchPreview();
          this.#syncTabs();
          this.#syncTabPanes();
          if (this.#tab === 'external') void this.#loadExternalRefs();
          else this.#renderLibrary(0, false);
          this.#remeasureActiveTab();
        }
      }
      return;
    }
    super.attributeChangedCallback(name, _old, next);
  }

  #remeasureActiveTab() {
    requestAnimationFrame(() => {
      if (!this.isConnected) return;
      if (this.#tab === 'external') {
        this.#extFit?.measure();
        this.#extFitReady = true;
        if (this.#externalRefs !== null) this.#pinnedExtPage = 0;
      } else {
        this.#libFit?.measure();
        this.#libFitReady = true;
        this.#pinnedLibPage = 0;
      }
    });
  }

  #goPage(next) {
    this.#pinnedLibPage = 0;
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#syncHash();
    this.#renderLibrary(dir, true);
  }

  #goExtPage(next) {
    this.#pinnedExtPage = 0;
    const clamped = Math.max(1, Math.min(this.#extTotalPages, next));
    if (clamped === this.#extPage) return;
    const dir = clamped > this.#extPage ? 1 : -1;
    this.#extPage = clamped;
    this.#syncHash();
    this.#renderExternal(dir, true);
  }

  #markFresh(id) {
    if (!id) return;
    this.#freshIds.add(id);
    setTimeout(() => {
      this.#freshIds.delete(id);
      const card = this.$(`[data-media-id="${id}"]`);
      card?.classList.remove('is-fresh');
    }, 2600);
  }

  #findClassifiedById(id) {
    if (!id) return null;
    const classified = classifyMediaList(adminStore.media, adminStore);
    return classified.find((item) => item.id === id) || null;
  }

  #stripUploadMeta(res) {
    const { duplicated: _d, similar_media: _s, ...media } = res || {};
    return media;
  }

  #syncFitMode() {
    const stage = this.$('#media-library-body');
    stage?.classList.toggle('is-fit-cover', this.#fitMode === 'cover');
    const seg = this.$('#media-fit-seg');
    if (seg && seg.value !== this.#fitMode) seg.value = this.#fitMode;
  }

  #syncExtRescanButton() {
    const btn = this.$('#ext-rescan-btn');
    const icon = this.$('#ext-rescan-icon');
    const label = this.$('#ext-rescan-label');
    const c = ADMIN_COPY.media;
    if (btn) btn.toggleAttribute('loading', this.#loadingExternal);
    icon?.classList.toggle('is-hidden', this.#loadingExternal);
    if (label) label.textContent = this.#loadingExternal ? c.extRescanning : c.extRescan;
  }

  #openSimilarModal(uploadedItem, similarList) {
    const best = Array.isArray(similarList) ? similarList[0] : null;
    if (!uploadedItem || !best) return;
    this.#openPairReviewModal(uploadedItem, best, {
      mode: 'upload',
      similarity: Number(best.similarity) || 0,
    });
  }

  #configurePairFooterButtons(specs) {
    const btns = [this.$('#pair-btn-1'), this.$('#pair-btn-2'), this.$('#pair-btn-3')];
    btns.forEach((btn, idx) => {
      if (!btn) return;
      const spec = specs[idx];
      if (!spec) {
        btn.classList.add('is-hidden');
        btn.dataset.pairAct = '';
        btn.removeAttribute('loading');
        return;
      }
      btn.classList.remove('is-hidden');
      btn.setAttribute('tone', spec.tone);
      btn.textContent = spec.label;
      btn.dataset.pairAct = spec.act;
      btn.removeAttribute('loading');
    });
  }

  #openPairReviewModal(leftItem, rightItem, { mode = 'similar', similarity = 0, groupNo = 0 } = {}) {
    if (!leftItem || !rightItem) return;
    this.#pendingSimilar = { left: leftItem, right: rightItem, mode, groupNo };

    const host = this.$('#media-similar-body');
    const modal = this.$('#media-similar-modal');
    if (!host || !modal) return;
    const c = ADMIN_COPY.media;

    const classifiedLeft = this.#findClassifiedById(leftItem.id) || leftItem;
    const classifiedRight = this.#findClassifiedById(rightItem.id) || rightItem;
    const leftRefs = describeMediaRefs(classifiedLeft);
    const rightRefs = describeMediaRefs(classifiedRight);
    const leftSrc = leftItem.card_url || leftItem.thumb_url || leftItem.url;
    const rightSrc = rightItem.card_url || rightItem.thumb_url || rightItem.url;

    const title = mode === 'confirmed'
      ? c.confirmedGroupTitle(groupNo || 1)
      : mode === 'upload'
        ? c.similarModalTitle
        : c.similarReviewTitle;
    const lead = mode === 'confirmed' ? c.confirmedGroupLead : c.similarModalLead;
    const leftHead = mode === 'upload' ? c.similarNewLabel : c.similarLeftLabel;
    const rightHead = mode === 'confirmed'
      ? c.similarRightLabel
      : c.similarExistingLabel(similarity);

    modal.heading = title;

    renderInto(
      host,
      html`
        <p class="similar-lead">${lead}</p>
        <div class="similar-compare">
          <div class="similar-pane">
            <div class="similar-pane-head"><span>${leftHead}</span></div>
            <img class="similar-thumb" src="${leftSrc}" alt="${leftItem.original_name}" data-sim-zoom="left">
            <div class="similar-name" data-tip="${leftItem.original_name}">${leftItem.original_name}</div>
            <div class="similar-meta">
              ${leftItem.width && leftItem.height ? `${leftItem.width}×${leftItem.height} · ` : ''}${formatBytes(leftItem.byte_size)}
            </div>
            <div class="similar-ref ${leftRefs ? '' : 'is-unused'}">
              ${leftRefs ? c.similarUsedNote(leftRefs) : c.similarUnusedNote}
            </div>
          </div>
          <div class="similar-pane is-match">
            <div class="similar-pane-head"><span>${rightHead}</span></div>
            <img class="similar-thumb" src="${rightSrc}" alt="${rightItem.original_name}" data-sim-zoom="right">
            <div class="similar-name" data-tip="${rightItem.original_name}">${rightItem.original_name}</div>
            <div class="similar-meta">
              ${rightItem.width && rightItem.height ? `${rightItem.width}×${rightItem.height} · ` : ''}${formatBytes(rightItem.byte_size)}
            </div>
            <div class="similar-ref ${rightRefs ? '' : 'is-unused'}">
              ${rightRefs ? c.similarUsedNote(rightRefs) : c.similarUnusedNote}
            </div>
          </div>
        </div>
      `,
    );

    if (mode === 'confirmed') {
      this.#configurePairFooterButtons([
        { act: 'close', tone: 'ghost', label: COMMON_COPY.actions.close },
        { act: 'clear', tone: 'danger', label: c.similarUngroup },
      ]);
    } else if (mode === 'upload') {
      this.#configurePairFooterButtons([
        { act: 'ignore', tone: 'ghost', label: c.similarMarkNotDup },
        { act: 'confirm', tone: 'secondary', label: c.similarMarkConfirmed },
        { act: 'reuse', tone: 'danger', label: c.similarUseExisting },
      ]);
    } else {
      this.#configurePairFooterButtons([
        { act: 'close', tone: 'ghost', label: COMMON_COPY.actions.close },
        { act: 'ignore', tone: 'secondary', label: c.similarMarkNotDup },
        { act: 'confirm', tone: 'ink', label: c.similarMarkConfirmed },
      ]);
    }

    const gallery = [
      { src: leftItem.url, alt: leftItem.original_name || '' },
      { src: rightItem.url, alt: rightItem.original_name || '' },
    ];
    host.querySelector('[data-sim-zoom="left"]')?.addEventListener('click', () => openImageViewer(gallery, 0));
    host.querySelector('[data-sim-zoom="right"]')?.addEventListener('click', () => openImageViewer(gallery, 1));

    modal.open = true;
  }

  async #handlePairModalAction(action, triggerBtn) {
    const pair = this.#pendingSimilar;
    const modal = this.$('#media-similar-modal');
    if (!pair || !action) return;
    if (action === 'close') {
      this.#pendingSimilar = null;
      if (modal) modal.open = false;
      return;
    }

    const c = ADMIN_COPY.media;
    triggerBtn?.setAttribute('loading', '');
    try {
      if (action === 'reuse') {
        await adminStore.runQuiet(async () => {
          await adminApi.deleteMedia(pair.left.id);
          adminStore.removeMedia(pair.left.id);
          this.#pendingSimilar = null;
          if (modal) modal.open = false;
          this.#markFresh(pair.right.id);
          this.#pinnedLibPage = 0;
          this.#category = 'all';
          this.#page = 1;
          this.#syncHash();
          this.#renderLibrary(0, false);
        }, c.similarReusedToast);
        return;
      }

      const decision = action === 'confirm' ? 'confirmed' : action === 'ignore' ? 'ignored' : 'clear';
      const toastMsg = decision === 'confirmed'
        ? c.similarConfirmedToast
        : decision === 'ignored'
          ? c.similarIgnoredToast
          : c.similarClearedToast;

      await adminStore.runQuiet(async () => {
        await adminApi.reviewMediaDuplicate(pair.left.id, pair.right.id, decision);
        const refreshed = await adminApi.listMedia();
        this.#pendingSimilar = null;
        if (modal) modal.open = false;
        adminStore.setMedia(refreshed);
        if (decision === 'confirmed') {
          this.#pinnedLibPage = 0;
          this.#category = 'confirmed';
          this.#page = 1;
          this.#syncHash();
          this.#renderLibrary(0, false);
        }
      }, toastMsg);
    } finally {
      triggerBtn?.removeAttribute('loading');
    }
  }

  #stopPreviewMedia() {
    for (const el of this.$$('#media-video-body video, #media-video-body audio')) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    this.$('#media-video-body')?.replaceChildren();
  }

  #openVideoPreviewModal(item) {
    const modal = this.$('#media-video-modal');
    const body = this.$('#media-video-body');
    if (!modal || !body || !item) return;
    this.#stopPreviewMedia();
    modal.heading = item.original_name || ADMIN_COPY.media.videoPreviewTitle;
    const poster = item.card_url || item.thumb_url || '';
    const mediaUrl = resolveMediaUrl(item);
    renderInto(
      body,
      html`
        <video
          class="video-preview-player"
          src="${mediaUrl}"
          ${poster ? html`poster="${poster}"` : ''}
          controls
          autoplay
          playsinline
          preload="metadata"
        ></video>
      `,
    );
    modal.open = true;
  }

  #openAudioPreviewModal(item) {
    const modal = this.$('#media-video-modal');
    const body = this.$('#media-video-body');
    if (!modal || !body || !item) return;
    this.#stopPreviewMedia();
    const mediaUrl = resolveMediaUrl(item);
    const audioFormat = resolveAudioFormatLabel(item);
    modal.heading = ADMIN_COPY.media.audioPreviewTitle;
    renderInto(
      body,
      html`
        <div class="audio-preview-shell">
          <div class="audio-preview-head">
            <span class="audio-preview-disc" aria-hidden="true">
              <yukilog-icon name="music" size="28"></yukilog-icon>
            </span>
            <div class="audio-preview-meta">
              <div class="audio-preview-name">${item.original_name || ADMIN_COPY.media.audioBadge}</div>
              <div class="audio-preview-sub">${audioFormat} · ${formatBytes(item.byte_size)}</div>
            </div>
          </div>
          <audio
            class="audio-preview-player"
            src="${mediaUrl}"
            controls
            autoplay
            preload="metadata"
          ></audio>
        </div>
      `,
    );
    modal.open = true;
  }

  #ensureUploadQueue() {
    if (this.#uploadQueue) return this.#uploadQueue;
    const c = ADMIN_COPY.media;
    this.#uploadQueue = createMediaUploadQueue({
      onProgress: (snapshot) => {
        this.#uploadState = snapshot;
        this.#syncDropStatus();
      },
      onItemDone: (res) => {
        const media = this.#stripUploadMeta(res);
        if (res.duplicated) {
          this.#runDupCount += 1;
          this.#runSingleDupItem = media;
        } else {
          this.#runFreshCount += 1;
          if (res.similar_media?.length) {
            this.#runSimilarMatches.push({ uploaded: media, similar: res.similar_media });
          }
        }
        this.#markFresh(media.id);
        this.#pinnedLibPage = 0;
        this.#category = 'all';
        this.#page = 1;
        this.#syncHash();
        adminStore.addMedia(media, { skipOverview: true });
      },
      onAutoResume: (count) => {
        toast.info(c.uploadAutoResumedToast(count));
      },
      onSettled: (summary) => {
        const freshCount = this.#runFreshCount;
        const dupCount = this.#runDupCount;
        const singleDupItem = this.#runSingleDupItem;
        const similarMatches = this.#runSimilarMatches;
        this.#runFreshCount = 0;
        this.#runDupCount = 0;
        this.#runSingleDupItem = null;
        this.#runSimilarMatches = [];

        if (summary.aborted) {
          toast.info(c.uploadingCancelled(summary.succeeded));
        } else if (summary.failed > 0) {
          const firstErr = summary.errors[0]?.error?.message || '';
          toast.error(c.uploadPartialFailed(summary.succeeded, summary.failed, firstErr));
        } else if (summary.total === 1 && dupCount === 1 && singleDupItem) {
          const refsText = describeMediaRefs(this.#findClassifiedById(singleDupItem.id));
          toast.info(c.duplicatedToast(refsText));
        } else if (summary.succeeded > 0) {
          const msg = c.uploadedBatchSummary(freshCount, dupCount);
          if (dupCount > 0) toast.info(msg);
          else toast.success(msg);
        }

        if (similarMatches.length > 0 && !summary.aborted) {
          const first = similarMatches[0];
          this.#openSimilarModal(first.uploaded, first.similar);
          if (similarMatches.length > 1) {
            let maxPct = 0;
            for (const match of similarMatches) {
              for (const peer of match.similar || []) {
                const pct = Number(peer?.similarity) || 0;
                if (pct > maxPct) maxPct = pct;
              }
            }
            toast.info(c.similarBatchNotice(similarMatches.length, maxPct));
          }
        }
        this.#uploadState = this.#uploadQueue?.getSnapshot() || null;
        this.#syncDropStatus();
      },
    });
    return this.#uploadQueue;
  }

  #uploadFiles(files) {
    const list = [...(files || [])].filter(Boolean);
    if (!list.length) return;
    const queue = this.#ensureUploadQueue();
    const { added, appended } = queue.enqueue(list);
    if (appended && added > 0) {
      toast.info(ADMIN_COPY.media.uploadingAppendedToast(added));
    }
  }

  #retryFailedUploads() {
    this.#uploadQueue?.retryFailed();
  }

  #clearFailedUploads() {
    this.#uploadQueue?.clearFailed();
  }

  async #doFetchUrl() {
    if (this.#fetching) return;
    const c = ADMIN_COPY.media;
    const parsed = parseHttpUrl(this.#fetchUrl);
    if (!parsed) {
      toast.error(c.fetchPreviewInvalid);
      return;
    }
    this.#fetching = true;
    this.#syncFetchButton();
    try {
      const res = await adminApi.fetchMediaUrl(parsed.href);
      const media = this.#stripUploadMeta(res);
      this.#fetchUrl = '';
      const urlInput = this.$('#fetch-url-input');
      if (urlInput) urlInput.value = '';
      this.#closeFetchPreview();
      this.#markFresh(media.id);
      this.#pinnedLibPage = 0;
      this.#category = 'all';
      this.#page = 1;
      this.#syncHash();
      adminStore.addMedia(media);
      if (res.duplicated) {
        const refsText = describeMediaRefs(this.#findClassifiedById(media.id));
        toast.info(c.fetchedDupToast(refsText));
      } else {
        toast.success(c.fetchedToast);
        if (res.similar_media?.length) {
          this.#openSimilarModal(media, res.similar_media);
        }
      }
    } catch (error) {
      toast.error(error?.message || c.fetchFailed);
    } finally {
      this.#fetching = false;
      this.#syncFetchButton();
    }
  }

  async #loadExternalRefs(force = false) {
    if (this.#loadingExternal) return;
    if (!force && this.#externalRefs !== null) {
      this.#syncExtRescanButton();
      this.#renderExternal(0, false);
      return;
    }
    this.#loadingExternal = true;
    this.#syncExtRescanButton();
    this.#renderExternal(0, false);
    try {
      const raw = await adminApi.externalMediaRefs();
      this.#externalRefs = (raw || []).map((item) => {
        const kind = detectMediaKindFromUrl(item.url);
        const usages = dedupeUsages(item.usages);
        return {
          url: item.url,
          kind,
          usages,
          hasArticle: usages.some((u) => u.kind === 'article'),
          hasDynamic: usages.some((u) => u.kind === 'dynamic'),
          fetchable: canFetchExternalKind(item.url, kind),
        };
      });
    } catch (error) {
      toast.error(error?.message || ADMIN_COPY.media.scanExternalFailed);
      this.#externalRefs = [];
    } finally {
      this.#loadingExternal = false;
      this.#syncExtRescanButton();
      this.#syncTabs();
      if (this.#tab === 'external') {
        this.#renderExternal(0, false);
        this.#remeasureActiveTab();
      }
    }
  }

  async #pullAndReplaceExternal(ref, triggerBtn) {
    if (!ref?.url || this.#replacingUrls.has(ref.url)) return;
    const c = ADMIN_COPY.media;

    this.#replacingUrls.add(ref.url);
    if (triggerBtn) {
      triggerBtn.setAttribute('loading', '');
      triggerBtn.textContent = c.extPullReplacing;
      const siblingFetch = triggerBtn.closest('.ext-ops')?.querySelector('[data-ext-fetch]');
      siblingFetch?.setAttribute('disabled', '');
    }

    const releaseMedia = adminStore.holdLocalMutation('media');
    const releaseArticles = adminStore.holdLocalMutation('articles');
    const releaseDynamics = adminStore.holdLocalMutation('dynamics');

    try {
      const res = await adminApi.fetchMediaUrl(ref.url);
      const media = this.#stripUploadMeta(res);
      const localUrl = media.url || (media.storage_key ? `/media/${media.storage_key}` : '');
      if (!localUrl) throw new Error(c.fetchFailed);

      this.#markFresh(media.id);
      adminStore.addMedia(media, { skipOverview: true });

      let okCount = 0;
      let failCount = 0;

      for (const u of ref.usages || []) {
        if (u.kind === 'article') {
          try {
            const art = await adminApi.getArticle(u.id);
            const body = String(art.body_markdown || '');
            if (body.includes(ref.url)) {
              const nextBody = body.replaceAll(ref.url, localUrl);
              // 严格按后端 ArticleWrite (#[serde(deny_unknown_fields)]) 保留全部元数据字段
              const payload = {
                category_id: art.category_id,
                cover_media_id: art.cover_media_id ?? null,
                series_id: art.series_id ?? null,
                series_order: art.series_order ?? null,
                series_title: art.series_title ?? null,
                title: art.title,
                slug: art.slug,
                summary: art.summary ?? null,
                body_markdown: nextBody,
                allow_comments: Boolean(art.allow_comments),
                tag_ids: Array.isArray(art.tag_ids) ? art.tag_ids : [],
              };
              const saved = await adminApi.updateArticle(u.id, payload);
              adminStore.patchArticle(saved);
              okCount += 1;
            }
          } catch {
            failCount += 1;
          }
        } else if (u.kind === 'dynamic') {
          try {
            const dyn = await adminApi.getDynamic(u.id);
            const content = String(dyn.content_markdown || '');
            if (content.includes(ref.url)) {
              const nextContent = content.replaceAll(ref.url, localUrl);
              const payload = {
                content_markdown: nextContent,
                mood: dyn.mood ?? null,
                allow_comments: Boolean(dyn.allow_comments),
                media_ids: Array.isArray(dyn.media) ? dyn.media.map((m) => m.id) : [],
              };
              const saved = await adminApi.updateDynamic(u.id, payload);
              adminStore.patchDynamic(saved);
              okCount += 1;
            }
          } catch {
            failCount += 1;
          }
        }
      }

      try {
        const refreshedMedia = await adminApi.listMedia();
        adminStore.setMedia(refreshedMedia);
      } catch {
        // 保留已原地加入的媒体项
      }
      void adminStore.refreshOverviewQuiet();

      this.#replacingUrls.delete(ref.url);
      await this.#loadExternalRefs(true);

      if (failCount > 0) {
        toast.info(c.extPullReplacePartial(okCount, failCount));
      } else if (okCount > 0) {
        toast.success(c.extPullReplacedToast(okCount));
      } else {
        toast.success(c.fetchedToast);
      }
    } catch (error) {
      toast.error(error?.message || c.fetchFailed);
    } finally {
      this.#replacingUrls.delete(ref.url);
      releaseDynamics();
      releaseArticles();
      releaseMedia();
      if (triggerBtn?.isConnected) {
        triggerBtn.removeAttribute('loading');
        triggerBtn.textContent = c.extPullReplace;
        const siblingFetch = triggerBtn.closest('.ext-ops')?.querySelector('[data-ext-fetch]');
        siblingFetch?.removeAttribute('disabled');
      }
    }
  }

  #syncTabs() {
    const tabs = this.$('#media-tabs');
    if (!tabs) return;
    const c = ADMIN_COPY.media;
    tabs.items = [
      { value: 'library', label: c.tabLibrary, count: adminStore.media.length },
      {
        value: 'external',
        label: c.tabExternal,
        count: this.#externalRefs !== null ? this.#externalRefs.length : undefined,
      },
    ];
    tabs.value = this.#tab;
  }

  #syncTabPanes() {
    const isLib = this.#tab === 'library';
    const c = ADMIN_COPY.media;
    const search = this.$('#media-search');
    if (search) {
      search.setAttribute('placeholder', isLib ? c.searchPlaceholder : c.extSearchPlaceholder);
      search.value = isLib ? this.#query : this.#extQuery;
    }
    this.$('#library-pane')?.classList.toggle('is-hidden', !isLib);
    this.$('#external-pane')?.classList.toggle('is-hidden', isLib);
  }

  #syncDropStatus() {
    const c = ADMIN_COPY.media;
    const zone = this.$('#drop-zone');
    const titleEl = this.$('#drop-title');
    const hintEl = this.$('#drop-hint');
    const statsEl = this.$('#drop-stats');
    const bar = this.$('#drop-progress');
    const cancelBtn = this.$('#drop-cancel-btn');
    const retryBtn = this.$('#drop-retry-btn');
    const retryLabel = this.$('#drop-retry-label');
    const clearBtn = this.$('#drop-clear-failed-btn');
    const st = this.#uploadState;

    const isActive = Boolean(st?.active);
    const hasFailed = !isActive && Number(st?.failedCount) > 0;
    const isOffline = isActive && Boolean(st.offlineWaiting);
    const isRetrying = isActive && !isOffline && Boolean(st.retrying);

    zone?.classList.toggle('is-uploading', isActive);
    zone?.classList.toggle('is-offline', isOffline);
    zone?.classList.toggle('is-retrying', isRetrying);
    zone?.classList.toggle('is-has-failed', hasFailed);

    if (!isActive) {
      if (bar) {
        bar.value = 0;
        bar.removeAttribute('processing');
        bar.removeAttribute('indeterminate');
        bar.removeAttribute('tone');
      }
      if (statsEl) {
        statsEl.textContent = '';
        statsEl.classList.add('is-hidden');
      }
      cancelBtn?.classList.add('is-hidden');

      if (hasFailed) {
        if (titleEl) titleEl.textContent = c.uploadFailedBannerTitle(st.failedCount);
        if (hintEl) hintEl.textContent = c.uploadFailedBannerHint(st.lastFailedName, st.lastFailedMessage);
        if (retryLabel) retryLabel.textContent = c.retryFailedAction(st.failedCount);
        retryBtn?.classList.remove('is-hidden');
        clearBtn?.classList.remove('is-hidden');
      } else {
        if (titleEl) titleEl.textContent = c.dropTitle;
        if (hintEl) hintEl.textContent = c.dropHint;
        retryBtn?.classList.add('is-hidden');
        clearBtn?.classList.add('is-hidden');
      }
      return;
    }

    retryBtn?.classList.add('is-hidden');
    clearBtn?.classList.add('is-hidden');
    cancelBtn?.classList.remove('is-hidden');

    if (titleEl) {
      if (isOffline) {
        titleEl.textContent = c.uploadingOfflineTitle(st.done, st.total);
      } else if (isRetrying && st.retryInfo) {
        titleEl.textContent = c.uploadingRetryingTitle(st.retryInfo.attempt, st.retryInfo.max, st.done, st.total);
      } else if (st.processing) {
        titleEl.textContent = c.uploadingProcessing(st.done, st.total);
      } else {
        titleEl.textContent = c.uploadingPercent(st.done, st.total, st.percent);
      }
    }

    if (statsEl) {
      const speedText = st.bytesPerSec >= 1024 ? `${formatBytes(st.bytesPerSec)}/s` : '';
      statsEl.textContent = c.uploadingTransferMeta(
        formatBytes(st.loadedBytes),
        formatBytes(st.totalBytes),
        speedText,
      );
      statsEl.classList.remove('is-hidden');
    }

    if (hintEl) {
      if (isOffline) {
        hintEl.textContent = c.uploadingOfflineHint;
      } else if (isRetrying && st.retryInfo) {
        hintEl.textContent = c.uploadingRetryingHint(st.retryInfo.name);
      } else if (st.processing) {
        hintEl.textContent = c.uploadingProcessingHint;
      } else if (st.activeNames.length) {
        hintEl.textContent = c.uploadingActiveFiles(st.activeNames);
      } else {
        hintEl.textContent = c.uploadingAppendHint;
      }
    }

    if (bar) {
      bar.value = st.percent;
      bar.toggleAttribute('processing', Boolean(st.processing));
      bar.toggleAttribute('indeterminate', isOffline);
      if (isOffline || isRetrying) bar.setAttribute('tone', 'warn');
      else bar.removeAttribute('tone');
    }
  }

  #syncFetchButton() {
    const btn = this.$('#fetch-submit');
    if (!btn) return;
    const c = ADMIN_COPY.media;
    btn.textContent = this.#fetching ? c.fetchingAction : c.fetchAction;
    if (this.#fetching) btn.setAttribute('loading', '');
    else btn.removeAttribute('loading');
  }

  #closeFetchPreview() {
    this.#fetchPreviewOpen = false;
    const pop = this.$('#fetch-preview-popover');
    if (pop) {
      pop.classList.remove('is-visible');
      pop.replaceChildren();
    }
  }

  #scheduleFetchPreview() {
    if (this.#previewTimer) clearTimeout(this.#previewTimer);
    this.#previewTimer = setTimeout(() => {
      this.#previewTimer = 0;
      this.#renderFetchPreview();
    }, 200);
  }

  #renderFetchPreview() {
    const pop = this.$('#fetch-preview-popover');
    if (!pop) return;
    const raw = this.#fetchUrl.trim();
    if (!raw) {
      this.#closeFetchPreview();
      return;
    }

    this.#fetchPreviewOpen = true;
    const c = ADMIN_COPY.media;
    const parsed = parseHttpUrl(raw);
    pop.classList.add('is-visible');

    if (!parsed) {
      renderInto(
        pop,
        html`
          <div class="fetch-popover-card">
            <div class="fetch-preview-note is-warn">${c.fetchPreviewInvalid}</div>
            <button class="pop-close" type="button" data-close-pop aria-label="${COMMON_COPY.actions.close}">
              <yukilog-icon name="close" size="14"></yukilog-icon>
            </button>
          </div>
        `,
      );
      pop.querySelector('[data-close-pop]')?.addEventListener('click', () => this.#closeFetchPreview());
      return;
    }

    const href = parsed.href;
    const kind = detectMediaKindFromUrl(href);
    const imgLike = isImageLikeKind(kind);

    renderInto(
      pop,
      html`
        <div class="fetch-popover-card">
          <div class="fetch-thumb-box ${!imgLike ? `is-kind-${kind}` : ''}" id="fetch-thumb-box">
            ${kind === 'video'
              ? html`<video class="fetch-thumb-media" src="${href}" muted controls preload="metadata"></video>`
              : kind === 'audio'
                ? html`<span class="kind-fallback is-audio"><yukilog-icon name="music" size="24"></yukilog-icon><span>${c.extKindAudio}</span></span>`
                : html`<img class="fetch-thumb-media is-loading" id="fetch-preview-img" src="${href}" referrerpolicy="no-referrer" alt="${c.previewAlt}">`}
          </div>
          <div class="fetch-preview-info">
            <div class="fetch-host">${parsed.hostname}${kind === 'gif' ? ` · ${c.gifBadge}` : ''}</div>
            <div class="fetch-status" id="fetch-status-text">${imgLike ? c.fetchPreviewLoading : c.fetchPreviewReady(0, 0)}</div>
          </div>
          <button class="pop-close" type="button" data-close-pop aria-label="${COMMON_COPY.actions.close}">
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </button>
        </div>
      `,
    );

    pop.querySelector('[data-close-pop]')?.addEventListener('click', () => this.#closeFetchPreview());
    if (!imgLike) return;

    const img = pop.querySelector('#fetch-preview-img');
    const status = pop.querySelector('#fetch-status-text');
    const box = pop.querySelector('#fetch-thumb-box');
    if (!img) return;

    img.addEventListener('load', () => {
      img.classList.remove('is-loading');
      if (status) {
        status.textContent = c.fetchPreviewReady(img.naturalWidth, img.naturalHeight);
        status.classList.add('is-ok');
      }
      box?.classList.add('is-zoomable');
      box?.addEventListener('click', () => openImageViewer([{ src: href, alt: parsed.hostname }], 0));
    });

    img.addEventListener('error', () => {
      img.remove();
      box?.classList.add('is-blocked');
      if (box) {
        renderInto(box, html`<yukilog-icon name="globe" size="22"></yukilog-icon>`);
      }
      if (status) {
        status.textContent = c.fetchPreviewBlocked;
        status.classList.add('is-warn');
      }
    });
  }

  async #openDeleteModal(item) {
    if (!item) return;
    const c = ADMIN_COPY.media;
    const refLinks = collectMediaRefLinks(item, adminStore);
    const fallbackLinks = !refLinks.length && item._refs?.length
      ? item._refs.map((label) => ({ label, href: '' }))
      : [];
    const links = refLinks.length ? refLinks : fallbackLinks;
    const inUse = links.length > 0 || Boolean(item._isUsed);

    const confirmed = await confirmModal({
      title: c.deleteTitle,
      message: inUse ? c.inUseTitle : c.deleteConfirm(item.original_name),
      detail: inUse ? c.inUseHint : '',
      links: inUse ? links : [],
      confirmText: COMMON_COPY.actions.delete,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'danger',
      confirmDisabled: inUse,
    });

    if (inUse || !confirmed) return;

    await adminStore.runQuiet(async () => {
      await adminApi.deleteMedia(item.id);
      this.#selectedUnused.delete(item.id);
      adminStore.removeMedia(item.id);
    }, COMMON_COPY.status.deleted);
  }

  #syncVisibleUnusedCheckboxes() {
    const bodyHost = this.$('#media-library-body');
    if (!bodyHost) return;
    for (const box of bodyHost.querySelectorAll('yukilog-checkbox[data-select-id]')) {
      const id = box.dataset.selectId;
      const checked = this.#selectedUnused.has(id);
      if (box.checked !== checked) box.checked = checked;
      box.closest('.media-card')?.classList.toggle('is-selected', checked);
    }
  }

  #renderBulkBar(pageItems) {
    const bar = this.$('#media-bulk-bar');
    if (!bar) return;
    const show = this.#category === 'unused' && pageItems.length > 0;
    bar.classList.toggle('is-hidden', !show);
    if (!show) {
      bar.replaceChildren();
      return;
    }

    const c = ADMIN_COPY.media;
    const selectedCount = this.#selectedUnused.size;
    const allPageSelected = pageItems.every((item) => this.#selectedUnused.has(item.id));

    renderInto(
      bar,
      html`
        <div class="bulk-bar-left">
          <yukilog-button
            size="sm"
            tone="secondary"
            pill
            data-bulk-act="toggle-page"
            ${this.#bulkDeleting ? 'disabled' : ''}
          >
            ${allPageSelected ? c.clearSelectUnused : c.selectAllUnused}
          </yukilog-button>
          ${selectedCount > 0 && !allPageSelected
            ? html`<yukilog-button
                size="sm"
                tone="ghost"
                pill
                data-bulk-act="clear-all"
                ${this.#bulkDeleting ? 'disabled' : ''}
              >
                ${c.clearSelectUnused}
              </yukilog-button>`
            : ''}
        </div>
        <div class="bulk-bar-right">
          <yukilog-button
            size="sm"
            tone="danger"
            pill
            data-bulk-act="delete"
            ${selectedCount === 0 || this.#bulkDeleting ? 'disabled' : ''}
            ${this.#bulkDeleting ? 'loading' : ''}
          >
            ${c.bulkDeleteUnused(selectedCount)}
          </yukilog-button>
        </div>
      `,
    );

    bar.querySelector('[data-bulk-act="toggle-page"]')?.addEventListener('click', () => {
      if (allPageSelected) {
        this.#selectedUnused.clear();
      } else {
        for (const item of pageItems) this.#selectedUnused.add(item.id);
      }
      this.#syncVisibleUnusedCheckboxes();
      this.#renderBulkBar(pageItems);
    });

    bar.querySelector('[data-bulk-act="clear-all"]')?.addEventListener('click', () => {
      this.#selectedUnused.clear();
      this.#syncVisibleUnusedCheckboxes();
      this.#renderBulkBar(pageItems);
    });

    bar.querySelector('[data-bulk-act="delete"]')?.addEventListener('click', () => {
      void this.#bulkDeleteUnused();
    });
  }

  async #bulkDeleteUnused() {
    if (this.#bulkDeleting || !this.#selectedUnused.size) return;
    const c = ADMIN_COPY.media;
    const ids = [...this.#selectedUnused];

    const confirmed = await confirmModal({
      title: c.bulkDeleteTitle,
      message: c.bulkDeleteConfirm(ids.length),
      confirmText: COMMON_COPY.actions.delete,
      cancelText: COMMON_COPY.actions.cancel,
      tone: 'danger',
    });
    if (!confirmed) return;

    this.#bulkDeleting = true;
    this.#renderBulkBar(this.#lastPageItems);

    const releaseLock = adminStore.holdLocalMutation('media');
    let ok = 0;
    let fail = 0;
    const deletedIds = new Set();

    try {
      let cursor = 0;
      const runWorker = async () => {
        while (cursor < ids.length) {
          const id = ids[cursor++];
          try {
            await adminApi.deleteMedia(id);
            ok += 1;
            deletedIds.add(id);
            this.#selectedUnused.delete(id);
          } catch {
            fail += 1;
          }
        }
      };

      const workerCount = Math.min(BULK_DELETE_CONCURRENCY, ids.length);
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      if (deletedIds.size > 0) {
        try {
          const refreshed = await adminApi.listMedia();
          adminStore.setMedia(refreshed);
        } catch {
          for (const id of deletedIds) adminStore.removeMedia(id);
        }
        void adminStore.refreshOverviewQuiet();
      }

      const msg = c.bulkDeletedToast(ok, fail);
      if (fail > 0 && ok === 0) toast.error(msg);
      else if (fail > 0) toast.info(msg);
      else toast.success(msg);
    } finally {
      releaseLock();
      this.#bulkDeleting = false;
      if (this.#mounted && this.#tab === 'library') {
        this.#renderLibrary(0, false);
      }
    }
  }

  #renderCard(item, galleryIdx) {
    const c = ADMIN_COPY.media;
    const mime = String(item.media_type || '');
    const isVideo = mime.startsWith('video/');
    const isAudio = mime.startsWith('audio/');
    const isGif = mime === 'image/gif';
    const hasVideoPoster = isVideo && Boolean(item.thumb_url || item.card_url);
    const mediaUrl = resolveMediaUrl(item);
    const src = item.thumb_url || item.card_url || mediaUrl;
    const extraUsageCount = Math.max(0, (item._usages?.length || 1) - 1);
    const isUnused = item._primaryCategory === 'unused';
    const isUnusedBulkMode = this.#category === 'unused';
    const isSelected = isUnusedBulkMode && this.#selectedUnused.has(item.id);
    const isFresh = this.#freshIds.has(item.id);
    const usageTip = item._refs?.length ? item._refs.join(' · ') : '';
    const isConfirmedView = this.#category === 'confirmed' && item._confirmedGroup > 0;
    const audioFormat = isAudio ? resolveAudioFormatLabel(item) : '';
    const aspect = isAudio ? null : resolveAspectHint(item.width, item.height);
    const thumbClass = isAudio
      ? 'is-audio'
      : isVideo
        ? hasVideoPoster
          ? 'is-video-poster'
          : 'is-video'
        : '';

    return html`
      <article
        class="media-card ${isFresh ? 'is-fresh' : ''} ${isSelected ? 'is-selected' : ''} ${isConfirmedView ? 'is-confirmed-group' : ''}"
        data-media-id="${item.id}"
      >
        <div
          class="thumb-box ${thumbClass}"
          ${isAudio
            ? html`data-audio-id="${item.id}"`
            : isVideo
              ? hasVideoPoster
                ? html`data-video-id="${item.id}"`
                : ''
              : html`data-gallery-idx="${galleryIdx}"`}
        >
          ${isAudio
            ? html`
                <div class="audio-thumb-frame kind-fallback is-audio">
                  <span class="audio-thumb-disc" aria-hidden="true">
                    <yukilog-icon name="music" size="28"></yukilog-icon>
                  </span>
                  <span class="audio-thumb-ext">${audioFormat}</span>
                </div>
              `
            : isVideo
              ? hasVideoPoster
                ? html`
                    <img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">
                    <span class="video-play-chip" aria-hidden="true">▶</span>
                  `
                : html`<video class="thumb" src="${mediaUrl}" muted controls preload="metadata"></video>`
              : html`<img class="thumb" src="${src}" alt="${item.original_name}" loading="lazy">`}

          ${isUnusedBulkMode
            ? html`
                <div class="card-select-wrap" data-select-stop>
                  <yukilog-checkbox
                    data-select-id="${item.id}"
                    ${isSelected ? 'checked' : ''}
                  ></yukilog-checkbox>
                </div>
              `
            : html`
                <span
                  class="usage-pill ${isUnused ? 'is-unused' : ''}"
                  ${usageTip ? html`data-tip="${usageTip}" data-tip-pos="bottom"` : ''}
                >
                  ${item._primaryLabel}${extraUsageCount ? ` +${extraUsageCount}` : ''}
                </span>
              `}

          <div class="corner-tags">
            ${item._bestSimilarity
              ? html`<button
                  type="button"
                  class="similar-pill"
                  data-review-similar="${item.id}"
                  data-tip="${c.similarBadgeTip}"
                  data-tip-pos="bottom"
                >${c.similarBadge(item._bestSimilarity)}</button>`
              : ''}
            ${item._confirmedGroup
              ? html`<button
                  type="button"
                  class="group-pill"
                  data-review-confirmed="${item.id}"
                  data-tip="${c.confirmedGroupTip}"
                  data-tip-pos="bottom"
                >${c.confirmedGroupBadge(item._confirmedGroup)}</button>`
              : ''}
            ${isAudio ? html`<span class="audio-pill">${c.audioBadge}</span>` : ''}
            ${isVideo ? html`<span class="video-pill">${c.videoBadge}</span>` : ''}
            ${isGif ? html`<span class="gif-pill">${c.gifBadge}</span>` : ''}
            ${item.origin === 'fetched'
              ? html`<span class="origin-pill">${c.originFetched}</span>`
              : ''}
          </div>
        </div>

        <div class="card-meta">
          <div class="card-name-wrap" data-tip="${item.original_name}">
            <div class="card-name">${item.original_name}</div>
          </div>
          <div class="card-sub">
            <span class="card-sub-text">
              ${isAudio
                ? `${audioFormat} · ${formatBytes(item.byte_size)}`
                : `${item.width && item.height ? `${item.width}×${item.height} · ` : ''}${formatBytes(item.byte_size)}`}
            </span>
            ${aspect ? html`<span class="ratio-chip is-${aspect.key}">${aspect.label}</span>` : ''}
          </div>
          <div class="card-ops">
            <button type="button" class="card-op-btn" data-copy-url="${mediaUrl}" data-tip="${c.copyUrl}">
              <yukilog-icon name="link" size="11"></yukilog-icon>
              <span>${c.copyUrlShort}</span>
            </button>
            <button type="button" class="card-op-btn is-ghost" data-copy-ly="${item.id}" data-tip="${c.copyMarkup}">
              <yukilog-icon name="copy" size="11"></yukilog-icon>
              <span>${c.copyMarkupShort}</span>
            </button>
            <button
              class="icon-del-btn"
              type="button"
              data-del-id="${item.id}"
              data-tip="${COMMON_COPY.actions.delete}"
              aria-label="${COMMON_COPY.actions.delete}"
            >
              <yukilog-icon name="trash" size="14"></yukilog-icon>
            </button>
          </div>
        </div>
      </article>
    `;
  }

  #renderLibrary(direction = 0, animate = false) {
    const catHost = this.$('#media-cat-bar');
    const bodyHost = this.$('#media-library-body');
    const footHost = this.$('#media-foot-host');
    if (!catHost || !bodyHost || !footHost) return;

    const c = ADMIN_COPY.media;
    const classified = classifyMediaList(adminStore.media, adminStore);
    const catOpts = buildMediaCategoryOptions(classified);
    if (!catOpts.some((opt) => opt.key === this.#category)) {
      this.#category = 'all';
      this.#page = 1;
    }

    if (this.#category !== 'unused') {
      this.#selectedUnused.clear();
    } else if (this.#selectedUnused.size > 0) {
      const validUnused = new Set(classified.filter((i) => !i._isUsed).map((i) => i.id));
      for (const id of [...this.#selectedUnused]) {
        if (!validUnused.has(id)) this.#selectedUnused.delete(id);
      }
    }

    renderInto(
      catHost,
      html`
        <div class="cat-bar" role="group">
          ${catOpts.map(
            (opt) => html`
              <button
                class="cat-pill ${this.#category === opt.key ? 'is-active' : ''} ${opt.key === 'unused' ? 'is-unused' : ''} ${opt.key === 'used' ? 'is-used' : ''} ${opt.key === 'similar' ? 'is-similar' : ''} ${opt.key === 'confirmed' ? 'is-confirmed' : ''}"
                type="button"
                data-cat="${opt.key}"
              >
                <span>${opt.label}</span>
                <span class="cat-count">${opt.count}</span>
              </button>
            `,
          )}
        </div>
      `,
    );

    for (const btn of catHost.querySelectorAll('[data-cat]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.cat || 'all';
        if (next === this.#category) return;
        this.#pinnedLibPage = 0;
        this.#category = next;
        this.#page = 1;
        this.#syncHash();
        this.#renderLibrary(0, true);
      });
    }

    const q = this.#query.trim().toLowerCase();
    const baseFiltered = classified.filter((item) => {
      if (!matchesMediaCategory(item, this.#category)) return false;
      if (q) {
        const hay = `${item.original_name || ''} ${item.source_url || ''} ${(item._refs || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const kindSeg = this.$('#media-kind-seg');
    if (kindSeg) {
      const imgCount = baseFiltered.filter((i) => String(i.media_type || '').startsWith('image/')).length;
      const vidCount = baseFiltered.filter((i) => String(i.media_type || '').startsWith('video/')).length;
      const audCount = baseFiltered.filter((i) => String(i.media_type || '').startsWith('audio/')).length;
      kindSeg.options = [
        { value: 'all', label: c.kindFilter.all, count: baseFiltered.length },
        { value: 'image', label: c.kindFilter.image, count: imgCount },
        { value: 'video', label: c.kindFilter.video, count: vidCount },
        { value: 'audio', label: c.kindFilter.audio, count: audCount },
      ];
      kindSeg.value = this.#mediaKind;
    }

    let filtered = baseFiltered.filter((item) => {
      if (this.#mediaKind === 'all') return true;
      const mime = String(item.media_type || '');
      if (this.#mediaKind === 'image') return mime.startsWith('image/');
      if (this.#mediaKind === 'video') return mime.startsWith('video/');
      if (this.#mediaKind === 'audio') return mime.startsWith('audio/');
      return true;
    });

    if (this.#sort === 'size_desc') {
      filtered = [...filtered].sort((a, b) => (Number(b.byte_size) || 0) - (Number(a.byte_size) || 0));
    } else if (this.#sort === 'size_asc') {
      filtered = [...filtered].sort((a, b) => (Number(a.byte_size) || 0) - (Number(b.byte_size) || 0));
    } else if (this.#category === 'similar') {
      filtered = [...filtered].sort((a, b) => {
        if (a._similarCluster !== b._similarCluster) return a._similarCluster - b._similarCluster;
        return (b._isUsed ? 1 : 0) - (a._isUsed ? 1 : 0);
      });
    } else if (this.#category === 'confirmed') {
      filtered = [...filtered].sort((a, b) => {
        if (a._confirmedGroup !== b._confirmedGroup) return a._confirmedGroup - b._confirmedGroup;
        return (Number(b.byte_size) || 0) - (Number(a.byte_size) || 0);
      });
    } else {
      filtered = [...filtered].sort(
        (a, b) => (this.#freshIds.has(b.id) ? 1 : 0) - (this.#freshIds.has(a.id) ? 1 : 0),
      );
    }

    const pageSize = Math.max(1, this.#libPageSize || DEFAULT_LIB_PAGE_SIZE);
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    this.#totalPages = totalPages;
    const prevPage = this.#page;
    if (this.#page > totalPages) this.#page = totalPages;
    if (this.#libFitReady && !this.#pinnedLibPage && this.#page !== prevPage) {
      this.#syncHash();
    }

    if (!total) {
      this.#lastPageItems = [];
      this.#renderBulkBar([]);
      renderInto(
        bodyHost,
        html`<yukilog-empty variant="surface" text="${c.emptyCategory}"></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      return;
    }

    const start = (this.#page - 1) * pageSize;
    const pageItems = filtered.slice(start, start + pageSize);
    this.#lastPageItems = pageItems;
    const byId = new Map(pageItems.map((item) => [item.id, item]));

    this.#renderBulkBar(pageItems);

    const gallery = [];
    const galleryIndexById = new Map();
    for (const item of filtered) {
      const mime = String(item.media_type || '');
      if (!mime.startsWith('video/') && !mime.startsWith('audio/')) {
        galleryIndexById.set(item.id, gallery.length);
        gallery.push({ src: resolveMediaUrl(item), alt: item.original_name || '' });
      }
    }

    renderInto(
      bodyHost,
      html`
        <div class="media-grid">
          ${pageItems.map((item) => this.#renderCard(item, galleryIndexById.get(item.id) ?? 0))}
        </div>
      `,
    );
    this.#syncFitMode();

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.resultSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-media" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    const allById = new Map(classified.map((item) => [item.id, item]));

    for (const wrap of bodyHost.querySelectorAll('[data-select-stop]')) {
      wrap.addEventListener('click', (e) => e.stopPropagation());
    }

    for (const box of bodyHost.querySelectorAll('yukilog-checkbox[data-select-id]')) {
      box.addEventListener('change', (e) => {
        e.stopPropagation();
        const id = box.dataset.selectId;
        if (!id) return;
        const checked = Boolean(e.detail?.checked);
        if (checked) this.#selectedUnused.add(id);
        else this.#selectedUnused.delete(id);
        box.closest('.media-card')?.classList.toggle('is-selected', checked);
        this.#renderBulkBar(pageItems);
      });
    }

    for (const box of bodyHost.querySelectorAll('[data-gallery-idx]')) {
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-review-similar], [data-review-confirmed], [data-select-stop]')) return;
        openImageViewer(gallery, Number(box.dataset.galleryIdx) || 0);
      });
    }

    for (const box of bodyHost.querySelectorAll('[data-video-id]')) {
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-review-similar], [data-review-confirmed], [data-select-stop]')) return;
        const item = byId.get(box.dataset.videoId);
        if (item) this.#openVideoPreviewModal(item);
      });
    }

    for (const box of bodyHost.querySelectorAll('[data-audio-id]')) {
      box.addEventListener('click', (e) => {
        if (e.target.closest('[data-review-similar], [data-review-confirmed], [data-select-stop]')) return;
        const item = byId.get(box.dataset.audioId);
        if (item) this.#openAudioPreviewModal(item);
      });
    }

    for (const pill of bodyHost.querySelectorAll('[data-review-similar]')) {
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = allById.get(pill.dataset.reviewSimilar);
        const topPeer = item?._similarPeers?.[0];
        const peerItem = topPeer ? allById.get(topPeer.id) : null;
        if (item && peerItem) {
          this.#openPairReviewModal(item, peerItem, {
            mode: 'similar',
            similarity: topPeer.similarity,
          });
        }
      });
    }

    for (const pill of bodyHost.querySelectorAll('[data-review-confirmed]')) {
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.#category !== 'confirmed') {
          this.#pinnedLibPage = 0;
          this.#category = 'confirmed';
          this.#page = 1;
          this.#syncHash();
          this.#renderLibrary(0, true);
          return;
        }
        const item = allById.get(pill.dataset.reviewConfirmed);
        const peerId = item?._confirmedPeers?.[0];
        const peerItem = peerId ? allById.get(peerId) : null;
        if (item && peerItem) {
          this.#openPairReviewModal(item, peerItem, {
            mode: 'confirmed',
            groupNo: item._confirmedGroup,
          });
        }
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-copy-url]')) {
      btn.addEventListener('click', () => {
        void navigator.clipboard.writeText(btn.dataset.copyUrl).then(() => toast.success(COMMON_COPY.actions.copied));
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-copy-ly]')) {
      btn.addEventListener('click', () => {
        const item = byId.get(btn.dataset.copyLy);
        if (!item) return;
        void navigator.clipboard.writeText(buildLySnippet(item)).then(() => toast.success(c.copiedMarkup));
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-del-id]')) {
      btn.addEventListener('click', () => {
        const item = byId.get(btn.dataset.delId);
        if (item) void this.#openDeleteModal(item);
      });
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(bodyHost.querySelectorAll('.media-card'), { direction, stagger: 16, distance: 12, duration: 240 });
    }
  }

  #buildExtFilterOptions(all) {
    const labels = ADMIN_COPY.media.extFilters;
    const counts = {
      all: all.length,
      image: all.filter((r) => isImageLikeKind(r.kind)).length,
      gif: all.filter((r) => r.kind === 'gif').length,
      video: all.filter((r) => r.kind === 'video').length,
      audio: all.filter((r) => r.kind === 'audio').length,
      article: all.filter((r) => r.hasArticle).length,
      dynamic: all.filter((r) => r.hasDynamic).length,
    };
    return EXT_FILTER_ORDER.map((key) => ({
      key,
      label: labels[key] || key,
      count: counts[key] || 0,
    })).filter((opt) => opt.key === 'all' || opt.count > 0);
  }

  #renderExternal(direction = 0, animate = false) {
    const catHost = this.$('#ext-filter-bar');
    const bodyHost = this.$('#ext-body-host');
    const footHost = this.$('#ext-foot-host');
    if (!catHost || !bodyHost || !footHost) return;
    const c = ADMIN_COPY.media;

    if (this.#loadingExternal || this.#externalRefs === null) {
      catHost.replaceChildren();
      renderInto(
        bodyHost,
        html`<yukilog-skeleton variant="grid" cols="2" count="4" height="84"></yukilog-skeleton>`,
      );
      footHost.replaceChildren();
      return;
    }

    const all = this.#externalRefs;
    if (!all.length) {
      catHost.replaceChildren();
      renderInto(
        bodyHost,
        html`<yukilog-empty variant="surface" text="${c.emptyExternal}"></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.extResultSummary(0, 1, 1)}</span>`);
      return;
    }

    const filterOpts = this.#buildExtFilterOptions(all);
    if (!filterOpts.some((opt) => opt.key === this.#extFilter)) {
      this.#extFilter = 'all';
      this.#extPage = 1;
    }

    renderInto(
      catHost,
      html`
        <div class="cat-bar" role="group">
          ${filterOpts.map(
            (opt) => html`
              <button
                class="cat-pill ${this.#extFilter === opt.key ? 'is-active' : ''}"
                type="button"
                data-ext-filter="${opt.key}"
              >
                <span>${opt.label}</span>
                <span class="cat-count">${opt.count}</span>
              </button>
            `,
          )}
        </div>
      `,
    );

    for (const btn of catHost.querySelectorAll('[data-ext-filter]')) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.extFilter || 'all';
        if (next === this.#extFilter) return;
        this.#pinnedExtPage = 0;
        this.#extFilter = next;
        this.#extPage = 1;
        this.#syncHash();
        this.#renderExternal(0, true);
      });
    }

    const q = this.#extQuery.trim().toLowerCase();
    const filtered = all.filter((ref) => {
      if (this.#extFilter === 'image' && !isImageLikeKind(ref.kind)) return false;
      if (this.#extFilter === 'gif' && ref.kind !== 'gif') return false;
      if (this.#extFilter === 'video' && ref.kind !== 'video') return false;
      if (this.#extFilter === 'audio' && ref.kind !== 'audio') return false;
      if (this.#extFilter === 'article' && !ref.hasArticle) return false;
      if (this.#extFilter === 'dynamic' && !ref.hasDynamic) return false;
      if (q) {
        const hay = `${ref.url} ${ref.usages.map((u) => u.label).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const extPageSize = Math.max(1, this.#extPageSize || DEFAULT_EXT_PAGE_SIZE);
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / extPageSize));
    this.#extTotalPages = totalPages;
    const prevPage = this.#extPage;
    if (this.#extPage > totalPages) this.#extPage = totalPages;
    if (this.#extFitReady && !this.#pinnedExtPage && this.#extPage !== prevPage) {
      this.#syncHash();
    }

    if (!total) {
      renderInto(
        bodyHost,
        html`<yukilog-empty variant="surface" text="${c.extEmptyFiltered}"></yukilog-empty>`,
      );
      renderInto(footHost, html`<span class="foot-count">${c.extResultSummary(0, 1, 1)}</span>`);
      return;
    }

    const start = (this.#extPage - 1) * extPageSize;
    const pageItems = filtered.slice(start, start + extPageSize);
    const refByUrl = new Map(pageItems.map((r) => [r.url, r]));

    // 灯箱画廊收录图片与 GIF 动图，音视频不进图片灯箱
    const imageGallery = [];
    const imageIdxByUrl = new Map();
    for (const r of filtered) {
      if (isImageLikeKind(r.kind)) {
        imageIdxByUrl.set(r.url, imageGallery.length);
        imageGallery.push({ src: r.url, alt: r.url });
      }
    }

    renderInto(
      bodyHost,
      html`
        <div class="ext-grid">
          ${pageItems.map((ref) => {
            const imgIdx = imageIdxByUrl.get(ref.url);
            const isReplacing = this.#replacingUrls.has(ref.url);
            return html`
              <article class="ext-card">
                ${ref.kind === 'audio'
                  ? html`<a class="ext-thumb-fallback is-audio" href="${ref.url}" target="_blank" rel="noopener" aria-label="${c.extOpenLink}">
                      <yukilog-icon name="music" size="22"></yukilog-icon>
                      <span>${c.extKindAudio}</span>
                    </a>`
                  : ref.kind === 'video'
                    ? html`<a class="ext-thumb-fallback is-video" href="${ref.url}" target="_blank" rel="noopener" aria-label="${c.extOpenLink}">
                        <yukilog-icon name="media" size="22"></yukilog-icon>
                        <span>${c.extKindVideo}</span>
                      </a>`
                    : html`<button class="ext-thumb-btn" type="button" data-ext-zoom="${imgIdx ?? 0}" aria-label="${COMMON_COPY.picker.previewLargeAria}">
                        <img class="ext-thumb" src="${ref.url}" referrerpolicy="no-referrer" alt="" loading="lazy">
                        ${ref.kind === 'gif' ? html`<span class="ext-gif-tag">${c.gifBadge}</span>` : ''}
                      </button>`}

                <div class="ext-info">
                  <div class="ext-url-wrap" data-tip="${ref.url}">
                    <a class="ext-url" href="${ref.url}" target="_blank" rel="noopener">${ref.url}</a>
                  </div>
                  <div class="ext-usages">
                    ${ref.usages.map((u) => {
                      const href = u.kind === 'article' ? `#/articles/${u.id}` : `#/dynamics/${u.id}`;
                      return html`<a class="ext-usage-link is-${u.kind}" href="${href}">
                        ${u.kind === 'article' ? c.refKindArticle : c.refKindDynamic} · ${u.label}
                      </a>`;
                    })}
                  </div>
                </div>

                <div class="ext-ops">
                  ${ref.fetchable
                    ? html`
                        <yukilog-button
                          size="sm"
                          tone="primary"
                          full
                          data-ext-pull-replace="${ref.url}"
                          ${isReplacing ? 'loading' : ''}
                        >
                          ${isReplacing ? c.extPullReplacing : c.extPullReplace}
                        </yukilog-button>
                        <yukilog-button
                          size="sm"
                          tone="secondary"
                          full
                          data-ext-fetch="${ref.url}"
                          ${isReplacing ? 'disabled' : ''}
                        >
                          ${c.fetchExternalOne}
                        </yukilog-button>
                      `
                    : html`<a class="ext-open-pill" href="${ref.url}" target="_blank" rel="noopener">
                        <span>${c.extOpenLink}</span>
                        <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
                      </a>`}
                </div>
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.extResultSummary(total, this.#extPage, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-media-ext" page="${this.#extPage}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    // 图片外链加载失败时平滑退避为干净占位，彻底杜绝破图图标
    for (const img of bodyHost.querySelectorAll('img.ext-thumb')) {
      img.addEventListener('error', () => {
        const btn = img.closest('.ext-thumb-btn');
        if (!btn) return;
        btn.classList.add('is-broken');
        renderInto(
          btn,
          html`<span class="kind-fallback is-broken"><yukilog-icon name="globe" size="20"></yukilog-icon><span>${c.extPreviewFallback}</span></span>`,
        );
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-ext-zoom]')) {
      btn.addEventListener('click', () => {
        if (btn.classList.contains('is-broken')) return;
        openImageViewer(imageGallery, Number(btn.dataset.extZoom) || 0);
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-ext-pull-replace]')) {
      btn.addEventListener('click', () => {
        const ref = refByUrl.get(btn.dataset.extPullReplace);
        if (ref) void this.#pullAndReplaceExternal(ref, btn);
      });
    }

    for (const btn of bodyHost.querySelectorAll('[data-ext-fetch]')) {
      btn.addEventListener('click', () => {
        const url = btn.dataset.extFetch;
        if (!url) return;
        btn.setAttribute('loading', '');
        void adminStore
          .runQuiet(async () => {
            const res = await adminApi.fetchMediaUrl(url);
            const media = this.#stripUploadMeta(res);
            this.#markFresh(media.id);
            adminStore.addMedia(media);
            try {
              await navigator.clipboard.writeText(media.url);
            } catch {
              // 剪贴板不可用时忽略
            }
          }, c.fetchedExternalCopy)
          .finally(() => btn.removeAttribute('loading'));
      });
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goExtPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(bodyHost.querySelectorAll('.ext-card'), { direction, stagger: 20, distance: 12, duration: 240 });
    }
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.media;

    return html`
      <header class="media-head">
        <yukilog-tabs id="media-tabs" value="${this.#tab}" memory-key="admin:media-tabs"></yukilog-tabs>
        <yukilog-input
          class="media-search"
          id="media-search"
          placeholder="${c.searchPlaceholder}"
          value="${this.#query}"
        ></yukilog-input>
      </header>

      <section class="library-pane" id="library-pane">
        <div class="ingest-grid">
          <div class="drop-zone" id="drop-zone" role="button" tabindex="0">
            <input
              type="file"
              id="file-input"
              multiple
              accept="image/*,video/mp4,video/webm,audio/*,.mp3,.ogg,.wav,.flac,.m4a,.aac"
            >
            <span class="drop-icon"><yukilog-icon name="upload" size="20"></yukilog-icon></span>
            <div class="drop-text">
              <div class="drop-head-row">
                <strong id="drop-title">${c.dropTitle}</strong>
                <div class="drop-tail">
                  <span class="drop-stats is-hidden" id="drop-stats"></span>
                  <div class="drop-actions">
                    <yukilog-button class="drop-retry is-hidden" id="drop-retry-btn" tone="primary" size="xs" pill>
                      <yukilog-icon name="refresh" size="12"></yukilog-icon>
                      <span id="drop-retry-label"></span>
                    </yukilog-button>
                    <yukilog-button class="drop-clear is-hidden" id="drop-clear-failed-btn" tone="ghost" size="xs" pill>
                      ${c.clearFailedAction}
                    </yukilog-button>
                    <yukilog-button class="drop-cancel is-hidden" id="drop-cancel-btn" tone="ghost" size="xs" pill>
                      ${COMMON_COPY.actions.cancel}
                    </yukilog-button>
                  </div>
                </div>
              </div>
              <yukilog-progress class="drop-progress" id="drop-progress" size="sm" value="0"></yukilog-progress>
              <span class="drop-hint" id="drop-hint">${c.dropHint}</span>
            </div>
          </div>

          <div class="fetch-zone" id="fetch-zone">
            <div class="fetch-row">
              <yukilog-input
                id="fetch-url-input"
                type="url"
                placeholder="${c.fetchUrlPlaceholder}"
                value="${this.#fetchUrl}"
              ></yukilog-input>
              <yukilog-button id="fetch-submit" tone="ink" pill>${c.fetchAction}</yukilog-button>
            </div>
            <!-- 悬浮毛玻璃预览浮窗：绝对定位漂浮在下方列表上方，绝不挤压页面布局 -->
            <div class="fetch-preview-popover" id="fetch-preview-popover"></div>
          </div>
        </div>

        <div class="library-controls">
          <div class="cat-bar-host" id="media-cat-bar"></div>
          <div class="library-subbar">
            <yukilog-segmented
              class="kind-seg"
              id="media-kind-seg"
              value="${this.#mediaKind}"
              memory-key="admin:media-kind"
            ></yukilog-segmented>
            <div class="library-tools">
              <yukilog-select class="sort-select" id="media-sort" align="right"></yukilog-select>
              <yukilog-segmented
                class="fit-seg"
                id="media-fit-seg"
                value="${this.#fitMode}"
                memory-key="admin:media-fit"
                data-tip="${c.fitToggleTip}"
              ></yukilog-segmented>
            </div>
          </div>
        </div>

        <div class="bulk-bar is-hidden" id="media-bulk-bar"></div>
        <div class="library-stage" id="media-library-body"></div>
        <footer class="media-foot" id="media-foot-host"></footer>
      </section>

      <section class="external-pane is-hidden" id="external-pane">
        <div class="ext-controls">
          <div class="cat-bar-host" id="ext-filter-bar"></div>
          <div class="ext-tools">
            <yukilog-button id="ext-rescan-btn" size="sm" tone="secondary" pill>
              <yukilog-icon id="ext-rescan-icon" name="refresh" size="13"></yukilog-icon>
              <span id="ext-rescan-label">${c.extRescan}</span>
            </yukilog-button>
          </div>
        </div>
        <div class="ext-stage" id="ext-body-host"></div>
        <footer class="media-foot ext-foot" id="ext-foot-host"></footer>
      </section>

      <yukilog-modal id="media-similar-modal" size="md" heading="${c.similarModalTitle}">
        <div id="media-similar-body"></div>
        <yukilog-button slot="footer" id="pair-btn-1" tone="ghost"></yukilog-button>
        <yukilog-button slot="footer" id="pair-btn-2" tone="secondary"></yukilog-button>
        <yukilog-button slot="footer" id="pair-btn-3" tone="danger"></yukilog-button>
      </yukilog-modal>

      <yukilog-modal id="media-video-modal" size="md" heading="${c.videoPreviewTitle}">
        <div id="media-video-body"></div>
      </yukilog-modal>
    `;
  }

  onRendered() {
    const c = ADMIN_COPY.media;

    // 媒体格式分段筛选（全部 / 图片 / 视频 / 音频，与完整适配同款毛玻璃胶囊滑块）
    const kindSeg = this.$('#media-kind-seg');
    if (kindSeg) {
      kindSeg.addEventListener(
        'change',
        (e) => {
          const next = e.detail?.value || 'all';
          if (next === this.#mediaKind) return;
          this.#pinnedLibPage = 0;
          this.#mediaKind = next;
          this.#page = 1;
          this.#syncHash();
          this.#renderLibrary(0, true);
        },
        { signal: this.signal },
      );
    }

    // 排序选择器
    const sortSelect = this.$('#media-sort');
    if (sortSelect) {
      sortSelect.options = [
        { value: 'newest', label: c.sortNewest },
        { value: 'size_desc', label: c.sortSizeDesc },
        { value: 'size_asc', label: c.sortSizeAsc },
      ];
      sortSelect.value = this.#sort;
      sortSelect.addEventListener(
        'change',
        (e) => {
          const next = e.detail?.value || 'newest';
          if (next === this.#sort) return;
          this.#pinnedLibPage = 0;
          this.#sort = next;
          this.#page = 1;
          this.#syncHash();
          this.#renderLibrary(0, true);
        },
        { signal: this.signal },
      );
    }

    // 完整适配 / 铺满裁切一键切换
    const fitSeg = this.$('#media-fit-seg');
    if (fitSeg) {
      fitSeg.options = [
        { value: 'contain', label: c.fitContain },
        { value: 'cover', label: c.fitCover },
      ];
      fitSeg.value = this.#fitMode;
      fitSeg.addEventListener(
        'change',
        (e) => {
          const next = e.detail?.value === 'cover' ? 'cover' : 'contain';
          if (next === this.#fitMode) return;
          this.#fitMode = next;
          writeStoredFitMode(next);
          this.#syncFitMode();
        },
        { signal: this.signal },
      );
    }
    this.#syncFitMode();

    // 外链重新扫描
    this.$('#ext-rescan-btn')?.addEventListener(
      'click',
      () => void this.#loadExternalRefs(true),
      { signal: this.signal },
    );

    // 相似图对照弹窗操作按钮（直插 slot="footer"）
    for (const id of ['#pair-btn-1', '#pair-btn-2', '#pair-btn-3']) {
      const btn = this.$(id);
      btn?.addEventListener(
        'click',
        () => void this.#handlePairModalAction(btn.dataset.pairAct, btn),
        { signal: this.signal },
      );
    }

    this.#syncTabs();
    this.#syncTabPanes();
    this.#syncExtRescanButton();

    // 动态视口容量计算：优先读取首张真实卡片像素高度，精准吃满各类屏幕 100dvh 且不溢出截断
    this.#libFitReady = false;
    this.#extFitReady = false;
    this.#libFit?.disconnect();
    this.#libFit = observePageFit(
      this.$('#media-library-body'),
      {
        getColumns: (w) => (window.innerWidth <= 640 ? 2 : Math.max(2, Math.floor((w + 14) / (210 + 14)))),
        getRowHeight: (w, cols) => Math.round(((w - (cols - 1) * 14) / cols) * 0.75 + 90),
        itemSelector: '.media-card',
        rowGap: 14,
        footReserve: 74,
        minRows: 2,
        min: 6,
        max: 48,
        fallback: DEFAULT_LIB_PAGE_SIZE,
        signal: this.signal,
      },
      (next) => {
        const oldSize = this.#libPageSize || DEFAULT_LIB_PAGE_SIZE;
        if (next === oldSize) return;
        this.#libPageSize = next;
        if (!this.#libFitReady) return;
        if (this.#pinnedLibPage > 0) {
          this.#page = this.#pinnedLibPage;
          this.#pinnedLibPage = 0;
        } else {
          const anchorIdx = Math.max(0, (this.#page - 1) * oldSize);
          this.#page = Math.floor(anchorIdx / next) + 1;
          if (this.#tab === 'library') this.#syncHash();
        }
        if (this.#mounted && this.#tab === 'library') {
          this.#renderLibrary(0, false);
        }
      },
    );

    this.#extFit?.disconnect();
    this.#extFit = observePageFit(
      this.$('#ext-body-host'),
      {
        getColumns: () => (window.innerWidth <= 1180 ? 1 : 2),
        rowHeight: 102,
        rowGap: 12,
        minRows: 3,
        min: 4,
        max: 24,
        fallback: DEFAULT_EXT_PAGE_SIZE,
        signal: this.signal,
      },
      (next) => {
        const oldSize = this.#extPageSize || DEFAULT_EXT_PAGE_SIZE;
        if (next === oldSize) return;
        this.#extPageSize = next;
        if (!this.#extFitReady) return;
        if (this.#pinnedExtPage > 0) {
          this.#extPage = this.#pinnedExtPage;
          this.#pinnedExtPage = 0;
        } else {
          const anchorIdx = Math.max(0, (this.#extPage - 1) * oldSize);
          this.#extPage = Math.floor(anchorIdx / next) + 1;
          if (this.#tab === 'external') this.#syncHash();
        }
        if (this.#mounted && this.#tab === 'external') {
          this.#renderExternal(0, false);
        }
      },
    );

    if (this.#tab === 'external') {
      this.#extFit.measure();
      this.#extFitReady = true;
      void this.#loadExternalRefs();
    } else {
      this.#libFit.measure();
      this.#libFitReady = true;
      this.#renderLibrary(0, false);
      requestAnimationFrame(() => {
        if (this.isConnected && this.#tab === 'library') {
          this.#libFit?.measure();
          this.#pinnedLibPage = 0;
        }
      });
    }

    this.$('#media-tabs')?.addEventListener(
      'change',
      (e) => {
        const next = e.detail?.value || 'library';
        if (next === this.#tab) return;
        this.#tab = next;
        this.#closeFetchPreview();
        this.#syncTabPanes();
        this.#syncHash();
        if (this.#tab === 'external') void this.#loadExternalRefs();
        else this.#renderLibrary(0, false);
        this.#remeasureActiveTab();
      },
      { signal: this.signal },
    );

    this.$('#media-search')?.addEventListener(
      'input',
      (e) => {
        const val = e.detail?.value ?? '';
        if (this.#tab === 'library') {
          this.#pinnedLibPage = 0;
          this.#query = val;
          this.#page = 1;
          this.#syncHash();
          this.#renderLibrary(0, false);
        } else {
          this.#pinnedExtPage = 0;
          this.#extQuery = val;
          this.#extPage = 1;
          this.#syncHash();
          this.#renderExternal(0, false);
        }
      },
      { signal: this.signal },
    );

    // 拖拽 & 点击上传舱（支持上传途中继续点击、拖入或粘贴追加，以及失败后一键重试）
    const dropZone = this.$('#drop-zone');
    const fileInput = this.$('#file-input');
    this.$('#drop-cancel-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        this.#uploadQueue?.abort();
      },
      { signal: this.signal },
    );
    this.$('#drop-retry-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        this.#retryFailedUploads();
      },
      { signal: this.signal },
    );
    this.$('#drop-clear-failed-btn')?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        this.#clearFailedUploads();
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'click',
      (e) => {
        if (e.target?.closest?.('.drop-actions')) return;
        fileInput?.click();
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'keydown',
      (e) => {
        if (e.target?.closest?.('.drop-actions')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput?.click();
        }
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'dragover',
      (e) => {
        e.preventDefault();
        dropZone.classList.add('is-dragover');
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'dragleave',
      (e) => {
        if (!dropZone.contains(e.relatedTarget)) dropZone.classList.remove('is-dragover');
      },
      { signal: this.signal },
    );
    dropZone?.addEventListener(
      'drop',
      (e) => {
        e.preventDefault();
        dropZone.classList.remove('is-dragover');
        const files = [...(e.dataTransfer?.files || [])];
        if (files.length) this.#uploadFiles(files);
      },
      { signal: this.signal },
    );

    fileInput?.addEventListener(
      'change',
      () => {
        const files = [...(fileInput.files || [])];
        fileInput.value = '';
        if (files.length) this.#uploadFiles(files);
      },
      { signal: this.signal },
    );

    // URL 悬浮实时预览与拉取
    const fetchInput = this.$('#fetch-url-input');
    fetchInput?.addEventListener(
      'focusin',
      () => {
        if (this.#fetchUrl.trim() && !this.#fetchPreviewOpen) {
          this.#renderFetchPreview();
        }
      },
      { signal: this.signal },
    );
    fetchInput?.addEventListener(
      'input',
      (e) => {
        this.#fetchUrl = e.detail?.value ?? '';
        this.#scheduleFetchPreview();
      },
      { signal: this.signal },
    );
    fetchInput?.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          void this.#doFetchUrl();
        }
      },
      { signal: this.signal },
    );
    this.$('#fetch-submit')?.addEventListener('click', () => void this.#doFetchUrl(), { signal: this.signal });

    // 关闭音视频预览窗时立即停止播放并清空 src，防止后台继续出声
    const previewModal = this.$('#media-video-modal');
    previewModal?.addEventListener(
      'close',
      () => {
        this.#stopPreviewMedia();
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-media', YukilogAdminMedia);
