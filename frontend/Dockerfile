# 静态产物与目标架构无关，构建阶段固定在原生平台；否则 arm64 会在 QEMU 里跑 npm ci，
# 慢到超过 CI 的 90 分钟上限。
FROM --platform=$BUILDPLATFORM node:20-alpine AS build

WORKDIR /app

# 企业网络里 npmjs 慢或不通，构建时传国内源：--build-arg NPM_REGISTRY=...
# 内网链路容易断，多试几次比整层重建便宜
ARG NPM_REGISTRY=
RUN if [ -n "$NPM_REGISTRY" ]; then npm config set registry "$NPM_REGISTRY"; fi \
    && npm config set fetch-retries 5 \
    && npm config set fetch-retry-maxtimeout 120000

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# 同源部署：前端请求走相对路径 /api，由 nginx 反代到 api 容器
ARG VITE_API_BASE=
ENV VITE_API_BASE=${VITE_API_BASE}
RUN npm run build

FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
