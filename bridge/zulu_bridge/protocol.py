"""Bluetooth-UUIDs, Parser und Erkennungsregeln.

Dieselben Regeln wie in tools/zulu_probe.py (Phase 0). Ergebnisse aus Phase 0 fließen hier ein.
"""

from __future__ import annotations

import struct
from typing import Any


def sig(short: int) -> str:
    """Bluetooth-SIG-Kurz-UUID → volle UUID."""
    return f"0000{short:04x}-0000-1000-8000-00805f9b34fb"


def c2(short: int) -> str:
    """Concept2-PM5-UUID (Basis CE06xxxx-43E5-11E4-916C-0800200C9A66)."""
    return f"ce06{short:04x}-43e5-11e4-916c-0800200c9a66"


HRS_SERVICE = sig(0x180D)
HR_MEASUREMENT = sig(0x2A37)
RSC_SERVICE = sig(0x1814)
RSC_MEASUREMENT = sig(0x2A53)
FTMS_SERVICE = sig(0x1826)
FTMS_FEATURE = sig(0x2ACC)
FTMS_TREADMILL_DATA = sig(0x2ACD)
FTMS_SUPPORTED_SPEED = sig(0x2AD4)
FTMS_SUPPORTED_INCLINE = sig(0x2AD5)
FTMS_CONTROL_POINT = sig(0x2AD9)
FTMS_MACHINE_STATUS = sig(0x2ADA)

C2_DISCOVERY = c2(0x0000)
C2_ROWING_SERVICE = c2(0x0030)
C2_GENERAL_STATUS = c2(0x0031)
C2_ADDITIONAL_STATUS_1 = c2(0x0032)
C2_ADDITIONAL_STATUS_2 = c2(0x0033)
C2_SAMPLE_RATE = c2(0x0034)
C2_WORKOUT_SUMMARY = c2(0x0039)

# FTMS Control Point – Befehlscodes (Bluetooth „Fitness Machine Service“ 1.0)
CP_REQUEST_CONTROL = 0x00
CP_SET_TARGET_SPEED = 0x02  # uint16, 0,01 km/h
CP_SET_TARGET_INCLINE = 0x03  # sint16, 0,1 %
CP_START_RESUME = 0x07
CP_STOP_PAUSE = 0x08  # 1 = Stopp, 2 = Pause
CP_RESPONSE = 0x80

# Gerätestatus (0x2ADA), erstes Byte
MS_STOPPED = 0x02  # Parameter 1 = Stopp, 2 = Pause (am Gerät oder per Befehl)
MS_SAFETY_KEY = 0x03
MS_STARTED = 0x04
MS_CONTROL_LOST = 0xFF

# Technogym MyRun (getestet 20.12.2026, Ablauf nach github.com/kmoellenhoff/myrun_diagnostics):
# Steuerung wird mit dieser 9-Byte-Sequenz angefordert; ein einzelnes 0x00 lässt die MyRun trennen.
TG_REQUEST_CONTROL = bytes.fromhex("0093f051e81b42928e")
TG_SERVICE = "beb7705e-bd66-4501-80c0-0c8f0bcca1a5"
TG_TEXT_WRITE = "df1eb8e4-1753-4bb9-a6a6-e018040af0a3"
TG_TEXT_NOTIFY = "6f26de4b-dcef-4459-9465-931f1b144c20"
TG_SETUP = ("@DISABLE_PACE#", "@SSIUNITS#", "@RJSK_EN 1#", "@LJSK_EN 1#")


# ───────────────────────────── Byte-Helfer ─────────────────────────────


def u16(b: bytes, i: int) -> int:
    return b[i] | (b[i + 1] << 8)


def s16(b: bytes, i: int) -> int:
    return struct.unpack_from("<h", b, i)[0]


def u24(b: bytes, i: int) -> int:
    return b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)


def u32(b: bytes, i: int) -> int:
    return struct.unpack_from("<I", b, i)[0]


def need(b: bytes, n: int) -> None:
    if len(b) < n:
        raise ValueError(f"erwartet mindestens {n} Bytes, erhalten {len(b)}")


# ─────────────────────── Automatische Geräteerkennung ───────────────────────

FTMS_MACHINE_TYPES = ["Laufband", "Crosstrainer", "Stepper", "Treppensteiger", "Rudergerät", "Indoor-Bike"]


def parse_ftms_service_data(data: bytes) -> list[str]:
    if len(data) < 3:
        return []
    types = u16(data, 1)
    return [n for i, n in enumerate(FTMS_MACHINE_TYPES) if types >> i & 1]


