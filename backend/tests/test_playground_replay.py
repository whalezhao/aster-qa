import pytest
from fastapi import HTTPException

from app.api.playground import _replay_prompts, _substitute_replay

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
    # beforeEach 的 gotoUrl 也要重放，正式执行每个用例前都会跳转复位页面
    assert [item["type"] for item in prompts] == ["gotoUrl", "aiAct", "aiAct", "aiAct"]
    assert prompts[0]["url"] == "${BASE_URL}"
    assert [item["prompt"] for item in prompts[1:]] == [
        "关闭弹窗",
        "输入账号",
        "点击登录",
    ]


def test_step_one_runs_lifecycle_then_the_first_step() -> None:
    prompts = _replay_prompts(CASE, 0, 1)
    assert [item["prompt"] for item in prompts if item["type"] == "aiAct"] == [
        "关闭弹窗",
        "输入账号",
    ]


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


def test_goto_url_object_form_uses_url() -> None:
    yaml_text = """
beforeEach:
  - gotoUrl:
      url: ${BASE_URL}/login
      waitUntil: load
      timeoutMs: 15000
cases:
  - name: x
    steps:
      - aiAct: hi
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    assert prompts[0]["type"] == "gotoUrl"
    assert prompts[0]["url"] == "${BASE_URL}/login"
    assert prompts[0]["waitUntil"] == "load"
    assert prompts[0]["timeoutMs"] == 15000


def test_goto_url_defaults_match_formal_execution() -> None:
    yaml_text = """
beforeEach:
  - gotoUrl: ${BASE_URL}/login
cases:
  - name: x
    steps:
      - aiAct: hi
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    assert prompts[0]["waitUntil"] == "domcontentloaded"
    assert prompts[0]["timeoutMs"] == 60000


@pytest.mark.parametrize(
    "step",
    [
        'gotoUrl: ""',
        'gotoUrl: "   "',
        "gotoUrl: 123",
        "gotoUrl:\n      waitUntil: load",
        "gotoUrl:\n      url: ${BASE_URL}\n      extra: 1",
        "gotoUrl:\n      url: ${BASE_URL}\n      waitUntil: soon",
        "gotoUrl:\n      url: ${BASE_URL}\n      timeoutMs: 0",
        "gotoUrl:\n      url: ${BASE_URL}\n      timeoutMs: 600001",
        "gotoUrl:\n      url: ${BASE_URL}\n      timeoutMs: true",
    ],
)
def test_invalid_goto_url_is_rejected_like_formal_schema(step: str) -> None:
    yaml_text = f"beforeEach:\n  - {step}\ncases:\n  - name: x\n    steps:\n      - aiAct: hi\n"
    with pytest.raises(HTTPException) as exc:
        _replay_prompts(yaml_text, 0, 1)
    assert exc.value.status_code == 400


def test_goto_url_blank_after_substitution_is_rejected() -> None:
    yaml_text = """
beforeEach:
  - gotoUrl: ${BASE_URL}
cases:
  - name: x
    steps:
      - aiAct: hi
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    with pytest.raises(HTTPException) as exc:
        _substitute_replay(prompts, {"BASE_URL": "   "})
    assert exc.value.status_code == 400


def test_non_dict_case_before_target_is_skipped() -> None:
    yaml_text = """
cases:
  -
  - name: b
    steps:
      - aiAct: b1
  - name: c
    steps:
      - aiAct: c1
"""
    prompts = _replay_prompts(yaml_text, 2, 1)
    assert [
        (item["case_index"], item["case_name"], item["prompt"])
        for item in prompts
    ] == [
        (1, "b", "b1"),
        (2, "c", "c1"),
    ]


def test_non_dict_target_case_is_rejected() -> None:
    yaml_text = """
cases:
  -
  - name: b
    steps:
      - aiAct: hi
"""
    with pytest.raises(HTTPException) as exc:
        _replay_prompts(yaml_text, 0, 1)
    assert exc.value.status_code == 400


def test_numeric_case_name_is_kept_as_text() -> None:
    yaml_text = """
cases:
  - name: 123
    steps:
      - aiAct: hi
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    assert prompts[0]["case_name"] == "123"


def test_case_name_is_not_variable_substituted() -> None:
    yaml_text = """
cases:
  - name: 登录 ${SECRET}
    steps:
      - aiAct: 打开 ${BASE_URL}
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    result = _substitute_replay(
        prompts, {"BASE_URL": "https://example.test", "SECRET": "s3cr3t"}
    )
    assert result[0]["case_name"] == "登录 ${SECRET}"
    assert result[0]["prompt"] == "打开 https://example.test"


def test_goto_url_is_substituted() -> None:
    prompts = _replay_prompts(CASE, 0, 1)
    result = _substitute_replay(prompts, {"BASE_URL": "https://example.test"})
    assert result[0]["type"] == "gotoUrl"
    assert result[0]["url"] == "https://example.test"


def test_secret_variables_are_masked_in_display_fields() -> None:
    yaml_text = """
beforeEach:
  - gotoUrl: ${BASE_URL}/login?token=${TOKEN}
  - aiAct: 输入密码 ${PASSWORD}
