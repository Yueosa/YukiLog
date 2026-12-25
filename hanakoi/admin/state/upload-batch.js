/**
 * 管理端并发批量上传调度器：
 * - 固定 3 路并发流水线（一边传输后续文件字节，一边让后端消化前序文件的变体与去重，压榨带宽同时不压垮 2 vCPU）；
 * - 实时汇总全部文件的精确字节进度、滑动窗口上传速率与「传输中 / 服务端处理中」阶段；
 * - 批处理全程持有 adminStore 本地写锁，避免服务端 SSE 回声抢跑引发全量列表重拉风暴，并在收尾时单次静默刷新概览。
 */

import { adminApi } from '../api/client.js';
import { adminStore } from './store.js';

export const DEFAULT_UPLOAD_CONCURRENCY = 3;

const SPEED_WINDOW_MS = 1600;
const PROGRESS_EMIT_INTERVAL_MS = 60;

/**
 * 并发上传一批本地媒体文件。
 * @param {File[]} rawFiles
 * @param {{
 *   concurrency?: number,
 *   signal?: AbortSignal,
 *   onProgress?: (snapshot: {
 *     done: number,
 *     failed: number,
 *     total: number,
 *     loadedBytes: number,
 *     totalBytes: number,
 *     percent: number,
 *     bytesPerSec: number,
 *     processing: boolean,
 *     activeNames: string[],
 *   }) => void,
 *   onItemDone?: (res: any, file: File, index: number) => void,
 *   onItemError?: (error: Error, file: File, index: number) => void,
 * }} [options]
 */
export async function uploadMediaBatch(rawFiles, options = {}) {
  const files = [...(rawFiles || [])];
  const {
    concurrency = DEFAULT_UPLOAD_CONCURRENCY,
    signal,
    onProgress,
    onItemDone,
    onItemError,
  } = options;

  if (!files.length) {
    return {
      total: 0,
      succeeded: 0,
      failed: 0,
      aborted: false,
      errors: [],
    };
  }

  const total = files.length;
  const fileSizes = files.map((f) => Math.max(1, Number(f.size) || 1));
  const totalBytes = fileSizes.reduce((acc, n) => acc + n, 0);
  const loadedPerFile = new Array(total).fill(0);
  const phases = new Array(total).fill('queued'); // queued | uploading | processing | done | failed | aborted

  let cursor = 0;
  let succeeded = 0;
  let failed = 0;
  let aborted = false;
  const errors = [];

  const startedAt = performance.now();
  const samples = [{ t: startedAt, bytes: 0 }];
  let lastEmitAt = 0;

  const computeSnapshot = () => {
    let loadedBytes = 0;
    let activeUploading = 0;
    let activeProcessing = 0;
    let queuedCount = 0;
    const activeNames = [];

    for (let i = 0; i < total; i += 1) {
      loadedBytes += loadedPerFile[i];
      const p = phases[i];
      if (p === 'uploading') {
        activeUploading += 1;
        activeNames.push(files[i].name);
      } else if (p === 'processing') {
        activeProcessing += 1;
        activeNames.push(files[i].name);
      } else if (p === 'queued') {
        queuedCount += 1;
      }
    }

    const now = performance.now();
    samples.push({ t: now, bytes: loadedBytes });
    while (samples.length > 2 && now - samples[0].t > SPEED_WINDOW_MS) {
      samples.shift();
    }

    let bytesPerSec = 0;
    if (samples.length >= 2) {
      const dt = now - samples[0].t;
      const dBytes = samples[samples.length - 1].bytes - samples[0].bytes;
      if (dt >= 220 && dBytes > 0) {
        bytesPerSec = (dBytes * 1000) / dt;
      }
    }

    const settled = succeeded + failed;
    const allUploaded = loadedBytes >= totalBytes;
    const processing =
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
      percent = Math.min(99, Math.round((loadedBytes / totalBytes) * 100));
    }

    return {
      done: succeeded,
      failed,
      total,
      loadedBytes: Math.min(loadedBytes, totalBytes),
      totalBytes,
      percent,
      bytesPerSec: processing ? 0 : bytesPerSec,
      processing,
      activeNames,
    };
  };

  const emitProgress = (force = false) => {
    if (!onProgress) return;
    const now = performance.now();
    if (!force && now - lastEmitAt < PROGRESS_EMIT_INTERVAL_MS) return;
    lastEmitAt = now;
    onProgress(computeSnapshot());
  };

  const releaseLock = adminStore.holdLocalMutation('media');
  emitProgress(true);

  const runWorker = async () => {
    while (true) {
      if (signal?.aborted) {
        aborted = true;
        return;
      }
      const idx = cursor++;
      if (idx >= total) return;

      const file = files[idx];
      const expectedSize = fileSizes[idx];
      phases[idx] = 'uploading';
      emitProgress(true);

      try {
        const res = await adminApi.uploadMedia(file, {
          signal,
          onProgress: ({ loaded, total: evtTotal, phase }) => {
            if (evtTotal > 0) {
              const scaled = Math.min(expectedSize, Math.round((loaded / evtTotal) * expectedSize));
              if (scaled > loadedPerFile[idx]) loadedPerFile[idx] = scaled;
            }
            const nextPhase = phase === 'processing' ? 'processing' : 'uploading';
            const phaseChanged = phases[idx] !== nextPhase;
            phases[idx] = nextPhase;
            emitProgress(phaseChanged);
          },
        });
        loadedPerFile[idx] = expectedSize;
        phases[idx] = 'done';
        succeeded += 1;
        onItemDone?.(res, file, idx);
        emitProgress(true);
      } catch (error) {
        if (error?.name === 'AbortError' || signal?.aborted) {
          aborted = true;
          phases[idx] = 'aborted';
          return;
        }
        loadedPerFile[idx] = expectedSize;
        phases[idx] = 'failed';
        failed += 1;
        errors.push({ file, error });
        onItemError?.(error, file, idx);
        emitProgress(true);
      }
    }
  };

  try {
    const workerCount = Math.max(1, Math.min(concurrency, total));
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    releaseLock();
    if (succeeded > 0) {
      void adminStore.refreshOverviewQuiet();
    }
  }

  return {
    total,
    succeeded,
    failed,
    aborted,
    errors,
  };
}
