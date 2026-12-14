#!/usr/bin/env bash
# 远程部署脚本：本机构建并推送镜像后，远端拉取、滚动升级、健康检查。
#
# 用法（默认 dry-run，只打印命令）：
#   bash deploy/remote.sh                       # 预演部署，目标版本取 backend/pyproject.toml
#   bash deploy/remote.sh --yes                 # 真正部署
#   bash deploy/remote.sh --check               # 只读健康检查（不修改任何东西）
#   bash deploy/remote.sh --rollback            # 预演回滚到上一次部署前的版本
#   bash deploy/remote.sh --rollback 0.6.28 --yes   # 回滚到指定版本
#
# 配置：复制 deploy/remote.env.example 到 ~/.config/aster-qa/remote.env 并填写，
# 或直接设置同名环境变量；缺失会报错并指向 deploy/README.md。
#   DEPLOY_SSH               ssh 目标，需免密（BatchMode）
#   DEPLOY_DIR               远端项目目录（绝对路径，已放好 .env）
#   DEPLOY_URL               web 入口地址；api 默认经同一入口的 /health 检查
#   DEPLOY_API_URL           可选，api 独立入口（默认复用 DEPLOY_URL）
#   DEPLOY_EXPECTED_WORKERS  可选，期望心跳数（默认读远端 .env 的 WORKER_REPLICAS）
#
# 部署前提：本机已 docker login，并执行 bash scripts/docker-release.sh 推送目标版本。
#
# 安全约束：
# - 所有 compose 命令点名服务并带 --no-deps，绝不重建数据库容器。
# - worker 不走 up，统一用 scripts/roll-workers.sh 蓝绿切换。
# - 调试容器池（playground 系列）随版本一起重建，会终止正在进行的调试会话；
#   顺序固定为 api/web -> playground -> worker 滚动。
# - 不 sudo、不写密码、只操作本仓库的 api / web / worker / playground。

set -Eeuo pipefail

CONFIG_FILE="${DEPLOY_CONF:-$HOME/.config/aster-qa/remote.env}"
if [[ -f "$CONFIG_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$CONFIG_FILE"
  set +a
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DC="docker compose -f docker-compose.yml -f docker-compose.roll.yml"
EXTRA_COMPOSE=""
HISTORY_FILE=".deploy-history"
# 调试容器池：与 worker 共用镜像，pull 不产生额外下载，但必须跟着版本重建。
PLAYGROUND_SERVICES="playground playground-2 playground-3"

ACTION=deploy
ASSUME_YES=0
TARGET_VERSION=""

usage() {
  cat <<'EOF'
用法（默认 dry-run，只打印命令）：
  bash deploy/remote.sh                       预演部署，目标版本取 backend/pyproject.toml
  bash deploy/remote.sh --yes                 真正部署
  bash deploy/remote.sh --check               只读健康检查（不修改任何东西）
  bash deploy/remote.sh --rollback            预演回滚到上一次部署前的版本
  bash deploy/remote.sh --rollback <版本> --yes   回滚到指定版本

配置：复制 deploy/remote.env.example 到 ~/.config/aster-qa/remote.env 并填写，
或用 DEPLOY_* 环境变量覆盖；说明见 deploy/README.md。
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check)    ACTION=check; shift ;;
    --rollback) ACTION=rollback; shift ;;
    --yes|-y)   ASSUME_YES=1; shift ;;
    -h|--help)  usage; exit 0 ;;
    [0-9]*)
      if [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        TARGET_VERSION="$1"; shift
      else
        echo "版本号不合法：$1" >&2; exit 2
      fi
      ;;
    *) echo "未知参数：$1" >&2; usage >&2; exit 2 ;;
  esac
done

# --check 只读，直接执行；部署/回滚默认 dry-run，--yes 才动手。
DRY_RUN=1
if [[ $ACTION == check || $ASSUME_YES -eq 1 ]]; then DRY_RUN=0; fi

step() { printf '\n== %s ==\n' "$*"; }
note() { printf '   %s\n' "$*"; }

