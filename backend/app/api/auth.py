"""Ersteinrichtung, lokaler Login, Token-Erneuerung und Keycloak-Login."""

import logging
import secrets
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import oidc
from app.config import get_settings
from app.db import get_db
from app.deps import current_user
from app.models import User
from app.network import LOCAL_ONLY_MESSAGE, local_login_allowed, network_for
from app.schemas import LoginRequest, OidcTokenRequest, RefreshRequest, SetupRequest, TokenResponse, UserOut
from app.security import (
    create_access_token,
    create_refresh_token,
    create_state_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.settings_store import get_oidc, get_public_base_url, oidc_usable, redirect_uri

router = APIRouter(prefix="/api", tags=["auth"])
logger = logging.getLogger(__name__)


def tokens_for(user: User) -> TokenResponse:
    data = {"sub": str(user.id), "role": user.role}
    return TokenResponse(
        access_token=create_access_token(data),
        refresh_token=create_refresh_token(data),
        expires_in=get_settings().access_token_minutes * 60,
        user=UserOut.of(user),
    )


async def user_count(db: AsyncSession) -> int:
    return await db.scalar(select(func.count()).select_from(User)) or 0


# ─────────────────────────── Ersteinrichtung ───────────────────────────


@router.get("/setup/status")
async def setup_status(request: Request, db: AsyncSession = Depends(get_db)):
    cfg = await get_oidc(db)
    base = await get_public_base_url(db)
    allowed, info = await local_login_allowed(request, db)
    return {
        "needs_setup": await user_count(db) == 0,
        "oidc_enabled": oidc_usable(cfg, base),
        "oidc_label": cfg.get("provider_label") or "Keycloak",
        "local_login_allowed": allowed,
        "network": {"lan": info.lan, "client_ip": info.client_ip, "reason": info.reason},
    }


@router.post("/setup/admin", response_model=TokenResponse)
async def setup_admin(req: SetupRequest, request: Request, db: AsyncSession = Depends(get_db)):
    """Legt das erste Admin-Konto an. Nur möglich, solange es noch keinen Nutzer gibt – und nur im Heimnetz."""
    if await user_count(db) > 0:
        raise HTTPException(status_code=409, detail="Die Ersteinrichtung ist bereits abgeschlossen")
    info = await network_for(request, db)
    if not info.lan:
        logger.warning("Ersteinrichtung von außen abgewiesen: %s", info.reason)
        raise HTTPException(status_code=403, detail="Die Ersteinrichtung ist nur aus dem Heimnetz möglich.")
    user = User(
        username=req.username.strip(),
        password_hash=hash_password(req.password),
        role="admin",
        auth_method="local",
        is_active=True,
        last_login=datetime.now(timezone.utc),
    )
    db.add(user)
    await db.flush()
    logger.info("Ersteinrichtung: Admin '%s' angelegt", user.username)
    return tokens_for(user)


# ─────────────────────────── Lokaler Login ───────────────────────────


@router.post("/auth/login", response_model=TokenResponse)
async def login(req: LoginRequest, request: Request, db: AsyncSession = Depends(get_db)):
    allowed, info = await local_login_allowed(request, db)
    if not allowed:
        # Vor der Passwortprüfung: von außen lässt sich kein Passwort durchprobieren.
        logger.warning("Lokaler Login von außen abgewiesen (%s): %s", req.username[:100], info.reason)
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=LOCAL_ONLY_MESSAGE)
    user = await db.scalar(select(User).where(User.username == req.username.strip()))
    if not user or not user.password_hash or not verify_password(req.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Benutzername oder Passwort falsch")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Konto ist deaktiviert")
    user.last_login = datetime.now(timezone.utc)
    return tokens_for(user)


@router.post("/auth/refresh", response_model=TokenResponse)
async def refresh(req: RefreshRequest, request: Request, db: AsyncSession = Depends(get_db)):
    payload = decode_token(req.refresh_token, "refresh")
    if not payload:
        raise HTTPException(status_code=401, detail="Sitzung abgelaufen")
    try:
        user = await db.get(User, uuid.UUID(payload["sub"]))
    except (KeyError, ValueError):
        user = None
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Sitzung abgelaufen")
    if user.auth_method == "local":
        allowed, _ = await local_login_allowed(request, db)
        if not allowed:
            raise HTTPException(status_code=401, detail=LOCAL_ONLY_MESSAGE)
    return tokens_for(user)