def classify(name: str, uuids: list[str], service_data: dict[str, bytes]) -> dict[str, str]:
    """Ordnet ein Werbepaket Gerätearten zu. Ergebnis: {art: begründung}, Art ∈ pm5|myrun|hr."""
    kinds: dict[str, str] = {}
    uuids = [u.lower() for u in uuids]
    sdata = {k.lower(): bytes(v) for k, v in service_data.items()}

    if name.upper().startswith("PM5"):
        kinds["pm5"] = "Name beginnt mit PM5"
    elif C2_DISCOVERY in uuids or C2_ROWING_SERVICE in uuids:
        kinds["pm5"] = "Concept2-Service"

    ftms_types = parse_ftms_service_data(sdata[FTMS_SERVICE]) if FTMS_SERVICE in sdata else []
    if "pm5" not in kinds:
        if "Laufband" in ftms_types:
            kinds["myrun"] = "FTMS-Gerätetyp Laufband"
        elif FTMS_SERVICE in uuids and not ftms_types:
            kinds["myrun"] = "FTMS ohne Typangabe (unsicher)"
        elif RSC_SERVICE in uuids:
            kinds["myrun"] = "RSC-Service (unsicher)"

    if HRS_SERVICE in uuids:
        kinds["hr"] = "Herzfrequenz-Service"
    return kinds


# ─────────────────────────── Concept2 PM5 ───────────────────────────
# Quelle: Concept2 „PM5 Bluetooth Smart Interface Definition“.


def parse_c2_general_status(b: bytes) -> dict[str, Any]:
    need(b, 19)
    return {
        "elapsed_s": u24(b, 0) / 100,
        "distance_m": u24(b, 3) / 10,
        "workout_type": b[6],
        "interval_type": b[7],
        "workout_state": b[8],
        "rowing_state": b[9],
        "stroke_state": b[10],
        "drag_factor": b[18],
    }


def parse_c2_additional_status_1(b: bytes) -> dict[str, Any]:
    need(b, 17)
    pace = u16(b, 7) / 100
    return {
        "elapsed_s": u24(b, 0) / 100,
        "speed_mps": u16(b, 3) / 1000,
        "spm": b[5],
        "hr": None if b[6] in (0, 255) else b[6],
        "pace_s_per_500m": pace if pace > 0 else None,
    }


def parse_c2_additional_status_2(b: bytes) -> dict[str, Any]:
    need(b, 20)
    return {
        "elapsed_s": u24(b, 0) / 100,
        "interval_count": b[3],
        "avg_power_w": u16(b, 4),
        "total_calories": u16(b, 6),
    }


def watts_from_pace(pace_s_per_500m: float | None) -> int | None:
    """Concept2-Formel: Watt = 2,80 / (Pace pro Meter)³."""
    if not pace_s_per_500m or pace_s_per_500m <= 0:
        return None
    return round(2.8 / (pace_s_per_500m / 500) ** 3)


# ───────────────────────────── FTMS (Laufband) ─────────────────────────────


def parse_ftms_speed_range(b: bytes) -> dict[str, float]:
    need(b, 6)
    return {"min_kmh": u16(b, 0) / 100, "max_kmh": u16(b, 2) / 100, "step_kmh": u16(b, 4) / 100}


def parse_ftms_incline_range(b: bytes) -> dict[str, float]:
    need(b, 6)
    return {"min_pct": s16(b, 0) / 10, "max_pct": s16(b, 2) / 10, "step_pct": u16(b, 4) / 10}


def parse_ftms_treadmill(b: bytes) -> dict[str, Any]:
    need(b, 2)
    flags = u16(b, 0)
    i = 2
    out: dict[str, Any] = {}
    if not flags & 0x0001:  # Bit 0 = „More Data“; 0 heißt: Geschwindigkeit ist enthalten
        out["speed_kmh"] = u16(b, i) / 100
        i += 2
    if flags & 0x0002:
        i += 2  # Durchschnittsgeschwindigkeit
    if flags & 0x0004:
        out["distance_m"] = u24(b, i)
        i += 3
    if flags & 0x0008:
        out["incline_pct"] = s16(b, i) / 10
        i += 4
    if flags & 0x0010:
        i += 4  # Höhenmeter
    if flags & 0x0020:
        i += 1
    if flags & 0x0040:
        i += 1
    if flags & 0x0080:
        kcal = u16(b, i)
        if kcal != 0xFFFF:  # 0xFFFF = nicht verfügbar
            out["calories"] = kcal
        i += 5
    if flags & 0x0100:
        out["hr"] = b[i] or None
        i += 1
    if flags & 0x0200:
        i += 1
    if flags & 0x0400:
        out["elapsed_s"] = u16(b, i)
        i += 2
    return out


def ftms_set_speed(kmh: float) -> bytes:
    return bytes([CP_SET_TARGET_SPEED]) + round(kmh * 100).to_bytes(2, "little")


def ftms_set_incline(pct: float) -> bytes:
    return bytes([CP_SET_TARGET_INCLINE]) + struct.pack("<h", round(pct * 10))


# ───────────────────────── Puls ─────────────────────────


def parse_hr_measurement(b: bytes) -> int | None:
    need(b, 2)
    hr = u16(b, 1) if b[0] & 0x01 else b[1]
    return hr or None
