"""Alembic 环境：直接复用 app 的模型元数据和数据库地址。

连接串优先取环境变量 DATABASE_URL（便于在临时库上跑 autogenerate），
否则用后端配置里的值。异步驱动走 async 模板。
"""

import asyncio
import os

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from app.config import get_settings
from app.migrate import configure_logging
from app.models import Base

config = context.config

# CLI 下沿用 alembic.ini 的日志配置；API 启动时以编程方式升级，app.migrate 已关掉它，
# 否则 [logger_root] 的 WARNING 会盖掉 app 设的 INFO、换掉 app 的 handler。
configure_logging(config)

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
