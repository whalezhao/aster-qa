// 单次 Playground 会话进程：模型配置在进程启动前由控制服务写入环境变量，
// 这样每次切换系统/环境都会重新读取，不会用上一次的模型配置。
// 前序步骤的提示词由平台页面通过 postMessage 交给 Playground UI，
// 由 Playground 自己的 agent 执行（见 patch-playground.mjs）。
import { chromium } from 'playwright';
import { PlaywrightAgent } from '@midscene/web/playwright/agent';
import { playgroundForAgentFactory } from '@midscene/playground';
import { z } from '@midscene/core';
import { installExecutionCachePolicy } from './execution-cache-policy.mjs';

// 模型请求直连：宿主机/容器注入的 HTTP_PROXY 可能指向没运行的本地代理，
// openai SDK 会走它导致 ECONNREFUSED。被测页面的出口仍由 PLAYGROUND_PROXY 单独控制。
for (const key of [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
]) {
  delete process.env[key];
}

const UI_PORT = Number(process.env.PLAYGROUND_UI_PORT || 5800);
const baseUrl = process.env.PLAYGROUND_BASE_URL || '';
const proxy = process.env.PLAYGROUND_PROXY || '';
process.env.MIDSCENE_PLAYGROUND_HOST =
  process.env.MIDSCENE_PLAYGROUND_HOST || '0.0.0.0';

let browser = null;
let launched = null;

// Playwright 的 proxy.server 不接受 URL 里的凭证，要拆成 username/password；
// 与执行器生成的 config 保持一致（socks5 带认证 Chromium 仍不支持，需用本地免认证端口）
function proxyConfig(raw) {
  if (!raw) return undefined;
  const url = new URL(raw);
  const auth = url.username
    ? {
        username: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
      }
    : {};
  return { server: `${url.protocol}//${url.host}`, ...auth };
}

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function errorMessage(error) {
  if (!error) return '';
  if (typeof error === 'string') return error;
  return String(error.message || error.cause?.message || error);
}

// 与正式执行器 @midscene/web common/test-runner/nodes.mjs 的 gotoUrl 解析保持一致：
// 绝对地址直接用；相对地址按当前页面地址补全；只允许 http/https。
const SUPPORTED_WEB_PROTOCOLS = new Set(['http:', 'https:']);

function resolveWebUrl(target, baseUrl) {
  const trimmed = target.trim();
  if (!trimmed) throw new TypeError('gotoUrl.url must not be blank.');
  let resolved;
  try {
    resolved =
      baseUrl === undefined ? new URL(trimmed) : new URL(trimmed, baseUrl);
  } catch (error) {
    throw new TypeError(
      baseUrl === undefined
        ? 'gotoUrl.url must be an absolute HTTP(S) URL.'
        : 'gotoUrl.url is not a valid URL.',
      { cause: error },
    );
  }
  if (!SUPPORTED_WEB_PROTOCOLS.has(resolved.protocol)) {
    throw new TypeError(
      `gotoUrl.url does not support the ${resolved.protocol} protocol.`,
    );
  }
  return resolved.toString();
}

function resolveGotoUrl(target, currentUrl) {
  const trimmed = String(target ?? '').trim();
  if (!trimmed) throw new TypeError('gotoUrl.url must not be blank.');
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) {
    return resolveWebUrl(trimmed, undefined);
  }
  if (!/^https?:\/\//i.test(currentUrl)) {
    throw new TypeError(
      `gotoUrl.url cannot resolve a relative URL from ${JSON.stringify(currentUrl)}. Use an absolute HTTP(S) URL for the first navigation or configure testRunner.baseURL.`,
    );
  }
  return resolveWebUrl(trimmed, currentUrl);
}

function createGotoUrlAction(page) {
  return {
    name: 'QaGotoUrl',
    description:
      'Navigate the current page with gotoUrl semantics (relative URL, waitUntil, timeoutMs).',
    paramSchema: z.object({
      url: z.string(),
      waitUntil: z
        .enum([
          'commit',
          'domcontentloaded',
          'load',
          'networkidle',
          'networkidle0',
          'networkidle2',
        ])
        .optional(),
      timeoutMs: z.number().positive().max(600000).optional(),
    }),
    sample: { url: 'https://example.com' },
    call: async (param) => {
      const waitUntil = param.waitUntil ?? 'domcontentloaded';
      const timeoutMs = param.timeoutMs ?? 60000;
      const url = resolveGotoUrl(param.url, page.url());
      if (waitUntil === 'networkidle0' || waitUntil === 'networkidle2') {
        throw new TypeError(
          `Playwright does not support gotoUrl.waitUntil=${waitUntil}; use networkidle instead.`,
        );
      }
      const response = await page.goto(url, { waitUntil, timeout: timeoutMs });
      return {
        url: page.url(),
        status: response?.status() ?? null,
        title: await page.title(),
      };
    },
  };
}

async function shutdown() {
  await launched?.close().catch(() => {});
  await browser?.close().catch(() => {});
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

try {
  browser = await chromium.launch({
    headless: process.env.HEADLESS !== 'false',
    // Playwright headless 默认 --hide-scrollbars，调试截图会和人工看到的不一致
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    proxy: proxyConfig(proxy),
  });
  // 与被测系统的内网自签证书共存：调试和正式执行用同一套证书策略
  // 环境开了登录会话保持时，API 会把登录用例产出的 storageState 落在这里，
  // 调试浏览器一开始就是登录态（内容随请求传来，不依赖宿主机路径共享）。
  const storageState = process.env.PLAYGROUND_STORAGE_STATE;
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    ...(storageState ? { storageState } : {}),
  });
  const page = await context.newPage();
  if (baseUrl) {
    await page
      .goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 })
      .catch(() => {});
  }

  // 复用执行器的跨 run 缓存：同一项目里验证过的步骤第二次能命中
  const cacheDir = process.env.QA_CACHE_DIR;
  const gotoUrlAction = createGotoUrlAction(page);
  const makeAgent = () =>
    installExecutionCachePolicy(
      new PlaywrightAgent(page, {
        ...(cacheDir ? { cache: { id: 'default', cacheDir } } : {}),
        customActions: [gotoUrlAction],
      }),
    );

  // 用工厂而不是单个实例：UI 里取消/重启任务会销毁 agent，需要能重新创建
  launched = await playgroundForAgentFactory(makeAgent).launch({
    port: UI_PORT,
    openBrowser: false,
    verbose: false,
    enableCors: false,
  });
  emit({ event: 'ready' });
} catch (error) {
  console.error('session failed:', error?.message ?? error);
  emit({ event: 'failed', message: errorMessage(error) });
  process.exit(1);
}