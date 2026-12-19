"""Passwörter, App-Tokens und OIDC-State (Muster aus cura-stro)."""

from datetime import datetime, timedelta, timezone

import bcrypt
from jose import JWTError, jwt

from app.config import get_settings

ALGORITHM = "HS256"
_secret: str | None = None


def set_secret(secret: str) -> None:
    global _secret
    _secret = secret


def _key() -> str:
    if not _secret:
        raise RuntimeError("JWT-Schlüssel ist nicht initialisiert")
    return _secret


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), hashed.encode())
    except (ValueError, TypeError):
        return False


def _encode(data: dict, kind: str, delta: timedelta) -> str:
    payload = {**data, "type": kind, "exp": datetime.now(timezone.utc) + delta}
    return jwt.encode(payload, _key(), algorithm=ALGORITHM)


def create_access_token(data: dict) -> str:
    return _encode(data, "access", timedelta(minutes=get_settings().access_token_minutes))


def create_refresh_token(data: dict) -> str:
    return _encode(data, "refresh", timedelta(days=get_settings().refresh_token_days))


def create_state_token(nonce: str) -> str:
    """Signierter OIDC-State mit Nonce: CSRF- und Replay-Schutz ohne Server-Session."""
    return _encode({"nonce": nonce}, "oidc_state", timedelta(minutes=10))


def decode_token(token: str, kind: str) -> dict | None:
    try:
        payload = jwt.decode(token, _key(), algorithms=[ALGORITHM])
    except JWTError:
        return None
    return payload if payload.get("type") == kind else None


def create_media_token(user_id: str) -> str:
    """Kurzlebiges Token für Video-Streams: <video> kann keinen Authorization-Header senden."""
    return _encode({"sub": user_id}, "media", timedelta(hours=12))
