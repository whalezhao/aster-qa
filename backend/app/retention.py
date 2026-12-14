"""执行记录与产物的定期清理。

每次执行都在 runner/.runs/<run_id>/ 留一份完整产物（截图内联的报告几 MB）。
报告与执行记录同生命周期：记录还在，报告必须还在；记录删掉，报告一起删。
API 进程里的常驻协程启动先清一次，之后每 24 小时一次。

保留策略（默认值可在 .env 覆盖）：
- 成功（succeeded 且 failed=0 且 not_run=0 且 total>0）永久保留；
- 其他终态每个任务只保留最近 N 个批次（同一批次的分片算一次，按 started_at 倒序），
  超出时数据库记录与产物目录一起删；
- 没有任务归属的非成功 run 只保留最近 N 天；
- 试跑只保留 24 小时。

`total` 为空的历史数据（老版本没写 summary）按 `coalesce(total, 0) > 0` 不成立处理，
落入「保留 N 个」的桶，不回填 `total`。

删记录会让超出保留期的历史统计从 stats 里消失 —— 这是既定口径：统计全走 SQL，
记录不在了就不该继续出现在统计里。
"""

from __future__ import annotations

import asyncio
import logging
import shutil
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .db import SessionLocal
from .models import AiCheck, Run, RunBatch

log = logging.getLogger("retention")

TERMINAL = ("succeeded", "failed", "cancelled", "timed_out", "blocked", "skipped")
SUCCEEDED = "succeeded"
BATCH_REPORT_DIR = "batch-report"
INTERVAL_SECONDS = 24 * 3600

# 报告状态对账：一条 run 必须落在前三种之一，missing 是不允许的第三态
REPORT_OK = "ok"
REPORT_NEVER = "never"
REPORT_PURGED = "purged"
REPORT_MISSING = "missing"


def is_kept_forever(run: Run, succeeded_only_passed: bool = True) -> bool:
    """成功 = 永久保留。

    成功谓词（以列为准，不重算）：`status == succeeded` 且 `failed == 0` 且
    `not_run == 0` 且 `total > 0`。`status=succeeded` 只说明执行跑完了，跑到一半
    有失败/未跑用例的同样归入「非成功」，按数量保留；`total` 为空的老数据也归入
    非成功桶，不回填。重试后通过的用例在 case 维度记为 success，不计入 `failed`，
    所以 `passed_after_retry > 0` 且 `failed == 0` 的 run 仍永久保留；若上游把
    重试失败也计入 `failed`，则该 run 按列值不永久保留。

    `succeeded_only_passed=False` 时退回字面 `status == succeeded`（旧口径开关）。
    试跑不算：它是临时会话，24 小时后连记录一起清掉。
    """
    if run.is_debug or run.status != SUCCEEDED:
        return False
    if not succeeded_only_passed:
        return True
    return (
        (run.failed or 0) == 0
        and (run.not_run or 0) == 0
        and (run.total or 0) > 0
    )


def select_victims(
    runs: list[Run],
    *,
    keep_days: int,
    keep_per_task: int,
    debug_hours: int,
    succeeded_only_passed: bool = True,
    now: datetime | None = None,
) -> list[tuple[Run, str]]:
    """按保留策略挑出要整条删除（记录 + 产物）的 run。

    内部按 `started_at`（缺失时退回 created_at）新到旧排序；同一批次的分片
    共享一次判定，保证同批要么全留、要么全删。
    """
    now = now or datetime.now(UTC)
    cutoff = now - timedelta(days=keep_days)
    debug_cutoff = now - timedelta(hours=debug_hours)
    kept_batches: dict[str, set[str]] = {}
    legacy_counts: dict[str, int] = {}
    victims: list[tuple[Run, str]] = []
    epoch = datetime.min.replace(tzinfo=UTC)
    ordered = sorted(
        runs, key=lambda item: item.started_at or item.created_at or epoch, reverse=True
    )

    for run in ordered:
        if run.status not in TERMINAL:
            continue

        if run.is_debug:
            ended = run.ended_at or run.started_at or run.created_at
            if ended is not None and ended < debug_cutoff:
                victims.append((run, f"试跑超过 {debug_hours} 小时"))
            continue

        if is_kept_forever(run, succeeded_only_passed):
            continue

        if run.task_id is not None:
            key = str(run.task_id)
            if run.batch_id is not None:
                # 分片后一个批次会有多个 run；按「批次」计数，同批要么全留要么全删，
                # 避免把同一批的后续分片当成超限产物删掉，导致聚合报告缺块。
                batch_key = str(run.batch_id)
                seen = kept_batches.setdefault(key, set())
                seen.add(batch_key)
                if len(seen) > keep_per_task:
                    victims.append(
                        (
                            run,
                            f"超出任务保留批次数（每任务保留最近 {keep_per_task} 个非成功批次）",
                        )
                    )
                continue

            # 老数据可能没有 batch，仍按 run 计数
            legacy_counts[key] = legacy_counts.get(key, 0) + 1
            if legacy_counts[key] > keep_per_task:
                victims.append(
                    (
                        run,
                        f"超出任务保留条数（每任务保留最近 {keep_per_task} 次非成功执行）",
                    )
                )
            continue

        # 无任务归属：只按天清理，且成功记录已在上面跳过
        started = run.started_at or run.created_at
        if started is not None and started < cutoff:
            victims.append((run, f"无任务归属且早于 {keep_days} 天"))

    return victims


