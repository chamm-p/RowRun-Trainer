"""Laufband über Bluetooth FTMS (Fitness Machine Service), z. B. Technogym MyRun.

Lesen: Treadmill Data (0x2ACD), ersatzweise RSC (0x2A53); Gerätestatus (0x2ADA).
Steuern: FTMS Control Point (0x2AD9). Jeder Befehl wartet auf die Bestätigung des Laufbands.

Technogym MyRun (am 20.12.2026 getestet, tools/zulu_control_test.py): Die Steuerung wird mit
einer 9-Byte-Sequenz angefordert, danach folgen vier Textbefehle über den Technogym-Kanal.
Start lässt das Band mit 1,2 km/h anlaufen; das gemeldete Tempo ist der Sollwert.
Andere FTMS-Laufbänder bekommen das normale 0x00.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

from .. import protocol as p
from . import Driver
from .control import BeltController, BeltState

log = logging.getLogger(__name__)

CP_RESULTS = {1: "ok", 2: "nicht unterstützt", 3: "ungültiger Wert", 4: "fehlgeschlagen", 5: "keine Steuerberechtigung"}


class TreadmillBase(Driver):
    """Gemeinsame Befehle für echtes und simuliertes Laufband."""

    def __init__(self, bridge):
        super().__init__(bridge)
        self.ctl = BeltController(
            bridge.cfg.max_speed_kmh, self._write, self._halt,
            on_error=lambda e: bridge.update({"control_error": e}),
        )

    async def _write(self, speed: float, incline: float) -> None:
        raise NotImplementedError

    async def _halt(self) -> None:
        raise NotImplementedError

    async def command(self, cmd: dict[str, Any]) -> dict[str, Any] | None:
        kind = cmd.get("type")
        if kind == "set":
            if not self.can_control:
                raise ValueError("Dieses Laufband lässt sich nicht steuern (kein FTMS Control Point)")
            speed, incline = self.ctl.set_target(
                float(cmd["speed"]), float(cmd.get("incline") or 0), cmd.get("max_speed")
            )
            return {"speed": speed, "incline": incline}
        if kind == "stop":
            await self.ctl.stop()
            self.bridge.update({"belt_stopped": False})
            return None
        return await super().command(cmd)

    def on_link_lost(self) -> None:
        self.ctl.freeze()

    def device_stopped(self, reason: str) -> None:
        self.ctl.device_stopped(reason)
        self.bridge.update({"belt_stopped": True})


class Treadmill(TreadmillBase):
    ACK_TIMEOUT_S = 4.0

    def __init__(self, bridge):
        super().__init__(bridge)
        self.client = None
        self._technogym = False
        self._controlled = False
        self._started = False
        self._incline: float | None = None
        self._ack: asyncio.Future | None = None
        self._cp_lock = asyncio.Lock()
        self._own_stop_until = 0.0
        self.belt = BeltState()
        self._belt_state: str | None = None
        self._lever_since: float | None = None
        self._lever_n = 0
        self._lever_ref: tuple[tuple[float, float], float, float] | None = None

    # ───────────── Befehle ─────────────

    async def _cp(self, payload: bytes, what: str) -> None:
        """Befehl an den Control Point und auf die Bestätigung (0x80 <opcode> <result>) warten."""
        if self.client is None:
            raise RuntimeError("nicht verbunden")
        async with self._cp_lock:
            self._ack = asyncio.get_running_loop().create_future()
            try:
                await self.client.write_gatt_char(p.FTMS_CONTROL_POINT, payload, response=True)
                result = await asyncio.wait_for(self._ack, timeout=self.ACK_TIMEOUT_S)
            except asyncio.TimeoutError:
                raise RuntimeError(f"{what}: keine Antwort vom Laufband") from None
            finally:
                self._ack = None
        if result != 1:
            if result == 5:
                self._controlled = False  # beim nächsten Befehl neu anfordern
            raise RuntimeError(f"{what}: {CP_RESULTS.get(result, result)}")

    async def _text(self, command: str) -> None:
        """Technogym-Textbefehl: ein ASCII-Byte pro Schreibvorgang (wie die Technogym-App)."""
        for ch in command.encode("ascii"):
            await self.client.write_gatt_char(p.TG_TEXT_WRITE, bytes([ch]), response=True)
            await asyncio.sleep(0.04)

    async def _take_control(self) -> None:
        if self._controlled:
            return
        await self._cp(p.TG_REQUEST_CONTROL if self._technogym else bytes([p.CP_REQUEST_CONTROL]), "Steuerung anfordern")
        await asyncio.sleep(0.8)
        if self._technogym:
            for command in p.TG_SETUP:
                await self._text(command)
                await asyncio.sleep(0.2)
        self._controlled = True
        log.info("Steuerung des Laufbands übernommen")

    async def _write(self, speed: float, incline: float) -> None:
        await self._take_control()
        if not self._started:
            await self._cp(bytes([p.CP_START_RESUME]), "Start")
            self._started = True
            await asyncio.sleep(1.0)  # Band läuft mit seinem Starttempo an
        await self._cp(p.ftms_set_speed(speed), "Tempo")
        if incline != self._incline:
            await self._cp(p.ftms_set_incline(incline), "Steigung")
            self._incline = incline

    async def _halt(self) -> None:
        if self.client is not None and self._started:
            self._own_stop_until = time.monotonic() + 5
            try:
                await self._take_control()  # am Gerät gestartet: Steuerung erst jetzt anfordern
                if self._incline:
                    await self._cp(p.ftms_set_incline(0), "Steigung 0")
            finally:
                await self._cp(bytes([p.CP_STOP_PAUSE, 1]), "Stopp")
        self._started = False
        self._incline = None

    # ───────────── Verbindung ─────────────

    async def run(self, found) -> None:
        from bleak import BleakClient

        self._lost.clear()
        async with BleakClient(found.device, disconnected_callback=lambda _c: self._lost.set()) as client:
            self.client = client
            self._controlled = self._started = False
            self._incline = None
            self.belt.reset()
            self._belt_state = None
            cp = client.services.get_characteristic(p.FTMS_CONTROL_POINT)
            self.can_control = cp is not None and bool({"write", "write-without-response"} & set(cp.properties))
            self._technogym = client.services.get_characteristic(p.TG_TEXT_WRITE) is not None
            if self.can_control:
                # Indications zuerst einschalten, sonst lehnt FTMS Befehle ab
                await client.start_notify(p.FTMS_CONTROL_POINT, self._on_cp)
            if self._technogym and client.services.get_characteristic(p.TG_TEXT_NOTIFY) is not None:
                await client.start_notify(p.TG_TEXT_NOTIFY, self._on_text)
            if client.services.get_characteristic(p.FTMS_MACHINE_STATUS) is not None:
                await client.start_notify(p.FTMS_MACHINE_STATUS, _safe(self._on_status))

            def treadmill(_c, data: bytearray) -> None:
                s = p.parse_ftms_treadmill(bytes(data))
                if "hr" in s:
                    s["device_hr"] = s.pop("hr")
                if "speed_kmh" in s:
                    s["pace_s_per_km"] = 3600 / s["speed_kmh"] if s["speed_kmh"] > 0.5 else None
                self.ctl.measured = (s.get("speed_kmh", self.ctl.measured[0]), s.get("incline_pct", self.ctl.measured[1]))
                if "elapsed_s" in s:
                    self.belt.on_elapsed(s["elapsed_s"], time.monotonic())
                self.bridge.update(s)
                self._check_lever(s)
                self._publish_belt_state()
                if self._belt_state in ("running", "paused") or self.ctl.target is not None:
                    self.bridge.touch()  # Lauf aktiv: nicht wegen Leerlauf trennen

            if client.services.get_characteristic(p.FTMS_TREADMILL_DATA) is not None:
                await client.start_notify(p.FTMS_TREADMILL_DATA, _safe(treadmill))
            elif client.services.get_characteristic(p.RSC_MEASUREMENT) is not None:
                log.warning("Kein FTMS Treadmill Data – lese RSC (ohne Steigung)")
                await client.start_notify(p.RSC_MEASUREMENT, _safe(self._rsc))
            else:
                raise RuntimeError("Weder FTMS noch RSC gefunden – bitte 'zulu_probe.py inspect' ausführen")

            if self.can_control:
                log.info("Steuerbar über FTMS%s", " (Technogym-Ablauf)" if self._technogym else "")
            self.bridge.set_connected(found, control=self.can_control)
            task = asyncio.create_task(self.ctl.run())
            try:
                await self._lost.wait()
            finally:
                task.cancel()
                self.ctl.reset()
                self.client = None
                self._controlled = self._started = False

    LEVER_HOLD_S = 1.0  # so lange muss eine Abweichung bestehen
    LEVER_SPEED = 0.2  # km/h
    LEVER_INCLINE = 0.5  # %

    def _check_lever(self, s: dict[str, Any]) -> None:
        """Hebel am Laufband erkennen und den neuen Wert übernehmen statt zurückzustellen.

        Nach einem eigenen Befehl läuft das Band erst noch auf den Wert zu (Steigung braucht lange).
        Darum zählt nicht die Abweichung selbst, sondern ob sie wieder wächst: Entfernt sich das Band
        länger als 1 s um mehr als 0,2 km/h bzw. 0,5 % von seiner größten Annäherung an unseren
        Befehl, hat jemand am Gerät verstellt. Während die Bridge eine Rampe fährt, wird nicht geprüft.
        """
        sp, ctl = self.ctl.setpoint, self.ctl
        speed, incline = s.get("speed_kmh"), s.get("incline_pct")
        if sp is None or ctl.target != sp or not self._started or speed is None or speed < 0.5:
            self._lever_since = None
            self._lever_ref = None
            return
        if self._lever_ref is None or self._lever_ref[0] != sp:
            self._lever_ref = (sp, abs(speed - sp[0]), abs((sp[1] if incline is None else incline) - sp[1]))
        _, best_speed, best_incline = self._lever_ref
        dev_speed = abs(speed - sp[0])
        dev_incline = abs(incline - sp[1]) if incline is not None else 0.0
        self._lever_ref = (sp, min(best_speed, dev_speed), min(best_incline, dev_incline))
        moved = dev_speed - best_speed >= self.LEVER_SPEED or dev_incline - best_incline >= self.LEVER_INCLINE
        now = time.monotonic()
        if not moved:
            self._lever_since = None
            return
        if self._lever_since is None:
            self._lever_since = now
            return
        if now - self._lever_since < self.LEVER_HOLD_S:
            return
        self._lever_since = None
        if incline is None or dev_incline - best_incline < self.LEVER_INCLINE:
            incline = sp[1]  # nur das Tempo verstellt; Steigung läuft evtl. noch nach
        speed_set = round(speed, 1) if dev_speed - best_speed >= self.LEVER_SPEED else sp[0]
        new = ctl.adopt(speed_set, incline)
        self._incline = round(incline, 1)  # das Gerät steht schon dort, nicht erneut senden
        self._lever_ref = None
        self._lever_n += 1
        log.info("Hebel am Laufband: %.1f km/h, %.1f %%%s", speed_set, incline,
                 f" – über dem Höchsttempo, zurück auf {new[0]:.1f}" if new[0] < speed_set else "")
        self.bridge.update({"lever": {"n": self._lever_n, "speed": new[0], "incline": new[1]}})

    def _publish_belt_state(self) -> None:
        state = self.belt.state(time.monotonic())
        if state == self._belt_state:
            return
        if state == "running":
            # Läuft, auch wenn am Gerät gestartet: kein zweites Start-Kommando schicken.
            self._started = True
            if self.ctl.blocked:
                log.info("Am Laufband wieder gestartet – Steuerung frei")
                self.ctl.blocked = None
                self.bridge.update({"belt_stopped": False})
        log.info("Laufband: %s", {"running": "läuft", "paused": "pausiert", "idle": "steht"}.get(state or "", "unklar"))
        self._belt_state = state
        self.bridge.update({"belt_state": state})

    def _rsc(self, _c, data: bytearray) -> None:
        b = bytes(data)
        speed = round(p.u16(b, 1) / 256 * 3.6, 2)
        values: dict[str, Any] = {"speed_kmh": speed, "pace_s_per_km": 3600 / speed if speed > 0.5 else None}
        if b[0] & 0x02:
            values["distance_m"] = p.u32(b, 4 + (2 if b[0] & 0x01 else 0)) / 10
        self.bridge.update(values)

    def _on_cp(self, _c, data: bytearray) -> None:
        b = bytes(data)
        if len(b) >= 3 and b[0] == p.CP_RESPONSE:
            if b[2] != 1:
                log.warning("Laufband lehnt Befehl 0x%02x ab: %s", b[1], CP_RESULTS.get(b[2], b[2]))
            if self._ack is not None and not self._ack.done():
                self._ack.set_result(b[2])

    def _on_text(self, _c, data: bytearray) -> None:
        log.debug("Technogym-Kanal: %r", bytes(data))

    def _on_status(self, _c, data: bytearray) -> None:
        b = bytes(data)
        if not b:
            return
        own = time.monotonic() < self._own_stop_until
        if b[0] == p.MS_SAFETY_KEY:
            self._started = False
            self.device_stopped("Sicherheitsschlüssel gezogen")
            self.belt.on_stopped(paused=False)
        elif b[0] == p.MS_STOPPED and own:
            self._own_stop_until = 0.0  # die Meldung zu unserem Stopp ist da; jede weitere kommt vom Gerät
            self.belt.on_stopped(paused=False)
        elif b[0] == p.MS_STOPPED:
            self._started = False
            paused = len(b) >= 2 and b[1] == 2
            self.belt.on_stopped(paused=paused)
            self.device_stopped("Am Laufband pausiert" if paused else "Am Laufband gestoppt")
        elif b[0] == p.MS_CONTROL_LOST:
            log.warning("Laufband hat die Steuerung entzogen")
            self._controlled = False
        self._publish_belt_state()


def _safe(handler):
    def wrapped(c, data):
        try:
            handler(c, data)
        except Exception as e:  # noqa: BLE001
            log.warning("Paket nicht lesbar: %s (%s)", e, bytes(data).hex())
    return wrapped
