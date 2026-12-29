# Aster QA 使用手册

面向测试同学的完整用法说明。重点覆盖**用例**（怎么建、怎么写、怎么调、怎么跑）和**规则**（脚本、变量、断言、编排、执行、门禁各自怎么判定）。

节点参数的速查见 [用例脚本快捷指导书](aster-qa-script-cheatsheet.md)。部署与运维见仓库根目录 `README.md`。

---

## 目录

1. [先建立这几个概念](#1-先建立这几个概念)
2. [第一次使用](#2-第一次使用)
3. [测试资产怎么组织](#3-测试资产怎么组织)
4. [环境、变量、文件与数据](#4-环境变量文件与数据)
5. [用例：创建、编辑、调试、维护](#5-用例创建编辑调试维护)
6. [用例 YAML：结构与生命周期](#6-用例-yaml结构与生命周期)
7. [变量与引用规则](#7-变量与引用规则)
8. [步骤节点用法](#8-步骤节点用法)
9. [常见用例写法](#9-常见用例写法)
10. [用例编排](#10-用例编排)
11. [测试任务与执行](#11-测试任务与执行)
12. [报告、签名与统计](#12-报告签名与统计)
13. [规则总表](#13-规则总表)
14. [CI、定时与通知](#14-ci定时与通知)
15. [权限](#15-权限)
16. [常见问题](#16-常见问题)

---

## 1. 先建立这几个概念

| 概念 | 含义 |
| --- | --- |
| 测试团队 | 数据隔离边界。切到哪个团队，就只能看到该团队的系统、功能和任务。 |
| 系统（项目） | 一套被测产品。独立配置 Base URL、模型、环境、测试文件、数据库。 |
| 功能 | 需求/模块节点，可多级。用例挂在功能下。 |
| 用例 | 平台里的一条测试资产。内容是一份可执行 YAML。 |
| YAML 里的 `cases` | 一份 YAML 可以写多条场景；平台仍按**一条用例记录**管理这份文件。 |
| 任务 | 功能或用例的快照。创建后，源用例再改，已建任务不受影响。 |
| 批次 | 点一次「立即执行」产生的一次执行。跨系统会拆成多个 run。 |
| 编排 | 系统内可复用的用例依赖图。可设前置、条件、循环、变量传递。 |
| 环境 | 同一系统下的开发 / 预发 / 生产等。变量、文件、库、登录会话都按环境走。 |

一条完整链路：

```text
系统 → 功能 → 写用例 → 调试 → 编任务（可选编排）→ 执行 → 看报告 / AI 诊断
```

界面上的系统、功能、任务、执行记录都在左侧菜单。系统详情页集中放模型、环境、OpenAPI 导入和用例编排。

---

## 2. 第一次使用

1. 用管理员发给你的账号登录。首次部署默认是 `admin / admin123`，登录后立刻改密码。
2. 右上角确认当前**测试团队**。
3. 打开「系统」→ 新建系统，填写被测地址（Base URL）。
4. 进入系统详情 →「大模型配置」，填模型名、模型族、接入地址、API Key。  
   **系统没配齐模型时，不能生成用例，也不能执行。**
5. 在「环境与变量」里确认默认环境的地址和账号变量。
6. 打开「功能」，新建功能，再进功能页点「用 AI 新建用例」。
7. 保存用例后，到「测试任务」勾选功能或用例，立即执行，再到「执行记录」看结果。

---

## 3. 测试资产怎么组织

### 3.1 功能

- 「功能」菜单按当前团队的系统列出功能树，可按名称或需求编号搜索。
- 功能可设上级功能，形成多级目录。
- 需求编号填禅道 / Jira 单号，统计页的需求覆盖矩阵按它汇总。
- 功能有分期：**当前迭代** / **正式**。用例可单独覆盖分期；不覆盖时跟随功能。

### 3.2 用例记录上的字段

| 字段 | 用途 |
| --- | --- |
| 名称 | 列表和报告里的标题。修改已有用例时，以这条记录的名称为准。 |
| YAML | 真正执行的脚本。 |
| 优先级 | P0–P3。任务打开「P0 失败即拒绝」时，P0 失败会让质量门禁不通过。 |
| 缺陷编号 | 这条用例是为哪个 bug 补的，多个用逗号分隔。 |
| 启用状态 | 停用后，新的任务和执行不再收集它；已经跑过的记录保持不变。 |
| 分期覆盖 | 可强制为当前迭代或正式；空则跟随功能。 |
| 类型标签 | 由 YAML 自动判定：`Web` / `API` / `混合`。 |

功能页可按类型筛选。列表支持搜索、排序。

### 3.3 迭代与标签

- 迭代在「测试团队」详情里维护，功能和任务都可以挂迭代。
- 标签也在团队详情维护，可打在任务上，便于筛选。

### 3.4 导入

- **禅道**：系统详情配置禅道后，可导入用例；导入任务在「导入任务」页跟踪。禅道导入的步骤经过 AI 加工，纳入正式回归前请先在调试台确认。
- **OpenAPI**：系统详情上传 JSON/YAML，按每个 operation 生成一条接口用例。重复导入会生成新的 YAML 版本。一个 operation 对应一条用例，功能按 tag / 路径前缀归类。

---

## 4. 环境、变量、文件与数据

入口：系统详情 →「环境与变量」。

### 4.1 环境

- 每个系统至少有一个默认环境。默认环境的 Base URL 跟随系统地址。
- 任务按环境**编码**绑定，改显示名不影响已有任务。
- 跨系统任务要求每个系统都有**同编码**的环境。
- 需要访问内网时，给环境选择网络出口（VPN / 代理）。出口清单由部署侧提供。
- 环境列表会显示执行器能否打开该地址。

执行任务时可勾选一个或多个环境。勾选多个时，每个环境各生成一条执行记录，变量按各自环境注入。

### 4.2 变量

| YAML 写法 | 配置位置 | 行为 |
| --- | --- | --- |
| `${KEY}` | 环境变量，未勾选「密钥」 | 替换进本次执行的脚本配置。 |
| `${{KEY}}` | 环境变量，勾选「密钥」 | 只注入执行进程，不落盘、不进报告。 |
| `${BASE_URL}` | 当前环境的 Base URL；为空时回落系统地址 | 平台自动注入。不要再配同名变量。 |

规则：

- 变量名只能含字母、数字、下划线，不能以数字开头，最长 64。
- `BASE_URL` 是保留名。
- 引用了当前环境没有的变量，收集阶段直接失败，整份 YAML 一条场景都不跑。
- 同一份脚本换环境，就是另一套数据。
- 账号、口令、Token 用 `${ACCOUNT}` / `${{PASSWORD}}` 这类占位符，不要把真实值写进 YAML。

随机变量：

- 取值方式可选固定值、随机字符串、随机数字。
- 随机长度 1–128。
- 每次执行重新生成，适合手机号、编号、验证码类测试数据。
- 普通随机值会写入本次执行配置；密钥随机值只注入进程。

### 4.3 测试文件

环境行上的「测试文件」只对当前环境生效。上传后记下文件 **key**（如 `INVOICE_PDF`）。

- key 规则与变量名相同：字母开头，只含字母数字下划线。
- 同一个 key 在不同环境可以指向不同文件。
- 单文件默认上限 20 MB，单系统总量默认 100 MB。
- `.html` / `.js` / `.exe` 等可执行或可在浏览器里直接跑脚本的后缀会被拒绝。

用例里用 `upload` 按 key 引用；`aiAct` / `aiAssert` / `aiWaitFor` / `aiQuery` 的 prompt 也可以用 `asset:KEY` 当参考图。执行和调试会自动带上真实文件。

### 4.4 数据库

环境行上的「数据库」添加只读连接。支持 MySQL、OceanBase（MySQL 模式）、PostgreSQL。建议只授予 `SELECT`。

- 数据源名称规则：字母开头，只含字母数字下划线，最长 32。
- 密码加密存储，只注入执行进程。
- 用例用 `dbAssert` 比对页面值和库值；用带 `sql` 的 `capture` 把库值记成流程变量。

### 4.5 登录会话保持

环境行上的「登录会话」：

1. 打开「启用登录会话保持」。
2. 选择一条**登录用例**。建议这份 YAML 只含一个 `cases` 场景。
3. 可选再选一条**检查用例**：执行前先用缓存会话打开登录后页面，失败则重新登录。
4. 可设缓存有效期（1–1440 分钟）和「会话过期自动重试」。

效果：

- 正式执行和调试都会先复用该环境的浏览器登录状态。
- 登录用例不计入普通用例通过率。
- 登录用例即使有断言失败，只要登录状态已可用，会交给检查用例裁决。

---

## 5. 用例：创建、编辑、调试、维护

### 5.1 三种写法

| 方式 | 入口 | 适合 |
| --- | --- | --- |
| AI 对话生成 | 功能页 →「用 AI 新建用例」 | 默认路径。用自然语言描述要测什么，右侧得到 YAML。 |
| 继续对话修改 | 功能列表点用例名称 | 在已有 YAML 上改写或续写。 |
| 手动编辑 YAML | 功能页「手动写 YAML」，或用例页「用 AI 修改」旁的编辑页 | 精确改节点、补平台扩展字段。 |

AI 对话时把测试数据一起说清楚。模型不知道真实账号，缺数据会先问你。

修改模式有两种：

- **改写**：可以重写整份 YAML。
- **续写（锁定前缀）**：已确认的步骤保持原样，只允许在后面追加；需要新场景时新增一条 `cases`。

对话草稿按「新建 = 功能 / 修改 = 用例」分开保存，刷新页面还能接着聊。

### 5.2 编辑台

AI 页是三栏：目录、步骤气泡、YAML。三栏可拖动调宽，气泡与 YAML 行块滚动联动。

- 目录可定位到某一步或某个生命周期阶段。
- 上传、下载、数据库比对、记录变量、接口请求都有对应可视化字段。
- YAML 会实时校验。保存时可写版本说明。
- 步骤气泡上的「调试」会真实执行到该步，再停在浏览器里给你继续操作。

### 5.3 调试

- 从任意步骤打开调试：先把到该步为止的操作跑一遍。
- 重放中可停止当前指令；停止后可从被打断的步骤继续，或单独重试某一步。
- 关闭弹窗只是隐藏，会话还在，下次继续。
- 上传文件、环境变量、网络出口、登录会话都会带上。若该环境开了登录会话保持，第一次可能要先跑登录用例。
- 每人默认可同时占用有限个调试会话。可在「调试器」页查看占用并释放自己的会话。
- 调试不计入通过率统计。

### 5.4 版本、回滚与 AI 修复

- 创建、保存、AI 修复、回滚都会留快照。
- 版本历史可看 diff、可回滚。
- 执行记录绑定**当时真正执行的那一版 YAML**，不会自动跳到最新版。
- 用例失败后可用「AI 修复」：它读取真实失败步骤，给出修改后的 YAML 和 diff，人工确认后才保存为新版本。修复结果不能比原稿更短（用例数、步骤数不能无故减少）。

### 5.5 启停与删除

- 停用：新执行不再带上这条用例。
- 删除：从功能下移除。已被任务快照引用的历史执行仍保留当时结果。

---

## 6. 用例 YAML：结构与生命周期

平台只接受下面这种 native 结构：

```yaml
beforeAll:
  - gotoUrl: ${BASE_URL}

beforeEach:
  - aiAct:
      prompt: 如有残留弹窗则关闭
      options:
        cacheable: true

cases:
  - name: 登录后进入首页
    steps:
      - aiAct:
          prompt: 在账号输入框输入 ${ACCOUNT}，在密码输入框输入 ${{PASSWORD}}，点击登录
          options:
            cacheable: true
      - aiWaitFor: 出现组织机构选择界面
      - aiAssert: 页面右上角显示了当前登录用户

afterEach:
  - aiAct:
      prompt: 关闭当前弹窗
      options:
        cacheable: false

afterAll:
  - recordToReport: 本文件全部场景已结束
```

### 6.1 顶层字段

只允许这五个键：

- `beforeAll`
- `beforeEach`
- `cases`（必填且非空）
- `afterEach`
- `afterAll`

写成 `tasks`、`flow` 或其他顶层键会被直接拒绝。生命周期字段一旦出现，必须是列表；空着写 `beforeEach:` 也会报错。

### 6.2 生命周期怎么选

| 阶段 | 何时执行 | 适合放什么 |
| --- | --- | --- |
| `beforeAll` | 整份 YAML 只跑一次，在所有场景之前 | 共享数据准备；多条场景要共用同一次打开后的页面时，把 `gotoUrl` 放这里。 |
| `beforeEach` | 每条场景前都跑 | 每条都从入口重新开始。这里的 `gotoUrl` 会把页面重新打开。 |
| `afterEach` | 每条场景后都跑；场景失败时也会尝试 | 清理本条数据、关弹窗。 |
| `afterAll` | 整份 YAML 全部结束后只跑一次 | 全局清理、恢复环境。 |

后续场景默认不能依赖前一条场景留下的页面状态。需要连续流程时，把打开入口放到 `beforeAll`，或在后一条场景开头自己导航。

### 6.3 `cases` 每一项

- `name`：必填，非空。
- `steps`：必填，非空列表。
- `tags`：可选，非空字符串数组。平台执行时也可以按任务侧标签过滤，但日常回归以任务快照里的用例集合为准。

### 6.4 一步只能有一个节点

正确：

```yaml
- aiAct:
    prompt: 点击保存
    options:
      cacheable: false
```

错误（`cacheable` 和节点平级，整份文件都跑不起来）：

```yaml
- aiAct: 点击保存
  cacheable: false
```

节点可以写字符串简写，也可以写对象。需要参数时用对象。

步骤的引擎元数据 `$` 写在**节点值对象里面**：

```yaml
- aiWaitFor:
    prompt: 页面出现保存成功
    options:
      timeoutMs: 240000
    $:
      timeout: 240000
      continue-on-error: true
```

- `timeout`：正数毫秒，单步超时。
- `continue-on-error`：这一步失败后是否继续后续步骤。

平台侧还有每个 step 的上限 `CASE_TIMEOUT_MS`（默认 10 分钟）。节点自己写得更大，也会先被这个上限打断。

### 6.5 用例类型怎么判定

系统看 YAML 里用了哪些节点，自动标成：

| 类型 | 条件 | 执行方式 |
| --- | --- | --- |
| Web | 只有页面类节点 | 启动浏览器。 |
| API | 只有 `apiRequest`，或纯 SQL 的 `capture` | 不启动浏览器，直接发 HTTP。 |
| 混合 | 既有页面节点，又有 `apiRequest` | 启动浏览器；接口请求会带上浏览器 Cookie。 |

纯接口用例不必写 `gotoUrl`。Web / 混合用例的入口统一写 `gotoUrl: ${BASE_URL}`，需要子路径时写 `${BASE_URL}/login`。

---

## 7. 变量与引用规则

### 7.1 三类占位符分开用

| 写法 | 谁替换 | 用在哪 |
| --- | --- | --- |
| `${ACCOUNT}` | 本节点开始执行前，按当前环境 + 编排上游变量 | 几乎所有 YAML 文本。 |
| `${{PASSWORD}}` | 执行进程内 | 口令、Token 等密钥。 |
| `{{USER_ID}}` | `apiRequest` 发请求时 | **只**用于接口节点的 url / headers / query / json / form / body。 |

`${{PASSWORD}}` 和 `{{USER_ID}}` 是两种写法。

`{{USER_ID}}` 能读到的值只有两类：

- 编排上游节点已经 capture 出来、并注入到本节点的流程变量；
- **同一条用例里，更早的 `apiRequest.capture`**。

`capture` 节点（从页面或数据库取值）的结果会留给编排下游，不会在同一条用例的后续步骤里立刻变成 `${ORDER_NO}` 或 `{{ORDER_NO}}`。变量替换发生在该用例开跑之前。

### 7.2 环境变量

见 [4.2](#42-变量)。补充：

- 编排上游 `capture` / `apiRequest.capture` 出来的值，会作为下游用例的普通变量注入；与环境变量同名时，**流程变量优先**。
- 下游 YAML 里继续写 `${ORDER_NO}` 即可。
- 同一份 YAML 里的后续场景、后续页面步骤，不能指望这次 capture 去替换 `${变量}`。后续页面步骤直接根据当前页面继续写自然语言即可。
- `aiQuery` / `aiString` / `aiNumber` / `aiBoolean` / `aiAsk` 的结果只进报告，不会自动变成 `${变量}`。要传给下游用例，用 `capture` 或 `apiRequest.capture`。

### 7.3 同一条用例里传递接口变量

同一份 YAML 里，前一步 `apiRequest` capture 到的值，后一步接口可以用 `{{变量名}}` 引用：

```yaml
cases:
  - name: 创建用户再查询
    steps:
      - apiRequest:
          method: POST
          url: /api/users
          json:
            name: ${USER_NAME}
          expect:
            status: 201
          capture:
            USER_ID: $.data.id
      - apiRequest:
          method: GET
          url: /api/users/{{USER_ID}}
          expect:
            status: 200
            jsonpath:
              $.data.name:
                equals: ${USER_NAME}
```

页面步骤要使用接口刚拿到的值时，把它做成编排：接口用例 capture，下游 UI 用例用 `${USER_ID}`。

### 7.4 参考图

```yaml
- aiAssert:
    prompt:
      prompt: 页面布局与参考图一致
      images:
        - name: 首页
          url: asset:HOME_REF
```

`HOME_REF` 必须是当前环境已上传的文件 key。

---

## 8. 步骤节点用法

### 8.1 页面操作与断言

默认用自然语言，让执行器自己规划点击和输入：

```yaml
- aiAct:
    prompt: 在页面中央的「登录」按钮上点击
    options:
      cacheable: true
- aiWaitFor:
    prompt: 出现工作台首页
    options:
      timeoutMs: 30000
      checkIntervalMs: 5000
- aiAssert:
    prompt: 页面右上角显示当前登录用户
    message: 登录后没有看到用户名
```

常用约定：

- 定位写具体、写唯一：「页面中央蓝色的『登录』按钮」，避免只写「登录按钮」。
- 一个步骤只做一件事。跨页面时拆成多个 `aiAct`，中间用 `aiWaitFor`。
- 每条场景最后至少有一条 `aiAssert`。
- 慢操作把 `aiWaitFor.options.timeoutMs` 放大，同时加大 `checkIntervalMs`，避免每 3 秒打一次模型。
- `wait` / `sleep` 只做固定等待，不会判断页面结果。
- `aiAssert.message` 是失败时的说明，写在节点顶层，不要塞进 `options`。

需要精确动作时再用 `aiTap` / `aiInput` / `aiKeyboardPress` 等。`aiInput` 必须同时给 `prompt`（或定位）和 `value`。

### 8.2 缓存 `cacheable`

- 写在 `aiAct` / `aiTap` 等操作节点的 `options.cacheable`。
- `true`：页面结构稳定、每次都点同一个入口、填固定字段。
- `false`：会碰到每次都变的数据（列表行、搜索结果、动态金额），或这条场景在验证动态结果。
- 含验证码、短信码的步骤必须 `false`。
- 断言类节点没有这个参数。
- `upload` / `download` / `dbAssert` / `capture` / `apiRequest` 不要写 `options`，它们内部固定不走这套缓存。

缓存只帮助「找到元素」，不保证在变化的数据上做对，所以数据相关步骤保持 `false`。

### 8.3 XPath 精准定位

用户明确给出 XPath 时，写到单元素动作节点的 `options.xpath`：

```yaml
- aiTap:
    prompt: 页面中央的登录按钮
    options:
      xpath: //button[@type="submit"]
      cacheable: true
```

- 可用于：`aiTap`、`aiInput`、`aiHover`、`aiDoubleClick`、`aiRightClick`、`aiMiddleClick`、`aiLongPress`、`aiClearInput`、`aiKeyboardPress`、`aiScroll`、`aiPinch`、`aiDragAndDrop`、`aiLocate`。
- `aiAct`、`aiAssert`、`aiWaitFor`、`upload`、`download`、`dbAssert`、`capture` 不使用 XPath。
- XPath 是定位提示：命中就直接操作，未命中会回退到按 prompt 查找，所以 prompt 仍要写清楚。
- 平台自己的 `dbAssert` / `capture` 取页面值时，用 CSS `selector`。

### 8.4 上传 `upload`

先在当前环境上传测试文件，再在用例里引用 key：

```yaml
- upload:
    prompt: 点击「上传发票」，在文件选择框中选择文件
    file: INVOICE_PDF
- aiAssert: 页面显示上传成功
```

- 多文件用 `files: [KEY1, KEY2]`，单次最多 10 个。
- `prompt` 只描述页面动作，不要写本地路径或真实文件名。
- 必须真的弹出文件选择框，否则这一步失败。

### 8.5 下载 `download`

```yaml
- download:
    trigger: 点击「下载回执」
    filename: 回执.pdf
    minBytes: 1
- aiAssert: 页面提示下载成功
```

- 只在浏览器真正开始下载文件时使用。页面只是提示「导出成功」、并没有文件落地时，用 `aiAssert` 即可。
- `filename` / `minBytes` 可选。
- 节点自己等待下载事件，后面不必再 `sleep` 等文件。
- 下载产物出现在执行详情的「下载产物」里。默认单次上限 50 MB。

### 8.6 数据库比对 `dbAssert`

```yaml
- dbAssert:
    datasource: QA_DB
    sql: SELECT payable_amount FROM orders WHERE order_no = ?
    params:
      - ${ORDER_NO}
    column: payable_amount
    prompt: 订单详情页的实付金额
    as: number
    tolerance: 0.01
```

规则：

- `prompt` 与 `selector` 必须且只能写一个。页面结构稳定且你明确知道选择器时才用 `selector`。
- SQL 只能是单条 `SELECT` 或 `WITH`。禁止写操作、多语句、`SELECT … FOR UPDATE`。
- 动态值放进 `params`：MySQL / OceanBase 用 `?`，PostgreSQL 用 `$1`。不要把变量拼进 SQL 字符串。
- 结果必须正好能取到一行；多行时写 `LIMIT 1` 或指定 `row`（从 0 开始）。
- 多列时必须写 `column`；只返回一列时可省略。
- `as` 默认 `string`：去首尾空格后比较，可选 `ignoreCase: true`。
- `as: number` 时用 `tolerance` 做绝对容差，默认 0。
- `as: boolean` 会识别常见真假写法（是/否、1/0、true/false 等）。

### 8.7 记录变量 `capture`

把值留给编排下游，或留给同一条接口用例的后续请求：

```yaml
# 从页面取
- capture:
    name: ORDER_NO
    prompt: 订单详情页的订单号
    as: string

# 用 CSS 取
- capture:
    name: ORDER_NO
    selector: "#order-no"
    as: string

# 从数据库取
- capture:
    name: ORDER_STATUS
    datasource: QA_DB
    sql: SELECT status FROM orders WHERE order_no = ?
    params:
      - ${ORDER_NO}
    column: status
    as: string
```

- `name` 规则：字母开头，只含字母数字下划线，最长 64。
- `prompt` / `selector` / `sql` 必须且只能写一个。
- 下游编排节点用 `${ORDER_NO}` 引用。
- 条件分支也读这些变量。
- 同一条用例里后续步骤不会因为这次 capture 而获得新的 `${ORDER_NO}`。跨步骤、跨用例传值按 [第 7 节](#7-变量与引用规则) 处理。

### 8.8 接口请求 `apiRequest`

```yaml
- apiRequest:
    method: POST
    url: ${API_BASE_URL}/api/orders
    headers:
      Authorization: "Bearer ${{API_TOKEN}}"
    json:
      sku: ${SKU}
      qty: 1
    timeoutMs: 15000
    expect:
      status: [200, 201]
      headers:
        content-type: application/json
      body:
        code: 0
      jsonpath:
        $.data.id:
          exists: true
        $.data.amount:
          gte: 1
      durationMsLte: 3000
    capture:
      ORDER_ID: $.data.id
      AMOUNT:
        jsonpath: $.data.amount
        as: number
    message: 创建订单失败
```

规则：

- `method`：`GET` / `POST` / `PUT` / `PATCH` / `DELETE` / `HEAD` / `OPTIONS`。
- `url` 可以是绝对地址、`${API_BASE_URL}/...`，或相对路径。相对路径会拼到当前环境的 Base URL；环境没有 Base URL 时失败。
- 请求体三选一：`json`、`form`、`body`。写了 `json` 且没设 `Content-Type` 时，自动补 `application/json`。
- `expect.status` 可以是单个状态码或列表。
- `expect.headers` 按「实际响应头包含期望片段」判断。
- `expect.body` 按字段路径做全等比较；路径写法如 `code`、`data.id`。
- `expect.jsonpath` 支持直接给期望值，或给规则对象：`exists`、`equals`、`gte`、`lte`。暂不支持通配符 `*`。
- `capture` 的值来自 JSON 响应，可供同用例后续 `{{变量}}` 和编排下游 `${变量}` 使用。
- 编排「入参绑定」会生成 `bindings`，把上游变量写入 path / query / header / body。手写 YAML 时通常留空，到编排界面绑定。
- 默认超时 30 秒。
- 报告里的 Authorization / Cookie / Token 会打码。
- 纯 API 用例会带上该环境已保存的登录 Cookie（若开启了会话保持）。

路径参数也可以写成 `/api/users/{id}` 或 `/api/users/:id`，再由绑定填入。

### 8.9 其他常用框架节点

| 节点 | 用法 |
| --- | --- |
| `gotoUrl` | 打开页面。对象形式可写 `timeoutMs`、`waitUntil`（`commit` / `domcontentloaded` / `load` / `networkidle`）。 |
| `javascript` | 在页面里求值一个**表达式**，不要写 `return`。适合读 `document.title` 这类只读结果。 |
| `recordToReport` | 往报告里记一段结论或截图。 |
| `setAIContext` | 给后续 `aiAct` / `aiAssert` 补充页面规则。 |
| `setViewportSize` | 设置视口宽高。 |
| `clearCookies` / `setCookies` | 清理或加载登录态。`setCookies` 从环境变量 JSON、命名 Cookie Profile 或 storageState 加载，不要手写原始 Cookie 数组。 |
| `runGherkinScenario` | 用 Given / When / Then 描述一段多步场景。 |
| `aiLocate` | 只定位，不操作，结果进报告。 |
| `observe` | 把动作、断言和前后截图记成一个观察窗口。 |

完整参数以当前执行器的节点说明为准。日常写作用上面这些就够。

---

## 9. 常见用例写法

### 9.1 每条都从登录页重新开始

```yaml
beforeEach:
  - gotoUrl: ${BASE_URL}/login

cases:
  - name: 正确账号可以登录
    steps:
      - aiAct:
          prompt: 在账号框输入 ${ACCOUNT}，在密码框输入 ${{PASSWORD}}，点击「登录」
          options:
            cacheable: true
      - aiWaitFor: 出现系统首页
      - aiAssert: 页面右上角显示当前用户
  - name: 错误密码停留在登录页
    steps:
      - aiAct:
          prompt: 在账号框输入 ${ACCOUNT}，在密码框输入错误密码，点击「登录」
          options:
            cacheable: false
      - aiAssert: 页面仍停留在登录页，并出现密码错误提示
```

若系统已为该环境开启登录会话保持，业务用例可以从登录后的首页开始，不必每条都写登录步骤。

### 9.2 多条场景共用一次打开

```yaml
beforeAll:
  - gotoUrl: ${BASE_URL}
  - aiAct:
      prompt: 使用 ${ACCOUNT} 和 ${{PASSWORD}} 登录并进入订单列表
      options:
        cacheable: true

cases:
  - name: 按订单号搜索
    steps:
      - aiAct:
          prompt: 在订单号搜索框输入 ${ORDER_NO} 并搜索
          options:
            cacheable: false
      - aiAssert: 列表中出现该订单号
  - name: 打开第一条订单详情
    steps:
      - aiAct:
          prompt: 点击列表第一条订单
          options:
            cacheable: false
      - aiAssert: 进入订单详情页
```

### 9.3 保存很慢

```yaml
- aiAct:
    prompt: 点击页面右下角的「保存」
    options:
      cacheable: false
- aiWaitFor:
    prompt: 页面出现保存成功提示
    options:
      timeoutMs: 240000
      checkIntervalMs: 10000
- aiAssert: 页面显示「保存成功」
```

### 9.4 验证码 / 短信码

有效期很短，把「刷新、读取、填入、提交」放进同一个 `aiAct`，并关闭缓存：

```yaml
- aiAct:
    prompt: 先点击验证码图片刷新，读取新的验证码并填入，然后点击登录。如果提示验证码错误或已过期，就刷新后重试，最多 3 次。如果提示用户名或密码错误或账号锁定，立即停止。
    options:
      cacheable: false
      effort: fast
- aiWaitFor: 已经离开登录页
- aiAssert: 出现登录后的导航
```

### 9.5 上传后核对列表

```yaml
beforeEach:
  - gotoUrl: ${BASE_URL}

cases:
  - name: 上传发票
    steps:
      - aiAct:
          prompt: 进入发票管理页
          options:
            cacheable: true
      - upload:
          prompt: 点击「上传发票」，在文件选择框中选择文件
          file: INVOICE_PDF
      - aiAssert: 列表中出现刚上传的发票
```

### 9.6 页面值对数据库

见 [8.6](#86-数据库比对-dbassert)。先在对应环境配好只读数据源，SQL 用 `params` 绑定 `${ORDER_NO}`。

### 9.7 纯接口

```yaml
cases:
  - name: 查询当前用户
    steps:
      - apiRequest:
          method: GET
          url: /api/me
          headers:
            Authorization: "Bearer ${{API_TOKEN}}"
          expect:
            status: 200
            jsonpath:
              $.data.account:
                equals: ${ACCOUNT}
```

不必写 `beforeEach` / `gotoUrl`。

### 9.8 接口造数，页面验证

做成两条用例，放进同一个编排：

1. 接口用例 `capture` 出 `ORDER_NO`。
2. 页面用例依赖它，步骤里使用 `${ORDER_NO}` 去搜索并断言。

### 9.9 页面操作后调接口核对

订单号要交给另一条用例时，拆成编排：

1. 页面用例提交订单，并用 `capture` 记下 `ORDER_NO`。
2. 接口用例依赖它，请求 `GET /api/orders/${ORDER_NO}`。

如果接口核对必须和页面操作放在同一条混合用例里，用环境里事先准备好的 `${ORDER_NO}`，或让后续 `aiAssert` 直接看页面结果。同一条用例里 `capture` 出来的值，赶不上本用例已经开始前完成的 `${ORDER_NO}` 替换。

### 9.10 条件分支

前置用例 capture 出 `ORDER_STATUS`。下游节点在编排里设置条件：`ORDER_STATUS` `eq` `PAID`。条件不满足时，该节点及其下游记为「条件跳过」，不按失败统计。

---

## 10. 用例编排

入口：系统详情 →「用例编排」。编排只在**同一个系统**内定义。

### 10.1 创建与编辑

1. 新建编排，填写名称。
2. 左侧按功能跨选用例，右侧或图中设置前置用例。
3. 图编辑可拖动节点、连线、自动布局；表格视图适合批量改前置。
4. 点节点上的设置，可配条件和重复次数。
5. 接口用例可打开「入参绑定」：从上游响应字段树里选值，绑到当前接口的 path / query / header / body。
6. 保存会生成版本。可在版本历史回滚。已套用到任务里的编排是快照，不受事后修改影响。

一个编排最多 200 个节点。不允许循环依赖，也不允许自己依赖自己。

### 10.2 执行规则

- 编排内：每个用例一个 run，按依赖顺序执行；没有依赖关系的分支并行。
- 前置失败、超时或被阻塞时，依赖它的节点记为「被前置用例阻塞」，按失败计入通过率和质量门禁。
- 条件不满足：该节点及下游「条件跳过」，不按失败统计。缺变量按条件不满足处理。
- 条件运算符：`eq` 等于、`ne` 不等于、`contains` 包含、`gt` 大于、`lt` 小于。大于/小于按数字比较，转不成数字则视为不满足。
- 重复次数 1–20。大于 1 时按顺序执行多轮，前一轮 capture 的输出传给下一轮。
- 未加入编排的用例，仍按「单 run 用例数」分片并发。
- 「仅重跑失败用例」对编排批次会重跑失败 / 阻塞子图，已成功的前置不再跑。
- 编排列表上可以直接运行，不必先建任务。

### 10.3 套用到任务

- 新建任务时可「套用编排」。
- 任务详情「编排」页也可以再套用或调整本任务内的依赖。
- 任务里的用例集合在创建时已经快照，套用编排是把这些用例的依赖关系带进来。

---

## 11. 测试任务与执行

### 11.1 建任务

「测试任务」→ 新建：

- 勾选整个功能，或只勾单条用例。停用中的用例不会进入快照。
- 可跨系统。系统字段留空即按所选功能自动覆盖多个系统。
- 可选迭代、重试次数（0–5）、默认环境、质量门禁。
- 打开「保存后立即执行」会马上开跑。
- 创建后，功能里再新增用例，**不会**自动进入这个任务。要覆盖新用例，请新建任务。

任务创建人可管理自己的任务；团队 owner / admin 可管理全部任务。

### 11.2 执行

任务详情点「立即执行」，先做预检：模型连通性、环境、额度、被测地址、执行器是否在线。预检会让执行器真实打开被测系统。

然后：

```text
一次执行 = 一个批次
  ├─ 系统 A 的 run（用例多时再按「单 run 用例数」分片）
  ├─ 系统 B 的 run
  └─ 编排节点各自的 run
```

- 可一次选多个环境，每个环境一条执行记录。
- 任务上的「重试次数」对整条用例生效。
- 同一任务正在执行时，不能再开一次。
- 排队中的节点可以取消；运行中的会在当前用例结束后停止。卡住的 run 可以强制结束。
- 执行器掉线会自动收尾，避免记录一直停在「执行中」。

「单 run 用例数」在任务列表页配置，只影响之后新建的执行。`0` 表示一个系统一个 run。

### 11.3 看结果

执行记录四级下钻：批次 → run → 用例 → 步骤报告。

- 报告以用例为第一层，步骤带关键帧、回放、参数、输出、日志和推理过程。
- 可从执行记录打开当时那一版 YAML。
- 失败用例可「仅重跑失败用例」，沿用原环境，父子批次可追溯。
- 模型额度、模型服务、网络等非用例原因导致的失败，不计入通过率。
- 全绿批次不调用评估模型。有失败时，AI 会读真实失败证据给出根因和建议。

---

## 12. 报告、签名与统计

- 批次详情可打开正式报告，支持打印 / 导出 PDF。
- 电子签章按**一条执行记录**签署。报告内容再变，原签章失效。
- 任务上的「测试签名」对当前用例集做内容指纹。用例再改，签名显示已过期。签名前的 AI 预检只给建议，不阻止签名。
- 统计页可看通过率、首次通过率、Flaky 榜、Token 用量、需求覆盖和趋势。
- 顶栏可打开模型评测报告。

---

## 13. 规则总表

下面这些规则会直接决定「能不能保存、能不能跑、算不算失败」。

### 13.1 脚本结构规则

| 规则 | 结果 |
| --- | --- |
| 顶层只能有五个约定字段 | 未知顶层键，保存/执行失败 |
| `cases` 必填非空，每项要有 `name` 和 `steps` | 校验失败 |
| 一步只能有一个节点 | 整份 YAML 无法执行 |
| `$` 只能含 `timeout`、`continue-on-error` | 校验失败 |
| 生命周期字段必须是列表 | 校验失败 |
| 只接受当前 native 格式 | 旧版 `tasks` / `flow` 格式被拒绝 |

### 13.2 变量规则

| 规则 | 结果 |
| --- | --- |
| `${KEY}` 必须能在当前环境或上游流程变量里解析 | 否则收集失败，整份不跑 |
| `${{KEY}}` 必须是当前环境已配置的密钥 | 否则报未定义环境变量 |
| 变量名非法或使用保留名 `BASE_URL` | 环境保存失败 |
| 编排同名时流程变量覆盖环境变量 | 下游读到的是上游 capture 值 |
| 同一条用例里 `capture` 之后立刻写 `${新变量}` | 该变量若事先不存在，收集阶段就会失败 |
| 密钥不落盘、不进报告 | 界面和报告里看到的是打码或占位符 |

### 13.3 节点规则

| 规则 | 结果 |
| --- | --- |
| `upload` 必须有 `prompt`，以及 `file` 或 `files` | 校验失败 |
| 当前环境没有对应文件 key | 执行失败 |
| `download` 必须有 `trigger` | 校验失败 |
| 上传没弹出文件选择框 | 该步失败 |
| `dbAssert` / 页面 `capture` 必须能打开浏览器 | 纯 API 类型不能带这些页面取值 |
| SQL 非只读、多语句、无结果、多行未指定 `row` | 该步失败 |
| `apiRequest.expect` 任一条不满足 | 该步失败 |
| `expect` 要读 JSON，但响应不是 JSON | 该步失败 |
| 相对接口地址且环境无 Base URL | 该步失败 |

### 13.4 编写规则（建议当作规范执行）

1. 入口地址用 `${BASE_URL}`，账号口令用变量。
2. 定位写具体、写唯一。
3. 一步一事；验证码场景除外。
4. 场景以 `aiAssert` 收尾。
5. 每个 `aiAct` 显式写 `options.cacheable`。
6. 数据会变的步骤关闭缓存。
7. 慢等待改 `aiWaitFor` 超时，避免盲目 `sleep`。
8. 上传下载走平台节点，不把本地路径写进 YAML。
9. 跨用例传值走 `capture` + 编排。
10. 缺真实测试数据时先补环境变量，不把假账号写进脚本。

### 13.5 编排规则

| 规则 | 结果 |
| --- | --- |
| 前置成功，后继才执行 | 前置失败/阻塞 → 后继「被前置阻塞」，计失败 |
| 条件不满足 | 「条件跳过」，不计失败 |
| 条件变量缺失 | 视为条件不满足 |
| 重复 N 次 | 顺序跑 N 轮，上限 20 |
| 有环 | 不能保存 |
| 重跑失败 | 只重跑失败/阻塞子图 |

### 13.6 执行与统计规则

| 规则 | 结果 |
| --- | --- |
| 停用用例 | 不进入新任务收集和新执行 |
| 任务是快照 | 事后改用例不影响已建任务 |
| 多环境 | 每个环境一条执行记录 |
| 非用例失败（模型/网络/额度） | 不计入通过率，门禁计算时排除 |
| 编排阻塞 | 计入失败 |
| 条件跳过 | 不计入失败 |
| 登录用例 / 检查用例 | 不计入普通通过率 |
| 调试 | 不计入统计 |
| 质量门禁未开 | 门禁结果视为通过 |
| 门禁已开但批次未结束 | 状态为 pending |
| 有效结果为空 | 门禁不通过 |
| 通过率低于阈值，或打开了「P0 失败即拒绝」且存在 P0 失败 | 门禁不通过 |
| 任一 run 执行失败 | 门禁不通过 |

### 13.7 会话规则

| 规则 | 结果 |
| --- | --- |
| 未启用会话保持 | 每条 Web 用例按脚本自己打开页面 |
| 已启用 | 执行前复用该环境 `storageState` |
| 缓存超过有效期，或检查用例失败 | 重新跑登录用例 |
| 打开了「会话过期自动重试」 | 因会话失效导致的用例失败可再跑一轮 |
| 登录用例更换或 YAML 出了新版本 | 旧会话缓存作废 |

### 13.8 缓存规则

| 规则 | 结果 |
| --- | --- |
| 操作节点默认可能命中定位缓存 | 同 prompt 再次执行可跳过重新找元素 |
| 环境行可「清除缓存」 | 该环境定位缓存作废 |
| 缓存按系统 + 环境隔离 | 换环境不会误用另一套页面的定位 |

---

## 14. CI、定时与通知

### 14.1 定时回归

任务详情 →「定时」：每个任务一条 cron，可设时区和失败通知。若上一轮还在跑，新的触发会按配置跳过重叠。

### 14.2 CI

团队详情 →「API Token」创建令牌，权限可选：

- `run`：触发执行
- `read`：预检、查询批次

请求头带 `X-API-Token: <token>`，或 `Authorization: Bearer <token>`。

```bash
# 预检
curl -X POST "$HOST/api/ci/tasks/$TASK_ID/preflight" \
  -H "X-API-Token: $TOKEN"

# 触发执行
curl -X POST "$HOST/api/ci/tasks/$TASK_ID/run" \
  -H "X-API-Token: $TOKEN"

# 查询批次（含门禁结论）
curl "$HOST/api/ci/batches/$BATCH_ID" \
  -H "X-API-Token: $TOKEN"
```

任务正在执行时，再次触发返回冲突。CI 使用任务上已配置的默认环境。

### 14.3 Webhook

团队详情 → Webhook，可订阅：

- `task.signed`
- `batch.completed`
- `batch.assessed`
- `quality_gate.failed`
- `schedule.failed`
- `model.unhealthy`

通用 Webhook 使用 HMAC 签名；也可选企业微信、飞书、钉钉、Slack 机器人。

---

## 15. 权限

| 角色 | 能力 |
| --- | --- |
| member | 查看本团队资产，编写用例，建自己的任务并执行。 |
| admin | 具备 member 的全部能力，并可管理本团队任务、成员和系统配置。 |
| owner | admin 的全部能力，并可管理团队本身。 |
| 平台管理员 | 跨团队维护人员，可释放全部调试会话。 |

补充：

- 切换团队后，列表和详情只显示新团队数据。
- 任务显示创建人；执行记录显示执行人。
- 测试文件：上传人、系统管理员 / 拥有者、平台管理员可删除。
- 调试会话：本人可释放自己的；系统管理员 / 拥有者可释放本系统的。

---

## 16. 常见问题

**保存提示「只能有一个节点」**  
把 `cacheable`、`timeout` 等参数放进节点的 `options` 或 `$`，不要和节点名写在同一层。

**执行失败：`Undefined project variable "BASE_URL"`**  
系统地址和环境 Base URL 都是空的。给当前环境或系统补上地址。

**执行失败：`Undefined environment variable "XXX"`**  
脚本写了 `${{XXX}}`，但当前环境没配这个密钥。

**执行失败：`Undefined project variable "ORDER_NO"`**  
下游用了 `${ORDER_NO}`，但上游没有成功 capture，或两条用例没有放进同一编排并设好依赖。

**接口相对路径报没有 Base URL**  
给环境或系统补地址，或把 `url` 写成带主机的完整地址 / `${API_BASE_URL}`。

**上传失败：未找到测试文件**  
当前执行环境没有这个 key。文件是按环境存放的，换环境要重新上传同名 key。

**数据库比对提示返回多行**  
SQL 加上能唯一定位的 `WHERE`，或写 `LIMIT 1`，或指定 `row`。

**`aiWaitFor` 很快失败**  
默认大约只等 15 秒。慢页面把 `options.timeoutMs` 调大。若超过平台单步上限，需要运维调大 `CASE_TIMEOUT_MS`。

**用例在 A 环境通过、B 环境失败**  
变量、文件、库、登录会话、Base URL 都按环境隔离。先核对 B 环境的这几项。

**改了用例，任务里还是旧步骤**  
任务保存的是快照。要跑新步骤，新建任务，或确认你是从功能/用例页直接调试，而不是从旧任务执行。

**AI 生成的定位总点错**  
把位置、颜色、文案写具体；必要时改用带 `options.xpath` 的精确点击节点；或给 prompt 加上环境参考图。

**调试器提示没有空闲槽位**  
到「调试器」页释放不用的会话，或等待空闲回收。

---

## 附录：文档怎么配合着用

| 文档 | 用途 |
| --- | --- |
| 本手册 | 从登录到写出可回归用例、配规则、跑任务。 |
| [用例脚本快捷指导书](aster-qa-script-cheatsheet.md) | 写 YAML 时查节点和报错。 |
| [功能总览](feature-overview.md) | 按模块核对平台能力清单。 |
| 仓库 `README.md` | 部署、配置项、本地开发。 |
