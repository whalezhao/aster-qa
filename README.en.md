# Aster QA

**English** | [简体中文](README.md)

[![CI](https://github.com/whalezhao/aster-qa/actions/workflows/ci.yml/badge.svg)](https://github.com/whalezhao/aster-qa/actions/workflows/ci.yml)
[![Website](https://img.shields.io/badge/website-live-4f8cff)](https://whalezhao.github.io/aster-qa/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**AI-driven test case and regression management.** One workflow from requirements and
features to test cases, step debugging, orchestration, execution, reports, and AI
diagnosis.

> Project homepage: https://whalezhao.github.io/aster-qa/

Aster means “a radiating star” — one point that spreads into every test case. It is
also the idea behind the logo.

> Cases are authored and maintained by AI; humans review and sign off. Execution results
> are diagnosed step by step by AI reading the real artifacts. All-green batches skip
> the model and finish with a trophy card.

---

## Features

### Case authoring and editing
- **Projects / features / iterations / tags**: the hierarchy for test assets. Features
  carry requirement IDs from Zentao or Jira.
- **AI case authoring and iteration**: natural-language conversations produce executable
  YAML (streaming). The AI decides which steps should use the cache.
- **Three-pane case editor**: outline, step bubbles and YAML are independent, resizable
  panes. Bubbles and YAML blocks share height, scroll together and highlight in sync; the
  outline is open by default.
- **Precise targeting and reference images**: XPath targeting is supported. `aiAct` /
  `aiAssert` prompts can reference uploaded test files as images (`prompt.images` /
  `asset:KEY`), and runs and debugging load the real files automatically.
- **Versioning and validation**: live YAML validation; save notes; create, save, AI repair
  and rollback all keep snapshots with diff and rollback.
- **Feature list menu**: a standalone menu that groups features by system with filtering,
  search by name/requirement ID, create/edit/delete and parent-feature selection.
- **AI case repair**: proposes revised YAML plus a diff from real failure evidence; the
  user confirms before saving a new version.

### Step debugging
- **Debug from any step**: open the debug dialog from a step bubble. It replays the
  operations up to that step against a real browser, then leaves the page open for manual
  work. Uploaded files, environment variables and the environment network egress are all
  applied.
- **Stop / resume / retry**: stop the current AI instruction during replay; remaining
  steps do not run. After stopping you can resume from the interrupted step or retry a
  single step. Closing the dialog only hides it; the session stays available.
- **Multi-user debug pool**: the debugger is a pool of containers × slots. Several people
  can debug at once; every session has its own browser and access token, with a default
  limit of two sessions per user. Finished replays stay for 10 minutes for manual work,
  then idle/max-duration reclaim closes them.
- **Debugger status page**: shows idle/busy slots, owner, duration and recent sessions;
  members can release their own sessions, project admins/owners their project's sessions,
  and platform admins any session.
- **Progress and layout**: per-step status icons with auto-scroll to the running step; a
  draggable vertical splitter; the last debug environment is remembered.

### Execution and runners
- **Tasks and batch execution**: a task is a snapshot of a set of features. Cross-project
  tasks are split into multiple runs. Large single-project tasks are sharded by “cases per
  run”. Multi-worker horizontal scaling and a global concurrency cap are supported.
- **Preflight checks**: model connectivity, environment, quota, target URL and worker
  availability in one place. The runner really opens the target page before execution
  starts, instead of only probing the port.
- **Runner observability**: the runners page shows active tasks, online status and slots;
  a stuck execution can be force-stopped.
- **Stability**: lost runners are reconciled automatically (no permanent “running”
  records); rolling runner upgrades never kill in-flight cases; a just-finished execution
  refreshes its report automatically.
- **Executions**: drill down from batch to run, case, and report. Each case result is
  bound to the case version that actually ran. Reports are case-centric: each step has a
  keyframe timeline with replay plus parameters, output, logs and reasoning.
- **Rerun failed cases only**: rebuild a batch from the failed cases of a batch or run,
  reusing the original environment and keeping parent/child lineage.
- **Screenshots match the real browser**: execution and debugging screenshots keep page
  and table scrollbars, matching what a person sees in a browser.

### Orchestration and data
- **Cross-feature case orchestration**: project-scoped reusable flows that pick cases
  across features and define prerequisites. Orchestrated nodes run in dependency order,
  independent branches run in parallel, and dependents are blocked when a prerequisite
  fails. Cases outside the flow keep the existing sharded concurrency.
- **Flow graph and versions**: graph and table views, draggable nodes, connections and
  auto-layout; every save/rollback creates a version, and existing tasks are not affected
  by later edits.
- **Values, branches and loops**: a record-variable node passes values between nodes;
  simple conditions and fixed-count loops are supported.
- **Test file library**: per-environment uploads for fixtures (images, PDF, Excel, etc.).
  Cases reference them through `upload`; the same key can point to different files in
  different environments. `download` waits for a browser download, can assert its
  filename/size and keeps the artifact on the run. Uploaders, project admins/owners and
  platform admins can delete files.
- **Database assertions**: per-environment MySQL / OceanBase (MySQL mode) / PostgreSQL
  read-only connections; `dbAssert` compares a page value with a database column using
  exact or tolerant matching.
- **Environment login-session reuse**: choose a login case (and optional check case) from
  an environment. Runs reuse its Playwright `storageState`; an expired session is
  re-established and failed cases can be retried once.

### Environments and networking
- **Environments and variables**: multiple environments per project; plain variables use
  `${KEY}`, secrets are injected only into the process environment (`${{KEY}}`) and
  encrypted at rest.
- **Random test data**: environment variables can be fixed values, random strings or
  random numbers with configurable length.
- **Network egress**: an environment can choose a VPN/proxy egress used by both execution
  and probing; browser proxy selection is handled by the platform based on the target URL.
- **Environment health**: the environment list shows whether the runner can open the
  page; renaming is safe and probes are tolerant of network jitter and slow loads.

### Reports, statistics and collaboration
- **Compliance-ready reports**: when one execution spans multiple projects, run reports
  are merged into one formal report (report number, scope, summary, failures). Supports
  printing / PDF export and per-execution electronic signoff; the signature becomes
  invalid when the report content changes.
- **AI assessment and team review**: reads the actual failed steps and failure reasons,
  then reports a root cause, ownership (case / product / environment) and concrete advice.
  All-green batches skip the model. Team review summarizes a period of executions and
  suggests improvements.
- **Statistics**: pass rate, Wilson lower bound, first-pass rate, flaky ranking, token
  usage, requirement coverage matrix and trends.
- **Model benchmark report**: a top-bar entry that presents the visual-grounding
  benchmark: performance scatter, per-model breakdown, a 200 × 35 case matrix and case
  details, with vendor/model filters applied consistently.
- **Project-level model configuration and token quota**: each project selects its own
  model, endpoint and key; a monthly quota can block execution and AI calls.
- **Manual signoff**: creates a content-fingerprint signature for the task’s case set and
  marks it stale when the cases change.
- **Tasks, permissions and collaboration**: pick features/cases precisely when creating a
  task; filter tasks and executions by creator/executor; task creators can manage their
  own tasks; switching teams refreshes list and detail data.
- **CI/CD, schedules and notifications**: team API tokens trigger runs and read batch
  status; quality gates enforce a minimum pass rate / P0-failure policy; cron schedules
  per task; HMAC webhooks plus WeCom, Feishu, DingTalk and Slack bots.
- **Experience**: every data table has a local refresh that keeps pagination and filters;
  light/dark themes, an AI assistant and speech output.

## Screenshots

| Dashboard | AI case authoring |
|:---:|:---:|
| ![](docs/screenshots/dashboard.png) | ![](docs/screenshots/case-draft.png) |

| Case-centric report · keyframe replay | Compliance report · electronic signoff |
|:---:|:---:|
| ![](docs/screenshots/keyframes.png) | ![](docs/screenshot-report.png) |

| Execution detail · sharding and AI verdict | Execution list |
|:---:|:---:|
| ![](docs/screenshot-execution.png) | ![](docs/screenshots/executions.png) |

| Report signoff · choose an execution | Statistics and AI review |
|:---:|:---:|
| ![](docs/screenshots/signoff.png) | ![](docs/screenshots/stats.png) |

More screenshots and the project homepage: https://whalezhao.github.io/aster-qa/

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18 · Vite · Ant Design 5 · Ant Design X · TanStack Query |
| Backend | FastAPI · SQLAlchemy 2 (async) · Alembic · PostgreSQL 17 |
| Runner | Node 20 · Playwright · midscene-test (an isolated working directory per run) |
| Deployment | Docker Compose |

## Quick start (Docker Compose)

Prerequisites: Docker and Docker Compose v2.

```bash
git clone https://github.com/whalezhao/aster-qa.git
cd aster-qa

cp .env.example .env
# Edit .env: change at least POSTGRES_PASSWORD and SECRET_KEY
#   Generate SECRET_KEY with: openssl rand -base64 48

docker compose up -d --build
```

Services:

| Service | Address | Description |
| --- | --- | --- |
| web | http://localhost:8080 | Frontend (nginx, proxies /api and /reports) |
| api | http://localhost:8000 | FastAPI (API docs at /docs) |
| worker | — | Execution queue consumer with Node and Chromium |

Create the initial administrator and sign in:

```bash
docker compose exec api python seed.py admin admin123 "Default Team"
```

Then open http://localhost:8080.

> The worker image contains Chromium and is about 1.5 GB on the first build. If you only
> need the UI, start just `postgres api web`.

If the build cannot reach PyPI or npm (corporate proxy or restricted DNS), build with the
host network:

```bash
BUILD_NETWORK=host bash scripts/docker-build.sh
docker compose up -d
```

### First run

1. Sign in with `admin / admin123` (change the password from the top-right menu).
2. Open **Projects** → create a project and set the application Base URL.
3. Open the project → **Model configuration** → set the model name, family, base URL,
   and API key.
   **There is no global model. A project without a configured model cannot generate or
   execute tests.**
4. Create a feature → open it → **Write cases with AI**, and describe what to test.
5. Create a test task, select the feature, and run it. Open the execution to see results
   and AI diagnosis.

### Test file upload and download

Upload a fixture under **Project → Environments & variables → environment row → Test
files**. Files are scoped to that environment. Note the key (for example `INVOICE_PDF`)
and reference it from a case:

```yaml
cases:
  - name: Upload an invoice and download the receipt
    steps:
      - upload:
          prompt: Click "Upload invoice" and choose the PDF in the file chooser
          file: INVOICE_PDF
      - aiAssert: The page shows the upload succeeded
      - download:
          trigger: Click "Download receipt"
          filename: receipt.pdf
          minBytes: 1
      - aiAssert: The page shows the download succeeded
```

`upload` also accepts `files: [KEY1, KEY2]`; `filename` / `minBytes` on
`download` are optional. Downloaded files are kept on the run and listed under
"Downloaded files" in the execution detail page.

### Database assertions

Add a connection under **Project → Environments & variables → environment row →
Database**. MySQL 8.x, OceanBase MySQL-compatible mode and PostgreSQL are supported.
Use a read-only account with `SELECT` only.

Compare a page value with a database column through `dbAssert`:

```yaml
cases:
  - name: Check order amount
    steps:
      - aiAct: Open the order detail page
      - dbAssert:
          datasource: QA_DB
          sql: SELECT payable_amount FROM orders WHERE order_no = ?
          params:
            - ${ORDER_NO}
          column: payable_amount
          prompt: The paid amount on the order detail page
          as: number
          tolerance: 0.01
```

- `prompt` lets the AI read the page value; use `selector` on stable pages instead.
- `params` uses placeholders: `?` for MySQL/OceanBase and `$1` for PostgreSQL; do not
  interpolate values into the SQL string.
- The runner allows one `SELECT` / `WITH` only, with connection/query timeouts and a row cap.
- Database credentials are encrypted at rest and injected only into the runner process;
  they never appear in YAML, generated config, or reports.

### Case dependency orchestration

Create a reusable flow under **Project → Case flows**: pick cases across features on the
left and choose prerequisites for each case on the right. Dependencies may cross features
but must stay within one project.

- Apply a flow when creating a task, or from the task's **Flow** tab; dependencies can be
  adjusted there after applying;
- Each orchestrated node runs as its own run. Nodes wait for their prerequisites and
  independent branches run in parallel;
- When a prerequisite fails or is blocked, its dependents are not executed and are recorded
  as **blocked by a prerequisite**, counted as failures in pass rate and quality gates;
- Cases outside the flow keep the original sharding and concurrent execution;
- **Rerun failed** on a flow batch reruns the failed/blocked subgraph; already successful
  prerequisites are not rerun;
- The flow editor has **Graph** and **Table** views. Nodes can be dragged and their
  positions are saved;
- Every save and rollback creates a version; use **Version history** to review and roll back;
- A `capture` node turns a page or database value into a flow variable that dependent nodes
  can reference as `${VARIABLE}`:
  ```yaml
  - capture:
      name: ORDER_NO
      selector: "#order-no"
      as: string
  ```
- Nodes can have a simple condition (`eq`, `ne`, `contains`, `gt`, `lt`). A false condition
  skips the node and its downstream; skipped nodes are not counted as failures;
- A node can repeat a fixed number of times, executing sequentially and passing each
  iteration's captured outputs to the next.

### Docker images (ACR / Docker Hub)

Production pulls from Alibaba Cloud ACR by default; Docker Hub is the fallback. Each release
publishes three images under `<version>`, `v<version>` and `latest` (Docker Hub since v0.2.0,
ACR since 0.6.29):

| Image | Purpose |
| --- | --- |
| `registry.cn-hangzhou.aliyuncs.com/han_private/aster-qa-api:<version>` | FastAPI |
| `registry.cn-hangzhou.aliyuncs.com/han_private/aster-qa-worker:<version>` | Runner (Node + Chromium) |
| `registry.cn-hangzhou.aliyuncs.com/han_private/aster-qa-web:<version>` | Frontend (nginx) |

The Docker Hub fallback uses the same names: `whalezhao/aster-qa-{api,worker,web}:<version>`.

Run a pinned release:

```bash
cp .env.example .env
# .env defaults to DOCKERHUB_NAMESPACE=registry.cn-hangzhou.aliyuncs.com/han_private
# set ASTER_QA_VERSION=0.6.29
docker login registry.cn-hangzhou.aliyuncs.com   # private ACR namespace, once / when credentials expire
docker compose pull
docker compose up -d
```

`DOCKERHUB_NAMESPACE` is an image prefix: a Docker Hub username, or a full prefix that includes
a registry. Set it to `whalezhao` to use the Docker Hub fallback.

Maintainer release:

```bash
docker login -u whalezhao                          # Docker Hub
docker login registry.cn-hangzhou.aliyuncs.com     # ACR (optional)
bash scripts/docker-release.sh                     # pushes to the prefix in DOCKERHUB_NAMESPACE
```

Pushing a `v*` tag also triggers `.github/workflows/docker-release.yml`, which builds multi-arch
images. Docker Hub needs `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`; ACR needs `ACR_REGISTRY`
(e.g. `registry.cn-hangzhou.aliyuncs.com`, no path), `ACR_USERNAME` and `ACR_PASSWORD`. When the
three ACR secrets are absent those steps are skipped and Docker Hub publishing is unchanged.

## Local development

Prerequisites: Python 3.13 + [uv](https://docs.astral.sh/uv/), Node 20, and Docker (only
for PostgreSQL).

```bash
# 1. Database
docker compose up -d postgres

# 2. Configuration
cp backend/.env.example backend/.env
cp backend/runner/.env.example backend/runner/.env

# 3. Dependencies
cd backend && uv sync && cd ..
cd frontend && npm ci && cd ..
cd backend/runner && npm ci && npx playwright install chromium && cd ../..
```

Start all four processes (PostgreSQL + API + worker + frontend):

```bash
bash scripts/dev.sh
```

Open http://localhost:5173. Create an account on first use:

```bash
cd backend && uv run python seed.py admin admin123 "Default Team"
```

## Configuration

Every option is available as an environment variable. The backend reads `backend/.env`
(in Docker, Compose injects the values).

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql+asyncpg://qa:qa@localhost:5432/qa_manage` | Database connection string |
| `SECRET_KEY` | `dev-only-change-me` | JWT signing key. **Must be changed in production** (≥32 bytes) |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `720` | Login token lifetime |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Allowed frontend origins (comma-separated) |
| `RUNNER_DIR` | `runner` | midscene runner directory (relative to `backend/`) |
| `CASE_TIMEOUT_MS` | `600000` | Timeout for a single test case |
| `ARTIFACT_CLEANUP_ENABLED` | `true` | Whether to clean execution artifacts periodically |
| `ARTIFACT_RETENTION_DAYS` | `30` | Retention for artifacts without a task |
| `ARTIFACT_KEEP_PER_TASK` | `5` | Recent batches kept per task (shard runs in a batch are kept together) |
| `WORKER_CONCURRENCY` | `4` | Slot limit per worker process; the global cap is configured in the UI |
| `WORKER_REPLICAS` | `1` | Number of worker replicas (Compose scaling); still bounded by the global cap |
| `WORKER_STALE_SECONDS` | `90` | Worker heartbeat timeout before its runs can be recovered by another worker |
| `WORKER_NETWORK` | empty (Compose network) | Worker network mode; set `host` only when the worker must reach the host/LAN, and set `WORKER_DATABASE_URL` as well |
| `WORKER_DATABASE_URL` | `postgresql+asyncpg://qa:qa@postgres:5432/qa_manage` | Worker database URL; use `127.0.0.1` when `WORKER_NETWORK=host` |
| `ASSETS_DIR` | `assets` | Project test-file directory; the API and workers must share it (Compose mounts `test_assets`) |
| `MAX_UPLOAD_BYTES` | `20971520` | Per-file upload limit (20 MB) |
| `MAX_PROJECT_ASSETS_BYTES` | `104857600` | Per-project test-file quota (100 MB) |
| `MAX_DOWNLOAD_BYTES` | `52428800` | Per-case download limit (50 MB) |

The runner also supports `HEADLESS`, `CHROMIUM_NO_SANDBOX` (needed inside containers),
and `MIDSCENE_*` variables. See `backend/runner/.env.example`.

### Execution concurrency and scaling

- **Global concurrency cap** is configured on the **Test tasks** page
  (`max_concurrent_runs`) and shared by all workers. Each worker process is also limited
  by `WORKER_CONCURRENCY`.
- **Horizontal scaling**: `docker compose up -d --scale worker=2`. Workers register
  through `worker_heartbeats`; a new worker only recovers runs owned by a worker whose
  heartbeat has expired, so it will not kill runs that are still executing elsewhere.
- **Speed up a single project with many YAML files**: “cases per run” splits the cases of
  one project into multiple runs, which are dispatched to different slots in parallel.
  Set it to 0 to keep one run per project (no sharding).
- Before scaling, check model concurrency/rate limits and machine memory. Each run is a
  Chromium instance; model calls are usually the real bottleneck.

## Data and artifacts

- Execution artifacts (reports, screenshots, logs) live in
  `backend/runner/.runs/<run_id>/` and are cleaned according to the retention policy.
- Metrics in the database are decoupled from artifacts: deleting files does not change
  statistics.
- Deleting a task also deletes its execution records and local artifacts (active runs are
  skipped).
- Migrations: `cd backend && uv run alembic upgrade head` (the API also runs them on
  startup).

## Tests

```bash
cd backend
uv run ruff check app worker.py scripts tests
uv run pytest -q
```

Frontend type check and build:

```bash
cd frontend
npm run build
```

## Directory layout

```
backend/
  app/                FastAPI app (api / models / ai_case / ai_review / quota / retention …)
  app/runner/         Runner wrapper (staging, subprocess, artifact parsing, path cleanup)
  migrations/         Alembic migrations
  runner/             midscene runner (Node, separate node_modules)
  worker.py           Execution queue consumer
  tests/              Pure-logic regression tests
frontend/
  src/pages/          Pages (projects / features / tasks / executions / stats / teams …)
  src/components/     Shared components (table adapter, AI mascot, logo, error boundary …)
  nginx.conf          Production reverse-proxy configuration
docker-compose.yml
```

## Design decisions

- **The runner is a separate process**: `uvicorn --reload` would kill long-running tasks,
  so the worker runs independently.
- **Task status is derived**: it is aggregated from runs rather than stored, and list
  reads self-heal historical drift.
- **Model configuration is project-level**: there is no global fallback, so there is no
  ambiguity about which model a case ran on.
- **AI advises, never blocks**: signing and execution remain possible; conclusions are
  stored and traceable.
- **Report access uses unguessable URLs**: reports need localStorage and independent
  subresources; signed URLs would be too costly.

## License

[MIT](LICENSE)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and pull-request guidance. For
security issues, follow [SECURITY.md](SECURITY.md) and report privately instead of
opening a public issue.
