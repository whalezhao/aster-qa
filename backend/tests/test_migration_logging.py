"""迁移的 fileConfig 不能把应用配好的 root 日志重置回 WARNING。

env.py 由 alembic 加载时 context 已就绪；测试直接 import 只能自己补一个
最小的离线上下文，让模块级的迁移入口跑完（不连库）。
"""

import contextlib
import importlib
import io
import logging
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
ALEMBIC_INI = BACKEND_DIR / "alembic.ini"


def test_configure_logging_keeps_app_root(monkeypatch):
    from alembic import context as alembic_context
    from alembic.config import Config

    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://localhost/test")
    fake_config = Config(str(ALEMBIC_INI))
    monkeypatch.setattr(alembic_context, "config", fake_config, raising=False)
    monkeypatch.setattr(alembic_context, "is_offline_mode", lambda: True)
    monkeypatch.setattr(alembic_context, "configure", lambda **_: None)
    monkeypatch.setattr(alembic_context, "begin_transaction", contextlib.nullcontext)
    monkeypatch.setattr(alembic_context, "run_migrations", lambda: None)

    root = logging.getLogger()
    original_level, original_handlers = root.level, list(root.handlers)
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    root.addHandler(handler)
    root.setLevel(logging.INFO)
    try:
        # 模块级会按 alembic.ini 跑一遍 fileConfig，也就是迁移时的真实路径
        env = importlib.import_module("migrations.env")
        env.configure_logging(str(ALEMBIC_INI))

        assert root.level == logging.INFO
        assert handler in root.handlers
        # 后台协程用的 logger 走 root，有效级别必须还是 INFO
        assert logging.getLogger("retention").getEffectiveLevel() == logging.INFO
        # fileConfig 本身仍要生效：迁移自己的日志保持 INFO
        assert logging.getLogger("alembic").level == logging.INFO
    finally:
        root.setLevel(original_level)
        root.handlers[:] = original_handlers
        sys.modules.pop("migrations.env", None)
