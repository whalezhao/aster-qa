# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概览

Aster QA：AI 驱动的测试用例与回归管理平台。界面与文档以中文为主，英文是主动切换的第二语言。
一条链路：项目/功能 → AI 生成 YAML 用例 → 调试 → 任务编排 → 执行器跑 midscene → 报告与 AI 诊断。

三个独立运行时：

- `backend/`：FastAPI + SQLAlchemy async + Alembic，同时承载后台协程（AI 评估、Webhook、定时回归、产物清理、模型巡检、禅道 AI）。
- `backend/worker.py`：执行队列消费者，独立进程（`uvicorn --reload` 会杀掉长任务），每个槽位跑一个 run，内部 spawn Node 执行器。
- `backend/runner/`：平台自管的 midscene-test 执行器（Node + Playwright + Chromium，独立 `node_modules`）。
- `frontend/`：React 18 + Vite + Ant Design 5 + TanStack Query。

## 常用命令

### 本地开发

```bash
docker compose up -d postgres                 # 只起数据库
cp backend/.env.example backend/.env
cp backend/runner/.env.example backend/runner/.env

cd backend && uv sync && cd ..
cd frontend && npm ci && cd ..
cd backend/runner && npm ci && npx playwright install chromium && cd ../..

bash scripts/dev.sh                           # PostgreSQL + API + worker + Vite
cd backend && uv run python seed.py admin admin123 默认团队   # 首次建管理员
```

前端 http://localhost:5173。注意 `frontend/vite.config.ts` 把 `/api` 代理到 `127.0.0.1:8001`，
后端必须起在 8001，否则登录报 502「本地后端未启动」；仓库根的未跟踪 `dev.sh` 和
`.claude/launch.json` 就是按 8001 起的。

### 后端

```bash
cd backend
uv run ruff check app worker.py scripts tests
uv run pytest -q
uv run pytest tests/test_core.py -q                        # 单文件
uv run pytest tests/test_core.py::test_name -q             # 单用例
uv run uvicorn app.main:app --reload --port 8001
uv run python worker.py                                    # 执行器消费者
uv run alembic upgrade head                                # API 启动时也会自动执行
```

### 前端

```bash
cd frontend
npm run dev          # Vite，/api 反代 8001
npm run typecheck    # tsc --noEmit
npm run build        # typecheck + vite build，并校验版本公告与 package.json 一致
```

### Docker / 发布

```bash
docker compose up -d --build
docker compose exec api python seed.py admin admin123 默认团队
bash scripts/docker-release.sh     # 按 pyproject 版本构建并推送 api/worker/web 三类镜像
bash scripts/roll-workers.sh       # 执行器滚动升级，不杀进行中的用例
```

## 架构要点

### 执行链路（核心）

任务（Task）是选中功能/用例的快照。执行时拆成批次（TaskRun/batch）→ 每个项目一个
Run（单项目用例多时再按「单 run 用例数」分片）→ worker 槽位里 spawn
`midscene-test` → 产物写到 `backend/runner/.runs/<run_id>/` → 解析成
`runs / case_results / ai_calls` 落库。

- **产物文件是权威，数据库行是投影副本**，允许 reparse 覆盖重建（见 `app/models.py` 顶部约定）。
- **任务状态是派生值**：由 runs 聚合，不单独维护（`app/taskstatus.py`）。
- 每个 run 有独立工作目录，但 `node_modules` 不复制；AI 缓存 `midscene_run/cache/<project_id>/`
  跨 run 共享，否则 `cacheable` 永远不命中。登录 `storageState` 也跨 run 复用。
- 模型配置是**项目级**的（`project_model_configs`），没有全局兜底；执行时由后端注入子进程
  环境变量，不写进生成的 config/YAML/报告。
- worker 并发 = 每进程槽位 × 副本数，还受数据库里全局 `max_concurrent_runs` 约束；
  通过 `worker_heartbeats` 心跳注册，只回收失联 worker 名下的 run。
- 全绿批次不调模型；AI 评估由 API 进程的 `assess_loop` 异步认领，不占用 worker。

