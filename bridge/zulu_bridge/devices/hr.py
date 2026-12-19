"""Pulssensor (Standard-BLE-Herzfrequenz-Service): Garmin „Herzfrequenz übertragen“,
Apple Watch mit Sende-App oder Brustgurt.

Die Bridge verbindet sich nur während eines Trainings (Befehl ``use_hr``) und trennt danach
wieder (``release_hr``). So bleibt der Sensor sonst für Uhr, Handy oder PM5 frei.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import TYPE_CHECKING, Any

from .. import protocol as p
from ..ble import find_hr

if TYPE_CHECKING:
    from ..bridge import Bridge

log = logging.getLogger(__name__)

FRESH_S = 5


class HeartRate:
    def __init__(self, bridge: "Bridge"):
        self.bridge = bridge
        self.want: dict[str, Any] | None = None  # {"address", "name"}; beides leer = jeder Sensor
        self.state = "off"  # off | searching | connected
        self.name: str | None = None
        self._value: int | None = None
        self._ts = 0.0
        self._changed = asyncio.Event()
        self._lost = asyncio.Event()

    def use(self, address: str | None, name: str | None) -> None:
        self.want = {"address": address or None, "name": name or None}
        self._changed.set()
        self._lost.set()

    def release(self) -> None:
        self.want = None
        self._changed.set()
        self._lost.set()

    def value(self) -> int | None:
        return self._value if time.monotonic() - self._ts < FRESH_S else None

    def _set(self, state: str, name: str | None = None) -> None:
        if (state, name) != (self.state, self.name):
            self.state, self.name = state, name
            self.bridge.status_changed()

    async def run(self) -> None:
        while True:
            if self.want is None:
                self._set("off")
                self._value = None
                self._changed.clear()
                await self._changed.wait()
                continue
            want = self.want
            self._changed.clear()
            if self.bridge.cfg.simulate:
                self._set("connected", "Simulierter Pulsgurt")
                await self._changed.wait()
                continue
            self._set("searching", want.get("name"))
            try:
                found = await find_hr(want.get("address"), want.get("name"))
            except Exception as e:  # noqa: BLE001
                log.warning("Pulssuche fehlgeschlagen: %s", e)
                found = None
            if self.want is not want:
                continue
            if not found:
                await asyncio.sleep(3)
                continue
            await self._connect(found)
            self._value = None
            await asyncio.sleep(1)

    async def _connect(self, found) -> None:
        from bleak import BleakClient

        def on_hr(_c, data: bytearray) -> None:
            try:
                hr = p.parse_hr_measurement(bytes(data))
            except ValueError:
                return
            if hr:
                self._value, self._ts = hr, time.monotonic()

        self._lost.clear()
        try:
            async with BleakClient(found.device, disconnected_callback=lambda _c: self._lost.set()) as client:
                await client.start_notify(p.HR_MEASUREMENT, on_hr)
                log.info("Pulssensor verbunden: %s %s", found.address, found.name)
                self._set("connected", found.name or found.address)
                await self._lost.wait()
        except Exception as e:  # noqa: BLE001
            log.warning("Pulssensor-Verbindung: %s", e)
        log.info("Pulssensor getrennt")
