import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

from app import retention

NOW = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def scalars(self):
        return iter(self.rows)


class _Session:
    """够用的假 session：select 返回全部 run，delete 只记录表名。"""

    def __init__(self, runs):
        self.runs = list(runs)
        self.deleted_tables = []
        self.commits = 0

    async def execute(self, stmt):
        if getattr(stmt, "is_delete", False):
            self.deleted_tables.append(stmt.table.name)
            return _Result([])
        return _Result(self.runs)

    async def commit(self):
        self.commits += 1


def _run(
    tmp_path,
    *,
    status="failed",
    failed=0,
    not_run=0,
    total: int | None = 1,
    passed_after_retry=0,
    debug=False,
    task_id=None,
    batch_id=None,
    created_hours_ago=0,
    with_dir=True,
):
    run_id = uuid.uuid4()
    work_dir = tmp_path / str(run_id)
    if with_dir:
        work_dir.mkdir()
    created = NOW - timedelta(hours=created_hours_ago)
    return SimpleNamespace(
        id=run_id,
        status=status,
        failed=failed,
        not_run=not_run,
        total=total,
        passed_after_retry=passed_after_retry,
        is_debug=debug,
        task_id=task_id,
        batch_id=batch_id,
        created_at=created,
        started_at=created,
        ended_at=created,
        work_dir=str(work_dir),
        report_html_path=None,
        report_purged_at=None,
    )


def _victims(runs, **overrides):
    options = {
        "keep_days": 30,
        "keep_per_task": 10,
        "debug_hours": 24,
        "succeeded_only_passed": True,
        "now": NOW,
    }
    options.update(overrides)
    ordered = sorted(runs, key=lambda run: run.created_at, reverse=True)
    return retention.select_victims(ordered, **options)


def _purge(tmp_path, runs):
    session = _Session(runs)
    stats = asyncio.run(
        retention.purge_once(
            session,
            tmp_path,
            keep_days=30,
            keep_per_task=10,
            debug_hours=24,
            succeeded_only_passed=True,
        )
    )
    return session, stats


def test_succeeded_runs_are_kept_forever(tmp_path):
    task_id = uuid.uuid4()
    runs = [
        _run(
            tmp_path,
            status="succeeded",
            failed=0,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=400 * 24 + index,
        )
        for index in range(15)
    ]
    assert _victims(runs) == []


def test_succeeded_with_failures_counts_as_unsuccessful(tmp_path):
    task_id = uuid.uuid4()
    old = [
        _run(
            tmp_path,
            status="succeeded",
            failed=2,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=11 - index,
        )
        for index in range(11)
    ]
    new = [
        _run(
            tmp_path,
            status="succeeded",
            failed=0,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=index,
        )
        for index in range(3)
    ]
    victims = _victims(old + new)
    # 成功但 failed>0 的 11 个批次只留最新 10 个，old[0] 是最老的一批
    assert {run.id for run, _ in victims} == {old[0].id}


def test_success_predicate_edges(tmp_path):
    assert retention.is_kept_forever(_run(tmp_path, status="succeeded"))
    # 重试后通过不算失败：failed 列仍为 0，永久保留
    assert retention.is_kept_forever(
        _run(tmp_path, status="succeeded", passed_after_retry=1)
    )
    assert not retention.is_kept_forever(
        _run(tmp_path, status="succeeded", not_run=1)
    )
    assert not retention.is_kept_forever(_run(tmp_path, status="succeeded", total=0))
    # total 为空的老数据按 coalesce(total, 0) 处理，不算永久保留
    assert not retention.is_kept_forever(_run(tmp_path, status="succeeded", total=None))


def test_selection_orders_by_started_at_not_input_order(tmp_path):
    task_id = uuid.uuid4()
    batches = [uuid.uuid4() for _ in range(11)]
    runs = [
        _run(tmp_path, task_id=task_id, batch_id=batch, created_hours_ago=index)
        for index, batch in enumerate(batches)
    ]
    # 把最新创建的一条改成最晚开始，它和它之后的老批次顺序应重排
    runs[0].started_at = NOW
    runs[0].created_at = NOW + timedelta(hours=5)
    victims = retention.select_victims(
        list(reversed(runs)),
        keep_days=30,
        keep_per_task=10,
        debug_hours=24,
        now=NOW,
    )
    assert {run.id for run, _ in victims} == {runs[-1].id}


