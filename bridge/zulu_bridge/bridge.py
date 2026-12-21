"""Die Bridge: Gerät ↔ MQTT.

Themen (KONZEPT.md §2):
  zulu/<bridge>/status   retained: online, Gerät, verbunden, Puls, Steuerbarkeit
  zulu/<bridge>/live     Messwerte, 2 × pro Sekunde, solange das Gerät verbunden ist
  zulu/<bridge>/cmd      Befehle vom Backend
  zulu/<bridge>/cmd/ack  Antwort auf Befehle
  zulu/<bridge>/scan     gefundene Pulssensoren
"""

from __future__ import annotations

import asyncio
import json
import logging
import ssl
import time
from typing import Any

import aiomqtt

from .ble import Discovery, scan_hr
from .config import Config
from .devices import make_driver
from .devices.hr import HeartRate

log = logging.getLogger(__name__)

VERSION = "0.6.0"
LIVE_INTERVAL_S = 0.5
STATUS_HEARTBEAT_S = 30
CMD_MAX_AGE_S = 10  # ältere Befehle (z. B. nach einem Verbindungsabbruch) werden verworfen
# Solange die Bridge verbunden ist, geht die MyRun nicht in den Standby. Nach dem Trennen im
# Leerlauf so lange nicht neu verbinden, dass sie einschlafen kann (sie braucht 1–2 min).
REST_S = 180

LIVE_FIELDS = (
    "elapsed_s", "distance_m", "calories",
    "pace_s_per_500m", "watts", "spm", "drag_factor", "workout_state", "rowing_state",
    "speed_kmh", "pace_s_per_km", "incline_pct", "belt_stopped",
    "belt_state", "control_error", "lever",
)


