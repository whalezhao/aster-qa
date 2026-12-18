import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Collapse,
  Input,
  InputNumber,
  Popconfirm,
  Popover,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  theme,
} from 'antd';
import {
  BugOutlined,
  DeleteOutlined,
  InfoCircleOutlined,
} from '@ant-design/icons';
import type { ProjectDataSource, ProjectFile } from '../api/types';
import { t } from '../i18n';
import {
  LIFECYCLE_PHASES,
  lifecycleKey,
  setStepImages,
  stepBlockText,
  stepKindLabel,
  yamlRows,
  type EditableStep,
  type LifecyclePhase,
  type LifecycleStep,
  type Step,
  type StepOption,
} from '../lib/caseYaml';
import { useResizablePercent } from '../lib/useResizablePercent';
import DbAssertFields from './DbAssertFields';
import ApiRequestFields from './ApiRequestFields';
import CaptureFields from './CaptureFields';

// 这些节点有专用表单；其余框架原生节点走通用 YAML 参数编辑器
const STEP_FIELD_KINDS = new Set([
  'aiAct',
  'aiWaitFor',
  'aiAssert',
  'aiQuery',
  'upload',
  'download',
  'dbAssert',
  'capture',
  'apiRequest',
]);

const STEP_COLORS = [
  '#7dd3fc',
  '#c4b5fd',
  '#fbbf24',
  '#6ee7b7',
  '#fda4af',
  '#67e8f9',
  '#fdba74',
  '#bef264',
];

/** YAML 行高（与 global.css 的 .qa-yaml-line 保持一致），块高度按行数算。 */
const LINE_HEIGHT = 20;

const LIFECYCLE_PHASE_SHORT: Record<LifecyclePhase, string> = {
  beforeAll: '所有用例前 · 执行一次',
  beforeEach: '每条用例前',
  afterEach: '每条用例后',
  afterAll: '所有用例后 · 执行一次',
};

const LIFECYCLE_PHASE_HELP: Record<LifecyclePhase, string> = {
  beforeAll:
    '整份 YAML 只执行一次，在所有用例之前运行。适合初始化共享数据；gotoUrl 放在这里时整份只打开一次页面，后续用例共享页面状态。',
  beforeEach:
    '每条用例开始前都会执行。这里写 gotoUrl 会重新打开页面并复位状态（登录态、弹窗、滚动位置等），让每条用例从干净的页面开始、互不影响。',
  afterEach:
    '每条用例结束后都会执行，适合清理本条用例产生的数据或关闭弹窗；用例失败时也会尝试执行。',
  afterAll:
    '整份 YAML 的所有用例结束后只执行一次，适合全局清理、导出日志或恢复环境状态。',
};

const LIFECYCLE_PHASE_COLORS: Record<LifecyclePhase, string> = {
  beforeAll: '#c4b5fd',
  beforeEach: '#7dd3fc',
  afterEach: '#fdba74',
  afterAll: '#6ee7b7',
};

type YamlRefItem = {
  label: string;
  /** true 表示 label 是 YAML 关键字，原样展示为代码；否则作为中文文案翻译 */
  code?: boolean;
  short: string;
  help: string;
};

type YamlRefGroup = { title: string; items: YamlRefItem[] };

