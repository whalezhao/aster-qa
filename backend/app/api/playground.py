"""Midscene Playground 调试会话（项目成员）。

调试台里要看到「这条步骤之前发生了什么」：调用方把手里的用例 YAML、用例下标和
目标步骤号一起传进来，后端把到目标步骤为止的提示词抽出来交给调试台，由
Playground 自己的 agent 在同一个浏览器里依次执行。

会话分配在调试容器池里：每个容器若干槽位，槽位独占浏览器和 UI 端口；
UI 端口前面有网关校验会话 token，关闭/心跳/状态都按带签名的会话 id 路由。
"""

import asyncio
import base64
import hashlib
import hmac
import os
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

import httpx
import yaml
from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select

from ..browser_proxy import resolve_browser_proxy
from ..config import get_settings
from ..deps import CurrentUser, DbSession, require_project_access
from ..environments import load_environment_variables
from ..models import (
    Project,
    ProjectEnvironment,
    ProjectFile,
    ProjectModelConfig,
    TeamMember,
)
from ..project_files import resolve_storage_path
from ..runner import staging

router = APIRouter(tags=["playground"])

_MODEL_ENV_KEYS = {
    "model_name": "MIDSCENE_MODEL_NAME",
    "model_family": "MIDSCENE_MODEL_FAMILY",
    "base_url": "MIDSCENE_MODEL_BASE_URL",
    "api_key": "MIDSCENE_MODEL_API_KEY",
    "init_config_json": "MIDSCENE_MODEL_INIT_CONFIG_JSON",
}

_MAX_PREFIX_YAML = 300_000
_MAX_DEBUG_FILE_BYTES = 20 * 1024 * 1024

_PROMPT_NODES = {
    "aiAct",
    "aiAssert",
    "aiWaitFor",
    "aiQuery",
    "aiTap",
    "aiInput",
    "aiScroll",
    "aiHover",
    "aiDoubleClick",
    "aiRightClick",
    "aiMiddleClick",
    "aiClearInput",
    "aiLongPress",
    "aiPinch",
    "aiDragAndDrop",
    "aiLocate",
}
_PARAM_NODES = {"setViewportSize"}


class PlaygroundSessionIn(BaseModel):
    project_id: uuid.UUID
    environment_id: uuid.UUID | None = None
    url: str | None = None
    prefix_yaml: str | None = None
    case_index: int | None = Field(default=None, ge=0)
    step_no: int | None = Field(default=None, ge=1)
    # 同一个用例/草稿的标识：重复点调试时复用上一次未结束的会话
    context_key: str | None = None


def _model_env(config: ProjectModelConfig | None) -> dict[str, str]:
    if config is None:
        return {}
    env: dict[str, str] = {}
    for field, key in _MODEL_ENV_KEYS.items():
        value = getattr(config, field, None)
        if value:
            env[key] = value
    if config.reasoning_enabled is not None:
        env["MIDSCENE_MODEL_REASONING_ENABLED"] = (
            "true" if config.reasoning_enabled else "false"
        )
    return env


# 调试台容器池：每个容器单会话槽位，后端按空闲槽位分配
_pool_lock = asyncio.Lock()


def _pool_members() -> list[tuple[int, int]]:
    """(控制端口, UI 端口基数) 列表。"""
    members: list[tuple[int, int]] = []
    for item in get_settings().playground_pool.split(","):
        item = item.strip()
        if not item:
            continue
        control_text, _, ui_text = item.partition(":")
        try:
            control = int(control_text)
            ui_base = int(ui_text) if ui_text else control - 1
        except ValueError:
            continue
        members.append((control, ui_base))
    return members


async def _call_control(
    port: int, method: str, path: str, payload: dict | None = None
) -> dict:
    settings = get_settings()
    url = f"http://{settings.playground_host}:{port}{path}"
    headers = (
        {"x-playground-token": settings.playground_token}
        if settings.playground_token
        else None
    )
    try:
        # 内网调用不走环境代理：容器里的 HTTP_PROXY/NO_PROXY 可能指向
        # 不可达的地址，httpx 解析 NO_PROXY 里的 IPv6 写法还会直接抛错
        async with httpx.AsyncClient(timeout=60, trust_env=False) as client:
            response = await client.request(
                method, url, json=payload, headers=headers
            )
            response.raise_for_status()
            return response.json()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            f"调试台服务不可用：{exc}",
        ) from exc


