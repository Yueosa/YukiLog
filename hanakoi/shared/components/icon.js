/** <yukilog-icon name="github" size="18">：加载并缓存静态 SVG 资源，完整继承 currentColor。 */

import { YukilogElement, defineElement } from '../core/element.js';

const ICON_BASE = '/static/shared/assets/icons';
const svgCache = new Map();

const SOCIAL_RULES = Object.freeze([
  { icon: 'github', keywords: ['github'] },
  { icon: 'qq', keywords: ['qq'] },
  { icon: 'bilibili', keywords: ['bili', '视频', 'b站'] },
  { icon: 'x', keywords: ['twitter'], exact: ['x'] },
  { icon: 'music', keywords: ['music', '音乐', '网易云'] },
  { icon: 'mail', keywords: ['mail', '邮箱', 'gmail'] },
  { icon: 'rss', keywords: ['rss', 'feed'] },
]);

/** 根据社交链接标签声明式解析静态图标名（替代硬编码 SVG 分支）。 */
export function resolveSocialIcon(label) {
  const normalized = String(label ?? '').trim().toLowerCase();
  for (const rule of SOCIAL_RULES) {
    if (rule.exact?.includes(normalized)) return rule.icon;
    if (rule.keywords?.some((kw) => normalized.includes(kw))) return rule.icon;
  }
  return 'globe';
}

async function loadSvg(name) {
  const safe = String(name ?? '').replace(/[^a-z0-9-]/gi, '');
  if (!safe) return '';
  if (!svgCache.has(safe)) {
    const promise = fetch(`${ICON_BASE}/${safe}.svg`)
      .then((res) => (res.ok ? res.text() : ''))
      .catch(() => '');
    svgCache.set(safe, promise);
  }
  return svgCache.get(safe);
}

const STYLES = `
:host {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--yk-icon-size, 18px);
  height: var(--yk-icon-size, 18px);
  line-height: 0;
  flex: none;
  vertical-align: middle;
}
svg {
  width: 100%;
  height: 100%;
  display: block;
}
`;

export class YukilogIcon extends YukilogElement {
  static styles = [STYLES];
  static observedAttributes = ['name', 'size'];

  #reqId = 0;

  onRendered() {
    const size = this.getAttribute('size');
    if (size) {
      this.style.setProperty('--yk-icon-size', /^\d+$/.test(size) ? `${size}px` : size);
    }
    const name = this.getAttribute('name') || '';
    const req = ++this.#reqId;
    void loadSvg(name).then((svg) => {
      if (req !== this.#reqId || !this.isConnected) return;
      this.root.innerHTML = svg;
    });
  }

  template() {
    return null;
  }
}

defineElement('yukilog-icon', YukilogIcon);
