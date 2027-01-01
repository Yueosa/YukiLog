/**
 * 文章编辑工作台：正文粘贴/拖拽媒体实时上传进度占位与媒体库插图控制器（media-upload.js）。
 * - 支持剪贴板粘贴与拖入文件即时插入 `// uploading:... (xx%)` 进度占位并原地替换最终 LianMarkup 媒体语法；
 * - 统一管理封面选择器与正文插入媒体选择器事件绑定。
 */

import { ADMIN_COPY } from '../../../shared/copy/admin.js';
import { toast } from '../../../shared/ui/toast.js';
import { adminApi } from '../../api/client.js';
import { adminStore } from '../../state/store.js';
import { classifyMediaList } from '../../state/media-usage.js';
import { normalizePastedMediaFile } from '../../state/upload-batch.js';

export function stripUploadMeta(res) {
  const { duplicated: _d, similar_media: _s, ...media } = res || {};
  return media;
}

export function formatMediaLy(item) {
  const url = item?.url || (item?.storage_key ? `/media/${item.storage_key}` : '');
  if (!url) return '';
  const alt =
    String(item?.original_name || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[\[\]]/g, '')
      .trim() || ADMIN_COPY.media.defaultAlt;
  const mime = String(item?.media_type || '').toLowerCase();
  if (mime.startsWith('video/')) return `![${alt}](${url}){type=video}`;
  if (mime.startsWith('audio/')) return `![${alt}](${url}){type=audio}`;
  return `![${alt}](${url})`;
}

function sanitizePlaceholderName(name) {
  return (
    String(name || 'media')
      .replace(/[\r\n]+/g, ' ')
      .replace(/--+/g, '_')
      .trim() || 'media'
  );
}

export function createArticleMediaController({
  root,
  getYukiEditor,
  getDraft,
  getSessionEpoch,
  isConnected,
  getCurrentMediaContext,
  onCoverChanged,
  onBodyMediaChanged,
}) {
  let uploadTokenSeq = 0;

  async function uploadFilesForPicker(files, onProgress) {
    const release = adminStore.holdLocalMutation('media');
    const uploaded = [];
    let done = 0;
    try {
      for (const file of files) {
        const res = await adminApi.uploadMedia(file);
        const media = stripUploadMeta(res);
        adminStore.addMedia(media, { skipOverview: true });
        uploaded.push(media);
        done += 1;
        onProgress?.(done, files.length);
      }
      if (uploaded.length) void adminStore.refreshOverviewQuiet();
      return uploaded;
    } finally {
      release();
    }
  }

  async function uploadInlineMediaFiles(files, { fromPaste = false } = {}) {
    const editor = getYukiEditor();
    if (!editor || !files.length) return;
    const c = ADMIN_COPY.articles;
    const epoch = getSessionEpoch();
    const draft = getDraft();
    const pastePrefix = draft.slug || draft.title || 'article';

    const formatUploadingPlaceholder = (token, safeName, detail = '') =>
      detail ? `// uploading:${token}:${safeName} (${detail})\n` : `// uploading:${token}:${safeName}\n`;

    const jobs = files.map((rawFile, idx) => {
      const file = fromPaste ? normalizePastedMediaFile(rawFile, pastePrefix, idx) : rawFile;
      const token = `${++uploadTokenSeq}-${Math.random().toString(36).slice(2, 6)}`;
      const safeName = sanitizePlaceholderName(file.name);
      const placeholder = formatUploadingPlaceholder(token, safeName, '0%');
      return { file, token, safeName, placeholder, lastPct: -1, lastStage: '', lastEmitAt: 0 };
    });

    editor.insertAtCursor(jobs.map((j) => j.placeholder).join(''));
    toast.info(
      c.uploadingInline(
        jobs.length > 1 ? `${jobs[0].file.name} (+${jobs.length - 1})` : jobs[0].file.name,
      ),
    );

    const release = adminStore.holdLocalMutation('media');
    let okCount = 0;
    try {
      for (const job of jobs) {
        try {
          const res = await adminApi.uploadMedia(job.file, {
            onProgress: ({ percent, phase }) => {
              if (!isConnected() || epoch !== getSessionEpoch()) return;
              const now = performance.now();
              const cleanPct = Math.max(0, Math.min(100, Math.round(percent || 0)));
              const isProc = phase === 'processing' || cleanPct >= 100;
              const nextStage = isProc ? 'processing' : 'uploading';
              const stageChanged = nextStage !== job.lastStage;
              if (!stageChanged && (cleanPct - job.lastPct < 4 || now - job.lastEmitAt < 120)) {
                return;
              }
              job.lastPct = cleanPct;
              job.lastStage = nextStage;
              job.lastEmitAt = now;
              const detail = isProc ? c.uploadingInlineStageProcessing : `${cleanPct}%`;
              const nextPlaceholder = formatUploadingPlaceholder(job.token, job.safeName, detail);
              if (
                nextPlaceholder !== job.placeholder &&
                editor.replaceFirst(job.placeholder, nextPlaceholder)
              ) {
                job.placeholder = nextPlaceholder;
              }
            },
          });
          const media = stripUploadMeta(res);
          const snippet = formatMediaLy(media);
          if (isConnected() && epoch === getSessionEpoch()) {
            const replacement = snippet ? `${snippet}\n` : '';
            const replaced = editor.replaceFirst(job.placeholder, replacement);
            if (!replaced && replacement) {
              editor.insertAtCursor(replacement);
            }
            onBodyMediaChanged?.();
          }
          adminStore.addMedia(media, { skipOverview: true });
          okCount += 1;
        } catch {
          if (isConnected() && epoch === getSessionEpoch()) {
            editor.replaceFirst(job.placeholder, '');
          }
          toast.error(c.uploadInlineFailed);
        }
      }
      if (okCount > 0) {
        void adminStore.refreshOverviewQuiet();
        toast.success(c.uploadedInlineToast(okCount));
      }
    } finally {
      release();
    }
  }

  function bindPickers(signal) {
    const opts = { signal };

    root.$('#cover-media-picker')?.addEventListener(
      'pick',
      (e) => {
        getDraft().cover_media_id = e.detail?.media?.id || null;
        onCoverChanged?.();
      },
      opts,
    );

    const inlinePicker = root.$('#inline-media-picker');
    if (inlinePicker) {
      inlinePicker.uploadHandler = (files, onProgress) => uploadFilesForPicker(files, onProgress);
      inlinePicker.addEventListener(
        'pick',
        (e) => {
          const list =
            Array.isArray(e.detail?.mediaList) && e.detail.mediaList.length
              ? e.detail.mediaList
              : e.detail?.media
                ? [e.detail.media]
                : [];
          const snippet = list.map(formatMediaLy).filter(Boolean).join('\n\n');
          if (!snippet) return;
          getYukiEditor()?.insertAtCursor?.(snippet);
          onBodyMediaChanged?.();
          getYukiEditor()?.focus?.();
        },
        opts,
      );
    }

    const openInlinePicker = () => {
      if (!inlinePicker) return;
      inlinePicker.media = classifyMediaList(adminStore.media, adminStore, getCurrentMediaContext());
      inlinePicker.setSelected([]);
      inlinePicker.open = true;
    };
    root.$('#insert-media-btn')?.addEventListener('click', openInlinePicker, opts);
    root.$('#normal-insert-media-btn')?.addEventListener('click', openInlinePicker, opts);
  }

  return {
    uploadInlineMediaFiles,
    bindPickers,
  };
}
