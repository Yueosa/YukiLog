/** 统一 HTTP API 客户端：自动注入 CSRF 令牌、解析后端错误结构、处理 429 重试。 */

import { COMMON_COPY } from '../copy/common.js';

export class ApiError extends Error {
  constructor(status, code, message, payload = null) {
    super(message || COMMON_COPY.status.unknownError);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'unknown_error';
    this.payload = payload;
  }
}

function readCookie(name) {
  for (const entry of document.cookie.split(';')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    if (trimmed.slice(0, eq) === name) {
      return decodeURIComponent(trimmed.slice(eq + 1));
    }
  }
  return '';
}

function csrfToken() {
  return readCookie('__Host-yukilog_csrf') || readCookie('yukilog_csrf');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 发起同源 JSON / FormData API 请求。
 * @param {string} path
 * @param {{ method?: string, body?: unknown, headers?: Record<string, string>, retry429?: boolean, signal?: AbortSignal }} [options]
 */
export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, headers = {}, retry429 = method === 'GET', signal } = options;
  const reqHeaders = new Headers(headers);
  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

  if (isMutating) {
    const csrf = csrfToken();
    if (csrf) reqHeaders.set('x-csrf-token', csrf);
  }

  let fetchBody;
  if (body instanceof FormData) {
    fetchBody = body;
  } else if (body !== undefined) {
    reqHeaders.set('content-type', 'application/json');
    fetchBody = JSON.stringify(body);
  }

  const exec = () =>
    fetch(path, {
      method,
      headers: reqHeaders,
      body: fetchBody,
      credentials: 'same-origin',
      signal,
    });

  let response;
  try {
    response = await exec();
    if (response.status === 429 && retry429) {
      await sleep(900);
      response = await exec();
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(0, 'network_error', COMMON_COPY.status.networkError);
  }

  if (response.status === 204) return null;

  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const payload = isJson ? await response.json().catch(() => null) : await response.text().catch(() => '');

  if (!response.ok) {
    const code = payload && typeof payload === 'object' ? payload.code : `http_${response.status}`;
    const message =
      (payload && typeof payload === 'object' && payload.message) ||
      (typeof payload === 'string' && payload.trim()) ||
      COMMON_COPY.status.unknownError;
    throw new ApiError(response.status, code, message, payload);
  }

  return payload;
}

/**
 * 发起带实时上传字节进度的 FormData 请求（通过 XMLHttpRequest 暴露 upload.onprogress）。
 * @param {string} path
 * @param {FormData} formData
 * @param {{
 *   method?: string,
 *   headers?: Record<string, string>,
 *   onProgress?: (info: { loaded: number, total: number, percent: number, phase: 'uploading' | 'processing' }) => void,
 *   signal?: AbortSignal,
 * }} [options]
 */
export function apiUpload(path, formData, options = {}) {
  const { method = 'POST', headers = {}, onProgress, signal } = options;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    let settled = false;
    let lastTotal = 0;

    const cleanup = () => {
      signal?.removeEventListener('abort', handleAbort);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const handleAbort = () => {
      xhr.abort();
      fail(new DOMException('The operation was aborted.', 'AbortError'));
    };

    signal?.addEventListener('abort', handleAbort, { once: true });

    xhr.open(method, path, true);

    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
    if (isMutating) {
      const csrf = csrfToken();
      if (csrf) xhr.setRequestHeader('x-csrf-token', csrf);
    }
    for (const [k, v] of Object.entries(headers)) {
      if (v !== undefined && v !== null) xhr.setRequestHeader(k, String(v));
    }

    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      lastTotal = event.total;
      const loaded = Math.min(event.loaded, event.total);
      const percent = Math.min(100, Math.round((loaded / event.total) * 100));
      onProgress?.({
        loaded,
        total: event.total,
        percent,
        phase: loaded >= event.total ? 'processing' : 'uploading',
      });
    });

    xhr.upload.addEventListener('load', () => {
      onProgress?.({
        loaded: lastTotal,
        total: lastTotal,
        percent: 100,
        phase: 'processing',
      });
    });

    xhr.addEventListener('load', () => {
      if (xhr.status === 204) {
        succeed(null);
        return;
      }
      const contentType = xhr.getResponseHeader('content-type') || '';
      const isJson = contentType.includes('application/json');
      let payload = xhr.responseText || '';
      if (isJson) {
        try {
          payload = JSON.parse(payload);
        } catch {
          payload = null;
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        succeed(payload);
        return;
      }
      const code = payload && typeof payload === 'object' ? payload.code : `http_${xhr.status}`;
      const message =
        (payload && typeof payload === 'object' && payload.message) ||
        (typeof payload === 'string' && payload.trim()) ||
        COMMON_COPY.status.unknownError;
      fail(new ApiError(xhr.status, code, message, payload));
    });

    xhr.addEventListener('error', () => {
      fail(new ApiError(0, 'network_error', COMMON_COPY.status.networkError));
    });

    xhr.addEventListener('timeout', () => {
      fail(new ApiError(0, 'network_error', COMMON_COPY.status.networkError));
    });

    xhr.addEventListener('abort', () => {
      fail(new DOMException('The operation was aborted.', 'AbortError'));
    });

    xhr.send(formData);
  });
}
