"""Bluetooth-Suche: Gerät automatisch finden, merken, Pulssensoren suchen.

BlueZ erlaubt nur eine Suche gleichzeitig. Alle Suchen laufen deshalb über ``SCAN_LOCK``.
"""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .protocol import classify

log = logging.getLogger(__name__)

SCAN_LOCK = asyncio.Lock()


@dataclass
class Found:
    device: Any  # bleak.BLEDevice
    address: str
    name: str
    rssi: int
    reason: str


async def scan(timeout: float) -> list[dict[str, Any]]:
    """Sucht Geräte und ordnet sie zu. Sortiert nach Signalstärke (stärkstes zuerst)."""
    from bleak import BleakScanner

    async with SCAN_LOCK:
        found = await BleakScanner.discover(timeout=timeout, return_adv=True)
    rows = []
    for address, (device, adv) in found.items():
        name = adv.local_name or device.name or ""
        uuids = [u.lower() for u in (adv.service_uuids or [])]
        sdata = {k.lower(): bytes(v) for k, v in (adv.service_data or {}).items()}
        rows.append({
            "device": device, "address": address, "name": name, "rssi": adv.rssi,
            "kinds": classify(name, uuids, sdata),
        })
    rows.sort(key=lambda r: r["rssi"], reverse=True)
    return rows


def best(rows: list[dict[str, Any]], kind: str) -> Found | None:
    """Sichere Treffer vor unsicheren, dann stärkstes Signal."""
    hits = [r for r in rows if kind in r["kinds"]]
    hits.sort(key=lambda r: ("unsicher" in r["kinds"][kind], -r["rssi"]))
    if not hits:
        return None
    r = hits[0]
    return Found(r["device"], r["address"], r["name"], r["rssi"], r["kinds"][kind])


class Discovery:
    """Findet das Gerät der Bridge.

    Das zuletzt verbundene Gerät ist gemerkt, und nur dieses wird gesucht. Ein anderes Gerät kommt
    erst infrage, wenn das gemerkte verworfen wurde (forget, in der App „Anderes Gerät“).
    """

    def __init__(self, kind: str, state_dir: Path):
        self.kind = kind
        self.file = state_dir / "state.json"
        self.misses = 0
        self._epoch = 0  # zählt jedes Verwerfen
        self._found_epoch = 0

    def _load(self) -> dict[str, Any]:
        try:
            return json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _save(self, data: dict[str, Any]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self.file.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    @property
    def known(self) -> dict[str, Any] | None:
        return self._load().get("device")

    def remember(self, found: Found) -> None:
        """Erst nach erfolgreicher Verbindung merken, sonst hinge die Bridge an einem Fehltreffer."""
        if self._found_epoch != self._epoch:
            return  # wurde während des Verbindens verworfen
        device = {"address": found.address, "name": found.name}
        data = self._load()
        if data.get("device") != device:
            self._save({**data, "device": device})

    def forget(self) -> None:
        data = self._load()
        data.pop("device", None)
        self._save(data)
        self.misses = 0
        self._epoch += 1

    async def find(self) -> Found | None:
        from bleak import BleakScanner

        epoch = self._epoch
        known = self.known
        if known:
            async with SCAN_LOCK:
                device = await BleakScanner.find_device_by_address(known["address"], timeout=10)
            if epoch != self._epoch:
                return None  # inzwischen verworfen: neu suchen
            if device is None:
                self.misses += 1
                log.info("Gemerktes Gerät %s nicht gefunden (%d×)", known["address"], self.misses)
                return None
            hit = Found(device, known["address"], known.get("name", ""), -60, "gemerktes Gerät")
        else:
            hit = best(await scan(12), self.kind)
            if hit is None:
                return None
            log.info("Gefunden: %s %s (%d dBm, %s)", hit.address, hit.name, hit.rssi, hit.reason)
        self.misses = 0
        self._found_epoch = epoch
        return hit


async def scan_hr(timeout: float = 12) -> list[dict[str, Any]]:
    rows = await scan(timeout)
    return [
        {"name": r["name"], "address": r["address"], "rssi": r["rssi"]}
        for r in rows if "hr" in r["kinds"]
    ]


async def find_hr(address: str | None, name: str | None) -> Found | None:
    """Pulssensor wiedererkennen: zuerst über die Adresse, sonst über den Namen.

    Ohne Adresse und Namen: jeder Pulssensor in der Nähe (stärkstes Signal).
    Apple Watch und iPhone wechseln ihre Adresse regelmäßig, deshalb zählt der Name mit.
    """
    rows = [r for r in await scan(10) if "hr" in r["kinds"]]
    if address:
        for r in rows:
            if r["address"].lower() == address.lower():
                return Found(r["device"], r["address"], r["name"], r["rssi"], "Adresse")
    if name:
        for r in rows:
            if r["name"] == name:
                return Found(r["device"], r["address"], r["name"], r["rssi"], "Name")
    if not address and not name and rows:
        r = rows[0]
        return Found(r["device"], r["address"], r["name"], r["rssi"], "stärkstes Signal")
    return None