cases:
  - name: x
    steps:
      - aiAct: 提交 ${PASSWORD}
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    pw = "pass123"
    result = _substitute_replay(
        prompts,
        {"BASE_URL": "https://example.test"},
        {"TOKEN": "t0k3n", "PASSWORD": pw},
    )
    # 执行用的真实值不能被打码，展示字段才打码
    assert result[0]["url"] == "https://example.test/login?token=t0k3n"
    assert result[0]["display_url"] == "https://example.test/login?token=***"
    assert result[1]["prompt"] == "输入密码 " + pw
    assert result[1]["display_prompt"] == "输入密码 ***"
    assert result[2]["prompt"] == "提交 " + pw
    assert result[2]["display_prompt"] == "提交 ***"


def test_secret_variables_are_masked_in_case_name_display_path() -> None:
    yaml_text = """
cases:
  - name: 登录 ${TOKEN}
    steps:
      - aiAct: hi
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    result = _substitute_replay(prompts, {}, {"TOKEN": "t0k3n"})
    assert result[0]["case_name"] == "登录 ${TOKEN}"
    assert "display_prompt" not in result[0]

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
    assert "params" not in prompts[0]


def test_dict_ai_tap_does_not_send_yaml_node_as_structured_params() -> None:
    yaml_text = """
cases:
  - name: x
    steps:
      - aiTap:
          prompt: 点击顶部“应用”按钮
      - aiTap:
          prompt: 点击保存按钮
          options:
            cacheable: true
            xpath: //button[text()="保存"]
"""
    prompts = _replay_prompts(yaml_text, 0, 2)
    assert [item["prompt"] for item in prompts] == [
        "点击顶部“应用”按钮",
        "点击保存按钮",
    ]
    assert all("params" not in item for item in prompts)


def test_ai_input_dict_forwards_value_with_locate_prompt() -> None:
    yaml_text = """
cases:
  - name: x
    steps:
      - aiInput:
          prompt: 输入搜索关键词
          value: 标准角色
          options:
            mode: replace
"""
    prompts = _replay_prompts(yaml_text, 0, 1)
    assert prompts[0]["type"] == "aiInput"
    assert prompts[0]["prompt"] == "输入搜索关键词"
    assert prompts[0]["params"] == {
        "value": "标准角色",
        "locate": "输入搜索关键词",
    }


MULTI_CASE = """
beforeEach:
  - gotoUrl: ${BASE_URL}
cases:
  - name: 进入标准角色管理界面
    steps:
      - aiAct: c0s1
      - aiAct: c0s2
  - name: 搜索组织机构
    steps:
      - aiAct: c1s1
  - name: 切换机构使用状态
    steps:
      - aiAct: c2s1
      - aiAct: c2s2
      - aiAct: c2s3
      - aiAct: c2s4
      - aiAct: c2s5
      - aiAct: c2s6
      - aiAct: c2s7
      - aiAct: c2s8
      - aiAct: c2s9
      - aiAct: c2s10
"""


def test_multi_case_replays_previous_cases_then_target_prefix() -> None:
    prompts = _replay_prompts(MULTI_CASE, 2, 9)
    assert [item["type"] for item in prompts] == [
        "gotoUrl", "aiAct", "aiAct",
        "gotoUrl", "aiAct",
        "gotoUrl", *(["aiAct"] * 9),
    ]
    assert [item["url"] for item in prompts if item["type"] == "gotoUrl"] == [
        "${BASE_URL}", "${BASE_URL}", "${BASE_URL}",
    ]
    assert [item["prompt"] for item in prompts if item["type"] == "aiAct"] == [
        "c0s1", "c0s2",
        "c1s1",
        "c2s1", "c2s2", "c2s3", "c2s4", "c2s5",
        "c2s6", "c2s7", "c2s8", "c2s9",
    ]
    assert [
        (item["case_index"], item["case_name"], item["step_no"])
        for item in prompts
    ] == [
        (0, "进入标准角色管理界面", None),
        (0, "进入标准角色管理界面", 1),
        (0, "进入标准角色管理界面", 2),
        (1, "搜索组织机构", None),
        (1, "搜索组织机构", 1),
        (2, "切换机构使用状态", None),
        *[(2, "切换机构使用状态", n) for n in range(1, 10)],
    ]


def test_multi_case_lifecycle_matches_formal_execution() -> None:
    yaml_text = """
beforeAll:
  - aiAct: 初始化数据
beforeEach:
  - gotoUrl: ${BASE_URL}
  - aiAct: 重置页面
afterEach:
  - aiAct: 清理数据
cases:
  - name: A
    steps:
      - aiAct: a1
  - name: B
    steps:
      - aiAct: b1
      - aiAct: b2
"""
    prompts = _replay_prompts(yaml_text, 1, 2)
    assert [
        (
            item["phase"],
            item["type"],
            item.get("prompt") or item.get("url"),
            item["case_index"],
            item["step_no"],
        )
        for item in prompts
    ] == [
        ("beforeAll", "aiAct", "初始化数据", None, None),
        ("beforeEach", "gotoUrl", "${BASE_URL}", 0, None),
        ("beforeEach", "aiAct", "重置页面", 0, None),
        ("steps", "aiAct", "a1", 0, 1),
        ("afterEach", "aiAct", "清理数据", 0, None),
        ("beforeEach", "gotoUrl", "${BASE_URL}", 1, None),
        ("beforeEach", "aiAct", "重置页面", 1, None),
        ("steps", "aiAct", "b1", 1, 1),
        ("steps", "aiAct", "b2", 1, 2),
    ]

