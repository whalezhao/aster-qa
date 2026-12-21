"""HTML 报告 → Markdown + v2 结构化的后台转录队列。

为什么要单独排队，而不是在 worker 收尾时同步跑：

* 一条大报告（20MB+ HTML、几十个执行段、上百张截图）转录要 1–3 分钟；worker 的
  并发槽位是串行跑 midscene 的，占着槽位等转录会直接拖慢下一批任务。
* 同步转录还会随 run 收尾的进程一起被超时/重启杀掉 —— 实测就出现过只写出
  ``report.md``、``report.json`` 缺失，前端只能退回原始 Markdown。
* node 只在 worker 镜像里有（API 镜像没有 node/node_modules），所以消费者放在
  worker 进程里，用独立协程跑，不占执行槽位。

数据库表 ``report_transcripts`` 就是队列：worker 收尾只入队（毫秒级），随后由
``report_transcript_loop`` 认领。失败会退避重试；``report-to-markdown.mjs`` 改成
先写临时目录、最后原子替换，页面永远不会读到半份产物。
"""

import asyncio
import json
import logging
import os
import signal
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .db import SessionLocal
from .models import ReportTranscript, Run

log = logging.getLogger("report_transcript")

POLL_SECONDS = 5
# 一次报告最多自动尝试 3 次；手动点「重新生成」会重置计数。
MAX_ATTEMPTS = 3
RETRY_BASE_SECONDS = 30
# 超过这个倍数的 running 视为上一次 worker 被杀留下的僵尸任务
STALE_RUNNING_FACTOR = 2
# 运行期间回收僵尸 running 的节流间隔（不要每 5s 全表 UPDATE）
RECONCILE_SECONDS = 60


def resolve_data_path(raw: str | None) -> Path | None:
    """和 api/runs.py 的路径兼容逻辑保持一致：历史数据存宿主机绝对路径。"""
    if not raw:
        return None
    path = Path(raw)
    if path.exists():
        return path
    marker = "/runner/"
    if marker in raw:
        candidate = get_settings().runner_path / raw.split(marker, 1)[1]
        if candidate.exists():
            return candidate
    return path


def report_paths(run: Run) -> tuple[Path, Path] | None:
    """返回 (HTML 报告, markdown 输出目录)；HTML 不存在就返回 None。"""
    html_path = resolve_data_path(run.report_html_path)
    if html_path is None or not html_path.is_file():
        return None
    if html_path.suffix.lower() != ".html":
        return None
    return html_path, html_path.parent / "markdown"


def report_json_is_v2(path: Path) -> bool:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    return isinstance(data, dict) and data.get("version") == 2


def transcript_is_current(run: Run) -> bool:
    paths = report_paths(run)
    return bool(paths and report_json_is_v2(paths[1] / "report.json"))


async def enqueue_report_transcript(
    db: AsyncSession,
    run: Run | uuid.UUID,
    *,
    force: bool = False,
) -> ReportTranscript | None:
    """给一条 run 排一次转录；已有可用 v2 JSON 时不重复排。

    ``force=True`` 用于「重新生成」按钮：即使上次已用满重试次数，也重置计数重来。
    """
    if isinstance(run, uuid.UUID):
        run = await db.get(Run, run)
        if run is None:
            return None

    if report_paths(run) is None:
        return None
    if not force and transcript_is_current(run):
        return None

    job = (
        await db.execute(select(ReportTranscript).where(ReportTranscript.run_id == run.id))
    ).scalar_one_or_none()
    now = datetime.now(UTC)
    if job is None:
        job = ReportTranscript(
            run_id=run.id,
            status="pending",
            next_attempt_at=now,
        )
        db.add(job)
        return job

    if job.status in {"pending", "running"}:
        return job
    if job.status == "failed" and not force and job.attempts >= MAX_ATTEMPTS:
        return job
    # done 但 JSON 又缺失（被清理/上次没写全）也要重新生成
    job.status = "pending"
    job.error = None
    job.next_attempt_at = now
    job.finished_at = None
    if force:
        job.attempts = 0
    return job


