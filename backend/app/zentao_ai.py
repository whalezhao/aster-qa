"""禅道导入后的 AI 加工队列。

导入接口只负责落库和入队，模型调用在 API 进程的常驻协程里逐条执行：
用户不需要守着“继续加工”，关掉页面也不会中断。
"""

import asyncio
import logging
import uuid
from datetime import timedelta

import httpx
from sqlalchemy import select

from .ai_case import call_model, extract_yaml
from .case_versions import snapshot_case
from .crypto import decrypt_secret
from .db import SessionLocal
from .modelconfig import missing_fields
from .models import (
    ExternalLink,
    ProjectModelConfig,
    TestCase,
    ZentaoAiJob,
    ZentaoIntegration,
)
from .quota import ensure_quota, record_usage
from .yamlcheck import validate as validate_yaml
from .zentao import ZentaoClient, ZentaoConfig, ZentaoError

log = logging.getLogger("zentao_ai")
POLL_SECONDS = 10
DELAY_SECONDS = 2

AI_SYSTEM = """你是把禅道手工测试用例改写成 midscene 可执行 YAML 的助手。

输入是一条禅道用例的标题、前置条件、步骤和预期结果。请输出一份可以直接导入平台的
完整 YAML，结构如下：

```yaml
cases:
  - name: <用例标题>
    steps:
      - aiAct: <具体操作描述>
      - aiAssert: <可观察的预期结果>
```

要求：
- 操作写成自然语言，但必须包含页面、菜单、字段、按钮等可定位信息；不要把多个不相关操作塞进一步。
- 预期结果写成 aiAssert 能判断的可见状态，不要照抄“正常”“成功”这类空话。
- 前置条件如果能转成操作就放进步骤；否则不要编造。
- 不要编造 XPath、URL、接口地址、测试文件 key 或数据库名称。
- 只输出完整 YAML，放在 ```yaml 代码块里；不要输出解释。
"""


async def ai_yaml(
    config: ProjectModelConfig, detail: dict
) -> tuple[str | None, dict, str | None]:
    raw_steps = []
    for raw in detail.get("steps") or []:
        if not isinstance(raw, dict):
            continue
        raw_steps.append(
            {
                "action": str(raw.get("step") or raw.get("desc") or "").strip(),
                "expect": str(raw.get("expect") or "").strip(),
            }
        )
    messages = [
        {"role": "system", "content": AI_SYSTEM},
        {
            "role": "user",
            "content": (
                f"标题：{detail.get('title') or ''}\n"
                f"前置条件：{detail.get('precondition') or '无'}\n"
                f"步骤与预期：{raw_steps}\n"
            ),
        },
    ]
    try:
        reply, usage = await call_model(
            config, messages, timeout=120.0, max_tokens=4096
        )
        text = extract_yaml(reply)
        errors = validate_yaml(text)[0] if text else ["没有输出 YAML"]
        if errors:
            reply, retry_usage = await call_model(
                config,
                [
                    *messages,
                    {"role": "assistant", "content": reply},
                    {
                        "role": "user",
                        "content": "上面的 YAML 不合法："
                        + "；".join(errors[:3])
                        + "。请重新输出完整、合法的 YAML。",
                    },
                ],
                timeout=120.0,
                max_tokens=4096,
            )
            usage = {
                "total_tokens": int(usage.get("total_tokens") or 0)
                + int(retry_usage.get("total_tokens") or 0)
            }
            text = extract_yaml(reply)
            errors = validate_yaml(text)[0] if text else ["没有输出 YAML"]
        if not text:
            return None, usage, "模型没有输出 YAML"
        if errors:
            return None, usage, "；".join(errors[:2])
        return text, usage, None
    except (httpx.HTTPError, ValueError, RuntimeError) as exc:
        return None, {}, str(exc)[:200]


