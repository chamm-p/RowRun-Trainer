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
        on_error: Callable[[str | None], None] | None = None,
    ):
        self.bridge_max = bridge_max_speed
        self._write = write
        self._halt = halt
        self._on_error = on_error or (lambda _e: None)
        self.error: str | None = None
        self.target: tuple[float, float] | None = None
        self.setpoint: tuple[float, float] | None = None
        self.measured: tuple[float, float] = (0.0, 0.0)
        self.blocked: str | None = None  # Grund, falls am Gerät gestoppt
        self.limit = bridge_max_speed  # Höchsttempo aus dem letzten Befehl (Profil), gilt auch für die Hebel

    def set_target(self, speed: float, incline: float, user_max: float | None) -> tuple[float, float]:
        if self.blocked:
            raise ValueError(f"{self.blocked} – in der App pausieren und fortsetzen")
        limit = min(self.bridge_max, user_max or SPEED_MAX)
        self.limit = limit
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

    def adopt(self, speed: float, incline: float) -> tuple[float, float]:
        """Am Gerät per Hebel verstellt: neuen Wert übernehmen statt zurückzustellen.

        Über dem Höchsttempo fährt die Bridge auf die Grenze zurück (Rampe wie sonst).
        """
        new = (clamp_speed(speed, self.limit), clamp_incline(incline))
        self.setpoint = (round(speed, 1), round(incline, 1))
        self.target = new
        return new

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
                self._set_error(None)
            except Exception as e:  # noqa: BLE001
                log.warning("Laufband-Befehl fehlgeschlagen: %s", e)
                self._set_error(str(e) or type(e).__name__)
                await asyncio.sleep(1)

    def _set_error(self, error: str | None) -> None:
        """Fehler beim Schreiben ans Band an die App melden (der Befehl selbst war schon bestätigt)."""
        if error != self.error:
            self.error = error
            self._on_error(error)


class BeltState:
    """Läuft das Band? Aus der Laufzeit des Geräts abgeleitet, nicht aus dem Tempo.

    Im Stand meldet die MyRun die Werte des letzten Laufs weiter, die Laufzeit steht dann still.
    Startet man am Gerät, trennt die MyRun kurz die Verbindung; danach zählt die Laufzeit wieder.
    Ergebnis: "running", "paused", "idle" oder None (noch unklar, gerade erst verbunden).
    """

    STILL_AFTER_S = 3.0

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self._last: float | None = None
        self._first_at = 0.0
        self._changed_at = 0.0
        self._paused = False

    def on_elapsed(self, elapsed: float, now: float) -> None:
        if self._last is None:
            self._first_at = now
        elif elapsed != self._last:
            self._changed_at = now
            self._paused = False
        self._last = elapsed

    def on_stopped(self, paused: bool) -> None:
        """Gerät meldet Stopp oder Pause: sofort umschalten, nicht erst nach 3 s Stillstand."""
        self._changed_at = 0.0
        self._paused = paused

    def state(self, now: float) -> str | None:
        if self._changed_at and now - self._changed_at < self.STILL_AFTER_S:
            return "running"
        if self._last is None or (not self._changed_at and now - self._first_at < self.STILL_AFTER_S and not self._paused):
            return None
        return "paused" if self._paused else "idle"
