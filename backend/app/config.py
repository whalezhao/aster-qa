from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    database_url: str = "postgresql+asyncpg://qa:qa@localhost:5432/qa_manage"
    secret_key: str = "dev-only-change-me"
    access_token_expire_minutes: int = 720

    # 逗号分隔。部署到新域名时改这里，不用改代码。
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    runner_dir: str = "runner"
    case_timeout_ms: int = 600_000
    # 执行收尾时把 midscene HTML 报告转录成 Markdown + v2 结构化的超时。
    # 大报告（几十次 AI 调用、上百张截图）在慢机器上轻松超过 2 分钟；超时会被
    # 杀掉，只留下先写出的 report.md，前端就退回原始 Markdown。默认放宽到 10 分钟。
    report_transcript_timeout_seconds: float = 600.0
    # 批次聚合报告（多 run 合并）的转录超时
    report_merge_timeout_seconds: float = 600.0

    # 测试文件库。API 与 worker 必须指向同一份目录（Compose 里挂同一个卷）
    assets_dir: str = "assets"
    max_upload_bytes: int = 20 * 1024 * 1024
    max_project_assets_bytes: int = 100 * 1024 * 1024
    max_download_bytes: int = 50 * 1024 * 1024

    # 执行产物清理：后台协程每 24 小时跑一次
    artifact_cleanup_enabled: bool = True
    artifact_retention_days: int = 30
    artifact_keep_per_task: int = 10
    # 「成功」是否要求全部用例通过。默认 True：succeeded 且 failed=0、not_run=0、
    # total>0 才永久保留；total 为空的历史 run 归入非成功。改成 False 则按字面
    # status == succeeded 永久保留。
    artifact_keep_succeeded_only_passed: bool = True
    # 试跑是临时调试，产物和 run 行只留一小段时间
    artifact_debug_retention_hours: int = 24

    # worker 心跳超时：超过这个时间没心跳就视为失联，API 的 worker 状态页也用它
    worker_stale_seconds: int = 90

    # 模型健康巡检：默认 30 分钟一次，避免频繁消耗 token
    model_health_enabled: bool = True
    model_health_interval_seconds: int = 1800
    model_health_timeout_seconds: float = 20.0

    # 定时任务轮询间隔
    scheduler_poll_seconds: int = 20

    # 环境变量密钥。留空时从 SECRET_KEY 派生；轮换 SECRET_KEY 前请先单独设置它，
    # 否则已存的环境密钥会解不开。
    environment_secret_key: str = ""
    # 通知里拼报告链接用；留空则只发相对路径
    public_base_url: str = ""

    # Midscene Playground 控制服务地址（只在内网访问）
    # 调试台容器池：controlPort:uiPortBase,...；每个容器内再分 PLAYGROUND_SLOTS 个槽位
    playground_host: str = "127.0.0.1"
    playground_pool: str = "5801:19000"
    playground_slots: int = 10
    # 单个用户同时打开的调试会话上限
    playground_max_sessions_per_user: int = 2
    # 浏览器访问调试台 UI 用的主机名；留空取请求的 Host
    playground_public_host: str = ""
    # 控制端口的共享令牌（部署时设置；为空则不校验，方便本地开发）
    playground_token: str = ""
    # 调试会话先准备登录会话的上限。必须短于 nginx 的 300s，否则用户只会看到网关超时
    playground_session_prepare_seconds: int = 240

    # ---- MCP（远程 Model Context Protocol 接入）----
    # 对外可访问的站点根地址，OAuth 的 issuer 和 MCP 的 resource 都由它拼出来。
    # 必须和客户端实际访问的地址一致，否则 audience 校验会 401。
    mcp_public_base_url: str = "http://127.0.0.1:8001"
    mcp_enabled: bool = True
    # access token 一小时，refresh 30 天；授权码 60 秒一次性
    oauth_access_token_seconds: int = 3600
    oauth_refresh_token_days: int = 30
    oauth_code_seconds: int = 60
    # 登录页到点同意页之间那张「已登录」凭据的有效期
    oauth_login_ticket_seconds: int = 600

    # 浏览器出口代理的内置路由：主机或通配符=代理地址，逗号分隔。
    # 代理属于部署信息，客户不需要也不应该在环境里配。
    #   例：10.128.18.201=http://127.0.0.1:8889,*.corp.example=http://127.0.0.1:8890
    browser_proxy_routes: str = ""
    # 环境编辑里可选的网络出口：code:名称:代理地址，逗号分隔。
    # 环境只存 code（vpn:<code>），真实地址和凭证留在部署配置里。
    #   例：sinopharm:国药司库:http://127.0.0.1:8889,cnpc:CNPC:socks5://u:p@127.0.0.1:11081
    browser_proxy_options: str = ""

    @property
    def runner_path(self) -> Path:
        p = Path(self.runner_dir)
        return p if p.is_absolute() else (BACKEND_DIR / p).resolve()

    @property
    def assets_path(self) -> Path:
        p = Path(self.assets_dir)
        return p if p.is_absolute() else (BACKEND_DIR / p).resolve()


@lru_cache
def get_settings() -> Settings:
    return Settings()