# 246 上按最终成功谓词实测的基线，dry-run 用它做回归比对（换库时只作参考）
BASELINE_246 = {
    "scanned": 993,
    "permanent": 87,
    "victims": 353,
    "untasked": 7,
    "total_null": 50,
    "retried": 5,
}


@dataclass
class RetentionReport:
    scanned: int
    permanent: int
    victims: int
    untasked: int
    total_null: int
    retried: int
    by_task: list[tuple[str, int]]

    def lines(self) -> list[str]:
        text = [
            (
                f"扫描 {self.scanned} 条非试跑终态记录：预计永久保留 {self.permanent}，"
                f"预计删除 {self.victims}（其中无任务归属 {self.untasked}）"
            )
        ]
        if self.by_task:
            text.append("预计删除按任务 Top10：")
            text.extend(f"  {task:<38} {count}" for task, count in self.by_task)
        else:
            text.append("预计删除按任务 Top10：（无）")
        text.append(
            f"计数列参考：total 为空 {self.total_null} 条，"
            f"passed_after_retry>0 {self.retried} 条"
        )

        base = BASELINE_246
        if self.scanned != base["scanned"]:
            text.append(
                "246 基线（仅参考，当前数据集条数不同，不可直接比对）："
                f"扫描 {base['scanned']}、永久保留 {base['permanent']}、"
                f"预计删除 {base['victims']}、无任务 {base['untasked']}、"
                f"total 为空 {base['total_null']}、重试恢复 {base['retried']}"
            )
            return text

        diffs = [
            f"{label} {actual}（基线 {expected}）"
            for label, actual, expected in (
                ("永久保留", self.permanent, base["permanent"]),
                ("预计删除", self.victims, base["victims"]),
                ("无任务归属", self.untasked, base["untasked"]),
                ("total 为空", self.total_null, base["total_null"]),
                ("重试恢复", self.retried, base["retried"]),
            )
            if actual != expected
        ]
        if diffs:
            text.append("与 246 基线不一致：" + "；".join(diffs))
            text.append(
                "请核对：成功谓词是否用 coalesce 处理空值、批次归属/分片是否变化、"
                "无任务归属的 30 天窗口、是否混入试跑或非终态记录。"
            )
        else:
            text.append("与 246 基线一致。")
        return text


def retention_report(
    runs: list[Run],
    *,
    keep_days: int,
    keep_per_task: int,
    debug_hours: int,
    succeeded_only_passed: bool = True,
) -> RetentionReport:
    """给清理脚本的 dry-run 用：按当前口径统计「留多少、删多少」。"""
    scoped = [run for run in runs if not run.is_debug and run.status in TERMINAL]
    victims = select_victims(
        scoped,
        keep_days=keep_days,
        keep_per_task=keep_per_task,
        debug_hours=debug_hours,
        succeeded_only_passed=succeeded_only_passed,
    )
    counts: dict[str, int] = {}
    for run, _ in victims:
        if run.task_id is not None:
            key = str(run.task_id)
            counts[key] = counts.get(key, 0) + 1
    return RetentionReport(
        scanned=len(scoped),
        permanent=sum(1 for run in scoped if is_kept_forever(run, succeeded_only_passed)),
        victims=len(victims),
        untasked=sum(1 for run, _ in victims if run.task_id is None),
        total_null=sum(1 for run in scoped if run.total is None),
        retried=sum(1 for run in scoped if (run.passed_after_retry or 0) > 0),
        by_task=sorted(counts.items(), key=lambda item: item[1], reverse=True)[:10],
    )