def _signature(user_id: uuid.UUID, control_id: str) -> str:
    secret = get_settings().secret_key.encode()
    return hmac.new(
        secret, f"{user_id}:{control_id}".encode(), hashlib.sha256
    ).hexdigest()[:16]


def _session_id(user_id: uuid.UUID, index: int, control_id: str) -> str:
    return f"{index}:{control_id}:{_signature(user_id, control_id)}"


def _session_target(session_id: str, user: CurrentUser) -> tuple[int, str]:
    """解析 `容器下标:控制会话 id:签名`，并校验签名属于当前用户。"""
    index_text, _, rest = session_id.partition(":")
    control_id, _, signature = rest.rpartition(":")
    members = _pool_members()
    try:
        index = int(index_text)
    except ValueError:
        index = -1
    if (
        index < 0
        or index >= len(members)
        or not control_id
        or not hmac.compare_digest(signature, _signature(user.id, control_id))
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "调试会话不存在")
    return members[index][0], control_id


def _public_host(request: Request) -> str:
    settings = get_settings()
    configured = settings.playground_public_host
    if configured:
        return str(configured)
    host = request.headers.get("host") or ""
    if host.startswith("["):
        return host.split("]")[0] + "]"
    name = host.split(":")[0]
    return name or "127.0.0.1"


_VAR_RE = re.compile(
    r"\$\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}|\$\{([^{}]+)\}"
)


def _substitute(value: object, variables: dict[str, str]) -> object:
    if isinstance(value, str):
        def repl(match: re.Match) -> str:
            key = match.group(1) or match.group(2) or ""
            return variables.get(key, match.group(0))

        return _VAR_RE.sub(repl, value)
    if isinstance(value, list):
        return [_substitute(item, variables) for item in value]
    if isinstance(value, dict):
        return {key: _substitute(item, variables) for key, item in value.items()}
    return value


def _prompt_item(node: str, value: object) -> dict:
    if isinstance(value, str):
        prompt = value
        params = None
    elif isinstance(value, dict):
        raw = value.get("prompt")
        # 结构化 prompt（带参考图）取文本部分；调试台 /execute 只发文本，
        # 参考图仍会在正式执行器里生效
        prompt = raw.get("prompt") if isinstance(raw, dict) else raw
        params = None if isinstance(raw, dict) else value
    else:
        prompt = None
        params = None
    if isinstance(prompt, str) and prompt.strip():
        item: dict = {"node": node, "type": node, "prompt": prompt}
        if params:
            item["params"] = params
        return item
    return {
        "node": node,
        "type": "skip",
        "reason": f"节点 {node} 不能作为提示词在调试台重放",
    }


def _replay_prompts(yaml_text: str, case_index: int, step_no: int) -> list[dict]:
    """从第一步重放到目标步骤的提示词（beforeAll + beforeEach + 前序 + 目标步）。"""
    if len(yaml_text) > _MAX_PREFIX_YAML:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "用例 YAML 太大，无法调试")
    try:
        doc = yaml.safe_load(yaml_text)
    except yaml.YAMLError as exc:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, f"用例 YAML 解析失败：{exc}"
        ) from exc
    if not isinstance(doc, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "用例 YAML 不是对象")
    cases = doc.get("cases")
    if not isinstance(cases, list) or not 0 <= case_index < len(cases):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "找不到要调试的用例")
    case = cases[case_index]
    if not isinstance(case, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "用例结构不正确")
    steps = case.get("steps")
    steps = steps if isinstance(steps, list) else []
    lifecycle = (doc.get("beforeAll") or []) + (doc.get("beforeEach") or [])
    if not isinstance(lifecycle, list):
        lifecycle = []
    source = [*lifecycle, *steps[:step_no]]

    items: list[dict] = []
    for step in source:
        if not isinstance(step, dict) or not step:
            continue
        node, value = next(iter(step.items()))
        if node == "gotoUrl":
            continue
        if node == "sleep" and isinstance(value, dict) and value.get("ms"):
            items.append({"node": node, "type": "sleep", "ms": value["ms"]})
            continue
        if node == "upload" and isinstance(value, dict):
            items.append(
                {
                    "node": node,
                    "type": "upload",
                    "prompt": value.get("prompt") or "选择文件并上传",
                    "file": value.get("file"),
                    "files": value.get("files"),
                }
            )
            continue
        if node in _PROMPT_NODES:
            items.append(_prompt_item(node, value))
            continue
        if node in _PARAM_NODES and isinstance(value, dict):
            items.append({"node": node, "type": node, "params": value})
            continue
        items.append(
            {
                "node": node,
                "type": "skip",
                "reason": f"节点 {node} 需要在执行器里执行，调试台已跳过",
            }
        )
    return items