/** Midscene 1.18.2 native workflow 实际支持的顶层字段、用例字段和步骤配置。 */
const YAML_SUPPORT_GROUPS: YamlRefGroup[] = [
  {
    title: '顶层字段（仅支持以下 5 个，其他顶层键会被拒绝）',
    items: [
      {
        label: 'beforeAll',
        code: true,
        short: '所有用例前执行一次',
        help: '整份 YAML 只执行一次，在所有用例之前运行。适合初始化共享数据；把 gotoUrl 放在这里时整份只打开一次页面，后续用例共享页面状态。',
      },
      {
        label: 'beforeEach',
        code: true,
        short: '每条用例前执行',
        help: '每条用例开始前都会执行。写 gotoUrl 会重新打开页面并复位状态，让用例之间互不影响；也适合准备本条用例的数据。',
      },
      {
        label: 'cases',
        code: true,
        short: '用例列表（必需）',
        help: '必填且非空；每条用例只支持 name、tags、steps 三个字段。用例步骤与生命周期阶段共用同一套节点。',
      },
      {
        label: 'afterEach',
        code: true,
        short: '每条用例后执行',
        help: '每条用例结束后执行；适合清理本条用例的数据、关闭弹窗，用例失败时也会执行清理。',
      },
      {
        label: 'afterAll',
        code: true,
        short: '所有用例后执行一次',
        help: '整份 YAML 所有用例结束后只执行一次；适合全局清理、导出日志或恢复环境。',
      },
    ],
  },
  {
    title: 'cases[] 用例字段（仅支持以下 3 个）',
    items: [
      {
        label: 'name',
        code: true,
        short: '用例名称（必填）',
        help: '必填非空字符串；左侧气泡的用例标题和调试来源都取这个名称。',
      },
      {
        label: 'tags',
        code: true,
        short: '标签列表（可选）',
        help: '可选的非空字符串数组，用于筛选和分组，不影响执行顺序。',
      },
      {
        label: 'steps',
        code: true,
        short: '步骤列表（必填）',
        help: '必填非空列表；每一步只能写一个节点，例如 aiAct、aiAssert、gotoUrl 或平台扩展节点。',
      },
    ],
  },
  {
    title: '步骤与配置项',
    items: [
      {
        label: '节点',
        short: '每步恰好 1 个节点',
        help: '每一步必须是 mapping 且只有一个 key（节点名，如 aiAct / aiAssert / aiWaitFor / gotoUrl / javascript / upload / download / apiRequest / dbAssert / capture）；写多个 key 会被 Midscene 解析器拒绝。',
      },
      {
        label: '字符串简写',
        short: 'aiAct: 点击登录',
        help: '节点值可以直接写字符串简写，映射到该节点的文本字段（多数节点是 prompt，gotoUrl 是 url，aiKeyboardPress 是 keyName，javascript 是 script）；也可以在左侧「参数（YAML）」里直接改整步 YAML。',
      },
      {
        label: '$',
        code: true,
        short: 'timeout / continue-on-error',
        help: '写在节点值对象里的引擎元数据：$: { timeout: 30000, continue-on-error: true }。timeout 是单步超时毫秒数（正数），continue-on-error 表示失败后是否继续执行后续步骤。',
      },
      {
        label: 'options',
        code: true,
        short: '节点参数（如 cacheable）',
        help: '节点自己的配置对象，例如 aiAct.options.cacheable / deepLocate / effort / context、aiWaitFor.options.timeoutMs；cacheable 必须写在 options 里，直接写在 aiAct 下会被忽略。',
      },
      {
        label: '变量占位符',
        short: '${VAR} / ${{SECRET}} / ${BASE_URL}',
        help: 'Midscene 会在解析时递归替换模板变量：${VAR} 引用项目/环境普通变量，${{SECRET}} 引用加密密钥变量，${BASE_URL} 是当前环境的 Base URL；在气泡上切换生命周期阶段不会改动这些占位符。',
      },
      {
        label: '平台扩展节点',
        short: 'apiRequest / dbAssert / capture / upload / download',
        help: '平台在执行器里额外注册的节点：apiRequest 发接口请求，dbAssert 比对数据库，capture 把页面/接口值记为变量，upload / download 处理当前环境的测试文件；生命周期阶段同样可用。',
      },
    ],
  },
];

const YAML_SUPPORT_NOTE =
  '仅支持 Midscene 1.18.2 的 native workflow 格式（beforeAll / beforeEach / cases / afterEach / afterAll）；旧版 tasks/flow 或混合格式会被 midscene-test 直接拒绝，未知顶层键与未知用例字段也会报错。';

