/**
 * 管理端并发批量上传调度器（支持上传中动态追加 + 断网自动等待恢复 + 瞬时故障退避重试 + 失败文件一键手动重试）：
 * - 固定 3 路并发流水线（一边传输后续文件字节，一边让后端消化前序文件的变体与去重，压榨带宽同时不压垮 2 vCPU）；
 * - 允许在传输/服务端处理/重试/等待联网期间随时 enqueue 追加新文件，动态扩容总进度与并发 Worker；
 * - 识别瞬时网络错误与 408/429/5xx，断网时自动挂起等待 window online 事件后无感续传，在线瞬时故障自动指数退避重试；
 * - 失败项保留原始 File 引用，支持一键 retryFailed() 手动续传或断网重连后自动恢复，且全程持有 adminStore 本地写锁。
 */

import { adminApi } from '../api/client.js';
import { adminStore } from './store.js';

export const DEFAULT_UPLOAD_CONCURRENCY = 3;
export const DEFAULT_MAX_AUTO_RETRIES = 2;

const GENERIC_PASTE_STEMS = new Set([
  '',
  'image',
  'img',
  'blob',
  'file',
  'paste',
  'clipboard',
  'screenshot',
  'untitled',
  'picture',
]);

const MIME_TO_EXT = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
});

function sanitizeFilePrefix(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);
}

/**
 * 为剪贴板粘贴产生的泛名文件（如 image.png / blob）自动生成「上下文前缀-日期时间」文件名；
 * 保留真实有意义的文件名不动。
 */
export function normalizePastedMediaFile(file, prefix = 'paste', seq = 0) {
  if (!file || typeof File === 'undefined') return file;
  const rawName = String(file.name || '').trim();
  const dotIdx = rawName.lastIndexOf('.');
  const rawStem = (dotIdx > 0 ? rawName.slice(0, dotIdx) : rawName).trim().toLowerCase();
  const rawExt = dotIdx > 0 ? rawName.slice(dotIdx + 1).trim().toLowerCase() : '';

  if (!GENERIC_PASTE_STEMS.has(rawStem)) return file;

  const ext = rawExt || MIME_TO_EXT[String(file.type || '').toLowerCase()] || 'png';
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const cleanPrefix = sanitizeFilePrefix(prefix) || 'paste';
  const suffix = seq > 0 ? `-${seq + 1}` : '';
  const nextName = `${cleanPrefix}-${stamp}${suffix}.${ext}`;

  try {
    return new File([file], nextName, {
      type: file.type || undefined,
      lastModified: file.lastModified || Date.now(),
    });
  } catch {
    return file;
  }
}

const RETRY_BACKOFF_MS = [1200, 3000];
const MAX_OFFLINE_WAITS = 3;
const ONLINE_STABILIZE_MS = 600;
const ONLINE_POLL_MS = 3000;
const SPEED_WINDOW_MS = 1600;
const PROGRESS_EMIT_INTERVAL_MS = 60;

/** 判断上传错误是否属于瞬时网络/服务抖动（适合自动重试与断网恢复；4xx 业务拒绝如 413/415 不自动重试）。 */
export function isRetryableUploadError(error) {
  if (!error || error.name === 'AbortError') return false;
  const status = Number(error.status);
  if (!Number.isFinite(status) || status === 0 || error.code === 'network_error') return true;
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function createAbortError() {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function isBrowserOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function sleepAbortable(ms, signal) {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function waitForOnline(signal) {
  if (signal?.aborted) return Promise.reject(createAbortError());
  if (!isBrowserOffline()) return Promise.resolve();

  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer = 0;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      window.removeEventListener('online', onOnline);
      signal?.removeEventListener('abort', onAbort);
    };

    const done = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onOnline = () => {
      if (!isBrowserOffline()) done();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };

    window.addEventListener('online', onOnline);
    signal?.addEventListener('abort', onAbort, { once: true });
    // 兜底轮询，防止个别浏览器或代理环境下 online 事件漏触发
    pollTimer = setInterval(() => {
      if (!isBrowserOffline()) done();
    }, ONLINE_POLL_MS);
  }).then(() => sleepAbortable(ONLINE_STABILIZE_MS, signal));
}

