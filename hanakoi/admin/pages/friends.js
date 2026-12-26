/**
 * 管理端友链管理页：<yukilog-admin-friends>
 * - 单栏控制条：实时搜索 + 状态分段（全部 / 已上架 / 待审核 / 异常下架）+ 公开友链页直达 + 一键探测全部 + 添加友链；
 * - 全分辨率自适应双列卡片展柜（按视口高度动态计算每页个数 + 吸底分页，支持键盘 ←/→ 翻页）；
 * - 每张友链卡展示真实圆形头像（本地媒体优先 + 外链回退 + 首字渐变兜底）、24h 健康状态、待审申请邮箱、一键通过上架/暂隐与单卡原地无闪烁探测；
 * - 编辑弹窗支持本地媒体库选头像与外链 URL 实时预览，新建自动递增展示顺位。
 */

import { YukilogElement, defineElement, loadStyleSheet } from '../../shared/core/element.js';
import { html, renderInto } from '../../shared/core/html.js';
import { formatDate } from '../../shared/core/format.js';
import { animateStagger } from '../../shared/core/motion.js';
import { ADMIN_COPY } from '../../shared/copy/admin.js';
import { COMMON_COPY } from '../../shared/copy/common.js';
import { toast } from '../../shared/components/toast.js';
import { openImageViewer } from '../../shared/components/image-viewer.js';
import { paletteFor } from '../../shared/components/cover.js';
import { adminApi } from '../api/client.js';
import { observePageFit } from '../components/page-fit.js';
import { readHashParams, writeHashParams } from '../state/hash-query.js';
import { adminStore } from '../state/store.js';
import { classifyMediaList } from '../state/media-usage.js';

const sheet = await loadStyleSheet(new URL('./friends.css', import.meta.url));

const VALID_FILTERS = new Set(['all', 'visible', 'pending', 'abnormal']);
const QUERY_DEFAULTS = Object.freeze({ status: 'all', q: '', page: 1 });

function isPendingApplication(item) {
  return !item.is_visible && !item.auto_hidden && Boolean(item.application_email);
}

function isAbnormal(item) {
  return Boolean(item.auto_hidden || item.consecutive_failures > 0 || (!item.is_visible && !item.application_email));
}

function resolveAvatarUrl(item, mediaMap) {
  if (item.avatar_media_id) {
    const m = mediaMap.get(item.avatar_media_id);
    if (m) return m.thumb_url || m.card_url || m.url || '';
  }
  return item.avatar_url || '';
}

function resolveFullAvatarUrl(item, mediaMap) {
  if (item.avatar_media_id) {
    const m = mediaMap.get(item.avatar_media_id);
    if (m) return m.url || '';
  }
  return item.avatar_url || '';
}

export class YukilogAdminFriends extends YukilogElement {
  static styles = [sheet];

  #mounted = false;
  #filter = 'all'; // all | visible | pending | abnormal
  #query = '';
  #page = 1;
  #pageSize = 8;
  #pageFit = null;
  #totalPages = 1;
  #checkingIds = new Set();
  #batchProgress = null; // null | { done, total }
  #reordering = false;
  #editing = null;
  #savingEdit = false;
  #rejectTarget = null;
  #rejectReason = '';
  #rejectSendEmail = true;
  #rejecting = false;
  #pendingDelete = null;

  #readParams(params) {
    const rawStatus = params?.get('status') || 'all';
    this.#filter = VALID_FILTERS.has(rawStatus) ? rawStatus : 'all';
    this.#query = params?.get('q') || '';
    const rawPage = Number(params?.get('page'));
    this.#page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  }

