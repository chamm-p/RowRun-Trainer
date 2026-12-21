"""Geräte: Bridges (Pi), Live-Daten per WebSocket, Befehle, Pulssensor koppeln."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.training import get_profile, profile_out
from app.db import SessionLocal, get_db
from app.deps import current_user, require_admin
from app.models import User
from app.mqtt_hub import BRIDGE_USER, MQTT_PORT, ensure_credentials, hub
from app.network import local_login_allowed
from app.security import decode_token
from app.settings_store import get_treadmill_control

router = APIRouter(prefix="/api", tags=["devices"])
log = logging.getLogger(__name__)

Kind = Literal["pm5", "myrun"]

# Grenzen des MyRun (gleich wie in der App und in der Bridge)
SPEED_MIN, SPEED_MAX = 0.8, 20.0
INCLINE_MIN, INCLINE_MAX = 0.0, 12.0


@router.get("/devices")
async def list_devices(_: User = Depends(current_user)):
    return {"broker": hub.connected, "bridges": hub.snapshot()}


# ───────────── Einrichtung (nur Admin) ─────────────


def _server_hint(request: Request) -> str:
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0]
    host = host.strip().split(":")[0]
    if not host or host in ("localhost", "127.0.0.1", "backend"):
        return "<mac-name>.local"
    # Aufruf über eine Domain (Reverse-Proxy): die Pis verbinden sich per wss://<domain>/mqtt
    if host.endswith(".local") or host.replace(".", "").isdigit() or "." not in host:
        return host
    return f"https://{host}"


@router.get("/devices/setup")
async def device_setup(request: Request, _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    creds = await ensure_credentials(db)
    return {
        "server": _server_hint(request),
        "port": MQTT_PORT,
        "user": BRIDGE_USER,
        "password": creds["bridge"],
        "broker": hub.connected,
    }


@router.post("/devices/setup/rotate")
async def rotate_bridge_password(request: Request, _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    await ensure_credentials(db, rotate_bridge=True)
    await db.flush()
    return await device_setup(request, _, db)


# ───────────── Befehle ─────────────


def _bridge(kind: str) -> str:
    name = hub.bridge_for(kind)
    if not name:
        raise HTTPException(409, "Keine Bridge für dieses Gerät online")
    return name


class TreadmillCmd(BaseModel):
    type: Literal["set", "stop"]
    speed: float | None = Field(default=None, ge=SPEED_MIN, le=SPEED_MAX)
    incline: float | None = Field(default=None, ge=INCLINE_MIN, le=INCLINE_MAX)


@router.post("/devices/myrun/cmd")
async def treadmill_cmd(req: TreadmillCmd, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    name = _bridge("myrun")
    if req.type == "set" and not await get_treadmill_control(db):
        raise HTTPException(403, "Laufbandsteuerung ist in den Einstellungen abgeschaltet")
    if req.type == "stop":
        ack = await hub.command(name, {"type": "stop"})
    else:
        if req.speed is None:
            raise HTTPException(422, "Geschwindigkeit fehlt")
        profile = await get_profile(db, user)
        limit = min(SPEED_MAX, profile.max_speed_kmh or 16.0)
        speed = round(min(req.speed, limit), 1)
        incline = round((req.incline or 0) * 2) / 2
        ack = await hub.command(name, {"type": "set", "speed": speed, "incline": incline, "max_speed": limit})
    if not ack.get("ok"):
        raise HTTPException(502, ack.get("error") or "Befehl nicht ausgeführt")
    return ack


class SessionState(BaseModel):
    active: bool


@router.post("/devices/{kind}/session")
async def device_session(kind: Kind, req: SessionState, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Training beginnt/endet: Bridge verbindet den Pulssensor dieser Person bzw. gibt ihn frei."""
    name = hub.bridge_for(kind)
    if not name:
        return {"ok": False, "bridge": None}
    if not req.active:
        return {**await hub.command(name, {"type": "release_hr"}), "bridge": name}
    p = await get_profile(db, user)
    mode = p.hr_sensor_mode or "off"
    if mode == "off":
        return {"ok": True, "bridge": name, "hr": "off"}
    payload = {"type": "use_hr"}
    if mode == "paired":
        payload |= {"address": p.hr_sensor_address, "name": p.hr_sensor_name}
    return {**await hub.command(name, payload), "bridge": name, "hr": mode}


