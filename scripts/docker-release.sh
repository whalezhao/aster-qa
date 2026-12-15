#!/usr/bin/env bash
# 构建并推送镜像到 DOCKERHUB_NAMESPACE 指向的前缀（变量名沿用旧名），
# 未配置时默认阿里云 ACR 的 registry.cn-hangzhou.aliyuncs.com/han_private。
#
#   docker login registry.cn-hangzhou.aliyuncs.com   # ACR
#   bash scripts/docker-release.sh            # 使用 pyproject 版本
#   bash scripts/docker-release.sh 0.2.1      # 显式指定版本（必须与项目版本一致）
#
# 推送：
#   <前缀>/aster-qa-api:<version>      + v<version> + latest
#   <前缀>/aster-qa-worker:<version>   + v<version> + latest
#   <前缀>/aster-qa-web:<version>      + v<version> + latest

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

PROJECT_VERSION="$(sed -n 's/^version = "\([^"]*\)"/\1/p' backend/pyproject.toml | head -1)"
VERSION="${1:-$PROJECT_VERSION}"
if [ "$VERSION" != "$PROJECT_VERSION" ]; then
  echo "版本不一致：参数=$VERSION 项目=$PROJECT_VERSION" >&2
  exit 1
fi
FRONTEND_VERSION="$(sed -n 's/^  "version": "\([^"]*\)",/\1/p' frontend/package.json | head -1)"
if [ "$VERSION" != "$FRONTEND_VERSION" ]; then
  echo "版本不一致：backend=$VERSION frontend=$FRONTEND_VERSION" >&2
  exit 1
fi

NAMESPACE="${DOCKERHUB_NAMESPACE:-registry.cn-hangzhou.aliyuncs.com/han_private}"
PREFIX="${NAMESPACE}/aster-qa"

echo "==> 构建 $VERSION 镜像（命名空间 $NAMESPACE）"
ASTER_QA_VERSION="$VERSION" DOCKERHUB_NAMESPACE="$NAMESPACE" \
  bash scripts/docker-build.sh

REGISTRY="${NAMESPACE%%/*}"
if [ "$REGISTRY" = "$NAMESPACE" ]; then
  LOGIN_HINT="docker login -u $NAMESPACE"
else
  LOGIN_HINT="docker login $REGISTRY"
fi

echo
echo "==> 推送镜像。如果失败，请先：$LOGIN_HINT"
for image in api worker web; do
  for tag in "$VERSION" "v$VERSION" latest; do
    ref="${PREFIX}-${image}:${tag}"
    echo "==> push $ref"
    docker push "$ref"
  done
done

echo
echo "完成："
echo "  镜像前缀：${NAMESPACE}"
