import asyncio
import json
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app import session_prepare
from app.api import playground as pg
from app.config import get_settings
from app.models import (
    Project,
    ProjectEnvironment,
    ProjectModelConfig,
    ProjectSessionConfig,
    ProjectSessionState,
    TestCase,
    TestCaseVersion,
)
from app.runner import session as session_mod
from app.runner import staging


class FakeResult:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value


class FakeDB:
    """只实现 ensure_session 用到的那几个方法，不连数据库。"""

    def __init__(self, *, config, login_case, check_case=None, version=None, state=None):
        self.config = config
        self.cases = {login_case.id: login_case}
        if check_case is not None:
            self.cases[check_case.id] = check_case
        self.version = version
        self.state = state
        self.added = []
        self.flushes = 0
        self.commits = 0

    async def get(self, model, key):
        if model is ProjectSessionConfig:
            return self.config
        if model is TestCase:
            return self.cases.get(key)
        raise AssertionError(f"unexpected get: {model}")

    async def execute(self, stmt):
        if "test_case_versions" in str(stmt):
            return FakeResult(self.version)
        return FakeResult(self.state)

    def add(self, obj):
        self.state = obj
        self.added.append(obj)

    async def flush(self):
        self.flushes += 1

    async def commit(self):
        self.commits += 1


class FakeRunner:
    def __init__(self, *, ok=True, storage=None, error=None):
        self.ok = ok
        self.storage = storage
        self.error = error
        self.calls = []

    async def __call__(self, *, case, session_state, save_path):
        self.calls.append(
            {"case": case, "session_state": session_state, "save_path": save_path}
        )
        if save_path is not None and self.storage is not None:
            save_path.write_text(
                json.dumps(self.storage, ensure_ascii=False), encoding="utf-8"
            )
        return self.ok, self.error


def _fixture(*, ttl=1800, state=None, check_case=None):
    project_id, env_id = uuid.uuid4(), uuid.uuid4()
    login_case = TestCase(
        id=uuid.uuid4(), name="登录", yaml_content="cases:\n  - name: 登录\n"
    )
    version = TestCaseVersion(id=uuid.uuid4(), case_id=login_case.id, version_no=1)
    config = ProjectSessionConfig(
        environment_id=env_id,
        project_id=project_id,
        login_case_id=login_case.id,
        check_case_id=check_case.id if check_case else None,
        enabled=True,
        ttl_seconds=ttl,
    )
    return project_id, env_id, login_case, version, config


def _state(project_id, env_id, login_case, version, base_url, *, age_seconds=0):
    return ProjectSessionState(
        project_id=project_id,
        environment_id=env_id,
        login_case_id=login_case.id,
        login_case_version_id=version.id,
        storage_path=session_mod.storage_relative_path(project_id, env_id),
        base_url_hash=session_mod.base_url_hash(base_url),
        refreshed_at=datetime.now(UTC) - timedelta(seconds=age_seconds),
        last_used_at=datetime.now(UTC) - timedelta(seconds=age_seconds),
        last_checked_at=datetime.now(UTC) - timedelta(seconds=age_seconds),
    )


def _write_cache(tmp_path, project_id, env_id):
    path = session_mod.storage_state_path(tmp_path, project_id, env_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"cookies": [], "origins": []}), encoding="utf-8")
    return path


BASE_URL = "https://qa.example.com"


def test_valid_cache_is_reused_without_running_the_login_case(tmp_path):
    project_id, env_id, login_case, version, config = _fixture()
    _write_cache(tmp_path, project_id, env_id)
    state = _state(project_id, env_id, login_case, version, BASE_URL)
    db = FakeDB(config=config, login_case=login_case, version=version, state=state)

    async def fail_runner(**kwargs):
        raise AssertionError("缓存有效时不应该执行登录用例")

    path, refreshed, error = asyncio.run(
        session_prepare.ensure_session(
            db=db,
            project_id=project_id,
            env_row=SimpleNamespace(id=env_id),
            base_url=BASE_URL,
            runner=fail_runner,
            runner_root=tmp_path,
        )
    )

    assert error is None
    assert refreshed is False
    assert path == session_mod.storage_state_path(tmp_path, project_id, env_id)
    assert state.last_error is None


