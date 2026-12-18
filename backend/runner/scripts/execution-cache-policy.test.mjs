import test from 'node:test';
import assert from 'node:assert/strict';

import {
  installExecutionCachePolicy,
  isUsableCacheElement,
} from './execution-cache-policy.mjs';

function makeTaskCache() {
  const calls = [];
  const taskCache = {
    isCacheResultUsed: true,
    cache: {
      caches: [
        { type: 'plan', prompt: '打开菜单', yamlWorkflow: 'tasks: []' },
        { type: 'locate', prompt: '三点图标', cache: { xpaths: ['//good'] } },
      ],
    },
    cacheOriginalLength: 2,
    matchedCacheIndices: new Set([0]),
    consumedCacheIndices: new Map([['locate:三点图标', [1]]]),
    staleCacheIndices: new Map([['locate:三点图标', [1]]]),
    matchPlanCache() {
      return { cacheUsable: true, cacheContent: this.cache.caches[0] };
    },
    matchLocateCache(prompt) {
      const record = this.cache.caches.find(
        (item) => item.type === 'locate' && item.prompt === prompt,
      );
      return record ? { cacheUsable: true, cacheContent: record } : undefined;
    },
    updateOrAppendCacheRecord(record, cachedRecord) {
      calls.push([record, cachedRecord]);
      if (!cachedRecord) this.cache.caches.push(record);
    },
  };
  return { taskCache, calls };
}

test('install removes existing plan cache records and resets bookkeeping', () => {
  const { taskCache } = makeTaskCache();
  installExecutionCachePolicy({ taskCache });

  assert.deepEqual(
    taskCache.cache.caches.map((item) => item.type),
    ['locate'],
  );
  assert.equal(taskCache.cacheOriginalLength, 1);
  assert.equal(taskCache.matchedCacheIndices.size, 0);
  assert.equal(taskCache.consumedCacheIndices.size, 0);
  assert.equal(taskCache.staleCacheIndices.size, 0);
});

test('plan cache is never read or written after install', () => {
  const { taskCache, calls } = makeTaskCache();
  installExecutionCachePolicy({ taskCache });

  assert.equal(taskCache.matchPlanCache('打开菜单'), undefined);
  const locate = taskCache.matchLocateCache('三点图标');
  assert.equal(locate.cacheContent.cache.xpaths[0], '//good');

  taskCache.updateOrAppendCacheRecord({
    type: 'plan',
    prompt: '新计划',
    yamlWorkflow: 'tasks: []',
  });
  assert.equal(calls.length, 0);
  assert.equal(taskCache.cache.caches.length, 1);

  const locateRecord = {
    type: 'locate',
    prompt: '按钮',
    cache: { xpaths: ['//button'] },
  };
  taskCache.updateOrAppendCacheRecord(locateRecord);
  assert.equal(calls.length, 1);
  assert.equal(taskCache.cache.caches.length, 2);
  assert.equal(taskCache.cache.caches[1], locateRecord);

  taskCache.updateOrAppendCacheRecord({
    type: 'locate',
    prompt: '空定位',
    cache: { xpaths: [] },
  });
  assert.equal(calls.length, 1);
  assert.equal(taskCache.cache.caches.length, 2);
});

test('installing twice does not wrap the interface or task cache again', async () => {
  const { taskCache, calls } = makeTaskCache();
  let featureCalls = 0;
  const iface = {
    async size() {
      return { width: 1440, height: 900 };
    },
    async getElementInfoByXpath() {
      return {
        attributes: { htmlTagName: '<button>' },
        rect: { left: 10, top: 10, width: 80, height: 30 },
      };
    },
    async cacheFeatureForPoint() {
      featureCalls += 1;
      return { xpaths: ['//button'] };
    },
    async rectMatchesCacheFeature(feature) {
      return { left: 1, top: 2, width: 3, height: 4, xpaths: feature.xpaths };
    },
  };
  const agent = { taskCache, interface: iface };
  installExecutionCachePolicy(agent);
  installExecutionCachePolicy(agent);

  const feature = await iface.cacheFeatureForPoint([10, 10]);
  assert.deepEqual(feature.xpaths, ['//button']);
  assert.equal(featureCalls, 1);
  taskCache.updateOrAppendCacheRecord({ type: 'locate', prompt: 'x', cache: {} });
  assert.equal(calls.length, 1);
});

