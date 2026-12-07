"""从 YAML 内容判断用例该用哪个执行器。

类型是派生值，不落库：YAML 是唯一真相，用户改了步骤，执行方式立即跟着变。
"""

from __future__ import annotations

from typing import Any

import yaml

BROWSER_NODES = {
    "gotoUrl",
    "aiAct",
    "aiAssert",
    "aiWaitFor",
    "aiQuery",
    "aiAsk",
    "aiNumber",
    "aiString",
    "aiBoolean",
    "tap",
    "hover",
    "input",
    "scroll",
    "action",
    "observe",
    "javascript",
    "upload",
    "download",
    "dbAssert",
    "setCookies",
    "clearCookies",
    "setViewportSize",
    "runGherkinScenario",
}

API_NODES = {"apiRequest"}


class _Scan:
    def __init__(self) -> None:
        self.browser = False
        self.api = False


def _visit_step(step: Any, scan: _Scan) -> None:
    if not isinstance(step, dict) or len(step) != 1:
        # 结构写错时无法判断，按 web 处理，保持旧行为
        scan.browser = True
        return
    node, value = next(iter(step.items()))
    if node in BROWSER_NODES:
        scan.browser = True
        return
    if node in API_NODES:
        scan.api = True
        return
    if node == "capture":
        # 页面取值依赖浏览器；纯 SQL capture 可以走 api project
        if isinstance(value, dict) and value.get("sql") and not (
            value.get("prompt") or value.get("selector")
        ):
            scan.api = True
        else:
            scan.browser = True
        return
    # 未知节点、setAIContext、sleep 等中性节点：无法确定时按 web 兜底
    if node not in {"setAIContext", "sleep", "wait"}:
        scan.browser = True


def _visit_many(steps: Any, scan: _Scan) -> None:
    if not isinstance(steps, list):
        return
    for step in steps:
        _visit_step(step, scan)


def classify(yaml_text: str) -> str:
    """返回 web / api / mixed；解析失败按 web 处理。"""
    try:
        doc = yaml.safe_load(yaml_text)
    except yaml.YAMLError:
        return "web"
    if not isinstance(doc, dict):
        return "web"
    scan = _Scan()
    for phase in ("beforeAll", "beforeEach", "afterEach"):
        _visit_many(doc.get(phase), scan)
    for case in doc.get("cases") or []:
        if isinstance(case, dict):
            _visit_many(case.get("steps"), scan)
    if scan.browser and scan.api:
        return "mixed"
    if scan.api:
        return "api"
    return "web"