def test_failed_runs_keep_latest_ten_batches(tmp_path):
    task_id = uuid.uuid4()
    runs = [
        _run(
            tmp_path,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=index,
        )
        for index in range(12)
    ]
    victims = _victims(runs)
    # created_hours_ago 越小越新：index 0..9 留下，10、11 超限
    assert {run.id for run, _ in victims} == {runs[10].id, runs[11].id}


def test_shards_of_a_batch_are_deleted_together(tmp_path):
    task_id = uuid.uuid4()
    old_batch = uuid.uuid4()
    fresh = [
        _run(
            tmp_path,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=index,
        )
        for index in range(10)
    ]
    shards = [
        _run(
            tmp_path,
            task_id=task_id,
            batch_id=old_batch,
            created_hours_ago=20 + index,
        )
        for index in range(3)
    ]
    victims = _victims(fresh + shards)
    assert {run.id for run, _ in victims} == {run.id for run in shards}


def test_untasked_runs_follow_age_except_successful_ones(tmp_path):
    old_success = _run(
        tmp_path, status="succeeded", failed=0, created_hours_ago=400 * 24
    )
    old_failed = _run(tmp_path, status="failed", created_hours_ago=31 * 24)
    old_cancelled = _run(tmp_path, status="cancelled", created_hours_ago=31 * 24)
    fresh_failed = _run(tmp_path, status="failed", created_hours_ago=29 * 24)
    victims = _victims([old_success, old_failed, old_cancelled, fresh_failed])
    assert {run.id for run, _ in victims} == {old_failed.id, old_cancelled.id}


def test_debug_runs_expire_after_24_hours(tmp_path):
    fresh_debug = _run(tmp_path, status="succeeded", failed=0, debug=True, created_hours_ago=1)
    old_debug = _run(tmp_path, status="succeeded", failed=0, debug=True, created_hours_ago=30)
    victims = _victims([fresh_debug, old_debug])
    assert {run.id for run, _ in victims} == {old_debug.id}


def test_purge_deletes_record_and_artifact_together(tmp_path):
    task_id = uuid.uuid4()
    runs = [
        _run(
            tmp_path,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=index,
        )
        for index in range(11)
    ]
    oldest = runs[10]
    session, stats = _purge(tmp_path, runs)

    assert stats.matched == 1
    assert stats.runs_deleted == 1
    assert stats.dirs_deleted == 1
    assert stats.deleted_run_ids == [oldest.id]
    assert "runs" in session.deleted_tables
    assert session.commits == 1
    assert not Path(oldest.work_dir).exists()
    assert Path(runs[0].work_dir).exists()


def test_purge_deletes_row_when_artifact_dir_is_gone(tmp_path):
    task_id = uuid.uuid4()
    runs = [
        _run(
            tmp_path,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=index,
            with_dir=index != 10,
        )
        for index in range(11)
    ]
    oldest = runs[10]
    _, stats = _purge(tmp_path, runs)

    assert stats.dirs_missing == 1
    assert stats.runs_deleted == 1
    assert stats.deleted_run_ids == [oldest.id]


def test_batch_report_moves_to_surviving_run(tmp_path):
    task_id = uuid.uuid4()
    old_batch = uuid.uuid4()
    kept = [
        _run(
            tmp_path,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=index,
        )
        for index in range(10)
    ]
    failed_shard = _run(
        tmp_path, task_id=task_id, batch_id=old_batch, created_hours_ago=20
    )
    succeeded_shard = _run(
        tmp_path,
        status="succeeded",
        failed=0,
        task_id=task_id,
        batch_id=old_batch,
        created_hours_ago=21,
    )
    report_dir = Path(failed_shard.work_dir) / "batch-report" / "markdown"
    report_dir.mkdir(parents=True)
    (report_dir / "report.json").write_text("{}", encoding="utf-8")

    _, stats = _purge(tmp_path, kept + [failed_shard, succeeded_shard])

    assert stats.deleted_run_ids == [failed_shard.id]
    assert not Path(failed_shard.work_dir).exists()
    moved = Path(succeeded_shard.work_dir) / "batch-report" / "markdown" / "report.json"
    assert moved.read_text(encoding="utf-8") == "{}"