require_config() {
  local missing=""
  [[ -n "${DEPLOY_SSH:-}" ]] || missing="$missing DEPLOY_SSH"
  [[ -n "${DEPLOY_DIR:-}" ]] || missing="$missing DEPLOY_DIR"
  [[ -n "${DEPLOY_URL:-}" ]] || missing="$missing DEPLOY_URL"
  if [[ -n "$missing" ]]; then
    echo "缺少部署配置：${missing# }" >&2
    echo "复制 deploy/remote.env.example 到 $CONFIG_FILE 并填写，或设置同名环境变量；说明见 deploy/README.md" >&2
    exit 2
  fi
  if [[ "$DEPLOY_DIR" != /* ]]; then
    echo "DEPLOY_DIR 必须是绝对路径：$DEPLOY_DIR" >&2
    exit 2
  fi
  API_BASE="${DEPLOY_API_URL:-$DEPLOY_URL}"
}

# 宿主机本地的 compose 覆盖文件：默认 $DEPLOY_DIR/docker-compose.extra.yml。
# 存在才追加为最后一个 -f；默认路径不存在时行为与不带覆盖文件完全一致。
resolve_extra_compose() {
  local path="${DEPLOY_EXTRA_COMPOSE:-${DEPLOY_DIR%/}/docker-compose.extra.yml}"
  if capture_remote "test -f $(printf '%q' "$path")" 2>/dev/null; then
    EXTRA_COMPOSE="$path"
    DC="$DC -f $(printf '%q' "$path")"
    note "compose 覆盖文件：$path"
  elif [[ -n "${DEPLOY_EXTRA_COMPOSE:-}" ]]; then
    echo "DEPLOY_EXTRA_COMPOSE 指定的文件在 ${DEPLOY_SSH}:${DEPLOY_DIR} 上不存在：$path" >&2
    exit 2
  fi
}

validate_version() {
  [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "版本号不合法：$1" >&2; exit 2; }
}

local_version() {
  sed -n 's/^version = "\([^"]*\)"/\1/p' "$ROOT/backend/pyproject.toml" | head -1
}

remote_cmd() { printf 'cd %q && %s' "$DEPLOY_DIR" "$1"; }

# 执行并打印；dry-run 只打印远端命令。
run_remote() {
  local cmd
  cmd=$(remote_cmd "$1")
  if [[ $DRY_RUN -eq 1 ]]; then
    printf '  [dry-run] %s\n' "$cmd"
    return 0
  fi
  printf '  + %s\n' "$cmd"
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$DEPLOY_SSH" "$cmd"
}

# 只读采集（不打印、不 dry-run）。
capture_remote() {
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$DEPLOY_SSH" "$(remote_cmd "$1")"
}

service_tag() {
  local svc=$1
  capture_remote "id=\$($DC ps -q $svc | head -n1); [[ -n \"\$id\" ]] && docker inspect -f '{{.Config.Image}}' \"\$id\" | sed 's/.*://'" 2>/dev/null || true
}

worker_tags() {
  capture_remote "ids=\$($DC ps -q worker worker-a worker-b); [[ -n \"\$ids\" ]] && docker inspect -f '{{.Config.Image}}' \$ids | sed 's/.*://' | sort -u" 2>/dev/null || true
}

workers_at_target() {
  local target=$1 tags
  tags=$(worker_tags)
  [[ -n "$tags" ]] || return 1
  ! printf '%s\n' "$tags" | grep -qvx "$target"
}

# playground 三池与 worker 共用镜像，逐个核对运行 tag。
playgrounds_at_target() {
  local target=$1 svc
  for svc in $PLAYGROUND_SERVICES; do
    [[ "$(service_tag "$svc")" == "$target" ]] || return 1
  done
  return 0
}

remote_env_version() {
  capture_remote "sed -n 's/^ASTER_QA_VERSION=//p' .env | head -1" 2>/dev/null || true
}

heartbeats() {
  capture_remote "$DC exec -T postgres psql -U qa -d qa_manage -t -A -c \"select count(*) from worker_heartbeats where heartbeat_at > now() - interval '30 seconds'\"" 2>/dev/null | tr -dc '0-9'
}

expected_workers() {
  local n="${DEPLOY_EXPECTED_WORKERS:-}"
  if [[ -z "$n" ]]; then
    n=$(capture_remote "sed -n 's/^WORKER_REPLICAS=//p' .env | head -1" 2>/dev/null || true)
  fi
  if [[ ! "$n" =~ ^[0-9]+$ ]] || (( n < 1 )); then n=1; fi
  printf '%s' "$n"
}

http_code() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$1" 2>/dev/null || true; }

wait_http_200() {
  local name=$1 url=$2 timeout=${3:-180} waited=0 code=''
  while (( waited < timeout )); do
    code=$(http_code "$url")
    if [[ "$code" == 200 ]]; then
      note "$name HTTP 200"
      return 0
    fi
    sleep 3
    waited=$((waited + 3))
  done
  note "$name 未在 ${timeout}s 内返回 200（最后：${code:-无响应}）"
  return 1
}

wait_heartbeats() {
  local expected=$1 timeout=${2:-120} waited=0 n=''
  while (( waited < timeout )); do
    n=$(heartbeats || true)
    if [[ -n "$n" ]] && (( n >= expected )); then
      note "worker 心跳 $n/$expected"
      return 0
    fi
    sleep 3
    waited=$((waited + 3))
  done
  note "worker 心跳未达标（${n:-0}/${expected}，30s 窗口）"
  return 1
}

preflight() {
  step "预检"
  command -v rsync >/dev/null || { note "本机缺少 rsync"; exit 1; }
  ssh -o BatchMode=yes -o ConnectTimeout=5 "$DEPLOY_SSH" true \
    || { note "无法免密 ssh $DEPLOY_SSH"; exit 1; }
  capture_remote "test -d . && test -f .env" \
    || { note "远端项目目录或 .env 不存在，检查 DEPLOY_DIR（见 deploy/README.md）"; exit 1; }
  capture_remote "docker compose version" >/dev/null \
    || { note "远端 docker compose 不可用"; exit 1; }
  note "ssh 与远端 docker compose 正常"
}

# 只同步运行所需的 compose 文件与滚动脚本；不 --delete，不碰 .env 与产物目录。
sync_sources() {
  step "同步 compose 与滚动脚本"
  local dest="$DEPLOY_SSH:$DEPLOY_DIR/"
  if [[ $DRY_RUN -eq 1 ]]; then
    printf '  [dry-run] rsync docker-compose.yml docker-compose.roll.yml -> %s\n' "$dest"
    printf '  [dry-run] rsync scripts/roll-workers.sh -> %sscripts/\n' "$dest"
    return 0
  fi
  printf '  + rsync compose 文件 -> %s\n' "$dest"
  rsync -az -e "ssh -o BatchMode=yes" docker-compose.yml docker-compose.roll.yml "$dest"
  printf '  + rsync scripts/roll-workers.sh -> %sscripts/\n' "$dest"
  rsync -az -e "ssh -o BatchMode=yes" scripts/roll-workers.sh "${dest}scripts/"
}

# 远端是否已有 api / web / worker 的目标版本镜像（tag 与 pull 一致，靠 ASTER_QA_VERSION 注入）。
remote_images_present() {
  local target=$1 imgs img missing=""
  imgs=$(capture_remote "ASTER_QA_VERSION='$target' $DC config --images" 2>/dev/null \
    | grep -E '/aster-qa-(api|web|worker):' | sort -u || true)
  [[ -n "$imgs" ]] || return 1
  while IFS= read -r img; do
    [[ -n "$img" ]] || continue
    capture_remote "docker image inspect '$img'" >/dev/null 2>&1 || missing="$missing $img"
  done <<< "$imgs"
  if [[ -n "$missing" ]]; then
    note "远端缺少目标镜像：${missing# }"
    return 1
  fi
  return 0
}

# DEPLOY_SKIP_PULL=1 完全跳过拉取；默认拉取，失败时若远端已齐备目标镜像则继续。
pull_images() {
  local target=$1
  if [[ "${DEPLOY_SKIP_PULL:-0}" == 1 ]]; then
    note "DEPLOY_SKIP_PULL=1：跳过拉取；远端必须已有所需 $target 的 api / web / worker 镜像（playground 共用 worker 镜像）。"
    return 0
  fi
  if run_remote "ASTER_QA_VERSION='$target' $DC pull --quiet api web worker $PLAYGROUND_SERVICES"; then
    return 0
  fi
  # dry-run 下 run_remote 不会失败，这里只处理真实拉取失败。
  if [[ $DRY_RUN -eq 0 ]] && remote_images_present "$target"; then
    note "拉取失败，但远端已有所需 $target 镜像，继续部署（未拉取任何东西）。"
    return 0
  fi
  note "拉取失败，且远端没有完整的 $target 镜像。可先在目标机导入镜像（见 deploy/README.md「离线 / 无法拉镜像」），或设置 DEPLOY_SKIP_PULL=1。"
  exit 1
}

# 历史格式：<版本> <ISO 时间>，版本固定在第一个字段。
record_history() {
  [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 0
  run_remote "echo '$1' \"\$(date -Iseconds)\" >> $HISTORY_FILE"
}

backup_env() {
  run_remote "cp -p .env .env.bak-\$(date +%Y%m%d-%H%M%S)-${1:-unknown}"
}

set_remote_version() {
  local v=$1
  run_remote "if grep -q '^ASTER_QA_VERSION=' .env; then sed -i 's/^ASTER_QA_VERSION=.*/ASTER_QA_VERSION=$v/' .env; else echo 'ASTER_QA_VERSION=$v' >> .env; fi"
}

last_history_version() {
  capture_remote "tail -n1 $HISTORY_FILE 2>/dev/null | cut -d' ' -f1" 2>/dev/null || true
}

pop_history() {
  run_remote "sed -i '\$d' $HISTORY_FILE"
}

# 切版本后起 api/web（--no-deps 不连带 postgres），再重建 playground 池，
# 最后 worker 走蓝绿滚动；playground 依赖 api 已就绪，必须排在 worker 之前。
switch_release() {
  local target=$1 from=$2
  step "拉取 $target 镜像（api / web / worker，playground 共用 worker 镜像）"
  pull_images "$target"

  step "记录回滚点并切换版本（${from:-未知} -> ${target}）"
  record_history "$from"
  backup_env "$from"
  set_remote_version "$target"

  step "启动 api / web（--no-deps，不碰 postgres 与 playground）"
  run_remote "$DC up -d --no-deps api web"

  step "重建调试容器池（${PLAYGROUND_SERVICES}，--no-deps）"
  if [[ $DRY_RUN -eq 1 ]]; then
    note "[dry-run] api 就绪后重建 playground；会终止正在进行的调试会话"
  else
    note "重建 playground 会终止正在进行的调试会话。"
    wait_http_200 api "${API_BASE%/}/health" 120 \
      || { note "api 未就绪，停止部署（playground 重建依赖 api）"; exit 1; }
  fi
  run_remote "$DC up -d --no-deps $PLAYGROUND_SERVICES"

  step "滚动升级 worker（scripts/roll-workers.sh）"
  local extra_env=""
  if [[ -n "$EXTRA_COMPOSE" ]]; then
    extra_env="DEPLOY_EXTRA_COMPOSE=$(printf '%q' "$EXTRA_COMPOSE") "
  fi
  run_remote "${extra_env}bash scripts/roll-workers.sh"
}

verify_release() {
  local target=$1 expected api_tag web_tag w_tags t bad=0 svc pg_list="" pg_tag
  step "健康检查（目标版本 ${target}）"
  if [[ $DRY_RUN -eq 1 ]]; then
    note "[dry-run] 部署后检查：web / 与 api /health 返回 200；worker 心跳达标；api / web / worker / playground 运行镜像 tag = $target"
    return 0
  fi
  wait_http_200 web "${DEPLOY_URL%/}/" 180 || return 1
  wait_http_200 api "${API_BASE%/}/health" 120 || return 1

  expected=$(expected_workers)
  wait_heartbeats "$expected" 120 || return 1

  api_tag=$(service_tag api)
  web_tag=$(service_tag web)
  w_tags=$(worker_tags | paste -sd, -)
  for svc in $PLAYGROUND_SERVICES; do
    pg_tag=$(service_tag "$svc")
    pg_list="${pg_list:+$pg_list,}${pg_tag:-未知}"
    [[ "$pg_tag" == "$target" ]] || { note "$svc 镜像 tag ${pg_tag:-未知} 不是 $target"; bad=1; }
  done
  note "运行版本 api=${api_tag:-未知} web=${web_tag:-未知} worker=${w_tags:-未知} playground=${pg_list}"
  [[ "$api_tag" == "$target" ]] || { note "api 镜像 tag 不是 $target"; bad=1; }
  [[ "$web_tag" == "$target" ]] || { note "web 镜像 tag 不是 $target"; bad=1; }
  for t in ${w_tags//,/ }; do
    [[ "$t" == "$target" ]] || { note "worker 镜像 tag $t 不是 $target"; bad=1; }
  done
  return $bad
}

deploy() {
  local target=$1 from
  from=$(remote_env_version)
  [[ -n "$from" ]] || from=$(service_tag api)

  preflight
  resolve_extra_compose
  if [[ $DRY_RUN -eq 0 && "$from" == "$target" ]] \
    && [[ "$(service_tag api)" == "$target" ]] \
    && [[ "$(service_tag web)" == "$target" ]] \
    && workers_at_target "$target" \
    && playgrounds_at_target "$target"; then
    note "当前已是 ${target}，无需部署"
    return 0
  fi

  sync_sources
  capture_remote "$DC config --quiet" || { note "远端 compose 配置校验失败"; exit 1; }
  switch_release "$target" "$from"
  if ! verify_release "$target"; then
    note "健康检查未通过。回滚：bash deploy/remote.sh --rollback --yes"
    exit 1
  fi
  if [[ $DRY_RUN -eq 1 ]]; then note "dry-run 结束：未做任何改动，加 --yes 才会真正部署。"; else note "完成：$target 已上线。"; fi
}

check() {
  local web api n expected api_tag web_tag w_tags rc=0 svc pg_list="" pg_tag
  resolve_extra_compose
  step "容器状态"
  capture_remote "$DC ps --format 'table {{.Name}}\t{{.Image}}\t{{.Status}}'" || { note "读取容器状态失败"; rc=1; }

  expected=$(expected_workers)
  web=$(http_code "${DEPLOY_URL%/}/")
  api=$(http_code "${API_BASE%/}/health")
  n=$(heartbeats || true)
  api_tag=$(service_tag api)
  web_tag=$(service_tag web)
  w_tags=$(worker_tags | paste -sd, -)
  for svc in $PLAYGROUND_SERVICES; do
    pg_tag=$(service_tag "$svc")
    pg_list="${pg_list:+$pg_list,}${pg_tag:-未知}"
  done

  step "健康检查"
  printf '   %-10s %s\n' web "HTTP ${web:-无响应}"
  printf '   %-10s %s\n' api "HTTP ${api:-无响应}（/health，含数据库）"
  printf '   %-10s %s\n' worker "心跳 ${n:-0}/${expected}（30s 窗口）"
  printf '   %-10s api=%s web=%s worker=%s playground=%s\n' 版本 "${api_tag:-未知}" "${web_tag:-未知}" "${w_tags:-未知}" "${pg_list:-未知}"

  [[ "$web" == 200 ]] || { note "web 非 200"; rc=1; }
  [[ "$api" == 200 ]] || { note "api /health 非 200"; rc=1; }
  if [[ -z "$n" ]] || (( n < expected )); then
    note "worker 心跳不足（${n:-0}/${expected}）"; rc=1
  fi
  return $rc
}

rollback() {
  local target=$1 from used_history=0
  from=$(remote_env_version)
  [[ -n "$from" ]] || from=$(service_tag api)

  if [[ -z "$target" ]]; then
    target=$(last_history_version)
    used_history=1
    if [[ -z "$target" ]]; then
      note "没有部署历史（远端 $HISTORY_FILE 为空）。指定版本：bash deploy/remote.sh --rollback <版本> --yes"
      exit 1
    fi
  fi
  validate_version "$target"

  preflight
  resolve_extra_compose
  if [[ $DRY_RUN -eq 0 && "$from" == "$target" ]] \
    && [[ "$(service_tag api)" == "$target" ]] \
    && [[ "$(service_tag web)" == "$target" ]] \
    && workers_at_target "$target" \
    && playgrounds_at_target "$target"; then
    note "当前已是 ${target}，无需回滚"
    if [[ $used_history -eq 1 ]]; then pop_history; fi
    return 0
  fi

  sync_sources
  capture_remote "$DC config --quiet" || { note "远端 compose 配置校验失败"; exit 1; }
  switch_release "$target" "$from"
  if ! verify_release "$target"; then
    note "回滚后健康检查未通过，查看 docker compose logs api。"
    exit 1
  fi
  if [[ $used_history -eq 1 ]]; then pop_history; fi
  if [[ $DRY_RUN -eq 1 ]]; then note "dry-run 结束：未做任何改动，加 --yes 才会真正回滚。"; else note "完成：已回滚到 ${target}。"; fi
}

trap 'rc=$?; echo "[失败] 退出码 ${rc}（第 ${BASH_LINENO[0]:-$LINENO} 行）。" >&2; if [[ $ACTION != check ]]; then echo "已做的改动不会自动撤销；修复后可 bash deploy/remote.sh --rollback --yes，或重新 --yes 部署。" >&2; fi' ERR

if [[ $DRY_RUN -eq 1 && $ACTION != check ]]; then
  note "dry-run：只打印命令，不执行。确认后加 --yes。"
fi

case "$ACTION" in
  deploy)
    require_config
    TARGET_VERSION="${TARGET_VERSION:-$(local_version)}"
    validate_version "$TARGET_VERSION"
    deploy "$TARGET_VERSION"
    ;;
  rollback)
    require_config
    rollback "$TARGET_VERSION"
    ;;
  check)
    require_config
    check
    ;;
esac
