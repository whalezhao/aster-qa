import type { CaseStep } from '../api/types';

export type Step = CaseStep;

/** 步骤节点名 → 中文短标签；目录和步骤卡片共用。 */
export const STEP_KIND_LABELS: Record<string, string> = {
  aiAct: '操作',
  aiTap: '点击',
  aiInput: '输入',
  aiAssert: '断言',
  aiWaitFor: '等待',
  aiQuery: '提取',
  aiLocate: '定位',
  aiScroll: '滚动',
  aiKeyboardPress: '按键',
  aiLongPress: '长按',
  aiPinch: '缩放',
  aiDragAndDrop: '拖拽',
  aiHover: '悬停',
  aiDoubleClick: '双击',
  aiRightClick: '右键',
  aiMiddleClick: '中键',
  aiClearInput: '清空输入',
  aiBoolean: '判断',
  aiNumber: '取数字',
  aiString: '取文本',
  aiAsk: '提问',
  javascript: '脚本',
  sleep: '等待',
  wait: '等待',
  gotoUrl: '打开',
  action: '动作',
  observe: '观察',
  recordToReport: '记录报告',
  setAIContext: 'AI 上下文',
  runGherkinScenario: 'Gherkin',
  setCookies: '设置 Cookie',
  clearCookies: '清除 Cookie',
  setViewportSize: '设置视口',
  upload: '上传文件',
  download: '下载文件',
  dbAssert: '数据库比对',
  capture: '记录变量',
  apiRequest: '接口请求',
};

export function stepKindLabel(kind: string): string {
  return STEP_KIND_LABELS[kind] ?? kind;
}

