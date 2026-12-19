"""Gerätetreiber. Jeder Treiber verbindet sich mit einem Gerät und meldet Messwerte an die Bridge."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ..ble import Found
    from ..bridge import Bridge


class Driver:
    can_control = False

    def __init__(self, bridge: "Bridge"):
        self.bridge = bridge
        self._lost = asyncio.Event()

    async def run(self, found: "Found | None") -> None:
        """Verbinden und Daten melden, bis die Verbindung abbricht."""
        raise NotImplementedError

    async def disconnect(self) -> None:
        self._lost.set()

    async def command(self, cmd: dict[str, Any]) -> None:
        raise ValueError(f"Befehl '{cmd.get('type')}' wird von diesem Gerät nicht unterstützt")

    def on_link_lost(self) -> None:
        """Verbindung zum Server weg: keine weiteren Änderungen am Gerät."""


def make_driver(bridge: "Bridge") -> Driver:
    kind, sim = bridge.cfg.device, bridge.cfg.simulate
    if sim:
        from .sim import SimPM5, SimTreadmill

        return SimPM5(bridge) if kind == "pm5" else SimTreadmill(bridge)
    if kind == "pm5":
        from .pm5 import PM5

        return PM5(bridge)
    from .ftms import Treadmill

    return Treadmill(bridge)
