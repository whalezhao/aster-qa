import asyncio
import json
import uuid
from types import SimpleNamespace

from app.api import playground as pg
from app.runner import session_cli, session_exec, staging

STORAGE = {"cookies": [{"name": "sid", "value": "x"}], "origins": []}


def _payload(tmp_path, **overrides):
    payload = {
        "caseId": str(uuid.uuid4()),
        "caseYaml": "cases:\n  - name: 登录\n",
        "projectId": str(uuid.uuid4()),
        "baseUrl": "https://qa.example.com",
        "variables": {},
        "secretEnv": {},
        "modelEnv": {},
        "dataSources": {},
        "proxy": None,
        "wantStorage": True,
        "savePath": str(tmp_path / "storage-out.json"),
        "timeoutMs": 60_000,
    }
    payload.update(overrides)
    return payload


def _patch_runner(monkeypatch, tmp_path, *, ok, error, storage):
    monkeypatch.setattr(
        session_cli,
        "get_settings",
        lambda: SimpleNamespace(
            runner_path=tmp_path, case_timeout_ms=600_000, max_download_bytes=1024
        ),
    )
    monkeypatch.setattr(staging, "load_runner_env", lambda runner_root: {})
    calls = []

    async def fake_run_session_case(**kwargs):
        calls.append(kwargs)
        save_path = kwargs.get("save_path")
        if save_path is not None and storage is not None:
            save_path.write_text(json.dumps(storage), encoding="utf-8")
        return ok, error

    monkeypatch.setattr(session_exec, "run_session_case", fake_run_session_case)
    return calls


def test_session_cli_returns_partial_storage_state_when_login_case_fails(
    monkeypatch, tmp_path
):
    calls = _patch_runner(
        monkeypatch,
        tmp_path,
        ok=False,
        error="第 4 步 aiAssert 失败",
        storage=STORAGE,
    )

    result = asyncio.run(session_cli._run(_payload(tmp_path)))

    assert result == {
        "ok": False,
        "error": "第 4 步 aiAssert 失败",
        "storageState": STORAGE,
    }
    assert calls[0]["save_path"] == tmp_path / "storage-out.json"


def test_session_cli_returns_storage_state_on_success(monkeypatch, tmp_path):
    _patch_runner(monkeypatch, tmp_path, ok=True, error=None, storage=STORAGE)

    result = asyncio.run(session_cli._run(_payload(tmp_path)))

    assert result == {"ok": True, "error": None, "storageState": STORAGE}


def test_session_cli_omits_storage_state_unless_requested(monkeypatch, tmp_path):
    _patch_runner(monkeypatch, tmp_path, ok=True, error=None, storage=STORAGE)

    result = asyncio.run(session_cli._run(_payload(tmp_path, wantStorage=False)))

    assert result == {"ok": True, "error": None, "storageState": None}


def test_session_cli_forwards_environment_id_for_cache_scope(monkeypatch, tmp_path):
    calls = _patch_runner(
        monkeypatch, tmp_path, ok=True, error=None, storage=STORAGE
    )
    environment_id = uuid.uuid4()

    asyncio.run(
        session_cli._run(
            _payload(tmp_path, environmentId=str(environment_id))
        )
    )
    assert calls[0]["environment_id"] == environment_id

    asyncio.run(session_cli._run(_payload(tmp_path)))
    assert calls[1]["environment_id"] is None


def test_login_runner_sends_environment_id_in_payload(monkeypatch):
    monkeypatch.setattr(pg, "_pool_members", lambda: [(5801, 19000)])
    received = []

    async def fake_control(port, method, path, payload=None, timeout=60):
        received.append(payload)
        return {"ok": True, "error": None, "storageState": STORAGE}

    monkeypatch.setattr(pg, "_call_control", fake_control)
    environment_id = uuid.uuid4()
    runner = pg._LoginRunner(
        project_id=uuid.uuid4(),
        base_url="https://qa.example.com",
        proxy=None,
        plain_vars={},
        secret_vars={},
        model_env={},
        data_sources={},
        timeout_seconds=240,
        environment_id=environment_id,
    )
    case = SimpleNamespace(id=uuid.uuid4(), yaml_content="cases: []")

    ok, _error = asyncio.run(
        runner(case=case, session_state=None, save_path=None)
    )

    assert ok is True
    assert received[0]["environmentId"] == str(environment_id)


def test_login_runner_keeps_partial_storage_before_reporting_failure(
    monkeypatch, tmp_path
):
    monkeypatch.setattr(pg, "_pool_members", lambda: [(5801, 19000)])

    async def fake_control(port, method, path, payload=None, timeout=60):
        assert path == "/login-session"
        assert payload["wantStorage"] is True
        return {
            "ok": False,
            "error": "第 4 步 aiAssert 失败",
            "storageState": STORAGE,
        }

    monkeypatch.setattr(pg, "_call_control", fake_control)
    runner = pg._LoginRunner(
        project_id=uuid.uuid4(),
        base_url="https://qa.example.com",
        proxy=None,
        plain_vars={},
        secret_vars={},
        model_env={},
        data_sources={},
        timeout_seconds=240,
    )
    save_path = tmp_path / "storage-out.json"
    case = SimpleNamespace(id=uuid.uuid4(), yaml_content="cases: []")

    ok, error = asyncio.run(
        runner(case=case, session_state=None, save_path=save_path)
    )

    assert ok is False
    assert error == "第 4 步 aiAssert 失败"
    assert json.loads(save_path.read_text(encoding="utf-8")) == STORAGE
