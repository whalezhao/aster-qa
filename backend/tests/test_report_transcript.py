"""报告转录队列的纯逻辑回归。

重点是「什么时候需要转录」：HTML 在不在、JSON 是不是 v2、路径是不是历史宿主机路径。
这些判断错了会表现成「报告一直转圈」或「重复转录大文件」，不依赖数据库也能测。
"""

import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from app.report_transcript import (
    RECONCILE_SECONDS,
    STALE_RUNNING_FACTOR,
    reconcile_due,
    report_json_is_v2,
    report_paths,
    stale_running_cutoff,
    transcript_is_current,
)


def _run(tmp_path, svg: str = "index.html"):
    report = tmp_path / "midscene_run" / "report" / "midscene-e2e-1" / svg
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text("<html></html>", encoding="utf-8")
    return SimpleNamespace(report_html_path=str(report), work_dir=str(tmp_path))


def test_report_paths_only_accepts_html(tmp_path):
    run = _run(tmp_path)
    paths = report_paths(run)
    assert paths is not None
    html, markdown_dir = paths
    assert html.name == "index.html"
    assert markdown_dir == html.parent / "markdown"

    missing = SimpleNamespace(report_html_path=str(tmp_path / "nope.html"), work_dir="")
    assert report_paths(missing) is None

    not_html = _run(tmp_path, "report.txt")
    assert report_paths(not_html) is None


def test_report_json_must_be_v2(tmp_path):
    target = tmp_path / "report.json"
    target.write_text(json.dumps({"version": 1}), encoding="utf-8")
    assert report_json_is_v2(target) is False

    target.write_text(json.dumps({"version": 2, "projects": []}), encoding="utf-8")
    assert report_json_is_v2(target) is True

    target.write_text("{not json", encoding="utf-8")
    assert report_json_is_v2(target) is False

    assert report_json_is_v2(tmp_path / "absent.json") is False


def test_transcript_is_current_reads_markdown_dir(tmp_path):
    run = _run(tmp_path)
    html, markdown_dir = report_paths(run)
    markdown_dir.mkdir(parents=True, exist_ok=True)
    assert transcript_is_current(run) is False

    (markdown_dir / "report.json").write_text(
        json.dumps({"version": 2}), encoding="utf-8"
    )
    assert transcript_is_current(run) is True
    assert html.exists()


def test_stale_running_cutoff_scales_timeout():
    now = datetime(2026, 12, 21, 12, 0, 0, tzinfo=UTC)
    cutoff = stale_running_cutoff(now, 600)
    assert cutoff == now - timedelta(seconds=600 * STALE_RUNNING_FACTOR)
    assert cutoff.tzinfo is UTC
    # 超时配置更小的调试环境，cutoff 更靠近 now
    assert stale_running_cutoff(now, 30) > cutoff


def test_reconcile_due_throttles_to_interval():
    assert RECONCILE_SECONDS > 0
    # 首次（刚启动）不需要再跑一次全表 UPDATE
    assert reconcile_due(100.0, 100.0) is False
    assert reconcile_due(100.0, 100.0 + RECONCILE_SECONDS - 0.01) is False
    assert reconcile_due(100.0, 100.0 + RECONCILE_SECONDS) is True
    assert reconcile_due(100.0, 100.0 + RECONCILE_SECONDS * 2) is True