class Bridge:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.topic = f"zulu/{cfg.name}"
        self.client: aiomqtt.Client | None = None
        self.reading: dict[str, Any] = {}
        self.reading_ts = 0.0
        self.connected = False
        self.can_control = False
        self.device_info: dict[str, Any] | None = None
        self.state = "searching"  # searching | connected | paused
        self.paused = False
        self.driver = make_driver(self)
        self.discovery = Discovery(cfg.device, cfg.state_dir)
        self.hr = HeartRate(self)
        self._status_dirty = asyncio.Event()
        self._resume = asyncio.Event()
        self._wake = asyncio.Event()
        self.last_activity = time.monotonic()
        self.resting = False

    # ───────────── von den Treibern aufgerufen ─────────────

    def touch(self) -> None:
        """Etwas ist los (Training, Befehl, App auf der Startseite): Verbindung halten."""
        self.last_activity = time.monotonic()

    def update(self, values: dict[str, Any]) -> None:
        self.reading.update(values)
        self.reading_ts = time.time()

    def set_connected(self, found, control: bool) -> None:
        self.connected = True
        self.can_control = control
        self.touch()
        if found is None:
            label = "PM5" if self.cfg.device == "pm5" else "Laufband"
            self.device_info = {"name": f"{label} (simuliert)", "address": "sim", "rssi": None}
        else:
            self.device_info = {"name": found.name, "address": found.address, "rssi": found.rssi}
            self.discovery.remember(found)
        self.state = "connected"
        log.info("Gerät verbunden: %s", self.device_info)
        self.status_changed()

    def status_changed(self) -> None:
        self._status_dirty.set()

    # ───────────── MQTT ─────────────

    def status_payload(self, online: bool = True) -> dict[str, Any]:
        return {
            "online": online,
            "bridge": self.cfg.name,
            "kind": self.cfg.device,
            "version": VERSION,
            "simulated": self.cfg.simulate,
            "state": self.state if online else "offline",
            "device": self.device_info if self.connected else None,
            "known": None if self.cfg.simulate else self.discovery.known,
            "control": self.can_control and self.connected,
            "max_speed_kmh": self.cfg.max_speed_kmh if self.cfg.device == "myrun" else None,
            "hr": {"state": self.hr.state, "name": self.hr.name},
            "ts": time.time(),
        }

    async def publish(self, sub: str, payload: dict[str, Any], qos: int = 0, retain: bool = False) -> None:
        client = self.client
        if client is None:
            return
        try:
            await client.publish(f"{self.topic}/{sub}", json.dumps(payload, ensure_ascii=False), qos=qos, retain=retain)
        except aiomqtt.MqttError as e:
            log.debug("Senden fehlgeschlagen: %s", e)

    async def mqtt_loop(self) -> None:
        will = aiomqtt.Will(f"{self.topic}/status", json.dumps(self.status_payload(online=False)), qos=1, retain=True)
        while True:
            try:
                async with aiomqtt.Client(
                    self.cfg.server, port=self.cfg.port, username=self.cfg.user, password=self.cfg.password,
                    identifier=f"zulu-bridge-{self.cfg.name}", will=will, keepalive=15,
                    transport=self.cfg.transport,
                    websocket_path=self.cfg.ws_path if self.cfg.transport == "websockets" else None,
                    tls_context=ssl.create_default_context() if self.cfg.tls else None,
                ) as client:
                    self.client = client
                    log.info("MQTT verbunden mit %s", self.cfg.describe())
                    await client.subscribe(f"{self.topic}/cmd", qos=1)
                    self.status_changed()
                    async for msg in client.messages:
                        try:
                            data = json.loads(msg.payload)
                        except (ValueError, TypeError):
                            continue
                        await self.on_cmd(data)
            except aiomqtt.MqttError as e:
                log.warning("MQTT getrennt: %s – neuer Versuch in 5 s", e)
            self.client = None
            self.driver.on_link_lost()
            await asyncio.sleep(5)

    async def status_loop(self) -> None:
        while True:
            try:
                await asyncio.wait_for(self._status_dirty.wait(), timeout=STATUS_HEARTBEAT_S)
            except asyncio.TimeoutError:
                pass
            self._status_dirty.clear()
            await self.publish("status", self.status_payload(), qos=1, retain=True)

    async def live_loop(self) -> None:
        while True:
            await asyncio.sleep(LIVE_INTERVAL_S)
            if not self.connected or not self.reading:
                continue
            r = self.reading
            payload: dict[str, Any] = {"ts": round(time.time(), 2), "kind": self.cfg.device}
            payload.update({k: r[k] for k in LIVE_FIELDS if r.get(k) is not None and r.get(k) is not False})
            sensor = r.get("device_hr") if (self.cfg.simulate and self.hr.state == "connected") else self.hr.value()
            if sensor:
                payload["hr"], payload["hr_source"] = sensor, "sensor"
            elif r.get("device_hr"):
                payload["hr"], payload["hr_source"] = r["device_hr"], "device"
            payload["age_s"] = round(time.time() - self.reading_ts, 1)
            await self.publish("live", payload)

    # ───────────── Gerät ─────────────

    async def device_loop(self) -> None:
        while True:
            if self.paused:
                self.state = "paused"
                self.status_changed()
                await self._resume.wait()
                continue
            if self.resting:
                self.state = "standby"
                self.status_changed()
                if self.cfg.device == "pm5":
                    await self._rest_pm5()
                else:
                    try:
                        await asyncio.wait_for(self._wake.wait(), timeout=REST_S)
                        log.info("Von der App geweckt – suche Gerät")
                    except asyncio.TimeoutError:
                        pass
                self.resting = False
                continue
            self.state = "searching"
            self.status_changed()
            try:
                found = None
                if not self.cfg.simulate:
                    found = await self.discovery.find()
                    if found is None:
                        await asyncio.sleep(3)
                        continue
                await self.driver.run(found)
            except Exception as e:  # noqa: BLE001 – Gerät weg, neu suchen
                log.warning("Geräteverbindung: %s", e)
            if self.connected:
                log.info("Gerät getrennt")
            self.connected = False
            self.reading = {}
            self.status_changed()
            if not self.resting:
                await asyncio.sleep(3)

    # ───────────── Befehle ─────────────

    async def on_cmd(self, data: dict[str, Any]) -> None:
        cid, kind = data.get("id"), data.get("type")
        if kind in ("set", "stop", "use_hr", "wake"):
            self.touch()
        try:
            ts = data.get("ts")
            if ts and time.time() - float(ts) > CMD_MAX_AGE_S:
                raise ValueError("Befehl zu alt, verworfen")
            result: Any = None
            if kind in ("set", "stop"):
                if not self.connected:
                    raise ValueError("Gerät nicht verbunden")
                result = await self.driver.command(data)
            elif kind == "use_hr":
                self.hr.use(data.get("address"), data.get("name"))
            elif kind == "release_hr":
                self.hr.release()
            elif kind == "scan_hr":
                asyncio.create_task(self._scan_hr(data.get("request")))
            elif kind == "rediscover":
                self._wake.set()
                self.discovery.forget()
                self.status_changed()
                await self.driver.disconnect()
            elif kind == "reconnect":  # Verbindung neu aufbauen, das gemerkte Gerät bleibt
                self.touch()
                self._wake.set()
                await self.driver.disconnect()
            elif kind == "pause":
                self.paused = True
                self._resume.clear()
                await self.driver.disconnect()
            elif kind == "resume":
                self.paused = False
                self._resume.set()
            elif kind == "wake":
                self._wake.set()
            else:
                raise ValueError(f"unbekannter Befehl: {kind}")
            await self.publish("cmd/ack", {"id": cid, "type": kind, "ok": True, "result": result}, qos=1)
        except Exception as e:  # noqa: BLE001
            log.warning("Befehl %s abgelehnt: %s", kind, e)
            await self.publish("cmd/ack", {"id": cid, "type": kind, "ok": False, "error": str(e)}, qos=1)

    async def _scan_hr(self, request: str | None) -> None:
        if self.cfg.simulate:
            await asyncio.sleep(2)
            sensors = [{"name": "Simulierter Pulsgurt", "address": "sim-hr", "rssi": -50}]
        else:
            try:
                sensors = await scan_hr(10)
            except Exception as e:  # noqa: BLE001
                log.warning("Pulssensor-Suche: %s", e)
                sensors = []
        await self.publish("scan", {"request": request, "sensors": sensors}, qos=1)

    async def _rest_pm5(self) -> None:
        """PM5 ruht: Nicht von selbst neu verbinden – jede Verbindung hält ihn wach und leert die Batterie.
        Weiter geht es erst, wenn die App ihn braucht oder er neu eingeschaltet wurde
        (zwischendurch nicht mehr zu sehen, jetzt wieder da)."""
        gone = False
        while not self._wake.is_set():
            try:
                found = await self.discovery.find()
            except Exception as e:  # noqa: BLE001
                log.warning("PM5-Suche im Ruhemodus: %s", e)
                found = None
            if found is None:
                gone = True
            elif gone:
                log.info("PM5 wieder eingeschaltet – verbinde")
                return
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=15)
            except asyncio.TimeoutError:
                pass
        log.info("Von der App geweckt – verbinde PM5")

    async def idle_loop(self) -> None:
        """Im Leerlauf trennen: Laufband darf in den Standby, der PM5 schont seine Batterie."""
        limit = self.cfg.idle_disconnect_s
        if self.cfg.simulate or not limit:
            return
        while True:
            await asyncio.sleep(5)
            if not self.connected or self.resting or time.monotonic() - self.last_activity < limit:
                continue
            what = "PM5" if self.cfg.device == "pm5" else "Laufband"
            log.info("%s %.0f s im Leerlauf – Verbindung getrennt, damit es in den Standby gehen kann", what, limit)
            self._wake.clear()
            self.resting = True
            await self.driver.disconnect()

    async def run(self) -> None:
        log.info("zulu-bridge %s · %s · Gerät %s%s", VERSION, self.cfg.name, self.cfg.device,
                 " (simuliert)" if self.cfg.simulate else "")
        await asyncio.gather(self.mqtt_loop(), self.status_loop(), self.live_loop(), self.device_loop(), self.idle_loop(), self.hr.run())