async def enqueue_job(
    db,
    *,
    project_id: uuid.UUID,
    product_id: str,
    module_ids: list[str],
    external_ids: list[str],
    user_id: uuid.UUID | None,
) -> ZentaoAiJob | None:
    """把一批禅道用例放进后台加工队列。"""
    ids = list(dict.fromkeys(str(item) for item in external_ids if item))
    if not ids:
        return None
    job = ZentaoAiJob(
        project_id=project_id,
        product_id=product_id,
        module_ids=list(module_ids),
        external_ids=ids,
        status="queued",
        total=len(ids),
        created_by=user_id,
    )
    db.add(job)
    await db.flush()
    return job


async def _client_for(db, project_id: uuid.UUID) -> ZentaoClient:
    row = (
        await db.execute(
            select(ZentaoIntegration).where(
                ZentaoIntegration.project_id == project_id
            )
        )
    ).scalar_one_or_none()
    if row is None or not row.password_enc:
        raise ZentaoError("禅道连接未配置")
    return ZentaoClient(
        ZentaoConfig(row.base_url, row.account, decrypt_secret(row.password_enc))
    )


async def process_one(db, job: ZentaoAiJob) -> bool:
    """处理队列里的一条用例；返回是否推进了进度。"""
    if job.status in ("completed", "failed", "cancelled"):
        return False
    if job.status == "queued":
        job.status = "running"

    link = (
        await db.execute(
            select(ExternalLink)
            .where(
                ExternalLink.project_id == job.project_id,
                ExternalLink.provider == "zentao",
                ExternalLink.external_type == "case",
                ExternalLink.ai_processed.is_(False),
                ExternalLink.external_id.in_(job.external_ids),
            )
            .order_by(ExternalLink.created_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
    ).scalar_one_or_none()
    if link is None:
        job.status = "completed"
        return True

    config = await db.get(ProjectModelConfig, job.project_id)
    missing = missing_fields(config)
    if missing:
        job.status = "failed"
        job.error = "项目没有配置大模型：" + "、".join(missing)
        return True
    try:
        await ensure_quota(db, job.project_id, config)
    except RuntimeError as exc:
        job.status = "failed"
        job.error = str(exc)
        return True

    case = await db.get(TestCase, link.local_id)
    if case is None:
        link.ai_processed = True
        job.failed += 1
        return True
    # 导入后被人改过的用例不要覆盖；标记为已处理，避免队列反复重试
    if (
        case.updated_at is not None
        and link.updated_at is not None
        and case.updated_at > link.updated_at + timedelta(seconds=2)
    ):
        link.ai_processed = True
        job.failed += 1
        return True

    client = await _client_for(db, job.project_id)
    async with client:
        try:
            detail = await client.testcase(link.external_id)
        except ZentaoError as exc:
            job.failed += 1
            link.ai_processed = True
            job.error = str(exc)[:200]
            return True
    text, usage, error = await ai_yaml(config, detail)
    if usage.get("total_tokens"):
        await record_usage(
            db, job.project_id, "zentao_import", {"total_tokens": usage["total_tokens"]}
        )
    if not text:
        job.failed += 1
        link.ai_processed = True
        job.error = error
        return True

    await snapshot_case(
        db,
        case,
        source="ai_fix",
        note="禅道导入 AI 加工",
        user_id=job.created_by,
    )
    case.yaml_content = text
    case.updated_by = job.created_by
    link.ai_processed = True
    job.converted += 1
    return True


async def zentao_ai_loop() -> None:
    """API 进程里的常驻协程：每次认领一条队列项并慢慢加工。"""
    while True:
        progressed = False
        try:
            async with SessionLocal() as db:
                job = (
                    await db.execute(
                        select(ZentaoAiJob)
                        .where(ZentaoAiJob.status.in_(("queued", "running")))
                        .order_by(ZentaoAiJob.created_at)
                        .limit(1)
                        .with_for_update(skip_locked=True)
                    )
                ).scalar_one_or_none()
                if job is not None:
                    progressed = await process_one(db, job)
                    await db.commit()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("禅道 AI 加工轮询出错")
        if progressed:
            await asyncio.sleep(DELAY_SECONDS)
        else:
            await asyncio.sleep(POLL_SECONDS)