def test_expired_cache_runs_the_login_case_and_writes_it_back(tmp_path):
    project_id, env_id, login_case, version, config = _fixture(ttl=60)
    _write_cache(tmp_path, project_id, env_id)
    state = _state(
        project_id, env_id, login_case, version, BASE_URL, age_seconds=600
    )
    old_refreshed = state.refreshed_at
    storage = {"cookies": [{"name": "sid", "value": "new"}], "origins": []}
    runner = FakeRunner(storage=storage)
    db = FakeDB(config=config, login_case=login_case, version=version, state=state)

    path, refreshed, error = asyncio.run(
        session_prepare.ensure_session(
            db=db,
            project_id=project_id,
            env_row=SimpleNamespace(id=env_id),
            base_url=BASE_URL,
            runner=runner,
            runner_root=tmp_path,
        )
    )

    assert error is None
    assert refreshed is True
    assert len(runner.calls) == 1
    assert runner.calls[0]["case"] is login_case
    assert runner.calls[0]["session_state"] is None
    assert runner.calls[0]["save_path"] is not None
    assert json.loads(path.read_text(encoding="utf-8")) == storage
    assert state.refreshed_at > old_refreshed
    assert state.last_error is None


def test_failed_login_returns_error_and_leaves_no_usable_cache(tmp_path):
    project_id, env_id, login_case, version, config = _fixture()
    runner = FakeRunner(ok=False, error="登录失败：密码错误")
    db = FakeDB(config=config, login_case=login_case, version=version)

    path, refreshed, error = asyncio.run(
        session_prepare.ensure_session(
            db=db,
            project_id=project_id,
            env_row=SimpleNamespace(id=env_id),
            base_url=BASE_URL,
            runner=runner,
            runner_root=tmp_path,
        )
    )

    assert path is None
    assert refreshed is False
    assert error == "登录失败：密码错误"
    assert not session_mod.storage_state_path(tmp_path, project_id, env_id).exists()
    assert db.state is not None
    assert db.state.last_error == "登录失败：密码错误"


def test_create_session_carries_storage_state_into_the_playground_payload(
    monkeypatch, tmp_path
):
    project_id, env_id = uuid.uuid4(), uuid.uuid4()
    project = SimpleNamespace(
        id=project_id,
        name="项目",
        team_id=uuid.uuid4(),
        base_url=BASE_URL,
    )
    env_row = SimpleNamespace(
        id=env_id, project_id=project_id, base_url=BASE_URL, proxy_url=None
    )
    user = SimpleNamespace(id=uuid.uuid4(), display_name="张三", username="zhangsan")
    storage = {"cookies": [{"name": "sid", "value": "x"}], "origins": []}

    class RouteDB:
        async def get(self, model, key):
            if model is Project:
                return project
            if model is ProjectEnvironment:
                return env_row
            if model is ProjectModelConfig:
                return None
            return None

        async def execute(self, stmt):
            return FakeResult(None)

    async def fake_access(*args, **kwargs):
        return None

    async def fake_env_vars(db, environment_id):
        return {}, {}

    async def fake_files(db, env, prompts):
        return []

    async def fake_prepare(**kwargs):
        return storage

    async def fake_states():
        return [
            (
                0,
                5801,
                [
                    {
                        "slot": 0,
                        "uiPort": 19000,
                        "id": None,
                        "token": None,
                        "owner": None,
                        "status": "idle",
                    }
                ],
            )
        ]

    posted = {}

    async def fake_control(port, method, path, payload=None, timeout=60):
        posted["path"] = path
        posted["payload"] = payload
        return {"uiPort": 19001, "id": "control-1", "token": "tok", "files": {}}

    monkeypatch.setattr(pg, "require_project_access", fake_access)
    monkeypatch.setattr(pg, "load_environment_variables", fake_env_vars)
    monkeypatch.setattr(pg, "_file_payload", fake_files)
    monkeypatch.setattr(pg, "_prepare_storage_state", fake_prepare)
    monkeypatch.setattr(pg, "_pool_states", fake_states)
    monkeypatch.setattr(pg, "_call_control", fake_control)
    monkeypatch.setattr(pg, "_public_host", lambda request: "qa.example.com")

    body = pg.PlaygroundSessionIn(project_id=project_id, environment_id=env_id)
    result = asyncio.run(
        pg.create_playground_session(
            body, SimpleNamespace(), user, RouteDB()
        )
    )

    assert posted["path"] == "/sessions"
    assert posted["payload"]["storageState"] == storage
    assert posted["payload"]["environmentId"] == str(env_id)
    assert posted["payload"]["cacheDir"] == str(
        staging.shared_cache_dir(
            get_settings().runner_path,
            project_id,
            environment_id=env_id,
        )
    )
    assert result["session"]["id"]


