"""Verbindung zum MQTT-Broker: Status und Messwerte der Bridges, Befehle an die Bridges.

Das Backend speichert Messwerte (noch) nicht, sondern reicht sie per WebSocket an die App weiter.
Die Einheit selbst führt die App und speichert sie am Ende wie bisher über /api/sessions.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import time
import uuid
from pathlib import Path
from typing import Any

import aiomqtt
from sqlalchemy.ext.asyncio import AsyncSession

from app.settings_store import get_value, set_value

log = logging.getLogger(__name__)

MQTT_HOST = os.environ.get("MQTT_HOST", "mosquitto")
MQTT_PORT = int(os.environ.get("MQTT_PORT", "1883"))
CRED_FILE = Path(os.environ.get("MQTT_CRED_FILE", "/mqtt-auth/credentials"))
BRIDGE_USER = "bridge"
OFFLINE_AFTER_S = 75  # Bridges melden ihren Status mindestens alle 30 s
LIVE_STALE_S = 4


# ─────────────────────────── Zugangsdaten ───────────────────────────


async def ensure_credentials(db: AsyncSession, rotate_bridge: bool = False) -> dict[str, str]:
    """Passwörter für Backend und Bridges: beim ersten Start erzeugt, in der DB gespeichert und
    für Mosquitto in das gemeinsame Volume geschrieben (siehe mosquitto/start.sh)."""
    creds = dict(await get_value(db, "mqtt", {}) or {})
    changed = False
    for key in ("backend", "bridge"):
        if not creds.get(key) or (rotate_bridge and key == "bridge"):
            creds[key] = secrets.token_urlsafe(18)
            changed = True
    if changed:
        await set_value(db, "mqtt", creds)
    _write_cred_file(creds)
    return creds


def _write_cred_file(creds: dict[str, str]) -> None:
    if not CRED_FILE.parent.is_dir():
        log.warning("%s fehlt – Broker-Zugangsdaten nicht geschrieben (läuft das Backend außerhalb von Docker?)", CRED_FILE.parent)
        return
    content = f"backend {creds['backend']}\n{BRIDGE_USER} {creds['bridge']}\n"
    if CRED_FILE.exists() and CRED_FILE.read_text() == content:
        return
    tmp = CRED_FILE.with_suffix(".tmp")
    tmp.write_text(content)
    tmp.chmod(0o600)
    tmp.replace(CRED_FILE)


# ─────────────────────────── Hub ───────────────────────────


class Hub:
    def __init__(self) -> None:
        self.client: aiomqtt.Client | None = None
        self.bridges: dict[str, dict[str, Any]] = {}
        self.live: dict[str, dict[str, Any]] = {}
        self.listeners: set[asyncio.Queue] = set()
        self._acks: dict[str, asyncio.Future] = {}
        self._scans: dict[str, list[dict[str, Any]]] = {}

    @property
    def connected(self) -> bool:
        return self.client is not None

    # ───── Empfang ─────

    async def run(self, password: str) -> None:
        while True:
            try:
                async with aiomqtt.Client(
                    MQTT_HOST, port=MQTT_PORT, username="backend", password=password,
                    identifier=f"rowrun-backend-{secrets.token_hex(3)}", keepalive=20,
                ) as client:
                    self.client = client
                    log.info("MQTT verbunden (%s:%d)", MQTT_HOST, MQTT_PORT)
                    for sub in ("status", "live", "scan", "cmd/ack"):
                        await client.subscribe(f"zulu/+/{sub}", qos=1 if sub != "live" else 0)
                    self._broadcast({"type": "bridges", "bridges": self.snapshot()})
                    async for msg in client.messages:
                        self._on_message(str(msg.topic), msg.payload)
            except aiomqtt.MqttError as e:
                log.warning("MQTT nicht erreichbar: %s – neuer Versuch in 5 s", e)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                log.exception("MQTT-Fehler")
            self.client = None
            self._broadcast({"type": "bridges", "bridges": self.snapshot()})
            await asyncio.sleep(5)

    def _on_message(self, topic: str, raw: Any) -> None:
        parts = topic.split("/", 2)
        if len(parts) < 3:
            return
        name, sub = parts[1], parts[2]
        try:
            data = json.loads(raw) if raw else {}
        except (ValueError, TypeError):
            return
        now = time.time()
        if sub == "status":
            if not data:  # gelöschte retained-Nachricht
                self.bridges.pop(name, None)
            else:
                self.bridges[name] = {**data, "seen": now}
            self._broadcast({"type": "bridges", "bridges": self.snapshot()})
        elif sub == "live":
            data["received"] = now
            self.live[name] = data
            self._broadcast({"type": "live", "bridge": name, "kind": data.get("kind"), "data": data})
        elif sub == "scan":
            req = data.get("request")
            if req in self._scans:
                for s in data.get("sensors") or []:
                    self._scans[req].append({**s, "bridge": name})
        elif sub == "cmd/ack":
            fut = self._acks.pop(str(data.get("id")), None)
            if fut and not fut.done():
                fut.set_result(data)

    def _broadcast(self, msg: dict[str, Any]) -> None:
        for q in list(self.listeners):
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                pass  # langsamer Client: Werte verwerfen, die nächsten kommen gleich

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=200)
        self.listeners.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.listeners.discard(q)

    # ───── Übersicht ─────

    def view(self, name: str) -> dict[str, Any]:
        b = self.bridges[name]
        online = bool(b.get("online")) and time.time() - b.get("seen", 0) < OFFLINE_AFTER_S and self.connected
        return {
            "bridge": name,
            "kind": b.get("kind"),
            "online": online,
            "state": b.get("state") if online else "offline",
            "simulated": bool(b.get("simulated")),
            "device": b.get("device") if online else None,
            "known": b.get("known"),  # gemerktes Gerät {address, name}, auch wenn es gerade nicht verbunden ist
            "control": bool(b.get("control")) and online,
            "max_speed_kmh": b.get("max_speed_kmh"),
            "hr": b.get("hr") if online else None,
            "version": b.get("version"),
            "last_seen": b.get("seen"),
        }

    def snapshot(self) -> list[dict[str, Any]]:
        return [self.view(n) for n in sorted(self.bridges)]

    def bridge_for(self, kind: str) -> str | None:
        """Die Bridge für ein Gerät: online, bevorzugt mit verbundenem Gerät."""
        views = [v for v in self.snapshot() if v["kind"] == kind and v["online"]]
        views.sort(key=lambda v: (v["state"] != "connected", -(v["last_seen"] or 0)))
        return views[0]["bridge"] if views else None

    async def forget(self, name: str) -> None:
        """Offline-Bridge aus der Liste nehmen: gespeicherten (retained) Status im Broker löschen."""
        if self.client is not None:
            await self.client.publish(f"zulu/{name}/status", b"", qos=1, retain=True)
        self.bridges.pop(name, None)
        self.live.pop(name, None)
        self._broadcast({"type": "bridges", "bridges": self.snapshot()})

    # ───── Befehle ─────

    async def command(self, bridge: str, payload: dict[str, Any], wait: float = 3.0) -> dict[str, Any]:
        if self.client is None:
            raise RuntimeError("MQTT-Broker nicht verbunden")
        cid = uuid.uuid4().hex[:12]
        fut: asyncio.Future = asyncio.get_running_loop().create_future()
        self._acks[cid] = fut
        msg = {**payload, "id": cid, "ts": round(time.time(), 2)}
        try:
            await self.client.publish(f"zulu/{bridge}/cmd", json.dumps(msg), qos=1)
            return await asyncio.wait_for(fut, timeout=wait)
        except asyncio.TimeoutError:
            return {"id": cid, "ok": False, "error": "Bridge antwortet nicht"}
        finally:
            self._acks.pop(cid, None)

    async def scan_hr(self, seconds: float = 14) -> list[dict[str, Any]]:
        if self.client is None:
            raise RuntimeError("MQTT-Broker nicht verbunden")
        bridges = [v["bridge"] for v in self.snapshot() if v["online"]]
        if not bridges:
            return []
        req = uuid.uuid4().hex[:12]
        self._scans[req] = []
        try:
            for b in bridges:
                await self.client.publish(
                    f"zulu/{b}/cmd", json.dumps({"type": "scan_hr", "request": req, "id": req, "ts": time.time()}), qos=1
                )
            await asyncio.sleep(seconds)
            found: dict[str, dict[str, Any]] = {}
            for s in self._scans[req]:
                key = s.get("address") or s.get("name")
                if key not in found or (s.get("rssi") or -999) > (found[key].get("rssi") or -999):
                    found[key] = s
            return sorted(found.values(), key=lambda s: -(s.get("rssi") or -999))
        finally:
            self._scans.pop(req, None)


hub = Hub()
