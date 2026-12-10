"""个人访问令牌：给 MCP 客户端、脚本这类长期调用方自己签发和撤销。

和团队级 CI Token 的区别是「身份」——这里签出来的令牌就是你本人，
权限口径与网页登录完全一致（scope ∩ 你在各团队里的角色）。
"""

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from ..deps import CurrentUser, DbSession
from ..models import UserToken
from ..oauth import _hash, _new_token
from ..schemas import UserTokenCreated, UserTokenIn, UserTokenOut

router = APIRouter(tags=["user-tokens"])

PREFIX = "aqp_"
MAX_TOKENS = 20


def _out(row: UserToken) -> UserTokenOut:
    return UserTokenOut(
        id=row.id,
        name=row.name,
        token_prefix=row.token_prefix,
        scopes=row.scopes,
        expires_at=row.expires_at,
        last_used_at=row.last_used_at,
        revoked_at=row.revoked_at,
        created_at=row.created_at,
    )


@router.get("/api/me/tokens", response_model=list[UserTokenOut])
async def list_tokens(user: CurrentUser, db: DbSession) -> list[UserTokenOut]:
    rows = list(
        (
            await db.execute(
                select(UserToken)
                .where(UserToken.user_id == user.id)
                .order_by(UserToken.created_at.desc())
            )
        ).scalars()
    )
    return [_out(row) for row in rows]


@router.post("/api/me/tokens", response_model=UserTokenCreated, status_code=201)
async def create_token(body: UserTokenIn, user: CurrentUser, db: DbSession) -> UserTokenCreated:
    active = (
        await db.execute(
            select(UserToken.id)
            .where(UserToken.user_id == user.id, UserToken.revoked_at.is_(None))
            .limit(MAX_TOKENS)
        )
    ).all()
    if len(active) >= MAX_TOKENS:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, f"最多同时保留 {MAX_TOKENS} 个未撤销的令牌"
        )
    plain = f"{PREFIX}{_new_token()}"
    expires_at = (
        datetime.now(UTC) + timedelta(days=body.expires_in_days)
        if body.expires_in_days
        else None
    )
    row = UserToken(
        user_id=user.id,
        name=body.name.strip(),
        token_hash=_hash(plain),
        token_prefix=plain[:12],
        scopes="qa:read qa:run qa:write",
        expires_at=expires_at,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    # 明文只在这一刻返回，之后库里只有哈希
    return UserTokenCreated(**_out(row).model_dump(), token=plain)


@router.delete("/api/me/tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_token(token_id: uuid.UUID, user: CurrentUser, db: DbSession) -> None:
    row = await db.get(UserToken, token_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "令牌不存在")
    if row.revoked_at is None:
        row.revoked_at = datetime.now(UTC)
        await db.commit()