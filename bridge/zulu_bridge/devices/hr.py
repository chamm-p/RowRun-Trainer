"""Pulsuhr oder Pulsgurt (Standard-BLE-Herzfrequenz-Service): Garmin „Herzfrequenz übertragen“,
Apple Watch mit Sende-App oder Brustgurt.

Ablauf vor dem Training (Befehl ``use_hr``): Erst wenn PM5 bzw. Laufband verbunden ist, sucht die
Bridge nach der Uhr. Die zuletzt benutzte Uhr oder die einzige in der Nähe verbindet sie von selbst,
bei mehreren meldet sie eine Liste (Status ``choose``), und die App lässt wählen.
Nach dem Training (``release_hr``) ist die Uhr wieder frei.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import TYPE_CHECKING, Any

from .. import protocol as p
from ..ble import connect, scan

if TYPE_CHECKING:
    from ..bridge import Bridge

log = logging.getLogger(__name__)

FRESH_S = 5
SCAN_S = 6  # kurz, damit PM5/Laufband nie lange auf den Funk warten
SETTLE_S = 6  # so lange muss PM5/Laufband verbunden sein, bevor gesucht wird: eine Suche direkt nach
#               dem Verbinden fiel mit Abrissen der frischen Verbindung zusammen (PM5, nach 3 s)
SILENT_S = 20  # verbunden, aber keine Pakete mehr (Sende-App beendet): neu suchen
SEEN_S = 25  # so lange bleibt eine Uhr nach dem letzten Lebenszeichen in der Liste
ABANDONED_S = 300  # App ohne Abmeldung geschlossen: Uhr freigeben

SIM_ROWS = [
    {"device": None, "address": "sim-hr-1", "name": "Simulierte Apple Watch", "rssi": -48},
    {"device": None, "address": "sim-hr-2", "name": "Simulierte Garmin", "rssi": -61},
]


def decide(rows: list[dict[str, Any]], address: str | None, name: str | None,
           patient: bool, choosing: bool) -> dict[str, Any] | list[dict[str, Any]] | None:
    """Welche Uhr? Eine Zeile = verbinden, Liste = der Mensch wählt, None = weitersuchen.

    ``patient``: Die bekannte Uhr fehlt, wird aber noch erwartet – nicht gleich eine fremde nehmen.
    Apple-Geräte wechseln ihre Adresse regelmäßig, deshalb zählt auch der Name, sofern er eindeutig ist.
    """
    if choosing:
        return rows
    if address:
        for r in rows:
            if r["address"].lower() == address.lower():
                return r
    if name:
        same = [r for r in rows if r["name"] == name]
        if same:
            return same[0] if len(same) == 1 else same
    if not rows or ((address or name) and patient):
        return None
    return rows[0] if len(rows) == 1 else rows


class HeartRate:
    def __init__(self, bridge: "Bridge"):
        self.bridge = bridge
        self.want: dict[str, Any] | None = None  # {"address", "name", "user"}
        self.choosing = False
        self.state = "off"  # off | searching | choose | connected
        self.name: str | None = None
        self.address: str | None = None
        self.sensors: list[dict[str, Any]] = []
        self._seen: dict[str, tuple[dict[str, Any], float]] = {}
        self._misses = 0
        self._patience = 2  # Suchläufe, bevor statt der bekannten Uhr eine andere infrage kommt
        self._value: int | None = None
        self._ts = 0.0
        self._changed = asyncio.Event()
        self._lost = asyncio.Event()

    # ───────────── Befehle ─────────────

    def use(self, address: str | None, name: str | None, user: str | None = None, mode: str = "auto") -> None:
        """auto = bekannte oder einzige Uhr, pick = diese hier, choose = Liste zeigen."""
        if mode == "auto" and self.want is not None and self.want["user"] == user:
            return  # läuft schon für diese Person: Verbindung und Auswahl nicht anfassen
        self.want = {"address": address or None, "name": name or None, "user": user}
        self.choosing = mode == "choose"
        self._misses, self._patience = 0, 2
        if mode != "pick":
            self._seen.clear()
        self._interrupt()

    def release(self) -> None:
        self.want = None
        self.choosing = False
        self._seen.clear()
        self._interrupt()

    def _interrupt(self) -> None:
        self._changed.set()
        self._lost.set()

    # ───────────── Auskunft ─────────────

    def value(self) -> int | None:
        return self._value if time.monotonic() - self._ts < FRESH_S else None

    def payload(self) -> dict[str, Any]:
        return {"state": self.state, "name": self.name, "address": self.address, "sensors": self.sensors}

    def _set(self, state: str, name: str | None = None, address: str | None = None,
             sensors: list[dict[str, Any]] | None = None) -> None:
        sensors = sensors or []
        before = (self.state, self.name, self.address, {s["address"] for s in self.sensors})
        if (state, name, address, {s["address"] for s in sensors}) != before:
            self.state, self.name, self.address, self.sensors = state, name, address, sensors
            self.bridge.status_changed()

    # ───────────── Ablauf ─────────────

    async def _wait(self, seconds: float) -> None:
        """Warten, aber auf neue Befehle sofort reagieren."""
        try:
            await asyncio.wait_for(self._changed.wait(), timeout=seconds)
        except asyncio.TimeoutError:
            pass

    def _abandoned(self) -> bool:
        return time.monotonic() - self.bridge.last_activity > ABANDONED_S

    def _device_steady(self) -> bool:
        """PM5/Laufband hat Vorrang: Uhr erst suchen und verbinden, wenn dessen Verbindung steht."""
        b = self.bridge
        return b.connected and (b.cfg.simulate or time.monotonic() - b.connected_at >= SETTLE_S)

    async def _rows(self) -> list[dict[str, Any]]:
        """Uhren in der Nähe, stärkstes Signal zuerst. PM5 und Laufband senden teils selbst Puls: nicht mitzählen."""
        if self.bridge.cfg.simulate:
            await asyncio.sleep(2)
            rows = SIM_ROWS
        else:
            rows = [r for r in await scan(SCAN_S) if "hr" in r["kinds"] and not {"pm5", "myrun"} & set(r["kinds"])]
        now = time.monotonic()
        self._seen.update({r["address"]: (r, now) for r in rows})
        self._seen = {a: (r, ts) for a, (r, ts) in self._seen.items() if now - ts < SEEN_S}
        return sorted((r for r, _ in self._seen.values()), key=lambda r: -r["rssi"])

    async def run(self) -> None:
        while True:
            try:
                await self._step()
            except Exception as e:  # noqa: BLE001 – die Pulssuche darf die Bridge nie beenden
                log.warning("Pulsuhr: %s", e)
                await self._wait(3)

    async def _step(self) -> None:
        self._changed.clear()
        want = self.want
        if want is not None and self._abandoned():
            log.info("App meldet sich nicht mehr – Pulsuhr freigegeben")
            self.release()
            return
        if want is None:
            self._value = None
            self._set("off")
            await self._changed.wait()
            return
        if not self.choosing:
            self._set("searching", want["name"])
        elif self.state != "choose":
            self._set("searching")
        if not self._device_steady():
            await self._wait(1)  # solange bleibt der Funk frei
            return

        row = None
        if not self.choosing and want["address"] in self._seen:  # eben aus der Liste gewählt
            row, ts = self._seen[want["address"]]
            if time.monotonic() - ts > SEEN_S:
                row = None
        if row is None:
            if self._misses == 0 and not self.choosing:
                log.info("Suche Pulsuhr")
            rows = await self._rows()
            if self.want is not want:
                return
            if not self._device_steady():
                log.info("Gerät während der Suche getrennt – Pulsuhr wartet")
                return
            hit = decide(rows, want["address"], want["name"], self._misses < self._patience, self.choosing)
            if isinstance(hit, list) and hit:
                self.choosing = True
                self._set("choose", sensors=[{k: r[k] for k in ("name", "address", "rssi")} for r in hit])
                await self._wait(2)
                return
            if not isinstance(hit, dict):
                if self.choosing:
                    self._set("searching")
                self._misses += 1
                await self._wait(3 if self._misses < 15 else 12)  # lange nichts gefunden: Funk schonen
                return
            row = hit
        self._seen.pop(row["address"], None)
        if await self._connect(row, want):
            self._misses, self._patience = 0, 4  # Abbruch im Training: auf dieselbe Uhr warten
        else:
            self._misses += 1
        self._value = None
        await self._wait(1)

    def _connected(self, row: dict[str, Any], want: dict[str, Any]) -> None:
        want["address"], want["name"] = row["address"], row["name"] or None
        log.info("Pulsuhr verbunden: %s %s", row["address"], row["name"])
        self._set("connected", row["name"] or row["address"], row["address"])

    async def _connect(self, row: dict[str, Any], want: dict[str, Any]) -> bool:
        """Verbinden und lesen, bis die Uhr weg ist. True, wenn die Verbindung stand."""
        self._lost.clear()
        if self.want is not want:
            return False
        if self.bridge.cfg.simulate:
            self._connected(row, want)
            await self._lost.wait()
            return True
        packet = time.monotonic()

        def on_hr(_c, data: bytearray) -> None:
            nonlocal packet
            packet = time.monotonic()
            try:
                hr = p.parse_hr_measurement(bytes(data))
            except ValueError:
                return
            if hr:
                self._value, self._ts = hr, time.monotonic()

        ok = False
        try:
            async with connect(row["device"], self._lost.set, timeout=12) as client:
                await client.start_notify(p.HR_MEASUREMENT, on_hr)
                if self.want is not want:
                    return False
                ok = True
                packet = time.monotonic()
                self._connected(row, want)
                while not self._lost.is_set():
                    try:
                        await asyncio.wait_for(self._lost.wait(), timeout=5)
                    except asyncio.TimeoutError:
                        pass
                    if time.monotonic() - packet > SILENT_S:
                        log.info("Pulsuhr sendet nicht mehr – suche neu")
                        break
                    if self._abandoned():
                        break
        except Exception as e:  # noqa: BLE001
            log.warning("Pulsuhr-Verbindung: %s", str(e) or type(e).__name__)
        log.info("Pulsuhr getrennt")
        return ok