def test_url_only_debug_session_cache_dir_uses_actual_debug_url(monkeypatch):
    project_id = uuid.uuid4()
    project = SimpleNamespace(
        id=project_id,
        name="项目",
        team_id=uuid.uuid4(),
        base_url="https://project.example.test",
    )
    user = SimpleNamespace(id=uuid.uuid4(), display_name="张三", username="zhangsan")
    debug_url = "https://debug.example.test/login"

    class RouteDB:
        async def get(self, model, key):
            if model is Project:
                return project
            return None

        async def execute(self, stmt):
            return FakeResult(None)

    async def fake_access(*args, **kwargs):
        return None

    async def fake_files(db, env, prompts):
        return []

    async def fake_prepare(**kwargs):
        return None

    async def fake_states():
        return [
            (
                0,
                5801,
                [
                    {
                        "slot": 0,
                        "uiPort": 19000,
                        "id": None,
                        "token": None,
                        "owner": None,
                        "status": "idle",
                    }
                ],
            )
        ]

    posted = {}

    async def fake_control(port, method, path, payload=None, timeout=60):
        posted["payload"] = payload
        return {"uiPort": 19001, "id": "control-1", "token": "tok", "files": {}}

    monkeypatch.setattr(pg, "require_project_access", fake_access)
    monkeypatch.setattr(pg, "_file_payload", fake_files)
    monkeypatch.setattr(pg, "_prepare_storage_state", fake_prepare)
    monkeypatch.setattr(pg, "_pool_states", fake_states)
    monkeypatch.setattr(pg, "_call_control", fake_control)
    monkeypatch.setattr(pg, "_public_host", lambda request: "qa.example.com")

    body = pg.PlaygroundSessionIn(
        project_id=project_id, environment_id=None, url=debug_url
    )
    asyncio.run(
        pg.create_playground_session(
            body, SimpleNamespace(), user, RouteDB()
        )
    )

    expected = staging.shared_cache_dir(
        get_settings().runner_path,
        project_id,
        environment_id=None,
        base_url=debug_url,
    )
    assert posted["payload"]["baseUrl"] == debug_url
    assert posted["payload"]["environmentId"] is None
    assert posted["payload"]["cacheDir"] == str(expected)
    assert posted["payload"]["cacheDir"] != str(
        staging.shared_cache_dir(
            get_settings().runner_path,
            project_id,
            environment_id=None,
            base_url=project.base_url,
        )
    )


def test_create_session_fails_without_starting_a_browser_when_login_fails(
    monkeypatch,
):
    project_id, env_id = uuid.uuid4(), uuid.uuid4()
    project = SimpleNamespace(
        id=project_id, name="项目", team_id=uuid.uuid4(), base_url=BASE_URL
    )
    env_row = SimpleNamespace(
        id=env_id, project_id=project_id, base_url=BASE_URL, proxy_url=None
    )
    user = SimpleNamespace(id=uuid.uuid4(), display_name="张三", username="zhangsan")

    class RouteDB:
        async def get(self, model, key):
            if model is Project:
                return project
            if model is ProjectEnvironment:
                return env_row
            return None

    async def fake_access(*args, **kwargs):
        return None

    async def fake_env_vars(db, environment_id):
        return {}, {}

    async def fake_files(db, env, prompts):
        return []

    async def fake_prepare(**kwargs):
        raise HTTPException(502, "登录会话准备失败：登录失败：密码错误")

    async def fake_states():
        return []

    calls = []

    async def fake_control(port, method, path, payload=None, timeout=60):
        calls.append(path)
        return {}

    monkeypatch.setattr(pg, "require_project_access", fake_access)
    monkeypatch.setattr(pg, "load_environment_variables", fake_env_vars)
    monkeypatch.setattr(pg, "_file_payload", fake_files)
    monkeypatch.setattr(pg, "_prepare_storage_state", fake_prepare)
    monkeypatch.setattr(pg, "_pool_states", fake_states)
    monkeypatch.setattr(pg, "_call_control", fake_control)
    monkeypatch.setattr(pg, "_public_host", lambda request: "qa.example.com")

    body = pg.PlaygroundSessionIn(project_id=project_id, environment_id=env_id)
    with pytest.raises(HTTPException) as excinfo:
        asyncio.run(
            pg.create_playground_session(
                body, SimpleNamespace(), user, RouteDB()
            )
        )

    assert "登录会话准备失败" in str(excinfo.value.detail)
    # 失败时不能再去申请槽位（那会开出一个未登录的浏览器）
    assert calls == []