def test_purge_skips_victim_when_batch_report_has_nowhere_to_go(tmp_path):
    task_id = uuid.uuid4()
    old_batch = uuid.uuid4()
    kept = [
        _run(
            tmp_path,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=index,
        )
        for index in range(10)
    ]
    failed_shard = _run(
        tmp_path, task_id=task_id, batch_id=old_batch, created_hours_ago=20
    )
    # 存活的同批 run 目录已经不在了，聚合报告无处安放 -> 这轮跳过，不能删记录
    succeeded_shard = _run(
        tmp_path,
        status="succeeded",
        failed=0,
        task_id=task_id,
        batch_id=old_batch,
        created_hours_ago=21,
        with_dir=False,
    )
    report_dir = Path(failed_shard.work_dir) / "batch-report"
    report_dir.mkdir()

    _, stats = _purge(tmp_path, kept + [failed_shard, succeeded_shard])

    assert stats.deleted_run_ids == []
    assert stats.skipped and "聚合报告" in stats.skipped[0]
    assert Path(failed_shard.work_dir).exists()


def test_skipped_victim_keeps_its_batch_alive(tmp_path):
    task_id = uuid.uuid4()
    old_batch = uuid.uuid4()
    kept = [
        _run(
            tmp_path,
            task_id=task_id,
            batch_id=uuid.uuid4(),
            created_hours_ago=index,
        )
        for index in range(10)
    ]
    mover = _run(tmp_path, task_id=task_id, batch_id=old_batch, created_hours_ago=20)
    gone = _run(
        tmp_path,
        task_id=task_id,
        batch_id=old_batch,
        created_hours_ago=21,
        with_dir=False,
    )
    (Path(mover.work_dir) / "batch-report").mkdir()

    session, stats = _purge(tmp_path, kept + [mover, gone])

    # 两个都是待删 run，但聚合报告无处迁移导致 mover 被跳过；批次因此不能删
    assert stats.skipped
    assert len(stats.deleted_run_ids) == 1
    assert "run_batches" not in session.deleted_tables


def test_retention_report_summarizes_preview(tmp_path):
    task_id = uuid.uuid4()
    runs = [
        _run(tmp_path, task_id=task_id, batch_id=uuid.uuid4(), created_hours_ago=index)
        for index in range(12)
    ]
    runs.append(_run(tmp_path, created_hours_ago=40 * 24))

    report = retention.retention_report(
        runs, keep_days=30, keep_per_task=10, debug_hours=24
    )

    assert (report.scanned, report.victims, report.untasked) == (13, 3, 1)
    text = "\n".join(report.lines())
    assert "预计删除 3" in text
    assert "246 基线" in text


def test_report_states_keep_third_state_visible_until_backfilled(tmp_path):
    existing = tmp_path / "report" / "index.html"
    existing.parent.mkdir()
    existing.write_text("report", encoding="utf-8")
    resolve = Path

    ok = _run(tmp_path)
    ok.report_html_path = str(existing)
    never = _run(tmp_path)
    missing = _run(tmp_path)
    missing.report_html_path = str(tmp_path / "gone" / "index.html")
    purged = _run(tmp_path)
    purged.report_html_path = str(tmp_path / "gone2" / "index.html")
    purged.report_purged_at = NOW

    counts = retention.report_state_counts([ok, never, missing, purged], resolve)
    assert counts == {
        retention.REPORT_OK: 1,
        retention.REPORT_NEVER: 1,
        retention.REPORT_PURGED: 1,
        retention.REPORT_MISSING: 1,
    }

    # 回填后第三态归零：这正是 --verify 的通过条件
    missing.report_purged_at = NOW
    counts = retention.report_state_counts([ok, never, missing, purged], resolve)
    assert counts[retention.REPORT_MISSING] == 0


def test_backfill_verify_exit_code_tracks_third_state(tmp_path, monkeypatch):
    import importlib.util

    script = (
        Path(__file__).resolve().parent.parent / "scripts" / "backfill_report_purged.py"
    )
    spec = importlib.util.spec_from_file_location("backfill_report_purged", script)
    backfill = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(backfill)

    missing = _run(tmp_path)
    missing.report_html_path = str(tmp_path / "gone" / "index.html")
    purged = _run(tmp_path)
    purged.report_html_path = str(tmp_path / "gone2" / "index.html")
    purged.report_purged_at = NOW
    runs = [missing, purged]

    class _Ctx:
        async def __aenter__(self):
            return _Session(runs)

        async def __aexit__(self, *args):
            return False

    monkeypatch.setattr(backfill, "SessionLocal", lambda: _Ctx())
    monkeypatch.setattr(backfill, "_resolve_data_path", Path)

    assert asyncio.run(backfill.verify()) == 1
    missing.report_purged_at = NOW
    assert asyncio.run(backfill.verify()) == 0