function unquoteYamlScalar(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  const quoted = text.match(/^(['"])([\s\S]*?)\1(?:\s+#.*)?$/);
  if (quoted) return quoted[2];
  return text.replace(/\s+#.*$/, '').trim();
}

function yamlFlowGotoUrl(text: string): string {
  const inner = text.trim().replace(/^\{/, '').replace(/\}\s*$/, '');
  const key = inner.match(/(?:^|,)\s*url\s*:\s*/);
  if (!key) return '';
  const rest = inner.slice((key.index ?? 0) + key[0].length);
  if (rest[0] === '"' || rest[0] === "'") {
    const end = rest.indexOf(rest[0], 1);
    return end === -1 ? '' : rest.slice(1, end);
  }
  let depth = 0;
  let raw = '';
  for (const ch of rest) {
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      if (depth === 0) break;
      depth -= 1;
    } else if (ch === ',' && depth === 0) break;
    raw += ch;
  }
  return unquoteYamlScalar(raw);
}

/** 取 YAML 里第一个 gotoUrl 的真实地址，兼容标量、flow 对象和块对象三种写法。 */
export function firstGotoUrl(yaml: string): string {
  const lines = yaml.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(\s*)(?:-\s+)?gotoUrl\s*:\s*(.*)$/);
    if (!match) continue;
    const baseIndent = match[1].length;
    const rest = match[2].replace(/^#.*$/, '').trim();
    if (rest) {
      return rest.startsWith('{')
        ? yamlFlowGotoUrl(rest)
        : unquoteYamlScalar(rest);
    }
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (!next.trim() || /^\s*#/.test(next)) continue;
      const indent = next.match(/^\s*/)?.[0].length ?? 0;
      if (indent <= baseIndent) break;
      const urlMatch = next.match(/^\s*url\s*:\s*(.*)$/);
      if (urlMatch) return unquoteYamlScalar(urlMatch[1]);
    }
  }
  return '';
}

/** 调试入口页：解析用例里的 gotoUrl，替换 ${BASE_URL}，相对地址按环境 Base URL 补全。 */
export function debugPageUrlFromYaml(
  yaml: string | null | undefined,
  base: string,
): string {
  const goto = yaml ? firstGotoUrl(yaml) : '';
  if (!goto) return base;
  const expanded = base
    ? goto.split('${BASE_URL}').join(base).split('${{BASE_URL}}').join(base)
    : goto;
  if (/\$\{\{?[A-Za-z_][A-Za-z0-9_]*\}?\}/.test(expanded)) return '';
  if (/^https?:\/\//i.test(expanded)) return expanded;
  if (base && /^https?:\/\//i.test(base)) {
    try {
      return new URL(expanded, base).toString();
    } catch {
      return '';
    }
  }
  return '';
}

export type StepOption = {
  cache?: boolean;
  deep?: boolean;
  /** aiWaitFor 的 options.timeoutMs；空 = 不写这个键 */
  timeoutMs?: number | null;
  /** aiAct 的规划力度；balance 是框架默认，不写这个键 */
  effort?: 'fast' | 'balance' | 'deepThink';
  /** 单步上下文：给这一步的额外事实/约束；空 = 删掉 */
  context?: string;
  /** aiAssert 的失败文案（步骤级键，不在 options 里） */
  message?: string;
  /** upload / download 的步骤级字段 */
  prompt?: string;
  trigger?: string;
  file?: string;
  /** 界面用逗号分隔，写 YAML 时单值写 file、多值写 files */
  files?: string;
  filename?: string;
  minBytes?: number | null;
  saveAs?: string;
  /** capture 的变量名 */
  name?: string;
  /** dbAssert 的步骤级字段 */
  datasource?: string;
  sql?: string;
  params?: string;
  column?: string;
  row?: number | null;
  as?: 'number' | 'string' | 'boolean';
  tolerance?: number | null;
  selector?: string;
  ignoreCase?: boolean;
  /** apiRequest 的方法/地址与请求配置 */
  method?: string;
  url?: string;
  headers?: Record<string, unknown> | null;
  query?: Record<string, unknown> | null;
  json?: unknown;
  expect?: Record<string, unknown> | null;
  capture?: Record<string, unknown> | null;
};

export type YamlRow = {
  step?: Step;
  tone?: number;
  /** 这条 case 的下标：左侧用来画「一条 case 一个气泡」 */
  caseIndex?: number;
  /** 这一块里有 `- name:` 时，左侧显示同一条 case 名，左右才对得上 */
  caseName?: string;
  lines: { no: number; text: string }[];
};

/**
 * 把 YAML 按步骤切开，供左右两栏并排对照。
 * 不引 YAML 库：步骤清单已经由后端按 `- kind:` 的顺序给出，这里只按同一顺序找起始行，
 * 行数对不上（用户正在手改、格式不规范）就退回整块展示，不做猜测。
 */
export function yamlRows(yaml: string, steps: Step[]): YamlRow[] {
  const lines = yaml.replace(/\n+$/, '').split('\n');
  const caseStarts: number[] = [];
  lines.forEach((line, i) => {
    if (/^\s*-\s+name\s*:/.test(line)) caseStarts.push(i);
  });
  const starts: number[] = [];
  let cur = 0;
  for (const s of steps) {
    const re = new RegExp(`^\\s*-\\s+${s.kind}\\s*:`);
    while (cur < lines.length && !re.test(lines[cur])) cur++;
    if (cur >= lines.length) break;
    starts.push(cur);
    cur++;
  }
  const all = () => [
    { lines: lines.map((text, i) => ({ no: i + 1, text })) },
  ];
  if (starts.length !== steps.length) return all();
  const rows: YamlRow[] = [];
  const push = (from: number, to: number, step?: Step, tone?: number) => {
    if (to > from) {
      const block = lines.slice(from, to);
      const nameLine = block.find((l) => /^\s*-\s+name\s*:/.test(l));
      rows.push({
        step,
        tone,
        caseName: nameLine
          ? nameLine
              .replace(/^\s*-\s+name\s*:\s*/, '')
              .replace(/^["']|["']$/g, '')
              .trim()
          : undefined,
        lines: block.map((text, k) => ({ no: from + k + 1, text })),
      });
    }
  };
  // 行边界 = 每条 case 的 `- name:` + 每一步的起始行：左侧的 case 名才会和
  // YAML 里那一行对齐，而不是挂在整段前置内容的顶上
  const bounds = [...new Set([0, ...caseStarts, ...starts, lines.length])].sort(
    (a, b) => a - b,
  );
  const stepAt = new Map(starts.map((start, i) => [start, i]));
  for (let k = 0; k < bounds.length - 1; k++) {
    const from = bounds[k];
    const to = bounds[k + 1];
    const si = stepAt.get(from);
    push(from, to, si === undefined ? undefined : steps[si], si);
  }
  // case 名那一行也归属到它下面的 case，气泡才不会断
  let caseNo = -1;
  for (const row of rows) {
    if (row.caseName) caseNo += 1;
    row.caseIndex = row.step?.case_index ?? (caseNo >= 0 ? caseNo : undefined);
  }
  return rows;
}

const CACHE_KIND = 'aiAct';
const TIMEOUT_KIND = 'aiWaitFor';
const EFFORT_KINDS = new Set(['aiAct']);
const CONTEXT_KINDS = new Set(['aiAct', 'aiAssert', 'aiWaitFor']);
const MESSAGE_KINDS = new Set(['aiAssert']);
const UPLOAD_KIND = 'upload';
const DOWNLOAD_KIND = 'download';
const DBASSERT_KIND = 'dbAssert';

/**
 * 这一步要写进 YAML 的东西：
 * - opts：options 下的键（value 为 null 表示删掉）
 * - stepKeys：与 prompt 同级的键（目前只有 aiAssert 的 message）
 */

function unquoteYaml(value: string): string {
  const text = value.trim();
  if (text.startsWith('"') && text.endsWith('"')) {
    try {
      return JSON.parse(text);
    } catch {
      return text.slice(1, -1);
    }
  }
  if (text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return text;
}

/**
 * 给步骤加/换参考图。只改动该步骤的 prompt 结构：
 * 字符串 prompt 会转成 { prompt, images } 对象；已有对象则替换 images。
 * 返回新的步骤 YAML 片段，交给 replaceStepBlock 落回整份 YAML。
 */
export function setStepImages(
  block: string,
  step: Step,
  keys: string[],
): string {
  const lines = block.replace(/\n+$/, '').split('\n');
  const first = lines[0] ?? '';
  const match = first.match(/^(\s*-\s*[A-Za-z0-9_]+\s*:)\s*(.*)$/);
  if (!match) return block;
  if (match[2].trim().startsWith('{')) return block; // 行内映射交给通用参数编辑器
  const prefix = match[1];
  const inline = match[2].trim();
  const indent = first.match(/^\s*/)?.[0] ?? '';
  const child = `${indent}    `;
  const childLen = child.length;
  const leading = (line: string) => line.match(/^\s*/)?.[0].length ?? 0;

  let promptText = '';
  if (inline) {
    promptText = unquoteYaml(inline);
  } else {
    const promptIndex = lines.findIndex(
      (line, index) =>
        index > 0 &&
        leading(line) === childLen &&
        /^prompt\s*:/.test(line.slice(childLen)),
    );
    if (promptIndex >= 0) {
      const rest = lines[promptIndex].slice(childLen).replace(/^prompt\s*:\s*/, '');
      if (rest && !rest.startsWith('{')) promptText = unquoteYaml(rest);
      if (!rest) {
        const nested = lines
          .slice(promptIndex + 1)
          .find(
            (line) =>
              leading(line) === childLen + 2 &&
              /^prompt\s*:/.test(line.trim()),
          );
        if (nested) {
          promptText = unquoteYaml(
            nested.trim().replace(/^prompt\s*:\s*/, ''),
          );
        }
      }
    }
  }
  if (!promptText) promptText = step.text;

  const imageLines = keys.length
    ? [
        `${child}  images:`,
        ...keys.flatMap((key) => [
          `${child}    - name: ${JSON.stringify(key)}`,
          `${child}      url: asset:${key}`,
        ]),
      ]
    : [];
  const promptBlock = [
    `${child}prompt:`,
    `${child}  prompt: ${JSON.stringify(promptText)}`,
    ...imageLines,
  ];

  if (inline) {
    return [prefix, ...promptBlock, ...lines.slice(1)].join('\n');
  }

  const promptIndex = lines.findIndex(
    (line, index) =>
      index > 0 &&
      leading(line) === childLen &&
      /^prompt\s*:/.test(line.slice(childLen)),
  );
  if (promptIndex >= 0) {
    let end = promptIndex + 1;
    while (
      end < lines.length &&
      (lines[end].trim() === '' || leading(lines[end]) > childLen)
    ) {
      end += 1;
    }
    lines.splice(promptIndex, end - promptIndex, ...promptBlock);
    return lines.join('\n');
  }
  lines.splice(1, 0, ...promptBlock);
  return lines.join('\n');
}

export function optionSpec(
  kind: string,
  o: StepOption,
): { opts: Record<string, string | null>; stepKeys: Record<string, string | null> } | null {
  const opts: Record<string, string | null> = {};
  const stepKeys: Record<string, string | null> = {};
  if (kind === CACHE_KIND) {
    if (o.cache !== undefined) opts.cacheable = o.cache ? 'true' : null;
    if (o.deep !== undefined) opts.deepLocate = o.deep ? 'true' : null;
  }
  if (kind === TIMEOUT_KIND && o.timeoutMs !== undefined) {
    opts.timeoutMs = o.timeoutMs == null ? null : String(o.timeoutMs);
  }
  if (EFFORT_KINDS.has(kind) && o.effort !== undefined) {
    // balance 是默认值：选它等于不要这个键
    opts.effort = o.effort === 'balance' ? null : o.effort;
  }
  if (CONTEXT_KINDS.has(kind) && o.context !== undefined) {
    const text = o.context.trim();
    opts.context = text ? JSON.stringify(text) : null;
  }
  if (MESSAGE_KINDS.has(kind) && o.message !== undefined) {
    const text = o.message.trim();
    stepKeys.message = text ? JSON.stringify(text) : null;
  }
  if (kind === UPLOAD_KIND || kind === DOWNLOAD_KIND) {
    if (o.prompt !== undefined) {
      const text = o.prompt.trim();
      stepKeys.prompt = text ? JSON.stringify(text) : null;
    }
    if (o.trigger !== undefined) {
      const text = o.trigger.trim();
      stepKeys.trigger = text ? JSON.stringify(text) : null;
    }
    if (o.file !== undefined || o.files !== undefined) {
      const raw = (o.files ?? o.file ?? '').trim();
      const parts = raw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (parts.length > 1) {
        stepKeys.files = JSON.stringify(parts);
        stepKeys.file = null;
      } else if (parts.length === 1) {
        stepKeys.file = JSON.stringify(parts[0]);
        stepKeys.files = null;
      } else {
        stepKeys.file = null;
        stepKeys.files = null;
      }
    }
    if (kind === DOWNLOAD_KIND && o.filename !== undefined) {
      const text = o.filename.trim();
      stepKeys.filename = text ? JSON.stringify(text) : null;
    }
    if (kind === DOWNLOAD_KIND && o.minBytes !== undefined) {
      stepKeys.minBytes = o.minBytes == null ? null : String(o.minBytes);
    }
    if (kind === DOWNLOAD_KIND && o.timeoutMs !== undefined) {
      stepKeys.timeoutMs = o.timeoutMs == null ? null : String(o.timeoutMs);
    }
    if (kind === DOWNLOAD_KIND && o.saveAs !== undefined) {
      const text = o.saveAs.trim();
      stepKeys.saveAs = text ? JSON.stringify(text) : null;
    }
  }
  if (kind === 'apiRequest') {
    if (o.method !== undefined) {
      const text = o.method.trim();
      stepKeys.method = text ? text.toUpperCase() : null;
    }
    if (o.url !== undefined) {
      const text = o.url.trim();
      stepKeys.url = text ? JSON.stringify(text) : null;
    }
    for (const key of ['headers', 'query', 'json', 'expect', 'capture'] as const) {
      if (o[key] === undefined) continue;
      stepKeys[key] =
        o[key] === null ? null : JSON.stringify(o[key]);
    }
  }
  if (kind === 'capture') {
    if (o.name !== undefined) {
      const text = o.name.trim();
      stepKeys.name = text || null;
    }
    const textKeys: (keyof StepOption)[] = [
      'datasource',
      'sql',
      'column',
      'prompt',
      'selector',
    ];
    for (const key of textKeys) {
      const value = o[key];
      if (value === undefined) continue;
      const text = String(value).trim();
      stepKeys[key] = text ? JSON.stringify(text) : null;
    }
    if (o.params !== undefined) {
      const raw = o.params.trim();
      if (!raw) stepKeys.params = null;
      else {
        try {
          stepKeys.params = JSON.stringify(JSON.parse(raw));
        } catch {
          stepKeys.params = JSON.stringify(raw);
        }
      }
    }
    if (o.as !== undefined) stepKeys.as = o.as;
    if (o.row !== undefined) {
      stepKeys.row = o.row == null ? null : String(o.row);
    }
    if (o.timeoutMs !== undefined) {
      stepKeys.timeoutMs = o.timeoutMs == null ? null : String(o.timeoutMs);
    }
  }
  if (kind === DBASSERT_KIND) {
    const textKeys: (keyof StepOption)[] = [
      'datasource',
      'sql',
      'column',
      'prompt',
      'selector',
      'message',
    ];
    for (const key of textKeys) {
      const value = o[key];
      if (value === undefined) continue;
      const text = String(value).trim();
      stepKeys[key] = text ? JSON.stringify(text) : null;
    }
    if (o.params !== undefined) {
      const raw = o.params.trim();
      if (!raw) stepKeys.params = null;
      else {
        try {
          stepKeys.params = JSON.stringify(JSON.parse(raw));
        } catch {
          stepKeys.params = JSON.stringify(raw);
        }
      }
    }
    if (o.as !== undefined) stepKeys.as = o.as;
    if (o.row !== undefined) {
      stepKeys.row = o.row == null ? null : String(o.row);
    }
    if (o.tolerance !== undefined) {
      stepKeys.tolerance = o.tolerance == null ? null : String(o.tolerance);
    }
    if (o.ignoreCase !== undefined) {
      stepKeys.ignoreCase = o.ignoreCase ? 'true' : 'false';
    }
    if (o.timeoutMs !== undefined) {
      stepKeys.timeoutMs = o.timeoutMs == null ? null : String(o.timeoutMs);
    }
  }
  if (!Object.keys(opts).length && !Object.keys(stepKeys).length) return null;
  return { opts, stepKeys };
}

function stepEntryLines(indent: string, key: string, value: string): string[] {
  if (key === 'sql') {
    try {
      const raw = JSON.parse(value);
      if (typeof raw === 'string' && raw.includes('\n')) {
        return [
          `${indent}sql: |`,
          ...raw.replace(/\n+$/, '').split('\n').map((line) => `${indent}  ${line}`),
        ];
      }
    } catch {
      // 不是 JSON 字符串时按普通标量写
    }
  }
  return [`${indent}${key}: ${value}`];
}

function replaceStepEntry(
  block: string[],
  childIndent: string,
  key: string,
  value: string | null,
) {
  const keyIndent = childIndent.length;
  const exact = block.findIndex((line) =>
    new RegExp(`^\\s{${keyIndent}}${key}\\s*:`).test(line),
  );
  if (value === null) {
    if (exact < 0) return;
    let end = exact + 1;
    while (
      end < block.length &&
      (block[end].trim() === '' ||
        (block[end].match(/^\s*/)?.[0].length ?? 0) > keyIndent)
    ) {
      end++;
    }
    block.splice(exact, end - exact);
    return;
  }
  const next = stepEntryLines(childIndent, key, value);
  if (exact >= 0) {
    let end = exact + 1;
    while (
      end < block.length &&
      (block[end].trim() === '' ||
        (block[end].match(/^\s*/)?.[0].length ?? 0) > keyIndent)
    ) {
      end++;
    }
    block.splice(exact, end - exact, ...next);
    return;
  }
  const optIdx = block.findIndex((line) => /^\s+options\s*:\s*$/.test(line));
  block.splice(optIdx >= 0 ? optIdx : block.length, 0, ...next);
}

/** 在一个步骤块里合并 options / 同级键：字符串简写会展开成块写法，空了整段删掉 */
function mergeBlockOptions(
  block: string[],
  spec: { opts: Record<string, string | null>; stepKeys: Record<string, string | null> },
) {
  const { opts, stepKeys } = spec;
  const first = block[0];
  const indent = (first.match(/^\s*/) as RegExpMatchArray)[0].length;
  const childIndent = ' '.repeat(indent + 4);
  const shorthand = /^\s*-\s*\w+\s*:\s*\S/.test(first);
  const entries = Object.entries(opts).filter(([, v]) => v !== null);
  const stepEntries = Object.entries(stepKeys).filter(([, v]) => v !== null);

  // `- upload: { prompt: ..., file: KEY }` 这类行内映射：编辑后转成块写法，
  // 否则后面的 shorthand 分支会把它误当成「- aiAct: 文本」。
  const inlineMap = first.match(/^(\s*-\s*(\w+)\s*:)\s*\{(.*)\}\s*$/);
  if (
    inlineMap &&
    ['upload', 'download', 'dbAssert', 'capture'].includes(inlineMap[2])
  ) {
    const raw = inlineMap[3].trim();
    const parts =
      raw.match(/(?:[^,"']|"[^"]*"|'[^']*')+/g)?.map((item) => item.trim()) ?? [];
    const existing = new Map<string, string>();
    for (const part of parts) {
      const colon = part.indexOf(':');
      if (colon <= 0) continue;
      existing.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
    for (const [key, value] of Object.entries(stepKeys)) {
      if (value === null) existing.delete(key);
      else existing.set(key, value);
    }
    block.splice(
      0,
      1,
      inlineMap[1],
      ...Array.from(existing.entries()).flatMap(([key, value]) =>
        stepEntryLines(childIndent, key, value),
      ),
    );
    return;
  }

  if (shorthand) {
    const m = first.match(/^(\s*-\s*\w+\s*:)\s*(.*)$/);
    if (!m) return;
    if (!entries.length && !stepEntries.length) return; // 本身没有这些键，没什么可删
    const next = [`${m[1]}`, `${childIndent}prompt: ${m[2]}`];
    next.push(...stepEntries.map(([k, v]) => `${childIndent}${k}: ${v}`));
    if (entries.length) {
      next.push(
        `${childIndent}options:`,
        ...entries.map(([k, v]) => `${childIndent}  ${k}: ${v}`),
      );
    }
    block.splice(0, 1, ...next);
    return;
  }

  // 与 prompt 同级的键（aiAssert 的 message、dbAssert 的 sql 等）
  for (const [key, value] of Object.entries(stepKeys)) {
    replaceStepEntry(block, childIndent, key, value);
  }

  const oi = block.findIndex((l) => /^\s+options\s*:\s*$/.test(l));
  if (oi >= 0) {
    const oIndent = (block[oi].match(/^\s*/) as RegExpMatchArray)[0].length;
    let j = oi + 1;
    while (
      j < block.length &&
      (block[j].trim() === '' ||
        (block[j].match(/^\s*/) as RegExpMatchArray)[0].length > oIndent)
    ) {
      j++;
    }
    const children = block.slice(oi + 1, j);
    const childKeyIndent =
      (children.find((l) => l.trim())?.match(/^\s*/) as RegExpMatchArray | null)?.[0]
        .length ?? oIndent + 2;
    for (const [key, value] of Object.entries(opts)) {
      const idx = children.findIndex((l) => new RegExp(`^\\s*${key}\\s*:`).test(l));
      if (value === null) {
        if (idx >= 0) children.splice(idx, 1);
      } else if (idx >= 0) {
        children[idx] = `${' '.repeat(childKeyIndent)}${key}: ${value}`;
      } else {
        children.push(`${' '.repeat(childKeyIndent)}${key}: ${value}`);
      }
    }
    if (!children.some((l) => l.trim())) {
      block.splice(oi, j - oi); // 空了就别留一个光秃秃的 options:
    } else {
      block.splice(oi + 1, j - oi - 1, ...children);
    }
    return;
  }
  if (!entries.length) return;
  block.push(
    `${childIndent}options:`,
    ...entries.map(([k, v]) => `${childIndent}  ${k}: ${v}`),
  );
}

/**
 * 把单步选项实时画进 YAML 文本（右侧预览用）。
 * 真正执行时后端会用 YAML 解析器再写一次，这里只保证操作后立刻看得见结果。
 */
export function previewStepOptions(
  yaml: string,
  steps: Step[],
  opts: Record<string, StepOption>,
): string {
  if (!Object.keys(opts).length) return yaml;
  const lines = yaml.replace(/\n+$/, '').split('\n');
  const starts: number[] = [];
  let cur = 0;
  for (const s of steps) {
    const re = new RegExp(`^\\s*-\\s+${s.kind}\\s*:`);
    while (cur < lines.length && !re.test(lines[cur])) cur++;
    if (cur >= lines.length) break;
    starts.push(cur);
    cur++;
  }
  if (starts.length !== steps.length) return yaml;
  const caseStarts = lines.flatMap((l, i) => (/^\s*-\s+name\s*:/.test(l) ? [i] : []));
  for (let i = starts.length - 1; i >= 0; i--) {
    const step = steps[i];
    const o = opts[`${step.case_index}:${step.index}`];
    if (!o) continue;
    const spec = optionSpec(step.kind, o);
    if (!spec) continue;
    const start = starts[i];
    const nextCase = caseStarts.find((c) => c > start) ?? lines.length;
    const end = Math.min(starts[i + 1] ?? lines.length, nextCase);
    const block = lines.slice(start, end);
    while (block.length > 1 && !block[block.length - 1].trim()) block.pop();
    mergeBlockOptions(block, spec);
    lines.splice(start, end - start, ...block);
  }
  return lines.join('\n');
}
/** 某个步骤在 YAML 里的行范围（`- kind:` 到该步最后一行）。 */
export function stepBlockRange(
  yaml: string,
  step: Step,
  steps: Step[],
): { start: number; end: number } | null {
  const rows = yamlRows(yaml, steps);
  const row = rows.find(
    (item) =>
      item.step &&
      item.step.case_index === step.case_index &&
      item.step.index === step.index,
  );
  if (!row || row.lines.length === 0) return null;
  return { start: row.lines[0].no, end: row.lines[row.lines.length - 1].no };
}

/** 取某个步骤的 YAML 片段（保持原缩进），给通用参数编辑器用。 */
export function stepBlockText(yaml: string, step: Step, steps: Step[]): string {
  const range = stepBlockRange(yaml, step, steps);
  if (!range) return '';
  return yaml
    .replace(/\n+$/, '')
    .split('\n')
    .slice(range.start - 1, range.end)
    .join('\n');
}

/** 用编辑后的 YAML 片段替换该步骤。 */
export function replaceStepBlock(
  yaml: string,
  step: Step,
  steps: Step[],
  text: string,
): string {
  const range = stepBlockRange(yaml, step, steps);
  if (!range) return yaml;
  const lines = yaml.replace(/\n+$/, '').split('\n');
  const block = text.replace(/\n+$/, '').split('\n');
  lines.splice(range.start - 1, range.end - range.start + 1, ...block);
  return lines.join('\n');
}
