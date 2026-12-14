"""历史执行记录的报告清理标记对账。

旧保留策略只删产物、不删记录，留下「记录在、报告文件没了」的历史数据。
新策略让记录与产物同生命周期；这个脚本给历史孤儿补 `report_purged_at`，
并提供可复跑的第三态校验。

    # 预演：扫描并汇总，不写库
    uv run python scripts/backfill_report_purged.py
    # 分批写入（--limit 每次最多标记多少条，可重复执行直到命中数为 0）
    uv run python scripts/backfill_report_purged.py --apply --limit 500
    # 对账：存在「有报告路径、文件缺失、未标记」的第三态时退出码非 0
    uv run python scripts/backfill_report_purged.py --verify

「本来就没有报告」（report_html_path 为空）不算问题；只有路径还在、文件不在、
又没标记的才是第三态。时间戳统一用脚本运行时间 —— 旧策略的删除时刻已不可考，
用 run 结束时间会被误读成「结束时报告就没了」。
"""

import argparse
import asyncio
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select

from app.api.runs import _resolve_data_path
from app.config import get_settings
from app.db import SessionLocal, engine
from app.models import Run
from app.retention import (
    REPORT_MISSING,
    REPORT_NEVER,
    REPORT_OK,
    REPORT_PURGED,
    TERMINAL,
    classify_report,
    report_state_counts,
    retention_report,
)

LABELS = {
    REPORT_OK: "报告文件存在",
    REPORT_NEVER: "本来就没有报告",
    REPORT_PURGED: "已标记清理",
    REPORT_MISSING: "第三态（文件缺失且未标记）",
}


async def load_runs(db) -> list[Run]:
    stmt = (
        select(Run)
        .where(Run.is_debug.is_(False), Run.status.in_(TERMINAL))
        .order_by(Run.created_at.desc())
    )
    return list((await db.execute(stmt)).scalars())


def _print_summary(runs: list[Run], counts: dict[str, int]) -> None:
    print(f"扫描 {len(runs)} 条非试跑终态记录：")
    for state in (REPORT_OK, REPORT_NEVER, REPORT_PURGED, REPORT_MISSING):
        print(f"  {LABELS[state]:<22} {counts[state]}")
    missing = [run for run in runs if classify_report(run, _resolve_data_path) == REPORT_MISSING]
    if missing:
        by_task = Counter(str(run.task_id) if run.task_id else "（无任务）" for run in missing)
        print("第三态按任务分组前 10：")
        for task_key, count in by_task.most_common(10):
            print(f"  {task_key:<38} {count}")
        print("示例 run：" + "、".join(str(run.id) for run in missing[:5]))


async def preview() -> None:
    async with SessionLocal() as db:
        runs = await load_runs(db)
    counts = report_state_counts(runs, _resolve_data_path)
    _print_summary(runs, counts)
    settings = get_settings()
    report = retention_report(
        runs,
        keep_days=settings.artifact_retention_days,
        keep_per_task=settings.artifact_keep_per_task,
        debug_hours=settings.artifact_debug_retention_hours,
        succeeded_only_passed=settings.artifact_keep_succeeded_only_passed,
    )
    print()
    for line in report.lines():
        print(line)
    print("\n（预演模式。加 --apply 才会写入 report_purged_at）")


async def apply(limit: int | None) -> None:
    now = datetime.now(UTC)
    async with SessionLocal() as db:
        runs = await load_runs(db)
        missing = [
            run for run in runs if classify_report(run, _resolve_data_path) == REPORT_MISSING
        ]
        batch = missing if limit is None else missing[:limit]
        for run in batch:
            run.report_purged_at = now
        await db.commit()
    counts = report_state_counts(runs, _resolve_data_path)
    _print_summary(runs, counts)
    print(f"\n本次标记 {len(batch)} 条，时间戳 {now.isoformat()}；剩余第三态 {len(missing) - len(batch)} 条")


async def verify() -> int:
    async with SessionLocal() as db:
        runs = await load_runs(db)
    counts = report_state_counts(runs, _resolve_data_path)
    _print_summary(runs, counts)
    if counts[REPORT_MISSING]:
        print("\n对账失败：存在报告文件缺失且未标记的第三态。")
        return 1
    print("\n对账通过：每条记录都有报告文件、本来就没有报告，或已标记为已清理。")
    return 0


async def main() -> int:
    parser = argparse.ArgumentParser(description="历史报告清理标记回填与对账")
    parser.add_argument("--apply", action="store_true", help="写入 report_purged_at")
    parser.add_argument("--verify", action="store_true", help="只对账；存在第三态时退出码 1")
    parser.add_argument("--limit", type=int, default=None, help="本次最多标记多少条")
    args = parser.parse_args()
    if args.apply and args.verify:
        parser.error("--apply 与 --verify 不能同时使用")

    if args.verify:
        return await verify()
    if args.apply:
        await apply(args.limit)
        return 0
    await preview()
    return 0


async def _run() -> int:
    try:
        return await main()
    finally:
        await engine.dispose()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_run()))
