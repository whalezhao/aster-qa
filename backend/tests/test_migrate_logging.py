import json
import logging
import subprocess
import sys

from app import migrate


def test_programmatic_migration_keeps_app_logging(monkeypatch):
    """API 启动路径：app 先把 root 调到 INFO，升级过程中不能被 alembic.ini 打回 WARNING。"""
    root = logging.getLogger()
    handler = logging.StreamHandler()
    saved_level, saved_handlers = root.level, root.handlers[:]
    root.setLevel(logging.INFO)
    root.handlers[:] = [handler]

    captured = {}

    def fake_upgrade(config, revision):
        captured["config"] = config
        captured["revision"] = revision

    try:
        monkeypatch.setattr(migrate.command, "upgrade", fake_upgrade)
        migrate.run_migrations()

        assert captured["revision"] == "head"
        # env.py 加载时唯一的日志动作；config 若没带 configure_logger=False，
        # 这一步会把 root 打回 WARNING 并换掉 app 的 handler
        migrate.configure_logging(captured["config"])

        assert root.level == logging.INFO
        assert root.handlers == [handler]
    finally:
        root.setLevel(saved_level)
        root.handlers[:] = saved_handlers


def test_cli_migration_still_applies_ini_logging():
    """CLI（uv run alembic upgrade head）仍按 alembic.ini 配置日志。"""
    # 跑在子进程里：fileConfig 会清空并重建 root 的 handler，别污染 pytest 的 logging
    code = """
import json, logging
from alembic.config import Config
from app import migrate

logging.getLogger().setLevel(logging.INFO)
migrate.configure_logging(Config(str(migrate.BACKEND_DIR / "alembic.ini")))
print(json.dumps({
    "root": logging.getLogger().level,
    "root_handlers": len(logging.getLogger().handlers),
    "alembic": logging.getLogger("alembic").level,
}))
"""
    out = subprocess.run(
        [sys.executable, "-c", code],
        cwd=migrate.BACKEND_DIR,
        capture_output=True,
        text=True,
        check=True,
    )
    state = json.loads(out.stdout)
    assert state["root"] == logging.WARNING
    assert state["root_handlers"] == 1
    assert state["alembic"] == logging.INFO