/**
 * 创建持久化可追加的媒体上传队列控制器。
 * @param {{
 *   concurrency?: number,
 *   maxAutoRetries?: number,
 *   onProgress?: (snapshot: {
 *     active: boolean,
 *     done: number,
 *     failed: number,
 *     total: number,
 *     queued: number,
 *     loadedBytes: number,
 *     totalBytes: number,
 *     percent: number,
 *     bytesPerSec: number,
 *     processing: boolean,
 *     retrying: boolean,
 *     retryInfo: { name: string, attempt: number, max: number } | null,
 *     offlineWaiting: boolean,
 *     activeNames: string[],
 *     failedCount: number,
 *     lastFailedName: string,
 *     lastFailedMessage: string,
 *   }) => void,
 *   onItemDone?: (res: any, file: File, index: number) => void,
 *   onItemError?: (error: Error, file: File, index: number) => void,
 *   onSettled?: (summary: {
 *     total: number,
 *     succeeded: number,
 *     failed: number,
 *     aborted: boolean,
 *     errors: Array<{ file: File, error: Error }>,
 *     failedCount: number,
 *   }) => void,
 *   onAutoResume?: (count: number) => void,
 * }} [options]
 */
export function createMediaUploadQueue(options = {}) {
  const concurrency = Math.max(1, Number(options.concurrency) || DEFAULT_UPLOAD_CONCURRENCY);
  const maxAutoRetries = Math.max(0, options.maxAutoRetries ?? DEFAULT_MAX_AUTO_RETRIES);
  const { onProgress, onItemDone, onItemError, onSettled, onAutoResume, filterAutoResume } = options;

  let destroyed = false;
  let activeRun = null;
  let failedItems = []; // Array<{ file: File, error: Error }>
  let onlineResumeTimer = 0;

  const computeSnapshot = () => {
    const failedCount = failedItems.length;
    const firstFailed = failedItems[0] || null;
    const lastFailedName = firstFailed?.file?.name || '';
    const lastFailedMessage = firstFailed?.error?.message || '';

    const run = activeRun;
    if (!run) {
      return {
        active: false,
        done: 0,
        failed: 0,
        total: 0,
        queued: 0,
        loadedBytes: 0,
        totalBytes: 0,
        percent: 0,
        bytesPerSec: 0,
        processing: false,
        retrying: false,
        retryInfo: null,
        offlineWaiting: false,
        activeNames: [],
        failedCount,
        lastFailedName,
        lastFailedMessage,
      };
    }

    const total = run.items.length;
    let totalBytes = 0;
    let loadedBytes = 0;
    let activeUploading = 0;
    let activeProcessing = 0;
    let queuedCount = 0;
    let offlineWaiting = false;
    let retryInfo = null;
    const activeNames = [];

    for (let i = 0; i < total; i += 1) {
      const item = run.items[i];
      totalBytes += item.size;
      loadedBytes += item.loadedBytes;
      if (item.phase === 'uploading') {
        activeUploading += 1;
        activeNames.push(item.file.name);
      } else if (item.phase === 'processing') {
        activeProcessing += 1;
        activeNames.push(item.file.name);
      } else if (item.phase === 'queued') {
        queuedCount += 1;
      } else if (item.phase === 'waiting-online') {
        offlineWaiting = true;
      } else if (item.phase === 'retrying') {
        if (!retryInfo) {
          retryInfo = { name: item.file.name, attempt: item.retries, max: maxAutoRetries };
        }
      }
    }

    const safeTotalBytes = Math.max(1, totalBytes);
    const now = performance.now();
    run.samples.push({ t: now, bytes: run.speedBytes });
    while (run.samples.length > 2 && now - run.samples[0].t > SPEED_WINDOW_MS) {
      run.samples.shift();
    }

    let bytesPerSec = 0;
    if (run.samples.length >= 2) {
      const dt = now - run.samples[0].t;
      const dBytes = run.samples[run.samples.length - 1].bytes - run.samples[0].bytes;
      if (dt >= 220 && dBytes > 0) {
        bytesPerSec = (dBytes * 1000) / dt;
      }
    }

    const retrying = Boolean(retryInfo);
    const settled = run.succeeded + run.failed;
    const allUploaded = loadedBytes >= totalBytes;
    const processing =
      !offlineWaiting &&
      !retrying &&
      settled < total &&
      activeProcessing > 0 &&
      activeUploading === 0 &&
      (queuedCount === 0 || allUploaded);

    let percent;
    if (settled >= total) {
      percent = 100;
    } else if (processing && allUploaded) {
      percent = 100;
    } else {
      percent = Math.min(99, Math.round((loadedBytes / safeTotalBytes) * 100));
    }

    return {
      active: true,
      done: run.succeeded,
      failed: run.failed,
      total,
      queued: queuedCount,
      loadedBytes: Math.min(loadedBytes, totalBytes),
      totalBytes,
      percent,
      bytesPerSec: processing || offlineWaiting || retrying ? 0 : bytesPerSec,
      processing,
      retrying,
      retryInfo,
      offlineWaiting,
      activeNames,
      failedCount,
      lastFailedName,
      lastFailedMessage,
    };
  };

  const emitProgress = (force = false) => {
    if (destroyed || !onProgress) return;
    const now = performance.now();
    if (activeRun) {
      if (!force && now - activeRun.lastEmitAt < PROGRESS_EMIT_INTERVAL_MS) return;
      activeRun.lastEmitAt = now;
    }
    onProgress(computeSnapshot());
  };

  const finishRun = (run) => {
    if (run.finished) return;
    run.finished = true;
    run.releaseLock();
    if (activeRun === run) {
      activeRun = null;
    }
    if (run.succeeded > 0) {
      void adminStore.refreshOverviewQuiet();
    }
    if (destroyed) return;
    emitProgress(true);
    onSettled?.({
      total: run.items.length,
      succeeded: run.succeeded,
      failed: run.failed,
      aborted: run.aborted,
      errors: [...run.errors],
      failedCount: failedItems.length,
    });
  };

  const uploadSingleItem = async (run, item, idx) => {
    const signal = run.controller.signal;

    while (true) {
      if (signal.aborted || run.aborted) {
        item.phase = 'aborted';
        run.aborted = true;
        return;
      }

      if (isBrowserOffline()) {
        item.loadedBytes = 0;
        item.phase = 'waiting-online';
        emitProgress(true);
        try {
          await waitForOnline(signal);
        } catch {
          item.phase = 'aborted';
          run.aborted = true;
          return;
        }
        continue;
      }

      item.phase = 'uploading';
      emitProgress(true);

      try {
        const res = await adminApi.uploadMedia(item.file, {
          signal,
          onProgress: ({ loaded, total: evtTotal, phase }) => {
            if (signal.aborted || run.aborted) return;
            if (evtTotal > 0) {
              const scaled = Math.min(item.size, Math.round((loaded / evtTotal) * item.size));
              if (scaled > item.loadedBytes) {
                run.speedBytes += scaled - item.loadedBytes;
                item.loadedBytes = scaled;
              }
            }
            const nextPhase = phase === 'processing' ? 'processing' : 'uploading';
            const phaseChanged = item.phase !== nextPhase;
            item.phase = nextPhase;
            emitProgress(phaseChanged);
          },
        });

        if (item.size > item.loadedBytes) {
          run.speedBytes += item.size - item.loadedBytes;
        }
        item.loadedBytes = item.size;
        item.phase = 'done';
        run.succeeded += 1;
        if (!destroyed) onItemDone?.(res, item.file, idx);
        emitProgress(true);
        return;
      } catch (error) {
        if (error?.name === 'AbortError' || signal.aborted || run.aborted) {
          item.phase = 'aborted';
          run.aborted = true;
          return;
        }

        // 情况 A：网络断开 → 挂起等待联网事件，不白白消耗退避重试次数
        if (isRetryableUploadError(error) && isBrowserOffline() && item.offlineWaits < MAX_OFFLINE_WAITS) {
          item.offlineWaits += 1;
          item.loadedBytes = 0;
          item.phase = 'waiting-online';
          emitProgress(true);
          try {
            await waitForOnline(signal);
          } catch {
            item.phase = 'aborted';
            run.aborted = true;
            return;
          }
          continue;
        }

        // 情况 B：瞬时网络抖动 / 408 / 429 / 5xx → 指数退避自动重试
        if (isRetryableUploadError(error) && item.retries < maxAutoRetries) {
          item.retries += 1;
          item.loadedBytes = 0;
          item.phase = 'retrying';
          emitProgress(true);
          const baseDelay = RETRY_BACKOFF_MS[Math.min(item.retries - 1, RETRY_BACKOFF_MS.length - 1)] || 2500;
          const delayMs = Number(error?.status) === 429 ? Math.max(baseDelay, 2500) : baseDelay;
          try {
            await sleepAbortable(delayMs, signal);
            if (isBrowserOffline()) {
              item.phase = 'waiting-online';
              emitProgress(true);
              await waitForOnline(signal);
            }
          } catch {
            item.phase = 'aborted';
            run.aborted = true;
            return;
          }
          continue;
        }

        // 情况 C：重试耗尽或不可重试的业务错误 → 保留 File 供用户一键重试
        item.loadedBytes = item.size;
        item.phase = 'failed';
        item.error = error;
        run.failed += 1;
        run.errors.push({ file: item.file, error });
        failedItems.push({ file: item.file, error });
        if (!destroyed) onItemError?.(error, item.file, idx);
        emitProgress(true);
        return;
      }
    }
  };

  const runWorker = async (run) => {
    try {
      while (true) {
        if (run.controller.signal.aborted || run.aborted) {
          run.aborted = true;
          return;
        }
        const idx = run.cursor;
        if (idx >= run.items.length) return;
        run.cursor += 1;
        await uploadSingleItem(run, run.items[idx], idx);
      }
    } finally {
      run.activeWorkers -= 1;
      if (run.activeWorkers <= 0) {
        if (!run.aborted && run.cursor < run.items.length) {
          pumpWorkers(run);
        } else {
          finishRun(run);
        }
      }
    }
  };

  const pumpWorkers = (run) => {
    if (!run || run.aborted || run.finished) return;
    while (run.activeWorkers < concurrency && run.cursor < run.items.length) {
      run.activeWorkers += 1;
      void runWorker(run);
    }
  };

  const enqueue = (rawFiles) => {
    if (destroyed) return { added: 0, appended: false };
    const files = [...(rawFiles || [])].filter(Boolean);
    if (!files.length) return { added: 0, appended: false };

    const entries = files.map((file) => ({
      file,
      size: Math.max(1, Number(file.size) || 1),
      loadedBytes: 0,
      phase: 'queued',
      retries: 0,
      offlineWaits: 0,
      error: null,
    }));

    const appended = Boolean(activeRun && !activeRun.aborted && !activeRun.finished);
    if (appended) {
      activeRun.items.push(...entries);
      emitProgress(true);
      pumpWorkers(activeRun);
      return { added: entries.length, appended: true };
    }

    activeRun = {
      items: entries,
      cursor: 0,
      activeWorkers: 0,
      succeeded: 0,
      failed: 0,
      aborted: false,
      finished: false,
      errors: [],
      controller: new AbortController(),
      releaseLock: adminStore.holdLocalMutation('media'),
      speedBytes: 0,
      samples: [{ t: performance.now(), bytes: 0 }],
      lastEmitAt: 0,
    };

    emitProgress(true);
    pumpWorkers(activeRun);
    return { added: entries.length, appended: false };
  };

  const retryFailed = (maxCount = Infinity) => {
    if (destroyed || !failedItems.length) return { added: 0, appended: false };
    const limit = Math.max(0, Math.min(failedItems.length, maxCount));
    if (limit === 0) return { added: 0, appended: false };
    const picked = failedItems.slice(0, limit).map((entry) => entry.file);
    failedItems = failedItems.slice(limit);
    return enqueue(picked);
  };

  const clearFailed = () => {
    if (!failedItems.length) return;
    failedItems = [];
    emitProgress(true);
  };

  const abort = () => {
    const run = activeRun;
    if (!run || run.aborted) return;
    run.aborted = true;
    for (let i = run.cursor; i < run.items.length; i += 1) {
      run.items[i].phase = 'aborted';
    }
    // 立即脱离当前活动队列，确保用户取消后可立刻重新拖入新一轮文件
    activeRun = null;
    run.controller.abort();
    if (run.activeWorkers <= 0) {
      finishRun(run);
    }
  };

  // 若队列闲置时存在因网络故障失败的文件，浏览器恢复联网时自动重传
  const handleWindowOnline = () => {
    if (destroyed || activeRun) return;
    const retryable = failedItems.filter((entry) => isRetryableUploadError(entry.error));
    if (!retryable.length) return;
    if (onlineResumeTimer) clearTimeout(onlineResumeTimer);
    onlineResumeTimer = setTimeout(() => {
      onlineResumeTimer = 0;
      if (destroyed || activeRun || isBrowserOffline()) return;
      const toRetry = [];
      const remaining = [];
      for (const entry of failedItems) {
        if (isRetryableUploadError(entry.error)) toRetry.push(entry.file);
        else remaining.push(entry);
      }
      const filtered = typeof filterAutoResume === 'function' ? filterAutoResume(toRetry) : toRetry;
      if (!filtered?.length) {
        failedItems = remaining;
        emitProgress(true);
        return;
      }
      failedItems = remaining;
      onAutoResume?.(filtered.length);
      enqueue(filtered);
    }, ONLINE_STABILIZE_MS);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleWindowOnline);
  }

  const getPendingCount = () => {
    if (!activeRun) return 0;
    let count = 0;
    for (const item of activeRun.items) {
      if (
        item.phase === 'queued' ||
        item.phase === 'uploading' ||
        item.phase === 'processing' ||
        item.phase === 'retrying' ||
        item.phase === 'waiting-online'
      ) {
        count += 1;
      }
    }
    return count;
  };

  const destroy = () => {
    destroyed = true;
    if (onlineResumeTimer) {
      clearTimeout(onlineResumeTimer);
      onlineResumeTimer = 0;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleWindowOnline);
    }
    failedItems = [];
    const run = activeRun;
    activeRun = null;
    if (run && !run.finished) {
      run.aborted = true;
      run.controller.abort();
      if (run.activeWorkers <= 0) run.releaseLock();
    }
  };

  return {
    enqueue,
    retryFailed,
    clearFailed,
    abort,
    destroy,
    isActive: () => Boolean(activeRun),
    getPendingCount,
    getFailedCount: () => failedItems.length,
    getSnapshot: computeSnapshot,
  };
}

/**
 * 一次性并发上传一批本地媒体文件（兼容旧调用方，内部复用统一重试与断网恢复引擎）。
 */
export function uploadMediaBatch(rawFiles, options = {}) {
  const files = [...(rawFiles || [])].filter(Boolean);
  if (!files.length) {
    return Promise.resolve({
      total: 0,
      succeeded: 0,
      failed: 0,
      aborted: false,
      errors: [],
    });
  }

  return new Promise((resolve) => {
    const queue = createMediaUploadQueue({
      concurrency: options.concurrency,
      maxAutoRetries: options.maxAutoRetries,
      onProgress: options.onProgress,
      onItemDone: options.onItemDone,
      onItemError: options.onItemError,
      onSettled: (summary) => {
        options.signal?.removeEventListener('abort', onAbort);
        queue.destroy();
        resolve(summary);
      },
    });

    const onAbort = () => queue.abort();
    if (options.signal?.aborted) {
      queue.destroy();
      resolve({ total: files.length, succeeded: 0, failed: 0, aborted: true, errors: [] });
      return;
    }
    options.signal?.addEventListener('abort', onAbort, { once: true });
    queue.enqueue(files);
  });
}
