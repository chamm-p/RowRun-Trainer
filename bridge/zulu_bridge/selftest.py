"""Selbsttest ohne Bluetooth: ``python -m zulu_bridge.selftest``

Prüft Parser, Erkennungsregeln und die Sicherheitsregeln der Laufbandsteuerung.
"""

from __future__ import annotations

import asyncio

from . import protocol as p
from .devices.control import BeltController, BeltState


def p16(v: int) -> bytes:
    return v.to_bytes(2, "little")


def p24(v: int) -> bytes:
    return v.to_bytes(3, "little")


def parsers() -> None:
    gs = p.parse_c2_general_status(p24(12345) + p24(5000) + bytes([1, 0, 1, 1, 2]) + p24(2000) + p24(0) + bytes([0, 120]))
    assert gs["elapsed_s"] == 123.45 and gs["distance_m"] == 500.0 and gs["drag_factor"] == 120, gs
    s1 = p.parse_c2_additional_status_1(p24(1) + p16(4200) + bytes([24, 255]) + p16(11950) + p16(0) + p16(0) + p24(0) + bytes([0]))
    assert s1["spm"] == 24 and s1["hr"] is None and s1["pace_s_per_500m"] == 119.5, s1
    assert p.watts_from_pace(119.5) == 205 and p.watts_from_pace(None) is None

    flags = 0x0004 | 0x0008 | 0x0100 | 0x0400
    tm = p.parse_ftms_treadmill(p16(flags) + p16(1050) + p24(1234) + p16(15) + p16(0) + bytes([140]) + p16(600))
    assert tm == {"speed_kmh": 10.5, "distance_m": 1234, "incline_pct": 1.5, "hr": 140, "elapsed_s": 600}, tm
    # Echte MyRun-Pakete (Mitschnitt 20.12.2026): zwei Teile pro Sekunde, kcal/h = 0xFFFF
    a = p.parse_ftms_treadmill(bytes.fromhex("1f00" "b400" "0e0000" "00000000" "01000000"))
    assert a == {"distance_m": 14, "incline_pct": 0.0}, a
    b = p.parse_ftms_treadmill(bytes.fromhex("8006" "fa00" "0100ffffff" "18" "1c00"))
    assert b == {"speed_kmh": 2.5, "calories": 1, "elapsed_s": 28}, b
    c = p.parse_ftms_treadmill(bytes.fromhex("8000" "0000" "ffffffffff"))
    assert "calories" not in c, c
    assert p.TG_REQUEST_CONTROL.hex() == "0093f051e81b42928e"
    assert p.ftms_set_speed(10.5) == bytes([0x02, 0x1A, 0x04])
    assert p.ftms_set_incline(6.0) == bytes([0x03, 0x3C, 0x00])
    assert p.parse_hr_measurement(bytes([0x00, 152])) == 152
    assert p.parse_hr_measurement(bytes([0x01]) + p16(301)) == 301

    treadmill = {p.FTMS_SERVICE: bytes([0x01]) + p16(0b000001)}
    rower = {p.FTMS_SERVICE: bytes([0x01]) + p16(0b010000)}
    assert p.classify("PM5 431234567", [p.C2_DISCOVERY, p.FTMS_SERVICE], rower) == {"pm5": "Name beginnt mit PM5"}
    assert p.classify("MyRun", [p.FTMS_SERVICE], treadmill) == {"myrun": "FTMS-Gerätetyp Laufband"}
    assert p.classify("Garmin", [p.HRS_SERVICE], {}) == {"hr": "Herzfrequenz-Service"}


async def control() -> None:
    writes: list[tuple[float, float]] = []
    halted: list[bool] = []

    async def write(s: float, i: float) -> None:
        writes.append((s, i))

    async def halt() -> None:
        halted.append(True)

    c = BeltController(16.0, write, halt)
    # Grenzen: Bridge 16 km/h, Profil 14 km/h → 14; Steigung auf 0,5er-Schritte und max. 12 %
    assert c.set_target(18, 13.3, 14) == (14.0, 12.0)
    assert c.set_target(25, 2.2, None) == (16.0, 2.0)
    assert c.set_target(0.2, -1, None) == (0.8, 0.0)

    # Rampe: von 8 auf 12 km/h höchstens 0,5 km/h je 0,5 s
    c.measured = (8.0, 1.0)
    c.set_target(12, 1, None)
    speeds = []
    for _ in range(10):
        nxt = c.next_setpoint()
        assert nxt is not None
        await c._write(*nxt)
        c.setpoint = nxt
        speeds.append(nxt[0])
    assert speeds[:3] == [8.5, 9.0, 9.5] and speeds[-1] == 12.0, speeds
    assert all(b - a <= 0.5 + 1e-9 for a, b in zip([8.0] + speeds, speeds)), speeds

    # Verbindung weg: Ziel wird eingefroren, keine weitere Änderung
    c.set_target(15, 1, None)
    c.setpoint = (12.5, 1.0)
    c.freeze()
    assert c.next_setpoint() == (12.5, 1.0)

    await c.stop()
    assert halted and c.target is None and c.next_setpoint() is None

    # Stopp am Gerät: keine Tempo-Befehle mehr, bis die App einen Stopp schickt
    c.set_target(10, 1, None)
    c.device_stopped("Am Laufband gestoppt")
    assert c.next_setpoint() is None
    try:
        c.set_target(10, 1, None)
        raise AssertionError("Befehl nach Stopp am Gerät wurde angenommen")
    except ValueError:
        pass
    await c.stop()
    assert c.set_target(10, 1, None) == (10.0, 1.0)


def belt_state() -> None:
    """Läuft/pausiert/steht – aus der Laufzeit, wie die MyRun sie meldet."""
    b = BeltState()
    assert b.state(0) is None
    b.on_elapsed(28, 0.0)  # Werte vom letzten Lauf, Laufzeit steht
    b.on_elapsed(28, 1.0)
    assert b.state(1.0) is None  # gerade verbunden: noch unklar
    b.on_elapsed(28, 3.5)
    assert b.state(3.5) == "idle"
    b.on_elapsed(0, 10.0)  # am Gerät gestartet: Laufzeit beginnt neu
    assert b.state(10.0) == "running"
    b.on_elapsed(1, 11.0)
    assert b.state(13.5) == "running"
    assert b.state(14.5) == "idle"  # 3 s keine Änderung
    b.on_elapsed(2, 15.0)
    b.on_stopped(paused=True)
    assert b.state(15.1) == "paused"
    b.on_elapsed(3, 20.0)
    assert b.state(20.0) == "running"
    b.on_stopped(paused=False)
    assert b.state(20.1) == "idle"


def main() -> None:
    parsers()
    asyncio.run(control())
    belt_state()
    print("✅ Selbsttest bestanden (Parser, Erkennung, Laufband-Sicherheit, Bandzustand, MyRun-Pakete)")


if __name__ == "__main__":
    main()
