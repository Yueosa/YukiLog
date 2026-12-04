/** 安全 HTML 模板与转义工具（零框架依赖）。 */

const RAW_SYMBOL = Symbol('yukilog.rawHtml');

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** 显式标记受信任的 HTML 字符串（仅限服务端已消毒正文或本模块构造的片段）。 */
export function rawHtml(markup) {
  return { [RAW_SYMBOL]: String(markup ?? '') };
}

function renderPart(value) {
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(renderPart).join('');
  if (typeof value === 'object' && RAW_SYMBOL in value) return value[RAW_SYMBOL];
  return escapeHtml(value);
}

/** 自动防 XSS 转义的标签模板，返回可嵌套组合的 RawHtml 片段。 */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) {
    out += renderPart(values[i]) + strings[i + 1];
  }
  return rawHtml(out);
}

/** 把 html`` 结果渲染到目标容器（ShadowRoot 或 Element）。 */
export function renderInto(container, template) {
  container.innerHTML = renderPart(template);
}