def classify_report(run: Run, resolve) -> str:
    """判断一条 run 的报告状态。resolve 把数据库里的路径落到当前文件系统。"""
    if run.report_purged_at is not None:
        return REPORT_PURGED
    if not run.report_html_path:
        return REPORT_NEVER
    path = resolve(run.report_html_path)
    return REPORT_OK if path is not None and path.exists() else REPORT_MISSING


def report_state_counts(runs: list[Run], resolve) -> dict[str, int]:
    counts = {REPORT_OK: 0, REPORT_NEVER: 0, REPORT_PURGED: 0, REPORT_MISSING: 0}
    for run in runs:
        counts[classify_report(run, resolve)] += 1
    return counts


def _work_dir(run: Run, runner_root: Path) -> Path | None:
    """把 work_dir 落到当前文件系统；不存在或逃出 runner 根目录时返回 None。"""
    raw = run.work_dir
    if not raw:
        return None
    path = Path(raw)
    if not path.exists() and "/runner/" in raw:
        # 历史数据存的是宿主机绝对路径，切到容器后按 RUNNER_DIR 重新拼
        candidate = runner_root / raw.split("/runner/", 1)[1]
        if candidate.exists():
            path = candidate
    if not path.exists():
        return None
    root = runner_root.resolve()
    resolved = path.resolve()
    if resolved == root or not resolved.is_relative_to(root):
        return None
    return resolved


def _protect_batch_report(
    work_dir: Path, siblings: list[Run], runner_root: Path
) -> str | None:
    """删 run 目录前保住同批次的聚合报告。

    聚合报告落在批次里某一个 run 的 work_dir/batch-report 下，由 batches.py 按
    「批次内新到旧找第一个存在的」定位。若同批次还有存活 run，就把这份报告移到
    存活 run 的目录里再删；没有可落脚的存活目录时本轮跳过，下一轮再试。
    返回 None 表示可以安全删目录，否则返回跳过原因。
    """
    report_dir = work_dir / BATCH_REPORT_DIR
    if not report_dir.is_dir():
        return None

    targets: list[Path] = []
    for sibling in siblings:
        sibling_dir = _work_dir(sibling, runner_root)
        if sibling_dir is None:
            continue
        if (sibling_dir / BATCH_REPORT_DIR).is_dir():
            # 同批次已经有存活副本，直接删来源目录不会丢报告
            return None
        targets.append(sibling_dir)

    if not targets:
        return "同批次没有可迁移聚合报告的存活 run 目录"
    try:
        shutil.move(str(report_dir), str(targets[0] / BATCH_REPORT_DIR))
    except OSError as exc:
        return f"批次聚合报告迁移失败（{exc}）"
    return None


@dataclass
class PurgeStats:
    matched: int = 0
    deleted_run_ids: list[uuid.UUID] = field(default_factory=list)
    dirs_deleted: int = 0
    dirs_missing: int = 0
    skipped: list[str] = field(default_factory=list)

    @property
    def runs_deleted(self) -> int:
        return len(self.deleted_run_ids)

    def log_line(self) -> str:
        text = (
            f"命中 {self.matched} 条，删除记录 {self.runs_deleted} 条、"
            f"产物目录 {self.dirs_deleted} 个，目录本就不存在 {self.dirs_missing} 条"
        )
        if self.skipped:
            text += f"，跳过 {len(self.skipped)} 条：" + "；".join(self.skipped)
        return text


