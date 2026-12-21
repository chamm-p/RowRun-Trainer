"""Einstellungen aus der Web-App: öffentliche Adresse und Keycloak (nur Admins)."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app import oidc, video_source
from app.db import get_db
from app.deps import current_user, require_admin
from app.models import User
from app.settings_store import (
    get_local_lan_only,
    get_oidc,
    get_public_base_url,
    get_treadmill_control,
    get_video_source,
    redirect_uri,
    set_value,
)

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


class FeaturesIn(BaseModel):
    treadmill_control: bool


@router.get("/features")
async def get_features(db: AsyncSession = Depends(get_db), _: User = Depends(current_user)):
    """Für alle angemeldeten Nutzer: welche Funktionen der Admin freigegeben hat."""
    return {"treadmill_control": await get_treadmill_control(db)}


@router.put("/features")
async def put_features(req: FeaturesIn, db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)):
    await set_value(db, "treadmill_control", req.treadmill_control)
    await db.flush()
    return {"treadmill_control": req.treadmill_control}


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


# ───────────────────────────── Trainingsvideos (NAS) ─────────────────────────────


class VideoSourceIn(BaseModel):
    server: str = ""
    share: str = ""
    folder: str = ""
    folder_row: str = ""
    username: str = ""
    password: str | None = None  # None = unverändert lassen, "" = löschen
    port: int = 445


def _video_out(cfg: dict) -> dict:
    return {
        "server": cfg["server"],
        "share": cfg["share"],
        "folder": cfg["folder"],
        "folder_row": cfg["folder_row"],
        "username": cfg["username"],
        "password_set": bool(cfg.get("password")),
        "port": cfg["port"],
    }


def _clean_folder(value: str) -> str:
    return "/".join(p for p in value.replace("\\", "/").split("/") if p and p not in (".", ".."))


def _clean_source(req: VideoSourceIn, current: dict) -> dict:
    server = req.server.strip()
    # Freigabe mit angehängtem Pfad („Public/Videos“ oder „Public\Videos“): Rest gehört zu den Ordnern.
    share, _, below = _clean_folder(req.share.strip()).partition("/")
    # „smb://nas/freigabe/ordner“ oder „\\nas\freigabe\ordner“ in das Server-Feld kopiert? Zerlegen.
    raw = server.replace("\\", "/")
    if raw.lower().startswith("smb://") or raw.startswith("//"):
        parts = [p for p in raw.split("://", 1)[-1].split("/") if p]
        server = parts[0] if parts else ""
        if len(parts) > 1 and not share:
            share = parts[1]
        if len(parts) > 2 and not req.folder.strip():
            req.folder = "/".join(parts[2:])
    folder = _clean_folder(f"{below}/{req.folder}")
    folder_row = _clean_folder(f"{below}/{req.folder_row}") if _clean_folder(req.folder_row) else ""
    if folder_row and folder_row.lower() == folder.lower():
        raise HTTPException(status_code=422, detail="Laufen und Rudern brauchen verschiedene Ordner.")
    if not 1 <= req.port <= 65535:
        raise HTTPException(status_code=422, detail="Ungültiger Port")
    new = {**current, "server": server, "share": share, "folder": folder, "folder_row": folder_row, "username": req.username.strip(), "port": req.port}
    if req.password is not None:
        new["password"] = req.password
    return new


@router.get("/videos")
async def get_video_settings(db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)):
    return _video_out(await get_video_source(db))


@router.put("/videos")
async def put_video_settings(req: VideoSourceIn, db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)):
    new = _clean_source(req, await get_video_source(db))
    await set_value(db, "video_source", new)
    await db.flush()
    video_source.reset_sessions()
    return _video_out(new)


@router.post("/videos/test")
async def test_video_settings(req: VideoSourceIn, db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)):
    """Verbindet sich mit den eingegebenen (noch nicht gespeicherten) Angaben und zählt die Videos."""
    cfg = _clean_source(req, await get_video_source(db))
    if not video_source.configured(cfg):
        return {"ok": False, "error": "Bitte NAS und Freigabe angeben."}
    video_source.reset_sessions()
    try:
        files, errors = await video_source.list_videos(cfg)
    except video_source.VideoSourceError as e:
        return {"ok": False, "error": str(e)}
    for kind in errors:
        same = kind == "pm5" and not cfg["folder_row"]
        errors[kind] = await video_source.explain(cfg, "myrun" if same else kind) or errors[kind]
    kinds = [video_source.kind_of(cfg, f.rel) for f in files]
    return {"ok": not errors, "counts": {k: kinds.count(k) for k in ("myrun", "pm5")}, "errors": errors}