`app/runner/execute.py` 的三条铁律（改执行器必读）：stdout/stderr 重定向到文件**绝不用
PIPE**（会撑爆 64KB 缓冲区卡死 run）；`start_new_session=True` + `killpg` 整组杀进程
（否则 Chromium 孤儿进程吃满内存）；**不能用 exitCode 判成败**（有用例失败时 exitCode != 0，
但执行本身是成功的）。

### 多租户与权限

`Team → Project → Feature → TestCase` 是可见性主链，功能/用例沿父子链上溯判团队权限。
角色 `member < admin < owner`（`app/deps.py` 的 `ROLE_RANK`），另有跨团队的 `is_superuser`。
人员维护的口径是「任一团队的 owner/admin」。CI 用团队 API Token；报告靠不可猜 URL 而非签名 URL。

### 后端约定

- 路由在 `app/api/*.py`，统一 `/api/<resource>` 前缀，在 `app/main.py` 注册。
- **Alembic 迁移是 schema 的唯一来源**，不再用 `create_all`；改持久化结构必须补迁移。
- 枚举用 text + CHECK，不用 PostgreSQL 原生 enum（原生 enum 的 ALTER TYPE 不能在事务里执行）。
- 后台协程都在 `app/main.py` 的 lifespan 里启动/取消；不要塞进 worker（worker 是串行跑
  midscene 的）。

### 前端约定

- 页面路由在 `src/App.tsx`，全部 `lazy()` 懒加载；图表库单独拆 chunk。
- `src/api/client.ts`：token 存 localStorage（`TOKEN_KEY`），401 自动跳登录；iframe/img
  的相对路径必须用 `apiUrl()` 拼绝对地址。
- **i18n 以中文原文为 key**，默认中文、不跟随浏览器；新增 UI 文案要在
  `src/i18n/en/*.ts` 补英文，后端返回的带变量文案在 `src/i18n/index.ts` 的 `PATTERNS` 里加正则。
- 数据表格普遍支持局部刷新（保留分页/筛选），改列表时沿用现有模式。

### 用例 YAML 与执行器节点

一个 YAML 文件 = 一条用例记录，文件内可写多个 `cases`。常规节点是 midscene 的
`aiAct / aiAssert / aiWaitFor / gotoUrl ...`；平台在 `backend/runner/scripts/` 里额外提供
`api-nodes.ts`（接口请求）、`db-nodes.ts`（`dbAssert` 数据库比对）、`file-nodes.ts`
（`upload` / `download`）以及编排用的 `capture`。节点速查见
`docs/aster-qa-script-cheatsheet.md`，完整用法见 `docs/user-manual.md`，部署说明见 README。

### 版本与发布

发版必须同步三处：`backend/pyproject.toml`、`frontend/package.json`（含 lock 文件里的项目版本）、
`frontend/src/releaseNotes.ts` 的 `RELEASE_NOTES` 最前面加一条，且 `version` 等于新版本
（`vite.config.ts` 会校验，不一致直接构建失败）。用户可见的新功能/优化/修复必须写公告，
内部重构不写；历史条目不改不删。提交信息用 Conventional Commits。

## 测试与 CI

- 后端测试是**纯逻辑回归**，不依赖数据库（`backend/tests/`）；CI 另有独立的 `alembic upgrade head` job。
- CI 依次跑：后端 ruff + pytest、Postgres 上跑迁移、前端 `npm run build`、执行器脚本 `node --check`。
- 改了报告解析或 worker，除了单测还要本地真跑一次执行（「测试任务 → 立即执行」）并看报告页。

## 注意事项

- API 与 worker 必须共享 `runner/.runs` 和 `assets` 目录（Compose 已挂卷）；分开部署时手动保证。
- 执行器 `.env` 是唯一密钥来源，**永不复制**进 run 目录；密钥只通过子进程环境变量注入。
- 环境变量密钥用 `ENVIRONMENT_SECRET_KEY` 加密；轮换 `SECRET_KEY` 前先把它固定，否则旧密钥解不开。
- 调试台是独立容器池（`playground-server.mjs`，控制端口 5801/5811/5821，UI 端口 19000+），
  后端按「容器 × 槽位」分配，和 worker 不是一回事。
- 不要提交 `.env`、模型 Key、token、执行产物或数据库 dump。