async def purge_once(
    db: AsyncSession,
    runner_root: Path,
    *,
    keep_days: int,
    keep_per_task: int,
    debug_hours: int,
    succeeded_only_passed: bool = True,
) -> PurgeStats:
    """执行一次清理：先删目录，成功后再删数据库记录。

    反过来（先删记录）一旦目录删失败就再也没有行能定位到它，必然留下孤儿目录；
    先删目录、再删记录时，若记录删除失败，下一轮会发现目录已不存在但行还在，
    仍然删行 —— 两个方向都能收敛。
    """
    runs = list(
        (
            await db.execute(select(Run).order_by(Run.created_at.desc()))
        ).scalars()
    )
    victims = select_victims(
        runs,
        keep_days=keep_days,
        keep_per_task=keep_per_task,
        debug_hours=debug_hours,
        succeeded_only_passed=succeeded_only_passed,
    )
    stats = PurgeStats(matched=len(victims))
    if not victims:
        return stats

    victim_ids = {run.id for run, _ in victims}
    alive_by_batch: dict[uuid.UUID, list[Run]] = {}
    for run in runs:
        if run.batch_id is None or run.id in victim_ids:
            continue
        alive_by_batch.setdefault(run.batch_id, []).append(run)

    touched_batches: set[uuid.UUID] = set()
    # 跳过的 run 行还在，它所属批次就不算空，否则会误删批次并把它变成孤儿
    blocked_batches: set[uuid.UUID] = set()
    for run, reason in victims:
        work_dir = _work_dir(run, runner_root)
        if work_dir is not None:
            skip = _protect_batch_report(
                work_dir, alive_by_batch.get(run.batch_id, []), runner_root
            )
            if skip is not None:
                stats.skipped.append(f"{run.id}（{reason}）：{skip}")
                if run.batch_id is not None:
                    blocked_batches.add(run.batch_id)
                continue
            try:
                shutil.rmtree(work_dir)
                stats.dirs_deleted += 1
            except OSError as exc:
                stats.skipped.append(f"{run.id}（{reason}）：产物目录删除失败（{exc}）")
                if run.batch_id is not None:
                    blocked_batches.add(run.batch_id)
                continue
        else:
            if run.work_dir and Path(run.work_dir).expanduser().exists():
                # 目录在 runner 根之外，不敢删，也不该把行删成孤儿
                stats.skipped.append(
                    f"{run.id}（{reason}）：产物目录不在 runner 根目录内"
                )
                if run.batch_id is not None:
                    blocked_batches.add(run.batch_id)
                continue
            stats.dirs_missing += 1

        stats.deleted_run_ids.append(run.id)
        if run.batch_id is not None:
            touched_batches.add(run.batch_id)

    if stats.deleted_run_ids:
        # 一条语句删完，子表交给数据库 CASCADE；逐条 session.delete 会把 case_results
        # 整个集合加载进内存再逐行删，历史回填时代价太大。
        await db.execute(delete(Run).where(Run.id.in_(stats.deleted_run_ids)))

    # run 全删光的批次留着会在执行记录列表里变成空壳；签章随批次级联删除，
    # AI 评估没有外键，显式清掉。存活 run 在 alive_by_batch 里，不需要再查库。
    empty = {
        batch_id
        for batch_id in touched_batches
        if batch_id not in alive_by_batch and batch_id not in blocked_batches
    }
    if empty:
        await db.execute(
            delete(AiCheck).where(
                AiCheck.entity_type == "batch", AiCheck.entity_id.in_(empty)
            )
        )
        await db.execute(delete(RunBatch).where(RunBatch.id.in_(empty)))
    await db.commit()
    return stats


async def purge_artifacts_once() -> PurgeStats:
    """按当前配置执行一次清理。"""
    settings = get_settings()
    if not settings.artifact_cleanup_enabled:
        return PurgeStats()

    async with SessionLocal() as db:
        return await purge_once(
            db,
            settings.runner_path,
            keep_days=settings.artifact_retention_days,
            keep_per_task=settings.artifact_keep_per_task,
            debug_hours=settings.artifact_debug_retention_hours,
            succeeded_only_passed=settings.artifact_keep_succeeded_only_passed,
        )


async def cleanup_loop() -> None:
    """启动即清一次，之后每 24 小时一次。异常不能把循环打死。"""
    while True:
        try:
            stats = await purge_artifacts_once()
            # 每轮都留一行，空轮也是一条心跳，方便按天对账
            log.info("执行记录清理：%s", stats.log_line())
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("执行记录清理失败")
        await asyncio.sleep(INTERVAL_SECONDS)
