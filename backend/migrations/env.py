"""Alembic 环境：直接复用 app 的模型元数据和数据库地址。

连接串优先取环境变量 DATABASE_URL（便于在临时库上跑 autogenerate），
否则用后端配置里的值。异步驱动走 async 模板。
"""

import asyncio
import logging
import os
from logging.config import fileConfig

from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context

from app.config import get_settings
from app.models import Base


def configure_logging(config_file_name: str | None) -> None:
    """按 alembic.ini 配置日志，但不动应用已经配好的 root。

    fileConfig 会连 [logger_root] 一起应用：把 root 重置成 WARNING 并换掉 handler。
    应用启动时（app.main 已把 root 设成 INFO）这一步会让 retention / webhook 等
    后台协程的 info 日志全部静默，所以 root 已有 handler 时先记下级别和 handler，
    fileConfig 之后原样恢复。命令行 `alembic upgrade head` 时 root 还没有 handler，
    保持 ini 的配置，迁移日志照常输出。
    """
    if config_file_name is None:
        return
    root = logging.getLogger()
    saved_level, saved_handlers = root.level, list(root.handlers)
    # disable_existing_loggers 默认是 True —— 会把 app 已经建好的 logger 全部禁用，
    # 启动迁移之后 API 的请求日志就静默消失了
    fileConfig(config_file_name, disable_existing_loggers=False)
    if saved_handlers:
        root.setLevel(saved_level)
        root.handlers[:] = saved_handlers


config = context.config

configure_logging(config.config_file_name)

target_metadata = Base.metadata

config.set_main_option(
    "sqlalchemy.url",
    os.environ.get("DATABASE_URL") or get_settings().database_url,
)


def run_migrations_offline() -> None:
    context.configure(
        url=config.get_main_option("sqlalchemy.url"),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    # compare_type：改字段类型时也要能 autogenerate 出来
    context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