async def _file_payload(
    db: DbSession, env_row: ProjectEnvironment | None, items: list[dict]
) -> list[dict]:
    """把 upload 引用的测试文件带进会话容器。"""
    keys: set[str] = set()
    for item in items:
        if item.get("type") != "upload":
            continue
        file_key = item.get("file")
        if isinstance(file_key, str) and file_key.strip():
            keys.add(file_key.strip())
        file_keys = item.get("files")
        if isinstance(file_keys, list):
            keys.update(
                key.strip()
                for key in file_keys
                if isinstance(key, str) and key.strip()
            )
    if not keys or env_row is None:
        return []

    rows = list(
        (
            await db.execute(
                select(ProjectFile).where(
                    ProjectFile.environment_id == env_row.id,
                    ProjectFile.key.in_(keys),
                )
            )
        ).scalars()
    )
    settings = get_settings()
    payload: list[dict] = []
    for row in rows:
        path = resolve_storage_path(settings.assets_path, row.storage_path)
        try:
            content = path.read_bytes()
        except OSError:
            continue
        if len(content) > _MAX_DEBUG_FILE_BYTES:
            continue
        payload.append(
            {
                "key": row.key,
                "filename": row.original_name,
                "content": base64.b64encode(content).decode("ascii"),
            }
        )
    return payload


def _attach_staged_files(items: list[dict], staged: dict[str, str]) -> list[dict]:
    result: list[dict] = []
    for item in items:
        if item.get("type") != "upload":
            result.append(item)
            continue
        keys = item.get("files") or ([item["file"]] if item.get("file") else [])
        paths = [staged.get(key) for key in keys if staged.get(key)]
        if keys and len(paths) == len(keys):
            result.append(
                {
                    "node": item.get("node") or "upload",
                    "type": "aiAct",
                    "prompt": item.get("prompt"),
                    # fileChooserAllowedDir 是 midscene 给「模型自己调 registerFileChooserAccept」
                    # 这条兜底路径准备的目录白名单；不给的话模型一旦走那条路就会报
                    # 「requires aiAct option fileChooserAllowedDir」，表现为调试台上传必失败。
                    "params": {
                        "fileChooserAccept": paths,
                        "fileChooserAllowedDir": str(
                            Path(os.path.commonpath([str(Path(p).parent) for p in paths]))
                        ),
                    },
                }
            )
        else:
            result.append(
                {
                    "node": item.get("node") or "upload",
                    "type": "skip",
                    "reason": "测试文件未准备好，调试台已跳过上传",
                }
            )
    return result


def _find_reusable_session(
    states: list[tuple[int, int, list[dict]]],
    user_id: uuid.UUID,
    context_key: str | None,
) -> tuple[int, int, dict] | None:
    """同一用户、同一用例还开着的会话：重复点调试时直接复用它。"""
    if not context_key:
        return None
    candidates: list[tuple[int, int, dict]] = []
    for index, port, slots in states:
        for slot in slots:
            if (
                slot.get("owner") == str(user_id)
                and slot.get("context") == context_key
                and slot.get("status") in ("starting", "ready")
                and slot.get("id")
                and slot.get("token")
            ):
                candidates.append((index, port, slot))
    ready = [item for item in candidates if item[2].get("status") == "ready"]
    return (ready or candidates)[0] if candidates else None


