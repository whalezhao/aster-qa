import test from 'node:test';
import assert from 'node:assert/strict';
import {
  yamlRows,
  moveLifecycleStep,
  stepBlockText,
  replaceStepBlock,
  removeStepBlock,
  previewStepOptions,
  guessCaseName,
  initialCaseName,
  yamlCaseName,
} from '../.test-build/lib/caseYaml.js';

const steps = [
  {
    case: '登录成功',
    case_index: 0,
    index: 0,
    kind: 'aiAct',
    text: '打开登录页',
  },
  {
    case: '登录成功',
    case_index: 0,
    index: 1,
    kind: 'aiAssert',
    text: '看到首页',
  },
  {
    case: '搜索结果',
    case_index: 1,
    index: 0,
    kind: 'aiAct',
    text: '按参考图操作',
  },
];

const lifecycle = [
  { phase: 'beforeAll', index: 0, kind: 'gotoUrl', text: '${BASE_URL}' },
  { phase: 'beforeEach', index: 0, kind: 'aiAct', text: '准备登录数据' },
  { phase: 'afterEach', index: 0, kind: 'capture', text: '' },
  { phase: 'afterAll', index: 0, kind: 'aiAssert', text: '清理完成' },
];

const fullYaml = `beforeAll:
  - gotoUrl: \${BASE_URL}

beforeEach:
  - aiAct: 准备登录数据

cases:
  - name: 登录成功
    steps:
      - aiAct: 打开登录页
      - aiAssert: 看到首页
  - name: 搜索结果
    steps:
      - aiAct:
          prompt:
            prompt: 按参考图操作
            images:
              - name: REF
                url: asset:REF

afterEach:
  - capture:
      name: ORDER_NO
      selector: "#order-no"

afterAll:
  - aiAssert: 清理完成`;

test('yamlRows maps lifecycle and case steps inside their own sections', () => {
  const rows = yamlRows(fullYaml, steps, lifecycle);
  const life = (phase) => rows.find((row) => row.lifecycle?.phase === phase);
  assert.equal(life('beforeAll').lines[0].text, '  - gotoUrl: ${BASE_URL}');
  assert.equal(life('beforeEach').lines[0].text, '  - aiAct: 准备登录数据');
  assert.equal(life('beforeEach').lifecycle.kind, 'aiAct');
  assert.equal(life('afterEach').lines[0].text, '  - capture:');

  // beforeEach 里的 aiAct 与用例里的 aiAct 同名，不能串位
  const caseRows = rows.filter((row) => row.step);
  assert.equal(caseRows.length, steps.length);
  assert.deepEqual(
    caseRows.map((row) => [row.step.case_index, row.step.index, row.lines[0].text]),
    [
      [0, 0, '      - aiAct: 打开登录页'],
      [0, 1, '      - aiAssert: 看到首页'],
      [1, 0, '      - aiAct:'],
    ],
  );
  // 结构化 prompt 里的嵌套 `- name: REF` 不能当成 case 标题
  assert.deepEqual(
    rows.filter((row) => row.caseName).map((row) => row.caseName),
    ['登录成功', '搜索结果'],
  );
  // 生命周期行不占 caseIndex
  assert.equal(life('beforeAll').caseIndex, undefined);
  assert.equal(life('afterAll').caseIndex, undefined);
  // 用例标题行只有 `- name:` 那一块
  const titles = rows.filter((row) => row.caseName);
  assert.deepEqual(titles[0].lines.map((line) => line.text), ['  - name: 登录成功', '    steps:']);
  // 分块不丢行、不重复行：右侧 YAML 仍然逐行一一对应
  const flat = rows.flatMap((row) => row.lines);
  assert.deepEqual(flat.map((line) => line.text), fullYaml.split('\n'));
  assert.deepEqual(flat.map((line) => line.no), fullYaml.split('\n').map((_, i) => i + 1));
});

test('yamlRows still maps case steps when lifecycle is not provided', () => {
  const rows = yamlRows(fullYaml, steps);
  const caseRows = rows.filter((row) => row.step);
  assert.equal(caseRows.length, steps.length);
  assert.equal(caseRows[0].lines[0].text, '      - aiAct: 打开登录页');
  assert.equal(rows.some((row) => row.lifecycle), false);
});

