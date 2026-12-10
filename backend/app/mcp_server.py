"""远程 MCP 服务：把 Aster QA 的读写能力暴露给支持 Streamable HTTP 的客户端。

设计取舍（与 app/oauth.py 配套）：

- 与 FastAPI **同进程**：工具直接调服务层/端点函数，不绕一圈 HTTP 调自己，于是
  规范里「不得把客户端 token 透传给上游 API」天然成立，REST 侧鉴权一行不用改。
- 工具参数里的 UUID 一律用字符串接收再自己解析：MCP 客户端的 JSON Schema 对
  format=uuid 支持不一致，交给 pydantic 校验反而容易报难懂的错。
- 执行是异步的（worker 队列 + 全局并发上限），所以触发类工具立即返回 run_id，
  由客户端轮询 get_run_status。报告只给 URL，不吐字节。
"""

import ipaddress
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from mcp.server import MCPServer
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.settings import (
    AuthSettings,
    ClientRegistrationOptions,
    RevocationOptions,
)
from mcp.server.mcpserver.exceptions import ToolError
from sqlalchemy import func, select

from . import oauth
from .config import get_settings
from .db import SessionLocal
from .deps import ROLE_RANK, visible_team_ids
from .models import (
    CaseResult,
    Feature,
    Project,
    ProjectEnvironment,
    Run,
    Team,
    TeamMember,
    TestCase,
    TestTask,
    User,
)

READ = "qa:read"
RUN = "qa:run"
WRITE = "qa:write"

INSTRUCTIONS = """Aster QA 是测试用例与回归执行平台。
先用 list_projects / list_features 找到目标，再 list_cases 看用例、list_tasks 看任务。
触发执行用 run_task，它立即返回 run_id，之后用 get_run_status 轮询，
结果明细用 get_case_results，报告用 get_report_url 拿浏览器地址。
所有读写都按你的团队角色鉴权，越权会直接报错。"""


# --------------------------------------------------------------------- 基础工具


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _uuid(raw: str, field: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(raw))
    except (ValueError, AttributeError, TypeError):
        raise ToolError(f"{field} 不是合法的 UUID：{raw}") from None


def _fail(exc: HTTPException) -> ToolError:
    """端点函数抛的 403/404/409 原样转成工具错误，措辞保持一致。"""
    return ToolError(str(exc.detail))


async def _actor(scope: str) -> User:
    """取当前 MCP 调用的用户，并校验 token scope。

    身份来自 OAuth access token 的 subject，不是请求参数 —— 客户端无法伪造成别人。
    """
    token = get_access_token()
    if token is None or not token.subject:
        raise ToolError("未认证：请在 MCP 客户端重新授权")
    if scope not in token.scopes:
        raise ToolError(f"当前授权没有 {scope} 权限，请在 MCP 客户端重新授权并勾选该权限")
    async with SessionLocal() as db:
        user = await db.get(User, _uuid(token.subject, "token subject"))
    if user is None or not user.is_active:
        raise ToolError("账号不存在或已停用")
    return user


async def _ensure_team(user: User, team_id: uuid.UUID, minimum: str = "member") -> None:
    """团队权限口径与 REST 侧一致：superuser 视为 owner，无成员关系按不存在处理。"""
    if user.is_superuser:
        return
    async with SessionLocal() as db:
        role = (
            await db.execute(
                select(TeamMember.role).where(
                    TeamMember.team_id == team_id, TeamMember.user_id == user.id
                )
            )
        ).scalar_one_or_none()
    if role is None:
        raise ToolError("测试团队不存在")
    if ROLE_RANK[role] < ROLE_RANK[minimum]:
        raise ToolError(f"需要 {minimum} 及以上权限")


async def _load_project(user: User, project_id: uuid.UUID, minimum: str = "member") -> Project:
    async with SessionLocal() as db:
        project = await db.get(Project, project_id)
    if project is None:
        raise ToolError("项目不存在")
    await _ensure_team(user, project.team_id, minimum)
    return project


def _report_url(run_id: uuid.UUID) -> str:
    base = get_settings().mcp_public_base_url.rstrip("/")
    return f"{base}/reports/{run_id}/index.html"


def _resolve_log_path(raw: str | None) -> Path | None:
    """run.work_dir 可能是历史绝对路径，也可能只在容器内存在；按 /runner/ 之后重定位。"""
    if not raw:
        return None
    path = Path(raw)
    if path.exists():
        return path / "stdout.log"
    marker = "/runner/"
    if marker in raw:
        return get_settings().runner_path / raw.split(marker, 1)[1] / "stdout.log"
    return None


# ------------------------------------------------------------------------ 构建


class _DiscoveryFriendly401:
    """没带 token 的 401 不要带 error="invalid_token"。

    SDK 对「没带凭证」和「凭证无效」都回 `error="invalid_token"`，客户端据此判定为
    「Key/Token 无效」，不会去发起 OAuth 授权。RFC 6750 规定没有凭证时不该带错误码，
    这里把无 Authorization 头的 401 改写成只带 resource_metadata 的裸质询。
    """

    def __init__(self, app) -> None:
        self.app = app
        self.challenge = (
            f'Bearer resource_metadata="{oauth.issuer_url()}/.well-known/oauth-protected-resource/mcp", '
            f'scope="{" ".join(oauth.ALL_SCOPES)}"'
        )

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or not scope.get("path", "").startswith("/mcp"):
            await self.app(scope, receive, send)
            return
        if any(key.lower() == b"authorization" for key, _ in scope["headers"]):
            await self.app(scope, receive, send)
            return

        async def rewrite(message):
            if message["type"] == "http.response.start" and message["status"] == 401:
                headers = [(k, v) for k, v in message["headers"] if k.lower() != b"www-authenticate"]
                headers.append((b"www-authenticate", self.challenge.encode()))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, rewrite)


