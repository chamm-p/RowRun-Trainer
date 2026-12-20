"""Sichere Laufbandsteuerung (KONZEPT.md §4).

- Grenzen des MyRun: 0,8–20 km/h (0,1er-Schritte), 0–12 % Steigung (0,5er-Schritte)
- Höchsttempo: das kleinere aus Bridge-Config und Profil (kommt mit jedem Befehl)
- Geschwindigkeit ändert sich höchstens um 1 km/h pro Sekunde
- Bricht die Verbindung zum Server ab, wird das Ziel eingefroren: kein weiterer Befehl ans Band
- Der Not-Aus am Gerät hat immer Vorrang; die Bridge setzt danach nichts automatisch fort:
  Nach einem Stopp am Gerät (Taste, Sicherheitsschlüssel) werden Tempo-Befehle abgelehnt,
  bis die App einen Stopp schickt (Pause/Ende) und danach bewusst fortsetzt.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Awaitable, Callable

log = logging.getLogger(__name__)

SPEED_MIN, SPEED_MAX = 0.8, 20.0
INCLINE_MIN, INCLINE_MAX = 0.0, 12.0
RAMP_KMH_PER_S = 1.0
TICK_S = 0.5


def clamp_speed(v: float, max_speed: float) -> float:
    hi = max(SPEED_MIN, min(SPEED_MAX, max_speed))
    return round(max(SPEED_MIN, min(hi, v)), 1)


def clamp_incline(v: float) -> float:
    return round(max(INCLINE_MIN, min(INCLINE_MAX, v)) * 2) / 2


class BeltController:
    def __init__(
        self,
        bridge_max_speed: float,
        write: Callable[[float, float], Awaitable[None]],
        halt: Callable[[], Awaitable[None]],
    ):
        self.bridge_max = bridge_max_speed
        self._write = write
        self._halt = halt
        self.target: tuple[float, float] | None = None
        self.setpoint: tuple[float, float] | None = None
        self.measured: tuple[float, float] = (0.0, 0.0)
        self.blocked: str | None = None  # Grund, falls am Gerät gestoppt

    def set_target(self, speed: float, incline: float, user_max: float | None) -> tuple[float, float]:
        if self.blocked:
            raise ValueError(f"{self.blocked} – in der App pausieren und fortsetzen")
        limit = min(self.bridge_max, user_max or SPEED_MAX)
        self.target = (clamp_speed(speed, limit), clamp_incline(incline))
        return self.target

    async def stop(self) -> None:
        self.target = None
        self.setpoint = None
        self.blocked = None  # Stopp aus der App quittiert den Stopp am Gerät
        await self._halt()

    def device_stopped(self, reason: str) -> None:
        """Am Gerät gestoppt: Ziel verwerfen, bis die App quittiert nichts mehr senden."""
        if self.target is not None or self.setpoint is not None:
            log.warning("%s – Steuerung gesperrt, bis die App pausiert", reason)
        self.target = self.setpoint = None
        self.blocked = reason

    def freeze(self) -> None:
        """Verbindung zum Server weg: aktuellen Stand halten, nichts mehr ändern."""
        if self.target is not None:
            log.warning("Serververbindung weg – Laufband bleibt auf dem aktuellen Wert")
        self.target = self.setpoint

    def reset(self) -> None:
        self.target = self.setpoint = None
        self.blocked = None

    def next_setpoint(self) -> tuple[float, float] | None:
        if self.target is None:
            return None
        base_speed = self.setpoint[0] if self.setpoint else max(SPEED_MIN, self.measured[0])
        want_speed, want_incline = self.target
        step = RAMP_KMH_PER_S * TICK_S
        diff = want_speed - base_speed
        speed = round(base_speed + max(-step, min(step, diff)), 1)
        return (speed, want_incline)

    async def run(self) -> None:
        while True:
            await asyncio.sleep(TICK_S)
            nxt = self.next_setpoint()
            if nxt is None or nxt == self.setpoint:
                continue
            try:
                await self._write(*nxt)
                self.setpoint = nxt
            except Exception as e:  # noqa: BLE001
                log.warning("Laufband-Befehl fehlgeschlagen: %s", e)
                await asyncio.sleep(1)