async def transcript_status(db: AsyncSession, run: Run) -> dict[str, object]:
    """给前端轮询的状态；JSON 已经可用时一律返回 done。"""
    job = (
        await db.execute(
            select(ReportTranscript)
            .where(ReportTranscript.run_id == run.id)
            .order_by(ReportTranscript.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    available = transcript_is_current(run)
    if available:
        status = "done"
    elif job is not None:
        status = job.status
    else:
        status = "missing"

    return {
        "status": status,
        "available": available,
        "attempts": job.attempts if job else 0,
        "error": None if available else (job.error if job else None),
        "updated_at": job.updated_at.isoformat() if job and job.updated_at else None,
        "finished_at": job.finished_at.isoformat() if job and job.finished_at else None,
    }


def stale_running_cutoff(now: datetime, timeout_seconds: float) -> datetime:
    """running 超过这个时间没结束，视为执行它的 worker 已经不在了。"""
    return now - timedelta(seconds=timeout_seconds * STALE_RUNNING_FACTOR)


def reconcile_due(last_reconciled: float, now: float) -> bool:
    """按节流间隔判断是否该跑一次僵尸任务清理（不要每 5s 全表 UPDATE）。"""
    return now - last_reconciled >= RECONCILE_SECONDS


async def reset_stale_transcripts() -> int:
    """把被 SIGKILL/OOM 的 worker 留在 running 的任务重新排队。

    启动时调用一次，运行期间由 ``report_transcript_loop`` 每 60s 调一次 ——
    否则只有重启 worker 才会回收，任务会永远卡在「生成中」。
    """
    now = datetime.now(UTC)
    cutoff = stale_running_cutoff(
        now, get_settings().report_transcript_timeout_seconds
    )
    async with SessionLocal() as db:
        result = await db.execute(
            update(ReportTranscript)
            .where(
                ReportTranscript.status == "running",
                ReportTranscript.started_at.is_not(None),
                ReportTranscript.started_at < cutoff,
            )
            .values(status="pending", next_attempt_at=now)
        )
        await db.commit()
        count = result.rowcount or 0
        if count:
            log.warning("重新排队 %d 个中断的报告转录任务", count)
        return count


def _tail(path: Path, limit: int = 500) -> str:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    text = text.strip()
    return text[-limit:]


async def _run_conversion(html_path: Path, markdown_dir: Path, log_path: Path) -> tuple[bool, str]:
    """调用 node 转录脚本；stdout/stderr 落文件，超时整组杀掉。"""
    settings = get_settings()
    script = settings.runner_path / "scripts" / "report-to-markdown.mjs"
    if not script.exists():
        return False, f"转录脚本不存在：{script}"

    markdown_dir.mkdir(parents=True, exist_ok=True)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    timeout = settings.report_transcript_timeout_seconds

    with log_path.open("ab") as log_file:
        log_file.write(
            f"\n=== {datetime.now(UTC).isoformat()} transcribe {html_path}\n".encode()
        )
        log_file.flush()
        proc = await asyncio.create_subprocess_exec(
            "node",
            str(script),
            str(html_path),
            str(markdown_dir),
            cwd=str(settings.runner_path),
            stdout=log_file,
            stderr=log_file,
            start_new_session=True,
        )
        try:
            await asyncio.wait_for(proc.wait(), timeout=timeout)
        except TimeoutError:
            await asyncio.to_thread(_kill_group, proc.pid)
            await proc.wait()
            return False, f"转录超时（>{timeout:.0f}s），详见 {log_path}"
        except asyncio.CancelledError:
            await asyncio.to_thread(_kill_group, proc.pid)
            await proc.wait()
            raise

    if proc.returncode != 0:
        return False, f"转录脚本退出码 {proc.returncode}：{_tail(log_path)}"
    target = markdown_dir / "report.json"
    if not report_json_is_v2(target):
        return False, f"转录完成但没有可用的 report.json：{_tail(log_path)}"
    return True, ""


def _kill_group(pid: int) -> None:
    try:
        os.killpg(pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


async def _claim_job() -> dict[str, object] | None:
    """认领一条到期的 pending 任务，返回执行所需的最小快照。"""
    now = datetime.now(UTC)
    async with SessionLocal() as db:
        job = (
            await db.execute(
                select(ReportTranscript)
                .where(
                    ReportTranscript.status == "pending",
                    or_(
                        ReportTranscript.next_attempt_at.is_(None),
                        ReportTranscript.next_attempt_at <= now,
                    ),
                )
                .order_by(ReportTranscript.created_at)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
        ).scalar_one_or_none()
        if job is None:
            return None
        job.status = "running"
        job.started_at = now
        job.attempts += 1
        await db.commit()
        return {
            "id": job.id,
            "run_id": job.run_id,
            "attempts": job.attempts,
        }


async def _requeue_job(job_id: uuid.UUID) -> None:
    """worker 被停掉时把 running 任务放回队列，且不消耗重试次数。"""
    async with SessionLocal() as db:
        job = await db.get(ReportTranscript, job_id)
        if job is None or job.status != "running":
            return
        job.status = "pending"
        job.attempts = max(0, job.attempts - 1)
        job.next_attempt_at = datetime.now(UTC)
        job.error = "worker 停止，任务已重新排队"
        await db.commit()


async def _finish_job(job_id: uuid.UUID, ok: bool, error: str, log_path: Path | None) -> None:
    async with SessionLocal() as db:
        job = await db.get(ReportTranscript, job_id)
        if job is None:
            return
        now = datetime.now(UTC)
        job.finished_at = now
        job.error = None if ok else error[:2000]
        job.log_path = str(log_path) if log_path else job.log_path
        if ok:
            job.status = "done"
            job.next_attempt_at = None
        elif job.attempts < MAX_ATTEMPTS:
            job.status = "pending"
            delay = RETRY_BASE_SECONDS * job.attempts
            job.next_attempt_at = now + timedelta(seconds=delay)
            log.warning(
                "报告转录失败，%ds 后重试（第 %d/%d 次）：%s",
                delay,
                job.attempts,
                MAX_ATTEMPTS,
                error,
            )
        else:
            job.status = "failed"
            job.next_attempt_at = None
            log.error("报告转录最终失败（%d 次）：%s", job.attempts, error)
        await db.commit()


async def process_next_transcript() -> bool:
    """处理一条到期任务；返回是否真的处理了任务。"""
    claimed = await _claim_job()
    if claimed is None:
        return False

    job_id = claimed["id"]
    run_id = claimed["run_id"]
    async with SessionLocal() as db:
        run = await db.get(Run, run_id)
        paths = report_paths(run) if run is not None else None
        work_dir = (
            resolve_data_path(run.work_dir)
            if run is not None and run.work_dir
            else None
        )

    if paths is None:
        await _finish_job(job_id, False, "报告 HTML 不存在，无法生成结构化报告", None)
        return True

    html_path, markdown_dir = paths
    log_path = (work_dir / "report-transcript.log") if work_dir else None
    if log_path is None:
        # 没有 work_dir 时不要把日志写进公开托管的 markdown 目录
        log_path = markdown_dir / ".transcript.log"
    try:
        ok, error = await _run_conversion(html_path, markdown_dir, log_path)
    except asyncio.CancelledError:
        try:
            await _requeue_job(job_id)
        except Exception:
            log.exception("worker 停止时重新排队报告转录任务失败")
        raise
    except Exception:
        log.exception("run %s 报告转录异常", run_id)
        ok, error = False, "报告转录异常，详见服务端日志"
    await _finish_job(job_id, ok, error, log_path)
    if ok:
        log.info("run %s 报告转录完成：%s", run_id, markdown_dir / "report.json")
    return True


async def report_transcript_loop() -> None:
    """worker 进程里的常驻协程：认领并执行报告转录，不占执行槽位。

    僵尸 running 不能只在启动时清理：某个 worker 被 SIGKILL/OOM 时，其他
    已经运行的 worker 不会重启，任务会永远卡在「生成中」。所以运行期间每
    ``RECONCILE_SECONDS`` 再回收一次，且用节流避免每 5s 全表 UPDATE。
    """
    try:
        await reset_stale_transcripts()
    except Exception:
        log.exception("报告转录僵尸任务清理失败")
    last_reconciled = time.monotonic()
    while True:
        if reconcile_due(last_reconciled, time.monotonic()):
            try:
                await reset_stale_transcripts()
            except Exception:
                log.exception("报告转录僵尸任务清理失败")
            last_reconciled = time.monotonic()
        try:
            processed = await process_next_transcript()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("报告转录轮询出错")
            processed = False
        if not processed:
            await asyncio.sleep(POLL_SECONDS)