async def _can_release(
    db: DbSession, user: CurrentUser, slot: dict
) -> bool:
    """成员只能释放自己的；团队管理员/拥有者可释放本团队项目的；平台管理员全部。"""
    if not slot.get("id"):
        return False
    if slot.get("owner") == str(user.id):
        return True
    if getattr(user, "is_superuser", False):
        return True
    team_id = slot.get("team_id")
    if not team_id:
        return False
    try:
        team_uuid = uuid.UUID(str(team_id))
    except ValueError:
        return False
    role = (
        await db.execute(
            select(TeamMember.role).where(
                TeamMember.team_id == team_uuid,
                TeamMember.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    return role in ("owner", "admin")


def _debugger_state(slots: list[dict]) -> list[dict]:
    """控制服务槽位 → 状态页条目。"""
    result: list[dict] = []
    for item in slots:
        raw = item.get("status")
        if raw in ("starting", "ready"):
            value = "busy"
        elif raw == "failed":
            value = "failed"
        else:
            value = "idle"
        result.append(
            {
                "slot": item.get("slot"),
                "id": item.get("id"),
                "project_id": item.get("project_id"),
                "team_id": item.get("team_id"),
                "ui_port": item.get("uiPort"),
                "status": value,
                "label": item.get("label"),
                "started_at": item.get("startedAt"),
                "error": item.get("error"),
                "owner": item.get("owner"),
            }
        )
    return result


@router.post("/api/playground/sessions")
async def create_playground_session(
    body: PlaygroundSessionIn, request: Request, user: CurrentUser, db: DbSession
) -> dict:
    await require_project_access(db, body.project_id, user)
    project = await db.get(Project, body.project_id)
    if project is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "系统不存在")

    env_row: ProjectEnvironment | None = None
    if body.environment_id is not None:
        env_row = await db.get(ProjectEnvironment, body.environment_id)
        if env_row is None or env_row.project_id != project.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "环境不存在")

    base_url = (
        (body.url or "").strip()
        or (env_row.base_url if env_row else None)
        or project.base_url
    )
    proxy = resolve_browser_proxy(
        base_url, env_row.proxy_url if env_row else None
    )
    config = await db.get(ProjectModelConfig, project.id)

    prompts: list[dict] = []
    if body.prefix_yaml is not None:
        if body.case_index is None or body.step_no is None:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "缺少要调试的用例或步骤"
            )
        prompts = _replay_prompts(body.prefix_yaml, body.case_index, body.step_no)

    variables: dict[str, str] = {}
    if env_row is not None:
        plain, secret = await load_environment_variables(db, env_row.id)
        variables.update(plain)
        variables.update(secret)
    env_base = (env_row.base_url if env_row else None) or project.base_url
    if env_base:
        variables["BASE_URL"] = env_base
    prompts = [
        substituted
        for substituted in (_substitute(item, variables) for item in prompts)
        if isinstance(substituted, dict)
    ]

    file_rows = await _file_payload(db, env_row, prompts)
    cache_dir = staging.shared_cache_dir(
        get_settings().runner_path, project.id
    )

    payload = {
        "env": _model_env(config),
        "baseUrl": base_url,
        "proxy": proxy,
        "headless": True,
        "label": f"{project.name} / {user.display_name or user.username}",
        "owner": str(user.id),
        "files": file_rows,
        "cacheDir": str(cache_dir),
        "context": body.context_key or None,
        "projectId": str(project.id),
        "teamId": str(project.team_id),
    }
    public_host = _public_host(request)
    settings = get_settings()
    async with _pool_lock:
        states: list[tuple[int, int, list[dict]]] = []
        for index, (port, _) in enumerate(_pool_members()):
            try:
                data = await _call_control(port, "GET", "/sessions")
            except HTTPException:
                continue
            states.append((index, port, data.get("slots") or []))

        reusable = _find_reusable_session(states, user.id, body.context_key)
        if reusable is not None:
            index, _port, slot = reusable
            return {
                "ok": True,
                "existing": True,
                "replay": None,
                "session": {
                    "id": _session_id(user.id, index, slot["id"]),
                    "url": (
                        f"http://{public_host}:{slot['uiPort']}/"
                        f"?qa_token={quote(slot['token'], safe='')}"
                    ),
                },
            }

        owned_slots = [
            {
                "container": index,
                "slot": slot.get("slot"),
                "label": slot.get("label"),
                "status": slot.get("status"),
            }
            for index, _port, slots in states
            for slot in slots
            if slot.get("owner") == str(user.id)
            and slot.get("status") in ("starting", "ready")
        ]
        if len(owned_slots) >= max(
            1, settings.playground_max_sessions_per_user
        ):
            detail = "、".join(
                f"容器#{item['container'] + 1} 槽位#{int(item['slot']) + 1}"
                for item in owned_slots
                if item.get("slot") is not None
            )
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                f"你已经有 {len(owned_slots)} 个调试会话在运行"
                + (f"（{detail}）" if detail else "")
                + "，请先关闭后再试",
            )

        # 先挑空闲槽位最多的容器，避免所有人堆在第一个容器
        states.sort(
            key=lambda item: -sum(
                1
                for slot in item[2]
                if slot.get("status") in ("idle", "failed")
            )
        )
        for index, port, slots in states:
            if not any(
                slot.get("status") in ("idle", "failed") for slot in slots
            ):
                continue
            try:
                created = await _call_control(port, "POST", "/sessions", payload)
            except HTTPException:
                continue
            ui_port = created.get("uiPort")
            control_id = created.get("id")
            token = created.get("token")
            if not ui_port or not control_id or not token:
                continue
            staged = created.get("files") or {}
            replay = _attach_staged_files(prompts, staged)
            return {
                "ok": True,
                "replay": {"prompts": replay} if replay else None,
                "session": {
                    "id": _session_id(user.id, index, control_id),
                    "url": (
                        f"http://{public_host}:{ui_port}/"
                        f"?qa_token={quote(token, safe='')}"
                    ),
                },
            }
    raise HTTPException(
        status.HTTP_429_TOO_MANY_REQUESTS,
        "调试槽位都满了或调试器离线，请稍后再试",
    )


