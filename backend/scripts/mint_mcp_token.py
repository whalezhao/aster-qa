"""给不支持 OAuth 自动发现的 MCP 客户端手工签发访问令牌。

用法（在 backend/ 下，脚本方式跑要带 PYTHONPATH）：
    PYTHONPATH=. uv run python scripts/mint_mcp_token.py <用户名> [scope ...]

有效期取 OAUTH_ACCESS_TOKEN_SECONDS，长期令牌这样签：
    OAUTH_ACCESS_TOKEN_SECONDS=2592000 PYTHONPATH=. uv run python scripts/mint_mcp_token.py admin

输出的 token 直接填进客户端的 Authorization 头：
    {"Authorization": "Bearer <token>"}
令牌与网页登录同权限（token scope ∩ 团队角色），撤销直接删 oauth_tokens 里那行。
"""

import asyncio
import sys

from sqlalchemy import select

from app.db import SessionLocal
from app.models import User
from app.oauth import DEFAULT_SCOPES, _issue_tokens, resource_url

CLIENT_ID = "aster-qa-pat"


async def main(username: str, scopes: list[str]) -> None:
    async with SessionLocal() as db:
        user = (await db.execute(select(User).where(User.username == username))).scalar_one_or_none()
        if user is None:
            sys.exit(f"用户不存在：{username}")
        if not user.is_active:
            sys.exit(f"账号已停用：{username}")
        token, _ = await _issue_tokens(
            db,
            user_id=user.id,
            client_id=CLIENT_ID,
            scopes=scopes,
            resource=resource_url(),
        )
        await db.commit()
    print(f"用户：{user.username}（{user.display_name}）")
    print(f"scope：{' '.join(scopes)}")
    print(f"access_token：{token.access_token}")
    print(f"expires_in：{token.expires_in} 秒")
    print(f"refresh_token：{token.refresh_token}")
    print("\n填入客户端的请求头：")
    print(f'{{"Authorization": "Bearer {token.access_token}"}}')


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    chosen = sys.argv[2:] or list(DEFAULT_SCOPES)
    asyncio.run(main(sys.argv[1], chosen))