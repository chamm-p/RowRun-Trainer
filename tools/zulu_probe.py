#!/usr/bin/env python3
"""zulu-probe – Bluetooth-Machbarkeitstests für zulu-training (Phase 0).

Läuft auf dem Raspberry Pi (Linux/BlueZ) und auf dem Mac (CoreBluetooth).
Auf dem Mac sind Geräteadressen UUIDs statt MAC-Adressen.

Befehle:
  find [pm5|myrun|hr]  zeigen, welches Gerät automatisch gewählt würde (wie später die Bridge)
  pm5 [ADRESSE]        Live-Daten vom Concept2 PM5
  ftms [ADRESSE]       Live-Daten eines FTMS-Laufbands (z. B. Technogym MyRun)
  hr [ADRESSE]         Puls von einem BLE-Herzfrequenzsensor (Garmin, Apple-Watch-App, Gurt)
  inspect --kind myrun alle GATT-Services eines Geräts auflisten (Diagnose)
  scan                 alle Bluetooth-LE-Geräte in der Nähe auflisten (Diagnose)
  selftest             Parser und Erkennungsregeln mit Beispieldaten prüfen (ohne Bluetooth)

Ohne ADRESSE wird das Gerät automatisch erkannt. Eine Adresse braucht man nur zur Diagnose.
Mit --record DATEI werden alle empfangenen Rohdaten als JSON-Lines gespeichert
(Grundlage für den späteren MQTT-Simulator).

Dieses Skript schreibt NIE auf Steuer-Characteristics von Laufbändern.
Beim PM5 wird nur die Sende-Frequenz der Statusdaten eingestellt.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import struct
import sys
import time
from pathlib import Path
from typing import Any, Callable

# ─────────────────────────────── UUIDs ───────────────────────────────


def sig(short: int) -> str:
    """Bluetooth-SIG-Kurz-UUID → volle UUID."""
    return f"0000{short:04x}-0000-1000-8000-00805f9b34fb"


def c2(short: int) -> str:
    """Concept2-PM5-UUID (Basis CE06xxxx-43E5-11E4-916C-0800200C9A66)."""
    return f"ce06{short:04x}-43e5-11e4-916c-0800200c9a66"


DIS_SERVICE = sig(0x180A)
HRS_SERVICE = sig(0x180D)
HR_MEASUREMENT = sig(0x2A37)
RSC_SERVICE = sig(0x1814)
RSC_MEASUREMENT = sig(0x2A53)
FTMS_SERVICE = sig(0x1826)
FTMS_FEATURE = sig(0x2ACC)
FTMS_TREADMILL_DATA = sig(0x2ACD)
FTMS_TRAINING_STATUS = sig(0x2AD3)
FTMS_SUPPORTED_SPEED = sig(0x2AD4)
FTMS_SUPPORTED_INCLINE = sig(0x2AD5)
FTMS_CONTROL_POINT = sig(0x2AD9)
FTMS_MACHINE_STATUS = sig(0x2ADA)

C2_DISCOVERY = c2(0x0000)
C2_INFO_SERVICE = c2(0x0010)
C2_CONTROL_SERVICE = c2(0x0020)
C2_ROWING_SERVICE = c2(0x0030)
C2_GENERAL_STATUS = c2(0x0031)
C2_ADDITIONAL_STATUS_1 = c2(0x0032)
C2_ADDITIONAL_STATUS_2 = c2(0x0033)
C2_SAMPLE_RATE = c2(0x0034)
C2_STROKE_DATA = c2(0x0035)
C2_ADDITIONAL_STROKE_DATA = c2(0x0036)
C2_SPLIT_DATA = c2(0x0037)
C2_ADDITIONAL_SPLIT_DATA = c2(0x0038)
C2_WORKOUT_SUMMARY = c2(0x0039)
C2_ADDITIONAL_WORKOUT_SUMMARY = c2(0x003A)
C2_HR_BELT_INFO = c2(0x003B)

KNOWN_UUIDS: dict[str, str] = {
    DIS_SERVICE: "Device Information",
    sig(0x2A29): "Hersteller",
    sig(0x2A24): "Modellnummer",
    sig(0x2A25): "Seriennummer",
    sig(0x2A26): "Firmware",
    sig(0x2A27): "Hardware-Revision",
    sig(0x2A28): "Software-Revision",
    sig(0x180F): "Battery",
    sig(0x2A19): "Akkustand",
    HRS_SERVICE: "Heart Rate (HRS)",
    HR_MEASUREMENT: "Heart Rate Measurement",
    RSC_SERVICE: "Running Speed and Cadence (RSC)",
    RSC_MEASUREMENT: "RSC Measurement",
    FTMS_SERVICE: "Fitness Machine (FTMS)",
    FTMS_FEATURE: "FTMS Feature",
    FTMS_TREADMILL_DATA: "FTMS Treadmill Data",
    FTMS_TRAINING_STATUS: "FTMS Training Status",
    FTMS_SUPPORTED_SPEED: "FTMS Supported Speed Range",
    FTMS_SUPPORTED_INCLINE: "FTMS Supported Inclination Range",
    FTMS_CONTROL_POINT: "FTMS Control Point (Steuerung)",
    FTMS_MACHINE_STATUS: "FTMS Machine Status",
    C2_DISCOVERY: "Concept2 PM5 (Discovery)",
    C2_INFO_SERVICE: "Concept2 Info",
    C2_CONTROL_SERVICE: "Concept2 Control (CSAFE)",
    c2(0x0021): "Concept2 CSAFE Receive",
    c2(0x0022): "Concept2 CSAFE Transmit",
    C2_ROWING_SERVICE: "Concept2 Rowing",
    C2_GENERAL_STATUS: "C2 General Status",
    C2_ADDITIONAL_STATUS_1: "C2 Additional Status 1",
    C2_ADDITIONAL_STATUS_2: "C2 Additional Status 2",
    C2_SAMPLE_RATE: "C2 Sample Rate",
    C2_STROKE_DATA: "C2 Stroke Data",
    C2_ADDITIONAL_STROKE_DATA: "C2 Additional Stroke Data",
    C2_SPLIT_DATA: "C2 Split/Interval Data",
    C2_ADDITIONAL_SPLIT_DATA: "C2 Additional Split/Interval Data",
    C2_WORKOUT_SUMMARY: "C2 End of Workout Summary",
    C2_ADDITIONAL_WORKOUT_SUMMARY: "C2 Additional Workout Summary",
    C2_HR_BELT_INFO: "C2 Heart Rate Belt Info",
    c2(0x003C): "C2 Force Curve",
    c2(0x0080): "C2 Multiplexed Information",
}


def uuid_label(uuid: str) -> str:
    return KNOWN_UUIDS.get(uuid.lower(), "")


# ─────────────────────── Automatische Geräteerkennung ───────────────────────
# Dieselben Regeln nutzt später die Bridge. Phase 0 prüft, ob sie an den echten Geräten greifen.

# FTMS-Service-Daten in der Werbung: Byte 0 = Flags, Byte 1–2 = Gerätetyp (Bitfeld).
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


KIND_LABELS = {"pm5": "Concept2 PM5", "myrun": "Laufband (MyRun)", "hr": "Pulssensor"}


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


# ─────────────────────────── Parser: Concept2 ───────────────────────────
# Quelle: Concept2 „PM5 Bluetooth Smart Interface Definition“.
# Die Feldlisten werden in Phase 0 gegen echte Daten geprüft.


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
        "total_work_distance_m": u24(b, 11),
        "workout_duration_raw": u24(b, 14),
        "workout_duration_type": b[17],
        "drag_factor": b[18],
    }


def parse_c2_additional_status_1(b: bytes) -> dict[str, Any]:
    need(b, 17)
    return {
        "elapsed_s": u24(b, 0) / 100,
        "speed_mps": u16(b, 3) / 1000,
        "spm": b[5],
        "hr": None if b[6] == 255 else b[6],
        "pace_s_per_500m": u16(b, 7) / 100,
        "avg_pace_s_per_500m": u16(b, 9) / 100,
        "rest_distance_m": u16(b, 11),
        "rest_time_s": u24(b, 13) / 100,
        "erg_type": b[16],
    }


def parse_c2_additional_status_2(b: bytes) -> dict[str, Any]:
    need(b, 20)
    return {
        "elapsed_s": u24(b, 0) / 100,
        "interval_count": b[3],
        "avg_power_w": u16(b, 4),
        "total_calories": u16(b, 6),
        "split_avg_pace_s_per_500m": u16(b, 8) / 100,
        "split_avg_power_w": u16(b, 10),
        "split_avg_calories": u16(b, 12),
        "last_split_time_s": u24(b, 14) / 10,
        "last_split_distance_m": u24(b, 17),
    }


def parse_raw(b: bytes) -> dict[str, Any]:
    return {"len": len(b)}


# ───────────────────────────── Parser: FTMS ─────────────────────────────

FTMS_MACHINE_FEATURES = [
    "Average Speed", "Cadence", "Total Distance", "Inclination", "Elevation Gain",
    "Pace", "Step Count", "Resistance Level", "Stride Count", "Expended Energy",
    "Heart Rate", "Metabolic Equivalent", "Elapsed Time", "Remaining Time",
    "Power Measurement", "Force on Belt and Power Output", "User Data Retention",
]
FTMS_TARGET_FEATURES = [
    "Speed Target", "Inclination Target", "Resistance Target", "Power Target",
    "Heart Rate Target", "Targeted Expended Energy", "Targeted Step Number",
    "Targeted Stride Number", "Targeted Distance", "Targeted Training Time",
    "Targeted Time in Two HR Zones", "Targeted Time in Three HR Zones",
    "Targeted Time in Five HR Zones", "Indoor Bike Simulation", "Wheel Circumference",
    "Spin Down Control", "Targeted Cadence",
]


def parse_ftms_feature(b: bytes) -> dict[str, Any]:
    need(b, 8)
    machine, target = u32(b, 0), u32(b, 4)
    return {
        "machine_features": [n for i, n in enumerate(FTMS_MACHINE_FEATURES) if machine >> i & 1],
        "target_settings": [n for i, n in enumerate(FTMS_TARGET_FEATURES) if target >> i & 1],
    }


def parse_ftms_speed_range(b: bytes) -> dict[str, Any]:
    need(b, 6)
    return {"min_kmh": u16(b, 0) / 100, "max_kmh": u16(b, 2) / 100, "step_kmh": u16(b, 4) / 100}


def parse_ftms_incline_range(b: bytes) -> dict[str, Any]:
    need(b, 6)
    return {"min_pct": s16(b, 0) / 10, "max_pct": s16(b, 2) / 10, "step_pct": u16(b, 4) / 10}


def parse_ftms_treadmill(b: bytes) -> dict[str, Any]:
    need(b, 2)
    flags = u16(b, 0)
    i = 2
    out: dict[str, Any] = {"flags": f"0x{flags:04x}"}
    if not flags & 0x0001:  # Bit 0 = „More Data“; 0 heißt: Geschwindigkeit ist enthalten
        out["speed_kmh"] = u16(b, i) / 100
        i += 2
    if flags & 0x0002:
        out["avg_speed_kmh"] = u16(b, i) / 100
        i += 2
    if flags & 0x0004:
        out["distance_m"] = u24(b, i)
        i += 3
    if flags & 0x0008:
        out["incline_pct"] = s16(b, i) / 10
        out["ramp_angle_deg"] = s16(b, i + 2) / 10
        i += 4
    if flags & 0x0010:
        out["elevation_gain_pos_m"] = u16(b, i) / 10
        out["elevation_gain_neg_m"] = u16(b, i + 2) / 10
        i += 4
    if flags & 0x0020:
        out["inst_pace_raw"] = b[i]
        i += 1
    if flags & 0x0040:
        out["avg_pace_raw"] = b[i]
        i += 1
    if flags & 0x0080:
        out["energy_total_kcal"] = u16(b, i)
        out["energy_per_hour_kcal"] = u16(b, i + 2)
        out["energy_per_min_kcal"] = b[i + 4]
        i += 5
    if flags & 0x0100:
        out["hr"] = b[i]
        i += 1
    if flags & 0x0200:
        out["met"] = b[i] / 10
        i += 1
    if flags & 0x0400:
        out["elapsed_s"] = u16(b, i)
        i += 2
    if flags & 0x0800:
        out["remaining_s"] = u16(b, i)
        i += 2
    if flags & 0x1000:
        out["force_on_belt_n"] = s16(b, i)
        out["power_w"] = s16(b, i + 2)
        i += 4
    if i != len(b):
        # Hinweis auf abweichende Feldgrößen (z. B. Pace als uint16) – wichtig für Phase 0.
        out["_unerwartete_restbytes"] = len(b) - i
    return out


# ───────────────────────── Parser: Puls und RSC ─────────────────────────


def parse_hr_measurement(b: bytes) -> dict[str, Any]:
    need(b, 2)
    flags = b[0]
    if flags & 0x01:
        hr, i = u16(b, 1), 3
    else:
        hr, i = b[1], 2
    out: dict[str, Any] = {"hr": hr}
    if flags & 0x04:  # Sensor-Kontakt wird unterstützt
        out["contact"] = bool(flags & 0x02)
    if flags & 0x08:
        out["energy_kj"] = u16(b, i)
        i += 2
    if flags & 0x10:
        rr = []
        while i + 1 < len(b):
            rr.append(round(u16(b, i) / 1024, 3))
            i += 2
        out["rr_s"] = rr
    return out


def parse_rsc_measurement(b: bytes) -> dict[str, Any]:
    need(b, 4)
    flags = b[0]
    out: dict[str, Any] = {
        "speed_kmh": round(u16(b, 1) / 256 * 3.6, 2),
        "cadence_spm": b[3],
        "running": bool(flags & 0x04),
    }
    i = 4
    if flags & 0x01:
        out["stride_m"] = u16(b, i) / 100
        i += 2
    if flags & 0x02:
        out["distance_m"] = u32(b, i) / 10
    return out


# ───────────────────────────── Aufzeichnung ─────────────────────────────


class Recorder:
    """Schreibt jede Benachrichtigung als JSON-Zeile (ts, Quelle, Rohdaten, Parse-Ergebnis)."""

    def __init__(self, path: str | None):
        self._fh = None
        if path:
            p = Path(path)
            p.parent.mkdir(parents=True, exist_ok=True)
            self._fh = p.open("a", encoding="utf-8")
            print(f"📼 Aufzeichnung nach {p}")

    def write(self, source: str, uuid: str, raw: bytes, parsed: dict[str, Any] | None) -> None:
        if not self._fh:
            return
        line = {"ts": round(time.time(), 3), "source": source, "uuid": uuid, "raw": raw.hex(), "parsed": parsed}
        self._fh.write(json.dumps(line, ensure_ascii=False) + "\n")
        self._fh.flush()

    def close(self) -> None:
        if self._fh:
            self._fh.close()


def fmt(d: dict[str, Any]) -> str:
    return "  ".join(f"{k}={v}" for k, v in d.items())


# ─────────────────────────────── Bluetooth ───────────────────────────────


def _bleak():
    try:
        import bleak  # noqa: F401
    except ImportError:
        sys.exit("Fehlt: bleak. Installieren mit:  pip install -r tools/requirements.txt")
    return bleak


async def scan_classified(timeout: float) -> list[dict[str, Any]]:
    """Sucht Geräte und ordnet sie zu. Sortiert nach Signalstärke (stärkstes zuerst)."""
    bleak = _bleak()
    found = await bleak.BleakScanner.discover(timeout=timeout, return_adv=True)
    rows = []
    for address, (device, adv) in found.items():
        name = adv.local_name or device.name or ""
        uuids = [u.lower() for u in (adv.service_uuids or [])]
        sdata = {k.lower(): bytes(v) for k, v in (adv.service_data or {}).items()}
        rows.append({
            "device": device, "address": address, "name": name, "rssi": adv.rssi,
            "uuids": uuids, "service_data": sdata, "kinds": classify(name, uuids, sdata),
        })
    rows.sort(key=lambda r: r["rssi"], reverse=True)
    return rows


def candidates(rows: list[dict[str, Any]], kind: str, name_filter: str = "") -> list[dict[str, Any]]:
    """Treffer einer Art: sichere vor unsicheren, dann nach Signalstärke."""
    nf = name_filter.lower()
    hits = [r for r in rows if kind in r["kinds"] and (not nf or nf in r["name"].lower())]
    hits.sort(key=lambda r: ("unsicher" in r["kinds"][kind], -r["rssi"]))
    return hits


def describe(r: dict[str, Any]) -> str:
    return f"{r['rssi']:>4} dBm  {r['address']}  {r['name'] or '(ohne Namen)'}"


async def cmd_scan(args: argparse.Namespace) -> None:
    print(f"🔎 Suche {args.timeout:.0f} s nach Bluetooth-LE-Geräten …")
    rows = await scan_classified(args.timeout)
    if not args.all:
        rows = [r for r in rows if r["name"] or r["uuids"]]
    if not rows:
        print("Keine Geräte gefunden. Gerät eingeschaltet und nicht mit einer anderen App verbunden?")
        return
    for r in rows:
        tags = " ".join(f"⭐ {KIND_LABELS[k]}" for k in r["kinds"])
        print(f"{describe(r)}  {tags}")
        for u in r["uuids"]:
            label = uuid_label(u)
            print(f"            · {u}{'  ' + label if label else ''}")
        if FTMS_SERVICE in r["service_data"]:
            types = parse_ftms_service_data(r["service_data"][FTMS_SERVICE]) or ["keine Angabe"]
            print(f"            · FTMS-Gerätetyp: {', '.join(types)}")
    print("\nTipp: 'find' zeigt, welches Gerät die Bridge automatisch wählen würde.")


async def cmd_find(args: argparse.Namespace) -> None:
    kinds = args.kinds or ["pm5", "myrun", "hr"]
    unknown = [k for k in kinds if k not in KIND_LABELS]
    if unknown:
        sys.exit(f"Unbekannte Geräteart: {', '.join(unknown)} (erlaubt: pm5, myrun, hr)")
    print(f"🔎 Automatische Erkennung, Suche {args.timeout:.0f} s …\n")
    rows = await scan_classified(args.timeout)
    for kind in kinds:
        hits = candidates(rows, kind)
        print(f"■ {KIND_LABELS[kind]}")
        if not hits:
            print("   ❌ nicht gefunden\n")
            continue
        best = hits[0]
        print(f"   ✅ Auswahl: {describe(best)}  ({best['kinds'][kind]})")
        for other in hits[1:]:
            print(f"      weitere: {describe(other)}  ({other['kinds'][kind]})")
        print()
    print("So würde die Bridge automatisch wählen: sichere Treffer vor unsicheren, dann stärkstes Signal.")


async def auto_find(kind: str, timeout: float, name_filter: str = ""):
    print(f"🔎 Suche {KIND_LABELS[kind]} ({timeout:.0f} s) …")
    hits = candidates(await scan_classified(timeout), kind, name_filter)
    if not hits:
        sys.exit(f"❌ Kein {KIND_LABELS[kind]} gefunden. Eingeschaltet? Mit anderer App verbunden?")
    best = hits[0]
    print(f"✅ Automatisch gewählt: {describe(best)}  ({best['kinds'][kind]})")
    if len(hits) > 1:
        print(f"   ({len(hits) - 1} weitere Kandidaten – Details mit 'find')")
    return best["device"]


async def resolve(args: argparse.Namespace, kind: str, name_filter: str = ""):
    if args.address:
        bleak = _bleak()
        device = await bleak.BleakScanner.find_device_by_address(args.address, timeout=args.timeout)
        if device is None:
            sys.exit(f"❌ Gerät {args.address} nicht gefunden.")
        return device
    return await auto_find(kind, args.timeout, name_filter)


async def cmd_inspect(args: argparse.Namespace) -> None:
    bleak = _bleak()
    if not args.address and not args.kind:
        sys.exit("Bitte eine Adresse oder --kind pm5|myrun|hr angeben.")
    device = await resolve(args, args.kind or "")
    report: dict[str, Any] = {"address": device.address, "name": device.name, "services": []}
    try:
        await _inspect_services(bleak, device, report)
    except Exception as e:  # noqa: BLE001 – z. B. Trennung durch das Gerät beim Abbauen der Verbindung
        print(f"⚠️  Verbindung endete mit Fehler: {type(e).__name__}: {e}")
    if args.json and report["services"]:
        Path(args.json).parent.mkdir(parents=True, exist_ok=True)
        Path(args.json).write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"💾 Gespeichert: {args.json}")


async def _inspect_services(bleak, device, report: dict[str, Any]) -> None:
    async with bleak.BleakClient(device) as client:
        print(f"🔗 Verbunden mit {device.address} {device.name or ''}\n")
        for service in client.services:
            label = uuid_label(service.uuid) or service.description
            print(f"■ Service {service.uuid}  {label}")
            s_rep: dict[str, Any] = {"uuid": service.uuid, "label": label, "characteristics": []}
            for char in service.characteristics:
                c_label = uuid_label(char.uuid) or char.description
                props = ",".join(char.properties)
                line = f"   └ {char.uuid}  [{props}]  {c_label}"
                c_rep: dict[str, Any] = {"uuid": char.uuid, "label": c_label, "properties": char.properties}
                if "read" in char.properties:
                    try:
                        value = bytes(await client.read_gatt_char(char))
                        c_rep["value_hex"] = value.hex()
                        try:
                            text = value.decode("utf-8", errors="strict") if value else ""
                        except UnicodeDecodeError:
                            text = ""  # Binärwert, kein Text
                        shown = f'"{text}"' if text and text.isprintable() else value.hex()
                        line += f"\n        = {shown}"
                    except Exception as e:  # noqa: BLE001 – nur Diagnose
                        c_rep["read_error"] = str(e)
                        line += f"\n        (lesen nicht möglich: {e})"
                print(line)
                s_rep["characteristics"].append(c_rep)
            report["services"].append(s_rep)
            print()


Subscription = tuple[str, str, Callable[[bytes], dict[str, Any]]]


async def run_live(device, source: str, subs: list[Subscription], args: argparse.Namespace, setup=None) -> None:
    bleak = _bleak()
    recorder = Recorder(args.record)
    disconnected = asyncio.Event()

    def on_disconnect(_client) -> None:
        print("⚠️  Verbindung getrennt.")
        disconnected.set()

    try:
        async with bleak.BleakClient(device, disconnected_callback=on_disconnect) as client:
            print(f"🔗 Verbunden mit {device.address} {device.name or ''}")
            if setup:
                await setup(client)
            active = 0
            for uuid, name, parser in subs:
                if client.services.get_characteristic(uuid) is None:
                    print(f"   – {name}: nicht vorhanden")
                    continue

                def handler(_char, data: bytearray, name=name, uuid=uuid, parser=parser) -> None:
                    raw = bytes(data)
                    try:
                        parsed = parser(raw)
                        print(f"{time.strftime('%H:%M:%S')} {name:<14} {fmt(parsed)}")
                    except Exception as e:  # noqa: BLE001 – Rohdaten trotzdem zeigen
                        parsed = None
                        print(f"{time.strftime('%H:%M:%S')} {name:<14} ⚠️ {e}  raw={raw.hex()}")
                    recorder.write(source, uuid, raw, parsed)

                await client.start_notify(uuid, handler)
                print(f"   + {name}: abonniert")
                active += 1
            if not active:
                print("❌ Keine der erwarteten Characteristics gefunden – bitte 'inspect' ausführen.")
                return
            print("\n▶ Empfange Daten … (Strg+C beendet)\n")
            if args.seconds:
                try:
                    await asyncio.wait_for(disconnected.wait(), timeout=args.seconds)
                except asyncio.TimeoutError:
                    pass
            else:
                await disconnected.wait()
    finally:
        recorder.close()


async def cmd_pm5(args: argparse.Namespace) -> None:
    device = await resolve(args, "pm5")

    async def setup(client) -> None:
        # Statusdaten alle 500 ms (0=1 s, 1=500 ms, 2=250 ms, 3=100 ms).
        if client.services.get_characteristic(C2_SAMPLE_RATE) is not None:
            try:
                await client.write_gatt_char(C2_SAMPLE_RATE, bytes([1]), response=True)
                print("   Sende-Frequenz auf 500 ms gesetzt")
            except Exception as e:  # noqa: BLE001
                print(f"   Sende-Frequenz nicht gesetzt: {e}")

    subs: list[Subscription] = [
        (C2_GENERAL_STATUS, "Status", parse_c2_general_status),
        (C2_ADDITIONAL_STATUS_1, "Status 1", parse_c2_additional_status_1),
        (C2_ADDITIONAL_STATUS_2, "Status 2", parse_c2_additional_status_2),
        (C2_STROKE_DATA, "Schlag (roh)", parse_raw),
        (C2_SPLIT_DATA, "Split (roh)", parse_raw),
        (C2_WORKOUT_SUMMARY, "Ende (roh)", parse_raw),
    ]
    await run_live(device, "pm5", subs, args, setup)


async def cmd_ftms(args: argparse.Namespace) -> None:
    device = await resolve(args, "myrun", args.name or "")

    async def setup(client) -> None:
        for uuid, label, parser in [
            (FTMS_FEATURE, "Funktionen", parse_ftms_feature),
            (FTMS_SUPPORTED_SPEED, "Geschwindigkeitsbereich", parse_ftms_speed_range),
            (FTMS_SUPPORTED_INCLINE, "Steigungsbereich", parse_ftms_incline_range),
        ]:
            if client.services.get_characteristic(uuid) is None:
                print(f"   {label}: nicht vorhanden")
                continue
            try:
                raw = bytes(await client.read_gatt_char(uuid))
                print(f"   {label}: {fmt(parser(raw))}")
            except Exception as e:  # noqa: BLE001
                print(f"   {label}: nicht lesbar ({e})")
        has_cp = client.services.get_characteristic(FTMS_CONTROL_POINT) is not None
        print(f"   Control Point (Steuerung): {'vorhanden' if has_cp else 'NICHT vorhanden'} – wird nicht beschrieben\n")

    subs: list[Subscription] = [
        (FTMS_TREADMILL_DATA, "Laufband", parse_ftms_treadmill),
        (FTMS_TRAINING_STATUS, "Trainingsstatus", parse_raw),
        (FTMS_MACHINE_STATUS, "Gerätestatus", parse_raw),
        (RSC_MEASUREMENT, "RSC", parse_rsc_measurement),
    ]
    await run_live(device, "ftms", subs, args, setup)


async def cmd_hr(args: argparse.Namespace) -> None:
    device = await resolve(args, "hr")
    await run_live(device, "hr", [(HR_MEASUREMENT, "Puls", parse_hr_measurement)], args)


# ─────────────────────────────── Selbsttest ───────────────────────────────


def p16(v: int) -> bytes:
    return v.to_bytes(2, "little")


def p24(v: int) -> bytes:
    return v.to_bytes(3, "little")


def cmd_selftest(_args: argparse.Namespace) -> None:
    gs = parse_c2_general_status(p24(12345) + p24(5000) + bytes([1, 0, 1, 1, 2]) + p24(2000) + p24(0) + bytes([0, 120]))
    assert gs["elapsed_s"] == 123.45 and gs["distance_m"] == 500.0 and gs["drag_factor"] == 120, gs

    s1 = parse_c2_additional_status_1(p24(12345) + p16(4200) + bytes([24, 255]) + p16(11950) + p16(12010) + p16(0) + p24(0) + bytes([0]))
    assert s1["speed_mps"] == 4.2 and s1["spm"] == 24 and s1["hr"] is None and s1["pace_s_per_500m"] == 119.5, s1

    s2 = parse_c2_additional_status_2(p24(12345) + bytes([2]) + p16(212) + p16(85) + p16(11900) + p16(215) + p16(40) + p24(1195) + p24(500))
    assert s2["avg_power_w"] == 212 and s2["last_split_time_s"] == 119.5 and s2["last_split_distance_m"] == 500, s2

    # Laufband: Geschwindigkeit 10,5 km/h, Distanz 1234 m, Steigung 1,5 %, Puls 140, Zeit 600 s
    flags = 0x0004 | 0x0008 | 0x0100 | 0x0400
    tm = parse_ftms_treadmill(p16(flags) + p16(1050) + p24(1234) + p16(15) + p16(0) + bytes([140]) + p16(600))
    assert tm["speed_kmh"] == 10.5 and tm["distance_m"] == 1234 and tm["incline_pct"] == 1.5, tm
    assert tm["hr"] == 140 and tm["elapsed_s"] == 600 and "_unerwartete_restbytes" not in tm, tm

    feat = parse_ftms_feature((0b1_0000_0000_0101).to_bytes(4, "little") + (0b11).to_bytes(4, "little"))
    assert feat["machine_features"] == ["Average Speed", "Total Distance", "Elapsed Time"], feat
    assert feat["target_settings"] == ["Speed Target", "Inclination Target"], feat

    assert parse_ftms_speed_range(p16(80) + p16(1800) + p16(10)) == {"min_kmh": 0.8, "max_kmh": 18.0, "step_kmh": 0.1}

    hr = parse_hr_measurement(bytes([0x16, 152]) + p16(1024) + p16(512))
    assert hr == {"hr": 152, "contact": True, "rr_s": [1.0, 0.5]}, hr
    assert parse_hr_measurement(bytes([0x01]) + p16(301))["hr"] == 301

    rsc = parse_rsc_measurement(bytes([0x04]) + p16(768) + bytes([170]))
    assert rsc["speed_kmh"] == 10.8 and rsc["cadence_spm"] == 170 and rsc["running"], rsc

    try:
        parse_c2_general_status(b"\x00\x01")
        raise AssertionError("zu kurze Daten wurden nicht erkannt")
    except ValueError:
        pass

    # Automatische Erkennung
    ftms_treadmill = {FTMS_SERVICE: bytes([0x01]) + p16(0b000001)}
    ftms_rower = {FTMS_SERVICE: bytes([0x01]) + p16(0b010000)}
    assert classify("PM5 431234567", [C2_DISCOVERY, FTMS_SERVICE], ftms_rower) == {"pm5": "Name beginnt mit PM5"}
    assert classify("", [C2_DISCOVERY], {}) == {"pm5": "Concept2-Service"}
    assert classify("MyRun", [FTMS_SERVICE], ftms_treadmill) == {"myrun": "FTMS-Gerätetyp Laufband"}
    assert classify("Bike", [FTMS_SERVICE], {FTMS_SERVICE: bytes([0x01]) + p16(0b100000)}) == {}
    assert "unsicher" in classify("Laufband", [FTMS_SERVICE.upper()], {})["myrun"]
    assert classify("Garmin", [HRS_SERVICE], {}) == {"hr": "Herzfrequenz-Service"}
    assert parse_ftms_service_data(ftms_rower[FTMS_SERVICE]) == ["Rudergerät"]

    rows = [
        {"name": "A", "rssi": -40, "kinds": {"myrun": "FTMS ohne Typangabe (unsicher)"}},
        {"name": "B", "rssi": -80, "kinds": {"myrun": "FTMS-Gerätetyp Laufband"}},
        {"name": "C", "rssi": -50, "kinds": {"myrun": "FTMS-Gerätetyp Laufband"}},
        {"name": "D", "rssi": -30, "kinds": {"hr": "Herzfrequenz-Service"}},
    ]
    assert [r["name"] for r in candidates(rows, "myrun")] == ["C", "B", "A"]
    assert [r["name"] for r in candidates(rows, "myrun", "b")] == ["B"]

    print("✅ Selbsttest bestanden (Concept2, FTMS, Puls, RSC, automatische Erkennung)")


# ─────────────────────────────── CLI ───────────────────────────────


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="zulu_probe", description="Bluetooth-Tests für zulu-training (Phase 0)")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("scan", help="Geräte in der Nähe auflisten")
    s.add_argument("--timeout", type=float, default=10.0)
    s.add_argument("--all", action="store_true", help="auch Geräte ohne Namen und Services zeigen")

    s = sub.add_parser("find", help="zeigen, welches Gerät automatisch gewählt würde")
    s.add_argument("kinds", nargs="*", help="pm5, myrun und/oder hr (Standard: alle)")
    s.add_argument("--timeout", type=float, default=15.0)

    s = sub.add_parser("inspect", help="Services und Characteristics eines Geräts auflisten")
    s.add_argument("address", nargs="?", help="Geräteadresse; alternativ --kind")
    s.add_argument("--kind", choices=["pm5", "myrun", "hr"], help="Gerät automatisch suchen")
    s.add_argument("--timeout", type=float, default=15.0)
    s.add_argument("--json", help="Ergebnis zusätzlich als JSON speichern")

    for name, helptext in [("pm5", "Concept2 PM5 live"), ("ftms", "Laufband (FTMS/RSC) live"), ("hr", "Pulssensor live")]:
        s = sub.add_parser(name, help=helptext)
        s.add_argument("address", nargs="?", help="Geräteadresse; ohne Angabe wird gesucht")
        s.add_argument("--timeout", type=float, default=20.0, help="Suchdauer in Sekunden")
        s.add_argument("--seconds", type=float, default=0, help="nach N Sekunden beenden (0 = bis Strg+C)")
        s.add_argument("--record", help="Rohdaten als JSON-Lines in diese Datei schreiben")
        if name == "ftms":
            s.add_argument("--name", help="nur Geräte, deren Name diesen Text enthält (z. B. MyRun)")

    sub.add_parser("selftest", help="Parser ohne Bluetooth prüfen")
    return p


def main() -> None:
    args = build_parser().parse_args()
    if args.cmd == "selftest":
        cmd_selftest(args)
        return
    handlers = {"scan": cmd_scan, "find": cmd_find, "inspect": cmd_inspect, "pm5": cmd_pm5, "ftms": cmd_ftms, "hr": cmd_hr}
    try:
        asyncio.run(handlers[args.cmd](args))
    except KeyboardInterrupt:
        print("\n⏹  Beendet.")


if __name__ == "__main__":
    main()
