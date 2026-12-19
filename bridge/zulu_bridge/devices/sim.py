"""Simulierte Geräte (``simulate: true``): die ganze Kette ohne Bluetooth testen.

Das simulierte Laufband folgt Steuerbefehlen genauso wie ein echtes (mit Rampe).
Ohne Befehle läuft ein simulierter Läufer mit ruhigem Tempo.
"""

from __future__ import annotations

import asyncio
import math
import random
import time

from ..protocol import watts_from_pace
from . import Driver
from .ftms import TreadmillBase

TICK = 0.5


class _Body:
    """Puls folgt der Belastung verzögert."""

    def __init__(self):
        self.hr = 70.0

    def step(self, effort: float) -> int:
        target = 75 + 110 * max(0.0, min(1.0, effort))
        self.hr += (target - self.hr) * TICK / 20 + random.uniform(-0.4, 0.4)
        return round(self.hr)


class SimPM5(Driver):
    async def run(self, found) -> None:
        self._lost.clear()
        self.bridge.set_connected(None, control=False)
        t = dist = cal = 0.0
        body = _Body()
        while not self._lost.is_set():
            await asyncio.sleep(TICK)
            t += TICK
            pace = 124 + 4 * math.sin(t / 40) + random.uniform(-1.5, 1.5)
            dist += 500 / pace * TICK
            watts = watts_from_pace(pace) or 0
            cal += watts * TICK / 1000 * 4
            self.bridge.update({
                "elapsed_s": round(t, 1), "distance_m": round(dist, 1), "pace_s_per_500m": round(pace, 1),
                "watts": watts, "spm": 24 + random.choice((-1, 0, 0, 1)), "calories": round(cal),
                "device_hr": body.step(watts / 300),
            })


class SimTreadmill(TreadmillBase):
    can_control = True

    def __init__(self, bridge):
        super().__init__(bridge)
        self.belt: tuple[float, float] | None = None  # von der Steuerung gesetzt
        self.pause_until = 0.0

    async def _write(self, speed: float, incline: float) -> None:
        self.belt = (speed, incline)

    async def _halt(self) -> None:
        self.belt = None
        self.pause_until = time.monotonic() + 8

    async def run(self, found) -> None:
        self._lost.clear()
        self.bridge.set_connected(None, control=True)
        task = asyncio.create_task(self.ctl.run())
        t = dist = 0.0
        speed = incline = 0.0
        body = _Body()
        try:
            while not self._lost.is_set():
                await asyncio.sleep(TICK)
                t += TICK
                if self.belt:
                    want = self.belt
                elif time.monotonic() < self.pause_until:
                    want = (0.0, incline)
                else:
                    want = (9.5 + 0.5 * math.sin(t / 60), 1.0)  # simulierter Läufer stellt selbst ein
                speed += max(-TICK, min(TICK, want[0] - speed))  # Band: 1 km/h pro s
                incline += max(-0.25, min(0.25, want[1] - incline))
                dist += speed / 3.6 * TICK
                self.ctl.measured = (speed, incline)
                self.bridge.update({
                    "elapsed_s": round(t, 1), "distance_m": round(dist, 1), "speed_kmh": round(speed, 2),
                    "pace_s_per_km": 3600 / speed if speed > 0.5 else None, "incline_pct": round(incline, 1),
                    "device_hr": body.step((speed * (1 + 0.05 * incline) - 5) / 11),
                })
        finally:
            task.cancel()
            self.ctl.reset()
