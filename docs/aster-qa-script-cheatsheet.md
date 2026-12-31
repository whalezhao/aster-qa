# Aster QA 用例脚本快捷指导书

> 适用：Aster QA 执行器当前版本。节点参数的完整清单以执行器版本的「节点说明」为准，本页是常用写法的速查。  
> 从登录、建用例到编排和执行规则，见 [使用手册](user-manual.md)。

## 1. 基本结构

平台里 **一个脚本文件 = 一条用例记录**，文件内可以写多个 `cases`：

```yaml
beforeEach:
  - gotoUrl: ${BASE_URL}

cases:
  - name: 登录后进入首页
    steps:
      - aiAct: 在账号输入框输入 ${ACCOUNT}，在密码输入框输入 ${{PASSWORD}}，点击登录
      - aiWaitFor: 出现组织机构选择界面
      - aiAssert: 页面右上角显示了当前登录用户
```

规则：

- 顶层只支持 `beforeAll` / `beforeEach` / `cases` / `afterEach` / `afterAll` 五个字段；\
写成其他顶层键（例如 `tasks`、`flow`）会被 Midscene 的 midscene-test 解析器直接拒绝。
- `beforeAll` / `beforeEach` / `afterEach` / `afterAll` 里都写节点列表，写法与 `steps` 相同；\
每个阶段都必须是列表（空头 `beforeEach:` 也会报错）。
  - `beforeAll`：整份 YAML 只执行一次，在所有用例之前运行；适合初始化共享数据，把 `gotoUrl` 放这里时整份只打开一次页面。
  - `beforeEach`：每条用例前都会执行；其中的 `gotoUrl` 会把页面重新打开到入口页并复位状态，\
后续用例不能依赖前一个用例留下的页面状态。需要多条用例共享同一次打开后的页面时，把 `gotoUrl` 放到 `beforeAll`，或在用例开头自行导航。
  - `afterEach`：每条用例后执行，适合清理本条用例的数据或关闭弹窗；用例失败时也会尝试执行。
  - `afterAll`：整份 YAML 所有用例结束后只执行一次；适合全局清理、导出日志或恢复环境。
- `cases` 必填且非空；每项只支持 `name`（必填非空）、`tags`（可选，非空字符串数组）和 `steps`（必填非空列表）。
- **一个 step 只能有一个节点**。`cacheable` 这类参数必须写在节点的 `options` 里，不能和节点平级。
- 节点既可以写字符串简写，也可以写对象形式；需要参数时用对象形式。
- 步骤可以带引擎元数据 `$`（写在节点值对象里，不是和节点平级）：\
`$: { timeout: 30000, continue-on-error: true }`；`timeout` 是正数毫秒，`continue-on-error` 表示失败后是否继续执行后续步骤。`$` 支持 `timeout`、`continue-on-error` 两个键。
- 仅支持 Midscene 1.18.2 的 native workflow 格式；旧版 `tasks`/`flow` YAML 或混合格式会被 midscene-test 直接拒绝。

## 2. 变量

| 写法 | 来源 | 说明 |
| --- | --- | --- |
| `${VAR}` | 项目「环境与变量」里的**普通变量** | 会被替换进脚本文本，写进执行目录的配置 |
| `${{SECRET}}` | 环境里的**密钥** | 只注入子进程环境变量，不落盘、不进报告 |
| `${BASE_URL}` | 所选环境的 `base_url`（为空时回落项目地址） | 平台自动注入，不要自己配同名变量 |

- 变量按**执行时选择的环境**注入；同一份脚本换环境就是另一套数据。
- 变量未定义会在**收集阶段**直接报错，整份脚本一条用例都不跑，例如：
  `Undefined project variable "BASE_URL"` / `Undefined environment variable "PASSWORD"`。
- 变量名只能字母、数字、下划线，不能以数字开头；`BASE_URL` 是保留名。

## 3. 常用节点速查