function makeInterface(elements) {
  const seen = [];
  return {
    seen,
    async size() {
      return { width: 1440, height: 900 };
    },
    async getElementInfoByXpath(xpath) {
      seen.push({ type: 'info', xpath });
      const item = elements.get(xpath);
      if (item instanceof Error) throw item;
      return item;
    },
    async cacheFeatureForPoint() {
      seen.push({ type: 'feature' });
      return {
        xpaths: [
          '/html/body/wujie-app[1]',
          '//form/button',
          '//form/button/span',
          '//div/panel',
          '//missing',
          '//throws',
        ],
      };
    },
    async rectMatchesCacheFeature(feature) {
      seen.push({ type: 'rect', feature });
      return { left: 10, top: 20, width: 120, height: 32 };
    },
  };
}

const ELEMENTS = new Map([
  [
    '/html/body/wujie-app[1]',
    {
      attributes: { htmlTagName: '<wujie-app>' },
      rect: { left: 0, top: 0, width: 1024, height: 544 },
    },
  ],
  [
    '//form/button',
    {
      attributes: { htmlTagName: '<button>' },
      rect: { left: 100, top: 100, width: 120, height: 32 },
    },
  ],
  [
    '//form/button/span',
    {
      attributes: { htmlTagName: '<span>' },
      rect: { left: 104, top: 104, width: 80, height: 24 },
    },
  ],
  [
    '//div/panel',
    {
      attributes: { htmlTagName: '<div>' },
      rect: { left: 0, top: 0, width: 1440, height: 900 },
    },
  ],
  ['//missing', null],
  ['//throws', new Error('evaluate failed')],
]);

test('cacheFeatureForPoint drops custom-element, oversized, missing and failing xpaths on write', async () => {
  const iface = makeInterface(ELEMENTS);
  installExecutionCachePolicy({ interface: iface });

  const feature = await iface.cacheFeatureForPoint([100, 110], { deepLocate: true });
  assert.deepEqual(feature.xpaths, ['//form/button']);
  const infoCalls = iface.seen.filter((item) => item.type === 'info');
  // 找到第一个可用 xpath 就停止，不再继续评估后面的候选。
  assert.deepEqual(
    infoCalls.map((item) => item.xpath),
    ['/html/body/wujie-app[1]', '//form/button'],
  );
});

test('cacheFeatureForPoint returns an empty feature when nothing is usable', async () => {
  const iface = makeInterface(
    new Map([
      [
        '/html/body/wujie-app[1]',
        {
          attributes: { htmlTagName: '<wujie-app>' },
          rect: { left: 0, top: 0, width: 1024, height: 544 },
        },
      ],
    ]),
  );
  installExecutionCachePolicy({ interface: iface });

  const feature = await iface.cacheFeatureForPoint([500, 300]);
  assert.deepEqual(feature, {});
});

function makeCachedFeatureTaskCache(feature) {
  return {
    isCacheResultUsed: true,
    cache: { caches: [] },
    matchLocateCache() {
      return { cacheUsable: true, cacheContent: { cache: feature } };
    },
  };
}

test('rectMatchesCacheFeature only passes usable xpaths to the original implementation for cached features', async () => {
  const iface = makeInterface(ELEMENTS);
  const feature = {
    xpaths: ['/html/body/wujie-app[1]', '//form/button', '//missing'],
    extra: 'keep-me',
  };
  const taskCache = makeCachedFeatureTaskCache(feature);
  installExecutionCachePolicy({ taskCache, interface: iface });

  const cacheEntry = taskCache.matchLocateCache('按钮').cacheContent.cache;
  assert.equal(cacheEntry, feature);
  const rect = await iface.rectMatchesCacheFeature(cacheEntry);
  assert.deepEqual(rect, { left: 10, top: 20, width: 120, height: 32 });
  const call = iface.seen.find((item) => item.type === 'rect');
  assert.deepEqual(call.feature, {
    xpaths: ['//form/button'],
    extra: 'keep-me',
  });
  assert.equal(
    iface.seen.filter((item) => item.type === 'info').length,
    2,
  );
});

