"""远程 MCP 的 OAuth 2.1 授权服务器。

为什么是「自建 AS + 不透明令牌」而不是给别人发 JWT：

- MCP 规范要求客户端发现 issuer、走授权码 + PKCE、令牌带 resource（RFC 8707），
  并把 MCP server 当作 OAuth resource server 校验 audience。自建 AS 满足这套，
  网页登录的老 JWT 完全不用动 —— 两条鉴权路径彼此独立。
- 令牌存 SHA-256 不签名：撤销是一次 UPDATE，不用等过期，也不用轮换签名密钥。
- MCP 工具和 REST 接口在同一个进程里，工具直接调服务层，不存在「把客户端令牌
  透传给上游」的问题（规范明令禁止的那种）。

登录/同意页是服务端渲染的两张表单，没有前端路由参与：MCP 客户端打开的是浏览器，
不是我们自己的 SPA。
"""

import hashlib
import html
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode

import jwt
from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizationParams,
    AuthorizeError,
    OAuthAuthorizationServerProvider,
    RefreshToken,
    RegistrationError,
    TokenError,
    construct_redirect_uri,
)
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from sqlalchemy import select, update
from starlette.requests import Request
from starlette.responses import HTMLResponse, RedirectResponse, Response

from .api.auth import _clear, _hit
from .config import get_settings
from .db import SessionLocal
from .models import OAuthAuthorization, OAuthClient, OAuthConsent, User, UserToken
from .models import OAuthToken as OAuthTokenRow
from .security import ALGORITHM, verify_password

# scope 是「能做什么」，团队角色是「能看哪个团队的数据」，两者取交集才是实际权限。
SCOPES: dict[str, str] = {
    "qa:read": "查看团队、项目、功能、用例、执行记录与报告",
    "qa:run": "触发任务执行、重跑失败用例、取消执行",
    "qa:write": "新建和修改功能与用例",
    "qa:admin": "团队与成员管理（暂未开放对应工具）",
}
DEFAULT_SCOPES = ["qa:read"]
ALL_SCOPES = list(SCOPES)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _new_token() -> str:
    return secrets.token_urlsafe(32)


def _now() -> datetime:
    return datetime.now(UTC)


def issuer_url() -> str:
    return get_settings().mcp_public_base_url.rstrip("/")


def resource_url() -> str:
    return f"{issuer_url()}/mcp"


def _split_scopes(raw: str | None) -> list[str]:
    return [item for item in (raw or "").split() if item]


# --------------------------------------------------------------------------- provider


