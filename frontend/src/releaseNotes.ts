/**
 * 版本公告随前端一起发版，没有后端和后台界面。
 * 规则见 CONTRIBUTING.md「版本公告」：
 * - 数组从新到旧，第一条是最新版本；
 * - 最新一条的 version 必须等于 frontend/package.json 的 version（vite.config.ts 会校验）。
 */

export type ReleaseCategory = 'feature' | 'improvement' | 'fix';

export interface ReleaseNoteItem {
  category: ReleaseCategory;
  title: string;
  description: string;
}

export interface ReleaseNote {
  /** 语义化版本，如 0.3.0 */
  version: string;
  /** YYYY-MM-DD */
  date: string;
  items: ReleaseNoteItem[];
}

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: '0.6.43',
    date: '2027-01-01',
    items: [
      {
        category: 'improvement',
        title: '升级前端请求库 axios',
        description:
          '前端请求库 axios 由 1.22.0 升级至 1.23.0，获得上游稳定性与兼容性修复。',
      },
    ],
  },
  {
    version: '0.6.42',
    date: '2026-12-31',
    items: [
      {
        category: 'improvement',
        title: 'Aster QA 使用手册文档上线',
        description:
          '新增面向测试同学的使用手册 docs/user-manual.md，覆盖从第一次使用、测试资产组织、环境变量与测试文件、用例创建编辑调试，到 YAML 结构、变量引用、步骤节点、用例编排、任务执行、报告统计、规则总表、CI 定时通知与权限的完整说明；用例脚本快捷指导书同时补充了平台扩展节点（upload、download、dbAssert、capture、apiRequest）速查，README 与功能概览已加入交叉引用。',
      },
    ],
  },
  {
    version: '0.6.41',
    date: '2026-12-25',
    items: [
      {
        category: 'improvement',
        title: '升级执行器与前端依赖版本',
        description:
          '升级执行器数据库驱动 mysql2 3.24.6 → 3.25.0、前端请求库 axios 1.20.0 → 1.22.0、前端构建工具 vite 6.4.5 → 6.4.6，获得上游稳定性与兼容性修复。',
      },
    ],
  },
  {
    version: '0.6.40',
    date: '2026-12-21',
    items: [
      {
        category: 'fix',
        title: '报告转录改为后台队列并支持历史报告回填',
        description:
          '报告转录从执行收尾中拆出，改为持久化后台队列异步处理，不再占用执行槽位；转录产物先写入临时目录再原子替换，按截图、report.md、report.json 顺序落盘，避免中途失败留下半份报告。转录失败会自动退避重试（最多 3 次），worker 重启时会重新排队未完成任务。结构化报告缺失时，报告页显示后台生成进度，完成后自动切换回关键帧视图，失败可手动重新生成；原始 Markdown 报告改为用户主动点击后查看。新增 backfill-reports.mjs 脚本，可对缺失或旧版 report.json 的历史 run 幂等回填。',
      },
    ],
  },
  {
    version: '0.6.39',
    date: '2026-12-21',
    items: [
      {
        category: 'fix',
        title: '修复报告页横向溢出并放宽大报告转录超时',
        description:
          '报告页卡片显式扣除两侧外边距，不再把卡片右侧顶出视口；窄屏下标题不再被按钮组挤成竖排。没有结构化报告时，Markdown 回退报告按执行段折叠展示，首屏只展开总览，避免一次铺开超长内容。报告转录与批次聚合超时改为可配置、默认 600s，大报告不会再在写完 report.md、尚未写 report.json 时被提前杀掉而导致结构化报告缺失。',
      },
    ],
  },
  {
    version: '0.6.38',
    date: '2026-12-18',
    items: [
      {
        category: 'fix',
        title: '修复「AI 修改用例」页修改标题保存后重新打开被还原',
        description:
          '在「AI 修改用例」页修改用例标题并保存后，重新打开页面标题不再被 YAML 里的旧标题覆盖还原：修改模式下标题以用例库中保存的用例名为准，刷新数据或 YAML 内容变化都不会覆盖用户正在编辑的标题；新建用例时仅在用户未手动改过标题时跟随 YAML 首条用例名；保存成功后同步更新用例缓存，重新打开页面即显示最新标题。',
      },
    ],
  },
  {
    version: '0.6.37',
    date: '2026-12-18',
    items: [
      {
        category: 'feature',
        title: '步骤气泡支持删除步骤并同步删除右侧 YAML 节点',
        description:
          'AI 修改用例与新建用例页的步骤气泡（含 beforeAll / beforeEach / afterEach / afterAll 生命周期步骤）新增删除按钮，二次确认后同步删除右侧 YAML 中对应的节点块（含嵌套的多行子行），缩进、注释、其他步骤、用例名与变量占位符保持不变；每条用例至少保留一个步骤，只剩最后一步时按钮置灰并提示原因。',
      },
      {
        category: 'fix',
        title: '调试重试失败步骤后继续执行后续步骤',
        description:
          '在 AI 用例页的步骤调试弹窗里重试失败的步骤，重试成功后会自动从该步骤继续执行后面的步骤，直到执行结束或再次失败，已成功的步骤不会重跑；重试成功后旧的失败提示也会清除。停止状态下手动「重试这一步」仍只执行当前步骤。',
      },
    ],
  },
  {
    version: '0.6.36',
    date: '2026-12-18',
    items: [
      {
        category: 'feature',
        title: '用例编辑器支持在生命周期气泡上切换阶段',
        description:
          'AI 用例页的 beforeAll / beforeEach / afterEach / afterAll 气泡可以直接切换阶段，切换时按行搬运原文写回 YAML，保留缩进、顺序、用例名与变量占位符；步骤区顶部新增「Midscene 1.18.2 YAML 支持项」入口，悬停图标可查看支持的顶层字段、用例字段、步骤配置与平台扩展节点。',
      },
      {
        category: 'fix',
        title: '修复调试重放字典形式节点报定位参数缺失',
        description:
          '调试重放 aiTap 等字典形式节点时只转发节点自身的动作参数，不再把整个 YAML 节点当作结构化参数，避免报 locate: Required locate field is not provided。',
      },
      {
        category: 'fix',
        title: '明确多用例 beforeEach 中 gotoUrl 的页面复位行为',
        description:
          '正式执行与调试重放都会在每个用例前运行 beforeEach，其中的 gotoUrl 会重新打开入口页并复位页面状态；AI 生成与修复提示词现在允许把 gotoUrl 移到 beforeAll 或在后续用例开头显式导航，修复校验也允许生命周期步骤在阶段间移动。',
      },
    ],
  },
  {
    version: '0.6.35',
    date: '2026-12-18',
    items: [
      {
        category: 'fix',
        title: '调试多用例 YAML 时按正式执行顺序重放前序用例',
        description:
          '调试第 N 个用例时，会按正式执行的顺序重放前序用例的全部步骤，后续用例不再因为页面状态不一致在第一步就报错；调试弹窗会标出每一步所属的用例与序号。',
      },
      {
        category: 'fix',
        title: '修复开启执行缓存后原有成功步骤失败',
        description:
          '开启执行缓存后，不再回放旧计划与不可靠的元素定位（阴影宿主、整块容器），避免原本成功的步骤失败；缓存按项目与环境隔离，可在环境卡片中单独清除该环境的缓存。',
      },
      {
        category: 'fix',
        title: '调试重放与正式执行对齐',
        description:
          '调试重放前序用例时补齐 gotoUrl 与 afterEach；变量不再展开进用例名；gotoUrl 支持对象形式与相对地址；页面展示字段中的密钥已打码，执行仍使用原值。',
      },
    ],
  },
  {
    version: '0.6.34',
    date: '2026-12-17',
    items: [
      {
        category: 'fix',
        title: '调试台登录会话准备与正式执行对齐',
        description:
          '修复调试台打开时提示『登录会话准备失败』而正式任务正常的问题：登录用例有断言失败但登录态已可用时，调试台与正式任务一样交检查用例裁决；检查未通过时不再在宽限期内复用缓存。',
      },
    ],
  },
  {
    version: '0.6.33',
    date: '2026-12-15',
    items: [
      {
        category: 'fix',
        title: '新建任务的环境下拉按系统隔离',
        description:
          '新建任务时，环境下拉只显示所选系统的环境；切换系统会清空已选环境，未选系统时需先选择系统。跨系统任务留空即使用「默认」环境。',
      },
    ],
  },
  {
    version: '0.6.32',
    date: '2026-12-15',
    items: [
      {
        category: 'fix',
        title: '修复启动后后台任务日志被吞',
        description:
          '服务启动时数据库迁移会把日志级别重置为 WARNING，导致后台任务日志几乎不可见；现已修复，执行记录清理、AI 评估、Webhook 投递等后台任务的日志恢复正常输出。',
      },
      {
        category: 'improvement',
        title: '启动时输出后台任务就绪提示',
        description:
          '启动日志会输出一行「清理协程已启动」，方便确认后台任务已就绪。本次无接口、数据结构与部署方式变更。',
      },
    ],
  },
  {
    version: '0.6.31',
    date: '2026-12-14',
    items: [
      {
        category: 'improvement',
        title: '报告与执行记录同生命周期',
        description:
          '执行记录还在，报告就必须在；删除执行记录时产物一并删除，不再出现「记录在、报告缺」。',
      },
      {
        category: 'improvement',
        title: '全部用例通过的执行永久保留',
        description:
          '满足「执行成功且无失败、无未跑用例、用例总数大于 0」的执行，记录与产物长期保留，不按数量清理。',
      },
      {
        category: 'improvement',
        title: '非成功执行每任务保留最新 10 次',
        description:
          '跑完但有失败用例、执行失败、取消、超时的执行，每个测试任务只保留最新 10 次（按批次计），超出时执行记录与产物一起删除。',
      },
      {
        category: 'improvement',
        title: '历史报告状态可区分',
        description:
          '被旧保留策略清掉报告的执行记录，界面上标注「已清理」，与「没有生成报告」分开显示。',
      },
      {
        category: 'improvement',
        title: '无任务归属的执行仍保留 30 天',
        description:
          '不属于任何测试任务的执行记录不受上述任务级规则影响，仍按 30 天保留。',
      },
    ],
  },
  {
    version: '0.6.30',
    date: '2026-12-14',
    items: [
      {
        category: 'improvement',
        title: '部署时可用宿主机本地 compose 覆盖文件',
        description:
          '目标机的部署目录里放一个 docker-compose.extra.yml，就能追加本机专用的网络、挂载或日志配置，api、web 与 worker 的部署都会带上它。没有这个文件时行为与以前完全一致；文件只存在于目标机，不随仓库同步，部署脚本也不会创建、修改或删除它。',
      },
      {
        category: 'fix',
        title: '调试会话不再丢登录状态',
        description:
          '环境开启登录会话保持后，新建调试会话会先复用有效的登录状态，不再每次都打开一个未登录的浏览器；登录状态失效时会先自动跑登录用例，失败则直接报错。同一环境并发创建调试会话也会串行准备，不会重复登录。',
      },
    ],
  },
  {
    version: '0.6.29',
    date: '2026-12-10',
    items: [
      {
        category: 'improvement',
        title: '「访问令牌」里直接给出客户端配置方式',
        description:
          '令牌弹窗顶部新增 MCP 地址与额外 Headers 的填写说明，都用可一键复制的形式给出；创建令牌后还会再给一行填好令牌的 Header，粘贴到 MCP 客户端即可。',
      },
    ],
  },
  {
    version: '0.6.28',
    date: '2026-12-10',
    items: [
      {
        category: 'feature',
        title: '个人访问令牌',
        description:
          '右上角头像菜单新增「访问令牌」：可以自己创建长期令牌，用于 MCP 客户端、脚本等外部调用。创建时可选有效期（30 天 / 90 天 / 1 年 / 永久），明文只显示一次，之后可在列表里看到失效时间和最后使用时间，随时可撤销。令牌权限与你的网页登录一致。',
      },
      {
        category: 'fix',
        title: '没有证书目录时 Web 容器起不来',
        description:
          '0.6.27 的 Nginx 配置直接引用证书文件，未挂载证书的环境会启动失败。改为按目录通配加载，没有证书时照常以 HTTP 提供服务。',
      },
    ],
  },
  {
    version: '0.6.27',
    date: '2026-12-10',
    items: [
      {
        category: 'improvement',
        title: '支持 HTTPS 访问',
        description:
          '把证书放进部署目录的 certs/ 并加一个 enable-tls.conf，Web 容器就会同时监听 443；没放证书时仍旧只跑 80，不影响现有部署。这样远程 MCP 可以直接用 https 地址授权，客户端不必再为「明文 HTTP」勾风险确认。',
      },
    ],
  },
  {
    version: '0.6.26',
    date: '2026-12-10',
    items: [
      {
        category: 'feature',
        title: '远程 MCP 接入：用自然语言操作 Aster QA',
        description:
          '支持标准的远程 MCP（Streamable HTTP + OAuth 2.1 授权码 + PKCE），在 Claude Code、DeepSeek Harness 等客户端里填上服务器地址即可用浏览器登录授权，无需单独发令牌。所有工具都按你的账号与团队角色鉴权，越权会直接报错。共开放 53 个工具：\n' +
          '· 查看（27 个）：whoami、list_teams、list_team_members、list_projects、list_features、get_feature、list_cases、get_case、list_case_versions、list_tasks、get_task、list_task_cases、list_environments、run_preflight、list_runs、get_run_status、get_case_results、get_report_url、get_run_log、get_stats、list_batches、get_batch、list_flows、get_flow、get_schedule、list_iterations、list_tags。\n' +
          '· 触发执行（6 个）：run_task、rerun_failed、cancel_run、cancel_batch、rerun_batch_failed、run_flow。\n' +
          '· 任务与定时（7 个）：create_task、update_task、delete_task、set_task_cases、set_task_features、set_schedule、delete_schedule。\n' +
          '· 功能与用例（9 个）：create_feature、update_feature、delete_feature、release_feature、reopen_feature、create_case、update_case、delete_case、rollback_case_version。\n' +
          '· AI 辅助（2 个）：ai_fix_case（给出用例修复建议）、draft_cases_with_ai（按需求生成用例 YAML）。\n' +
          '· 其他写入（2 个）：create_project、delete_batch。',
      },
      {
        category: 'fix',
        title: '调试台重放上传步骤仍可能失败',
        description:
          '上一版把测试文件交给了浏览器，但模型有时会改用另一种方式注册文件选择器，这种方式还需要一个允许上传的目录，没给就会报「模拟文件选择器注册因目录权限配置问题失败」。现在两种方式都补齐了，调试含文件上传的步骤不再必失败。',
      },
    ],
  },
  {
    version: '0.6.25',
    date: '2026-12-10',
    items: [
      {
        category: 'fix',
        title: '调试台重放上传步骤时不带文件',
        description:
          '在 AI 用例里调试含「文件上传」步骤的用例时，重放前序步骤只让模型点了上传按钮，并没有真的选中测试文件，上传会卡住或失败。现在重放会把项目里暂存的测试文件交给浏览器，上传步骤可以正常执行。',
      },
    ],
  },
  {
    version: '0.6.24',
    date: '2026-12-10',
    items: [
      {
        category: 'fix',
        title: '默认部署下执行器连不上数据库',
        description:
          '修复全新部署且未设置 WORKER_NETWORK 时，执行器容器不在 Compose 网络里、解析不到数据库主机，任务一直停在「执行中」的问题。现在默认加入 Compose 网络；需要访问宿主机或局域网时仍可设置 WORKER_NETWORK=host。',
      },
    ],
  },
  {
    version: '0.6.23',
    date: '2026-12-08',
    items: [
      {
        category: 'improvement',
        title: '功能列表支持分页与合计',
        description:
          '系统详情里的功能列表按行分页（默认 10 条/页，可切换每页条数），翻页会对当前展开的真实行生效；表尾新增合计，显示全部筛选结果的功能总数和用例总数，不受分页影响。展开或收起子功能后分页会同步更新。',
      },
    ],
  },
  {
    version: '0.6.22',
    date: '2026-12-08',
    items: [
      {
        category: 'fix',
        title: '修复内网自签证书导致执行失败',
        description:
          '被测地址使用 HTTPS 自签证书（例如按 IP 访问的内网系统）时，执行器会报 ERR_CERT_AUTHORITY_INVALID。现在正式执行、接口请求和调试台统一忽略证书校验，与环境探活的策略保持一致。',
      },
    ],
  },
  {
    version: '0.6.21',
    date: '2026-12-07',
    items: [
      {
        category: 'feature',
        title: 'OpenAPI 接口测试与接口编排',
        description:
          '支持导入 OpenAPI JSON/YAML，按 operation 生成接口用例；接口用例使用独立的 api 执行器，不启动 Chromium。编排节点新增「入参绑定」：按上游接口分组展示响应字段树，选中字段后自动生成 capture，并绑定到当前接口的 path、query、header 或 body。',
      },
      {
        category: 'feature',
        title: 'OpenAPI 导入功能选择与负向用例',
        description:
          '导入时可以选择目标功能；不选则自动创建「openapi接口导入-日期」根功能。支持同时生成缺少必填参数的负向用例，并显示接口契约字段变更。',
      },
      {
        category: 'improvement',
        title: '用例类型与 API 链路合并执行',
        description:
          '用例列表新增 Web / API / 混合类型标识与过滤；纯 API 的线性编排链会合并到同一个执行进程，减少 Node 启动开销。',
      },
      {
        category: 'fix',
        title: 'OpenAPI 导入稳定性修复',
        description:
          '修复长 operation 编号超出数据库字段、删除功能后旧映射导致误报「已存在」、旧导入用例缺少响应 schema 等问题。',
      },
    ],
  },
  {
    version: '0.6.20',
    date: '2026-12-07',
    items: [
      {
        category: 'feature',
        title: '禅道用例导入',
        description:
          '系统配置页新增「禅道导入」：管理员配置一次只读服务账号，选择禅道产品、模块后即可导入功能和测试用例。已导入的模块会显示「已导入」标识，并支持只看未导入；重新导入已有用例会生成新的 YAML 版本，旧版本可在版本历史回滚。',
      },
      {
        category: 'feature',
        title: '导入任务与 AI 加工',
        description:
          '新增「数据洞察 → 导入任务」：可查看团队所有导入任务的进度、导入人和导入系统，支持停止、恢复和跳转到具体用例/功能。导入后的用例由后台 AI 逐条加工成可执行 YAML，关掉页面或重启 API 也会继续处理。',
      },
      {
        category: 'improvement',
        title: '禅道用例标识与跳转',
        description:
          '禅道导入的用例显示「禅道」标识和来源编号，点击可直接跳回禅道用例详情；用例编辑页会提示步骤经过 AI 加工，需要人工调试确认后再纳入正式回归。',
      },
      {
        category: 'improvement',
        title: '工作台机器人完整显示并增加动画',
        description:
          '修复工作台 3D 机器人被画布裁掉一半的问题，机器人完整显示在欢迎区右侧，并增加默认的轻微浮动动画；系统开启「减少动态效果」时自动关闭动画。',
      },
    ],
  },
  {
    version: '0.6.19',
    date: '2026-12-07',
    items: [
      {
        category: 'fix',
        title: '修复列表「条/页」切换不生效',
        description:
          '0.6.17 换用新的表格组件后，分页的每页条数被固定为 20 条，选择 10/50/100 条都不会生效。现在切回表格自身的分页状态，页码和每页条数都能正常切换。',
      },
    ],
  },
  {
    version: '0.6.18',
    date: '2026-12-07',
    items: [
      {
        category: 'improvement',
        title: '工作台内容区与其它页面同宽',
        description:
          '去掉工作台主区域原有的 1440px 宽度限制，宽屏下和系统、任务等页面一样撑满内容区，不再左右留出多余空白。',
      },
      {
        category: 'improvement',
        title: '工作台欢迎区重新排布',
        description:
          '快捷入口从右上角移到左侧问候语下方，3D 机器人固定在右半区，减少整条卡片中间的大块空白，宽屏和窄屏都不会互相遮挡。',
      },
      {
        category: 'fix',
        title: '测试团队页恢复加载',
        description:
          '修复 0.6.17 部署后部分环境测试团队页打不开的问题：补齐团队头像字段的数据库迁移后，团队列表和详情可以正常访问。',
      },
    ],
  },
  {
    version: '0.6.17',
    date: '2026-12-07',
    items: [
      {
        category: 'feature',
        title: '全新界面风格',
        description:
          '整体界面重排为 shadcn 风格：统一中性配色、圆角与阴影，侧栏改为通顶布局并把团队切换移到顶部，列表页和表单页的工具栏、表头与选中态也一并统一；登录页换成流动极光背景和毛玻璃卡片。',
      },
      {
        category: 'feature',
        title: 'AI 形象升级为机器人',
        description:
          '侧栏 AI 形象换成会动的机器人，工作台欢迎区加入 3D 机器人；系统开启「减少动态效果」或设备不支持 WebGL 时自动回退为静态/2D 形象。',
      },
      {
        category: 'improvement',
        title: '首屏加载改用骨架屏',
        description:
          '进入系统时按页面布局显示骨架屏，替换原来的居中转圈，加载过程不再白屏或闪烁。',
      },
      {
        category: 'feature',
        title: '后台接口支持 OpenAPI YAML 导出',
        description:
          '平台接口在原有 /openapi.json 基础上新增 /openapi.yaml，内容和 JSON 完全一致，方便直接导入接口测试工具或生成客户端。',
      },
    ],
  },
  {
    version: '0.6.16',
    date: '2026-12-04',
    items: [
      {
        category: 'feature',
        title: '环境 Base URL 支持立即测试',
        description:
          '环境与变量列表的 Base URL 后面新增「立即测试」：手动让执行器真实打开被测地址，几秒内直接显示能否打开、HTTP 状态或失败原因，并同步刷新环境畅通状态灯。没有在线执行器时会立即提示，不会白等。',
      },
    ],
  },
  {
    version: '0.6.15',
    date: '2026-12-03',
    items: [
      {
        category: 'feature',
        title: '调试重放支持停止和继续',
        description:
          '调试弹窗重放步骤时新增「停止」：立即中断当前正在执行的 AI 指令，后续步骤不再执行。停止后可以点「继续」从被打断的步骤重新跑完剩余步骤，也可以单独重试某一步；停止不会提前把调试会话标记为完成。',
      },
    ],
  },
  {
    version: '0.6.14',
    date: '2026-12-03',
    items: [
      {
        category: 'improvement',
        title: 'AI 用例界面的目录默认展开',
        description:
          '进入 AI 用例生成/修改界面时，「目录」默认打开，不用每次再点一次；宽度的拖动记忆保持不变。',
      },
    ],
  },
  {
    version: '0.6.13',
    date: '2026-12-03',
    items: [
      {
        category: 'feature',
        title: '新增模型评测报告',
        description:
          '顶栏新增「模型评测报告」入口：展示视觉定位基准评测的模型性能概览（原报告散点图，含坐标轴断点与模型标签）、模型性能明细（准确率、性能、经济性、平衡分、Tokens、实测耗时）、200 条用例 × 35 个模型的结果矩阵和用例详情。厂商 / 模型筛选同时作用于图表、明细表和矩阵。数据是公开评测的静态快照。',
      },
      {
        category: 'improvement',
        title: '测试文件删除权限调整',
        description:
          '环境里的测试文件不再只有 admin 能删：上传人本人、项目管理员/项目拥有者、平台管理员都可以删除；其他成员只保留下载。',
      },
      {
        category: 'fix',
        title: '执行截图恢复显示滚动条',
        description:
          'Playwright 在 headless 下默认带 --hide-scrollbars，导致表格明明可以横向/纵向滚动，执行截图里却看不到滚动条。执行器和调试器启动浏览器时显式去掉该参数，截图与人工打开浏览器看到的一致。',
      },
    ],
  },
  {
    version: '0.6.12',
    date: '2026-12-03',
    items: [
      {
        category: 'feature',
        title: '步骤可以选参考图',
        description:
          'AI 用例的步骤选项里新增「参考图」：从当前调试环境的测试文件里多选，自动写成 prompt.images（asset:KEY），正式执行时带入真实文件；调试重放会取其中的文本部分。',
      },
      {
        category: 'improvement',
        title: '所有数据表格支持局部刷新',
        description:
          '列表页、详情页、团队子页、执行器/调试器、环境文件/数据源/会话等表格右上角新增刷新按钮，只重取当前表格数据，保留分页和筛选，不会刷新整页。',
      },
      {
        category: 'improvement',
        title: '调试界面清理',
        description:
          '去掉 Playground 顶部只剩隐藏图标的空白品牌栏，调试弹窗内容更紧凑。',
      },
    ],
  },
  {
    version: '0.6.11',
    date: '2026-12-03',
    items: [
      {
        category: 'improvement',
        title: '调试步骤状态更直观',
        description:
          '每一步前面增加状态图标（等待/执行中/完成/失败/跳过），执行到哪一步列表就自动滚动到哪一步，步骤很多时也能一直看到当前进度。',
      },
    ],
  },
  {
    version: '0.6.10',
    date: '2026-12-03',
    items: [
      {
        category: 'fix',
        title: '调试步骤列表恢复滚动',
        description:
          '上下分栏后步骤列表改成在限定高度内滚动，步骤很多时也能正常查看后面的步骤，不会再被裁掉。',
      },
    ],
  },
  {
    version: '0.6.9',
    date: '2026-12-03',
    items: [
      {
        category: 'improvement',
        title: '调试弹窗支持上下拖拽分栏',
        description:
          '步骤列表和浏览器区域之间新增拖拽柄，可以按需要调整上下高度占比，比例会记住；步骤很多时可以放大列表，排查页面时可以放大浏览器。',
      },
      {
        category: 'improvement',
        title: '调试环境记住上次选择',
        description:
          '再次打开调试时会沿用上一次为该项目选择的环境，不再每次落回可能不可达的默认环境；弹窗里也会显示实际打开的页面地址，方便确认环境与入口。',
      },
    ],
  },
  {
    version: '0.6.8',
    date: '2026-12-03',
    items: [
      {
        category: 'fix',
        title: '调试弹窗步骤多时不再溢出',
        description:
          '步骤列表在弹窗内独立滚动，长列表不会再挡住浏览器和底部按钮；浏览器区域始终保留可见空间。',
      },
      {
        category: 'improvement',
        title: 'AI 生成的用例更准确',
        description:
          '修正了脚本、记录结论、Cookie 等节点的写法说明，并补齐定位、类型化取值、Gherkin、生命周期和参考图的用法，减少生成后跑不通的 YAML。',
      },
      {
        category: 'fix',
        title: 'YAML 顶层字段校验更准确',
        description:
          '顶层 tags/variables 这类执行器不支持的字段会在保存前直接提示，而不是等到执行时才失败。',
      },
    ],
  },
  {
    version: '0.6.7',
    date: '2026-12-02',
    items: [
      {
        category: 'feature',
        title: '用例步骤可以直接调试',
        description:
          'AI 用例页的步骤气泡新增「调试」：弹窗里自动把到该步骤为止的操作真实跑一遍，然后停在浏览器里继续手动操作。上传文件、环境变量和环境网络出口都会带上；没调完可以收起弹窗，下次点调试接着打开。',
      },
      {
        category: 'feature',
        title: '调试器状态页',
        description:
          '侧栏新增「调试器」：按容器和槽位显示空闲/使用中、使用人和已用时长，保留最近 20 条调试记录。成员可以释放自己的会话，团队管理员和拥有者可以释放本团队的会话，平台管理员可以释放全部。',
      },
      {
        category: 'feature',
        title: '用例支持参考图',
        description:
          'aiAct / aiAssert 的 prompt.images 可以用 asset:KEY 引用环境里上传的测试文件，执行时自动带入本次运行的文件路径，调试重放同样支持。',
      },
      {
        category: 'improvement',
        title: '支持多人同时调试',
        description:
          '调试台改为调试容器池，多个同事可以同时调试；每个会话独立浏览器和访问令牌，默认每人最多同时开 2 个。重放跑完后保留 10 分钟方便手动操作，之后自动回收；关闭页面或长时间无操作也会回收。',
      },
      {
        category: 'improvement',
        title: '单步试跑改为调试',
        description:
          '步骤气泡上的「试跑」入口和通过/失败标记移除，原来的「试跑环境」改为「调试环境」。调试会执行到目标步骤，失败步骤可以单独重试；只有执行器支持的节点会明确跳过并提示原因。',
      },
      {
        category: 'fix',
        title: '模型连接测试偶发报错',
        description:
          '修复部分模型配置下「测试连接」返回 500 的问题，保存前可以先正常验证模型是否可用。',
      },
      {
        category: 'fix',
        title: '代理环境下 Webhook 和内网请求失败',
        description:
          'Webhook 与调试台等内网请求不再读取机器的 HTTP 代理环境变量，避免 NO_PROXY 配置不兼容导致发送失败。',
      },
    ],
  },
  {
    version: '0.6.6',
    date: '2026-12-01',
    items: [
      {
        category: 'feature',
        title: '功能列表成为独立菜单',
        description:
          '侧边栏新增「功能」：按当前测试团队的系统汇总功能，可按系统过滤、按名称或需求编号搜索，并支持新建、编辑、删除和设置上级功能，不用再逐层进入系统详情。',
      },
      {
        category: 'improvement',
        title: 'AI 生成用例界面重排',
        description:
          '目录、步骤、YAML 拆成三个独立区域，都能拖动调宽；步骤改成气泡卡片，和右侧 YAML 行块等高、滚动联动，选中时气泡与对应代码一起高亮。',
      },
      {
        category: 'feature',
        title: '保存用例可填写版本说明',
        description:
          '手工编辑和 AI 生成保存时都可以填写版本说明，记录在版本历史里，方便查看和回滚。',
      },
      {
        category: 'fix',
        title: '手工修改的 YAML 不再被覆盖',
        description:
          '在编辑页手工改完并保存后回到 AI 修改界面，会以数据库里的最新 YAML 为准，不再用旧草稿覆盖手工内容。',
      },
      {
        category: 'fix',
        title: '切换团队时回到列表并刷新',
        description:
          '在用例、系统、任务等详情页切换顶部测试团队时，会回到对应列表重新加载，不再残留上一个团队的数据。',
      },
    ],
  },
  {
    version: '0.6.5',
    date: '2026-12-01',
    items: [
      {
        category: 'feature',
        title: '执行器页面可以查看正在跑的任务',
        description:
          '执行器列表新增「当前任务」，显示每个执行器占用的 run、所属项目、已运行时长和用例进度；进度按已跑完的用例数计算，准备阶段显示「准备中」。',
      },
    ],
  },
  {
    version: '0.6.4',
    date: '2026-12-01',
    items: [
      {
        category: 'feature',
        title: '环境可以选择网络出口（VPN）',
        description:
          '编辑环境时新增「网络出口」下拉，需要访问内网的项目直接选对应的 VPN，不用再改部署配置；环境列表会显示当前出口。出口清单由管理员在部署时维护，界面上只显示名称。',
      },
      {
        category: 'fix',
        title: '执行与探活使用环境选择的出口',
        description:
          '环境选了出口后，执行器探活和用例执行都会走这条线路；需要账号密码的 SOCKS 出口也能直接使用。',
      },
      {
        category: 'fix',
        title: '关闭思考按模型族生效',
        description:
          '「关闭思考」现在会同时带 reasoning_effort 和 chat_template_kwargs，Qwen 等模型能真正关闭；GLM 系列因网关限制会保持思考分离，避免推理写进正文后不再生成 YAML。',
      },
      {
        category: 'fix',
        title: '环境探活更宽容',
        description:
          '门户首屏只出标题、正文还没渲染时不再判红；经 VPN 偶发超时也会自动重试一次，减少状态灯误报。',
      },
      {
        category: 'improvement',
        title: '用例目录宽度自适应',
        description:
          '新建/修改用例页左侧的「目录」跟随拖拽条实时重排，拖宽后步骤文字会显示更多，不再固定在旧宽度截断。',
      },
    ],
  },
  {
    version: '0.6.3',
    date: '2026-11-30',
    items: [
      {
        category: 'feature',
        title: '单用例试跑可以切换环境',
        description:
          '试跑面板新增环境选择，默认使用项目默认环境，也可以切换到项目里的其它环境再试跑；试跑不会计入统计。',
      },
      {
        category: 'fix',
        title: '试跑固定使用项目默认环境',
        description:
          '单用例试跑没有环境选择器，现在明确按「项目默认环境」解析：默认环境改过名字、或项目里恰好有同名环境，都不会跑错环境。',
      },
    ],
  },
  {
    version: '0.6.2',
    date: '2026-11-30',
    items: [
      {
        category: 'fix',
        title: '默认环境改名时不再误报地址错误',
        description:
          '默认环境的地址跟随系统 Base URL、表单里是禁用的；之前提交改名会连带提交原地址并被误判为「修改地址」。现在原样提交视为未修改。',
      },
      {
        category: 'fix',
        title: '滚动升级时不再误杀正在执行的用例',
        description:
          '执行器收到退出通知后会先把手上的用例跑完，这期间继续保持心跳；不会再被执行器的失联回收误判，把正在跑的用例标成失败。',
      },
    ],
  },
  {
    version: '0.6.1',
    date: '2026-11-30',
    items: [
      {
        category: 'improvement',
        title: '环境畅通状态不再被网络抖动误判',
        description:
          '执行器打开被测地址时，遇到连接被重置、隧道重连这类瞬时错误会自动再试一次；只有连续失败才会把环境标成不可用。',
      },
    ],
  },
  {
    version: '0.6.0',
    date: '2026-11-30',
    items: [
      {
        category: 'feature',
        title: '环境改名不再影响执行',
        description:
          '环境名只用于展示，任务绑定的是环境自身的编码：默认环境和普通环境都可以随时改名，已有任务、定时执行和跨系统任务都不受影响。',
      },
    ],
  },
  {
    version: '0.5.5',
    date: '2026-11-30',
    items: [
      {
        category: 'improvement',
        title: '执行前检查更快',
        description:
          '最近 10 分钟内已经检查过的环境直接沿用结果，不再每次点执行都要等浏览器现场打开一遍。',
      },
      {
        category: 'fix',
        title: '环境畅通检查不再误判加载较慢的系统',
        description:
          '首屏需要十几秒的内网系统之前会被误判为「打不开」，现在会等页面真正加载完再下结论。',
      },
    ],
  },
  {
    version: '0.5.4',
    date: '2026-11-30',
    items: [
      {
        category: 'feature',
        title: '执行卡住时可以强制结束',
        description:
          '执行详情新增「强制结束」，团队 owner 或管理员可用。执行器在线时会先终止进程；执行器已经失联时直接把记录置为失败，已产生的用例结果会保留。',
      },
      {
        category: 'feature',
        title: '执行前检查会真实打开被测系统',
        description:
          '地址检查改由执行器用浏览器实际打开页面，不只是探测能不能连上；页面能打开但白屏、脚本加载失败也能在开始执行前发现。需要经代理访问的内网系统也不再误报连接超时。',
      },
      {
        category: 'feature',
        title: '环境列表显示畅通状态',
        description:
          '环境名旁新增状态点：绿色表示执行器能正常打开，黄色表示打不开或页面没有内容。每 5 分钟自动刷新，悬停可以看到具体原因和检查时间。',
      },
      {
        category: 'improvement',
        title: '浏览器代理改为平台统一配置',
        description:
          '环境里不再需要填写浏览器代理，平台会按被测地址自动选择出口；环境表单和列表里的代理配置项已经移除，此前配置过的环境继续有效。',
      },
      {
        category: 'fix',
        title: '执行器掉线后不再留下一直「执行中」的记录',
        description:
          '执行器卡死或失联时，平台会自动把它的执行收尾为失败并写明原因，不需要再手动处理。',
      },
      {
        category: 'fix',
        title: '刚结束的执行可以直接看到报告',
        description:
          '报告生成需要一点时间，之前在这期间打开会一直停在「报告不可用」。现在页面会自动刷新，报告生成完成后直接显示。',
      },
    ],
  },
  {
    version: '0.5.3',
    date: '2026-11-27',
    items: [
      {
        category: 'feature',
        title: '环境支持浏览器代理',
        description:
          '每个测试环境可以单独配置浏览器出站代理，适合通过 aTrust 等 VPN 访问内网系统。代理只作用于浏览器，模型调用和数据库连接不受影响。',
      },
      {
        category: 'improvement',
        title: '功能列表支持按名称和创建人筛选',
        description:
          '项目详情里的功能列表可以按功能名称搜索，也可以按创建人筛选；子功能命中时会保留父级路径。',
      },
    ],
  },
  {
    version: '0.5.2',
    date: '2026-11-27',
    items: [
      {
        category: 'improvement',
        title: 'AI 生成用例支持 XPath 精准定位',
        description:
          '在对话里给出 XPath 时，AI 会把它写进单元素动作步骤的 options.xpath，适合元素难找、页面遮挡或要求稳定点击的场景。XPath 命中时优先使用，未命中仍会按描述自动定位。',
      },
    ],
  },
  {
    version: '0.5.1',
    date: '2026-11-27',
    items: [
      {
        category: 'feature',
        title: '测试任务按创建人筛选',
        description:
          '测试任务列表新增「创建人」列，可以按创建人筛选，也可以一键只看自己的任务，找自己的任务不用再翻列表。',
      },
      {
        category: 'feature',
        title: '执行记录按执行人筛选',
        description:
          '执行记录新增「执行人」筛选和「我的执行」快捷入口，可以直接筛出自己触发或执行过的记录。',
      },
      {
        category: 'improvement',
        title: '创建人可以管理自己的任务',
        description:
          '编辑和删除测试任务不再只限管理员：任务创建人也可以编辑或删除自己创建的任务；团队 owner / admin 仍可管理全部任务。',
      },
    ],
  },
  {
    version: '0.5.0',
    date: '2026-11-27',
    items: [
      {
        category: 'feature',
        title: '跨功能用例依赖编排',
        description:
          '把需要按顺序执行的用例编成一个可复用的编排：可以跨功能选用例、设置前置依赖，无依赖的分支并行执行；前置失败时后续用例标记为「被前置阻塞」并计入失败。未加入编排的用例仍按原有分片并发执行，任务可以直接套用编排，也可以只重跑失败/阻塞的子图。',
      },
      {
        category: 'feature',
        title: '编排图编辑器与版本历史',
        description:
          '编排编辑器支持图和表格两种视图；图里可以拖动节点、连线、自动布局。每次保存或回滚都会生成一个版本，可在「版本历史」里查看和回滚，已套用的任务不受后续修改影响。',
      },
      {
        category: 'feature',
        title: '节点间数据传递',
        description:
          '新增「记录变量」步骤，可以从页面或数据库读取一个值，依赖它的节点用 ${变量名} 直接引用。例如先取订单号，再用订单号查询数据库或定位页面元素。',
      },
      {
        category: 'feature',
        title: '条件分支与循环',
        description:
          '编排节点可以设置简单条件（等于、不等于、包含、大于、小于），条件不满足时跳过该节点及下游，不按失败统计；也可以设置固定重复次数，按顺序执行多轮，前一轮记录的值会传给下一轮。',
      },
      {
        category: 'feature',
        title: '按环境的测试文件库',
        description:
          '在环境里上传图片、PDF、Excel 等测试文件，用例用 upload 节点按 key 引用；同一个 key 在不同环境可以指向不同文件。download 节点可以等待下载、校验文件名和大小，下载产物会保留在执行记录里。',
      },
      {
        category: 'feature',
        title: '数据库比对',
        description:
          '按环境配置 MySQL、OceanBase（MySQL 模式）或 PostgreSQL 只读连接，用例用 dbAssert 节点把页面取值和数据库列值做精确或带容差的比较。密码加密存储，只注入执行进程。',
      },
      {
        category: 'feature',
        title: '环境登录会话复用',
        description:
          '在环境里指定登录用例和可选的检查用例，执行时复用该环境的浏览器登录状态；会话失效会自动重新登录，并可选择自动重试失败用例。',
      },
      {
        category: 'improvement',
        title: '执行记录绑定实际执行的用例版本',
        description:
          '每条执行结果都会记录本次真正执行的 YAML 版本，从执行记录打开的是那一版，不会跳到最新版本。',
      },
      {
        category: 'improvement',
        title: '用例编辑器更好用',
        description:
          '步骤和 YAML 逐行对照，可以拖动调整列宽、按目录定位、对单步试跑；上传、下载、数据库比对、记录变量等步骤都有对应的可视化字段。',
      },
      {
        category: 'fix',
        title: '登录会话检查更准确',
        description:
          '检查用例只验证到部分页面时，不再被误判为会话失效；会话错误提示也不会再把弹窗撑破。',
      },
      {
        category: 'fix',
        title: '编辑与上传界面修复',
        description:
          '记录变量步骤的参数行在窄栏下不再溢出；上传测试文件的弹窗现在会正确显示在文件列表之上。',
      },
    ],
  },
  {
    version: '0.4.0',
    date: '2026-11-25',
    items: [
      {
        category: 'feature',
        title: '环境变量支持随机值',
        description:
          '环境变量现在可以选择固定值、随机字符串或随机数字，并设置 1–128 位长度；每次执行自动生成，适合手机号、验证码、编号等测试数据。',
      },
      {
        category: 'improvement',
        title: '执行记录显示执行人',
        description:
          '执行记录列表新增「执行人」列，可以直接看到这次执行由谁触发。',
      },
    ],
  },
  {
    version: '0.3.0',
    date: '2026-11-24',
    items: [
      {
        category: 'feature',
        title: '新建测试任务时可以精确选择功能或用例',
        description:
          '任务的功能选择器现在会展开到用例：勾选功能会包含其下所有启用用例，也可以只勾单条用例；每条用例旁会显示 P0–P3 优先级。',
      },
      {
        category: 'improvement',
        title: '选择系统后自动过滤功能树',
        description:
          '在新建任务里先选系统，功能树只显示该系统；如果先选了功能再切换系统，会提示并移除其它系统的选择，避免建出范围混乱的任务。',
      },
    ],
  },
];

export const LATEST_RELEASE_VERSION: string | null = RELEASE_NOTES[0]?.version ?? null;