def test_partial_login_state_is_kept_when_check_case_passes(tmp_path):
    check_case = TestCase(
        id=uuid.uuid4(), name="检查登录", yaml_content="cases:\n  - name: 检查\n"
    )
    project_id, env_id, login_case, version, config = _fixture(check_case=check_case)
    db = FakeDB(
        config=config, login_case=login_case, check_case=check_case, version=version
    )
    storage = {"cookies": [{"name": "sid", "value": "x"}], "origins": []}
    calls = []

    async def runner(*, case, session_state, save_path):
        calls.append((case.id, session_state, save_path))
        if case.id == login_case.id:
            save_path.write_text(json.dumps(storage), encoding="utf-8")
            return False, "第 4 步 aiAssert 失败"
        assert session_state is not None and session_state.is_file()
        return True, None

    path, refreshed, error = asyncio.run(
        session_prepare.ensure_session(
            db=db,
            project_id=project_id,
            env_row=SimpleNamespace(id=env_id),
            base_url=BASE_URL,
            runner=runner,
            runner_root=tmp_path,
        )
    )

    assert error is None
    assert refreshed is True
    assert [call[0] for call in calls] == [login_case.id, check_case.id]
    assert path == session_mod.storage_state_path(tmp_path, project_id, env_id)
    assert json.loads(path.read_text(encoding="utf-8")) == storage
    assert db.state.last_checked_at is not None
    assert db.state.last_error is None


def test_failed_login_partial_state_is_rejected_when_check_fails(tmp_path):
    check_case = TestCase(
        id=uuid.uuid4(), name="检查登录", yaml_content="cases:\n  - name: 检查\n"
    )
    project_id, env_id, login_case, version, config = _fixture(check_case=check_case)
    db = FakeDB(
        config=config, login_case=login_case, check_case=check_case, version=version
    )
    storage = {"cookies": [{"name": "sid", "value": "x"}], "origins": []}
    calls = []

    async def runner(*, case, session_state, save_path):
        calls.append(case.id)
        if case.id == login_case.id:
            save_path.write_text(json.dumps(storage), encoding="utf-8")
            return False, "登录失败"
        return False, "检查失败"

    path, refreshed, error = asyncio.run(
        session_prepare.ensure_session(
            db=db,
            project_id=project_id,
            env_row=SimpleNamespace(id=env_id),
            base_url=BASE_URL,
            runner=runner,
            runner_root=tmp_path,
        )
    )

    assert path is None
    assert refreshed is False
    assert error == "登录失败"
    # 登录、检查、严格重试登录各一次
    assert calls == [login_case.id, check_case.id, login_case.id]
    assert db.state.last_error == "登录失败"
    # 检查未通过的部分状态不能标成“刚检查过”，否则紧接着重试会被宽限期直接复用
    assert db.state.last_checked_at is None


def test_check_failure_after_strict_retry_clears_last_checked_at(tmp_path):
    check_case = TestCase(
        id=uuid.uuid4(), name="检查登录", yaml_content="cases:\n  - name: 检查\n"
    )
    project_id, env_id, login_case, version, config = _fixture(check_case=check_case)
    db = FakeDB(
        config=config, login_case=login_case, check_case=check_case, version=version
    )
    storage = {"cookies": [{"name": "sid", "value": "x"}], "origins": []}
    login_calls = 0

    async def runner(*, case, session_state, save_path):
        nonlocal login_calls
        if case.id == check_case.id:
            return False, "检查失败"
        login_calls += 1
        save_path.write_text(json.dumps(storage), encoding="utf-8")
        return login_calls > 1, None if login_calls > 1 else "登录失败"

    path, refreshed, error = asyncio.run(
        session_prepare.ensure_session(
            db=db,
            project_id=project_id,
            env_row=SimpleNamespace(id=env_id),
            base_url=BASE_URL,
            runner=runner,
            runner_root=tmp_path,
        )
    )

    assert path is None
    assert refreshed is False
    assert error == "检查失败"
    assert login_calls == 2
    assert db.state.last_checked_at is None
