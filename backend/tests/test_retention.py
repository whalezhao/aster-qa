import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from app import retention


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def scalars(self):
        return iter(self.rows)


class _Session:
    def __init__(self, runs):
        self.runs = runs

    async def execute(self, _stmt):
        return _Result(self.runs)


def _run(tmp_path, *, debug, ended_hours_ago=0, task_id=None):
    work_dir = tmp_path / str(uuid.uuid4())
    work_dir.mkdir()
    ended = datetime.now(UTC) - timedelta(hours=ended_hours_ago)
    return SimpleNamespace(
        is_debug=debug,
        work_dir=str(work_dir),
        task_id=task_id,
        batch_id=None,
        started_at=ended,
        ended_at=ended,
        created_at=ended,
        status="succeeded",
    )


def test_debug_runs_expire_faster_than_normal(tmp_path):
    fresh_debug = _run(tmp_path, debug=True, ended_hours_ago=1)
    old_debug = _run(tmp_path, debug=True, ended_hours_ago=30)
    old_normal = _run(tmp_path, debug=False, ended_hours_ago=30, task_id=uuid.uuid4())

    victims = asyncio.run(
        retention.collect_artifacts(
            _Session([fresh_debug, old_debug, old_normal]),
            tmp_path,
            keep_days=30,
            keep_per_task=5,
            debug_hours=24,
        )
    )
    paths = {str(path) for path, _ in victims}
    assert str(old_debug.work_dir) in paths
    assert str(fresh_debug.work_dir) not in paths
    # 正式执行按天保留，30 小时内不删
    assert str(old_normal.work_dir) not in paths