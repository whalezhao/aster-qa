"""禅道导入：连接配置、预览和一次性导入。

服务账号只保存在后端并加密；用户不登录禅道。P0 只导入产品下的模块/用例，
需求、Bug 和定时同步后续再加。
"""

import asyncio
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import select

from ..case_versions import snapshot_case
from ..crypto import decrypt_secret, encrypt_secret
from ..deps import (
    CurrentUser,
    DbSession,
    require_project_access,
    require_team_role,
)
from ..modelconfig import missing_fields
from ..models import (
    ExternalLink,
    Feature,
    Project,
    ProjectModelConfig,
    TestCase,
    User,
    ZentaoAiJob,
    ZentaoIntegration,
)
from ..quota import ensure_quota
from ..schemas import (
    ZentaoAiJobItemOut,
    ZentaoAiJobOut,
    ZentaoAiJobSummaryOut,
    ZentaoConfigIn,
    ZentaoConfigOut,
    ZentaoImportIn,
    ZentaoImportOut,
    ZentaoModuleOut,
    ZentaoPreviewIn,
    ZentaoPreviewOut,
    ZentaoProductOut,
)
from ..zentao import (
    ZentaoClient,
    ZentaoConfig,
    ZentaoError,
    bug_id_of,
    case_name,
    description_of,
    normalize_base_url,
    priority_of,
    yaml_of,
)
from ..zentao_ai import enqueue_job

router = APIRouter(tags=["zentao"])

PROVIDER = "zentao"


def _out(row: ZentaoIntegration | None) -> ZentaoConfigOut:
    if row is None:
        return ZentaoConfigOut()
    return ZentaoConfigOut(
        base_url=row.base_url,
        account=row.account,
        password_set=bool(row.password_enc),
        product_id=row.product_id,
        last_sync_at=row.last_sync_at,
    )


async def _row(db, project_id: uuid.UUID) -> ZentaoIntegration | None:
    return (
        await db.execute(
            select(ZentaoIntegration).where(
                ZentaoIntegration.project_id == project_id
            )
        )
    ).scalar_one_or_none()


async def _client(db, project_id: uuid.UUID, password: str | None = None) -> ZentaoClient:
    row = await _row(db, project_id)
    if row is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "请先配置禅道连接")
    secret = password or (decrypt_secret(row.password_enc) if row.password_enc else "")
    if not secret:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "请填写禅道服务账号密码")
    return ZentaoClient(ZentaoConfig(row.base_url, row.account, secret))


def _module_set(modules: list[dict], selected: list[str]) -> set[str]:
    """勾选父模块时包含全部后代。"""
    selected_set = set(selected)
    result: set[str] = set()
    for module in modules:
        mid = str(module.get("id"))
        if mid in selected_set:
            result.add(mid)
        path = str(module.get("path") or "")
        if any(f",{sid}," in path for sid in selected_set):
            result.add(mid)
    return result


def _case_key(row: dict) -> str:
    return str(row.get("id") or "").removeprefix("case_")


async def _summaries(
    client: ZentaoClient, product_id: str, modules: list[dict], module_ids: list[str]
) -> tuple[list[dict], set[str]]:
    needed = _module_set(modules, module_ids)
    rows: dict[str, dict] = {}
    for module_id in sorted(needed):
        for row in await client.testcases(product_id, module_id):
            key = _case_key(row)
            if key:
                rows[key] = row
    return list(rows.values()), needed


@router.get("/api/projects/{project_id}/zentao", response_model=ZentaoConfigOut)
async def get_config(
    project_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> ZentaoConfigOut:
    await require_project_access(db, project_id, user)
    return _out(await _row(db, project_id))


@router.put("/api/projects/{project_id}/zentao", response_model=ZentaoConfigOut)
async def save_config(
    project_id: uuid.UUID,
    body: ZentaoConfigIn,
    user: CurrentUser,
    db: DbSession,
) -> ZentaoConfigOut:
    await require_project_access(db, project_id, user, "admin")
    row = await _row(db, project_id)
    password = body.password or (
        decrypt_secret(row.password_enc) if row and row.password_enc else ""
    )
    if not password:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "请填写禅道服务账号密码")
    base_url = normalize_base_url(body.base_url)

    client = ZentaoClient(ZentaoConfig(base_url, body.account, password))
    async with client:
        try:
            await client.ping()
        except ZentaoError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc

    if row is None:
        row = ZentaoIntegration(project_id=project_id)
        db.add(row)
    row.base_url = base_url
    row.account = body.account.strip()
    row.password_enc = encrypt_secret(password)
    row.product_id = body.product_id or row.product_id
    await db.commit()
    await db.refresh(row)
    return _out(row)