@router.post("/api/playground/sessions/release-mine")
async def release_my_sessions(user: CurrentUser, db: DbSession) -> dict:
    """普通成员看不到调试器页，需要一个自救入口：释放自己遗留的调试会话。"""
    _ = db
    released = 0
    for _index, (port, _) in enumerate(_pool_members()):
        try:
            data = await _call_control(port, "GET", "/sessions")
        except HTTPException:
            continue
        for slot in data.get("slots") or []:
            if slot.get("owner") == str(user.id) and slot.get("id"):
                await _call_control(
                    port,
                    "DELETE",
                    f"/sessions/{quote(slot['id'], safe='')}",
                )
                released += 1
    return {"released": released}


async def _current_on(port: int, control_id: str) -> dict | None:
    data = await _call_control(port, "GET", "/sessions")
    for slot in data.get("slots") or []:
        if slot.get("id") == control_id:
            return slot
    return None


@router.get("/api/playground/sessions/{session_id}")
async def playground_session_status(
    session_id: str, user: CurrentUser, db: DbSession
) -> dict:
    _ = db
    port, control_id = _session_target(session_id, user)
    current = await _current_on(port, control_id)
    if current is None:
        return {"status": "idle", "error": None, "startedAt": None}
    return {
        "status": current.get("status"),
        "error": current.get("error"),
        "startedAt": current.get("startedAt"),
    }


@router.post("/api/playground/sessions/{session_id}/keepalive")
async def playground_keepalive(
    session_id: str, user: CurrentUser, db: DbSession
) -> dict:
    _ = db
    port, control_id = _session_target(session_id, user)
    if await _current_on(port, control_id) is None:
        return {"ok": True, "active": False}
    return await _call_control(
        port,
        "POST",
        f"/sessions/{quote(control_id, safe='')}/keepalive",
    )


