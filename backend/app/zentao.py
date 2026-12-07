"""禅道 REST API v1 客户端和用例转换。

只在后端使用服务账号，不参与用户登录。接口路径按禅道 18+/max 版的
`/api.php/v1` 约定；字段以真实实例为准（见开发记录）。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import httpx
import yaml

TIMEOUT_SECONDS = 20.0
PAGE_LIMIT = 100


class ZentaoError(RuntimeError):
    """给用户看的禅道错误，不包含请求细节。"""


def normalize_base_url(value: str) -> str:
    base = (value or "").strip().rstrip("/")
    if base.endswith("/api.php/v1"):
        base = base[: -len("/api.php/v1")]
    if not base.startswith(("http://", "https://")):
        raise ZentaoError("禅道地址必须以 http:// 或 https:// 开头")
    return base


@dataclass(frozen=True)
class ZentaoConfig:
    base_url: str
    account: str
    password: str


class ZentaoClient:
    def __init__(self, config: ZentaoConfig):
        self.config = ZentaoConfig(
            normalize_base_url(config.base_url), config.account.strip(), config.password
        )
        if not self.config.account:
            raise ZentaoError("禅道服务账号不能为空")
        self._api = f"{self.config.base_url}/api.php/v1"
        self._token: str | None = None
        self._http = httpx.AsyncClient(
            timeout=TIMEOUT_SECONDS, follow_redirects=True
        )

    async def __aenter__(self) -> "ZentaoClient":
        return self

    async def __aexit__(self, *_exc: object) -> None:
        await self._http.aclose()

    async def close(self) -> None:
        await self._http.aclose()

    async def ping(self) -> None:
        await self._login()

    async def _login(self) -> None:
        try:
            response = await self._http.post(
                f"{self._api}/tokens",
                json={"account": self.config.account, "password": self.config.password},
            )
        except httpx.HTTPError as exc:
            raise ZentaoError(f"连接禅道失败：{exc}") from exc
        if response.status_code == 401:
            raise ZentaoError("禅道账号或密码不正确")
        if response.status_code >= 400:
            raise ZentaoError(f"禅道登录失败（HTTP {response.status_code}）")
        try:
            token = response.json().get("token")
        except ValueError as exc:
            raise ZentaoError("禅道登录返回的不是 JSON") from exc
        if not token:
            raise ZentaoError("禅道没有返回 token")
        self._token = str(token)

    async def _get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        if self._token is None:
            await self._login()
        try:
            response = await self._http.get(
                f"{self._api}{path}",
                params=params,
                headers={"Token": self._token or ""},
            )
            # token 过期时禅道返回 401；重新登录后只重试一次
            if response.status_code == 401:
                await self._login()
                response = await self._http.get(
                    f"{self._api}{path}",
                    params=params,
                    headers={"Token": self._token or ""},
                )
        except httpx.HTTPError as exc:
            raise ZentaoError(f"请求禅道失败：{exc}") from exc
        if response.status_code >= 400:
            raise ZentaoError(f"禅道接口返回 HTTP {response.status_code}")
        try:
            return response.json()
        except ValueError as exc:
            raise ZentaoError("禅道接口返回的不是 JSON") from exc

    async def products(self) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        page = 1
        while page <= 10:
            data = await self._get("/products", {"page": page, "limit": PAGE_LIMIT})
            rows = data.get("products") or []
            result.extend(rows)
            total = int(data.get("total") or 0)
            if not rows or page * PAGE_LIMIT >= total:
                break
            page += 1
        return result

    async def modules(self, product_id: str) -> list[dict[str, Any]]:
        data = await self._get("/modules", {"id": product_id, "type": "case"})
        flat: list[dict[str, Any]] = []

        def walk(nodes: list[dict[str, Any]]) -> None:
            for node in nodes:
                flat.append(node)
                children = node.get("children")
                if isinstance(children, list):
                    walk(children)

        walk(data.get("modules") or [])
        return flat

    async def testcases(
        self, product_id: str, module_id: str | None = None
    ) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        page = 1
        while page <= 50:
            params: dict[str, Any] = {"page": page, "limit": PAGE_LIMIT}
            if module_id:
                params["module"] = module_id
            data = await self._get(f"/products/{product_id}/testcases", params)
            rows = data.get("testcases") or []
            result.extend(rows)
            total = int(data.get("total") or 0)
            if not rows or page * PAGE_LIMIT >= total:
                break
            page += 1
        return result

    async def testcase(self, case_id: str) -> dict[str, Any]:
        numeric = str(case_id).removeprefix("case_")
        return await self._get(f"/testcases/{numeric}")


def _clean(text: Any) -> str:
    if text is None:
        return ""
    # 禅道的步骤里可能带 Windows 换行和不可见字符
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(text)).strip()


def case_name(title: str, zen_id: str) -> str:
    name = _clean(title) or f"禅道用例 {zen_id}"
    name = re.sub(r"\s+", " ", name)
    if len(name) <= 128:
        return name
    # 截断后加编号，避免同名用例在功能下撞唯一约束
    return f"{name[:116]}…[{zen_id}]"


def priority_of(value: Any) -> str | None:
    return {"1": "P0", "2": "P1", "3": "P2", "4": "P3"}.get(str(value or ""))


def steps_of(detail: dict[str, Any]) -> list[dict[str, Any]]:
    steps: list[dict[str, Any]] = []
    precondition = _clean(detail.get("precondition"))
    if precondition:
        steps.append(
            {"setAIContext": {"target": "default", "context": precondition}}
        )
    for raw in detail.get("steps") or []:
        if not isinstance(raw, dict):
            continue
        action = _clean(raw.get("step") or raw.get("desc"))
        expected = _clean(raw.get("expect"))
        if action:
            steps.append({"aiAct": action})
        if expected:
            steps.append({"aiAssert": expected})
    if not steps:
        # 没有步骤的用例仍然保留，至少能在平台上看到原始记录
        steps.append({"aiAct": _clean(detail.get("title")) or "执行这条禅道用例"})
    return steps


def yaml_of(detail: dict[str, Any], name: str) -> str:
    document = {"cases": [{"name": name, "steps": steps_of(detail)}]}
    return yaml.safe_dump(document, allow_unicode=True, sort_keys=False)


def description_of(detail: dict[str, Any]) -> str:
    lines = [f"由禅道用例 #{detail.get('id')} 导入"]
    precondition = _clean(detail.get("precondition"))
    if precondition:
        lines.append(f"前置条件：{precondition}")
    raw_steps = detail.get("steps") or []
    if raw_steps:
        lines.append("原始步骤：")
        for index, raw in enumerate(raw_steps, 1):
            if not isinstance(raw, dict):
                continue
            action = _clean(raw.get("step") or raw.get("desc"))
            expected = _clean(raw.get("expect"))
            lines.append(f"{index}. {action}" + (f" → {expected}" if expected else ""))
    return "\n".join(lines)


def bug_id_of(detail: dict[str, Any]) -> str | None:
    value = _clean(detail.get("fromBug"))
    return value if value and value != "0" else None