test('stepBlockText and replaceStepBlock work on lifecycle and nested case steps', () => {
  const target = lifecycle[1];
  assert.equal(
    stepBlockText(fullYaml, target, steps, lifecycle),
    '  - aiAct: 准备登录数据',
  );
  const updated = replaceStepBlock(
    fullYaml,
    target,
    steps,
    '  - aiAct: 修改后的准备步骤',
    lifecycle,
  );
  assert.match(updated, /beforeEach:\n  - aiAct: 修改后的准备步骤\n/);
  assert.match(updated, /gotoUrl: \$\{BASE_URL\}/);

  const nested = steps[2];
  const block = stepBlockText(fullYaml, nested, steps, lifecycle);
  assert.match(block, /- name: REF/);
  assert.match(block, /asset:REF/);
  assert.doesNotMatch(block, /afterEach:/);
});

test('moveLifecycleStep moves a step into a new beforeAll and preserves content', () => {
  const yaml = `beforeEach:
  - gotoUrl: \${BASE_URL}
  - aiAct:
      prompt: 准备 \${ACCOUNT} / \${{PASSWORD}}
      options:
        cacheable: false

cases:
  - name: "登录成功"
    steps:
      - aiAct: 打开登录页`;
  const moved = moveLifecycleStep(yaml, 'beforeEach', 1, 'beforeAll');
  const expected = `beforeAll:
  - aiAct:
      prompt: 准备 \${ACCOUNT} / \${{PASSWORD}}
      options:
        cacheable: false

beforeEach:
  - gotoUrl: \${BASE_URL}

cases:
  - name: "登录成功"
    steps:
      - aiAct: 打开登录页`;
  assert.equal(moved, expected);
  assert.match(moved, /name: "登录成功"/);
  assert.match(moved, /\$\{ACCOUNT\}/);
  assert.match(moved, /\${{PASSWORD}}/);
});

test('moveLifecycleStep removes an emptied phase header and reindents to target', () => {
  const yaml = `beforeAll:
    - gotoUrl: \${BASE_URL}
beforeEach:
  - aiAssert: 清理
cases:
  - name: A
    steps:
      - aiAct: x`;
  const moved = moveLifecycleStep(yaml, 'beforeEach', 0, 'beforeAll');
  assert.equal(moved, `beforeAll:
    - gotoUrl: \${BASE_URL}
    - aiAssert: 清理
cases:
  - name: A
    steps:
      - aiAct: x`);
  assert.doesNotMatch(moved, /beforeEach:/);
});

test('moveLifecycleStep appends a new afterAll after cases and keeps placeholders', () => {
  const yaml = `beforeAll:
  - gotoUrl: \${BASE_URL}

cases:
  - name: A
    steps:
      - aiAct: x`;
  const moved = moveLifecycleStep(yaml, 'beforeAll', 0, 'afterAll');
  assert.equal(moved, `cases:
  - name: A
    steps:
      - aiAct: x

afterAll:
  - gotoUrl: \${BASE_URL}`);
  assert.doesNotMatch(moved, /beforeAll:/);
});

test('moveLifecycleStep inserts into an existing target and leaves other steps intact', () => {
  const yaml = `beforeEach:
  - aiAct: 第一条
  - aiAct: 第二条
cases:
  - name: A
    steps:
      - aiAct: x
afterEach:
  - aiAssert: 已有清理`;
  const moved = moveLifecycleStep(yaml, 'beforeEach', 0, 'afterEach');
  assert.equal(
    moved,
    `beforeEach:
  - aiAct: 第二条
cases:
  - name: A
    steps:
      - aiAct: x
afterEach:
  - aiAssert: 已有清理
  - aiAct: 第一条`,
  );
});

test('moveLifecycleStep handles moving back and forth between phases', () => {
  const yaml = `beforeEach:
  - gotoUrl: \${BASE_URL}
cases:
  - name: A
    steps:
      - aiAct: x`;
  const toBeforeAll = moveLifecycleStep(yaml, 'beforeEach', 0, 'beforeAll');
  assert.match(toBeforeAll, /^beforeAll:\n  - gotoUrl: \$\{BASE_URL\}/);
  const back = moveLifecycleStep(toBeforeAll, 'beforeAll', 0, 'beforeEach');
  assert.match(back, /^beforeEach:\n  - gotoUrl: \$\{BASE_URL\}\n\ncases:/);
  assert.doesNotMatch(back, /beforeAll:/);
  // 再次移动应与第一次结果一致（格式已稳定）
  assert.equal(moveLifecycleStep(back, 'beforeEach', 0, 'beforeAll'), toBeforeAll);
});