test('rectMatchesCacheFeature throws when every cached xpath is rejected', async () => {
  const iface = makeInterface(ELEMENTS);
  const feature = {
    xpaths: ['/html/body/wujie-app[1]', '//div/panel', '//missing'],
  };
  const taskCache = makeCachedFeatureTaskCache(feature);
  installExecutionCachePolicy({ taskCache, interface: iface });

  const cacheEntry = taskCache.matchLocateCache('面板').cacheContent.cache;
  await assert.rejects(
    iface.rectMatchesCacheFeature(cacheEntry),
    /No usable cached xpath/,
  );
  // 原实现没有收到任何 xpath，因此不会返回错误元素的 rect
  assert.equal(
    iface.seen.filter((item) => item.type === 'rect').length,
    0,
  );
});

test('explicit locateParam.xpath bypasses cache filtering', async () => {
  const iface = makeInterface(ELEMENTS);
  installExecutionCachePolicy({ interface: iface });

  const feature = { xpaths: ['/html/body/wujie-app[1]'] };
  await iface.rectMatchesCacheFeature(feature);
  const call = iface.seen.find((item) => item.type === 'rect');
  assert.deepEqual(call.feature, feature);
  // 显式路径没有经过缓存读取，不应额外调用 getElementInfoByXpath
  assert.equal(
    iface.seen.filter((item) => item.type === 'info').length,
    0,
  );
});

test('filtering restores page scroll position changed by getElementInfoByXpath', async () => {
  const restored = [];
  const iface = {
    async size() {
      return { width: 1440, height: 900 };
    },
    async evaluateJavaScript(script) {
      if (script.includes('scrollX')) return { x: 5, y: 120 };
      const match = /window\.scrollTo\(([^)]+)\)/.exec(script);
      if (match) {
        restored.push(match[1]);
        return undefined;
      }
      return undefined;
    },
    async getElementInfoByXpath() {
      return {
        attributes: { htmlTagName: '<button>' },
        rect: { left: 10, top: 10, width: 80, height: 30 },
      };
    },
    async cacheFeatureForPoint() {
      return { xpaths: ['//form/button', '//form/button/span'] };
    },
  };
  installExecutionCachePolicy({ interface: iface });

  const feature = await iface.cacheFeatureForPoint([10, 10]);
  assert.deepEqual(feature, { xpaths: ['//form/button'] });
  assert.deepEqual(restored, ['5, 120']);
});

test('isUsableCacheElement checks tag, dimensions and viewport ratio', () => {
  const viewport = { width: 1000, height: 500 };
  assert.equal(isUsableCacheElement(null, viewport), false);
  assert.equal(
    isUsableCacheElement({ attributes: { htmlTagName: '<button>' } }, viewport),
    false,
  );
  assert.equal(
    isUsableCacheElement(
      {
        attributes: { htmlTagName: '<button>' },
        rect: { left: 0, top: 0, width: 0, height: 10 },
      },
      viewport,
    ),
    false,
  );
  for (const tag of ['<html>', '<body>', '<iframe>', '<wujie-app>']) {
    assert.equal(
      isUsableCacheElement(
        {
          attributes: { htmlTagName: tag },
          rect: { left: 0, top: 0, width: 100, height: 20 },
        },
        viewport,
      ),
      false,
      tag,
    );
  }
  // 20% 视口大小是阈值：刚好 20% 可用，超过则拒绝
  assert.equal(
    isUsableCacheElement(
      {
        attributes: { htmlTagName: '<div>' },
        rect: { left: 0, top: 0, width: 500, height: 200 },
      },
      viewport,
    ),
    true,
  );
  assert.equal(
    isUsableCacheElement(
      {
        attributes: { htmlTagName: '<div>' },
        rect: { left: 0, top: 0, width: 500, height: 201 },
      },
      viewport,
    ),
    false,
  );
  assert.equal(
    isUsableCacheElement(
      {
        attributes: { htmlTagName: '<button>' },
        rect: { left: 0, top: 0, width: 40, height: 20 },
      },
      viewport,
    ),
    true,
  );
});
