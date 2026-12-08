/**
 * LianMarkup Front Matter 本地实时解析与差异比对工具（与后端 `backend/src/domain/front_matter.rs` 规则 1:1 对齐）。
 *
 * - 支持标量字段：`title` / `slug` / `summary` / `category` / `series`（无引号、单/双引号）
 * - 支持标签列表：`tags: [a, b]`、YAML 多行 `- a` 列表或单值
 * - 策略：仅自动创建缺失的「标签」；缺失的「分类 / 系列」明确标为未匹配，不自动创建；导入时原样保留正文顶部 `---` 块。
 */

function unquote(raw) {
  const trimmed = String(raw || '').trim();
  if (
    trimmed.length >= 2
    && ((trimmed.startsWith('"') && trimmed.endsWith('"'))
      || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function pushUnique(list, value) {
  if (!value) return;
  const lower = value.toLowerCase();
  if (!list.some((item) => item.toLowerCase() === lower)) {
    list.push(value);
  }
}

/**
 * 从 LianMarkup 源码顶部提取 Front Matter；无有效闭合 `--- ... ---` 块或无受支持字段时返回 null。
 * @param {string} source
 */
export function parseFrontMatter(source) {
  const cleanedSource = String(source || '').replace(/^\uFEFF/, '');
  const lines = cleanedSource.split('\n');
  if (!lines.length || lines[0].replace(/\r$/, '').trim() !== '---') {
    return null;
  }

  const block = [];
  let closed = false;
  for (let i = 1; i < lines.length; i += 1) {
    const cleaned = lines[i].replace(/\r$/, '');
    if (cleaned.trim() === '---') {
      closed = true;
      break;
    }
    block.push(cleaned);
  }
  if (!closed) return null;

  const matter = {
    title: null,
    slug: null,
    summary: null,
    category: null,
    series: null,
    tags: [],
  };

  let inTagsList = false;
  for (const raw of block) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (inTagsList) {
      if (trimmed.startsWith('-')) {
        pushUnique(matter.tags, unquote(trimmed.slice(1)));
        continue;
      }
      inTagsList = false;
    }

    const colonIdx = raw.indexOf(':');
    if (colonIdx === -1) continue;
    const key = raw.slice(0, colonIdx).trim().toLowerCase();
    const value = raw.slice(colonIdx + 1).trim();

    switch (key) {
      case 'title':
        matter.title = unquote(value) || null;
        break;
      case 'slug':
        matter.slug = unquote(value) || null;
        break;
      case 'summary':
        matter.summary = unquote(value) || null;
        break;
      case 'category':
        matter.category = unquote(value) || null;
        break;
      case 'series':
        matter.series = unquote(value) || null;
        break;
      case 'tags':
        if (!value) {
          inTagsList = true;
        } else if (value.startsWith('[') && value.endsWith(']')) {
          for (const part of value.slice(1, -1).split(',')) {
            pushUnique(matter.tags, unquote(part));
          }
        } else {
          pushUnique(matter.tags, unquote(value));
        }
        break;
      default:
        break;
    }
  }

  const hasAny =
    Boolean(matter.title)
    || Boolean(matter.slug)
    || Boolean(matter.summary)
    || Boolean(matter.category)
    || Boolean(matter.series)
    || matter.tags.length > 0;
  return hasAny ? matter : null;
}

/** 计算 Front Matter 内容指纹，用于在用户点「忽略」后保持静默直到顶部元数据文本发生变化。 */
export function frontMatterFingerprint(fm) {
  if (!fm) return '';
  return JSON.stringify([
    fm.title || '',
    fm.slug || '',
    fm.summary || '',
    fm.category || '',
    fm.series || '',
    Array.isArray(fm.tags) ? fm.tags : [],
  ]);
}

function findNamedEntity(list, rawName) {
  const needle = String(rawName || '').trim().toLowerCase();
  if (!needle) return null;
  return (
    list.find(
      (item) =>
        String(item.name || '').trim().toLowerCase() === needle
        || String(item.slug || '').trim().toLowerCase() === needle,
    ) || null
  );
}

/**
 * 将解析后的 Front Matter 与当前草稿表单、现有分类/系列/标签库逐项比对，生成差异导入计划。
 * @param {ReturnType<typeof parseFrontMatter>} fm
 * @param {object} draft
 * @param {{ categories: Array<any>, series: Array<any>, tags: Array<any> }} catalog
 */
export function computeFrontMatterPlan(fm, draft, catalog) {
  if (!fm) {
    return {
      items: [],
      actionableCount: 0,
      newTagCount: 0,
      unmatchedCount: 0,
      hasAnything: false,
    };
  }

  const categories = catalog.categories || [];
  const seriesList = catalog.series || [];
  const tags = catalog.tags || [];
  const items = [];

  const pushScalar = (key, currentRaw, nextRaw) => {
    const nextVal = String(nextRaw || '').trim();
    if (!nextVal) return;
    const curVal = String(currentRaw || '').trim();
    if (curVal === nextVal) return;
    items.push({
      key,
      kind: 'scalar',
      actionable: true,
      checked: true,
      isOverwrite: Boolean(curVal),
      currentText: curVal,
      nextText: nextVal,
      value: nextVal,
    });
  };

  pushScalar('title', draft.title, fm.title);
  pushScalar('slug', draft.slug, fm.slug);
  pushScalar('summary', draft.summary, fm.summary);

  if (fm.category) {
    const matched = findNamedEntity(categories, fm.category);
    if (matched) {
      if (matched.id !== draft.category_id) {
        const curCat = categories.find((c) => c.id === draft.category_id);
        items.push({
          key: 'category',
          kind: 'category',
          actionable: true,
          checked: true,
          isOverwrite: Boolean(curCat),
          currentText: curCat?.name || '',
          nextText: matched.name,
          value: matched.id,
        });
      }
    } else {
      items.push({
        key: 'category',
        kind: 'category',
        actionable: false,
        checked: false,
        unmatchedRaw: fm.category,
      });
    }
  }

  if (fm.series) {
    const matched = findNamedEntity(seriesList, fm.series);
    if (matched) {
      if (matched.id !== draft.series_id) {
        const curSer = seriesList.find((s) => s.id === draft.series_id);
        items.push({
          key: 'series',
          kind: 'series',
          actionable: true,
          checked: true,
          isOverwrite: Boolean(curSer),
          currentText: curSer?.name || '',
          nextText: matched.name,
          value: matched.id,
        });
      }
    } else {
      items.push({
        key: 'series',
        kind: 'series',
        actionable: false,
        checked: false,
        unmatchedRaw: fm.series,
      });
    }
  }

  if (Array.isArray(fm.tags) && fm.tags.length) {
    const existingIds = new Set(draft.tag_ids || []);
    const matchedNewTags = [];
    const missingTagNames = [];
    for (const rawTag of fm.tags) {
      const hit = findNamedEntity(tags, rawTag);
      if (hit) {
        if (!existingIds.has(hit.id) && !matchedNewTags.some((t) => t.id === hit.id)) {
          matchedNewTags.push(hit);
        }
      } else {
        pushUnique(missingTagNames, rawTag);
      }
    }
    if (matchedNewTags.length > 0 || missingTagNames.length > 0) {
      items.push({
        key: 'tags',
        kind: 'tags',
        actionable: true,
        checked: true,
        matchedNewTags,
        missingTagNames,
      });
    }
  }

  const actionableCount = items.filter((item) => item.actionable).length;
  const unmatchedCount = items.filter((item) => !item.actionable).length;
  const tagItem = items.find((item) => item.key === 'tags');
  const newTagCount = tagItem ? tagItem.missingTagNames.length : 0;

  return {
    items,
    actionableCount,
    newTagCount,
    unmatchedCount,
    hasAnything: actionableCount > 0 || unmatchedCount > 0,
  };
}
