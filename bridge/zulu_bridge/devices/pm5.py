"""Concept2 PM5 über Bluetooth LE (offizielle Concept2-Services)."""

from __future__ import annotations

import logging
import time

from .. import protocol as p
from . import Driver

log = logging.getLogger(__name__)


IDLE_AFTER_S = 3.0


class PM5(Driver):
    async def run(self, found) -> None:
        from bleak import BleakClient

        self._lost.clear()
        # Der PM5 sendet nach dem Aufhören weiter die letzten Werte (Tempo, Schlagzahl).
        # Steht die Zeit still oder meldet er "nicht rudernd", gilt der Ruderer als ruhend.
        last = {"elapsed": None, "changed": time.monotonic(), "rowing": True}

        def idle() -> bool:
            return not last["rowing"] or time.monotonic() - last["changed"] > IDLE_AFTER_S

        async with BleakClient(found.device, disconnected_callback=lambda _c: self._lost.set()) as client:
            # Statusdaten alle 500 ms (0 = 1 s, 1 = 500 ms, 2 = 250 ms, 3 = 100 ms)
            try:
                await client.write_gatt_char(p.C2_SAMPLE_RATE, bytes([1]), response=True)
            except Exception as e:  # noqa: BLE001 – nicht kritisch
                log.warning("Sende-Frequenz nicht gesetzt: %s", e)

            def general(_c, data: bytearray) -> None:
                s = p.parse_c2_general_status(bytes(data))
                if s["elapsed_s"] != last["elapsed"]:
                    last["elapsed"], last["changed"] = s["elapsed_s"], time.monotonic()
                last["rowing"] = s["rowing_state"] != 0
                if not idle():
                    self.bridge.touch()  # es wird gerudert: nicht wegen Leerlauf trennen
                self.bridge.update({
                    "elapsed_s": s["elapsed_s"], "distance_m": s["distance_m"],
                    "workout_state": s["workout_state"], "rowing_state": s["rowing_state"],
                    "drag_factor": s["drag_factor"],
                })

            def status1(_c, data: bytearray) -> None:
                s = p.parse_c2_additional_status_1(bytes(data))
                pace = s["pace_s_per_500m"]
                if idle():
                    self.bridge.update({"spm": 0, "device_hr": s["hr"], "pace_s_per_500m": None, "watts": 0})
                    return
                self.bridge.update({
                    "spm": s["spm"], "device_hr": s["hr"], "pace_s_per_500m": pace,
                    "watts": p.watts_from_pace(pace) if s["spm"] else 0,
                })

            def status2(_c, data: bytearray) -> None:
                s = p.parse_c2_additional_status_2(bytes(data))
                self.bridge.update({"calories": s["total_calories"], "avg_watts": s["avg_power_w"]})

            for uuid, handler in [
                (p.C2_GENERAL_STATUS, general),
                (p.C2_ADDITIONAL_STATUS_1, status1),
                (p.C2_ADDITIONAL_STATUS_2, status2),
            ]:
                await client.start_notify(uuid, _safe(handler))
            self.bridge.set_connected(found, control=False)
            await self._lost.wait()


def _safe(handler):
    def wrapped(c, data):
        try:
            handler(c, data)
        except Exception as e:  # noqa: BLE001 – ein kaputtes Paket darf die Verbindung nicht beenden
            log.warning("Paket nicht lesbar: %s (%s)", e, bytes(data).hex())
    return wrapped