@router.post("/bridges/{name}/{action}")
async def bridge_action(name: str, action: Literal["rediscover", "reconnect", "pause", "resume", "wake"], _: User = Depends(current_user)):
    if name not in hub.bridges:
        raise HTTPException(404, "Bridge unbekannt")
    ack = await hub.command(name, {"type": action})
    if not ack.get("ok"):
        raise HTTPException(502, ack.get("error") or "Befehl nicht ausgeführt")
    return ack


@router.delete("/bridges/{name}", status_code=204)
async def forget_bridge(name: str, _: User = Depends(require_admin)):
    if name not in hub.bridges:
        raise HTTPException(404, "Bridge unbekannt")
    if hub.view(name)["online"]:
        raise HTTPException(409, "Die Bridge ist online – nur Bridges ohne Verbindung lassen sich entfernen")
    await hub.forget(name)


# ───────────── Pulssensor ─────────────


@router.post("/devices/scan-hr")
async def scan_hr(_: User = Depends(current_user)):
    if not hub.connected:
        raise HTTPException(503, "MQTT-Broker nicht verbunden")
    if not any(v["online"] for v in hub.snapshot()):
        raise HTTPException(409, "Keine Bridge online – ohne Pi kann nicht gesucht werden")
    return {"sensors": await hub.scan_hr()}


class HrSensorIn(BaseModel):
    mode: Literal["off", "any", "paired"]
    name: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=64)


@router.put("/profile/hr-sensor")
async def set_hr_sensor(req: HrSensorIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    if req.mode == "paired" and not (req.name or req.address):
        raise HTTPException(422, "Sensor fehlt")
    p = await get_profile(db, user)
    p.hr_sensor_mode = req.mode
    p.hr_sensor_name = req.name if req.mode == "paired" else None
    p.hr_sensor_address = req.address if req.mode == "paired" else None
    await db.flush()
    return profile_out(p)


# ───────────── Live-Daten ─────────────


async def _ws_user(ws: WebSocket, token: str) -> User | None:
    payload = decode_token(token, "access")
    if not payload:
        return None
    async with SessionLocal() as db:
        try:
            user = await db.get(User, uuid.UUID(payload["sub"]))
        except (KeyError, ValueError):
            return None
        if user is None or not user.is_active:
            return None
        if user.auth_method == "local":
            allowed, _ = await local_login_allowed(ws, db)  # type: ignore[arg-type]
            if not allowed:
                return None
        return user


@router.websocket("/ws")
async def live_ws(ws: WebSocket):
    """Status der Bridges und Messwerte, sobald sie ankommen.

    Anmeldung: erste Nachricht {"token": "<Access-Token>"} – nicht in der URL, damit das Token
    nicht im Zugriffsprotokoll landet.
    """
    await ws.accept()
    try:
        hello = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=5))
        token = str(hello.get("token") or "")
    except Exception:  # noqa: BLE001 – Zeitüberschreitung, kaputte Nachricht, Abbruch
        token = ""
    if not token or await _ws_user(ws, token) is None:
        with contextlib.suppress(Exception):  # Client kann schon weg sein
            await ws.close(code=4401)
        return
    q = hub.subscribe()
    try:
        await ws.send_text(json.dumps({"type": "bridges", "bridges": hub.snapshot(), "broker": hub.connected}))
        for name, data in hub.live.items():
            await ws.send_text(json.dumps({"type": "live", "bridge": name, "kind": data.get("kind"), "data": data}))

        async def pump():
            while True:
                msg = await q.get()
                if msg.get("type") == "bridges":
                    msg = {**msg, "broker": hub.connected}
                await ws.send_text(json.dumps(msg))

        async def ping():
            # Status regelmäßig neu schicken: so merkt die App, wenn eine Bridge ausbleibt.
            while True:
                await asyncio.sleep(10)
                await ws.send_text(json.dumps({"type": "bridges", "bridges": hub.snapshot(), "broker": hub.connected}))

        async def drain():
            while True:
                await ws.receive_text()

        tasks = [asyncio.create_task(c()) for c in (pump, ping, drain)]
        _, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
        for t in pending:
            t.cancel()
    except WebSocketDisconnect:
        pass
    except Exception as e:  # noqa: BLE001
        log.debug("WebSocket beendet: %s", e)
    finally:
        hub.unsubscribe(q)
        with contextlib.suppress(Exception):
            await ws.close()