| 节点 | 简写示例 | 常用参数 |
| --- | --- | --- |
| `aiAct` | `aiAct: 点击登录按钮` | `options.cacheable`、`options.deepLocate`、`options.effort`、`options.context`、`options.fileChooserAccept` |
| `aiAssert` | `aiAssert: 页面显示“保存成功”` | `message`（**顶层字段**，失败时的说明）、`options.context` |
| `aiWaitFor` | `aiWaitFor: 出现保存成功提示` | `options.timeoutMs`（默认 15000）、`options.checkIntervalMs`（默认 3000）、`options.context` |
| `gotoUrl` | `gotoUrl: ${BASE_URL}` | `timeoutMs`（默认 60000）、`waitUntil`（`commit`/`domcontentloaded`/`load`/`networkidle`） |
| `aiTap` | `aiTap: 右下角的保存按钮` | `options.cacheable`、`options.deepLocate`、`options.xpath` |
| `aiInput` | 对象形式：`prompt` + `value` | `options.mode`、`options.keyboardTypeDelay`、`options.deepLocate`、`options.cacheable`、`options.xpath` |
| `aiKeyboardPress` | `aiKeyboardPress: Enter` | `prompt`（可选，指定目标元素） |
| `aiScroll` | `aiScroll: 向下滚动到列表底部` | `options.scrollType`、`options.direction`、`options.distance`、`options.cacheable` |
| `aiQuery` | `aiQuery: 提取商品列表 {name: string, price: number}[]` | `options.context`、`options.domIncluded`、`options.screenshotIncluded` |
| `aiString` / `aiNumber` / `aiBoolean` | `aiString: 读取订单号` | 同上 |
| `wait` | 对象形式：`duration: 2, unit: s` | `unit` 取 `ms` / `s` / `min` |
| `sleep` | 对象形式：`ms: 2000` | 固定等待，不轮询 |
| `javascript` | `javascript: document.title` | 在页面上下文求值一个**表达式**，返回值存下来；不要写 `return` |
| `recordToReport` | `recordToReport: 关键步骤截图` | `options.content`、`options.screenshots` |

其余节点（`aiLocate`、`aiHover`、`aiDoubleClick`、`aiRightClick`、`aiDragAndDrop`、`aiAsk`、`aiLongPress`、`aiPinch`、`aiClearInput`、`setViewportSize`、`setCookies`、`clearCookies`、`setAIContext`、`runGherkinScenario` 等）见执行器自带的节点说明。

### 平台扩展节点

这些节点由 Aster QA 提供，完整写法和规则见 [使用手册](user-manual.md) 第 8 节。

| 节点 | 用途 | 要点 |
| --- | --- | --- |
| `upload` | 按环境文件 key 上传 | 必填 `prompt`，以及 `file` 或 `files`；不要写 `options` |
| `download` | 触发浏览器下载并保留产物 | 必填 `trigger`；`filename` / `minBytes` 可选 |
| `dbAssert` | 页面值与数据库列值比较 | 只读单条 SQL；`prompt` 与 `selector` 只写一个 |
| `capture` | 把页面或库值记成流程变量 | 给编排下游用 `${变量名}`；`prompt` / `selector` / `sql` 只写一个 |
| `apiRequest` | 发 HTTP 并断言响应 | 纯接口用例不必 `gotoUrl`；同用例后续接口用 `{{变量}}` |

跨用例传值要放进编排：上游 capture，下游再用 `${变量名}`。同一条用例里 `capture` 之后，`${新变量}` 不会立刻生效。

### 精准定位（XPath）

单元素动作节点可以写 `options.xpath`，适合页面元素难找、需要稳定点击的场景：

```yaml
- aiTap:
    prompt: 页面中央的登录按钮
    options:
      xpath: //button[@type="submit"]
      cacheable: true
```