def _allow_private_http_issuer() -> None:
    """放宽 SDK 的「issuer 必须 HTTPS」——仅限私有网段的明文部署。

    SDK 只认 localhost/127.0.0.1 的 http，可内网部署的地址是 172.17.x 这类私网 IP，
    SDK 会直接抛 ValueError 让进程起不来。这里允许 RFC1918 与 IPv6 ULA，公网 http 仍拒绝。
    """
    from mcp.server.auth import routes as auth_routes

    original = auth_routes.validate_issuer_url

    def validate(url) -> None:
        if url.scheme == "http":
            try:
                ip = ipaddress.ip_address((url.host or "").strip("[]"))
            except ValueError:
                ip = None
            if ip is not None and ip.is_private:
                if url.fragment or url.query:
                    raise ValueError("Issuer URL must not have a fragment or query")
                return
        original(url)

    auth_routes.validate_issuer_url = validate


def build_server() -> MCPServer:
    settings = get_settings()
    _allow_private_http_issuer()
    server = MCPServer(
        name="aster-qa",
        version="0.6.25",
        instructions=INSTRUCTIONS,
        # 2.3.0 里授权服务器 provider 同时充当令牌校验器（load_access_token），
        # 两个都传会直接报错。
        auth_server_provider=oauth.AsterOAuthProvider(),
        auth=AuthSettings(
            issuer_url=oauth.issuer_url(),
            resource_server_url=oauth.resource_url(),
            validate_token_resource=True,
            client_registration_options=ClientRegistrationOptions(
                enabled=True,
                valid_scopes=oauth.ALL_SCOPES,
                # 客户端做 DCR 时通常不带 scope，用默认值注册；默认只给 qa:read 的话，
                # 后续 authorize 申请挑战头里的全部 scope 会被 SDK 判成「未注册的 scope」。
                default_scopes=oauth.ALL_SCOPES,
            ),
            revocation_options=RevocationOptions(enabled=True),
            service_documentation_url=f"{settings.mcp_public_base_url.rstrip('/')}/docs",
        ),
    )

    # 登录/同意页：SDK 的授权端点只负责校验参数并 302 到 provider.authorize() 给的地址，
    # 页面本身得自己挂，且不能带鉴权（浏览器是裸访问）。
    server.custom_route("/oauth/login", ["GET", "POST"])(oauth.login_route)
    server.custom_route("/oauth/consent", ["POST"])(oauth.consent_submit)

    # ------------------------------------------------------------------ 读

    @server.tool()
    async def whoami() -> dict:
        """当前授权的账号、可见团队和 token 权限。"""
        user = await _actor(READ)
        token = get_access_token()
        async with SessionLocal() as db:
            teams = (
                await db.execute(
                    select(Team.id, Team.name)
                    .where(Team.id.in_(await visible_team_ids(db, user)))
                    .order_by(Team.name)
                )
            ).all()
        return {
            "username": user.username,
            "display_name": user.display_name,
            "is_superuser": user.is_superuser,
            "scopes": list(token.scopes) if token else [],
            "teams": [{"team_id": str(tid), "name": name} for tid, name in teams],
        }

    @server.tool()
    async def list_projects(team_id: str | None = None) -> list[dict]:
        """列出可见项目。team_id 可选，用于只看某个团队。"""
        user = await _actor(READ)
        async with SessionLocal() as db:
            if team_id:
                tid = _uuid(team_id, "team_id")
                await _ensure_team(user, tid)
                team_ids = [tid]
            else:
                team_ids = await visible_team_ids(db, user)
            rows = (
                await db.execute(
                    select(Project, Team.name)
                    .join(Team, Team.id == Project.team_id)
                    .where(Project.team_id.in_(team_ids))
                    .order_by(Project.name)
                )
            ).all()
        return [
            {
                "project_id": str(p.id),
                "name": p.name,
                "code": p.code,
                "status": p.status,
                "team_id": str(p.team_id),
                "team": team_name,
                "base_url": p.base_url,
            }
            for p, team_name in rows
        ]

    @server.tool()
    async def list_features(project_id: str, stage: str | None = None) -> list[dict]:
        """列出项目下的功能（功能树是平的，parent_id 表示层级）。"""
        user = await _actor(READ)
        project = await _load_project(user, _uuid(project_id, "project_id"))
        stmt = select(Feature).where(Feature.project_id == project.id)
        if stage:
            stmt = stmt.where(Feature.stage == stage)
        async with SessionLocal() as db:
            features = list((await db.execute(stmt.order_by(Feature.name))).scalars())
            counts = dict(
                (
                    await db.execute(
                        select(TestCase.feature_id, func.count(TestCase.id))
                        .where(TestCase.feature_id.in_([f.id for f in features]))
                        .group_by(TestCase.feature_id)
                    )
                ).all()
            )
        return [
            {
                "feature_id": str(f.id),
                "name": f.name,
                "parent_id": str(f.parent_id) if f.parent_id else None,
                "stage": f.stage,
                "case_count": counts.get(f.id, 0),
                "description": f.description,
            }
            for f in features
        ]

    @server.tool()
    async def get_feature(feature_id: str) -> dict:
        """看单个功能的详情和用例清单。"""
        user = await _actor(READ)
        async with SessionLocal() as db:
            feature = await db.get(Feature, _uuid(feature_id, "feature_id"))
            if feature is None:
                raise ToolError("功能不存在")
            cases = list(
                (
                    await db.execute(
                        select(TestCase)
                        .where(TestCase.feature_id == feature.id)
                        .order_by(TestCase.name)
                    )
                ).scalars()
            )
        await _ensure_team(user, (await _project_team(feature.project_id)))
        return {
            "feature_id": str(feature.id),
            "name": feature.name,
            "description": feature.description,
            "stage": feature.stage,
            "project_id": str(feature.project_id),
            "cases": [{"case_id": str(c.id), "name": c.name, "active": c.is_active} for c in cases],
        }

    @server.tool()
    async def list_cases(feature_id: str, include_inactive: bool = False) -> list[dict]:
        """列出功能下的用例（不含 YAML 正文，看正文用 get_case）。"""
        user = await _actor(READ)
        async with SessionLocal() as db:
            feature = await db.get(Feature, _uuid(feature_id, "feature_id"))
            if feature is None:
                raise ToolError("功能不存在")
            stmt = select(TestCase).where(TestCase.feature_id == feature.id)
            if not include_inactive:
                stmt = stmt.where(TestCase.is_active.is_(True))
            cases = list((await db.execute(stmt.order_by(TestCase.name))).scalars())
        await _ensure_team(user, await _project_team(feature.project_id))
        return [
            {
                "case_id": str(c.id),
                "name": c.name,
                "priority": c.priority,
                "active": c.is_active,
                "updated_at": _iso(c.updated_at),
            }
            for c in cases
        ]

    @server.tool()
    async def get_case(case_id: str) -> dict:
        """看单个用例，含 YAML 正文。"""
        user = await _actor(READ)
        async with SessionLocal() as db:
            case = await db.get(TestCase, _uuid(case_id, "case_id"))
        if case is None:
            raise ToolError("用例不存在")
        await _ensure_team(user, await _project_team_of_case(case))
        return {
            "case_id": str(case.id),
            "feature_id": str(case.feature_id),
            "name": case.name,
            "description": case.description,
            "priority": case.priority,
            "active": case.is_active,
            "updated_at": _iso(case.updated_at),
            "yaml_content": case.yaml_content,
        }

    @server.tool()
    async def list_tasks(project_id: str | None = None, limit: int = 20) -> list[dict]:
        """列出测试任务（任务是用例集合的快照，执行入口是 run_task）。"""
        user = await _actor(READ)
        async with SessionLocal() as db:
            stmt = select(TestTask, Project.name).join(Project, Project.id == TestTask.project_id)
            if project_id:
                pid = _uuid(project_id, "project_id")
                await _load_project(user, pid)
                stmt = stmt.where(TestTask.project_id == pid)
            else:
                stmt = stmt.where(TestTask.team_id.in_(await visible_team_ids(db, user)))
            rows = (
                await db.execute(stmt.order_by(TestTask.created_at.desc()).limit(max(1, limit)))
            ).all()
        return [
            {
                "task_id": str(t.id),
                "name": t.name,
                "project_id": str(t.project_id),
                "project": project_name,
                "type": t.type,
                "status": t.status,
                "environment_name": t.environment_name,
                "created_at": _iso(t.created_at),
            }
            for t, project_name in rows
        ]

    @server.tool()
    async def list_runs(
        task_id: str | None = None,
        project_id: str | None = None,
        limit: int = 20,
    ) -> list[dict]:
        """列出执行记录，最新的在前。"""
        user = await _actor(READ)
        async with SessionLocal() as db:
            stmt = select(Run)
            if task_id:
                stmt = stmt.where(Run.task_id == _uuid(task_id, "task_id"))
            if project_id:
                pid = _uuid(project_id, "project_id")
                await _load_project(user, pid)
                stmt = stmt.where(Run.project_id == pid)
            if not task_id and not project_id:
                stmt = stmt.where(Run.team_id.in_(await visible_team_ids(db, user)))
            runs = list(
                (
                    await db.execute(stmt.order_by(Run.created_at.desc()).limit(max(1, limit)))
                ).scalars()
            )
        await _check_runs_visible(user, runs)
        return [_run_brief(r) for r in runs]

    @server.tool()
    async def get_run_status(run_id: str) -> dict:
        """看一次执行的当前状态与通过率，用于轮询。"""
        user = await _actor(READ)
        run = await _load_run(user, run_id)
        return _run_brief(run)

    @server.tool()
    async def get_case_results(run_id: str, only_failed: bool = False) -> list[dict]:
        """看一次执行里每个用例的结果。"""
        user = await _actor(READ)
        run = await _load_run(user, run_id)
        stmt = select(CaseResult).where(CaseResult.run_id == run.id)
        if only_failed:
            stmt = stmt.where(CaseResult.status != "passed")
        async with SessionLocal() as db:
            rows = list(
                (await db.execute(stmt.order_by(CaseResult.case_index))).scalars()
            )
        return [
            {
                "case_result_id": str(r.id),
                "test_case_id": str(r.test_case_id) if r.test_case_id else None,
                "name": r.name,
                "status": r.status,
                "attempt_count": r.attempt_count,
                "passed_after_retry": r.passed_after_retry,
                "blocked_reason": r.blocked_reason,
            }
            for r in rows
        ]

    @server.tool()
    async def get_report_url(run_id: str) -> dict:
        """拿这次执行的报告地址（浏览器直接打开，不需要登录）。"""
        user = await _actor(READ)
        run = await _load_run(user, run_id)
        return {"run_id": str(run.id), "report_url": _report_url(run.id)}

    @server.tool()
    async def get_run_log(run_id: str, lines: int = 80) -> dict:
        """看执行日志的末尾若干行，排查失败时先用它。"""
        user = await _actor(READ)
        run = await _load_run(user, run_id)
        path = _resolve_log_path(run.work_dir)
        if path is None or not path.exists():
            raise ToolError("日志文件不存在（可能已被保留策略清理，或执行还没开始）")
        text = await _read_tail(path, max(1, min(lines, 500)))
        return {"run_id": str(run.id), "path": str(path), "tail": text}

    @server.tool()
    async def get_stats(project_id: str, days: int = 30) -> dict:
        """项目近 N 天的执行统计。通过率按「求和后再相除」算，不是各次通过率取平均。"""
        user = await _actor(READ)
        project = await _load_project(user, _uuid(project_id, "project_id"))
        since = datetime.now(UTC) - timedelta(days=max(1, days))
        async with SessionLocal() as db:
            row = (
                await db.execute(
                    select(
                        func.count(Run.id),
                        func.coalesce(func.sum(Run.total), 0),
                        func.coalesce(func.sum(Run.passed), 0),
                        func.coalesce(func.sum(Run.failed), 0),
                    ).where(
                        Run.project_id == project.id,
                        Run.created_at >= since,
                        Run.run_kind != "debug",
                    )
                )
            ).one()
        run_count, total, passed, failed = row
        return {
            "project_id": str(project.id),
            "days": days,
            "runs": run_count,
            "cases": int(total),
            "passed": int(passed),
            "failed": int(failed),
            "pass_rate": round(int(passed) / int(total), 4) if total else None,
        }

    # ------------------------------------------------------------------ 执行

    @server.tool()
    async def run_task(task_id: str, environment_names: list[str] | None = None) -> dict:
        """触发一次任务执行，立即返回 run_id；之后用 get_run_status 轮询。

        environment_names 省略时用任务自己的环境配置。
        """
        from .api.task_runs import run_task as _run_task
        from .schemas import TaskRunIn

        user = await _actor(RUN)
        body = TaskRunIn(environment_names=environment_names) if environment_names else None
        async with SessionLocal() as db:
            try:
                result = await _run_task(_uuid(task_id, "task_id"), user, db, body)
            except HTTPException as exc:
                raise _fail(exc) from None
        return result

    @server.tool()
    async def rerun_failed(run_id: str) -> dict:
        """只重跑这次执行里失败/阻塞的用例。"""
        from .api.runs import rerun_run_failed

        user = await _actor(RUN)
        async with SessionLocal() as db:
            try:
                return await rerun_run_failed(_uuid(run_id, "run_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None

    @server.tool()
    async def cancel_run(run_id: str) -> dict:
        """请求取消一次执行。已在跑的用例会跑完当前步骤再停。"""
        from .api.runs import cancel_run as _cancel_run

        user = await _actor(RUN)
        async with SessionLocal() as db:
            try:
                return await _cancel_run(_uuid(run_id, "run_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None

    # ------------------------------------------------------------------ 写

    @server.tool()
    async def create_feature(
        project_id: str,
        name: str,
        description: str | None = None,
        parent_id: str | None = None,
    ) -> dict:
        """在项目下新建功能；parent_id 给了就挂到父功能下面。"""
        from .api.features import create_feature as _create_feature

        user = await _actor(WRITE)
        await _load_project(user, _uuid(project_id, "project_id"), minimum="admin")
        payload = {
            "name": name,
            "description": description,
            "parent_id": _uuid(parent_id, "parent_id") if parent_id else None,
        }
        async with SessionLocal() as db:
            try:
                out = await _create_feature(
                    _uuid(project_id, "project_id"), _feature_body(payload), user, db
                )
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"feature_id": str(out.id), "name": out.name}

    @server.tool()
    async def create_case(
        feature_id: str,
        name: str,
        yaml_content: str,
        description: str | None = None,
        priority: str | None = None,
    ) -> dict:
        """在功能下新建用例。yaml_content 必须是通过校验的 midscene YAML。"""
        from .api.cases import create_case as _create_case
        from .schemas import TestCaseCreate

        user = await _actor(WRITE)
        body = TestCaseCreate(
            name=name, yaml_content=yaml_content, description=description, priority=priority
        )
        async with SessionLocal() as db:
            try:
                out = await _create_case(
                    _uuid(feature_id, "feature_id"), body, user, db
                )
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"case_id": str(out.id), "name": out.name, "version_no": out.version_no}

    @server.tool()
    async def update_case(
        case_id: str,
        name: str | None = None,
        yaml_content: str | None = None,
        description: str | None = None,
        priority: str | None = None,
        change_note: str | None = None,
    ) -> dict:
        """修改用例。只传要改的字段；保存会自动留一版历史。"""
        from .api.cases import update_case as _update_case
        from .schemas import TestCaseUpdate

        user = await _actor(WRITE)
        patch = {
            k: v
            for k, v in {
                "name": name,
                "yaml_content": yaml_content,
                "description": description,
                "priority": priority,
                "change_note": change_note,
            }.items()
            if v is not None
        }
        if not patch:
            raise ToolError("没有要修改的字段")
        async with SessionLocal() as db:
            try:
                out = await _update_case(
                    _uuid(case_id, "case_id"), TestCaseUpdate(**patch), user, db
                )
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"case_id": str(out.id), "name": out.name, "version_no": out.version_no}

    # ------------------------------------------------------------------ 任务

    @server.tool()
    async def list_environments(project_id: str) -> list[dict]:
        """列出项目可用的测试环境（建任务时按 name 或 code 绑定）。"""
        user = await _actor(READ)
        project = await _load_project(user, _uuid(project_id, "project_id"))
        async with SessionLocal() as db:
            rows = list(
                (
                    await db.execute(
                        select(ProjectEnvironment)
                        .where(ProjectEnvironment.project_id == project.id)
                        .order_by(ProjectEnvironment.name)
                    )
                ).scalars()
            )
        return [
            {
                "environment_id": str(e.id),
                "name": e.name,
                "code": e.code,
                "is_default": e.is_default,
                "base_url": e.base_url,
            }
            for e in rows
        ]

    @server.tool()
    async def create_task(
        team_id: str,
        name: str,
        project_id: str | None = None,
        feature_ids: list[str] | None = None,
        case_ids: list[str] | None = None,
        environment_name: str | None = None,
        description: str | None = None,
        task_type: str = "case_run",
        retry_count: int = 0,
        run_now: bool = False,
    ) -> dict:
        """建测试任务。feature_ids 连同其下启用用例一起快照，case_ids 用于只挑单条。

        run_now=True 时建完立即触发执行，返回 batch_id 和 run_ids。
        """
        from .api.tasks import create_task as _create_task
        from .schemas import TaskCreate

        user = await _actor(WRITE)
        await _ensure_team(user, _uuid(team_id, "team_id"))
        body = TaskCreate(
            name=name,
            type=task_type,
            description=description,
            project_id=_uuid(project_id, "project_id") if project_id else None,
            environment_name=environment_name,
            retry_count=max(0, min(retry_count, 5)),
            feature_ids=[_uuid(x, "feature_ids") for x in feature_ids or []],
            case_ids=[_uuid(x, "case_ids") for x in case_ids or []],
            run_now=run_now,
        )
        async with SessionLocal() as db:
            try:
                out = await _create_task(_uuid(team_id, "team_id"), body, user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {
            "task_id": out["id"],
            "name": out["name"],
            "status": out["status"],
            "case_count": out.get("case_count"),
            "feature_count": out.get("feature_count"),
            "batch_id": out.get("batch_id"),
            "run_ids": out.get("run_ids", []),
        }

    @server.tool()
    async def get_task(task_id: str) -> dict:
        """看任务详情：选中的用例数、绑定环境、最近执行状态。"""
        from .api.tasks import get_task as _get_task

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                out = await _get_task(_uuid(task_id, "task_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        data = out.model_dump(mode="json")
        return {
            k: data.get(k)
            for k in (
                "id",
                "name",
                "type",
                "description",
                "status",
                "project_id",
                "retry_count",
                "environment_name",
                "environment_code",
                "case_selection_mode",
                "gate_enabled",
                "gate_min_pass_rate",
            )
        }

    @server.tool()
    async def update_task(
        task_id: str,
        name: str | None = None,
        description: str | None = None,
        environment_name: str | None = None,
        retry_count: int | None = None,
    ) -> dict:
        """改任务的基本信息与环境。要改用例集合请在网页里操作（MCP 首版没开放）。"""
        from .api.tasks import update_task as _update_task
        from .schemas import TaskUpdate

        user = await _actor(WRITE)
        patch = {
            k: v
            for k, v in {
                "name": name,
                "description": description,
                "environment_name": environment_name,
                "retry_count": retry_count,
            }.items()
            if v is not None
        }
        if not patch:
            raise ToolError("没有要修改的字段")
        async with SessionLocal() as db:
            try:
                out = await _update_task(
                    _uuid(task_id, "task_id"), TaskUpdate(**patch), user, db
                )
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"task_id": str(out.id), "name": out.name, "status": out.status}

    @server.tool()
    async def delete_task(task_id: str) -> dict:
        """删任务。正在执行中的任务删不掉。"""
        from .api.tasks import delete_task as _delete_task

        user = await _actor(WRITE)
        async with SessionLocal() as db:
            try:
                await _delete_task(_uuid(task_id, "task_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"task_id": task_id, "deleted": True}

    @server.tool()
    async def list_task_cases(task_id: str) -> list[dict]:
        """任务快照里包含的用例（id + 名称 + 所属功能）。"""
        from .api.tasks import list_task_cases as _list_task_cases

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                return await _list_task_cases(_uuid(task_id, "task_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None

    @server.tool()
    async def set_task_cases(task_id: str, case_ids: list[str]) -> dict:
        """整体替换任务的用例集合（传空列表就是清空）。"""
        from .api.tasks import set_task_cases as _set_task_cases
        from .schemas import CaseIdList

        user = await _actor(WRITE)
        body = CaseIdList(case_ids=[_uuid(x, "case_ids") for x in case_ids])
        async with SessionLocal() as db:
            try:
                return await _set_task_cases(_uuid(task_id, "task_id"), body, user, db)
            except HTTPException as exc:
                raise _fail(exc) from None

    @server.tool()
    async def set_task_features(task_id: str, feature_ids: list[str]) -> dict:
        """整体替换任务的功能集合（功能会带整棵子树）。"""
        from .api.tasks import set_task_features as _set_task_features
        from .schemas import FeatureIdList

        user = await _actor(WRITE)
        body = FeatureIdList(feature_ids=[_uuid(x, "feature_ids") for x in feature_ids])
        async with SessionLocal() as db:
            try:
                return await _set_task_features(_uuid(task_id, "task_id"), body, user, db)
            except HTTPException as exc:
                raise _fail(exc) from None

    @server.tool()
    async def run_preflight(task_id: str, environment_name: str | None = None) -> dict:
        """执行前自检：模型配置、环境地址、用例文件等能不能跑起来。"""
        from .api.preflight import preflight as _preflight
        from .schemas import TaskPreflightIn

        user = await _actor(READ)
        body = TaskPreflightIn(environment_name=environment_name) if environment_name else None
        async with SessionLocal() as db:
            try:
                return await _preflight(_uuid(task_id, "task_id"), user, db, body)
            except HTTPException as exc:
                raise _fail(exc) from None

    # ------------------------------------------------------------------ 功能

    @server.tool()
    async def update_feature(
        feature_id: str,
        name: str | None = None,
        description: str | None = None,
        stage: str | None = None,
        parent_id: str | None = None,
    ) -> dict:
        """改功能名称/描述/分期/父功能。stage 取 in_iteration 或 released。"""
        from .api.features import update_feature as _update_feature
        from .schemas import FeatureUpdate

        user = await _actor(WRITE)
        patch = {
            k: v
            for k, v in {
                "name": name,
                "description": description,
                "stage": stage,
                "parent_id": _uuid(parent_id, "parent_id") if parent_id else None,
            }.items()
            if v is not None
        }
        if not patch:
            raise ToolError("没有要修改的字段")
        async with SessionLocal() as db:
            try:
                out = await _update_feature(
                    _uuid(feature_id, "feature_id"), FeatureUpdate(**patch), user, db
                )
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"feature_id": str(out.id), "name": out.name, "stage": out.stage}

    @server.tool()
    async def delete_feature(feature_id: str) -> dict:
        """删功能（其下用例会被级联处理，慎用）。"""
        from .api.features import delete_feature as _delete_feature

        user = await _actor(WRITE)
        async with SessionLocal() as db:
            try:
                await _delete_feature(_uuid(feature_id, "feature_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"feature_id": feature_id, "deleted": True}

    @server.tool()
    async def release_feature(feature_id: str, cascade: bool = False) -> dict:
        """把功能标记为正式（released）。cascade=True 连子功能一起转正。"""
        from .api.features import release_feature as _release
        from .schemas import ReleaseIn

        user = await _actor(WRITE)
        async with SessionLocal() as db:
            try:
                out = await _release(
                    _uuid(feature_id, "feature_id"), ReleaseIn(cascade=cascade), user, db
                )
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"feature_id": str(out.id), "name": out.name, "stage": out.stage}

    @server.tool()
    async def reopen_feature(feature_id: str) -> dict:
        """把正式功能退回迭代中（in_iteration）。"""
        from .api.features import reopen_feature as _reopen

        user = await _actor(WRITE)
        async with SessionLocal() as db:
            try:
                out = await _reopen(_uuid(feature_id, "feature_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"feature_id": str(out.id), "name": out.name, "stage": out.stage}

    # ------------------------------------------------------------------ 用例

    @server.tool()
    async def delete_case(case_id: str) -> dict:
        """删用例。"""
        from .api.cases import delete_case as _delete_case

        user = await _actor(WRITE)
        async with SessionLocal() as db:
            try:
                await _delete_case(_uuid(case_id, "case_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"case_id": case_id, "deleted": True}

    @server.tool()
    async def list_case_versions(case_id: str) -> list[dict]:
        """用例的历史版本（每次保存/回滚都留一版）。"""
        from .api.cases import list_versions as _list_versions

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                rows = await _list_versions(_uuid(case_id, "case_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return [
            {
                "version_id": str(v.id),
                "version_no": v.version_no,
                "source": v.source,
                "note": v.note,
                "created_at": _iso(v.created_at),
            }
            for v in rows
        ]

    @server.tool()
    async def rollback_case_version(case_id: str, version_id: str) -> dict:
        """把用例回滚到某个历史版本（回滚本身也会产生一个新版本）。"""
        from .api.cases import rollback_to_version as _rollback

        user = await _actor(WRITE)
        async with SessionLocal() as db:
            try:
                out = await _rollback(
                    _uuid(case_id, "case_id"), _uuid(version_id, "version_id"), user, db
                )
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"case_id": case_id, "version_no": out.version_no}

    @server.tool()
    async def ai_fix_case(case_id: str, run_id: str | None = None) -> dict:
        """让模型给出用例修复建议（只返回建议，不落库；确认后用 update_case 保存）。"""
        from .api.cases import ai_fix as _ai_fix
        from .schemas import AiFixIn

        user = await _actor(WRITE)
        body = AiFixIn(run_id=_uuid(run_id, "run_id") if run_id else None)
        async with SessionLocal() as db:
            try:
                out = await _ai_fix(_uuid(case_id, "case_id"), body, user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {
            "case_id": case_id,
            "run_id": str(out.run_id) if out.run_id else None,
            "proposed_yaml": out.proposed_yaml,
            "explanation": out.explanation,
            "diff": out.diff,
            "yaml_ok": out.yaml_ok,
            "yaml_errors": out.yaml_errors,
            "model_name": out.model_name,
        }

    @server.tool()
    async def draft_cases_with_ai(
        feature_id: str, requirement: str, current_yaml: str | None = None
    ) -> dict:
        """按需求描述用项目配置的模型生成用例 YAML；确认后用 create_case 落库。"""
        from .api.cases import draft_case_with_ai as _draft
        from .schemas import CaseDraftIn, ChatMessage

        user = await _actor(WRITE)
        body = CaseDraftIn(
            messages=[ChatMessage(role="user", content=requirement)],
            current_yaml=current_yaml,
        )
        async with SessionLocal() as db:
            try:
                out = await _draft(_uuid(feature_id, "feature_id"), body, user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {
            "reply": out.reply,
            "yaml": out.yaml,
            "yaml_ok": out.yaml_ok,
            "yaml_errors": out.yaml_errors,
            "description": out.description,
            "steps": out.steps,
        }

    # ------------------------------------------------------------------ 批次（一次执行）

    @server.tool()
    async def list_batches(
        team_id: str | None = None,
        project_id: str | None = None,
        task_id: str | None = None,
        limit: int = 20,
    ) -> dict:
        """按批次看执行历史（一个批次 = 一次执行，可能拆成多个 run）。"""
        from .api.batches import list_batches as _list_batches

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                out = await _list_batches(
                    user,
                    db,
                    team_id=_uuid(team_id, "team_id") if team_id else None,
                    project_id=_uuid(project_id, "project_id") if project_id else None,
                    task_id=_uuid(task_id, "task_id") if task_id else None,
                    limit=max(1, min(limit, 100)),
                )
            except HTTPException as exc:
                raise _fail(exc) from None
        return {
            "total": out.total,
            "items": [item.model_dump(mode="json") for item in out.items],
        }

    @server.tool()
    async def get_batch(batch_id: str) -> dict:
        """批次详情：汇总、按功能拆分、AI 判定。"""
        from .api.batches import get_batch as _get_batch

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                out = await _get_batch(_uuid(batch_id, "batch_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return out.model_dump(mode="json")

    @server.tool()
    async def cancel_batch(batch_id: str) -> dict:
        """取消整个批次里还没跑完的 run。"""
        from .api.batches import cancel_batch as _cancel

        user = await _actor(RUN)
        async with SessionLocal() as db:
            try:
                return await _cancel(_uuid(batch_id, "batch_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None

    @server.tool()
    async def rerun_batch_failed(batch_id: str) -> dict:
        """重跑批次里失败/阻塞的用例。"""
        from .api.batches import rerun_batch_failed as _rerun

        user = await _actor(RUN)
        async with SessionLocal() as db:
            try:
                return await _rerun(_uuid(batch_id, "batch_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None

    @server.tool()
    async def delete_batch(batch_id: str) -> dict:
        """删批次记录（执行产物按保留策略另行清理）。"""
        from .api.batches import delete_batch as _delete

        user = await _actor(WRITE)
        async with SessionLocal() as db:
            try:
                await _delete(_uuid(batch_id, "batch_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"batch_id": batch_id, "deleted": True}

    # ------------------------------------------------------------------ 编排

    @server.tool()
    async def list_flows(project_id: str) -> list[dict]:
        """列出项目下的编排流程。"""
        from .api.flows import list_flows as _list_flows

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                rows = await _list_flows(_uuid(project_id, "project_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return [r.model_dump(mode="json") for r in rows]

    @server.tool()
    async def get_flow(flow_id: str) -> dict:
        """看编排流程的节点与连线。"""
        from .api.flows import get_flow as _get_flow

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                out = await _get_flow(_uuid(flow_id, "flow_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return out.model_dump(mode="json")

    @server.tool()
    async def run_flow(flow_id: str, environment_names: list[str] | None = None) -> dict:
        """直接运行一个编排流程。"""
        from .api.flows import run_flow as _run_flow
        from .schemas import CaseFlowRunIn

        user = await _actor(RUN)
        body = CaseFlowRunIn(environment_names=environment_names or [])
        async with SessionLocal() as db:
            try:
                return await _run_flow(_uuid(flow_id, "flow_id"), body, user, db)
            except HTTPException as exc:
                raise _fail(exc) from None

    # ------------------------------------------------------------------ 定时

    @server.tool()
    async def get_schedule(task_id: str) -> dict | None:
        """看任务的定时回归配置。"""
        from .api.schedules import get_schedule as _get_schedule

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                row = await _get_schedule(_uuid(task_id, "task_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        if row is None:
            return None
        return {
            "cron": row.cron,
            "timezone": row.timezone,
            "enabled": row.enabled,
            "next_run_at": _iso(row.next_run_at),
            "last_run_at": _iso(row.last_run_at),
            "last_status": row.last_status,
        }

    @server.tool()
    async def set_schedule(
        task_id: str, cron: str, timezone: str = "Asia/Shanghai", enabled: bool = True
    ) -> dict:
        """给任务设定时回归（cron 表达式，需要 admin 及以上）。"""
        from .api.schedules import set_schedule as _set_schedule
        from .schemas import ScheduleIn

        user = await _actor(WRITE)
        body = ScheduleIn(cron=cron, timezone=timezone, enabled=enabled)
        async with SessionLocal() as db:
            try:
                row = await _set_schedule(_uuid(task_id, "task_id"), body, user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {
            "task_id": task_id,
            "cron": row.cron,
            "timezone": row.timezone,
            "enabled": row.enabled,
            "next_run_at": _iso(row.next_run_at),
        }

    @server.tool()
    async def delete_schedule(task_id: str) -> dict:
        """取消任务的定时回归。"""
        from .api.schedules import delete_schedule as _delete_schedule

        user = await _actor(WRITE)
        async with SessionLocal() as db:
            try:
                await _delete_schedule(_uuid(task_id, "task_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"task_id": task_id, "schedule": None}

    # ------------------------------------------------------------------ 组织

    @server.tool()
    async def list_teams() -> list[dict]:
        """可见的测试团队。"""
        from .api.teams import list_teams as _list_teams

        user = await _actor(READ)
        async with SessionLocal() as db:
            rows = await _list_teams(user, db)
        return [{"team_id": str(t.id), "name": t.name, "description": t.description} for t in rows]

    @server.tool()
    async def list_team_members(team_id: str) -> list[dict]:
        """团队成员与角色。"""
        from .api.teams import list_members as _list_members

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                rows = await _list_members(_uuid(team_id, "team_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return [r.model_dump(mode="json") for r in rows]

    @server.tool()
    async def list_iterations(team_id: str) -> list[dict]:
        """团队的迭代列表。"""
        from .api.iterations import list_iterations as _list_iterations

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                rows = await _list_iterations(_uuid(team_id, "team_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return [
            {
                "iteration_id": str(i.id),
                "name": i.name,
                "start_date": _iso(getattr(i, "start_date", None)),
                "end_date": _iso(getattr(i, "end_date", None)),
            }
            for i in rows
        ]

    @server.tool()
    async def list_tags(team_id: str) -> list[dict]:
        """团队的标签。"""
        from .api.tags import list_tags as _list_tags

        user = await _actor(READ)
        async with SessionLocal() as db:
            try:
                rows = await _list_tags(_uuid(team_id, "team_id"), user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return [{"tag_id": str(t.id), "name": t.name} for t in rows]

    @server.tool()
    async def create_project(
        team_id: str,
        name: str,
        description: str | None = None,
        base_url: str | None = None,
    ) -> dict:
        """在团队下新建项目（需要 admin 及以上）。"""
        from .api.projects import create_project as _create_project
        from .schemas import ProjectCreate

        user = await _actor(WRITE)
        await _ensure_team(user, _uuid(team_id, "team_id"), minimum="admin")
        body = ProjectCreate(name=name, description=description, base_url=base_url)
        async with SessionLocal() as db:
            try:
                out = await _create_project(_uuid(team_id, "team_id"), body, user, db)
            except HTTPException as exc:
                raise _fail(exc) from None
        return {"project_id": str(out.id), "name": out.name, "team_id": str(out.team_id)}

    return server


# ------------------------------------------------------------------ 内部小工具


async def _project_team(project_id: uuid.UUID) -> uuid.UUID:
    async with SessionLocal() as db:
        team_id = (
            await db.execute(select(Project.team_id).where(Project.id == project_id))
        ).scalar_one_or_none()
    if team_id is None:
        raise ToolError("项目不存在")
    return team_id


async def _project_team_of_case(case: TestCase) -> uuid.UUID:
    async with SessionLocal() as db:
        feature = await db.get(Feature, case.feature_id)
    if feature is None:
        raise ToolError("用例所属功能不存在")
    return await _project_team(feature.project_id)


async def _check_runs_visible(user: User, runs: list[Run]) -> None:
    if not runs or user.is_superuser:
        return
    async with SessionLocal() as db:
        team_ids = set(await visible_team_ids(db, user))
    if any(r.team_id not in team_ids for r in runs):
        raise ToolError("执行记录不存在")


async def _load_run(user: User, run_id: str) -> Run:
    async with SessionLocal() as db:
        run = await db.get(Run, _uuid(run_id, "run_id"))
    if run is None:
        raise ToolError("执行记录不存在")
    await _ensure_team(user, run.team_id)
    return run


def _run_brief(run: Run) -> dict:
    return {
        "run_id": str(run.id),
        "task_id": str(run.task_id) if run.task_id else None,
        "batch_id": str(run.batch_id) if run.batch_id else None,
        "project_id": str(run.project_id),
        "kind": run.run_kind,
        "status": run.status,
        "total": run.total,
        "passed": run.passed,
        "failed": run.failed,
        "not_run": run.not_run,
        "passed_after_retry": run.passed_after_retry,
        "final_pass_rate": run.final_pass_rate,
        "first_pass_rate": run.first_pass_rate,
        "failure_kind": run.failure_kind,
        "cancel_requested": run.cancel_requested,
        "started_at": _iso(run.started_at),
        "finished_at": _iso(run.finished_at),
        "report_url": _report_url(run.id),
    }


async def _read_tail(path: Path, lines: int) -> str:
    """按块从尾部读，避免把上百 MB 的执行日志整个读进内存。"""

    def _tail() -> list[str]:
        with path.open("rb") as fh:
            fh.seek(0, 2)
            size = fh.tell()
            block = 64 * 1024
            data = b""
            while size > 0 and data.count(b"\n") <= lines:
                step = min(block, size)
                size -= step
                fh.seek(size)
                data = fh.read(step) + data
        return data.decode("utf-8", "replace").splitlines()[-lines:]

    import asyncio

    return "\n".join(await asyncio.to_thread(_tail))


def _feature_body(payload: dict):
    from .schemas import FeatureCreate

    return FeatureCreate(**payload)


def mount(app) -> None:
    """把 MCP 挂到 FastAPI 根路径下；必须在所有自有路由注册之后调用。

    顺带把 session_manager 交给 main 的 lifespan —— 挂载不会执行子应用的 lifespan，
    不跑它 Streamable HTTP 的会话初始化会直接失败。
    """
    if not get_settings().mcp_enabled:
        return
    server = build_server()

    # 很多客户端（Cherry Studio 等）只探 /.well-known/oauth-protected-resource 这个根路径，
    # 不看 401 里 resource_metadata 给的带 /mcp 后缀版本，缺了它就报「未发现可用 OAuth 配置」。
    # 两份内容一样。
    @app.get("/.well-known/oauth-protected-resource", include_in_schema=False)
    async def _protected_resource_root():
        return JSONResponse(
            {
                "resource": oauth.resource_url(),
                "authorization_servers": [oauth.issuer_url()],
                "scopes_supported": oauth.ALL_SCOPES,
                "bearer_methods_supported": ["header"],
            },
            headers={"Cache-Control": "public, max-age=3600"},
        )

    # SDK 把 token_endpoint_auth_methods_supported 写死成 secret_post/secret_basic，不发布 none。
    # 只认「公开客户端（none）+ DCR」的客户端（DeepSeek Harness 等）看到这份元数据会直接放弃，
    # 所以这里自己发一份，其余字段与 SDK 生成的一致。
    @app.get("/.well-known/oauth-authorization-server", include_in_schema=False)
    async def _authorization_server_metadata():
        issuer = oauth.issuer_url()
        methods = ["none", "client_secret_post", "client_secret_basic"]
        return JSONResponse(
            {
                "issuer": issuer,
                "authorization_endpoint": f"{issuer}/authorize",
                "token_endpoint": f"{issuer}/token",
                "registration_endpoint": f"{issuer}/register",
                "revocation_endpoint": f"{issuer}/revoke",
                "scopes_supported": oauth.ALL_SCOPES,
                "response_types_supported": ["code"],
                "grant_types_supported": ["authorization_code", "refresh_token"],
                "token_endpoint_auth_methods_supported": methods,
                "revocation_endpoint_auth_methods_supported": methods,
                "code_challenge_methods_supported": ["S256"],
                "service_documentation": f"{issuer}/docs",
            },
            headers={"Cache-Control": "public, max-age=3600"},
        )

    # host 传 0.0.0.0 关闭 SDK 的 localhost DNS rebinding 白名单：服务藏在反代后面，
    # 真实 Host 是外部域名/IP，用默认值会把所有请求判成非法。
    app.mount("/", _DiscoveryFriendly401(server.streamable_http_app(host="0.0.0.0")))
    app.state.mcp_session_manager = server.session_manager