@router.post("/api/playground/sessions/{session_id}/completed")
async def playground_session_completed(
    session_id: str, user: CurrentUser, db: DbSession
) -> dict:
    """重放已经跑完：通知容器开始完成超时计时。"""
    _ = db
    port, control_id = _session_target(session_id, user)
    if await _current_on(port, control_id) is None:
        return {"ok": True}
    return await _call_control(
        port,
        "POST",
        f"/sessions/{quote(control_id, safe='')}/completed",
    )


@router.delete("/api/playground/sessions/{session_id}")
async def close_playground_session(
    session_id: str, user: CurrentUser, db: DbSession
) -> dict:
    _ = db
    port, control_id = _session_target(session_id, user)
    if await _current_on(port, control_id) is not None:
        await _call_control(
            port, "DELETE", f"/sessions/{quote(control_id, safe='')}"
        )
    return {"ok": True}


@router.get("/api/playground/pool")
async def playground_pool(user: CurrentUser, db: DbSession) -> dict:
    settings = get_settings()
    per_container = max(1, settings.playground_slots)
    debuggers: list[dict] = []
    recent: list[dict] = []
    for index, (port, ui_base) in enumerate(_pool_members()):
        try:
            data = await _call_control(port, "GET", "/sessions")
            raw_slots = data.get("slots") or []
        except HTTPException as exc:
            for slot in range(per_container):
                debuggers.append(
                    {
                        "container": index,
                        "slot": slot,
                        "control_port": port,
                        "ui_port": ui_base + slot,
                        "status": "offline",
                        "label": None,
                        "started_at": None,
                        "error": str(exc.detail),
                        "duration_ms": None,
                        "owner": None,
                        "project_id": None,
                        "team_id": None,
                        "can_release": False,
                    }
                )
            continue
        for item in _debugger_state(raw_slots):
            started = item.get("started_at")
            duration = None
            if item["status"] == "busy" and started:
                try:
                    normalized = (
                        started[:-1] + "+00:00"
                        if started.endswith("Z")
                        else started
                    )
                    start = datetime.fromisoformat(normalized)
                    duration = int(
                        (datetime.now(UTC) - start).total_seconds() * 1000
                    )
                except ValueError:
                    duration = None
            debuggers.append(
                {
                    "container": index,
                    "slot": item["slot"],
                    "control_port": port,
                    "ui_port": item["ui_port"],
                    "status": item["status"],
                    "label": item["label"],
                    "started_at": started,
                    "error": item["error"],
                    "duration_ms": duration,
                    "owner": item["owner"],
                    "project_id": item.get("project_id"),
                    "team_id": item.get("team_id"),
                    "can_release": await _can_release(db, user, item),
                }
            )
        try:
            hist = await _call_control(port, "GET", "/history")
            for entry in hist.get("history") or []:
                recent.append({**entry, "container": index})
        except HTTPException:
            continue
    recent.sort(key=lambda item: item.get("startedAt") or "", reverse=True)
    return {
        "total": len(debuggers),
        "busy": sum(1 for item in debuggers if item["status"] == "busy"),
        "idle": sum(1 for item in debuggers if item["status"] == "idle"),
        "offline": sum(1 for item in debuggers if item["status"] == "offline"),
        "debuggers": debuggers,
        "recent": recent[:20],
    }


@router.post("/api/playground/pool/{container}/{slot}/release")
async def release_pool_slot(
    container: int, slot: int, user: CurrentUser, db: DbSession
) -> dict:
    members = _pool_members()
    if container < 0 or container >= len(members):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "调试器不存在")
    port = members[container][0]
    data = await _call_control(port, "GET", "/sessions")
    for item in data.get("slots") or []:
        if item.get("slot") == slot and item.get("id"):
            if not await _can_release(db, user, item):
                raise HTTPException(
                    status.HTTP_403_FORBIDDEN,
                    "只能释放自己的调试会话，或你所管理项目的会话",
                )
            await _call_control(
                port, "DELETE", f"/sessions/{quote(item['id'], safe='')}"
            )
            break
    return {"ok": True}