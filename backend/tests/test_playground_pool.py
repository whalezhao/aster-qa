import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.playground import (
    _attach_staged_files,
    _find_reusable_session,
    _pool_members,
    _session_id,
    _session_target,
    _substitute,
)
from app.config import get_settings


def _use_pool(monkeypatch, value: str) -> None:
    monkeypatch.setenv("PLAYGROUND_POOL", value)
    get_settings.cache_clear()


def test_pool_members_parse_control_and_ui_base(monkeypatch) -> None:
    _use_pool(monkeypatch, "5801:5900,5811:5910")
    try:
        assert _pool_members() == [(5801, 5900), (5811, 5910)]
    finally:
        get_settings.cache_clear()


def test_session_id_is_bound_to_the_user(monkeypatch) -> None:
    _use_pool(monkeypatch, "5801:5900,5811:5910")
    try:
        user = SimpleNamespace(id=uuid.uuid4())
        other = SimpleNamespace(id=uuid.uuid4())
        signed = _session_id(user.id, 1, "abc")
        assert _session_target(signed, user) == (5811, "abc")
        with pytest.raises(HTTPException):
            _session_target(signed, other)
        with pytest.raises(HTTPException):
            # 篡改签名/下标都要拒绝
            _session_target("0:abc:deadbeef", user)
        with pytest.raises(HTTPException):
            _session_target("2:abc:" + signed.rsplit(":", 1)[-1], user)
    finally:
        get_settings.cache_clear()


def test_substitute_plain_and_secret_variables() -> None:
    out = _substitute(
        "${BASE_URL}/login?u=${{USER}}&x=${MISSING}",
        {"BASE_URL": "http://x", "USER": "qa"},
    )
    assert out == "http://x/login?u=qa&x=${MISSING}"


def test_find_reusable_session_matches_owner_and_context() -> None:
    user = SimpleNamespace(id=uuid.uuid4())
    slot = {
        "slot": 0,
        "id": "abc",
        "token": "t",
        "owner": str(user.id),
        "context": "case-1",
        "status": "ready",
    }
    states = [(0, 5801, [slot])]
    assert _find_reusable_session(states, user.id, "case-1") == (0, 5801, slot)
    assert _find_reusable_session(states, user.id, "case-2") is None
    assert _find_reusable_session(states, uuid.uuid4(), "case-1") is None


def test_find_reusable_session_requires_same_environment_url_and_cache_dir() -> None:
    user = SimpleNamespace(id=uuid.uuid4())
    env_id = uuid.uuid4()
    other_env = uuid.uuid4()
    slot = {
        "slot": 0,
        "id": "abc",
        "token": "t",
        "owner": str(user.id),
        "context": "case-1",
        "environment_id": str(env_id),
        "base_url": "https://a.example.test",
        "cache_dir": "/cache/project/env-a",
        "status": "ready",
    }
    states = [(0, 5801, [slot])]
    assert _find_reusable_session(
        states,
        user.id,
        "case-1",
        environment_id=env_id,
        base_url="https://a.example.test",
        cache_dir="/cache/project/env-a",
    ) == (0, 5801, slot)
    # 换环境、换调试 URL 或换缓存目录都必须重建会话
    assert _find_reusable_session(
        states,
        user.id,
        "case-1",
        environment_id=other_env,
        base_url="https://a.example.test",
        cache_dir="/cache/project/env-a",
    ) is None
    assert _find_reusable_session(
        states,
        user.id,
        "case-1",
        environment_id=env_id,
        base_url="https://b.example.test",
        cache_dir="/cache/project/env-a",
    ) is None
    assert _find_reusable_session(
        states,
        user.id,
        "case-1",
        environment_id=env_id,
        base_url="https://a.example.test",
        cache_dir="/cache/project/env-b",
    ) is None
    assert _find_reusable_session(
        states,
        user.id,
        "case-1",
        environment_id=env_id,
        base_url="https://a.example.test",
        cache_dir="/cache/project/env-a",
    ) == (0, 5801, slot)


def test_upload_items_use_staged_paths() -> None:
    items = [
        {"node": "upload", "type": "upload", "prompt": "上传", "file": "A"}
    ]
    mapped = _attach_staged_files(items, {"A": "/tmp/a.txt"})
    assert mapped[0]["type"] == "aiAct"
    assert mapped[0]["params"]["fileChooserAccept"] == ["/tmp/a.txt"]
    missing = _attach_staged_files(items, {})
    assert missing[0]["type"] == "skip"