- 支持：`aiTap`、`aiInput`、`aiHover`、`aiDoubleClick`、`aiRightClick`、`aiMiddleClick`、`aiLongPress`、`aiClearInput`、`aiKeyboardPress`、`aiScroll`、`aiPinch`、`aiDragAndDrop`、`aiLocate`；
- 不支持：`aiAct`、`aiAssert`、`aiWaitFor`、`upload`、`download`、`dbAssert`、`capture`；
- 它是**提示**：命中就直接操作，没命中会回退到 AI 按 prompt 定位；prompt 仍要写清楚目标；
- XPath 解决的是“找对元素”，不解决“元素被遮挡”。有遮罩时仍要先关闭遮罩或滚动到可点击位置；
- 平台自己的 `dbAssert` / `capture` 用 CSS `selector`，不是 XPath。

### 字符串简写 vs 对象形式

```yaml
# 简写：等价于 { prompt: ... }
- aiAssert: 页面显示“保存成功”字样

# 对象：需要参数时
- aiAssert:
    prompt: 页面显示“保存成功”字样
    message: 保存后没有出现成功提示
```

`gotoUrl` / `aiKeyboardPress` / `javascript` 的简写分别映射到 `url` / `keyName` / `script`。

## 4. 等待慢操作（例如保存要 3 分钟）

`aiWaitFor` 默认只等 15 秒、每 3 秒查一次，慢操作必须显式放大：

```yaml
- aiAct:
    prompt: 点击屏幕右下方的“保存”按钮
    options:
      cacheable: false
- aiWaitFor:
    prompt: 页面出现保存成功的提示信息
    options:
      timeoutMs: 240000      # 4 分钟，给 3 分钟的操作留余量
      checkIntervalMs: 10000 # 每 10 秒查一次；每次检查都是一次模型调用
- aiAssert: 页面显示“保存成功”字样
```

- `checkIntervalMs` 不要用默认 3000：3 分钟会检查约 60 次，每次都烧 token。
- `wait` / `sleep` 是固定等待，不会判断结果，不能用它等“保存成功”。
- Midscene 1.18.2 支持在节点值对象里写引擎元数据 `$: { timeout: 30000 }` 设置单步超时（毫秒）；\
平台侧的 `CASE_TIMEOUT_MS`（默认 600000，即 10 分钟）仍是**每个 step 的上限**，\
`$` 或 `aiWaitFor.options.timeoutMs` 写得比它大也没用，会先被平台超时打断 —— 要等更久只能让运维调大 `CASE_TIMEOUT_MS`。

## 5. 缓存（cacheable）

- `aiAct`、`aiTap` 等操作节点默认 `cacheable: true`；同一个 prompt 命中缓存时会跳过模型调用。
- 数据相关、每次结果不同的步骤要设 `cacheable: false`，例如新增记录、提交表单、输入变量值。
- 断言类（`aiAssert`、`aiWaitFor`）没有 `cacheable` 参数。

## 6. 常见报错

| 报错 | 原因 | 改法 |
| --- | --- | --- |
| `Node "aiWaitFor" input validation failed at "prompt": Invalid input` | 字段名写错（例如写了 `assertion`），或缺 `prompt` | 改成 `prompt:` |
| `Undefined project variable "BASE_URL"` | 环境与项目地址都为空，但脚本引用了 `${BASE_URL}` | 给环境或项目补 `base_url`；平台会在执行前直接拦截 |
| `Undefined environment variable "XXX"` | 引用了 `${{XXX}}`，但当前环境没配这个密钥 | 到对应环境补密钥 |
| `只能有一个节点` / `must contain exactly one node` | 一个 step 里写了多个字段 | 拆成多个 step |
| 脚本收集失败 | 结构或变量问题，整份文件不执行 | 看执行详情里的「执行报错」，会带具体文件和原因 |

## 7. 平台侧行为

- **环境**：执行时可选一个或多个环境；选多个则每个环境各生成一条执行记录，变量按各自环境注入。
- **重试**：任务上的「重试次数」对整条用例生效。
- **超时**：单用例超时由后端 `CASE_TIMEOUT_MS` 控制。
- **收集失败**：脚本解析不出来、变量未定义等，执行记录会记为失败并展示具体原因，不会再显示「完成 0/0」。
