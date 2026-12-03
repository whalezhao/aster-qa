import pytest
from fastapi import HTTPException

from app.api.playground import _replay_prompts

CASE = """
beforeEach:
  - gotoUrl: ${BASE_URL}
  - aiAct: 关闭弹窗
cases:
  - name: 登录
    steps:
      - aiAct: 输入账号
      - aiAct: 点击登录
      - aiAssert: 显示工作台
"""


def test_step_two_replays_through_the_target_step() -> None:
    prompts = _replay_prompts(CASE, 0, 2)
    # gotoUrl 由会话入口处理；其余按顺序执行，目标步骤也在里面
    assert [item["prompt"] for item in prompts] == [
        "关闭弹窗",
        "输入账号",
        "点击登录",
    ]
    assert [item["type"] for item in prompts] == ["aiAct", "aiAct", "aiAct"]


def test_step_one_runs_lifecycle_then_the_first_step() -> None:
    prompts = _replay_prompts(CASE, 0, 1)
    assert [item["prompt"] for item in prompts] == ["关闭弹窗", "输入账号"]


def test_later_steps_are_not_included() -> None:
    prompts = _replay_prompts(CASE, 0, 2)
    assert "显示工作台" not in [item.get("prompt") for item in prompts]


def test_upload_is_kept_for_file_staging() -> None:
    yaml_text = """
cases:
  - name: x
    steps:
      - upload:
          prompt: 选择文件
          file: DOC
      - aiAct: 提交
"""
    prompts = _replay_prompts(yaml_text, 0, 2)
    assert prompts[0]["type"] == "upload"
    assert prompts[0]["file"] == "DOC"
    assert prompts[1]["prompt"] == "提交"


def test_platform_only_node_is_skipped_not_failed() -> None:
    yaml_text = """
cases:
  - name: x
    steps:
      - dbAssert:
          datasource: db
          sql: select 1
      - aiAct: 提交
"""
    prompts = _replay_prompts(yaml_text, 0, 2)
    assert prompts[0]["type"] == "skip"
    assert "执行器" in prompts[0]["reason"]


def test_first_step_without_lifecycle_still_runs_the_target() -> None:
    yaml_text = "cases:\n  - name: x\n    steps:\n      - aiAct: hi\n"
    assert [item["prompt"] for item in _replay_prompts(yaml_text, 0, 1)] == ["hi"]


def test_unknown_case_is_rejected() -> None:
    with pytest.raises(HTTPException) as exc:
        _replay_prompts(CASE, 3, 1)
    assert exc.value.status_code == 400

def test_structured_prompt_with_images_replays_its_text() -> None:
    yaml_text = """
cases:
  - name: x
    steps:
      - aiAct:
          prompt:
            prompt: 按参考图操作
            images:
              - name: ref
                url: asset:REF
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    assert prompts[0]["type"] == "aiAct"
    assert prompts[0]["prompt"] == "按参考图操作"
