/** 写作诊断：元数据按导入器支持的子集检查；正文结构以服务端解析产物为准。 */
export function checkFrontMatter(source) {
  const lines = String(source || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const issues = [];
  const add = (code, line, detail = '', severity = 'error') => issues.push({ code, line, detail, severity });
  if (lines[0].trim() !== '---') {
    add('matterMissing', 1, '', 'warn');
    return issues;
  }
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
  if (end < 0) {
    add('matterUnclosed', 1);
    return issues;
  }
  const supported = new Set(['title', 'slug', 'summary', 'category', 'series', 'tags']);
  const seen = new Set();
  let tagsList = false;
  let populated = false;
  const checkValue = (value, line) => {
    if ((value.startsWith('"') || value.startsWith("'"))
      && (value.length < 2 || !value.endsWith(value[0]))) add('matterQuote', line);
  };
  for (let i = 1; i < end; i += 1) {
    const text = lines[i].trim();
    if (!text || text.startsWith('#')) continue;
    if (tagsList && /^-\s/.test(text)) {
      const value = text.slice(1).trim();
      checkValue(value, i + 1);
      populated ||= Boolean(value);
      continue;
    }
    tagsList = false;
    const field = /^([^:]+):(.*)$/.exec(text);
    if (!field) {
      add('matterField', i + 1);
      continue;
    }
    const key = field[1].trim().toLowerCase();
    const value = field[2].trim();
    if (seen.has(key)) add('matterDuplicate', i + 1, key);
    seen.add(key);
    if (!supported.has(key)) {
      add('matterUnknown', i + 1, key, 'warn');
      continue;
    }
    checkValue(value, i + 1);
    if (key === 'tags') {
      tagsList = !value;
      if (value.startsWith('[')) {
        if (!value.endsWith(']')) add('matterTags', i + 1);
        else for (const item of value.slice(1, -1).split(',')) checkValue(item.trim(), i + 1);
      }
    }
    populated ||= Boolean(value && value !== '[]' && value !== '""' && value !== "''");
  }
  if (!populated) add('matterEmpty', 1, '', 'warn');
  return issues;
}

/** DOMParser 只解析经过后端消毒的 HTML，不将诊断 DOM 挂入页面。行号是块起始行。 */
export function checkRenderedArticle(source, rendered) {
  const lines = String(source || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const parser = new DOMParser();
  const roots = [parser.parseFromString(rendered.html, 'text/html')];
  const sourceLine = (el) => Number(el.closest('[data-lm-source-start]')?.getAttribute('data-lm-source-start')) || 1;
  const noteOrigins = new Map();
  const collectNoteOrigins = (root) => {
    for (const ref of root.querySelectorAll('.lm-noteref a[href^="#"]')) {
      noteOrigins.set(ref.getAttribute('href').slice(1), sourceLine(ref));
    }
  };
  collectNoteOrigins(roots[0]);
  for (const note of rendered.notes || []) {
    const root = parser.parseFromString(note.html, 'text/html');
    // 旁注是行内片段，问题定位到正文中引用它的段落；子旁注沿用该位置。
    root.body.setAttribute('data-lm-source-start', String(noteOrigins.get(note.anchor) || 1));
    collectNoteOrigins(root);
    roots.push(root);
  }
  const issues = [];
  const add = (code, line, detail = '', severity = 'warn') => issues.push({ code, line, detail, severity });
  const ids = new Set(['comments', ...(rendered.notes || []).map((note) => note.anchor)]);
  const found = new Map();
  for (const root of roots) {
    for (const el of root.querySelectorAll('[id]')) {
      if (found.has(el.id) || ids.has(el.id)) add('anchorDuplicate', sourceLine(el), el.id, 'error');
      found.set(el.id, el);
    }
  }
  for (const id of found.keys()) ids.add(id);
  for (const root of roots) {
    for (const heading of root.querySelectorAll('h2[id]')) {
      const line = sourceLine(heading);
      if (!(lines[line - 1] || '').trimEnd().endsWith(`{#${heading.id}}`)) {
        add('headingAnchor', line, heading.textContent);
      }
    }
    for (const link of root.querySelectorAll('a[href^="#"]')) {
      let target = link.getAttribute('href').slice(1);
      if (!target) continue;
      try { target = decodeURIComponent(target); } catch { /* 字面值无法匹配时提示 */ }
      if (!ids.has(target)) add('linkMissing', sourceLine(link), target);
    }
    for (const pre of root.querySelectorAll('pre[data-lm-source-start]')) {
      const start = sourceLine(pre);
      const end = Number(pre.getAttribute('data-lm-source-end'));
      // 由真实解析器确定代码块范围，避免把代码示例中的围栏、标题或链接当成正文。
      if ((lines[start - 1] || '').trimStart().startsWith('```')
        && (end <= start || (lines[end - 1] || '').trim() !== '```')) add('codeUnclosed', start);
    }
  }
  return issues.sort((a, b) => a.line - b.line);
}
