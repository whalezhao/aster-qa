"""核心纯逻辑的回归测试。

不依赖数据库：任务状态聚合、YAML 校验、AI 摘要、登录限流、产物清理这几处一旦算错，
都是「静默给出错误结果」，比接口直接报错更难发现。
"""

import uuid

import httpx
import pytest
import yaml

from app.ai_case import (
    _friendly_stream_error,
    build_reply,
    extract_yaml,
    missing_cache_steps,
    summarize_yaml,
)
from app.api.auth import _clear, _hit
from app.api.projects import _test_failure
from app.api.task_common import split_shards
from app.deps import get_team_membership, visible_team_ids
from app.environments import referenced_variables
from app.models import User
from app.runner import staging
from app.taskstatus import aggregate
from app.yamlcheck import validate

CASE_YAML = """\
beforeEach:
  - gotoUrl: ${BASE_URL}
cases:
  - name: 登录
    steps:
      - aiAct:
          prompt: 打开登录页
          options:
            cacheable: true
      - aiAct:
          prompt: 输入账号密码并登录
      - aiAssert: 进入工作台
"""


def test_aggregate_task_status():
    assert aggregate([]) == "draft"
    assert aggregate(["queued"]) == "running"
    assert aggregate(["preparing", "succeeded"]) == "running"
    assert aggregate(["succeeded"]) == "completed"
    assert aggregate(["succeeded", "failed"]) == "completed"
    assert aggregate(["failed"]) == "failed"
    assert aggregate(["cancelled", "failed"]) == "failed"
    assert aggregate(["cancelled", "cancelled"]) == "cancelled"
    assert aggregate(["blocked"]) == "failed"
    assert aggregate(["succeeded", "blocked"]) == "completed"
    assert aggregate(["queued", "blocked"]) == "running"


def test_split_shards():
    ids = [uuid.uuid4() for _ in range(5)]
    assert split_shards([], 4) == []
    assert split_shards(ids, 0) == [ids]
    chunks = split_shards(ids, 2)
    assert [len(chunk) for chunk in chunks] == [2, 2, 1]
    assert [case_id for chunk in chunks for case_id in chunk] == ids


def test_stream_error_messages_are_friendly():
    assert "连接中断" in _friendly_stream_error(httpx.RemoteProtocolError("boom"))
    assert "超时" in _friendly_stream_error(httpx.ReadTimeout("slow"))
    request = httpx.Request("POST", "http://model.test/v1/chat/completions")
    busy = httpx.Response(429, request=request)
    assert "繁忙" in _friendly_stream_error(
        httpx.HTTPStatusError("busy", request=request, response=busy)
    )


def test_model_connection_error_messages():
    request = httpx.Request("POST", "http://model.test/v1/chat/completions")
    unauthorized = httpx.Response(401, request=request, text="invalid api key")
    message = _test_failure(
        httpx.HTTPStatusError("bad", request=request, response=unauthorized), timeout=20
    )
    assert "API Key" in message
    assert "401" in message
    assert "invalid api key" in message

    assert "断开" in _test_failure(httpx.RemoteProtocolError("boom"), timeout=20)
    assert "超时" in _test_failure(httpx.ReadTimeout("slow"), timeout=20)


def test_yaml_validation_accepts_valid_case():
    errors, _warnings = validate(CASE_YAML)
    assert errors == []


def test_yaml_validation_rejects_two_nodes_in_one_step():
    bad = """\
cases:
  - name: a
    steps:
      - aiAct: 打开页面
        cacheable: true
"""
    errors, _warnings = validate(bad)
    assert errors


def test_extract_and_summarize_yaml():
    reply = f"说明文字\n```yaml\n{CASE_YAML}```\n"
    assert extract_yaml(reply).strip() == CASE_YAML.strip()

    summary = summarize_yaml(CASE_YAML)
    assert "**用例：登录**" in summary
    assert "打开登录页 → 输入账号密码并登录" in summary
    assert "进入工作台" in summary
    assert "1 步启用缓存" in summary

    # 模型只给 YAML 时，气泡里也必须有结构化摘要，而不是「已更新」
    final = build_reply(reply, CASE_YAML)
    assert final.startswith("**用例：登录**")
    assert "说明文字" in final


def test_missing_cache_steps_counts_only_ai_act():
    assert missing_cache_steps(CASE_YAML) == 1
    annotated = CASE_YAML.replace(
        "      - aiAct:\n          prompt: 输入账号密码并登录",
        "      - aiAct:\n          prompt: 输入账号密码并登录\n          options:\n            cacheable: false",
    )
    assert missing_cache_steps(annotated) == 0
    assert missing_cache_steps("cases:\n  - name: a\n    steps:\n      - aiAssert: 通过\n") == 0


def test_login_limiter_blocks_and_resets():
    key = f"test:{uuid.uuid4()}"
    assert [_hit(key, 3) for _ in range(3)] == [True, True, True]
    assert _hit(key, 3) is False
    _clear(key)
    assert _hit(key, 3) is True
    _clear(key)


