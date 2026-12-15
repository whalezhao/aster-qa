import asyncio
import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.environments import filter_environments_by_project
from app.api.tasks import _bind_task_environment


def test_task_binds_shared_code_and_name_snapshot():
    task = SimpleNamespace(environment_code=None, environment_name=None)
    envs = {
        1: SimpleNamespace(code="sit", name="sit环境"),
        2: SimpleNamespace(code="sit", name="SIT"),
    }
    asyncio.run(_bind_task_environment(task, envs))
    assert task.environment_code == "sit"
    assert task.environment_name == "sit环境"


def test_cross_system_code_mismatch_is_rejected():
    task = SimpleNamespace(environment_code=None, environment_name=None)
    envs = {
        1: SimpleNamespace(code="sit", name="sit"),
        2: SimpleNamespace(code="uat", name="uat"),
    }
    with pytest.raises(HTTPException):
        asyncio.run(_bind_task_environment(task, envs))


def _env(project_id, code: str) -> SimpleNamespace:
    return SimpleNamespace(project_id=project_id, code=code)


SYSTEM_A = uuid.uuid4()
SYSTEM_B = uuid.uuid4()


def test_team_environments_are_isolated_by_project():
    rows = [
        _env(SYSTEM_A, "default"),
        _env(SYSTEM_A, "p134115"),
        _env(SYSTEM_B, "default"),
        _env(SYSTEM_B, "uat"),
    ]
    visible = filter_environments_by_project(rows, SYSTEM_A)
    assert [env.code for env in visible] == ["default", "p134115"]
    # 环境按 project_id 归属，另一个系统的同名 code 不能串进来
    assert {env.project_id for env in visible} == {SYSTEM_A}
    assert filter_environments_by_project(rows, SYSTEM_B) == [rows[2], rows[3]]
    assert filter_environments_by_project(rows, uuid.uuid4()) == []


def test_team_environments_without_project_keep_team_wide_behavior():
    rows = [_env(SYSTEM_A, "default"), _env(SYSTEM_B, "uat")]
    assert filter_environments_by_project(rows, None) == rows
