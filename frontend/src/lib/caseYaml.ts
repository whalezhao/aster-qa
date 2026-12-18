import type { CaseStep, LifecyclePhase, LifecycleStep } from '../api/types';

export type Step = CaseStep;
export type { LifecyclePhase, LifecycleStep };

export const LIFECYCLE_PHASES: LifecyclePhase[] = [
  'beforeAll',
  'beforeEach',
  'afterEach',
  'afterAll',
];

export type EditableStep = Step | LifecycleStep;

export function lifecycleKey(step: Pick<LifecycleStep, 'phase' | 'index'>): string {
  return `lifecycle-${step.phase}-${step.index}`;
}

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

/** 从 YAML 里猜一个用例名（第一条 cases 的 name），用来预填保存表单。 */
export function guessCaseName(yaml: string): string {
  const match = yaml.match(/^\s*-\s*name:\s*(.+)$/m);
  return match ? unquoteYamlScalar(match[1]) : '';
}

/** 修改模式首次载入：标题以 test_cases.name 为准，为空才退回 YAML 首条用例名。 */
export function initialCaseName(
  existingName: string | null | undefined,
  yaml: string,
): string {
  return (existingName ?? '').trim() || guessCaseName(yaml);
}

/** 标题框默认值：新建模式且用户没手动改过标题时，才跟随 YAML 首条用例名；修改模式以 test_cases.name 为准。 */
export function yamlCaseName(
  yaml: string,
  touched: boolean,
  editing = false,
): string | null {
  if (editing || touched) return null;
  return guessCaseName(yaml) || null;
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
  /** 生命周期步骤（beforeAll / beforeEach / afterEach / afterAll） */
  lifecycle?: LifecycleStep;
  tone?: number;
  /** 这条 case 的下标：左侧用来画「一条 case 一个气泡」 */
  caseIndex?: number;
  /** 这一块里有 `- name:` 时，左侧显示同一条 case 名，左右才对得上 */
  caseName?: string;
  lines: { no: number; text: string }[];
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function indentWidth(line: string): number {
  return line.match(/^\s*/)?.[0].length ?? 0;
}

type TopSection = { key: string; header: number; start: number; end: number };

/** 按列 0 的顶层 key 把 YAML 切成 beforeAll / beforeEach / cases / afterEach / afterAll 段。 */
function topSections(lines: string[]): TopSection[] {
  const heads: { key: string; index: number }[] = [];
  lines.forEach((line, index) => {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:(?:\s|$)/);
    if (match) heads.push({ key: match[1], index });
  });
  return heads.map((head, i) => ({
    key: head.key,
    header: head.index,
    start: head.index + 1,
    end: i + 1 < heads.length ? heads[i + 1].index : lines.length,
  }));
}

/** 段内直接子级列表项（`- ...`）的行号；缩进取段内第一个列表项。 */
function listBlockStarts(
  lines: string[],
  section: TopSection,
): { starts: number[]; indent: number } {
  let indent = -1;
  const starts: number[] = [];
  for (let i = section.start; i < section.end; i++) {
    const match = lines[i].match(/^(\s*)-\s+/);
    if (!match) continue;
    const width = match[1].length;
    if (indent === -1) indent = width;
    if (width === indent) starts.push(i);
  }
  return { starts, indent };
}

function findCaseStarts(
  lines: string[],
  casesSection: TopSection | undefined,
): { starts: number[]; itemIndent: number } {
  if (!casesSection) {
    const starts: number[] = [];
    lines.forEach((line, i) => {
      if (/^\s*-\s+name\s*:/.test(line)) starts.push(i);
    });
    return { starts, itemIndent: -1 };
  }
  const list = listBlockStarts(lines, casesSection);
  const starts = list.starts.filter((i) => /^\s*-\s+name\s*:/.test(lines[i]));
  return { starts, itemIndent: list.indent };
}

