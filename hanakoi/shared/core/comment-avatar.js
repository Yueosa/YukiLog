/**
 * 评论头像前端多级候选解析、访客身份记忆与公开站当前访客身份探针（零外部依赖）。
 * - `resolveCommentAvatarCandidates` 镜像后端 `service/interactions.rs::comment_avatar_urls` 规则，
 *   供评论框实时名片预览与待审核本地回显复用；
 * - `loadVisitorIdentity` / `saveVisitorIdentity` 使用 localStorage 温和记住访客昵称、邮箱与网站；
 * - `getPublicViewer` 缓存 `/api/public/viewer` 结果，自动识别已登录站长并回填公开身份。
 */

const VISITOR_IDENTITY_KEY = 'yukilog:comment-identity';
const QQ_EMAIL_RE = /^[1-9]\d{4,10}@qq\.com$/;

const GITHUB_RESERVED = new Set([
  'about',
  'apps',
  'collections',
  'contact',
  'customer-stories',
  'enterprise',
  'events',
  'explore',
  'features',
  'issues',
  'join',
  'login',
  'marketplace',
  'new',
  'notifications',
  'orgs',
  'pricing',
  'pulls',
  'search',
  'security',
  'settings',
  'signup',
  'sponsors',
  'team',
  'topics',
  'trending',
]);

let cachedViewerPromise = null;

function pushUnique(list, candidate) {
  const clean = String(candidate || '').trim();
  if (clean && !list.includes(clean)) {
    list.push(clean);
  }
}

function isValidGithubUsername(value) {
  if (!value || value.length > 39) return false;
  if (value.startsWith('-') || value.endsWith('-') || value.includes('--')) return false;
  return /^[a-z0-9-]+$/i.test(value);
}

function extractGithubUsername(url) {
  const host = (url.hostname || '').toLowerCase();
  if (host.endsWith('.github.io')) {
    const sub = host.slice(0, -'.github.io'.length);
    if (sub && !sub.includes('.') && sub !== 'www' && sub !== 'pages' && isValidGithubUsername(sub)) {
      return sub;
    }
    return '';
  }
  if (host === 'github.com' || host === 'www.github.com') {
    const seg = url.pathname.replace(/^\/+/, '').split('/')[0] || '';
    if (seg && isValidGithubUsername(seg) && !GITHUB_RESERVED.has(seg.toLowerCase())) {
      return seg;
    }
  }
  return '';
}

function parseHttpWebsite(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  try {
    const url = new URL(clean);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname) {
      return url;
    }
  } catch {
    return null;
  }
  return null;
}

function isEmailCandidate(value) {
  if (value.length < 3 || value.length > 254 || /\s/.test(value)) return false;
  const at = value.indexOf('@');
  return at > 0 && at < value.length - 1;
}

async function sha256Hex(text) {
  if (typeof crypto === 'undefined' || !crypto?.subtle?.digest || typeof TextEncoder === 'undefined') {
    return '';
  }
  try {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

/**
 * 解析评论头像多级候选 URL 链（按优先级去重保序）：
 * 1. 站长头像（isOwner && ownerAvatarUrl）
 * 2. 纯数字 QQ 邮箱 → QQ 头像 CDN
 * 3. 含 `@` 邮箱 → SHA-256 依次尝试 Cravatar → WeAvatar → Gravatar（d=404）
 * 4. GitHub Pages / GitHub 主页 → GitHub 头像
 * 5. 个人站点 origin favicon（.ico / .png / .svg）
 */
export async function resolveCommentAvatarCandidates({
  email = '',
  website = '',
  isOwner = false,
  ownerAvatarUrl = '',
} = {}) {
  const urls = [];

  if (isOwner && ownerAvatarUrl) {
    pushUnique(urls, ownerAvatarUrl);
  }

  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (normalizedEmail && isEmailCandidate(normalizedEmail)) {
    if (QQ_EMAIL_RE.test(normalizedEmail)) {
      const qq = normalizedEmail.slice(0, normalizedEmail.indexOf('@'));
      pushUnique(urls, `https://q1.qlogo.cn/g?b=qq&nk=${qq}&s=100`);
    }
    const hash = await sha256Hex(normalizedEmail);
    if (hash) {
      pushUnique(urls, `https://cravatar.com/avatar/${hash}?d=404&s=128`);
      pushUnique(urls, `https://weavatar.com/avatar/${hash}?d=404&s=128`);
      pushUnique(urls, `https://gravatar.com/avatar/${hash}?d=404&s=128`);
    }
  }

  const siteUrl = parseHttpWebsite(website);
  if (siteUrl) {
    const ghUser = extractGithubUsername(siteUrl);
    if (ghUser) {
      pushUnique(urls, `https://github.com/${encodeURIComponent(ghUser)}.png?size=96`);
    }
    pushUnique(urls, `${siteUrl.origin}/favicon.ico`);
    pushUnique(urls, `${siteUrl.origin}/favicon.png`);
    pushUnique(urls, `${siteUrl.origin}/favicon.svg`);
  }

  return urls;
}

/** 读取访客本地记住的评论身份（隐私模式或损坏数据时安全返回空字段）。 */
export function loadVisitorIdentity() {
  const empty = { display_name: '', email: '', website: '' };
  try {
    const raw = window.localStorage?.getItem(VISITOR_IDENTITY_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      display_name: String(parsed.display_name || '').trim(),
      email: String(parsed.email || '').trim(),
      website: String(parsed.website || '').trim(),
    };
  } catch {
    return empty;
  }
}

/** 将访客非敏感评论身份持久化至 localStorage，便于下次免重填。 */
export function saveVisitorIdentity({ display_name = '', email = '', website = '' } = {}) {
  try {
    const payload = {
      display_name: String(display_name || '').trim(),
      email: String(email || '').trim(),
      website: String(website || '').trim(),
    };
    window.localStorage?.setItem(VISITOR_IDENTITY_KEY, JSON.stringify(payload));
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

/** 查询并记忆当前公开站访问者身份（未登录或请求异常一律降级为普通访客）。 */
export function getPublicViewer(publicApi) {
  if (!cachedViewerPromise) {
    const fallback = {
      isOwner: false,
      displayName: '',
      email: '',
      website: '',
      avatarUrl: '',
    };
    cachedViewerPromise = Promise.resolve()
      .then(() => (typeof publicApi?.viewer === 'function' ? publicApi.viewer() : null))
      .then((res) => {
        if (!res || typeof res !== 'object') return fallback;
        return {
          isOwner: Boolean(res.isOwner),
          displayName: String(res.displayName || '').trim(),
          email: String(res.email || '').trim(),
          website: String(res.website || '').trim(),
          avatarUrl: String(res.avatarUrl || '').trim(),
        };
      })
      .catch(() => fallback);
  }
  return cachedViewerPromise;
}
