"""In der Web-App gepflegte Einstellungen (Tabelle ``app_settings``)."""

from __future__ import annotations

import secrets
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AppSetting

DEFAULT_OIDC: dict[str, Any] = {
    "enabled": False,
    "discovery_url": "",  # Realm-URL, z. B. https://sso.example.org/realms/home
    "client_id": "",
    "client_secret": "",  # wird nie an das Frontend zurückgegeben
    "provider_label": "Keycloak",
    "admin_role": "rowrun-admin",  # Realm-/Client-Rolle oder Gruppe
    "user_role": "rowrun-user",  # leer = jedes Keycloak-Konto darf sich anmelden
    "scopes": "openid profile email",
}


async def get_value(db: AsyncSession, key: str, default: Any = None) -> Any:
    row = await db.get(AppSetting, key)
    return row.value if row is not None else default


async def set_value(db: AsyncSession, key: str, value: Any) -> None:
    row = await db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=value))
    else:
        row.value = value


async def get_oidc(db: AsyncSession) -> dict[str, Any]:
    stored = await get_value(db, "oidc", {}) or {}
    return {**DEFAULT_OIDC, **stored}


async def get_public_base_url(db: AsyncSession) -> str:
    return (await get_value(db, "public_base_url", "") or "").rstrip("/")


async def get_treadmill_control(db: AsyncSession) -> bool:
    """Darf die App das Laufband steuern? (Admin-Schalter, Standard: an)"""
    return bool(await get_value(db, "treadmill_control", True))


async def get_local_lan_only(db: AsyncSession) -> bool:
    """Lokale Konten nur aus dem Heimnetz (Standard: an)."""
    return bool(await get_value(db, "local_login_lan_only", True))


def redirect_uri(base_url: str) -> str:
    return f"{base_url.rstrip('/')}/login" if base_url else ""


async def ensure_jwt_secret(db: AsyncSession) -> str:
    """Signaturschlüssel für App-Tokens: beim ersten Start erzeugt und gespeichert."""
    secret = await get_value(db, "jwt_secret")
    if not secret:
        secret = secrets.token_urlsafe(48)
        await set_value(db, "jwt_secret", secret)
    return secret


def oidc_usable(cfg: dict[str, Any], base_url: str) -> bool:
    return bool(cfg.get("enabled") and cfg.get("discovery_url") and cfg.get("client_id") and base_url)


async def get_video_source(db: AsyncSession) -> dict[str, Any]:
    """NAS-Freigabe mit den Trainingsvideos (siehe app.video_source)."""
    from app.video_source import DEFAULT_SOURCE

    stored = await get_value(db, "video_source", {}) or {}
    return {**DEFAULT_SOURCE, **stored}