def test_purge_run_artifacts_stays_inside_runner(tmp_path):
    runs_root = tmp_path / ".runs"
    run_dir = runs_root / str(uuid.uuid4())
    run_dir.mkdir(parents=True)
    (run_dir / "result.txt").write_text("x")
    outside = tmp_path / "outside"
    outside.mkdir()

    staging.purge_run_artifacts(
        runner_root=tmp_path,
        work_dirs=[str(run_dir), str(outside)],
        midscene_run_ids=[],
    )
    assert not run_dir.exists()
    assert outside.exists()  # 不在 runner 目录内的路径一律不碰

    report_root = tmp_path / "midscene_run" / "report"
    report_root.mkdir(parents=True)
    report = report_root / "midscene-e2e-20260101-abc.html"
    report.write_text("<html></html>")
    staging.purge_run_artifacts(
        runner_root=tmp_path, work_dirs=[], midscene_run_ids=["20260101-abc"]
    )
    assert not report.exists()

    # 路径穿越的 runId 必须被拒绝
    evil = tmp_path / "evil.html"
    evil.write_text("x")
    staging.purge_run_artifacts(runner_root=tmp_path, work_dirs=[], midscene_run_ids=["../evil"])
    assert evil.exists()


def test_with_case_name_renames_only_single_case_yaml():
    renamed = staging.with_case_name(CASE_YAML, "新名字")
    doc = yaml.safe_load(renamed)
    assert doc["cases"][0]["name"] == "新名字"
    assert doc["cases"][0]["steps"][0]["aiAct"]["prompt"] == "打开登录页"

    multi = (
        "cases:\n"
        "  - name: a\n"
        "    steps:\n"
        "      - aiAssert: ok\n"
        "  - name: b\n"
        "    steps:\n"
        "      - aiAssert: ok\n"
    )
    # 多用例文档没法一一对应到 test_cases.name，保持原样
    assert staging.with_case_name(multi, "新名字") == multi
    assert staging.with_case_name("cases: [ 语法错误", "新名字") == "cases: [ 语法错误"


def test_case_update_keeps_title_independent_of_yaml_name():
    """AI 修改页保存标题时可以只带 name；标题和 YAML 里的 cases[0].name 各自保留。"""
    from app.schemas import TestCaseUpdate

    only_name = TestCaseUpdate(name="进入标准角色管理界面（新）").model_dump(
        exclude_unset=True
    )
    assert only_name == {"name": "进入标准角色管理界面（新）"}

    full = TestCaseUpdate(
        name="进入标准角色管理界面（新）", yaml_content=CASE_YAML
    ).model_dump(exclude_unset=True)
    assert full["name"] == "进入标准角色管理界面（新）"
    assert "name: 登录" in full["yaml_content"]


def test_referenced_variables_extracts_plain_secret_and_skips_local():
    text = """\
variables:
  LOCAL_ONLY: 本地值
cases:
  - name: 登录
    steps:
      - aiAct:
          prompt: 输入 ${ACCOUNT} 和 ${{PASSWORD}}，再用 ${LOCAL_ONLY}
"""
    # 普通变量和密钥都要能识别；用例自己 variables: 里定义的不算外部依赖
    assert referenced_variables(text) == {"ACCOUNT", "PASSWORD"}
    assert referenced_variables("cases: []") == set()
    assert referenced_variables("cases: [ 语法错误") == set()


@pytest.mark.asyncio
async def test_superuser_is_owner_of_every_team():
    admin = User(username="admin", is_superuser=True)
    team_id = uuid.uuid4()
    # 不查成员表就能拿到 owner 权限 —— db 传 None 也通过，说明超级管理员分支没碰库
    member = await get_team_membership(None, team_id, admin)
    assert member.team_id == team_id
    assert member.role == "owner"

    class _Result:
        def scalars(self):
            return iter([team_id])

    class _Db:
        async def execute(self, _stmt):
            return _Result()

    # 团队可见性也不再按 team_members 过滤
    assert await visible_team_ids(_Db(), admin) == [team_id]


def test_yaml_validation_accepts_after_all_and_validates_lifecycle_steps():
    good = """\
beforeAll:
  - gotoUrl: ${BASE_URL}
beforeEach:
  - apiRequest:
      method: GET
      url: /api/reset
      $:
        timeout: 30000
        continue-on-error: true
afterEach:
  - aiAssert: 清理完成
afterAll:
  - download:
      trigger: 导出日志
cases:
  - name: 登录
    steps:
      - aiAct: 打开登录页
"""
    errors, count = validate(good)
    assert errors == []
    assert count == 1

    bad = """\
beforeAll:
  - aiAct: 初始化
    cacheable: true
afterAll:
  - upload: {}
beforeEach:
cases:
  - name: 登录
    steps:
      - aiAct: 打开登录页
"""
    errors, _ = validate(bad)
    joined = " | ".join(errors)
    assert "beforeAll 的第 1 步" in joined
    assert "只能有一个节点" in joined
    assert "afterAll 的第 1 步" in joined
    assert "upload.prompt" in joined
    assert "beforeEach 必须是列表" in joined


def test_yaml_validation_checks_step_metadata():
    good = """\
cases:
  - name: 登录
    steps:
      - aiAct:
          prompt: 打开登录页
          $:
            timeout: 30000
            continue-on-error: false
"""
    errors, _ = validate(good)
    assert errors == []

    bad = """\
cases:
  - name: 登录
    steps:
      - aiAct:
          prompt: 打开登录页
          $:
            timeout: 0
            continue-on-error: "yes"
            retry: 2
"""
    errors, _ = validate(bad)
    joined = " | ".join(errors)
    assert "$.timeout" in joined
    assert "$.continue-on-error" in joined
    assert "retry" in joined