  #syncHash() {
    writeHashParams(
      '#/friends',
      {
        status: this.#filter,
        q: this.#query.trim(),
        page: this.#page,
      },
      QUERY_DEFAULTS,
    );
  }

  onRouteQueryChange(params) {
    const prevFilter = this.#filter;
    const prevQuery = this.#query;
    const prevPage = this.#page;
    this.#readParams(params || readHashParams());
    if (this.#filter === prevFilter && this.#query === prevQuery && this.#page === prevPage) return;
    if (!this.#mounted) return;
    this.#syncControls();
    this.#renderContent(0, true);
  }

  onConnect() {
    this.#readParams(readHashParams());

    adminStore.addEventListener(
      'change',
      (event) => {
        const kind = event?.detail?.kind;
        if (kind === 'busy' || kind === 'overview' || kind === 'identity') return;
        if (!this.#mounted) {
          this.requestRender();
          return;
        }
        if (kind === 'friend-patch') {
          this.#handleFriendPatch(event.detail.friend);
          return;
        }
        this.#syncControls();
        this.#renderContent(0, false);
      },
      { signal: this.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (
          this.$('#friend-edit-modal')?.open ||
          this.$('#friend-reject-modal')?.open ||
          this.$('#friend-delete-modal')?.open
        ) {
          return;
        }
        const target = e.composedPath?.()[0];
        const tag = target?.tagName || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
        if (e.key === 'ArrowLeft' && this.#page > 1) {
          e.preventDefault();
          this.#goPage(this.#page - 1);
        } else if (e.key === 'ArrowRight' && this.#page < this.#totalPages) {
          e.preventDefault();
          this.#goPage(this.#page + 1);
        }
      },
      { signal: this.signal },
    );
  }

  #goPage(next) {
    const clamped = Math.max(1, Math.min(this.#totalPages, next));
    if (clamped === this.#page) return;
    const dir = clamped > this.#page ? 1 : -1;
    this.#page = clamped;
    this.#syncHash();
    this.#renderContent(dir, true);
  }

  #matchesFilters(item) {
    if (this.#filter === 'visible' && !item.is_visible) return false;
    if (this.#filter === 'pending' && !isPendingApplication(item)) return false;
    if (this.#filter === 'abnormal' && !isAbnormal(item)) return false;
    const q = this.#query.trim().toLowerCase();
    if (q) {
      const hay = `${item.name || ''} ${item.url || ''} ${item.description || ''} ${item.application_email || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  #hasActiveFilters() {
    return Boolean(this.#query.trim() || this.#filter !== 'all');
  }

  #filteredSorted() {
    const list = adminStore.friends.filter((item) => this.#matchesFilters(item));
    // 待审核申请自动置顶提醒站长，其次按展示顺位（升序）与名称排
    return [...list].sort((a, b) => {
      const pa = isPendingApplication(a) ? 0 : 1;
      const pb = isPendingApplication(b) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if ((a.sort_order ?? 0) !== (b.sort_order ?? 0)) return (a.sort_order ?? 0) - (b.sort_order ?? 0);
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
    });
  }

  #renderStatusBadges(item) {
    const c = ADMIN_COPY.friends;
    const pending = isPendingApplication(item);

    const bondBadge = item.is_special_bond
      ? html`<yukilog-badge class="special-bond-badge" tone="secondary" size="xs"><yukilog-icon name="heart" size="11"></yukilog-icon>${c.specialBondBadge}</yukilog-badge>`
      : '';

    let visBadge;
    if (item.auto_hidden) {
      visBadge = html`<span class="f-badge is-danger">${c.statusAutoHidden}</span>`;
    } else if (pending) {
      visBadge = html`<span class="f-badge is-pending">${c.statusPending}</span>`;
    } else if (item.is_visible) {
      visBadge = html`<span class="f-badge is-pub">${c.statusVisible}</span>`;
    } else {
      visBadge = html`<span class="f-badge is-muted">${c.statusHidden}</span>`;
    }

    let healthBadge = '';
    if (!item.auto_hidden) {
      if (!item.last_checked_at) {
        healthBadge = html`<span class="f-badge is-muted">${c.healthPending}</span>`;
      } else if (item.consecutive_failures > 0) {
        healthBadge = html`<span class="f-badge is-warn">${c.healthFail(item.consecutive_failures, item.last_check_error)}</span>`;
      } else {
        healthBadge = html`<span class="f-badge is-ok">${c.healthOk(item.last_check_status, item.last_check_error)}</span>`;
      }
    }

    return html`${bondBadge}${visBadge}${healthBadge}`;
  }

  #renderCardOps(item, orderCtx = null) {
    const c = ADMIN_COPY.friends;
    const checking = this.#checkingIds.has(item.id);
    const pending = isPendingApplication(item);

    return html`
      <yukilog-button
        size="sm"
        tone="secondary"
        data-check="${item.id}"
        ${checking ? 'loading' : ''}
      >${checking ? c.checking : c.checkNow}</yukilog-button>

      ${item.is_visible
        ? html`<yukilog-button size="sm" tone="ghost" data-toggle-vis="${item.id}" data-vis="0">${c.hideNow}</yukilog-button>`
        : html`<yukilog-button size="sm" tone="primary" data-toggle-vis="${item.id}" data-vis="1">${pending ? c.approveShow : c.showNow}</yukilog-button>`}

      ${pending
        ? html`<yukilog-button size="sm" tone="danger" data-reject="${item.id}">${c.rejectAction}</yukilog-button>`
        : ''}

      <yukilog-button size="sm" tone="ghost" data-edit="${item.id}">${COMMON_COPY.actions.edit}</yukilog-button>

      <div class="ops-tail">
        ${orderCtx
          ? html`
              <button
                class="mini-order-btn"
                type="button"
                data-move-friend="${item.id}"
                data-dir="-1"
                ${orderCtx.isFirst ? 'disabled' : ''}
                data-tip="${c.moveEarlierTip}"
                aria-label="${c.moveEarlierTip}"
              >‹</button>
              <button
                class="mini-order-btn"
                type="button"
                data-move-friend="${item.id}"
                data-dir="1"
                ${orderCtx.isLast ? 'disabled' : ''}
                data-tip="${c.moveLaterTip}"
                aria-label="${c.moveLaterTip}"
              >›</button>
            `
          : ''}
        <button
          class="icon-del-btn"
          type="button"
          data-del="${item.id}"
          data-name="${item.name}"
          data-tip="${COMMON_COPY.actions.delete}"
          aria-label="${COMMON_COPY.actions.delete}"
        >
          <yukilog-icon name="trash" size="14"></yukilog-icon>
        </button>
      </div>
    `;
  }

  #orderContextFor(item) {
    if (this.#hasActiveFilters()) return null;
    const ordered = this.#filteredSorted();
    const idx = ordered.findIndex((f) => f.id === item.id);
    if (idx < 0 || ordered.length <= 1) return null;
    return { isFirst: idx === 0, isLast: idx === ordered.length - 1 };
  }

  async #reorderFriend(friendId, delta) {
    if (this.#reordering || this.#hasActiveFilters()) return;
    const ordered = this.#filteredSorted();
    const idx = ordered.findIndex((f) => f.id === friendId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= ordered.length) return;

    const nextList = [...ordered];
    [nextList[idx], nextList[nextIdx]] = [nextList[nextIdx], nextList[idx]];

    this.#reordering = true;
    try {
      await adminStore.runQuiet(async () => {
        const updates = [];
        nextList.forEach((f, i) => {
          const nextOrder = i + 1;
          if (f.sort_order !== nextOrder) {
            updates.push(
              adminApi
                .updateFriend(f.id, {
                  avatar_media_id: f.avatar_media_id || null,
                  avatar_url: f.avatar_url || null,
                  name: f.name,
                  url: f.url,
                  description: f.description || null,
                  sort_order: nextOrder,
                  is_visible: Boolean(f.is_visible),
                  is_special_bond: Boolean(f.is_special_bond),
                })
                .then((saved) => adminStore.patchFriend(saved)),
            );
          }
        });
        await Promise.all(updates);
      }, ADMIN_COPY.friends.reorderedToast);
      this.#renderContent(0, false);
    } finally {
      this.#reordering = false;
    }
  }

  #handleFriendPatch(item) {
    if (this.#reordering) return;
    this.#syncControls();
    const card = this.$(`article.friend-card[data-friend-id="${item.id}"]`);
    if (card && this.#matchesFilters(item)) {
      this.#patchCardDom(card, item);
      return;
    }
    this.#renderContent(0, false);
  }

  #patchCardDom(card, item) {
    const c = ADMIN_COPY.friends;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const pending = isPendingApplication(item);
    card.classList.toggle('is-special-bond', Boolean(item.is_special_bond));
    card.classList.toggle('is-pending', pending);
    card.classList.toggle('is-hidden-item', !item.is_visible && !pending);

    const avatarHost = card.querySelector('.avatar-slot');
    if (avatarHost) {
      const avatarUrl = resolveAvatarUrl(item, mediaMap);
      const fullUrl = resolveFullAvatarUrl(item, mediaMap);
      renderInto(avatarHost, this.#renderAvatar(item, avatarUrl, fullUrl));
      this.#bindAvatarFallback(avatarHost);
    }

    const nameEl = card.querySelector('.friend-name');
    if (nameEl) nameEl.textContent = item.name;

    const badgesHost = card.querySelector('.friend-badges');
    if (badgesHost) renderInto(badgesHost, this.#renderStatusBadges(item));

    const urlLink = card.querySelector('.friend-url');
    if (urlLink) {
      const urlText = urlLink.querySelector('.friend-url-text');
      if (urlText) urlText.textContent = item.url;
      else urlLink.textContent = item.url;
      urlLink.setAttribute('href', item.url);
    }

    const checkedEl = card.querySelector('.friend-checked');
    if (checkedEl) {
      checkedEl.textContent = item.last_checked_at
        ? c.lastChecked(formatDate(item.last_checked_at, { withTime: true }))
        : '';
      checkedEl.classList.toggle('is-hidden', !item.last_checked_at);
    }

    const descEl = card.querySelector('.friend-desc');
    if (descEl) {
      descEl.textContent = item.description || c.noDesc;
      descEl.classList.toggle('is-empty', !item.description);
    }

    const applicantEl = card.querySelector('.friend-applicant');
    if (applicantEl) {
      applicantEl.classList.toggle('is-hidden', !(item.application_email && pending));
    }

    const opsHost = card.querySelector('.friend-ops');
    if (opsHost) {
      renderInto(opsHost, this.#renderCardOps(item, this.#orderContextFor(item)));
      this.#bindOpsEvents(opsHost);
    }
  }

  #renderAvatar(item, avatarUrl, fullUrl) {
    const initial = String(item.name || '?').trim().slice(0, 1).toUpperCase();
    const bg = paletteFor(item.url || item.name);
    if (!avatarUrl) {
      return html`<span class="friend-avatar is-fallback" style="background:${bg}">${initial}</span>`;
    }
    return html`
      <button
        class="friend-avatar-btn"
        type="button"
        data-avatar-zoom="${fullUrl || avatarUrl}"
        data-avatar-alt="${item.name}"
        aria-label="${ADMIN_COPY.friends.avatarZoomAria}"
      >
        <img
          class="friend-avatar"
          src="${avatarUrl}"
          alt="${item.name}"
          referrerpolicy="no-referrer"
          loading="lazy"
          data-fallback-initial="${initial}"
          data-fallback-bg="${bg}"
        >
      </button>
    `;
  }

  #bindAvatarFallback(scope) {
    for (const img of scope.querySelectorAll('img.friend-avatar')) {
      img.addEventListener('error', () => {
        const btn = img.closest('.friend-avatar-btn');
        const initial = img.dataset.fallbackInitial || '?';
        const bg = img.dataset.fallbackBg || paletteFor(initial);
        const span = document.createElement('span');
        span.className = 'friend-avatar is-fallback';
        span.style.background = bg;
        span.textContent = initial;
        if (btn) btn.replaceWith(span);
        else img.replaceWith(span);
      });
    }
    for (const btn of scope.querySelectorAll('[data-avatar-zoom]')) {
      btn.addEventListener('click', () => {
        openImageViewer([{ src: btn.dataset.avatarZoom, alt: btn.dataset.avatarAlt || '' }], 0);
      });
    }
  }

  #syncCheckAllButton() {
    const btn = this.$('#btn-check-all');
    if (!btn) return;
    const c = ADMIN_COPY.friends;
    if (this.#batchProgress) {
      btn.textContent = c.checkingAll(this.#batchProgress.done, this.#batchProgress.total);
      btn.setAttribute('loading', '');
    } else {
      btn.textContent = c.checkAll;
      btn.removeAttribute('loading');
    }
  }

  #syncControls() {
    const c = ADMIN_COPY.friends;
    const all = adminStore.friends;

    const seg = this.$('#friend-filter');
    if (seg) {
      seg.options = [
        { value: 'all', label: c.filterAll, count: all.length },
        { value: 'visible', label: c.filterVisible, count: all.filter((f) => f.is_visible).length },
        { value: 'pending', label: c.filterPending, count: all.filter(isPendingApplication).length },
        { value: 'abnormal', label: c.filterAbnormal, count: all.filter(isAbnormal).length },
      ];
      seg.value = this.#filter;
    }

    const search = this.$('#friend-search');
    if (search && search.value !== this.#query) search.value = this.#query;

    const resetBtn = this.$('#friend-reset');
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());

    this.#syncCheckAllButton();
  }

  async #checkSingle(item, silent = false) {
    if (!item || this.#checkingIds.has(item.id)) return null;
    const c = ADMIN_COPY.friends;
    this.#checkingIds.add(item.id);
    const card = this.$(`article.friend-card[data-friend-id="${item.id}"]`);
    if (card) {
      const ops = card.querySelector('.friend-ops');
      if (ops) {
        renderInto(ops, this.#renderCardOps(item, this.#orderContextFor(item)));
        this.#bindOpsEvents(ops);
      }
    }

    try {
      const updated = await adminApi.checkFriend(item.id);
      this.#checkingIds.delete(item.id);
      adminStore.patchFriend(updated);
      if (!silent) {
        if (updated.consecutive_failures === 0) {
          toast.success(c.checkedOk(updated.name, updated.last_check_status, updated.last_check_error));
        } else {
          toast.error(c.checkedFail(updated.name, updated.last_check_error));
        }
      }
      return updated;
    } catch (err) {
      this.#checkingIds.delete(item.id);
      if (card) this.#patchCardDom(card, item);
      if (!silent) toast.error(err?.message || COMMON_COPY.status.unknownError);
      return null;
    }
  }

  async #checkAllFiltered() {
    if (this.#batchProgress) return;
    const targets = this.#filteredSorted();
    if (!targets.length) return;

    const c = ADMIN_COPY.friends;
    let done = 0;
    let ok = 0;
    let fail = 0;
    this.#batchProgress = { done: 0, total: targets.length };
    this.#syncCheckAllButton();

    const queue = [...targets];
    const worker = async () => {
      while (queue.length) {
        const next = queue.shift();
        if (!next) break;
        const res = await this.#checkSingle(next, true);
        done += 1;
        if (res && res.consecutive_failures === 0) ok += 1;
        else fail += 1;
        this.#batchProgress = { done, total: targets.length };
        this.#syncCheckAllButton();
      }
    };

    try {
      await Promise.all([worker(), worker()]);
      if (fail) toast.error(c.checkedAllToast(ok, fail));
      else toast.success(c.checkedAllToast(ok, fail));
    } finally {
      this.#batchProgress = null;
      this.#syncCheckAllButton();
    }
  }

  async #toggleVisible(item, nextVisible, btn) {
    if (!item) return;
    const c = ADMIN_COPY.friends;
    const wasPending = isPendingApplication(item);
    btn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const updated = await adminApi.updateFriend(item.id, {
          avatar_media_id: item.avatar_media_id || null,
          avatar_url: item.avatar_url || null,
          name: item.name,
          url: item.url,
          description: item.description || null,
          sort_order: Number(item.sort_order) || 0,
          is_visible: nextVisible,
          is_special_bond: Boolean(item.is_special_bond),
        });
        adminStore.patchFriend(updated);
      }, nextVisible ? (wasPending ? c.approvedToast(item.name) : c.shownToast(item.name)) : c.hiddenToast(item.name));
    } catch {
      btn?.removeAttribute('loading');
    }
  }

  #bindOpsEvents(scope) {
    for (const btn of scope.querySelectorAll('[data-check]')) {
      btn.addEventListener('click', () => {
        const item = adminStore.friends.find((f) => f.id === btn.dataset.check);
        void this.#checkSingle(item, false);
      });
    }
    for (const btn of scope.querySelectorAll('[data-toggle-vis]')) {
      btn.addEventListener('click', () => {
        const item = adminStore.friends.find((f) => f.id === btn.dataset.toggleVis);
        void this.#toggleVisible(item, btn.dataset.vis === '1', btn);
      });
    }
    for (const btn of scope.querySelectorAll('[data-reject]')) {
      btn.addEventListener('click', () => {
        const item = adminStore.friends.find((f) => f.id === btn.dataset.reject);
        if (item) this.#openRejectModal(item);
      });
    }
    for (const btn of scope.querySelectorAll('[data-edit]')) {
      btn.addEventListener('click', () => {
        const item = adminStore.friends.find((f) => f.id === btn.dataset.edit);
        if (item) this.#openEditModal(item);
      });
    }
    for (const btn of scope.querySelectorAll('[data-move-friend]')) {
      btn.addEventListener('click', () => {
        void this.#reorderFriend(btn.dataset.moveFriend, Number(btn.dataset.dir));
      });
    }
    for (const btn of scope.querySelectorAll('[data-del]')) {
      btn.addEventListener('click', () => {
        this.#openDeleteModal(btn.dataset.del, btn.dataset.name || '');
      });
    }
  }

  #renderContent(direction = 0, animate = true) {
    const gridHost = this.$('#friends-grid-host');
    const footHost = this.$('#friends-foot-host');
    if (!gridHost || !footHost) return;

    const c = ADMIN_COPY.friends;
    const filtered = this.#filteredSorted();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.#pageSize));
    this.#totalPages = totalPages;
    if (this.#page > totalPages && adminStore.friends.length > 0) {
      this.#page = totalPages;
      this.#syncHash();
    }

    const resetBtn = this.$('#friend-reset');
    if (resetBtn) resetBtn.classList.toggle('is-hidden', !this.#hasActiveFilters());

    if (!total) {
      renderInto(
        gridHost,
        html`
          <yukilog-empty
            class="stage-empty"
            variant="surface"
            text="${this.#hasActiveFilters() ? c.emptyFiltered : COMMON_COPY.status.empty}"
          >
            ${this.#hasActiveFilters()
              ? html`<yukilog-button size="sm" pill data-act="empty-reset">${c.resetFilters}</yukilog-button>`
              : ''}
          </yukilog-empty>
        `,
      );
      renderInto(footHost, html`<span class="foot-count">${c.resultSummary(0, 1, 1)}</span>`);
      gridHost.querySelector('[data-act="empty-reset"]')?.addEventListener('click', () => this.#resetFilters());
      return;
    }

    const start = (this.#page - 1) * this.#pageSize;
    const pageItems = filtered.slice(start, start + this.#pageSize);
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));

    renderInto(
      gridHost,
      html`
        <div class="friend-grid">
          ${pageItems.map((item) => {
            const avatarUrl = resolveAvatarUrl(item, mediaMap);
            const fullUrl = resolveFullAvatarUrl(item, mediaMap);
            const pending = isPendingApplication(item);

            return html`
              <article
                class="friend-card ${item.is_special_bond ? 'is-special-bond' : ''} ${pending ? 'is-pending' : ''} ${!item.is_visible && !pending ? 'is-hidden-item' : ''}"
                data-friend-id="${item.id}"
              >
                <div class="friend-top">
                  <div class="avatar-slot">${this.#renderAvatar(item, avatarUrl, fullUrl)}</div>

                  <div class="friend-main">
                    <div class="friend-title-row">
                      <strong class="friend-name">${item.name}</strong>
                      <div class="friend-badges">${this.#renderStatusBadges(item)}</div>
                    </div>

                    <div class="friend-url-row">
                      <a class="friend-url" href="${item.url}" target="_blank" rel="noopener">
                        <span class="friend-url-text">${item.url}</span>
                        <yukilog-icon name="arrow-up-right" size="12"></yukilog-icon>
                      </a>
                      <span class="friend-checked ${item.last_checked_at ? '' : 'is-hidden'}">
                        ${item.last_checked_at ? c.lastChecked(formatDate(item.last_checked_at, { withTime: true })) : ''}
                      </span>
                    </div>

                    <p class="friend-desc ${item.description ? '' : 'is-empty'}">${item.description || c.noDesc}</p>
                    ${item.application_email && pending
                      ? html`<div class="friend-applicant">${c.applicantLabel(item.application_email)}</div>`
                      : ''}
                  </div>
                </div>

                <footer class="friend-foot">
                  <div class="friend-ops">${this.#renderCardOps(item, this.#orderContextFor(item))}</div>
                </footer>
              </article>
            `;
          })}
        </div>
      `,
    );

    renderInto(
      footHost,
      html`
        <span class="foot-count">${c.resultSummary(total, this.#page, totalPages)}</span>
        ${totalPages > 1
          ? html`<yukilog-pager scope="admin-friends" page="${this.#page}" total-pages="${totalPages}"></yukilog-pager>`
          : ''}
        <span class="foot-spacer" aria-hidden="true"></span>
      `,
    );

    this.#bindAvatarFallback(gridHost);
    for (const ops of gridHost.querySelectorAll('.friend-ops')) {
      this.#bindOpsEvents(ops);
    }

    footHost.querySelector('yukilog-pager')?.addEventListener('page-change', (e) => {
      this.#goPage(Number(e.detail?.page) || 1);
    });

    if (animate) {
      animateStagger(gridHost.querySelectorAll('.friend-card'), { direction, stagger: 20, distance: 12, duration: 240 });
    }
  }

  #resetFilters() {
    this.#query = '';
    this.#filter = 'all';
    this.#page = 1;
    this.#syncHash();
    this.#syncControls();
    this.#renderContent(0, true);
  }

  // ===== 编辑 / 添加友链弹窗 =====

  #nextSortOrder() {
    if (!adminStore.friends.length) return 1;
    const max = Math.max(0, ...adminStore.friends.map((f) => Number(f.sort_order) || 0));
    return max + 1;
  }

  #openEditModal(item = null) {
    const c = ADMIN_COPY.friends;
    this.#editing = item
      ? {
          id: item.id,
          name: item.name,
          url: item.url,
          avatar_media_id: item.avatar_media_id || null,
          avatar_url: item.avatar_url || '',
          description: item.description || '',
          sort_order: item.sort_order ?? 0,
          is_visible: Boolean(item.is_visible),
          is_special_bond: Boolean(item.is_special_bond),
          application_email: item.application_email || null,
        }
      : {
          id: null,
          name: '',
          url: '',
          avatar_media_id: null,
          avatar_url: '',
          description: '',
          sort_order: this.#nextSortOrder(),
          is_visible: true,
          is_special_bond: false,
          application_email: null,
        };

    const modal = this.$('#friend-edit-modal');
    if (modal) {
      modal.setAttribute('title', item ? c.editFriend : c.newFriend);
      modal.open = true;
    }

    this.$('[data-ff="name"]').value = this.#editing.name;
    this.$('[data-ff="url"]').value = this.#editing.url;
    this.$('[data-ff="avatar_url"]').value = this.#editing.avatar_url;
    this.$('[data-ff="description"]').value = this.#editing.description;

    const toggle = this.$('#friend-visible-toggle');
    if (toggle) toggle.checked = Boolean(this.#editing.is_visible);

    const bondToggle = this.$('#friend-special-bond');
    if (bondToggle) bondToggle.checked = Boolean(this.#editing.is_special_bond);

    const applicantEl = this.$('#edit-applicant');
    if (applicantEl) {
      applicantEl.textContent = this.#editing.application_email ? c.applicantLabel(this.#editing.application_email) : '';
      applicantEl.classList.toggle('is-hidden', !this.#editing.application_email);
    }

    this.#syncEditAvatarPreview();
    requestAnimationFrame(() => this.$('[data-ff="name"]')?.focus?.());
  }

  #syncEditAvatarPreview() {
    const host = this.$('#edit-avatar-preview');
    if (!host || !this.#editing) return;
    const c = ADMIN_COPY.friends;
    const mediaMap = new Map(adminStore.media.map((m) => [m.id, m]));
    const avatarUrl = resolveAvatarUrl(this.#editing, mediaMap);
    const initial = String(this.#editing.name || '?').trim().slice(0, 1).toUpperCase();
    const bg = paletteFor(this.#editing.url || this.#editing.name || 'friend');

    renderInto(
      host,
      html`
        <div class="edit-avatar-box">
          ${avatarUrl
            ? html`<img class="edit-avatar-img" src="${avatarUrl}" alt="" referrerpolicy="no-referrer">`
            : html`<span class="edit-avatar-img is-fallback" style="background:${bg}">${initial}</span>`}
        </div>
        <div class="edit-avatar-ops">
          <div class="edit-avatar-hint">${c.fieldAvatarMedia}</div>
          <div class="edit-avatar-btns">
            <yukilog-button size="sm" tone="secondary" data-act="pick-avatar">
              ${this.#editing.avatar_media_id ? c.changeAvatar : c.pickAvatar}
            </yukilog-button>
            ${this.#editing.avatar_media_id
              ? html`<yukilog-button size="sm" tone="ghost" data-act="clear-avatar">${c.clearAvatar}</yukilog-button>`
              : ''}
          </div>
        </div>
      `,
    );

    const img = host.querySelector('img.edit-avatar-img');
    img?.addEventListener('error', () => {
      const span = document.createElement('span');
      span.className = 'edit-avatar-img is-fallback';
      span.style.background = bg;
      span.textContent = initial;
      img.replaceWith(span);
    });

    const picker = this.$('yukilog-media-picker');
    host.querySelector('[data-act="pick-avatar"]')?.addEventListener('click', () => {
      if (!picker) return;
      picker.media = classifyMediaList(adminStore.media, adminStore);
      picker.setSelected(this.#editing?.avatar_media_id);
      picker.open = true;
    });
    host.querySelector('[data-act="clear-avatar"]')?.addEventListener('click', () => {
      if (this.#editing) this.#editing.avatar_media_id = null;
      this.#syncEditAvatarPreview();
    });
  }

  async #saveEdit() {
    if (this.#savingEdit || !this.#editing) return;
    const d = this.#editing;
    if (!d.name.trim() || !d.url.trim()) {
      return toast.error(ADMIN_COPY.friends.nameUrlRequired);
    }

    const body = {
      avatar_media_id: d.avatar_media_id || null,
      avatar_url: d.avatar_url.trim() || null,
      name: d.name.trim(),
      url: d.url.trim(),
      description: d.description.trim() || null,
      sort_order: Number(d.sort_order) || 0,
      is_visible: Boolean(d.is_visible),
      is_special_bond: Boolean(d.is_special_bond),
    };

    const saveBtn = this.$('#btn-save-friend');
    this.#savingEdit = true;
    saveBtn?.setAttribute('loading', '');
    try {
      await adminStore.runQuiet(async () => {
        const saved = d.id
          ? await adminApi.updateFriend(d.id, body)
          : await adminApi.createFriend(body);
        if (saved.is_special_bond) {
          const prevSpecials = adminStore.friends.filter((f) => f.id !== saved.id && f.is_special_bond);
          for (const prev of prevSpecials) {
            adminStore.patchFriend({ ...prev, is_special_bond: false });
          }
        }
        adminStore.patchFriend(saved);
        this.#editing = null;
        const modal = this.$('#friend-edit-modal');
        if (modal) modal.open = false;
      }, COMMON_COPY.status.saved);
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      this.#savingEdit = false;
      saveBtn?.removeAttribute('loading');
    }
  }

  #openRejectModal(item) {
    if (!item) return;
    const c = ADMIN_COPY.friends;
    const hasEmail = Boolean(item.application_email && String(item.application_email).trim());
    this.#rejectTarget = item;
    this.#rejectReason = '';
    this.#rejectSendEmail = hasEmail;

    const modal = this.$('#friend-reject-modal');
    if (modal) {
      modal.heading = c.rejectTitle(item.name);
      modal.open = true;
    }

    const reasonEl = this.$('#friend-reject-reason');
    if (reasonEl) reasonEl.value = '';

    const mailBox = this.$('#friend-reject-mail-box');
    const mailAddr = this.$('#friend-reject-email');
    const mailCheck = this.$('#friend-reject-mail');
    const noEmailEl = this.$('#friend-reject-no-email');

    if (mailBox) mailBox.classList.toggle('is-hidden', !hasEmail);
    if (mailAddr) mailAddr.textContent = hasEmail ? c.applicantLabel(item.application_email) : '';
    if (mailCheck) mailCheck.checked = hasEmail;
    if (noEmailEl) noEmailEl.classList.toggle('is-hidden', hasEmail);
  }

  async #confirmReject() {
    if (this.#rejecting || !this.#rejectTarget) return;
    const c = ADMIN_COPY.friends;
    const target = this.#rejectTarget;
    const reasonEl = this.$('#friend-reject-reason');
    const reason = String(reasonEl?.value ?? this.#rejectReason ?? '').trim();
    const hasEmail = Boolean(target.application_email && String(target.application_email).trim());
    const sendEmail = Boolean(hasEmail && this.#rejectSendEmail);

    const btn = this.$('#btn-confirm-reject');
    this.#rejecting = true;
    btn?.setAttribute('loading', '');
    try {
      const res = await adminStore.runQuiet(async () => {
        const result = await adminApi.rejectFriend(target.id, {
          reason: reason || null,
          send_email: sendEmail,
        });
        adminStore.removeFriend(target.id);
        this.#rejectTarget = null;
        this.#rejectReason = '';
        const modal = this.$('#friend-reject-modal');
        if (modal) modal.open = false;
        return result;
      });
      if (res?.email_sent) {
        toast.success(c.rejectedEmailSentToast);
      } else if (sendEmail && !res?.email_sent) {
        toast.error(c.rejectedEmailFailedToast(res?.email_error));
      } else {
        toast.success(c.rejectedToast);
      }
    } catch {
      // adminStore.runQuiet 已提示错误
    } finally {
      this.#rejecting = false;
      btn?.removeAttribute('loading');
    }
  }

  #openDeleteModal(id, name) {
    this.#pendingDelete = { id, name };
    const modal = this.$('#friend-delete-modal');
    const msg = this.$('#friend-delete-msg');
    if (msg) msg.textContent = ADMIN_COPY.friends.deleteConfirm(name);
    if (modal) modal.open = true;
  }

  template() {
    if (this.#mounted) return null;
    this.#mounted = true;
    const c = ADMIN_COPY.friends;

    return html`
      <section class="toolbar-row">
        <yukilog-input
          class="ctrl-search"
          id="friend-search"
          placeholder="${c.searchPlaceholder}"
          value="${this.#query}"
        ></yukilog-input>

        <yukilog-segmented
          class="ctrl-filter"
          id="friend-filter"
          value="${this.#filter}"
          memory-key="admin:friends-filter"
        ></yukilog-segmented>

        <div class="ctrl-right">
          <button
            class="reset-icon-btn is-hidden"
            id="friend-reset"
            type="button"
            data-tip="${c.resetFilters}"
            data-tip-pos="bottom"
            aria-label="${c.resetFilters}"
          >
            <yukilog-icon name="close" size="14"></yukilog-icon>
          </button>
          <a
            class="toolbar-public-link"
            href="/friends"
            target="_blank"
            rel="noopener"
          >
            <span>${c.viewPublicPage}</span>
            <yukilog-icon name="arrow-up-right" size="13"></yukilog-icon>
          </a>
          <yukilog-button id="btn-check-all" tone="secondary" pill>
            ${c.checkAll}
          </yukilog-button>
          <yukilog-button tone="ink" pill data-act="new">
            <yukilog-icon name="plus" size="14"></yukilog-icon>
            ${c.newFriend}
          </yukilog-button>
        </div>
      </section>

      <div class="stage-host" id="friends-grid-host"></div>
      <footer class="showcase-foot" id="friends-foot-host"></footer>

      <yukilog-modal id="friend-edit-modal" size="md" title="${c.newFriend}">
        <form id="friend-edit-form" class="form-stack" novalidate>
          <div class="edit-avatar-row" id="edit-avatar-preview"></div>
          <div class="edit-applicant is-hidden" id="edit-applicant"></div>
          <div class="form-pair">
            <yukilog-input label="${c.fieldName}" data-ff="name"></yukilog-input>
            <yukilog-input label="${c.fieldUrl}" type="url" data-ff="url"></yukilog-input>
          </div>
          <yukilog-input label="${c.fieldAvatarUrl}" type="url" data-ff="avatar_url"></yukilog-input>
          <yukilog-input label="${c.fieldDesc}" data-ff="description"></yukilog-input>
          <yukilog-toggle id="friend-visible-toggle" label="${c.fieldVisible}"></yukilog-toggle>
          <yukilog-toggle
            id="friend-special-bond"
            label="${c.fieldSpecialBond}"
            hint="${c.fieldSpecialBondHint}"
          ></yukilog-toggle>
        </form>
        <yukilog-button slot="footer" tone="ghost" pill data-act="close-edit">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" id="btn-save-friend" tone="ink" pill>${COMMON_COPY.actions.save}</yukilog-button>
      </yukilog-modal>

      <yukilog-modal id="friend-reject-modal" size="sm" heading="">
        <div class="form-stack">
          <yukilog-textarea
            id="friend-reject-reason"
            rows="3"
            label="${c.rejectReasonLabel}"
            placeholder="${c.rejectReasonPlaceholder}"
          ></yukilog-textarea>
          <div class="reject-mail-box is-hidden" id="friend-reject-mail-box">
            <div class="edit-applicant" id="friend-reject-email"></div>
            <yukilog-checkbox id="friend-reject-mail" label="${c.rejectSendEmail}" checked></yukilog-checkbox>
          </div>
          <p class="reject-no-email-hint is-hidden" id="friend-reject-no-email">${c.rejectNoEmailHint}</p>
        </div>
        <yukilog-button slot="footer" tone="ghost" pill data-act="cancel-reject">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" id="btn-confirm-reject" tone="danger" pill>${c.rejectConfirm}</yukilog-button>
      </yukilog-modal>

      <yukilog-modal id="friend-delete-modal" size="sm" title="${c.deleteTitle}">
        <p class="delete-msg" id="friend-delete-msg"></p>
        <yukilog-button slot="footer" tone="ghost" data-act="cancel-delete">${COMMON_COPY.actions.cancel}</yukilog-button>
        <yukilog-button slot="footer" tone="danger" data-act="confirm-delete">${COMMON_COPY.actions.delete}</yukilog-button>
      </yukilog-modal>

      <yukilog-media-picker images-only title="${c.pickAvatar}"></yukilog-media-picker>
    `;
  }

  onRendered() {
    this.#syncControls();

    let fitReady = false;
    this.#pageFit = observePageFit(
      this.$('#friends-grid-host'),
      {
        getColumns: () => (window.innerWidth > 960 ? 2 : 1),
        rowHeight: 168,
        rowGap: 14,
        footReserve: 80,
        minRows: 2,
        min: 4,
        max: 24,
        fallback: 8,
        signal: this.signal,
      },
      (nextSize) => {
        if (nextSize === this.#pageSize) return;
        if (fitReady) {
          const anchor = (this.#page - 1) * this.#pageSize;
          this.#pageSize = nextSize;
          this.#page = Math.floor(anchor / nextSize) + 1;
          this.#syncHash();
          this.#renderContent(0, false);
        } else {
          this.#pageSize = nextSize;
        }
      },
    );
    this.#pageFit.measure();
    fitReady = true;
    this.#renderContent(0, true);

    this.$('#friend-search')?.addEventListener(
      'input',
      (e) => {
        this.#query = e.detail?.value ?? '';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, false);
      },
      { signal: this.signal },
    );

    this.$('#friend-filter')?.addEventListener(
      'change',
      (e) => {
        this.#filter = e.detail?.value || 'all';
        this.#page = 1;
        this.#syncHash();
        this.#renderContent(0, true);
      },
      { signal: this.signal },
    );

    this.$('#friend-reset')?.addEventListener('click', () => this.#resetFilters(), { signal: this.signal });
    this.$('#btn-check-all')?.addEventListener('click', () => void this.#checkAllFiltered(), { signal: this.signal });
    this.$('[data-act="new"]')?.addEventListener('click', () => this.#openEditModal(null), { signal: this.signal });

    // 编辑弹窗事件
    const editModal = this.$('#friend-edit-modal');
    const editForm = this.$('#friend-edit-form');
    editModal?.addEventListener('close', () => { this.#editing = null; }, { signal: this.signal });
    this.$('[data-act="close-edit"]')?.addEventListener(
      'click',
      () => {
        this.#editing = null;
        if (editModal) editModal.open = false;
      },
      { signal: this.signal },
    );
    editForm?.addEventListener(
      'submit',
      (e) => {
        e.preventDefault();
        void this.#saveEdit();
      },
      { signal: this.signal },
    );
    this.$('#btn-save-friend')?.addEventListener(
      'click',
      () => {
        if (editForm) editForm.requestSubmit();
        else void this.#saveEdit();
      },
      { signal: this.signal },
    );

    for (const key of ['name', 'url', 'avatar_url', 'description']) {
      this.$(`[data-ff="${key}"]`)?.addEventListener(
        'input',
        (e) => {
          if (!this.#editing) return;
          this.#editing[key] = e.detail?.value ?? '';
          if (key === 'avatar_url' || key === 'name') this.#syncEditAvatarPreview();
        },
        { signal: this.signal },
      );
    }

    this.$('#friend-visible-toggle')?.addEventListener(
      'change',
      (e) => {
        if (this.#editing) this.#editing.is_visible = Boolean(e.detail?.checked);
      },
      { signal: this.signal },
    );

    this.$('#friend-special-bond')?.addEventListener(
      'change',
      (e) => {
        if (this.#editing) this.#editing.is_special_bond = Boolean(e.detail?.checked);
      },
      { signal: this.signal },
    );

    // 拒审弹窗事件
    const rejectModal = this.$('#friend-reject-modal');
    rejectModal?.addEventListener(
      'close',
      () => {
        this.#rejectTarget = null;
        this.#rejectReason = '';
      },
      { signal: this.signal },
    );
    this.$('[data-act="cancel-reject"]')?.addEventListener(
      'click',
      () => {
        this.#rejectTarget = null;
        this.#rejectReason = '';
        if (rejectModal) rejectModal.open = false;
      },
      { signal: this.signal },
    );
    this.$('#friend-reject-reason')?.addEventListener(
      'input',
      (e) => {
        this.#rejectReason = e.detail?.value ?? '';
      },
      { signal: this.signal },
    );
    this.$('#friend-reject-mail')?.addEventListener(
      'change',
      (e) => {
        this.#rejectSendEmail = Boolean(e.detail?.checked);
      },
      { signal: this.signal },
    );
    this.$('#btn-confirm-reject')?.addEventListener('click', () => void this.#confirmReject(), { signal: this.signal });

    const picker = this.$('yukilog-media-picker');
    picker?.addEventListener(
      'pick',
      (e) => {
        if (!this.#editing) return;
        this.#editing.avatar_media_id = e.detail?.media?.id || null;
        this.#syncEditAvatarPreview();
      },
      { signal: this.signal },
    );

    // 删除弹窗事件
    const delModal = this.$('#friend-delete-modal');
    delModal?.addEventListener('close', () => { this.#pendingDelete = null; }, { signal: this.signal });
    this.$('[data-act="cancel-delete"]')?.addEventListener(
      'click',
      () => {
        this.#pendingDelete = null;
        if (delModal) delModal.open = false;
      },
      { signal: this.signal },
    );
    this.$('[data-act="confirm-delete"]')?.addEventListener(
      'click',
      () => {
        const target = this.#pendingDelete;
        this.#pendingDelete = null;
        if (delModal) delModal.open = false;
        if (!target) return;
        void adminStore.runQuiet(async () => {
          await adminApi.deleteFriend(target.id);
          adminStore.removeFriend(target.id);
        }, COMMON_COPY.status.deleted);
      },
      { signal: this.signal },
    );
  }
}

defineElement('yukilog-admin-friends', YukilogAdminFriends);
