from app.zentao import (
    ZentaoError,
    bug_id_of,
    case_name,
    description_of,
    normalize_base_url,
    priority_of,
    yaml_of,
)
from app.yamlcheck import validate


DETAIL = {
    "id": "35491",
    "title": "年末处理",
    "precondition": "已登录",
    "pri": "1",
    "fromBug": "153389",
    "steps": [
        {"step": "进入【年结】", "expect": "页面打开"},
        {"step": "点击【年结】", "expect": "年度 +1"},
    ],
}


def test_normalize_base_url():
    assert (
        normalize_base_url("http://192.168.252.13/zentao/")
        == "http://192.168.252.13/zentao"
    )
    assert (
        normalize_base_url("http://192.168.252.13/zentao/api.php/v1")
        == "http://192.168.252.13/zentao"
    )


def test_normalize_base_url_requires_scheme():
    try:
        normalize_base_url("192.168.252.13/zentao")
    except ZentaoError:
        pass
    else:
        raise AssertionError("expected ZentaoError")


def test_yaml_is_runnable():
    text = yaml_of(DETAIL, "年末处理")
    errors, count = validate(text)
    assert errors == []
    assert count == 1
    assert "aiAct: 进入【年结】" in text
    assert "aiAssert: 页面打开" in text
    assert "setAIContext" in text


def test_case_metadata():
    assert priority_of("1") == "P0"
    assert priority_of("9") is None
    assert bug_id_of(DETAIL) == "153389"
    assert "原始步骤" in description_of(DETAIL)


def test_case_name_truncates_and_keeps_identity():
    name = case_name("测" * 200, "35491")
    assert len(name) <= 128
    assert "35491" in name