@router.get("/auth/me", response_model=UserOut)
async def me(user: User = Depends(current_user)):
    return UserOut.of(user)


# ─────────────────────────── Keycloak (OIDC) ───────────────────────────


@router.get("/auth/oidc/login")
async def oidc_login(db: AsyncSession = Depends(get_db)):
    cfg = await get_oidc(db)
    base = await get_public_base_url(db)
    if not oidc_usable(cfg, base):
        raise HTTPException(status_code=400, detail="Keycloak ist nicht eingerichtet")
    nonce = secrets.token_urlsafe(24)
    try:
        url = await oidc.login_url(cfg, redirect_uri(base), create_state_token(nonce), nonce)
    except oidc.OidcError as e:
        logger.error("Keycloak-Login nicht möglich: %s", e)
        raise HTTPException(status_code=502, detail="Keycloak ist nicht erreichbar")
    return {"url": url}


@router.post("/auth/oidc/token", response_model=TokenResponse)
async def oidc_token(req: OidcTokenRequest, db: AsyncSession = Depends(get_db)):
    cfg = await get_oidc(db)
    base = await get_public_base_url(db)
    if not oidc_usable(cfg, base):
        raise HTTPException(status_code=400, detail="Keycloak ist nicht eingerichtet")

    state = decode_token(req.state, "oidc_state")
    if not state or not state.get("nonce"):
        raise HTTPException(status_code=400, detail="Ungültiger oder abgelaufener Anmeldeversuch – bitte erneut anmelden")

    try:
        tokens = await oidc.exchange_code(cfg, redirect_uri(base), req.code)
        if not tokens.get("id_token"):
            raise oidc.OidcError("Kein ID-Token erhalten")
        claims = await oidc.verify(cfg, tokens["id_token"], audience=cfg["client_id"], nonce=state["nonce"])
    except oidc.OidcError as e:
        logger.error("Keycloak-Anmeldung fehlgeschlagen: %s", e)
        raise HTTPException(status_code=401, detail="Anmeldung über Keycloak fehlgeschlagen")

    # Rollen stehen bei Keycloak standardmäßig nur im Access-Token → beide auswerten.
    roles = oidc.collect_roles(claims, cfg["client_id"])
    if tokens.get("access_token"):
        try:
            access = await oidc.verify(cfg, tokens["access_token"], audience=None)
            roles |= oidc.collect_roles(access, cfg["client_id"])
        except oidc.OidcError as e:
            logger.warning("Access-Token nicht auswertbar, nur ID-Token-Rollen: %s", e)

    admin_role = (cfg.get("admin_role") or "").strip()
    user_role = (cfg.get("user_role") or "").strip()
    if admin_role and admin_role in roles:
        role = "admin"
    elif not user_role or user_role in roles:
        role = "user"
    else:
        logger.info("Keycloak-Login abgelehnt für %s, Rollen: %s", claims.get("preferred_username"), sorted(roles))
        raise HTTPException(
            status_code=403,
            detail=f"Dein Keycloak-Konto hat keine Berechtigung für RowRun (Rolle oder Gruppe „{user_role}“ fehlt).",
        )

    subject = claims.get("sub")
    if not subject:
        raise HTTPException(status_code=400, detail="Keycloak-Token ohne Nutzerkennung")

    user = await db.scalar(select(User).where(User.oidc_subject == subject))
    if user is None:
        base_name = claims.get("preferred_username") or (claims.get("email") or "").split("@")[0] or "keycloak"
        username = base_name
        # Lokale Konten werden nie automatisch übernommen (Schutz vor Kontoübernahme).
        while await db.scalar(select(User).where(User.username == username)):
            username = f"{base_name}-{secrets.token_hex(2)}"
        # is_active explizit: der Spalten-Standardwert greift erst beim INSERT.
        user = User(username=username, auth_method="oidc", oidc_subject=subject, is_active=True)
        db.add(user)
        logger.info("Neuer Keycloak-Nutzer '%s' (%s)", username, role)

    if not user.is_active:
        raise HTTPException(status_code=403, detail="Konto ist deaktiviert")
    user.role = role  # Keycloak ist führend für die Rolle
    user.email = claims.get("email") or user.email
    user.full_name = claims.get("name") or user.full_name
    user.last_login = datetime.now(timezone.utc)
    await db.flush()
    return tokens_for(user)