@router.get("/api/projects/{project_id}/zentao/products", response_model=list[ZentaoProductOut])
async def list_products(
    project_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> list[ZentaoProductOut]:
    await require_project_access(db, project_id, user)
    client = await _client(db, project_id)
    async with client:
        try:
            rows = await client.products()
        except ZentaoError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    return [
        ZentaoProductOut(
            id=str(row.get("id")),
            name=str(row.get("name") or row.get("code") or row.get("id")),
            code=row.get("code") or None,
            status=row.get("status") or None,
        )
        for row in rows
    ]


@router.get(
    "/api/projects/{project_id}/zentao/modules",
    response_model=list[ZentaoModuleOut],
)
async def list_modules(
    project_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    product_id: str = Query(min_length=1, max_length=32),
) -> list[ZentaoModuleOut]:
    await require_project_access(db, project_id, user)
    client = await _client(db, project_id)
    async with client:
        try:
            rows = await client.modules(product_id)
        except ZentaoError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    imported = set(
        (
            await db.execute(
                select(ExternalLink.external_id).where(
                    ExternalLink.project_id == project_id,
                    ExternalLink.provider == PROVIDER,
                    ExternalLink.external_type == "module",
                )
            )
        ).scalars()
    )
    return [
        ZentaoModuleOut(
            id=str(row.get("id")),
            name=str(row.get("name") or ""),
            parent_id=str(row.get("parent") or "0"),
            path=str(row.get("path") or ""),
            grade=int(row.get("grade") or 0),
            imported=str(row.get("id")) in imported,
        )
        for row in rows
    ]


@router.post(
    "/api/projects/{project_id}/zentao/preview",
    response_model=ZentaoPreviewOut,
)
async def preview(
    project_id: uuid.UUID,
    body: ZentaoPreviewIn,
    user: CurrentUser,
    db: DbSession,
) -> ZentaoPreviewOut:
    await require_project_access(db, project_id, user)
    client = await _client(db, project_id)
    async with client:
        try:
            modules = await client.modules(body.product_id)
            rows, _ = await _summaries(
                client, body.product_id, modules, body.module_ids
            )
            if body.skip_bug_cases:
                rows = [row for row in rows if bug_id_of(row) is None]
        except ZentaoError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc

    keys = [_case_key(row) for row in rows]
    linked: set[str] = set()
    if keys:
        linked = set(
            (
                await db.execute(
                    select(ExternalLink.external_id).where(
                        ExternalLink.project_id == project_id,
                        ExternalLink.provider == PROVIDER,
                        ExternalLink.external_type == "case",
                        ExternalLink.external_id.in_(keys[:1000]),
                    )
                )
            ).scalars()
        )
    return ZentaoPreviewOut(
        modules=len(_module_set(modules, body.module_ids)),
        cases=len(rows),
        existing=len(linked),
        new=len(rows) - len(linked),
        sample=[str(row.get("title") or "") for row in rows[:5]],
    )


async def _features_by_name(db, project_id: uuid.UUID) -> dict[tuple, uuid.UUID]:
    rows = (
        await db.execute(
            select(Feature.id, Feature.parent_id, Feature.name).where(
                Feature.project_id == project_id
            )
        )
    ).all()
    return {(parent_id, name): fid for fid, parent_id, name in rows}


async def _module_links(db, project_id: uuid.UUID) -> dict[str, ExternalLink]:
    rows = (
        await db.execute(
            select(ExternalLink).where(
                ExternalLink.project_id == project_id,
                ExternalLink.provider == PROVIDER,
                ExternalLink.external_type == "module",
            )
        )
    ).scalars()
    return {link.external_id: link for link in rows}


async def _ensure_feature(
    db,
    *,
    project_id: uuid.UUID,
    modules: dict[str, dict],
    module_feature: dict[str, uuid.UUID],
    module_links: dict[str, ExternalLink],
    feature_ids: set[uuid.UUID],
    existing: dict[tuple, uuid.UUID],
    module_id: str,
    user,
) -> tuple[uuid.UUID, bool]:
    if module_id in module_feature:
        return module_feature[module_id], False
    linked = module_links.get(module_id)
    if linked is not None and linked.local_id in feature_ids:
        module_feature[module_id] = linked.local_id
        return linked.local_id, False
    module = modules[module_id]
    parent_id = str(module.get("parent") or "0")
    parent_feature = None
    if parent_id != "0" and parent_id in modules:
        parent_feature, _ = await _ensure_feature(
            db,
            project_id=project_id,
            modules=modules,
            module_feature=module_feature,
            module_links=module_links,
            feature_ids=feature_ids,
            existing=existing,
            module_id=parent_id,
            user=user,
        )
    name = str(module.get("name") or "").strip()[:128] or f"模块 {module_id}"
    key = (parent_feature, name)
    feature_id = existing.get(key)
    created = False
    if feature_id is None:
        feature_id = uuid.uuid4()
        db.add(
            Feature(
                id=feature_id,
                project_id=project_id,
                parent_id=parent_feature,
                name=name,
                # 平台「需求编号」列直接显示禅道模块编号
                requirement_ids=module_id,
                stage="in_iteration",
                created_by=user.id,
            )
        )
        existing[key] = feature_id
        feature_ids.add(feature_id)
        created = True
    module_feature[module_id] = feature_id
    if linked is None:
        db.add(
            ExternalLink(
                project_id=project_id,
                provider=PROVIDER,
                external_type="module",
                external_id=module_id,
                local_type="feature",
                local_id=feature_id,
            )
        )
    else:
        linked.local_id = feature_id
    return feature_id, created


@router.post(
    "/api/projects/{project_id}/zentao/import",
    response_model=ZentaoImportOut,
)
async def import_cases(
    project_id: uuid.UUID,
    body: ZentaoImportIn,
    user: CurrentUser,
    db: DbSession,
) -> ZentaoImportOut:
    await require_project_access(db, project_id, user, "admin")

    model_config = None
    if body.use_ai:
        model_config = await db.get(ProjectModelConfig, project_id)
        missing = missing_fields(model_config)
        if missing:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "用 AI 加工前请先配置大模型：" + "、".join(missing),
            )
        try:
            await ensure_quota(db, project_id, model_config)
        except RuntimeError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc

    client = await _client(db, project_id)
    async with client:
        try:
            modules = await client.modules(body.product_id)
            rows, _ = await _summaries(
                client, body.product_id, modules, body.module_ids
            )
            if body.skip_bug_cases:
                rows = [row for row in rows if bug_id_of(row) is None]
            total = len(rows)
            rows = rows[: body.max_cases]
            keys = [_case_key(row) for row in rows]
            existing_links = {
                link.external_id: link
                for link in (
                    await db.execute(
                        select(ExternalLink).where(
                            ExternalLink.project_id == project_id,
                            ExternalLink.provider == PROVIDER,
                            ExternalLink.external_type == "case",
                            ExternalLink.external_id.in_(keys),
                        )
                    )
                ).scalars()
            }

            # 详情接口一次要 20ms 左右，串行会拖垮导入；限制并发避免把禅道打满
            semaphore = asyncio.Semaphore(4)

            async def fetch(case_id: str):
                async with semaphore:
                    try:
                        return case_id, await client.testcase(case_id), None
                    except ZentaoError as exc:
                        return case_id, None, str(exc)

            fetched = await asyncio.gather(*(fetch(key) for key in keys))
        except ZentaoError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc

    truncated = total > body.max_cases

    module_map = {str(row.get("id")): row for row in modules}
    module_feature: dict[str, uuid.UUID] = {}
    features = await _features_by_name(db, project_id)
    module_links = await _module_links(db, project_id)
    feature_ids = set(features.values())
    feature_created = 0
    cases_created = 0
    cases_updated = 0
    cases_skipped = 0
    created_keys: list[str] = []
    updated_keys: list[str] = []
    used_names: set[tuple[uuid.UUID, str]] = set(
        (
            await db.execute(
                select(TestCase.feature_id, TestCase.name)
                .join(Feature, Feature.id == TestCase.feature_id)
                .where(Feature.project_id == project_id)
            )
        ).all()
    )

    for key, detail, error in fetched:
        if detail is None or error or detail.get("deleted"):
            cases_skipped += 1
            continue
        module_id = str(detail.get("module") or "0")
        if module_id not in module_map:
            cases_skipped += 1
            continue
        link = existing_links.get(key)
        if link is not None:
            existing_case = await db.get(TestCase, link.local_id)
            if existing_case is not None:
                # 重新导入时把新内容存成新版本，旧 YAML 可从版本历史回滚
                await snapshot_case(
                    db,
                    existing_case,
                    source="backfill",
                    note=f"禅道重新导入 #{key}",
                    user_id=user.id,
                )
                existing_case.yaml_content = yaml_of(detail, existing_case.name)
                existing_case.description = description_of(detail)
                existing_case.priority = priority_of(detail.get("pri"))
                existing_case.defect_ids = key
                existing_case.updated_by = user.id
                link.ai_processed = False
                # 重新导入也是一次内容更新，刷新时间让 AI 队列知道不是人工修改
                link.updated_at = datetime.now(UTC)
                updated_keys.append(key)
                cases_updated += 1
                continue

        feature_id, created = await _ensure_feature(
            db,
            project_id=project_id,
            modules=module_map,
            module_feature=module_feature,
            module_links=module_links,
            feature_ids=feature_ids,
            existing=features,
            module_id=module_id,
            user=user,
        )
        if created:
            feature_created += 1

        name = case_name(str(detail.get("title") or ""), key)
        if (feature_id, name) in used_names:
            suffix = f" [{key}]"
            name = f"{name[: 128 - len(suffix)]}{suffix}"
        used_names.add((feature_id, name))

        yaml_text = yaml_of(detail, name)
        case_id = uuid.uuid4()
        db.add(
            TestCase(
                id=case_id,
                feature_id=feature_id,
                name=name,
                description=description_of(detail),
                yaml_content=yaml_text,
                priority=priority_of(detail.get("pri")),
                # 平台的「缺陷编号」列在排查时用来对禅道编号，直接存来源用例编号
                defect_ids=key,
                created_by=user.id,
            )
        )
        if link is None:
            db.add(
                ExternalLink(
                    project_id=project_id,
                    provider=PROVIDER,
                    external_type="case",
                    external_id=key,
                    local_type="case",
                    local_id=case_id,
                    ai_processed=False,
                )
            )
        else:
            link.local_id = case_id
            link.ai_processed = False
            link.updated_at = datetime.now(UTC)
        created_keys.append(key)
        cases_created += 1

    row = await _row(db, project_id)
    if row is not None:
        row.last_sync_at = datetime.now(UTC)
        row.product_id = body.product_id

    job = None
    if body.use_ai and (created_keys or updated_keys):
        job = await enqueue_job(
            db,
            project_id=project_id,
            product_id=body.product_id,
            module_ids=body.module_ids,
            external_ids=[*created_keys, *updated_keys],
            user_id=user.id,
        )
    await db.commit()

    return ZentaoImportOut(
        features_created=feature_created,
        cases_created=cases_created,
        cases_updated=cases_updated,
        cases_skipped=cases_skipped,
        cases_total=total,
        truncated=truncated,
        ai_queued=job.total if job is not None else 0,
        ai_job_id=job.id if job is not None else None,
    )


