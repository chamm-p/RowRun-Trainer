"""Laufband über Bluetooth FTMS (Fitness Machine Service), z. B. Technogym MyRun.

Lesen: Treadmill Data (0x2ACD), ersatzweise RSC (0x2A53).
Steuern: FTMS Control Point (0x2AD9), falls das Laufband ihn anbietet.
Ob der MyRun das so unterstützt oder Bluetooth Classic braucht, klärt Phase 0
(``zulu_probe.py inspect --kind myrun``). Bis dahin ist die Steuerung nur nach Standard gebaut.
"""

from __future__ import annotations

import logging
from typing import Any

from .. import protocol as p
from . import Driver
from .control import BeltController

log = logging.getLogger(__name__)

CP_RESULTS = {1: "ok", 2: "nicht unterstützt", 3: "ungültiger Wert", 4: "fehlgeschlagen", 5: "keine Steuerberechtigung"}


class TreadmillBase(Driver):
    """Gemeinsame Befehle für echtes und simuliertes Laufband."""

    def __init__(self, bridge):
        super().__init__(bridge)
        self.ctl = BeltController(bridge.cfg.max_speed_kmh, self._write, self._halt)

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
            return None
        return await super().command(cmd)

    def on_link_lost(self) -> None:
        self.ctl.freeze()


class Treadmill(TreadmillBase):
    def __init__(self, bridge):
        super().__init__(bridge)
        self.client = None
        self._started = False
        self._incline: float | None = None

    async def _cp(self, payload: bytes) -> None:
        await self.client.write_gatt_char(p.FTMS_CONTROL_POINT, payload, response=True)

    async def _write(self, speed: float, incline: float) -> None:
        if self.client is None:
            raise RuntimeError("nicht verbunden")
        if not self._started:
            await self._cp(bytes([p.CP_REQUEST_CONTROL]))
            await self._cp(bytes([p.CP_START_RESUME]))
            self._started = True
        await self._cp(p.ftms_set_speed(speed))
        if incline != self._incline:
            await self._cp(p.ftms_set_incline(incline))
            self._incline = incline

    async def _halt(self) -> None:
        if self.client is not None and self._started:
            await self._cp(bytes([p.CP_STOP_PAUSE, 1]))
        self._started = False
        self._incline = None

    async def run(self, found) -> None:
        import asyncio

        from bleak import BleakClient

        self._lost.clear()
        async with BleakClient(found.device, disconnected_callback=lambda _c: self._lost.set()) as client:
            self.client = client
            self._started = False
            cp = client.services.get_characteristic(p.FTMS_CONTROL_POINT)
            self.can_control = cp is not None and bool({"write", "write-without-response"} & set(cp.properties))
            if self.can_control:
                await client.start_notify(p.FTMS_CONTROL_POINT, self._on_cp)  # Antworten kommen als Indication

            def treadmill(_c, data: bytearray) -> None:
                s = p.parse_ftms_treadmill(bytes(data))
                if "hr" in s:
                    s["device_hr"] = s.pop("hr")
                if "speed_kmh" in s:
                    s["pace_s_per_km"] = 3600 / s["speed_kmh"] if s["speed_kmh"] > 0.5 else None
                self.ctl.measured = (s.get("speed_kmh", self.ctl.measured[0]), s.get("incline_pct", self.ctl.measured[1]))
                self.bridge.update(s)

            if client.services.get_characteristic(p.FTMS_TREADMILL_DATA) is not None:
                await client.start_notify(p.FTMS_TREADMILL_DATA, _safe(treadmill))
            elif client.services.get_characteristic(p.RSC_MEASUREMENT) is not None:
                log.warning("Kein FTMS Treadmill Data – lese RSC (ohne Steigung)")
                await client.start_notify(p.RSC_MEASUREMENT, _safe(self._rsc))
            else:
                raise RuntimeError("Weder FTMS noch RSC gefunden – bitte 'zulu_probe.py inspect' ausführen")

            self.bridge.set_connected(found, control=self.can_control)
            task = asyncio.create_task(self.ctl.run())
            try:
                await self._lost.wait()
            finally:
                task.cancel()
                self.ctl.reset()
                self.client = None

    def _rsc(self, _c, data: bytearray) -> None:
        b = bytes(data)
        speed = round(p.u16(b, 1) / 256 * 3.6, 2)
        values: dict[str, Any] = {"speed_kmh": speed, "pace_s_per_km": 3600 / speed if speed > 0.5 else None}
        if b[0] & 0x02:
            values["distance_m"] = p.u32(b, 4 + (2 if b[0] & 0x01 else 0)) / 10
        self.bridge.update(values)

    def _on_cp(self, _c, data: bytearray) -> None:
        b = bytes(data)
        if len(b) >= 3 and b[0] == p.CP_RESPONSE and b[2] != 1:
            log.warning("Laufband lehnt Befehl 0x%02x ab: %s", b[1], CP_RESULTS.get(b[2], b[2]))


def _safe(handler):
    def wrapped(c, data):
        try:
            handler(c, data)
        except Exception as e:  # noqa: BLE001
            log.warning("Paket nicht lesbar: %s (%s)", e, bytes(data).hex())
    return wrapped