test('moveLifecycleStep inserts into a target phase header with inline comment', () => {
  const yaml = `beforeAll:
  - gotoUrl: \${BASE_URL}
beforeEach: # 流程
cases:
  - name: A
    steps:
      - aiAct: x`;
  assert.equal(
    moveLifecycleStep(yaml, 'beforeAll', 0, 'beforeEach'),
    `beforeEach: # 流程
  - gotoUrl: \${BASE_URL}
cases:
  - name: A
    steps:
      - aiAct: x`,
  );

  const inlineEmpty = `beforeAll:
  - gotoUrl: \${BASE_URL}
beforeEach: [] # 注释
cases:
  - name: A
    steps:
      - aiAct: x`;
  assert.equal(
    moveLifecycleStep(inlineEmpty, 'beforeAll', 0, 'beforeEach'),
    `beforeEach: # 注释
  - gotoUrl: \${BASE_URL}
cases:
  - name: A
    steps:
      - aiAct: x`,
  );
});

test('moveLifecycleStep keeps or cleans source phase header inline comment', () => {
  const twoSteps = `beforeEach: # 准备流程
  - aiAct: 第一条
  - aiAct: 第二条
cases:
  - name: A
    steps:
      - aiAct: x`;
  assert.equal(
    moveLifecycleStep(twoSteps, 'beforeEach', 0, 'afterAll'),
    `beforeEach: # 准备流程
  - aiAct: 第二条
cases:
  - name: A
    steps:
      - aiAct: x

afterAll:
  - aiAct: 第一条`,
  );

  const oneStep = `beforeEach: # 准备流程
  - gotoUrl: \${BASE_URL}
cases:
  - name: A
    steps:
      - aiAct: x`;
  assert.equal(
    moveLifecycleStep(oneStep, 'beforeEach', 0, 'beforeAll'),
    `beforeAll:
  - gotoUrl: \${BASE_URL}

cases:
  - name: A
    steps:
      - aiAct: x`,
  );
});

test('moveLifecycleStep returns the original text for no-op or invalid moves', () => {
  const yaml = `beforeEach:
  - gotoUrl: \${BASE_URL}
cases:
  - name: A
    steps:
      - aiAct: x`;
  assert.equal(moveLifecycleStep(yaml, 'beforeEach', 0, 'beforeEach'), yaml);
  assert.equal(moveLifecycleStep(yaml, 'beforeEach', 9, 'beforeAll'), yaml);
  assert.equal(moveLifecycleStep(yaml, 'afterEach', 0, 'beforeAll'), yaml);
});

test('removeStepBlock deletes a regular step and keeps YAML aligned', () => {
  const removed = removeStepBlock(fullYaml, steps[0], steps, lifecycle);
  assert.equal(
    removed,
    fullYaml.replace('      - aiAct: 打开登录页\n', ''),
  );
  assert.doesNotMatch(removed, /打开登录页/);
  assert.match(removed, /- name: 登录成功/);
  assert.match(removed, /- aiAssert: 看到首页/);
  assert.match(removed, /gotoUrl: \$\{BASE_URL\}/);
  assert.match(removed, /asset:REF/);

  // 删掉后剩余步骤重新编号，气泡与 YAML 节点仍一一对齐、行号刷新
  const remaining = [
    { ...steps[1], index: 0 },
    steps[2],
  ];
  const rows = yamlRows(removed, remaining, lifecycle);
  const caseRows = rows.filter((row) => row.step);
  assert.deepEqual(
    caseRows.map((row) => [row.step.case_index, row.step.index, row.lines[0].text]),
    [
      [0, 0, '      - aiAssert: 看到首页'],
      [1, 0, '      - aiAct:'],
    ],
  );
  assert.deepEqual(
    rows.flatMap((row) => row.lines.map((line) => line.text)),
    removed.split('\n'),
  );
  assert.deepEqual(
    rows.flatMap((row) => row.lines.map((line) => line.no)),
    removed.split('\n').map((_, i) => i + 1),
  );
});

test('removeStepBlock deletes a nested multiline node as a whole block', () => {
  const yaml = `cases:
  - name: 搜索结果
    steps:
      - aiAct:
          prompt:
            prompt: 按参考图操作 \${KEYWORD}
            images:
              - name: REF
                url: asset:REF
          timeout: 10000
      - aiAssert: 搜索完成`;
  const nestedSteps = [
    {
      case: '搜索结果',
      case_index: 0,
      index: 0,
      kind: 'aiAct',
      text: '按参考图操作',
    },
    {
      case: '搜索结果',
      case_index: 0,
      index: 1,
      kind: 'aiAssert',
      text: '搜索完成',
    },
  ];
  const removed = removeStepBlock(yaml, nestedSteps[0], nestedSteps);
  assert.equal(
    removed,
    `cases:
  - name: 搜索结果
    steps:
      - aiAssert: 搜索完成`,
  );
});