@router.get(
    "/api/projects/{project_id}/zentao/ai-jobs/{job_id}",
    response_model=ZentaoAiJobOut,
)
async def get_ai_job(
    project_id: uuid.UUID,
    job_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> ZentaoAiJobOut:
    await require_project_access(db, project_id, user)
    job = await db.get(ZentaoAiJob, job_id)
    if job is None or job.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "AI 加工任务不存在")
    return ZentaoAiJobOut(
        id=job.id,
        status=job.status,
        total=job.total,
        converted=job.converted,
        failed=job.failed,
        error=job.error,
    )


@router.post(
    "/api/projects/{project_id}/zentao/ai-jobs/{job_id}/cancel",
    response_model=ZentaoAiJobOut,
)
async def cancel_ai_job(
    project_id: uuid.UUID,
    job_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> ZentaoAiJobOut:
    """停止后台 AI 加工；已经导入的用例保留，未加工的不再继续。"""
    await require_project_access(db, project_id, user, "admin")
    job = await db.get(ZentaoAiJob, job_id)
    if job is None or job.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "AI 加工任务不存在")
    if job.status in ("queued", "running"):
        job.status = "cancelled"
        job.error = "用户停止"
        await db.commit()
    return ZentaoAiJobOut(
        id=job.id,
        status=job.status,
        total=job.total,
        converted=job.converted,
        failed=job.failed,
        error=job.error,
    )


