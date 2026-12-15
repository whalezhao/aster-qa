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
    """按 alembic.ini 配置日志，但绝不碰应用已经配好的 root。

    应用内启动迁移时（app.main 已给 root 加好 handler 并设成 INFO）完全不走
    fileConfig：它一进来就调 logging.config 的 _clearExistingHandlers()，把 root
    上原有的 handler 用 logging.shutdown() 关掉，恢复同一个对象也打不出日志，
    等于把 API / 后台协程的日志全静默。这里只按 alembic.ini 的意图设置迁移相关
    logger 的级别（取自 backend/alembic.ini 的 [logger_alembic] = INFO 与
    [logger_sqlalchemy] = WARNING）。

    命令行 `alembic upgrade head` 时 root 还没有 handler，仍走 fileConfig，
    迁移日志照常输出。
    """
    if config_file_name is None:
        return
    if logging.getLogger().handlers:
        logging.getLogger("alembic").setLevel(logging.INFO)
        logging.getLogger("sqlalchemy").setLevel(logging.WARNING)
        return
    fileConfig(config_file_name, disable_existing_loggers=False)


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
