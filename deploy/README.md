# 远程部署（SSH + Docker）

`deploy/remote.sh` 从本机通过 ssh 部署到任意 Docker 主机：本机构建并推送镜像，远端拉取、升级服务、健康检查。
默认 dry-run，只打印将要执行的命令。

## 前提

1. 本机能免密 ssh 到目标机（脚本用 `BatchMode=yes`，不会提示输密码）。
2. 目标机已装 docker + docker compose v2，项目目录里已有填好的 `.env`（数据库连接、副本数等）。
3. 目标机已 `docker login` 镜像仓库：生产默认是 ACR 私有命名空间，需登录 `registry.cn-hangzhou.aliyuncs.com`。
4. 目标版本镜像已发布（CI 或本机 `bash scripts/docker-release.sh`）。
5. 本机有 `rsync` 和 `curl`。

## 配置

配置只放本机，不进仓库：

```bash
mkdir -p ~/.config/aster-qa
cp deploy/remote.env.example ~/.config/aster-qa/remote.env
$EDITOR ~/.config/aster-qa/remote.env
```

目录名 `aster-qa` 只是本项目的本地配置目录，可换成任意名字，并用 `DEPLOY_CONF` 指向实际文件。

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `DEPLOY_SSH` | 是 | ssh 目标，如 `user@host` |
| `DEPLOY_DIR` | 是 | 目标机上的项目目录（绝对路径，目录内有 `.env`） |
| `DEPLOY_URL` | 是 | web 入口；根路径 200 视为 web 健康，api 默认在同一入口下查 `/health` |
| `DEPLOY_API_URL` | 否 | api 独立入口，默认复用 `DEPLOY_URL` |
| `DEPLOY_EXPECTED_WORKERS` | 否 | 期望心跳数，默认读远端 `.env` 的 `WORKER_REPLICAS`，再缺省 1 |
| `DEPLOY_SKIP_PULL` | 否 | `1` 时完全跳过拉取，直接用目标机已有镜像；默认拉取，失败时会尝试自动改用本地镜像（见「离线 / 无法拉镜像」） |
| `DEPLOY_EXTRA_COMPOSE` | 否 | 目标机本地的 compose 覆盖文件（远端路径）；不设时用 `$DEPLOY_DIR/docker-compose.extra.yml`，文件存在才作为最后一个 `-f` 追加（见下节） |

也可用同名环境变量覆盖，或 `DEPLOY_CONF=/path/to/file` 指定配置文件。
缺配置时脚本直接报错并提示本文件，不会带着空值往下跑。

## 宿主机本地 compose 覆盖文件（可选）

目标机可能有本机专用的 compose 覆盖（比如额外的网络、挂载、日志配置）。这个文件只存在于目标机，不随仓库同步。`deploy/remote.sh` 会在 `-f docker-compose.yml -f docker-compose.roll.yml` 之后再追加一个 `-f`：

- 未设置 `DEPLOY_EXTRA_COMPOSE`：默认尝试 `$DEPLOY_DIR/docker-compose.extra.yml`。文件存在才追加，不存在时行为与不带覆盖文件完全一致。
- 设置了 `DEPLOY_EXTRA_COMPOSE`：值为目标机上的路径（建议绝对路径）。文件不存在直接报错退出，不会带着缺文件继续部署。
- 实际生效的 `-f` 列表会出现在 dry-run / 真实执行的命令里，追加时还会打印一行“compose 覆盖文件：…”。
- `scripts/roll-workers.sh` 收到同一个文件后会用它做 worker 的 `up` / `ps`，保证 api / web 与 worker 的 compose 配置一致。
- 该文件不参与部署第 2 步的 rsync；脚本不会创建、修改或删除它。

## 用法

```bash
bash deploy/remote.sh --check              # 只读健康检查，不改任何东西
bash deploy/remote.sh                      # 预演部署，版本取 backend/pyproject.toml
bash deploy/remote.sh --yes                # 真正部署
bash deploy/remote.sh 0.6.30 --yes         # 部署指定版本
bash deploy/remote.sh --rollback           # 预演回滚到上次部署前的版本
bash deploy/remote.sh --rollback --yes     # 执行回滚
bash deploy/remote.sh --rollback 0.6.28 --yes   # 回滚到指定版本
```

`--check` 输出容器状态、web/api 的 HTTP 码、worker 心跳数、各服务（含 playground 三池）运行镜像 tag；失败返回 1。
它不回显 URL、IP 和远程路径，输出可以直接贴到 PR 或工单。

## 部署做了什么

1. 预检 ssh、远端目录、`.env`、`docker compose`。
2. 只同步 `docker-compose.yml`、`docker-compose.roll.yml`、`scripts/roll-workers.sh`（`rsync -az`，不带 `--delete`）。
3. `docker compose config --quiet` 校验远端配置。
4. 先 `docker compose pull api web worker playground playground-2 playground-3`（playground 与 worker 共用同一镜像，不产生额外下载）。拉取失败时，若远端已有目标版本的 api / web / worker 镜像则提示并继续，否则停，不动线上版本；`DEPLOY_SKIP_PULL=1` 可完全跳过拉取（见「离线 / 无法拉镜像」）。
5. 把「旧版本 + 时间」追加到远端 `.deploy-history`，备份 `.env` 为 `.env.bak-<时间>-<旧版本>`，再改 `.env` 的 `ASTER_QA_VERSION`。
6. `docker compose up -d --no-deps api web`。
7. 等 api `/health` 返回 200 后，`docker compose up -d --no-deps playground playground-2 playground-3` 重建调试容器池。顺序固定在 api/web 之后、worker 滚动之前：playground 池启动依赖 api 已就绪。**重建会终止正在进行的调试会话**，请安排在无调试会话的运维窗口（见「边界」）。
8. `bash scripts/roll-workers.sh` 滚动替换 worker（不直接 `up worker`）。
9. 健康检查：web `/` 200（≤180s）、api `/health` 200（≤120s）、worker 心跳达到期望数（≤120s），再核对 api / web / worker / playground 三池的运行镜像 tag 是否等于目标版本。