/** 只在 cases 段内按 `- kind:` 顺序找用例步骤，避免把生命周期里的同名节点算进来。 */
function findStepStarts(
  lines: string[],
  steps: Step[],
  casesSection: TopSection | undefined,
  caseItemIndent: number,
): number[] {
  const from = casesSection?.start ?? 0;
  const to = casesSection?.end ?? lines.length;
  const starts: number[] = [];
  let cur = from;
  for (const s of steps) {
    const re = new RegExp(`^\\s*-\\s+${escapeRegExp(s.kind)}\\s*:`);
    while (cur < to) {
      if (
        re.test(lines[cur]) &&
        (caseItemIndent < 0 || indentWidth(lines[cur]) > caseItemIndent)
      ) {
        break;
      }
      cur++;
    }
    if (cur >= to) break;
    starts.push(cur);
    cur++;
  }
  return starts;
}

/**
 * 把 YAML 按步骤切开，供左右两栏并排对照。
 * 不引 YAML 库：步骤清单已经由后端按 `- kind:` 的顺序给出，这里只按同一顺序找起始行，
 * 行数对不上（用户正在手改、格式不规范）就退回整块展示，不做猜测。
 *
 * 生命周期步骤（lifecycle）与 cases 步骤分开匹配：两边都可能有 `- aiAct:`，
 * 只在各自顶层段内按顺序配对；配对不上时该段退回普通行，不猜测。
 */
