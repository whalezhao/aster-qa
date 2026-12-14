"""清理执行记录、产物与残留记录。

每次执行会在 runner/.runs/<run_id>/ 下留一份完整产物（截图内联的 HTML 报告有几 MB）。
记录与产物同生命周期：超期时数据库行和目录一起删。成功记录永久保留，
非成功终态每个任务只留最近 N 个批次（同后台协程的保留策略）。

    # 预演，只列出会删什么
    uv run python scripts/cleanup_runs.py --days 30 --keep-per-task 10
    # 真删（记录 + 产物）
    uv run python scripts/cleanup_runs.py --days 30 --keep-per-task 10 --apply
    # 清掉没有任务归属的残留执行记录（数据库行 + 产物）
    uv run python scripts/cleanup_runs.py --orphans
"""

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import delete, select

from app import retention
from app.config import get_settings
from app.db import SessionLocal, engine
from app.models import AiCheck, Run, RunBatch
from app.runner.staging import purge_run_artifacts


async def collect(
    keep_days: int, keep_per_task: int
) -> tuple[list[Run], list[tuple[Run, str]]]:
    """复用执行进程里的同一套保留策略，避免脚本和后台清理各写一份。"""
    settings = get_settings()
    async with SessionLocal() as db:
        runs = list(
            (await db.execute(select(Run).order_by(Run.started_at.desc()))).scalars()
        )
        victims = retention.select_victims(
            runs,
            keep_days=keep_days,
            keep_per_task=keep_per_task,
            debug_hours=settings.artifact_debug_retention_hours,
            succeeded_only_passed=settings.artifact_keep_succeeded_only_passed,
        )
        return runs, victims


async def purge_orphans(apply: bool) -> None:
    """删掉没有任务归属的残留执行记录（runs + 批次 + AI 结论 + 产物）。

    正常流程不会产生这种记录 —— 删任务时会连带删执行记录。历史遗留来自更早的
    「删任务只把 runs.task_id 置空」，记录就一直挂在执行记录页里。
    """
    async with SessionLocal() as db:
        runs = list(
            (await db.execute(select(Run).where(Run.task_id.is_(None)))).scalars()
        )
        batch_ids = list(
            (await db.execute(select(RunBatch.id).where(RunBatch.task_id.is_(None)))).scalars()
        )
        print(f"无任务的执行记录：{len(runs)} 个 run，{len(batch_ids)} 个批次")
        if not apply:
            print("\n（预演模式。加 --apply 才会真正删除）")
            return

        dirs = [r.work_dir for r in runs if r.work_dir]
        midscene_ids = [r.midscene_run_id for r in runs if r.midscene_run_id]
        if runs:
            await db.execute(delete(Run).where(Run.id.in_([r.id for r in runs])))
        if batch_ids:
            await db.execute(
                delete(AiCheck).where(
                    AiCheck.entity_type == "batch", AiCheck.entity_id.in_(batch_ids)
                )
            )
            await db.execute(delete(RunBatch).where(RunBatch.id.in_(batch_ids)))
        await db.commit()

    purge_run_artifacts(
        runner_root=get_settings().runner_path,
        work_dirs=dirs,
        midscene_run_ids=midscene_ids,
    )
    print(f"已删除 {len(runs)} 个 run、{len(batch_ids)} 个批次，产物目录已清理")


async def main() -> None:
    parser = argparse.ArgumentParser(description="清理 midscene 执行产物")
    parser.add_argument("--days", type=int, default=30, help="保留最近多少天（无任务的 run）")
    parser.add_argument(
        "--keep-per-task", type=int, default=10, help="每个任务保留最近几个非成功批次"
    )
    parser.add_argument("--orphans", action="store_true", help="只清理无任务归属的残留记录")
    parser.add_argument("--apply", action="store_true", help="真正删除；不加则只预演")
    args = parser.parse_args()

    if args.orphans:
        await purge_orphans(args.apply)
        await engine.dispose()
        return

    runs, victims = await collect(args.days, args.keep_per_task)
    settings = get_settings()
    report = retention.retention_report(
        runs,
        keep_days=args.days,
        keep_per_task=args.keep_per_task,
        debug_hours=settings.artifact_debug_retention_hours,
        succeeded_only_passed=settings.artifact_keep_succeeded_only_passed,
    )
    for line in report.lines():
        print(line)

    total_bytes = 0
    for run, reason in victims:
        work_dir = retention._work_dir(run, settings.runner_path)
        if work_dir is not None:
            total_bytes += sum(
                f.stat().st_size for f in work_dir.rglob("*") if f.is_file()
            )
    print(
        f"\n待清理明细 {len(victims)} 条（最多列 50 条），"
        f"约 {total_bytes / 1024 / 1024:.1f} MB 产物"
    )
    for run, reason in victims[:50]:
        print(f"  {run.id}  {run.status:<10}  <- {reason}")

    if not args.apply:
        print("\n（预演模式。加 --apply 才会真正删除记录与产物）")
    else:
        async with SessionLocal() as db:
            stats = await retention.purge_once(
                db,
                settings.runner_path,
                keep_days=args.days,
                keep_per_task=args.keep_per_task,
                debug_hours=settings.artifact_debug_retention_hours,
                succeeded_only_passed=settings.artifact_keep_succeeded_only_passed,
            )
        print(f"\n{stats.log_line()}")

    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
