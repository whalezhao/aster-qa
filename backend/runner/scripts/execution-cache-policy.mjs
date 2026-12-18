// 执行缓存安全策略（Midscene 1.18.2 的运行时补丁，不改依赖源码）。
//
// 背景：Midscene 的缓存只按 prompt 文本匹配，不看页面状态：
//   1. plan 缓存保存的是上一次 LLM 生成的完整 yamlWorkflow（可能写死旧数据、固定步骤），
//      跨页面状态直接回放会把本来能成功的步骤弄失败 —— 所以 runner 侧彻底关闭 plan 缓存，
//      只保留 locate 级（元素定位）缓存；
//   2. locate 缓存保存的是点击点的 xpath 列表，命中后不校验元素是否仍然合理。
//      旧 xpath 可能解析到自定义元素/阴影宿主（例如 <wujie-app>）或整块容器，
//      点到错误位置。写入和读取时都把这类 xpath 过滤掉：元素不存在、不可见/没有尺寸、
//      较大（面积超过视口 20%）或标签是自定义元素（带连字符）/ html / body / iframe
//      都当作不可信缓存。

const installedInterfaces = new WeakSet();
const patchedTaskCaches = new WeakSet();

// 占比超过视口 20% 的元素通常是容器/整页，不适合作为点击目标的缓存定位。
export const MAX_CACHEABLE_AREA_RATIO = 0.2;

const UNSAFE_TAGS = new Set(['html', 'body', 'iframe']);

function normalizeTag(info) {
  const raw = info?.attributes?.htmlTagName;
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/^<+/, '').replace(/>+$/, '');
}

export function isUsableCacheElement(info, viewport) {
  if (!info || !info.rect) return false;
  const { width, height } = info.rect;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return false;
  }
  const tag = normalizeTag(info);
  if (!tag || UNSAFE_TAGS.has(tag) || tag.includes('-')) return false;
  if (
    viewport &&
    Number.isFinite(viewport.width) &&
    Number.isFinite(viewport.height) &&
    viewport.width > 0 &&
    viewport.height > 0
  ) {
    const ratio = (width * height) / (viewport.width * viewport.height);
    if (ratio > MAX_CACHEABLE_AREA_RATIO) return false;
  }
  return true;
}

async function readViewport(target) {
  if (typeof target.size === 'function') {
    try {
      const size = await target.size();
      if (size && size.width > 0 && size.height > 0) return size;
    } catch {
      // 继续尝试 evaluateJavaScript
    }
  }
  if (typeof target.evaluateJavaScript === 'function') {
    try {
      const size = await target.evaluateJavaScript(
        '({ width: window.innerWidth, height: window.innerHeight })',
      );
      if (size && size.width > 0 && size.height > 0) return size;
    } catch {
      // 读不到视口就不做面积过滤，仍有标签/尺寸校验兜底
    }
  }
  return null;
}

async function filterUsableXpaths(target, rawXpaths) {
  const xpaths = Array.isArray(rawXpaths)
    ? rawXpaths.filter((item) => typeof item === 'string' && item.trim())
    : [];
  if (!xpaths.length) return [];
  if (typeof target.getElementInfoByXpath !== 'function') return [];
  const viewport = await readViewport(target);
  const kept = [];
  for (const xpath of xpaths) {
    let info;
    try {
      info = await target.getElementInfoByXpath(xpath);
    } catch {
      continue;
    }
    if (isUsableCacheElement(info, viewport)) kept.push(xpath);
  }
  return kept;
}

function disablePlanCache(taskCache) {
  if (!taskCache || typeof taskCache !== 'object') return;
  if (patchedTaskCaches.has(taskCache)) return;
  patchedTaskCaches.add(taskCache);

  if (taskCache.cache && Array.isArray(taskCache.cache.caches)) {
    const kept = taskCache.cache.caches.filter(
      (record) => record?.type !== 'plan',
    );
    taskCache.cache.caches = kept;
    taskCache.cacheOriginalLength = taskCache.isCacheResultUsed ? kept.length : 0;
    taskCache.matchedCacheIndices = new Set();
    taskCache.consumedCacheIndices = new Map();
    taskCache.staleCacheIndices = new Map();
  }

  // 双保险：即使调用方绕过了 cache.caches 的裁剪，也读不到/写不进 plan 记录。
  taskCache.matchPlanCache = () => undefined;
  if (typeof taskCache.updateOrAppendCacheRecord === 'function') {
    const original = taskCache.updateOrAppendCacheRecord.bind(taskCache);
    taskCache.updateOrAppendCacheRecord = (newRecord, cachedRecord) => {
      if (newRecord?.type === 'plan') return;
      // 过滤后没有可用 xpath 时不要把空定位写回缓存。
      if (
        newRecord?.type === 'locate' &&
        Array.isArray(newRecord.cache?.xpaths) &&
        newRecord.cache.xpaths.length === 0
      ) {
        return;
      }
      return original(newRecord, cachedRecord);
    };
  }
}

function wrapInterface(target) {
  if (!target || typeof target !== 'object') return;
  if (installedInterfaces.has(target)) return;
  installedInterfaces.add(target);

  if (typeof target.cacheFeatureForPoint === 'function') {
    const original = target.cacheFeatureForPoint;
    target.cacheFeatureForPoint = async function cacheFeatureForPoint(center, options) {
      const feature = await original.call(this, center, options);
      const usable = await filterUsableXpaths(this, feature?.xpaths);
      if (!usable.length) return { ...(feature || {}), xpaths: [] };
      return { ...feature, xpaths: usable };
    };
  }

  if (typeof target.rectMatchesCacheFeature === 'function') {
    const original = target.rectMatchesCacheFeature;
    target.rectMatchesCacheFeature = async function rectMatchesCacheFeature(feature) {
      const xpaths = Array.isArray(feature?.xpaths) ? feature.xpaths : [];
      const usable = await filterUsableXpaths(this, xpaths);
      if (!usable.length) {
        throw new Error(
          `No usable cached xpath found (tried ${xpaths.length} xpath(s))`,
        );
      }
      return original.call(this, { ...feature, xpaths: usable });
    };
  }
}

export function installExecutionCachePolicy(agent) {
  if (!agent) return agent;
  disablePlanCache(agent.taskCache);
  wrapInterface(agent.interface);
  return agent;
}