test('removeStepBlock deletes a lifecycle step and drops an emptied phase header', () => {
  const removed = removeStepBlock(fullYaml, lifecycle[1], steps, lifecycle);
  assert.equal(
    removed,
    fullYaml.replace('beforeEach:\n  - aiAct: 准备登录数据\n\n', ''),
  );
  assert.doesNotMatch(removed, /beforeEach:/);
  assert.match(removed, /beforeAll:\n  - gotoUrl: \$\{BASE_URL\}/);
  assert.match(removed, /afterEach:/);
  assert.match(removed, /afterAll:/);

  // 阶段内还有别的步骤时只删当前步，阶段头保留
  const multiYaml = `beforeEach:
  - aiAct: 第一条
  - aiAct: 第二条
cases:
  - name: A
    steps:
      - aiAct: x`;
  const multiLifecycle = [
    { phase: 'beforeEach', index: 0, kind: 'aiAct', text: '第一条' },
    { phase: 'beforeEach', index: 1, kind: 'aiAct', text: '第二条' },
  ];
  const oneStep = [{ case: 'A', case_index: 0, index: 0, kind: 'aiAct', text: 'x' }];
  assert.equal(
    removeStepBlock(multiYaml, multiLifecycle[0], oneStep, multiLifecycle),
    `beforeEach:
  - aiAct: 第二条
cases:
  - name: A
    steps:
      - aiAct: x`,
  );
});

test('removeStepBlock refuses to empty a case steps list', () => {
  const yaml = `cases:
  - name: A
    steps:
      - aiAct: x`;
  const oneStep = [{ case: 'A', case_index: 0, index: 0, kind: 'aiAct', text: 'x' }];
  assert.equal(removeStepBlock(yaml, oneStep[0], oneStep), yaml);
});

test('removeStepBlock preserves comments, indentation and placeholders around the block', () => {
  const yaml = `# 顶部注释
cases:
  - name: A
    steps:
      # 保留的步骤注释
      - aiAct: 打开 \${BASE_URL}
        timeout: 5000
      - aiAssert: 看到 \${{TOKEN}}
      # 尾部注释
`;
  const caseSteps = [
    { case: 'A', case_index: 0, index: 0, kind: 'aiAct', text: '打开 ${BASE_URL}' },
    { case: 'A', case_index: 0, index: 1, kind: 'aiAssert', text: '看到 ${{TOKEN}}' },
  ];
  assert.equal(
    removeStepBlock(yaml, caseSteps[0], caseSteps),
    `# 顶部注释
cases:
  - name: A
    steps:
      # 保留的步骤注释
      - aiAssert: 看到 \${{TOKEN}}
      # 尾部注释`,
  );
});

test('previewStepOptions keeps following sections intact', () => {
  const yaml = `beforeEach:
  - aiAct: 准备
cases:
  - name: A
    steps:
      - aiAct: 打开
afterEach:
  - aiAssert: 清理`;
  const preview = previewStepOptions(yaml, steps.slice(0, 1), {
    '0:0': { context: '额外约束' },
  });
  assert.match(preview, /context: "额外约束"/);
  assert.match(preview, /afterEach:\n  - aiAssert: 清理/);
  assert.match(preview, /beforeEach:\n  - aiAct: 准备/);
});

test('guessCaseName extracts the first case name with quotes and comments', () => {
  assert.equal(guessCaseName(`cases:\n  - name: 登录成功\n`), '登录成功');
  assert.equal(guessCaseName(`cases:\n  - name: "带引号" # 注释\n`), '带引号');
  assert.equal(guessCaseName('beforeEach:\n  - gotoUrl: ${BASE_URL}'), '');
});

test('initialCaseName prefers test_cases.name over the yaml case name', () => {
  const yaml = `cases:\n  - name: 进入标准角色管理界面\n    steps:\n      - aiAssert: ok\n`;
  // 修改模式：数据库里的用例名是权威来源，不能再用旧 YAML 的名字回填
  assert.equal(initialCaseName('标准角色管理界面（新）', yaml), '标准角色管理界面（新）');
  assert.equal(initialCaseName('', yaml), '进入标准角色管理界面');
  assert.equal(initialCaseName(null, yaml), '进入标准角色管理界面');
});

test('yamlCaseName does not clobber a title the user edited', () => {
  const yaml = `cases:\n  - name: AI 给的名字\n    steps:\n      - aiAssert: ok\n`;
  assert.equal(yamlCaseName(yaml, false), 'AI 给的名字');
  assert.equal(yamlCaseName(yaml, true), null);
  assert.equal(yamlCaseName(yaml, false, true), null);
  assert.equal(yamlCaseName('beforeEach:\n  - gotoUrl: ${BASE_URL}', false), null);
});
