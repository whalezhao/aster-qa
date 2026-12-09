import uuid

from app.orchestration import mergeable_api_chains
from app.runner.modes import classify
from app.runner.staging import stage
from app.yamlcheck import validate

API_YAML = """
cases:
  - name: 查询用户
    steps:
      - apiRequest:
          method: GET
          url: /api/users/{{USER_ID}}
          bindings:
            - target: path.userId
              source: USER_ID
          expect:
            status: 200
          capture:
            NAME: $.data.name
"""

WEB_YAML = """
beforeEach:
  - gotoUrl: ${BASE_URL}
cases:
  - name: 打开首页
    steps:
      - aiAct: 点击登录
      - aiAssert: 页面显示工作台
"""

MIXED_YAML = """
beforeEach:
  - gotoUrl: ${BASE_URL}
cases:
  - name: 登录后调接口
    steps:
      - aiAct: 登录系统
      - apiRequest:
          method: GET
          url: /api/profile
          expect:
            status: 200
"""


def test_classify():
    assert classify(API_YAML) == "api"
    assert classify(WEB_YAML) == "web"
    assert classify(MIXED_YAML) == "mixed"
    assert classify("not: [valid") == "web"


def test_api_yaml_validates():
    errors, count = validate(API_YAML)
    assert errors == []
    assert count == 1


def test_api_request_requires_method_and_url():
    bad = """
cases:
  - name: bad
    steps:
      - apiRequest:
          bindings:
            - target: path.id
              source: BAD-NAME
"""
    errors, _ = validate(bad)
    assert any("method" in item for item in errors)
    assert any("url" in item for item in errors)
    assert any("source" in item for item in errors)


def test_stage_chooses_api_project(tmp_path):
    staged = stage(
        runner_root=tmp_path,
        run_id=uuid.uuid4(),
        cases=[(uuid.uuid4(), API_YAML)],
        base_url="http://example.test",
        retry=0,
    )
    assert staged.runtime == "api"
    config = staged.config_path.read_text(encoding="utf-8")
    assert "name: 'api'" in config
    assert "createApiNodes" in config


def test_stage_keeps_web_for_mixed(tmp_path):
    staged = stage(
        runner_root=tmp_path,
        run_id=uuid.uuid4(),
        cases=[(uuid.uuid4(), MIXED_YAML)],
        base_url="http://example.test",
        retry=0,
    )
    assert staged.runtime == "web"

def test_mergeable_api_chain():
    a, b, c = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    chains, remaining = mergeable_api_chains(
        [a, b, c],
        [(b, a), (c, b)],
        {a: "api", b: "api", c: "api"},
        {},
    )
    assert chains == [[a, b, c]]
    assert remaining == set()


def test_api_chain_not_merged_when_branching_or_conditional():
    a, b, c = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    chains, remaining = mergeable_api_chains(
        [a, b, c],
        [(b, a), (c, a)],
        {a: "api", b: "api", c: "api"},
        {},
    )
    assert chains == []
    assert remaining == {a, b, c}

    chains, remaining = mergeable_api_chains(
        [a, b],
        [(b, a)],
        {a: "api", b: "api"},
        {a: {"condition": {"variable": "X", "op": "eq", "value": 1}}},
    )
    assert chains == []
    assert remaining == {a, b}