class AsterOAuthProvider(OAuthAuthorizationServerProvider):
    """SDK 只负责协议细节（PKCE 校验、错误响应），状态全在我们库里。"""

    # ------------------------------------------------------------------ 客户端

    async def get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        async with SessionLocal() as db:
            row = await db.get(OAuthClient, client_id)
        if row is None or row.disabled:
            return None
        return OAuthClientInformationFull(
            client_id=row.client_id,
            client_secret=row.client_secret,
            client_name=row.client_name,
            redirect_uris=row.redirect_uris,
            grant_types=row.grant_types,
            token_endpoint_auth_method=row.token_endpoint_auth_method,
            scope=row.scopes,
        )

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        redirect_uris = [str(uri) for uri in (client_info.redirect_uris or [])]
        if not redirect_uris:
            raise RegistrationError("invalid_redirect_uri", "redirect_uris 不能为空")
        for uri in redirect_uris:
            # 回调地址只能走 https，本机回环允许 http（原生客户端的常见形态）
            if not (uri.startswith("https://") or _is_loopback(uri)):
                raise RegistrationError("invalid_redirect_uri", f"回调地址必须是 https 或本机：{uri}")
        grant_types = [g for g in (client_info.grant_types or []) if g in {"authorization_code", "refresh_token"}]
        if "authorization_code" not in grant_types:
            grant_types.append("authorization_code")
        async with SessionLocal() as db:
            db.add(
                OAuthClient(
                    client_id=client_info.client_id,
                    client_secret=client_info.client_secret,
                    client_name=client_info.client_name,
                    redirect_uris=redirect_uris,
                    grant_types=grant_types,
                    token_endpoint_auth_method=client_info.token_endpoint_auth_method,
                    scopes=client_info.scope,
                )
            )
            await db.commit()

    # ------------------------------------------------------------------ 授权

    async def authorize(
        self, client: OAuthClientInformationFull, params: AuthorizationParams
    ) -> str:
        scopes = params.scopes or _split_scopes(client.scope) or DEFAULT_SCOPES
        unknown = set(scopes) - set(ALL_SCOPES)
        if unknown:
            raise AuthorizeError("invalid_scope", f"不支持的 scope：{', '.join(sorted(unknown))}")
        async with SessionLocal() as db:
            row = OAuthAuthorization(
                client_id=client.client_id,
                scopes=" ".join(scopes),
                redirect_uri=str(params.redirect_uri),
                redirect_uri_provided_explicitly=params.redirect_uri_provided_explicitly,
                code_challenge=params.code_challenge,
                resource=params.resource,
                state=params.state,
                status="pending",
                expires_at=_now()
                + timedelta(seconds=get_settings().oauth_login_ticket_seconds),
            )
            db.add(row)
            await db.commit()
            request_id = str(row.id)
        return f"{issuer_url()}/oauth/login?{urlencode({'request_id': request_id})}"

    async def load_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: str
    ) -> AuthorizationCode | None:
        async with SessionLocal() as db:
            row = (
                await db.execute(
                    select(OAuthAuthorization).where(
                        OAuthAuthorization.code_hash == _hash(authorization_code),
                        OAuthAuthorization.client_id == client.client_id,
                        OAuthAuthorization.status == "approved",
                    )
                )
            ).scalar_one_or_none()
        if row is None or row.used_at is not None:
            return None
        return AuthorizationCode(
            code=authorization_code,
            scopes=_split_scopes(row.scopes),
            expires_at=row.expires_at.timestamp(),
            client_id=row.client_id,
            code_challenge=row.code_challenge,
            redirect_uri=row.redirect_uri,
            redirect_uri_provided_explicitly=row.redirect_uri_provided_explicitly,
            resource=row.resource,
            subject=str(row.user_id) if row.user_id else None,
        )

    async def exchange_authorization_code(
        self, _client: OAuthClientInformationFull, authorization_code: AuthorizationCode
    ) -> OAuthToken:
        async with SessionLocal() as db:
            row = (
                await db.execute(
                    select(OAuthAuthorization)
                    .where(
                        OAuthAuthorization.code_hash == _hash(authorization_code.code),
                        OAuthAuthorization.status == "approved",
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if row is None or row.user_id is None or row.used_at is not None:
                raise TokenError("invalid_grant", "授权码已使用或已失效")
            row.status = "used"
            row.used_at = _now()
            issued, _ = await _issue_tokens(
                db,
                user_id=row.user_id,
                client_id=row.client_id,
                scopes=_split_scopes(row.scopes),
                resource=row.resource,
            )
            await db.commit()
            return issued

    # ------------------------------------------------------------------ 刷新

    async def load_refresh_token(
        self, _client: OAuthClientInformationFull, refresh_token: str
    ) -> RefreshToken | None:
        async with SessionLocal() as db:
            row = (
                await db.execute(
                    select(OAuthTokenRow).where(
                        OAuthTokenRow.refresh_hash == _hash(refresh_token)
                    )
                )
            ).scalar_one_or_none()
            if row is None:
                return None
            if row.revoked_at is not None:
                # 已轮换掉的 refresh 又被使用：按重放处理，撤掉整族
                await _revoke_family(db, row.family_id)
                await db.commit()
                return None
        return RefreshToken(
            token=refresh_token,
            client_id=row.client_id,
            scopes=_split_scopes(row.scopes),
            expires_at=int(row.refresh_expires_at.timestamp()) if row.refresh_expires_at else None,
            resource=row.resource,
            subject=str(row.user_id),
        )

    async def exchange_refresh_token(
        self,
        _client: OAuthClientInformationFull,
        refresh_token: RefreshToken,
        scopes: list[str],
    ) -> OAuthToken:
        async with SessionLocal() as db:
            row = (
                await db.execute(
                    select(OAuthTokenRow)
                    .where(OAuthTokenRow.refresh_hash == _hash(refresh_token.token))
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if row is None or row.revoked_at is not None:
                raise TokenError("invalid_grant", "refresh token 已失效")
            issued, new_id = await _issue_tokens(
                db,
                user_id=row.user_id,
                client_id=row.client_id,
                scopes=scopes or _split_scopes(row.scopes),
                resource=row.resource,
                family_id=row.family_id,
            )
            row.revoked_at = _now()
            row.replaced_by = new_id
            await db.commit()
            return issued

    # ------------------------------------------------------------------ 令牌

    async def load_access_token(self, token: str) -> AccessToken | None:
        return await verify_access_token(token)

    async def revoke_token(self, token: AccessToken | RefreshToken) -> None:
        async with SessionLocal() as db:
            digest = _hash(token.token)
            await db.execute(
                update(OAuthTokenRow)
                .where(
                    (OAuthTokenRow.access_hash == digest)
                    | (OAuthTokenRow.refresh_hash == digest)
                )
                .values(revoked_at=_now())
            )
            await db.commit()


class DatabaseTokenVerifier:
    """/mcp 的 Bearer 校验：查库 + 校验用户仍然可用。"""

    async def verify_token(self, token: str) -> AccessToken | None:
        return await verify_access_token(token)


async def verify_access_token(token: str) -> AccessToken | None:
    async with SessionLocal() as db:
        row = (
            await db.execute(
                select(OAuthTokenRow).where(OAuthTokenRow.access_hash == _hash(token))
            )
        ).scalar_one_or_none()
        if row is not None:
            if row.revoked_at is not None or row.access_expires_at <= _now():
                return None
            user = await db.get(User, row.user_id)
            if user is None or not user.is_active:
                return None
            # 每个请求写一次 last_used_at：MCP 的调用频率不高，够用
            row.last_used_at = _now()
            await db.commit()
            return AccessToken(
                token=token,
                client_id=row.client_id,
                scopes=_split_scopes(row.scopes),
                expires_at=int(row.access_expires_at.timestamp()),
                resource=row.resource,
                subject=str(row.user_id),
            )
    # 不是 OAuth 令牌，再看是不是人员页签的个人令牌
    return await _verify_user_token(token)


async def _verify_user_token(token: str) -> AccessToken | None:
    """个人访问令牌（人员页自助签发）：不在 oauth_tokens 里，单独一批。

    resource 固定成当前配置的 MCP 地址，这样 audience 校验和 OAuth 令牌走同一套。
    """
    async with SessionLocal() as db:
        row = (
            await db.execute(select(UserToken).where(UserToken.token_hash == _hash(token)))
        ).scalar_one_or_none()
        if row is None or row.revoked_at is not None:
            return None
        if row.expires_at is not None and row.expires_at <= _now():
            return None
        user = await db.get(User, row.user_id)
        if user is None or not user.is_active:
            return None
        row.last_used_at = _now()
        await db.commit()
        return AccessToken(
            token=token,
            client_id="personal-token",
            scopes=_split_scopes(row.scopes),
            expires_at=int(row.expires_at.timestamp()) if row.expires_at else 0,
            resource=resource_url(),
            subject=str(row.user_id),
        )


async def _issue_tokens(
    db,
    *,
    user_id: uuid.UUID,
    client_id: str,
    scopes: list[str],
    resource: str | None,
    family_id: uuid.UUID | None = None,
) -> tuple[OAuthToken, uuid.UUID]:
    settings = get_settings()
    access = _new_token()
    refresh = _new_token()
    access_expires = _now() + timedelta(seconds=settings.oauth_access_token_seconds)
    refresh_expires = _now() + timedelta(days=settings.oauth_refresh_token_days)
    row = OAuthTokenRow(
        family_id=family_id or uuid.uuid4(),
        client_id=client_id,
        user_id=user_id,
        scopes=" ".join(scopes),
        resource=resource,
        access_hash=_hash(access),
        refresh_hash=_hash(refresh),
        access_expires_at=access_expires,
        refresh_expires_at=refresh_expires,
    )
    db.add(row)
    await db.flush()
    return (
        OAuthToken(
            access_token=access,
            expires_in=settings.oauth_access_token_seconds,
            scope=" ".join(scopes),
            refresh_token=refresh,
        ),
        row.id,
    )


async def _revoke_family(db, family_id: uuid.UUID) -> None:
    await db.execute(
        update(OAuthTokenRow)
        .where(OAuthTokenRow.family_id == family_id, OAuthTokenRow.revoked_at.is_(None))
        .values(revoked_at=_now())
    )


def _is_loopback(uri: str) -> bool:
    return uri.startswith(("http://127.0.0.1", "http://localhost", "http://[::1]"))


# --------------------------------------------------------------------------- 登录 / 同意页


def _ticket(purpose: str, **claims) -> str:
    payload = {
        **claims,
        "purpose": purpose,
        "exp": _now() + timedelta(seconds=get_settings().oauth_login_ticket_seconds),
    }
    return jwt.encode(payload, get_settings().secret_key, algorithm=ALGORITHM)


def _decode_ticket(token: str, purpose: str) -> dict | None:
    try:
        payload = jwt.decode(token, get_settings().secret_key, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
    return payload if payload.get("purpose") == purpose else None


async def _load_pending(request_id: str) -> OAuthAuthorization | None:
    try:
        rid = uuid.UUID(request_id)
    except (ValueError, TypeError):
        return None
    async with SessionLocal() as db:
        row = await db.get(OAuthAuthorization, rid)
    if row is None or row.status != "pending" or row.expires_at <= _now():
        return None
    return row


async def _client_name(client_id: str) -> str:
    async with SessionLocal() as db:
        client = await db.get(OAuthClient, client_id)
    return (client.client_name if client and client.client_name else client_id)[:80]


_PAGE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · Aster QA</title>
<style>
 :root {{ color-scheme: light; }}
 * {{ box-sizing: border-box; }}
 body {{ margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
        background:#f5f6f8; color:#1f2329;
        font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }}
 .card {{ width:min(420px,calc(100vw - 32px)); background:#fff; border-radius:16px; padding:32px;
          box-shadow:0 12px 32px rgba(15,23,42,.08); }}
 .brand {{ display:flex; align-items:center; gap:10px; margin-bottom:24px; font-weight:600; }}
 .dot {{ width:28px; height:28px; border-radius:8px; background:linear-gradient(135deg,#4f7cff,#8b5cf6); }}
 h1 {{ font-size:19px; margin:0 0 8px; }}
 p {{ margin:0 0 16px; color:#5c6370; font-size:14px; line-height:1.6; }}
 label {{ display:block; font-size:13px; color:#3d4450; margin:14px 0 6px; }}
 input[type=text], input[type=password] {{
   width:100%; padding:10px 12px; border:1px solid #d9dce3; border-radius:10px; font-size:14px; }}
 input:focus {{ outline:none; border-color:#4f7cff; box-shadow:0 0 0 3px rgba(79,124,255,.15); }}
 button {{ width:100%; margin-top:20px; padding:11px; border:0; border-radius:10px; font-size:14px;
           font-weight:600; cursor:pointer; }}
 .primary {{ background:#1f2329; color:#fff; }}
 .ghost {{ background:#f0f1f4; color:#1f2329; margin-top:10px; }}
 .scopes {{ margin:0 0 16px; padding:0; list-style:none; font-size:13px; color:#3d4450; }}
 .scopes li {{ padding:8px 12px; background:#f7f8fa; border-radius:8px; margin-bottom:8px; }}
 .err {{ color:#c0392b; font-size:13px; margin:0 0 8px; }}
 .muted {{ font-size:12px; color:#8a909b; margin-top:16px; }}
</style></head><body><div class="card">
 <div class="brand"><span class="dot"></span><span>Aster QA</span></div>
 {body}
</div></body></html>"""


def _page(title: str, body: str, status_code: int = 200) -> HTMLResponse:
    return HTMLResponse(
        _PAGE.format(title=html.escape(title), body=body),
        status_code=status_code,
        headers={"Cache-Control": "no-store"},
    )


def _error_page(message: str, status_code: int = 400) -> HTMLResponse:
    return _page(
        "授权失败",
        f"<h1>授权失败</h1><p>{html.escape(message)}</p>",
        status_code,
    )


async def login_page(request: Request) -> Response:
    request_id = request.query_params.get("request_id", "")
    row = await _load_pending(request_id)
    if row is None:
        return _error_page("这次授权请求已过期，请回到 MCP 客户端重新发起。")
    name = await _client_name(row.client_id)
    ticket = _ticket("oauth_login_page", rid=str(row.id))
    body = f"""
 <h1>登录 Aster QA</h1>
 <p><b>{html.escape(name)}</b> 想以你的身份访问 Aster QA。</p>
 <form method="post" action="/oauth/login">
   <input type="hidden" name="request_id" value="{html.escape(str(row.id))}">
   <input type="hidden" name="ticket" value="{html.escape(ticket)}">
   <label for="u">用户名</label>
   <input id="u" type="text" name="username" autocomplete="username" autofocus required>
   <label for="p">密码</label>
   <input id="p" type="password" name="password" autocomplete="current-password" required>
   <button class="primary" type="submit">登录并继续</button>
 </form>
 <p class="muted">用的是你平时登录 Aster QA 的账号，不是 MCP 客户端自己的凭证。</p>"""
    return _page("登录", body)


async def login_submit(request: Request) -> Response:
    form = await request.form()
    request_id = str(form.get("request_id", ""))
    ticket = str(form.get("ticket", ""))
    username = str(form.get("username", "")).strip()
    password = str(form.get("password", ""))

    if _decode_ticket(ticket, "oauth_login_page") is None:
        return _error_page("表单已过期，请重新打开授权页。")
    row = await _load_pending(request_id)
    if row is None:
        return _error_page("这次授权请求已过期，请回到 MCP 客户端重新发起。")

    # 和网页登录共用一套内存限流：同一 IP 20 次/分钟，同一账号 5 次/分钟
    client_ip = request.client.host if request.client else "unknown"
    account_key = f"oauth-login:{client_ip}:{username}"
    if not _hit(f"oauth-login-ip:{client_ip}", 20) or not _hit(account_key, 5):
        return _error_page("尝试过于频繁，请 1 分钟后再试。", 429)

    async with SessionLocal() as db:
        user = (
            await db.execute(select(User).where(User.username == username))
        ).scalar_one_or_none()
    if user is None or not verify_password(password, user.password_hash):
        name = await _client_name(row.client_id)
        ticket = _ticket("oauth_login_page", rid=str(row.id))
        body = f"""
 <h1>登录 Aster QA</h1>
 <p><b>{html.escape(name)}</b> 想以你的身份访问 Aster QA。</p>
 <p class="err">用户名或密码错误</p>
 <form method="post" action="/oauth/login">
   <input type="hidden" name="request_id" value="{html.escape(str(row.id))}">
   <input type="hidden" name="ticket" value="{html.escape(ticket)}">
   <label for="u">用户名</label>
   <input id="u" type="text" name="username" value="{html.escape(username)}" required>
   <label for="p">密码</label>
   <input id="p" type="password" name="password" required autofocus>
   <button class="primary" type="submit">登录并继续</button>
 </form>"""
        return _page("登录", body, 401)
    if not user.is_active:
        return _error_page("账号已停用。", 403)
    _clear(account_key)

    if await _has_consent(user.id, row.client_id, _split_scopes(row.scopes)):
        return await _approve(row.id, user.id)
    return await _consent_page(row, user, _ticket("oauth_consent", rid=str(row.id), uid=str(user.id)))


async def _has_consent(user_id: uuid.UUID, client_id: str, scopes: list[str]) -> bool:
    async with SessionLocal() as db:
        row = await db.get(OAuthConsent, (user_id, client_id))
    return row is not None and set(scopes).issubset(set(_split_scopes(row.scopes)))


async def _consent_page(row: OAuthAuthorization, user: User, ticket: str) -> HTMLResponse:
    name = await _client_name(row.client_id)
    items = "".join(
        f"<li><b>{html.escape(scope)}</b> · {html.escape(SCOPES.get(scope, ''))}</li>"
        for scope in _split_scopes(row.scopes)
    )
    body = f"""
 <h1>允许 {html.escape(name)} 访问？</h1>
 <p>以 <b>{html.escape(user.display_name or user.username)}</b> 的身份，这个客户端将可以：</p>
 <ul class="scopes">{items}</ul>
 <p class="muted">实际能看到的数据仍受你在各团队里的角色限制。</p>
 <form method="post" action="/oauth/consent">
   <input type="hidden" name="ticket" value="{html.escape(ticket)}">
   <button class="primary" name="decision" value="approve" type="submit">允许</button>
   <button class="ghost" name="decision" value="deny" type="submit">拒绝</button>
 </form>"""
    return _page("授权", body)


async def consent_submit(request: Request) -> Response:
    form = await request.form()
    payload = _decode_ticket(str(form.get("ticket", "")), "oauth_consent")
    if payload is None:
        return _error_page("表单已过期，请重新打开授权页。")
    decision = str(form.get("decision", ""))
    row = await _load_pending(str(payload.get("rid", "")))
    if row is None:
        return _error_page("这次授权请求已过期，请回到 MCP 客户端重新发起。")
    user_id = uuid.UUID(str(payload.get("uid")))
    if decision != "approve":
        return _deny(row)
    async with SessionLocal() as db:
        consent = await db.get(OAuthConsent, (user_id, row.client_id))
        scopes = _split_scopes(row.scopes)
        if consent is None:
            db.add(OAuthConsent(user_id=user_id, client_id=row.client_id, scopes=" ".join(scopes)))
        else:
            consent.scopes = " ".join(sorted(set(_split_scopes(consent.scopes)) | set(scopes)))
        await db.commit()
    return await _approve(row.id, user_id)


async def _approve(request_id: uuid.UUID, user_id: uuid.UUID) -> Response:
    code = _new_token()
    async with SessionLocal() as db:
        row = (
            await db.execute(
                select(OAuthAuthorization)
                .where(OAuthAuthorization.id == request_id)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if row is None or row.status != "pending":
            return _error_page("这次授权请求已失效，请回到 MCP 客户端重新发起。")
        row.status = "approved"
        row.user_id = user_id
        row.code_hash = _hash(code)
        row.expires_at = _now() + timedelta(seconds=get_settings().oauth_code_seconds)
        redirect_uri = row.redirect_uri
        state = row.state
        await db.commit()
    target = construct_redirect_uri(redirect_uri, code=code, state=state, iss=issuer_url())
    return RedirectResponse(target, status_code=302, headers={"Cache-Control": "no-store"})


async def _deny(row: OAuthAuthorization) -> Response:
    async with SessionLocal() as db:
        db_row = await db.get(OAuthAuthorization, row.id)
        if db_row is not None and db_row.status == "pending":
            db_row.status = "denied"
            await db.commit()
    target = construct_redirect_uri(
        row.redirect_uri,
        error="access_denied",
        error_description="用户拒绝了授权",
        state=row.state,
        iss=issuer_url(),
    )
    return RedirectResponse(target, status_code=302, headers={"Cache-Control": "no-store"})


# --------------------------------------------------------------------------- 撤销 / 审计


async def revoke_user_tokens(user_id: uuid.UUID) -> None:
    async with SessionLocal() as db:
        await db.execute(
            update(OAuthTokenRow)
            .where(OAuthTokenRow.user_id == user_id, OAuthTokenRow.revoked_at.is_(None))
            .values(revoked_at=_now())
        )
        await db.commit()

async def login_route(request: Request) -> Response:
    """GET 出登录表单，POST 提交 —— SDK 的 custom_route 只挂一个端点。"""
    if request.method == "POST":
        return await login_submit(request)
    return await login_page(request)