export function yamlRows(
  yaml: string,
  steps: Step[],
  lifecycle: LifecycleStep[] = [],
): YamlRow[] {
  const lines = yaml.replace(/\n+$/, '').split('\n');
  const sections = topSections(lines);
  const casesSection = sections.find((section) => section.key === 'cases');
  const { starts: caseStarts, itemIndent: caseItemIndent } = findCaseStarts(
    lines,
    casesSection,
  );
  const starts = findStepStarts(lines, steps, casesSection, caseItemIndent);

  const lifecycleStarts = new Map<number, LifecycleStep>();
  for (const section of sections) {
    if (!LIFECYCLE_PHASES.includes(section.key as LifecyclePhase)) continue;
    const phase = section.key as LifecyclePhase;
    const items = lifecycle.filter((item) => item.phase === phase);
    if (!items.length) continue;
    const list = listBlockStarts(lines, section);
    if (list.starts.length !== items.length) continue;
    const matches = list.starts.every((start, i) =>
      new RegExp(`^\\s*-\\s+${escapeRegExp(items[i].kind)}\\s*:`).test(
        lines[start],
      ),
    );
    if (!matches) continue;
    list.starts.forEach((start, i) => lifecycleStarts.set(start, items[i]));
  }

  const all = () => [
    { lines: lines.map((text, i) => ({ no: i + 1, text })) },
  ];
  if (starts.length !== steps.length) return all();

  const rows: YamlRow[] = [];
  const boundsSet = new Set<number>([0, lines.length]);
  sections.forEach((section) => boundsSet.add(section.header));
  caseStarts.forEach((i) => boundsSet.add(i));
  starts.forEach((i) => boundsSet.add(i));
  lifecycleStarts.forEach((_, i) => boundsSet.add(i));
  const bounds = Array.from(boundsSet).sort((a, b) => a - b);
  const stepAt = new Map(starts.map((start, i) => [start, i]));
  const caseStartSet = new Set(caseStarts);
  for (let k = 0; k < bounds.length - 1; k++) {
    const from = bounds[k];
    const to = bounds[k + 1];
    if (to <= from) continue;
    const block = lines.slice(from, to);
    const stepIndex = stepAt.get(from);
    const life = lifecycleStarts.get(from);
    let caseName: string | undefined;
    if (!life && stepIndex === undefined && caseStartSet.has(from)) {
      caseName = block[0]
        .replace(/^\s*-\s+name\s*:\s*/, '')
        .replace(/^["']|["']$/g, '')
        .trim();
    }
    rows.push({
      step: stepIndex === undefined ? undefined : steps[stepIndex],
      lifecycle: life,
      tone: stepIndex,
      caseName,
      lines: block.map((text, i) => ({ no: from + i + 1, text })),
    });
  }
  let caseNo = -1;
  for (const row of rows) {
    if (row.caseName) caseNo += 1;
    if (row.step) row.caseIndex = row.step.case_index;
    else if (row.caseName) row.caseIndex = caseNo;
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
  const sections = topSections(lines);
  const casesSection = sections.find((section) => section.key === 'cases');
  const { starts: caseStarts, itemIndent: caseItemIndent } = findCaseStarts(
    lines,
    casesSection,
  );
  const starts = findStepStarts(lines, steps, casesSection, caseItemIndent);
  if (starts.length !== steps.length) return yaml;
  const casesEnd = casesSection?.end ?? lines.length;
  for (let i = starts.length - 1; i >= 0; i--) {
    const step = steps[i];
    const o = opts[`${step.case_index}:${step.index}`];
    if (!o) continue;
    const spec = optionSpec(step.kind, o);
    if (!spec) continue;
    const start = starts[i];
    const nextCase = caseStarts.find((c) => c > start) ?? casesEnd;
    const end = Math.min(starts[i + 1] ?? casesEnd, nextCase);
    const slice = lines.slice(start, end);
    let keep = slice.length;
    while (keep > 1 && !slice[keep - 1].trim()) keep--;
    const block = slice.slice(0, keep);
    const tail = slice.slice(keep);
    mergeBlockOptions(block, spec);
    lines.splice(start, end - start, ...block, ...tail);
  }
  return lines.join('\n');
}

function findStepRow(
  yaml: string,
  step: EditableStep,
  steps: Step[],
  lifecycle: LifecycleStep[],
): YamlRow | undefined {
  const rows = yamlRows(yaml, steps, lifecycle);
  if ('phase' in step) {
    return rows.find(
      (item) =>
        item.lifecycle &&
        item.lifecycle.phase === step.phase &&
        item.lifecycle.index === step.index,
    );
  }
  return rows.find(
    (item) =>
      item.step &&
      item.step.case_index === step.case_index &&
      item.step.index === step.index,
  );
}

/** 某个步骤（用例步骤或生命周期步骤）在 YAML 里的行范围（`- kind:` 到该步最后一行）。 */
export function stepBlockRange(
  yaml: string,
  step: EditableStep,
  steps: Step[],
  lifecycle: LifecycleStep[] = [],
): { start: number; end: number } | null {
  const row = findStepRow(yaml, step, steps, lifecycle);
  if (!row || row.lines.length === 0) return null;
  let last = row.lines.length - 1;
  while (last > 0 && !row.lines[last].text.trim()) last--;
  return { start: row.lines[0].no, end: row.lines[last].no };
}

/** 取某个步骤的 YAML 片段（保持原缩进），给通用参数编辑器用。 */
export function stepBlockText(
  yaml: string,
  step: EditableStep,
  steps: Step[],
  lifecycle: LifecycleStep[] = [],
): string {
  const range = stepBlockRange(yaml, step, steps, lifecycle);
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
  step: EditableStep,
  steps: Step[],
  text: string,
  lifecycle: LifecycleStep[] = [],
): string {
  const range = stepBlockRange(yaml, step, steps, lifecycle);
  if (!range) return yaml;
  const lines = yaml.replace(/\n+$/, '').split('\n');
  const block = text.replace(/\n+$/, '').split('\n');
  lines.splice(range.start - 1, range.end - range.start + 1, ...block);
  return lines.join('\n');
}

/** 删除步骤时，找出该行块在 lines 中的半开区间 [start, end)，含更深缩进的子行。 */
function removableBlock(
  row: YamlRow,
  lines: string[],
): { start: number; end: number } | null {
  if (!row.lines.length) return null;
  const start = row.lines[0].no - 1;
  const anchorIndent = indentWidth(lines[start] ?? '');
  const limit = row.lines[row.lines.length - 1].no;
  let end = start + 1;
  while (end < limit) {
    const line = lines[end];
    if (!line.trim()) {
      end++;
      continue;
    }
    if (indentWidth(line) <= anchorIndent) break;
    end++;
  }
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  return { start, end };
}

/**
 * 删除一个步骤及其在 YAML 中的整个节点块（含嵌套子行）。
 * 只搬原始行、不重新序列化，缩进、注释、其他步骤、用例名和变量占位符原样保留。
 * 用例只剩这一步时返回原文（不能把 steps 删空）；生命周期阶段只剩这一步时
 * 连同 `phase:` 头一起删掉（空头会被 Midscene 判为非数组）；无法安全识别格式时返回原文。
 */
export function removeStepBlock(
  yaml: string,
  step: EditableStep,
  steps: Step[],
  lifecycle: LifecycleStep[] = [],
): string {
  const lines = yaml.replace(/\n+$/, '').split('\n');
  const rows = yamlRows(yaml, steps, lifecycle);
  if ('phase' in step) {
    const row = rows.find(
      (item) =>
        item.lifecycle?.phase === step.phase &&
        item.lifecycle?.index === step.index,
    );
    if (!row) return yaml;
    const block = removableBlock(row, lines);
    if (!block) return yaml;
    const section = topSections(lines).find((item) => item.key === step.phase);
    if (!section) return yaml;
    const remaining = lifecycle.filter(
      (item) => item.phase === step.phase && item.index !== step.index,
    ).length;
    lines.splice(block.start, block.end - block.start);
    if (remaining === 0) {
      lines.splice(section.header, 1);
      while (
        section.header < lines.length &&
        lines[section.header].trim() === ''
      ) {
        lines.splice(section.header, 1);
      }
    }
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines.join('\n');
  }
  const row = rows.find(
    (item) =>
      item.step?.case_index === step.case_index &&
      item.step?.index === step.index,
  );
  if (!row) return yaml;
  const caseSteps = steps.filter(
    (item) => item.case_index === step.case_index,
  );
  if (caseSteps.length <= 1) return yaml;
  const block = removableBlock(row, lines);
  if (!block) return yaml;
  lines.splice(block.start, block.end - block.start);
  return lines.join('\n');
}

const LIFECYCLE_TOP_ORDER = [
  'beforeAll',
  'beforeEach',
  'cases',
  'afterEach',
  'afterAll',
] as const;
const DEFAULT_STEP_INDENT = 2;

type LifecycleSectionBlocks = {
  indent: number;
  blocks: { start: number; end: number }[];
};

/** 生命周期段内每个步骤的行范围（含子行，去掉尾部空行/注释）。 */
function lifecycleSectionBlocks(
  lines: string[],
  section: TopSection,
): LifecycleSectionBlocks {
  const list = listBlockStarts(lines, section);
  if (list.indent < 0) return { indent: -1, blocks: [] };
  const blocks = list.starts.map((start, i) => {
    const limit = i + 1 < list.starts.length ? list.starts[i + 1] : section.end;
    let end = start + 1;
    while (end < limit) {
      const line = lines[end];
      if (!line.trim() || /^\s*#/.test(line)) {
        end++;
        continue;
      }
      if (indentWidth(line) <= list.indent) break;
      end++;
    }
    while (
      end > start + 1 &&
      (!lines[end - 1].trim() || /^\s*#/.test(lines[end - 1]))
    ) {
      end--;
    }
    return { start, end };
  });
  return { indent: list.indent, blocks };
}

function reindentLines(
  lines: string[],
  fromIndent: number,
  toIndent: number,
): string[] {
  const delta = toIndent - fromIndent;
  if (delta === 0) return [...lines];
  return lines.map((line) => {
    if (!line.trim()) return line;
    if (delta > 0) return `${' '.repeat(delta)}${line}`;
    return line.slice(Math.min(-delta, indentWidth(line)));
  });
}

/**
 * 把某条生命周期步骤移到另一个阶段，只搬运原始行、不重新序列化 YAML，
 * 所以 case 名、变量占位符（${VAR} / ${{SECRET}} / ${BASE_URL}）和注释原样保留。
 * 源阶段移空时连同 `phase:` 头一起删掉（空头会被 Midscene 当成非数组报错）；
 * 目标阶段不存在时按 Midscene 顶层顺序（beforeAll/beforeEach/cases/afterEach/afterAll）插入。
 * 无法安全识别格式时返回原文。
 */
export function moveLifecycleStep(
  yaml: string,
  fromPhase: LifecyclePhase,
  index: number,
  toPhase: LifecyclePhase,
): string {
  if (fromPhase === toPhase) return yaml;
  if (
    !LIFECYCLE_PHASES.includes(fromPhase) ||
    !LIFECYCLE_PHASES.includes(toPhase)
  ) {
    return yaml;
  }
  const lines = yaml.replace(/\n+$/, '').split('\n');
  let sections = topSections(lines);
  const source = sections.find((section) => section.key === fromPhase);
  if (!source) return yaml;
  const sourceInfo = lifecycleSectionBlocks(lines, source);
  const block = sourceInfo.blocks[index];
  if (!block || sourceInfo.indent < 0) return yaml;
  const moved = lines.slice(block.start, block.end);
  if (!moved.length) return yaml;

  lines.splice(block.start, block.end - block.start);
  if (sourceInfo.blocks.length === 1) {
    lines.splice(source.header, 1);
    while (source.header < lines.length && lines[source.header].trim() === '') {
      lines.splice(source.header, 1);
    }
  }

  sections = topSections(lines);
  const target = sections.find((section) => section.key === toPhase);
  if (target) {
    // 行内注释可能紧跟在冒号后（beforeEach: # 注释），先按“空白 + #”切出注释再判断值
    const rawHeader = lines[target.header] ?? '';
    const commentAt = rawHeader.search(/\s+#/);
    const headerCode = commentAt >= 0 ? rawHeader.slice(0, commentAt) : rawHeader;
    const headerComment = commentAt >= 0 ? rawHeader.slice(commentAt) : '';
    const headerRest = headerCode.replace(/^[^:]+:\s*/, '').trim();
    if (headerRest && headerRest !== '[]') return yaml;
    if (headerRest === '[]') lines[target.header] = `${toPhase}:${headerComment}`;
    const list = listBlockStarts(lines, target);
    const targetIndent = list.indent >= 0 ? list.indent : DEFAULT_STEP_INDENT;
    const reindented = reindentLines(moved, sourceInfo.indent, targetIndent);
    const info = lifecycleSectionBlocks(lines, target);
    const insertAt = info.blocks.length
      ? info.blocks[info.blocks.length - 1].end
      : target.header + 1;
    lines.splice(insertAt, 0, ...reindented);
  } else {
    const reindented = reindentLines(moved, sourceInfo.indent, DEFAULT_STEP_INDENT);
    const rank = (key: string) => {
      const i = LIFECYCLE_TOP_ORDER.indexOf(
        key as (typeof LIFECYCLE_TOP_ORDER)[number],
      );
      return i < 0 ? LIFECYCLE_TOP_ORDER.length : i;
    };
    const targetRank = rank(toPhase);
    const before = sections.find((section) => rank(section.key) > targetRank);
    const at = before ? before.header : lines.length;
    const needsLeadingBlank = at > 0 && lines[at - 1].trim() !== '';
    const needsTrailingBlank = at < lines.length && lines[at].trim() !== '';
    lines.splice(
      at,
      0,
      ...(needsLeadingBlank ? [''] : []),
      `${toPhase}:`,
      ...reindented,
      ...(needsTrailingBlank ? [''] : []),
    );
  }
  return lines.join('\n');
}