@router.get(
    "/api/teams/{team_id}/zentao/jobs",
    response_model=list[ZentaoAiJobSummaryOut],
)
async def list_ai_jobs(
    team_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    limit: int = Query(default=100, ge=1, le=300),
) -> list[ZentaoAiJobSummaryOut]:
    await require_team_role(team_id, user, db)
    rows = (
        await db.execute(
            select(
                ZentaoAiJob,
                Project.name,
                User.display_name,
                User.username,
            )
            .join(Project, Project.id == ZentaoAiJob.project_id)
            .outerjoin(User, User.id == ZentaoAiJob.created_by)
            .where(Project.team_id == team_id)
            .order_by(ZentaoAiJob.created_at.desc())
            .limit(limit)
        )
    ).all()
    return [
        ZentaoAiJobSummaryOut(
            id=job.id,
            project_id=job.project_id,
            project_name=name,
            product_id=job.product_id,
            status=job.status,
            total=job.total,
            converted=job.converted,
            failed=job.failed,
            error=job.error,
            created_by=job.created_by,
            created_by_name=display_name or username,
            created_at=job.created_at,
            updated_at=job.updated_at,
        )
        for job, name, display_name, username in rows
    ]


@router.get(
    "/api/projects/{project_id}/zentao/ai-jobs/{job_id}/items",
    response_model=list[ZentaoAiJobItemOut],
)
async def list_ai_job_items(
    project_id: uuid.UUID,
    job_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> list[ZentaoAiJobItemOut]:
    await require_project_access(db, project_id, user)
    job = await db.get(ZentaoAiJob, job_id)
    if job is None or job.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "AI 加工任务不存在")

    external_ids = [str(item) for item in (job.external_ids or [])]
    links = {
        link.external_id: link
        for link in (
            await db.execute(
                select(ExternalLink).where(
                    ExternalLink.project_id == project_id,
                    ExternalLink.provider == PROVIDER,
                    ExternalLink.external_type == "case",
                    ExternalLink.external_id.in_(external_ids[:5000]),
                )
            )
        ).scalars()
    }
    case_ids = [link.local_id for link in links.values()]
    cases = {
        case.id: case
        for case in (
            await db.execute(select(TestCase).where(TestCase.id.in_(case_ids)))
        ).scalars()
    }
    feature_ids = {case.feature_id for case in cases.values()}
    features = {
        feature.id: feature
        for feature in (
            await db.execute(select(Feature).where(Feature.id.in_(feature_ids)))
        ).scalars()
    }
    items: list[ZentaoAiJobItemOut] = []
    for external_id in external_ids:
        link = links.get(external_id)
        case = cases.get(link.local_id) if link is not None else None
        feature = features.get(case.feature_id) if case is not None else None
        items.append(
            ZentaoAiJobItemOut(
                external_id=external_id,
                case_id=case.id if case is not None else None,
                case_name=case.name if case is not None else None,
                feature_id=feature.id if feature is not None else None,
                feature_name=feature.name if feature is not None else None,
                ai_processed=bool(link.ai_processed) if link is not None else False,
            )
        )
    return items


@router.post(
    "/api/projects/{project_id}/zentao/ai-jobs/{job_id}/resume",
    response_model=ZentaoAiJobOut,
)
async def resume_ai_job(
    project_id: uuid.UUID,
    job_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> ZentaoAiJobOut:
    """恢复被停止或失败的加工任务；已处理的用例会自动跳过。"""
    await require_project_access(db, project_id, user, "admin")
    job = await db.get(ZentaoAiJob, job_id)
    if job is None or job.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "AI 加工任务不存在")
    if job.status not in ("failed", "cancelled"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "只有已停止或失败的任务可以恢复")
    job.status = "queued"
    job.error = None
    await db.commit()
    return ZentaoAiJobOut(
        id=job.id,
        status=job.status,
        total=job.total,
        converted=job.converted,
        failed=job.failed,
        error=job.error,
    )
