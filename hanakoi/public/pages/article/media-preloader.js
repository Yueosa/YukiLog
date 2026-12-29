/**
 * 文章正文媒体预加载与视频卡顿侦测控制器。
 * - 支持 4 档预载策略：auto（交由浏览器按需加载）、25% / 50%（同源 HEAD 探测大小后按精准 HTTP Range 206 暖缓存）、full（全量拉取并在未开播时静默挂本地 blob: URL 零缓冲秒播）；
 * - 从低档位上调至高档位时仅增量续拉未覆盖区间，绝不重复下载；
 * - 切回 auto 或离开文章页立即中止在途请求并回收所有 ObjectURL；
 * - 捕获阶段监听正文 <video> 的 waiting / stalled（自动排除拖动进度条与起播冷启动），触发单次轻提示。
 */

const RATIO_BY_LEVEL = Object.freeze({
  auto: 0,
  25: 0.25,
  50: 0.5,
  full: 1,
});

const STUTTER_PLAY_GRACE_MS = 1000;
const STUTTER_SEEK_GRACE_MS = 800;
const STUTTER_HOLD_MS = 1200;
const STUTTER_WINDOW_MS = 15000;
const PROGRESS_THROTTLE_MS = 120;

export function formatMediaBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${Math.max(0, Math.round(n))} B`;
}

function resolveMediaSource(el) {
  const raw = el.dataset.ykOrigSrc || el.getAttribute('src') || el.querySelector('source[src]')?.getAttribute('src') || '';
  if (!raw || raw.startsWith('blob:') || raw.startsWith('data:')) return null;
  try {
    const parsed = new URL(raw, window.location.origin);
    return {
      raw,
      url: parsed.href,
      sameOrigin: parsed.origin === window.location.origin,
    };
  } catch {
    return null;
  }
}

function parseContentRangeTotal(header) {
  if (!header) return null;
  const match = header.match(/\/(\d+)\s*$/);
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

async function probeMediaSize(url, signal) {
  try {
    const head = await fetch(url, { method: 'HEAD', signal, cache: 'default' });
    if (head.ok) {
      const len = Number(head.headers.get('content-length'));
      const acceptRanges = (head.headers.get('accept-ranges') || '').toLowerCase();
      if (Number.isFinite(len) && len > 0) {
        return {
          totalBytes: len,
          supportsRange: acceptRanges !== 'none',
          contentType: head.headers.get('content-type') || '',
        };
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // HEAD 被网关剥离 Content-Length 时，退化为 1 字节 Range 探测
  try {
    const res = await fetch(url, {
      headers: { Range: 'bytes=0-0' },
      signal,
      cache: 'default',
    });
    if (res.status === 206) {
      const total = parseContentRangeTotal(res.headers.get('content-range'));
      await res.body?.cancel?.().catch(() => {});
      if (total) {
        return {
          totalBytes: total,
          supportsRange: true,
          contentType: res.headers.get('content-type') || '',
        };
      }
    } else if (res.ok) {
      const len = Number(res.headers.get('content-length'));
      await res.body?.cancel?.().catch(() => {});
      if (Number.isFinite(len) && len > 0) {
        return {
          totalBytes: len,
          supportsRange: false,
          contentType: res.headers.get('content-type') || '',
        };
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  return { totalBytes: null, supportsRange: false, contentType: '' };
}

export class ArticleMediaPreloader {
  #onStateChange;
  #onVideoStutter;

  #proseRoot = null;
  #attachAbort = null;
  #jobAbort = null;
  #level = 'auto';

  #images = [];
  #mediaEntries = [];
  #entryByUrl = new Map();
  #videoTrackers = new Map();
  #stutterEmitted = false;
  #lastEmitAt = 0;

  constructor({ onStateChange, onVideoStutter } = {}) {
    this.#onStateChange = onStateChange;
    this.#onVideoStutter = onVideoStutter;
  }

  attach(proseRoot, initialLevel = 'auto') {
    this.detach();
    if (!proseRoot) return;
    this.#proseRoot = proseRoot;
    this.#attachAbort = new AbortController();
    this.#stutterEmitted = false;

    this.#images = [...proseRoot.querySelectorAll('img[src]')];
    const mediaEls = [...proseRoot.querySelectorAll('video, audio')];

    for (const el of mediaEls) {
      if (!el.dataset.ykOrigPreload) {
        el.dataset.ykOrigPreload = el.getAttribute('preload') ?? 'metadata';
      }
      const srcInfo = resolveMediaSource(el);
      if (!srcInfo) continue;
      if (!el.dataset.ykOrigSrc) {
        el.dataset.ykOrigSrc = srcInfo.raw;
      }
      let entry = this.#entryByUrl.get(srcInfo.url);
      if (!entry) {
        entry = {
          url: srcInfo.url,
          origSrc: srcInfo.raw,
          sameOrigin: srcInfo.sameOrigin,
          kind: el.tagName.toLowerCase(),
          elements: new Set(),
          totalBytes: null,
          supportsRange: true,
          contentType: '',
          fetchedEnd: 0,
          inFlightBytes: 0,
          fullFetched: false,
          blobUrl: null,
        };
        this.#entryByUrl.set(srcInfo.url, entry);
        this.#mediaEntries.push(entry);
      }
      entry.elements.add(el);
    }

    if (proseRoot.querySelector('video')) {
      this.#bindVideoStutterMonitor(proseRoot, this.#attachAbort.signal);
    }

    this.applyLevel(initialLevel, { userTriggered: false });
  }

  detach() {
    this.#jobAbort?.abort();
    this.#jobAbort = null;
    this.#attachAbort?.abort();
    this.#attachAbort = null;
    for (const tracker of this.#videoTrackers.values()) {
      clearTimeout(tracker.waitTimer);
    }
    this.#videoTrackers.clear();
    for (const entry of this.#mediaEntries) {
      if (entry.blobUrl) {
        URL.revokeObjectURL(entry.blobUrl);
        entry.blobUrl = null;
      }
    }
    this.#mediaEntries = [];
    this.#entryByUrl.clear();
    this.#images = [];
    this.#proseRoot = null;
    this.#stutterEmitted = false;
  }

  applyLevel(level, { userTriggered = true } = {}) {
    const normalized = level in RATIO_BY_LEVEL ? level : 'auto';
    this.#level = normalized;
    this.#jobAbort?.abort();
    this.#jobAbort = null;

    if (!this.#proseRoot) {
      this.#emitState({ status: 'auto' });
      return;
    }

    if (normalized === 'auto') {
      for (const entry of this.#mediaEntries) {
        entry.inFlightBytes = 0;
        for (const el of entry.elements) {
          if (!el.isConnected) continue;
          el.preload = el.dataset.ykOrigPreload || 'none';
        }
      }
      this.#emitState({ status: 'auto' });
      return;
    }

    // 仅在页面自动恢复偏好时尊重系统省流量模式；用户手动拖滑块时立即响应
    if (!userTriggered && navigator.connection?.saveData) {
      this.#emitState({ status: 'save-data' });
      return;
    }

    // 非自动档位：先把正文所有图片切为 eager 并轻柔触发预解码
    for (const img of this.#images) {
      if (!img.isConnected) continue;
      if (img.loading === 'lazy') img.loading = 'eager';
      if (typeof img.decode === 'function' && !img.complete) {
        img.decode().catch(() => {});
      }
    }

    // 全部音视频切为 preload="auto"（外链音视频亦受益）
    for (const entry of this.#mediaEntries) {
      for (const el of entry.elements) {
        if (!el.isConnected) continue;
        el.preload = 'auto';
      }
    }

    const sameOriginEntries = this.#mediaEntries.filter((e) => e.sameOrigin);
    if (!sameOriginEntries.length) {
      this.#emitState({
        status: this.#images.length > 0 ? 'images-only' : 'no-media',
      });
      return;
    }

    const abort = new AbortController();
    this.#jobAbort = abort;
    void this.#runPreloadJob(normalized, sameOriginEntries, abort.signal);
  }

  async #runPreloadJob(level, entries, signal) {
    const ratio = RATIO_BY_LEVEL[level] ?? 0;
    if (ratio <= 0) return;

    const needsProbe = entries.some((e) => e.totalBytes === null);
    if (needsProbe) {
      this.#emitState({ status: 'probing' });
      for (const entry of entries) {
        if (signal.aborted) return;
        if (entry.totalBytes !== null) continue;
        try {
          const info = await probeMediaSize(entry.url, signal);
          entry.totalBytes = info.totalBytes;
          entry.supportsRange = info.supportsRange;
          entry.contentType = info.contentType;
        } catch {
          if (signal.aborted) return;
        }
      }
    }

    if (signal.aborted) return;

    const knownEntries = entries.filter((e) => Number.isFinite(e.totalBytes) && e.totalBytes > 0);
    if (!knownEntries.length) {
      this.#emitState({
        status: this.#images.length > 0 ? 'images-only' : 'done',
        loadedBytes: 0,
        targetBytes: 0,
        pct: 100,
      });
      return;
    }

    this.#emitProgress(knownEntries, ratio, false, true);

    for (const entry of knownEntries) {
      if (signal.aborted) return;
      const targetBytes =
        ratio >= 1 ? entry.totalBytes : Math.max(1, Math.floor(entry.totalBytes * ratio));

      if (ratio >= 1) {
        if (entry.fullFetched) {
          this.#bindBlobIfIdle(entry);
          continue;
        }
        try {
          await this.#fetchFullEntry(entry, knownEntries, ratio, signal);
        } catch {
          if (signal.aborted) return;
          entry.inFlightBytes = 0;
        }
        continue;
      }

      if (entry.fetchedEnd >= targetBytes || entry.fullFetched) {
        continue;
      }
      if (!entry.supportsRange) {
        continue;
      }

      const startByte = entry.fetchedEnd;
      const endByte = targetBytes - 1;
      if (endByte < startByte) continue;

      try {
        await this.#fetchRangeEntry(entry, startByte, endByte, targetBytes, knownEntries, ratio, signal);
      } catch {
        if (signal.aborted) return;
        entry.inFlightBytes = 0;
      }
    }

    if (!signal.aborted) {
      this.#emitProgress(knownEntries, ratio, true, true);
    }
  }

  async #fetchRangeEntry(entry, startByte, endByte, targetBytes, knownEntries, ratio, signal) {
    const res = await fetch(entry.url, {
      headers: { Range: `bytes=${startByte}-${endByte}` },
      signal,
      cache: 'default',
    });
    if (!res.ok && res.status !== 206) return;

    const reader = res.body?.getReader?.();
    if (reader) {
      let received = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          entry.inFlightBytes = received;
          this.#emitProgress(knownEntries, ratio, false, false);
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      await res.arrayBuffer();
    }

    entry.inFlightBytes = 0;
    if (res.status === 200) {
      entry.fetchedEnd = entry.totalBytes;
      entry.fullFetched = true;
    } else {
      entry.fetchedEnd = Math.max(entry.fetchedEnd, targetBytes);
    }
    this.#emitProgress(knownEntries, ratio, false, true);
  }

  async #fetchFullEntry(entry, knownEntries, ratio, signal) {
    const res = await fetch(entry.url, { signal, cache: 'default' });
    if (!res.ok) return;

    const contentType = res.headers.get('content-type') || entry.contentType || (entry.kind === 'audio' ? 'audio/mpeg' : 'video/mp4');
    const chunks = [];
    const reader = res.body?.getReader?.();
    if (reader) {
      let received = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.byteLength;
          entry.inFlightBytes = Math.max(0, received - entry.fetchedEnd);
          this.#emitProgress(knownEntries, ratio, false, false);
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      chunks.push(new Uint8Array(await res.arrayBuffer()));
    }

    entry.inFlightBytes = 0;
    entry.fetchedEnd = entry.totalBytes;
    entry.fullFetched = true;

    if (signal.aborted) return;

    if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl);
    entry.blobUrl = URL.createObjectURL(new Blob(chunks, { type: contentType }));
    this.#bindBlobIfIdle(entry);
    this.#emitProgress(knownEntries, ratio, false, true);
  }

  /** 全量下载完成后，仅在音视频尚未起播时静默切换为本地 blob: URL，绝不打断正在观看的播放进度。 */
  #bindBlobIfIdle(entry) {
    if (!entry.blobUrl) return;
    for (const el of entry.elements) {
      if (!el.isConnected) continue;
      if (el.src === entry.blobUrl) continue;
      if (!el.paused || el.currentTime >= 0.05 || el.seeking) continue;

      const fallbackSrc = entry.origSrc;
      const onError = () => {
        if (!el.isConnected) return;
        if (el.src === entry.blobUrl && fallbackSrc) {
          el.src = fallbackSrc;
          el.load();
        }
      };
      el.addEventListener('error', onError, { once: true, signal: this.#attachAbort?.signal });
      el.src = entry.blobUrl;
    }
  }

  #emitProgress(knownEntries, ratio, done, force) {
    const now = performance.now();
    if (!force && now - this.#lastEmitAt < PROGRESS_THROTTLE_MS) return;
    this.#lastEmitAt = now;

    let targetBytes = 0;
    let loadedBytes = 0;
    for (const entry of knownEntries) {
      const target =
        ratio >= 1 ? entry.totalBytes : Math.max(1, Math.floor(entry.totalBytes * ratio));
      targetBytes += target;
      loadedBytes += Math.min(target, entry.fetchedEnd + entry.inFlightBytes);
    }
    const pct = targetBytes > 0 ? Math.min(100, Math.round((loadedBytes / targetBytes) * 100)) : 0;
    this.#emitState({
      status: done ? 'done' : 'loading',
      ratio,
      loadedBytes,
      targetBytes,
      pct: done ? 100 : pct,
    });
  }

  #emitState(patch) {
    this.#onStateChange?.({
      level: this.#level,
      ratio: RATIO_BY_LEVEL[this.#level] ?? 0,
      imageCount: this.#images.length,
      mediaCount: this.#mediaEntries.length,
      loadedBytes: 0,
      targetBytes: 0,
      pct: 0,
      ...patch,
    });
  }

  #bindVideoStutterMonitor(proseRoot, signal) {
    const getTracker = (video) => {
      let t = this.#videoTrackers.get(video);
      if (!t) {
        t = {
          startedAt: -Infinity,
          seekedAt: -Infinity,
          seeking: false,
          waitTimer: null,
          recentStutters: [],
        };
        this.#videoTrackers.set(video, t);
      }
      return t;
    };

    const triggerStutter = (video) => {
      if (this.#stutterEmitted) return;
      if (this.#level !== 'auto') return;
      this.#stutterEmitted = true;
      this.#onVideoStutter?.({ video });
    };

    const captureOpts = { capture: true, passive: true, signal };

    proseRoot.addEventListener(
      'play',
      (e) => {
        if (e.target?.tagName !== 'VIDEO') return;
        const t = getTracker(e.target);
        t.startedAt = performance.now();
      },
      captureOpts,
    );

    proseRoot.addEventListener(
      'seeking',
      (e) => {
        if (e.target?.tagName !== 'VIDEO') return;
        const t = getTracker(e.target);
        t.seeking = true;
        clearTimeout(t.waitTimer);
        t.waitTimer = null;
      },
      captureOpts,
    );

    proseRoot.addEventListener(
      'seeked',
      (e) => {
        if (e.target?.tagName !== 'VIDEO') return;
        const t = getTracker(e.target);
        t.seeking = false;
        t.seekedAt = performance.now();
      },
      captureOpts,
    );

    const clearPending = (e) => {
      if (e.target?.tagName !== 'VIDEO') return;
      const t = this.#videoTrackers.get(e.target);
      if (!t) return;
      clearTimeout(t.waitTimer);
      t.waitTimer = null;
    };

    proseRoot.addEventListener('playing', clearPending, captureOpts);
    proseRoot.addEventListener('pause', clearPending, captureOpts);
    proseRoot.addEventListener('ended', clearPending, captureOpts);

    const onBufferEvent = (e) => {
      const video = e.target;
      if (video?.tagName !== 'VIDEO') return;
      if (this.#stutterEmitted || this.#level !== 'auto') return;
      if (video.paused || video.ended || video.seeking) return;

      const t = getTracker(video);
      if (t.seeking) return;

      const now = performance.now();
      if (now - t.startedAt < STUTTER_PLAY_GRACE_MS) return;
      if (now - t.seekedAt < STUTTER_SEEK_GRACE_MS) return;

      t.recentStutters = t.recentStutters.filter((ts) => now - ts <= STUTTER_WINDOW_MS);
      t.recentStutters.push(now);
      if (t.recentStutters.length >= 2) {
        clearTimeout(t.waitTimer);
        t.waitTimer = null;
        triggerStutter(video);
        return;
      }

      clearTimeout(t.waitTimer);
      t.waitTimer = setTimeout(() => {
        t.waitTimer = null;
        if (!video.isConnected || video.paused || video.ended || video.seeking || t.seeking) return;
        triggerStutter(video);
      }, STUTTER_HOLD_MS);
    };

    proseRoot.addEventListener('waiting', onBufferEvent, captureOpts);
    proseRoot.addEventListener('stalled', onBufferEvent, captureOpts);
  }
}