任何一步失败即停并提示回滚命令。

## 离线 / 无法拉镜像

生产默认镜像源是阿里云 ACR（`registry.cn-hangzhou.aliyuncs.com/han_private`）。目标机能连上 ACR 但拉取被拒时，先在目标机登录私有命名空间：

```bash
docker login registry.cn-hangzhou.aliyuncs.com
```

如果 `docker compose pull` 仍然卡在 registry、403 或超时，说明目标机连镜像仓库本身都不通，有两条路径：

- **自动兜底（默认）**：拉取失败后，脚本用目标版本 tag 检查远端是否已有所需的 `api`、`web`、`worker` 镜像（镜像名同样经 `ASTER_QA_VERSION` 注入解析，和 pull 会拉的一致；playground 三池与 worker 共用镜像，无需单独准备）。三个都在则提示一次并继续部署；缺任何一个就报错退出。确认镜像齐备前不会切换线上版本。
- **完全跳过拉取**：在 `remote.env` 或环境变量里设 `DEPLOY_SKIP_PULL=1`，脚本不执行 pull，直接把远端已有镜像当作目标版本上线。适合固定走「本机导入镜像」的部署机。

远端镜像不全时，在能访问 ACR 的本机拉取或构建后导出、传到目标机导入：

```bash
V=0.6.30   # 目标版本，需与 backend/pyproject.toml 一致
PREFIX=registry.cn-hangzhou.aliyuncs.com/han_private
# 本机 .env 的 DOCKERHUB_NAMESPACE 已设成 $PREFIX 时可直接构建；也可以先 docker pull 已有镜像
bash scripts/docker-build.sh
docker save $PREFIX/aster-qa-api:$V $PREFIX/aster-qa-web:$V $PREFIX/aster-qa-worker:$V -o aster-qa-$V.tar
scp aster-qa-$V.tar user@deploy-host:/tmp/
ssh user@deploy-host "docker load -i /tmp/aster-qa-$V.tar"
```

长期方案是修目标机到 ACR 的网络：在 `/etc/docker/daemon.json` 配好代理或 `registry-mirrors` 后重启 docker（见下方常见问题）。

## 回滚

```bash
bash deploy/remote.sh --rollback --yes
```

读取远端 `.deploy-history` 最后一条记录里的旧版本，重新拉取并切回去；成功后弹掉该条记录。
没有历史时（例如手工部署过）需要显式给版本号：`bash deploy/remote.sh --rollback <版本> --yes`。
回滚与部署走同一条切换流程：api / web、playground 三池、worker 都会切回旧版本（playground 三池同样会被重建，正在进行的调试会话会中断）。
回滚只切镜像 tag，不改 compose；数据库、卷、`.env` 的其他内容都不动。

## 边界

- 脚本只操作本仓库 compose 里的 `api`、`web`、`worker`、`playground` 系列服务；所有 `up` 都带 `--no-deps` 并点名服务，**不会重建数据库容器**（数据卷和实例都保持原样），也不会对 `postgres` 执行任何操作。
- worker 由仓库里的滚动脚本按蓝绿方式分组替换，等新组心跳就绪后再停旧组，避免中断正在执行的任务。
- 部署与回滚都会重建调试容器池（`playground`、`playground-2`、`playground-3`）。**重建会终止这三个池里正在进行的调试会话**（容器内会话状态不保留，调试记录以平台已保存的内容为准）。请把部署/回滚安排在无调试会话的运维窗口；新池在 api 就绪后才重建，排在 worker 滚动之前。
- 不 `sudo`、不写密码、不删远端文件；`.env` 只改 `ASTER_QA_VERSION` 一行（没有则追加）。
- 目标机网络慢时 `docker pull` 可能很久；脚本失败会停在拉取步骤，线上版本不受影响。

## 常见问题

- **拉取超时/403**：目标机访问镜像仓库受限。ACR 私有命名空间先确认已 `docker login registry.cn-hangzhou.aliyuncs.com`；仍然失败再检查 `/etc/docker/daemon.json` 的代理 / `registry-mirrors`，或先在目标机手动 `docker pull` 目标镜像确认网络。
- **心跳不达标**：`docker compose ps` 看 worker 容器是否在跑，`docker compose logs --tail=100 worker-a` 看启动错误；确认远端 `.env` 的 `WORKER_REPLICAS` 与实际一致。
- **web 200 但 api 不健康**：`/health` 会检查数据库，看数据库容器日志和 `WORKER_DATABASE_URL`。
- **上次部署中途失败**：直接 `bash deploy/remote.sh --rollback --yes`；如果还没有历史记录，用 `--rollback <上一个版本> --yes`。
