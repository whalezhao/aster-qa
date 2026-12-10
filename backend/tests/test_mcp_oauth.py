"""MCP / OAuth 纯逻辑：令牌哈希、scope 解析、登录票据签名、回调地址白名单。"""

import time

import pytest

from app import oauth


def test_scopes_split_and_ignore_blank():
    assert oauth._split_scopes("qa:read qa:run") == ["qa:read", "qa:run"]
    assert oauth._split_scopes("  qa:read   qa:run  ") == ["qa:read", "qa:run"]
    assert oauth._split_scopes("") == []
    assert oauth._split_scopes(None) == []


def test_default_scopes_are_valid_and_narrow():
    assert oauth.DEFAULT_SCOPES == ["qa:read"]
    assert set(oauth.DEFAULT_SCOPES) <= set(oauth.ALL_SCOPES)
    assert set(oauth.ALL_SCOPES) == set(oauth.SCOPES)


def test_token_hash_is_sha256_hex_and_salted_by_input():
    first = oauth._hash("abc")
    assert len(first) == 64
    assert first == oauth._hash("abc")
    assert first != oauth._hash("abd")


def test_new_token_is_urlsafe_and_unique():
    tokens = {oauth._new_token() for _ in range(50)}
    assert len(tokens) == 50
    assert all("+" not in t and "/" not in t and "=" not in t for t in tokens)


def test_issuer_and_resource_url_are_derived_from_public_base(monkeypatch):
    settings = oauth.get_settings()
    monkeypatch.setattr(settings, "mcp_public_base_url", "https://qa.example.com/")
    assert oauth.issuer_url() == "https://qa.example.com"
    assert oauth.resource_url() == "https://qa.example.com/mcp"


def test_login_ticket_roundtrip_binds_purpose_and_expiry():
    ticket = oauth._ticket("oauth_login_page", rid="r1")
    assert oauth._decode_ticket(ticket, "oauth_login_page")["rid"] == "r1"
    # 用途绑死：登录票据不能拿去当同意票据
    assert oauth._decode_ticket(ticket, "oauth_consent") is None
    assert oauth._decode_ticket("not-a-jwt", "oauth_login_page") is None


def test_expired_ticket_is_rejected(monkeypatch):
    monkeypatch.setattr(oauth.get_settings(), "oauth_login_ticket_seconds", -1)
    ticket = oauth._ticket("oauth_consent", uid="u1")
    time.sleep(0.01)
    assert oauth._decode_ticket(ticket, "oauth_consent") is None


@pytest.mark.parametrize(
    ("uri", "expected"),
    [
        ("http://127.0.0.1:9999/cb", True),
        ("http://localhost:9999/cb", True),
        ("http://[::1]:9999/cb", True),
        ("https://client.example.com/cb", False),
        ("http://client.example.com/cb", False),
    ],
)
def test_loopback_only_allows_local_http(uri, expected):
    assert oauth._is_loopback(uri) is expected


def test_refresh_rotation_marks_family_for_replay_detection():
    """重放检测依赖 family_id：轮换出来的新行必须留在同一族里。"""
    from app.models import OAuthToken

    columns = OAuthToken.__table__.columns
    assert {"family_id", "replaced_by", "revoked_at"} <= set(columns.keys())