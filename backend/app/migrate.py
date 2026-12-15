"""启动时把数据库升级到最新 revision。

之前用 `Base.metadata.create_all` 起步，改表靠手工 ALTER —— 模型和线上库迟早漂移。
现在 schema 的唯一来源是 `migrations/versions/`，启动时先 upgrade head 再提供服务。

注意：Alembic 的 async 模板内部会 `asyncio.run()`，不能在已有事件循环里直接调，
所以调用方要用 `asyncio.to_thread(run_migrations)`。
"""

from logging.config import fileConfig
from pathlib import Path

from alembic import command
from alembic.config import Config

BACKEND_DIR = Path(__file__).resolve().parent.parent


def build_config() -> Config:
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    # 进程内升级不能加载 alembic.ini 的 [logger_*]：fileConfig 会把 root 从 app 设的
    # INFO 覆盖成 WARNING 并换掉 handler，retention / ai_review 的 info 就全丢了。
    config.attributes["configure_logger"] = False
    return config


def configure_logging(config: Config) -> None:
    """migrations/env.py 加载时调用；CLI 跑 alembic 时保持 ini 里的日志配置。"""
    # disable_existing_loggers 默认 True——会把 app 已建好的 logger 全部禁用。
    if config.config_file_name is not None and config.attributes.get("configure_logger", True):
        fileConfig(config.config_file_name, disable_existing_loggers=False)


def run_migrations() -> None:
    command.upgrade(build_config(), "head")
