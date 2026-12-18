"""Einstellungen aus der Web-App: öffentliche Adresse und Keycloak (nur Admins)."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app import oidc
from app.db import get_db
from app.deps import require_admin
from app.models import User
from app.settings_store import get_local_lan_only, get_oidc, get_public_base_url, redirect_uri, set_value

router = APIRouter(prefix="/api/settings", tags=["settings"])


class OidcIn(BaseModel):
    enabled: bool = False
    discovery_url: str = ""
    client_id: str = ""
    client_secret: str | None = None  # None = unverändert lassen, "" = löschen
    provider_label: str = "Keycloak"
    admin_role: str = ""
    user_role: str = ""


class SettingsIn(BaseModel):
    public_base_url: str = ""
    local_login_lan_only: bool = True
    oidc: OidcIn


class TestIn(BaseModel):
    discovery_url: str


async def _out(db: AsyncSession) -> dict:
    cfg = await get_oidc(db)
    base = await get_public_base_url(db)
    return {
        "public_base_url": base,
        "redirect_uri": redirect_uri(base),
        "local_login_lan_only": await get_local_lan_only(db),
        "oidc": {
            "enabled": cfg["enabled"],
            "discovery_url": cfg["discovery_url"],
            "client_id": cfg["client_id"],
            "client_secret_set": bool(cfg.get("client_secret")),
            "provider_label": cfg["provider_label"],
            "admin_role": cfg["admin_role"],
            "user_role": cfg["user_role"],
        },
    }


def _check_url(value: str, field: str) -> str:
    value = value.strip().rstrip("/")
    if value and not value.startswith(("http://", "https://")):
        raise HTTPException(status_code=422, detail=f"{field} muss mit http:// oder https:// beginnen")
    return value


@router.get("")
async def get_settings(db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)):
    return await _out(db)


@router.put("")
async def put_settings(req: SettingsIn, db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)):
    base = _check_url(req.public_base_url, "Die öffentliche Adresse")
    discovery_url = _check_url(req.oidc.discovery_url, "Die Realm-URL")
    current = await get_oidc(db)
    new = {
        **current,
        "enabled": req.oidc.enabled,
        "discovery_url": discovery_url,
        "client_id": req.oidc.client_id.strip(),
        "provider_label": req.oidc.provider_label.strip() or "Keycloak",
        "admin_role": req.oidc.admin_role.strip(),
        "user_role": req.oidc.user_role.strip(),
    }
    if req.oidc.client_secret is not None:
        new["client_secret"] = req.oidc.client_secret.strip()
    if new["enabled"] and not (base and new["discovery_url"] and new["client_id"]):
        raise HTTPException(
            status_code=422,
            detail="Für Keycloak werden öffentliche Adresse, Realm-URL und Client-ID benötigt",
        )
    await set_value(db, "public_base_url", base)
    await set_value(db, "local_login_lan_only", req.local_login_lan_only)
    await set_value(db, "oidc", new)
    await db.flush()
    return await _out(db)


@router.post("/oidc/test")
async def test_oidc(req: TestIn, _: User = Depends(require_admin)):
    """Prüft, ob die Realm-URL erreichbar ist und ein gültiges Discovery-Dokument liefert."""
    try:
        doc = await oidc.discovery(_check_url(req.discovery_url, "Die Realm-URL"), force=True)
    except oidc.OidcError as e:
        return {"ok": False, "error": str(e)}
    return {
        "ok": True,
        "issuer": doc["issuer"],
        "authorization_endpoint": doc["authorization_endpoint"],
        "end_session_endpoint": doc.get("end_session_endpoint"),
    }
