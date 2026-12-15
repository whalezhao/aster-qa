import asyncio
import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.environments import team_environments_query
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


TEAM = uuid.uuid4()
SYSTEM_A = uuid.uuid4()
SYSTEM_B = uuid.uuid4()


def _compiled(stmt) -> tuple[str, set]:
    compiled = stmt.compile()
    return str(compiled), set(compiled.params.values())


def test_team_environments_are_isolated_by_project():
    sql, params = _compiled(team_environments_query(TEAM, SYSTEM_A))
    # 过滤条件进 SQL：只取该系统的环境，另一个系统（哪怕 code 同名）取不到
    assert "project_environments.project_id = " in sql
    assert SYSTEM_A in params
    assert SYSTEM_B not in params


def test_team_environments_without_project_returns_all_systems():
    sql, params = _compiled(team_environments_query(TEAM))
    # 不传系统时保持原行为：团队下所有系统的环境都返回
    assert "project_environments.project_id = " not in sql
    assert params == {TEAM}