/** 步骤气泡上的删除入口：二次确认后删除步骤及右侧 YAML 节点块。 */
function RemoveStepButton({
  onConfirm,
  disabled,
  disabledReason,
}: {
  onConfirm: () => void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const button = (
    <Button
      className="qa-step-delete"
      size="small"
      type="text"
      danger
      icon={<DeleteOutlined />}
      disabled={disabled}
      aria-label={t('删除步骤')}
      onClick={(event) => event.stopPropagation()}
    />
  );
  if (disabled) {
    return (
      <Tooltip title={disabledReason}>
        <span className="qa-step-delete-wrap">{button}</span>
      </Tooltip>
    );
  }
  return (
    <Popconfirm
      title={t('删除这个步骤？')}
      description={t('右侧 YAML 中对应的节点块会一并删除。')}
      okText={t('删除')}
      cancelText={t('取消')}
      okButtonProps={{ danger: true }}
      onConfirm={onConfirm}
    >
      {button}
    </Popconfirm>
  );
}

interface Props {
  yaml: string;
  steps: Step[];
  /** 顶层生命周期步骤（beforeAll / beforeEach / afterEach / afterAll） */
  lifecycle?: LifecycleStep[];
  options: Record<string, StepOption>;
  onOptionChange: (key: string, option: StepOption) => void;
  /** 目录跳转后高亮的 key（case-{i} / step-{i}-{j}） */
  highlightKey?: string;
  onSelectStep?: (key: string) => void;
  /** 带去调试台验证这个步骤 */
  onDebugStep?: (step: Step) => void;
  /** 通用 YAML 参数编辑（框架原生节点与生命周期步骤） */
  onReplaceStep?: (step: EditableStep, text: string) => void;
  /** 删除步骤，同时删除右侧 YAML 中对应的节点块 */
  onRemoveStep?: (step: EditableStep) => void;
  /** 在生命周期气泡上直接切换阶段（beforeAll/beforeEach/afterEach/afterAll） */
  onChangeStepPhase?: (step: LifecycleStep, phase: LifecyclePhase) => void;
  datasources?: ProjectDataSource[];
  /** 当前调试环境的测试文件，用于步骤参考图 */
  files?: ProjectFile[];
  /** YAML 校验结果：面板边框和标题颜色跟着它变 */
  validation?: { ok: boolean; case_count: number; errors: string[] } | null;
  onClearYaml?: () => void;
}

/** 步骤气泡 + 独立 YAML 视图，块按行数等高，中间可拖拽调宽。 */
export default function StepYamlPanel({
  yaml,
  steps,
  lifecycle = [],
  options,
  onOptionChange,
  highlightKey,
  onSelectStep,
  onDebugStep,
  onReplaceStep,
  onRemoveStep,
  onChangeStepPhase,
  datasources = [],
  files = [],
  validation,
  onClearYaml,
}: Props) {
  const { token } = theme.useToken();
  const stepSplit = useResizablePercent('qa-split-step-yaml', 52, 28, 72);

  const rows = useMemo(
    () => yamlRows(yaml, steps, lifecycle),
    [yaml, steps, lifecycle],
  );
  const caseCount = useMemo(
    () => new Set(steps.map((step) => step.case_index)).size,
    [steps],
  );
  const caseStepCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const step of steps) {
      counts.set(step.case_index, (counts.get(step.case_index) ?? 0) + 1);
    }
    return counts;
  }, [steps]);

  // 左气泡和右 YAML 用同一份分块：每块高度至少是它包含的 YAML 行数 × 行高
  const blocks = useMemo(
    () =>
      rows.map((row) => {
        const stepKey = row.step
          ? `step-${row.step.case_index}-${row.step.index}`
          : row.lifecycle
            ? lifecycleKey(row.lifecycle)
            : null;
        const key = stepKey ?? `row-${row.lines[0]?.no ?? 0}`;
        return {
          key,
          row,
          stepKey,
          minHeight: Math.max(LINE_HEIGHT, row.lines.length * LINE_HEIGHT),
        };
      }),
    [rows],
  );

  const activeStepKey =
    highlightKey?.startsWith('step-') || highlightKey?.startsWith('lifecycle-')
      ? highlightKey
      : null;
  const activeCaseKey = highlightKey?.startsWith('case-') ? highlightKey : null;
  const activeLineNos = useMemo(() => {
    const nos = new Set<number>();
    for (const row of rows) {
      const key = row.step
        ? `step-${row.step.case_index}-${row.step.index}`
        : row.lifecycle
          ? lifecycleKey(row.lifecycle)
          : null;
      if (!key) continue;
      if (
        key === activeStepKey ||
        (row.step && activeCaseKey === `case-${row.step.case_index}`)
      ) {
        row.lines.forEach((line) => nos.add(line.no));
      }
    }
    return nos;
  }, [rows, activeStepKey, activeCaseKey]);

  const bubblesRef = useRef<HTMLDivElement>(null);
  const yamlBodyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement | null>(null) as {
    current: HTMLDivElement | null;
  };
  const linksRef = useRef<SVGGElement>(null);
  const linkFrame = useRef<number | null>(null);
  // 只跟随「用户最后操作的那一栏」，避免程序滚动触发的 scroll 事件反过来拉扯
  const activeSide = useRef<'bubbles' | 'yaml'>('bubbles');

  // 气泡内容可能比 YAML 行块更高：量出实际高度，把右侧对应块撑到同高
  const [blockHeights, setBlockHeights] = useState<Record<string, number>>({});
  useEffect(() => {
    const box = bubblesRef.current;
    if (!box) return;
    const measure = () => {
      const next: Record<string, number> = {};
      box.querySelectorAll<HTMLElement>('[data-block-key]').forEach((node) => {
        const key = node.dataset.blockKey;
        if (key) next[key] = node.offsetHeight;
      });
      setBlockHeights((prev) => {
        const nextKeys = Object.keys(next);
        const same =
          nextKeys.length === Object.keys(prev).length &&
          nextKeys.every((key) => prev[key] === next[key]);
        return same ? prev : next;
      });
      updateLinks();
    };
    measure();
    const observer = new ResizeObserver(measure);
    box
      .querySelectorAll<HTMLElement>('[data-block-key]')
      .forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [blocks]);

  useEffect(() => {
    updateLinks();
    window.addEventListener('resize', updateLinks);
    return () => window.removeEventListener('resize', updateLinks);
  }, [blocks]);

  /** 气泡右侧到对应 YAML 块的连接曲线，随滚动重画。 */
  const updateLinks = () => {
    if (linkFrame.current) cancelAnimationFrame(linkFrame.current);
    linkFrame.current = requestAnimationFrame(() => {
      linkFrame.current = null;
      const panel = panelRef.current;
      const box = bubblesRef.current;
      const body = yamlBodyRef.current;
      const group = linksRef.current;
      const svg = group?.ownerSVGElement;
      if (!panel || !box || !body || !group || !svg) return;
      const panelRect = panel.getBoundingClientRect();
      svg.setAttribute('viewBox', `0 0 ${panelRect.width} ${panelRect.height}`);
      group.replaceChildren();
      // 只连步骤气泡与生命周期气泡；普通前置配置、用例标题块不画线
      box
        .querySelectorAll<HTMLElement>(
          '[data-block-key^="step-"], [data-block-key^="lifecycle-"]',
        )
        .forEach((bubble) => {
        const key = bubble.dataset.blockKey;
        const target = key
          ? body.querySelector<HTMLElement>(`[data-yaml-key="${key}"]`)
          : null;
        if (!key || !target) return;
        const b = bubble.getBoundingClientRect();
        const firstLine = target.querySelector<HTMLElement>('.qa-yaml-line');
        if (b.bottom < panelRect.top || b.top > panelRect.bottom) return;
        const clampY = (value: number) =>
          Math.min(Math.max(value, panelRect.top), panelRect.bottom) - panelRect.top;
        const x1 = b.right - panelRect.left;
        const y1 = clampY(b.top + b.height / 2);
        // 终点精确落在该步骤第一行的 `-` 字符上（跳过行首缩进空格）
        const textEl = firstLine?.querySelector<HTMLElement>('.qa-yaml-text');
        const node = textEl?.firstChild;
        let x2: number;
        let y2: number;
        if (textEl && node && node.nodeType === Node.TEXT_NODE) {
          const raw = node.textContent ?? '';
          const indent = raw.length - raw.trimStart().length;
          const range = document.createRange();
          range.setStart(node, indent);
          range.setEnd(node, Math.min(indent + 1, raw.length));
          const charRect = range.getBoundingClientRect();
          x2 = charRect.left - panelRect.left;
          y2 = clampY(charRect.top + charRect.height / 2);
        } else {
          const lineRect = (textEl ?? firstLine ?? target).getBoundingClientRect();
          x2 = lineRect.left - panelRect.left;
          y2 = clampY(lineRect.top + lineRect.height / 2);
        }
        if (x2 <= x1) return;
        const midX = (x1 + x2) / 2;
        // 两端高度相同，控制点上下错开一点，连成明显的 S 形
        const bend = 7;
        const path = document.createElementNS(
          'http://www.w3.org/2000/svg',
          'path',
        );
        path.setAttribute(
          'd',
          `M ${x1} ${y1} C ${midX} ${y1 - bend}, ${midX} ${y2 + bend}, ${x2} ${y2}`,
        );
        if (key === activeStepKey) path.classList.add('is-active');
        group.appendChild(path);
      });
    });
  };

  /** 两栏块一一等高，按滚动比例跟手同步；只响应最后操作的那一栏。 */
  const syncScroll = (from: 'bubbles' | 'yaml') => {
    updateLinks();
    if (activeSide.current !== from) return;
    const box = bubblesRef.current;
    const body = yamlBodyRef.current;
    if (!box || !body) return;
    const source = from === 'bubbles' ? box : body;
    const target = from === 'bubbles' ? body : box;
    const sourceMax = source.scrollHeight - source.clientHeight;
    const targetMax = target.scrollHeight - target.clientHeight;
    if (sourceMax <= 0 || targetMax <= 0) return;
    const next = (source.scrollTop / sourceMax) * targetMax;
    if (Math.abs(target.scrollTop - next) < 1) return;
    target.scrollTop = next;
  };

  // 目录/气泡跳转后，两个面板各自滚到对应位置
  useEffect(() => {
    if (!highlightKey) return;
    updateLinks();
    if (activeStepKey) {
      document
        .getElementById(activeStepKey)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (activeLineNos.size) {
      document
        .getElementById(`yaml-line-${Math.min(...activeLineNos)}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightKey]);

  const set = (step: Step, patch: Partial<StepOption>) => {
    const key = `${step.case_index}:${step.index}`;
    onOptionChange(key, { ...(options[key] ?? {}), ...patch });
  };

  const setPanelRef = (node: HTMLDivElement | null) => {
    panelRef.current = node;
    // stepSplit 只需要同一块容器的宽度，复用同一个 DOM 引用
    (stepSplit.containerRef as { current: HTMLDivElement | null }).current = node;
  };

  return (
    <div className="qa-step-panel" ref={setPanelRef}>
      <svg className="qa-step-links" aria-hidden="true">
        <g ref={linksRef} />
      </svg>
      <div className="qa-step-pane" style={{ flex: `0 0 ${stepSplit.percent}%` }}>
        <div className="qa-step-head">
          <span className="qa-step-yaml-title">{t('步骤')}</span>
          <Space size={4} align="center">
            <span className="qa-step-count">
              {t('{cases} 个用例 · {steps} 步', {
                cases: caseCount,
                steps: steps.length,
              })}
            </span>
            <Popover
              trigger="click"
              placement="bottomLeft"
              title={t('Midscene 1.18.2 YAML 支持项')}
              content={<YamlSupportReference />}
            >
              <Button
                type="text"
                size="small"
                className="qa-step-ref-btn"
                icon={<InfoCircleOutlined />}
                aria-label={t('查看 Midscene YAML 支持项')}
              />
            </Popover>
          </Space>
        </div>
        <div
          ref={bubblesRef}
          className="qa-step-bubbles"
          onScroll={() => syncScroll('bubbles')}
          onPointerEnter={() => {
            activeSide.current = 'bubbles';
          }}
          onWheel={() => {
            activeSide.current = 'bubbles';
          }}
          onTouchStart={() => {
            activeSide.current = 'bubbles';
          }}
        >
          {blocks.map(({ key, row, stepKey, minHeight }) => {
            if (stepKey && row.lifecycle) {
              const step = row.lifecycle;
              const tone = LIFECYCLE_PHASE_COLORS[step.phase];
              const active = activeStepKey === stepKey;
              return (
                <div
                  key={key}
                  id={stepKey}
                  data-block-key={key}
                  className={`qa-step-bubble is-lifecycle${active ? ' is-active' : ''}`}
                  style={{ minHeight }}
                  onClick={() => onSelectStep?.(stepKey)}
                >
                  <div className="qa-step-bubble-head">
                    <Select
                      className="qa-lifecycle-select"
                      size="small"
                      value={step.phase}
                      options={LIFECYCLE_PHASES.map((phase) => ({
                        value: phase,
                        label: `${phase} · ${t(LIFECYCLE_PHASE_SHORT[phase])}`,
                      }))}
                      popupMatchSelectWidth={false}
                      disabled={!onChangeStepPhase}
                      onChange={(phase) =>
                        onChangeStepPhase?.(step, phase as LifecyclePhase)
                      }
                    />
                    <Tooltip title={t(LIFECYCLE_PHASE_HELP[step.phase])}>
                      <InfoCircleOutlined className="qa-step-info" />
                    </Tooltip>
                    <span
                      className="qa-step-kind"
                      style={{ color: tone, background: `${tone}1f` }}
                    >
                      {stepKindLabel(step.kind)}
                    </span>
                    <span className="qa-step-ordinal">#{step.index + 1}</span>
                    {onRemoveStep && (
                      <span className="qa-step-bubble-head-right">
                        <RemoveStepButton
                          onConfirm={() => onRemoveStep(step)}
                        />
                      </span>
                    )}
                  </div>
                  <div className="qa-step-bubble-text">{step.text}</div>
                  {onReplaceStep && (
                    <StepRawEditor
                      yaml={yaml}
                      steps={steps}
                      lifecycle={lifecycle}
                      step={step}
                      onApply={onReplaceStep}
                    />
                  )}
                </div>
              );
            }
            if (stepKey && row.step) {
              const step = row.step;
              const opt = options[`${step.case_index}:${step.index}`] ?? {};
              const tone = STEP_COLORS[step.case_index % STEP_COLORS.length];
              const active =
                activeStepKey === stepKey ||
                activeCaseKey === `case-${step.case_index}`;
              return (
                <div
                  key={key}
                  id={stepKey}
                  data-block-key={key}
                  className={`qa-step-bubble${active ? ' is-active' : ''}`}
                  style={{ minHeight }}
                  onClick={() => onSelectStep?.(stepKey)}
                >
                  <div className="qa-step-bubble-head">
                    <span
                      className="qa-step-kind"
                      style={{ color: tone, background: `${tone}1f` }}
                    >
                      {stepKindLabel(step.kind)}
                    </span>
                    <span className="qa-step-ordinal">#{step.index + 1}</span>
                    <span className="qa-step-bubble-head-right">
                      {onDebugStep && (
                        <Button
                          className="qa-step-trial"
                          size="small"
                          type="text"
                          icon={<BugOutlined />}
                          onClick={() => onDebugStep(step)}
                        >
                          {t('调试')}
                        </Button>
                      )}
                      {onRemoveStep && (
                        <RemoveStepButton
                          onConfirm={() => onRemoveStep(step)}
                          disabled={
                            (caseStepCounts.get(step.case_index) ?? 0) <= 1
                          }
                          disabledReason={t(
                            '每条用例至少保留一个步骤；如需删除请直接修改右侧 YAML',
                          )}
                        />
                      )}
                    </span>
                  </div>
                  <div className="qa-step-bubble-text">{step.text}</div>
                  <StepOptions
                    step={step}
                    value={opt}
                    datasources={datasources}
                    files={files}
                    onChange={(patch) => set(step, patch)}
                    onImagesChange={(target, keys) => {
                      if (!onReplaceStep) return;
                      const block = stepBlockText(yaml, target, steps);
                      onReplaceStep(
                        target,
                        setStepImages(block, target, keys),
                      );
                    }}
                  />
                  {onReplaceStep && (
                    <StepRawEditor
                      yaml={yaml}
                      steps={steps}
                      lifecycle={lifecycle}
                      step={step}
                      onApply={onReplaceStep}
                    />
                  )}
                </div>
              );
            }
            if (row.caseName) {
              const caseIndex = row.caseIndex ?? 0;
              const tone = STEP_COLORS[caseIndex % STEP_COLORS.length];
              return (
                <div
                  key={key}
                  id={`case-${caseIndex}`}
                  data-block-key={key}
                  className={`qa-step-group-title${
                    activeCaseKey === `case-${caseIndex}` ? ' is-active' : ''
                  }`}
                  style={{ minHeight }}
                >
                  <span
                    className="qa-step-group-index"
                    style={{ background: `${tone}22`, color: tone }}
                  >
                    {caseIndex + 1}
                  </span>
                  <span className="qa-step-group-name">{row.caseName}</span>
                </div>
              );
            }
            return (
              <div
                key={key}
                data-block-key={key}
                className="qa-step-filler"
                style={{ minHeight }}
              />
            );
          })}
        </div>
      </div>

      <div
        className="qa-split-handle"
        {...stepSplit.handleProps}
        style={{ color: token.colorTextTertiary }}
        aria-label={t('调整步骤宽度')}
      />

      <div
        className={`qa-step-yaml${
          validation ? (validation.ok ? ' is-ok' : ' is-error') : ''
        }`}
      >
        <div className="qa-step-yaml-head">
          <Space size={6}>
            <span className="qa-step-yaml-title">{t('YAML')}</span>
            {validation?.ok && (
              <Tag color="success" style={{ marginInlineEnd: 0 }}>
                {t('{n} 个用例', { n: validation.case_count })}
              </Tag>
            )}
            {validation && !validation.ok && (
              <Tooltip
                title={
                  <ul style={{ margin: 0, paddingLeft: 16 }}>
                    {validation.errors.map((error, index) => (
                      <li key={index}>{error}</li>
                    ))}
                  </ul>
                }
              >
                <Tag color="error" style={{ marginInlineEnd: 0 }}>
                  {t('校验不通过')}
                </Tag>
              </Tooltip>
            )}
          </Space>
          {onClearYaml && (
            <Tooltip title={t('清空 YAML')}>
              <Button
                type="text"
                size="small"
                icon={<DeleteOutlined />}
                onClick={onClearYaml}
              />
            </Tooltip>
          )}
        </div>
        <div
          ref={yamlBodyRef}
          className="qa-step-yaml-body"
          onScroll={() => syncScroll('yaml')}
          onPointerEnter={() => {
            activeSide.current = 'yaml';
          }}
          onWheel={() => {
            activeSide.current = 'yaml';
          }}
          onTouchStart={() => {
            activeSide.current = 'yaml';
          }}
        >
          {blocks.map(({ key, row, minHeight }) => (
            <div
              key={key}
              data-yaml-key={key}
              className="qa-yaml-block"
              style={{ minHeight: blockHeights[key] ?? minHeight }}
            >
              {row.lines.map((line) => (
                <div
                  key={line.no}
                  id={`yaml-line-${line.no}`}
                  className={`qa-yaml-line${
                    activeLineNos.has(line.no) ? ' is-active' : ''
                  }`}
                >
                  <span className="qa-yaml-no">{line.no}</span>
                  <span className="qa-yaml-text">{line.text || ' '}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Midscene 1.18.2 YAML 支持项速查：点顶部信息图标打开，逐项悬停看含义与使用场景。 */
function YamlSupportReference() {
  return (
    <div className="qa-yaml-ref">
      {YAML_SUPPORT_GROUPS.map((group) => (
        <div key={group.title} className="qa-yaml-ref-group">
          <div className="qa-yaml-ref-group-title">{t(group.title)}</div>
          {group.items.map((item) => (
            <div key={item.label} className="qa-yaml-ref-row">
              <span className="qa-yaml-ref-name">
                {item.code ? (
                  <code>{item.label}</code>
                ) : (
                  <span>{t(item.label)}</span>
                )}
                <Tooltip title={t(item.help)}>
                  <InfoCircleOutlined className="qa-step-info" />
                </Tooltip>
              </span>
              <span className="qa-yaml-ref-short">{t(item.short)}</span>
            </div>
          ))}
        </div>
      ))}
      <div className="qa-yaml-ref-note">{t(YAML_SUPPORT_NOTE)}</div>
    </div>
  );
}

/** 框架原生节点 / 生命周期步骤的通用参数编辑：直接编辑该步骤的 YAML 片段。 */
function StepRawEditor({
  yaml,
  steps,
  lifecycle = [],
  step,
  onApply,
}: {
  yaml: string;
  steps: Step[];
  lifecycle?: LifecycleStep[];
  step: EditableStep;
  onApply: (step: EditableStep, text: string) => void;
}) {
  const initial = stepBlockText(yaml, step, steps, lifecycle);
  const [text, setText] = useState(initial);
  useEffect(() => {
    setText(initial);
  }, [initial]);

  return (
    <Collapse
      size="small"
      ghost
      style={{ marginTop: 6 }}
      items={[
        {
          key: 'raw',
          label: t('参数（YAML）'),
          children: (
            <Space direction="vertical" size={6} style={{ width: '100%' }}>
              <Input.TextArea
                value={text}
                onChange={(event) => setText(event.target.value)}
                autoSize={{ minRows: 4, maxRows: 14 }}
                style={{
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  fontSize: 12,
                }}
              />
              <Button size="small" type="primary" onClick={() => onApply(step, text)}>
                {t('应用参数')}
              </Button>
            </Space>
          ),
        },
      ]}
    />
  );
}

const IMAGE_KINDS = new Set(['aiAct', 'aiAssert', 'aiWaitFor', 'aiQuery']);

function StepOptions({
  step,
  value,
  datasources,
  files,
  onChange,
  onImagesChange,
}: {
  step: Step;
  value: StepOption;
  datasources: ProjectDataSource[];
  files: ProjectFile[];
  onChange: (patch: Partial<StepOption>) => void;
  onImagesChange: (step: Step, keys: string[]) => void;
}) {
  const imageKeys = (step.images ?? [])
    .map((image) =>
      typeof image?.url === 'string' ? image.url.replace(/^asset:/, '') : '',
    )
    .filter(Boolean);
  if (!STEP_FIELD_KINDS.has(step.kind)) {
    return null;
  }
  if (step.kind === 'capture') {
    return (
      <CaptureFields
        step={step}
        value={value}
        datasources={datasources}
        onChange={onChange}
      />
    );
  }
  if (step.kind === 'dbAssert') {
    return (
      <DbAssertFields
        step={step}
        value={value}
        datasources={datasources}
        onChange={onChange}
      />
    );
  }
  if (step.kind === 'apiRequest') {
    return (
      <ApiRequestFields step={step} value={value} onChange={onChange} />
    );
  }
  if (step.kind === 'upload') {
    const filesValue =
      value.files ??
      value.file ??
      (step.files?.length ? step.files.join(', ') : (step.file ?? ''));
    return (
      <Space direction="vertical" size={2} style={{ marginTop: 4, width: '100%' }}>
        <Input
          size="small"
          placeholder={t('上传动作描述（prompt）')}
          value={value.prompt ?? step.prompt ?? step.text}
          onChange={(event) => onChange({ prompt: event.target.value })}
        />
        <Input
          size="small"
          placeholder={t('文件 key，多个用逗号分隔')}
          value={filesValue}
          onChange={(event) => onChange({ files: event.target.value, file: undefined })}
        />
      </Space>
    );
  }
  if (step.kind === 'download') {
    return (
      <Space direction="vertical" size={2} style={{ marginTop: 4, width: '100%' }}>
        <Input
          size="small"
          placeholder={t('触发下载的动作（trigger）')}
          value={value.trigger ?? step.trigger ?? step.text}
          onChange={(event) => onChange({ trigger: event.target.value })}
        />
        <Space size={6} wrap>
          <Input
            size="small"
            style={{ width: 190 }}
            placeholder={t('期望文件名（可选）')}
            value={value.filename ?? step.filename ?? ''}
            onChange={(event) => onChange({ filename: event.target.value })}
          />
          <InputNumber
            size="small"
            min={0}
            style={{ width: 120 }}
            placeholder={t('最小字节')}
            value={value.minBytes ?? step.minBytes ?? undefined}
            onChange={(minBytes) => onChange({ minBytes })}
          />
          <InputNumber
            size="small"
            min={1000}
            max={600000}
            step={1000}
            style={{ width: 140 }}
            placeholder={t('超时 ms')}
            value={value.timeoutMs ?? step.timeoutMs ?? undefined}
            onChange={(timeoutMs) => onChange({ timeoutMs })}
          />
          <Input
            size="small"
            style={{ width: 190 }}
            placeholder={t('保存文件名（可选）')}
            value={value.saveAs ?? step.saveAs ?? ''}
            onChange={(event) => onChange({ saveAs: event.target.value })}
          />
        </Space>
      </Space>
    );
  }
  return (
    <Space direction="vertical" size={2} style={{ marginTop: 4, width: '100%' }}>
      {step.kind === 'aiAct' && (
        <Space size={8} wrap>
          <span style={{ fontSize: 11 }}>
            <Tooltip title={t('仅纯导航或静态元素点击可开；读取或操作会变化的数据、验证动态结果时必须关闭')}>
              <span>{t('缓存')}</span>
            </Tooltip>{' '}
            <Switch
              size="small"
              checked={value.cache ?? step.cacheable ?? false}
              onChange={(checked) => onChange({ cache: checked })}
            />
          </span>
          <span style={{ fontSize: 11 }}>
            {t('深度定位')}{' '}
            <Switch
              size="small"
              checked={value.deep ?? step.deepLocate ?? false}
              onChange={(checked) => onChange({ deep: checked })}
            />
          </span>
          <Select
            size="small"
            style={{ width: 96 }}
            value={value.effort ?? step.effort ?? 'balance'}
            options={[
              { value: 'fast', label: 'fast' },
              { value: 'balance', label: 'balance' },
              { value: 'deepThink', label: 'deepThink' },
            ]}
            onChange={(effort) => onChange({ effort })}
          />
        </Space>
      )}
      {step.kind === 'aiWaitFor' && (
        <InputNumber
          size="small"
          min={1000}
          max={600000}
          step={1000}
          style={{ width: 140 }}
          placeholder={t('超时 ms（默认 15000）')}
          value={value.timeoutMs ?? step.timeoutMs ?? undefined}
          onChange={(timeoutMs) => onChange({ timeoutMs })}
        />
      )}
      {step.kind === 'aiAssert' && (
        <Input
          size="small"
          placeholder={t('失败文案（可选）')}
          value={value.message ?? step.message ?? ''}
          onChange={(event) => onChange({ message: event.target.value })}
        />
      )}
      <Input
        size="small"
        placeholder={t('单步上下文 / 额外约束（可选）')}
        value={value.context ?? step.context ?? ''}
        onChange={(event) => onChange({ context: event.target.value })}
      />
      {IMAGE_KINDS.has(step.kind) && (
        <Space size={4} wrap align="center">
          <span style={{ fontSize: 11 }}>{t('参考图')}</span>
          <Select
            mode="multiple"
            size="small"
            allowClear
            style={{ minWidth: 220, maxWidth: 320 }}
            placeholder={t('选择当前环境的测试文件')}
            value={imageKeys}
            options={files.map((file) => ({
              value: file.key,
              label: `${file.key}（${file.original_name}）`,
            }))}
            disabled={!files.length}
            onChange={(keys) => onImagesChange(step, keys as string[])}
          />
          {!files.length && (
            <span style={{ fontSize: 11, color: '#999' }}>
              {t('该环境还没有上传测试文件')}
            </span>
          )}
        </Space>
      )}
    </Space>
  );
}