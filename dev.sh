#!/usr/bin/env bash
# 本地开发：postgres（Docker）+ FastAPI(8001) + 调试台控制服务(5801) + Vite(5173) 一起起。
# 供 .claude/launch.json 的 dev server 配置调用；Vite 在前台，退出时收掉后端。
set -euo pipefail
ROOT=$(cd "$(dirname "$0")" && pwd)
cd "$ROOT"

# 只拉 postgres：api/web 容器会占用 8001/8081，和宿主机开发冲突
if ! docker ps --format '{{.Names}}' | grep -qx 'aster-qa-local-postgres-1'; then
  docker compose --env-file .env.local-docker \
    -f docker-compose.yml -f .claude/docker-compose.local.yml \
    -p aster-qa-local up -d postgres
fi

# 本地库用 compose 覆盖后的端口/密码；backend/.env 里的是旧的 5433
set -a
. "$ROOT/.env.local-docker"
set +a
export DATABASE_URL="postgresql+asyncpg://qa:${POSTGRES_PASSWORD}@127.0.0.1:${POSTGRES_PORT:-5434}/qa_manage"

API_PID=""
PLAYGROUND_PID=""
trap 'for pid in "$API_PID" "$PLAYGROUND_PID"; do if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi; done' EXIT INT TERM

# 已经有人占着 8001（比如手动起的 uvicorn）就不再起第二个
if ! curl -s -o /dev/null --max-time 1 http://127.0.0.1:8001/api/teams; then
  (
    cd "$ROOT/backend"
    exec uv run uvicorn app.main:app --host 127.0.0.1 --port 8001
  ) &
  API_PID=$!
fi

# 前端起来后再连带启动调试台的会话控制服务（5801）；
# 不启动的话平台会报「调试台服务不可用」
(
  for _ in $(seq 1 100); do
    if curl -s -o /dev/null --max-time 1 http://localhost:5173; then break; fi
    sleep 0.2
  done
  if ! curl -s -o /dev/null --max-time 1 http://127.0.0.1:5801/health; then
    cd "$ROOT/backend/runner"
    exec node scripts/playground-server.mjs
  fi
) &
PLAYGROUND_PID=$!

cd "$ROOT/frontend"
npm run dev