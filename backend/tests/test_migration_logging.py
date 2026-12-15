"""迁移日志不能把应用配好的 root 打哑。

env.py 由 alembic 加载时 context 已就绪；测试直接 import 只能自己补一个
最小的离线上下文，让模块级的迁移入口跑完（不连库）。

关键回归点：断言日志真的到达 root 上的 handler，且 handler 没被关闭。
只检查 root.level / handler in root.handlers 抓不到「fileConfig 把 handler
close 掉、再塞回 root」的情况——那种状态下三项断言全过，但一行日志都出不去。
"""

import contextlib
import importlib
import logging
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
ALEMBIC_INI = BACKEND_DIR / "alembic.ini"


class _CollectingHandler(logging.Handler):
    """记下 emit 收到的消息，同时保留 handler 是否被关闭的状态。"""

    def __init__(self) -> None:
        super().__init__()
        self.messages: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.messages.append(record.getMessage())


@pytest.fixture
def load_env(monkeypatch):
    """给 env.py 补一个最小的离线 alembic 上下文，并负责还原全局日志状态。"""
    from alembic import context as alembic_context
    from alembic.config import Config

    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://localhost/test")
    monkeypatch.setattr(alembic_context, "config", Config(str(ALEMBIC_INI)), raising=False)
    monkeypatch.setattr(alembic_context, "is_offline_mode", lambda: True)
    monkeypatch.setattr(alembic_context, "configure", lambda **_: None)
    monkeypatch.setattr(alembic_context, "begin_transaction", contextlib.nullcontext)
    monkeypatch.setattr(alembic_context, "run_migrations", lambda: None)

    root = logging.getLogger()
    original_root = root.level, list(root.handlers)
    migrations_loggers = [
        logging.getLogger("alembic"),
        logging.getLogger("sqlalchemy"),
        logging.getLogger("sqlalchemy.engine"),
    ]
    original_levels = [logger.level for logger in migrations_loggers]
    try:
        yield lambda: importlib.import_module("migrations.env")
    finally:
        sys.modules.pop("migrations.env", None)
        root.setLevel(original_root[0])
        root.handlers[:] = original_root[1]
        for logger, level in zip(migrations_loggers, original_levels):
            logger.setLevel(level)


def test_configure_logging_keeps_app_root_usable(load_env):
    root = logging.getLogger()
    root.handlers.clear()
    handler = _CollectingHandler()
    root.addHandler(handler)
    root.setLevel(logging.INFO)

    # 模块导入即执行应用内启动迁移的真实路径，再显式调一次确认幂等
    env = load_env()
    env.configure_logging(str(ALEMBIC_INI))

    logging.getLogger("retention").info("清理协程已启动")

    # 日志必须真的写出去，而不是被静默丢弃
    assert handler.messages == ["清理协程已启动"]
    # 旧实现把被 fileConfig 关闭的 handler 塞回 root，emit 无声；这里必须仍是打开的
    assert not getattr(handler, "_closed", False)

    assert root.level == logging.INFO
    assert handler in root.handlers
    # 后台协程用的 logger 走 root，有效级别必须还是 INFO
    assert logging.getLogger("retention").getEffectiveLevel() == logging.INFO
    # 迁移相关 logger 的级别仍按 alembic.ini 的意图设置
    assert logging.getLogger("alembic").level == logging.INFO
    assert logging.getLogger("sqlalchemy").level == logging.WARNING


def test_configure_logging_uses_fileconfig_without_app_root(load_env):
    root = logging.getLogger()
    root.handlers.clear()
    root.setLevel(logging.WARNING)

    # 命令行 `alembic upgrade head`：root 还没有 handler，走 fileConfig
    load_env()

    assert logging.getLogger("alembic").level == logging.INFO
    assert logging.getLogger("sqlalchemy.engine").level == logging.WARNING
    # fileConfig 生效的旁证：root 按 [logger_root] 换上了 ini 里的 console handler
    assert root.handlers
