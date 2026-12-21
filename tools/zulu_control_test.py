#!/usr/bin/env python3
"""Steuertest für ein FTMS-Laufband (Technogym MyRun) – startet das Band wirklich!

    .venv/bin/python zulu_control_test.py [ADRESSE] [--speed 1.0] [--step 0.5] [--incline 0] [--seconds 10]
                                          [--init technogym|plain] [--no-text-setup] [--joystick 0|1]

Ablauf (nach https://github.com/kmoellenhoff/myrun_diagnostics):
  1. verbinden, Live-Daten, Gerätestatus und Antworten des Control Points abonnieren
     (bis zur Bestätigung werden Live-Daten nicht angezeigt, nur gezählt)
  2. Rückfrage: erst nach Eingabe von JA wird gesteuert
  3. Steuerung anfordern: Technogym-Init 00 93 F0 51 E8 1B 42 92 8E (oder --init plain: nur 00)
  4. falls der Technogym-Textkanal da ist: @DISABLE_PACE#, @SSIUNITS#, @RJSK_EN 1#, @LJSK_EN 1#
  5. Start → Zieltempo setzen (Standard 1,0 km/h)
  6. nach der Hälfte der Zeit Tempo um --step erhöhen (Test einer Tempoänderung)
  7. optional Steigung setzen (--incline, höchstens 2 %)
  8. nach --seconds (höchstens 30) Stopp senden und 6 s weiter beobachten

Hebel am Laufband: Unklar ist, ob @RJSK_EN/@LJSK_EN die Hebel (rechts/links) bei App-Steuerung
freigeben (1) oder sperren (0). Zum Ausprobieren --joystick 0 bzw. 1 und --seconds 30 nehmen, dann
während des Laufs die Hebel bewegen und auf die Meldungen "Tempo"/"Steigung" achten.

Sicherheit: Tempo höchstens 3 km/h, Steigung höchstens 2 %. Bei Strg+C, Fehlern oder Ablauf
wird Stopp gesendet. Reißt die Verbindung ab, kann das Band weiterlaufen: dann am Gerät stoppen.
Nur benutzen, wenn du neben dem Band stehst und Stopp-Taste bzw. Not-Aus erreichst.
"""

from __future__ import annotations

import argparse
import asyncio
import struct
import sys
import time

from zulu_probe import (
    FTMS_CONTROL_POINT,
    FTMS_MACHINE_STATUS,
    FTMS_TRAINING_STATUS,
    FTMS_TREADMILL_DATA,
    Recorder,
    _bleak,
    fmt,
    parse_ftms_treadmill,
    resolve,
)

# Technogym-Textkanal (myrun_diagnostics, docs/BLE_PROTOKOLL.md)
TG_SERVICE = "beb7705e-bd66-4501-80c0-0c8f0bcca1a5"
TG_WRITE = "df1eb8e4-1753-4bb9-a6a6-e018040af0a3"
TG_NOTIFY = "6f26de4b-dcef-4459-9465-931f1b144c20"
TG_SETUP = ["@DISABLE_PACE#", "@SSIUNITS#", "@RJSK_EN 1#", "@LJSK_EN 1#"]
INIT_TECHNOGYM = bytes.fromhex("0093f051e81b42928e")

MAX_SPEED = 3.0
MAX_INCLINE = 2.0
MAX_SECONDS = 30

OPS = {0x00: "Steuerung anfordern", 0x02: "Tempo setzen", 0x03: "Steigung setzen", 0x07: "Start", 0x08: "Stopp"}
RESULTS = {1: "OK", 2: "nicht unterstützt", 3: "ungültiger Wert", 4: "fehlgeschlagen", 5: "Steuerung nicht erlaubt"}
STATUS = {
    0x01: "Reset", 0x02: "gestoppt/pausiert (Benutzer oder Befehl)", 0x03: "gestoppt durch Sicherheitsschlüssel",
    0x04: "gestartet (Benutzer oder Befehl)", 0x05: "Zieltempo geändert", 0x06: "Zielsteigung geändert",
    0xFF: "Steuerung entzogen",
}


def ts() -> str:
    return time.strftime("%H:%M:%S")


def describe_status(b: bytes) -> str:
    if not b:
        return "(leer)"
    text = STATUS.get(b[0], f"0x{b[0]:02x}")
    if b[0] == 0x05 and len(b) >= 3:
        text += f" → {struct.unpack_from('<H', b, 1)[0] / 100:.2f} km/h"
    elif b[0] == 0x06 and len(b) >= 3:
        text += f" → {struct.unpack_from('<h', b, 1)[0] / 10:.1f} %"
    elif b[0] == 0x02 and len(b) >= 2:
        text += " (Stopp)" if b[1] == 1 else " (Pause)" if b[1] == 2 else ""
    return f"{text}  raw={b.hex()}"


class Test:
    def __init__(self, args: argparse.Namespace):
        self.args = args
        self.client = None
        self.responses: asyncio.Queue[bytes] = asyncio.Queue()
        self.lost = asyncio.Event()
        self.running = False
        self.quiet = True  # bis zur Bestätigung keine Live-Daten ausgeben
        self.samples = 0
        self.recorder = Recorder(args.record)

    def on_disconnect(self, _c) -> None:
        print(f"\n{ts()} ⚠️  VERBINDUNG GETRENNT.", end="")
        if self.running:
            print(" Das Band kann weiterlaufen – am Gerät stoppen!")
        else:
            print()
        self.lost.set()

    def on_cp(self, _c, data: bytearray) -> None:
        b = bytes(data)
        self.recorder.write("ftms", FTMS_CONTROL_POINT, b, None)
        if len(b) >= 3 and b[0] == 0x80:
            print(f"{ts()} ← Antwort auf {OPS.get(b[1], hex(b[1]))}: {RESULTS.get(b[2], b[2])}")
        else:
            print(f"{ts()} ← Control Point: {b.hex()}")
        self.responses.put_nowait(b)

    def on_data(self, _c, data: bytearray) -> None:
        b = bytes(data)
        self.samples += 1
        try:
            parsed = parse_ftms_treadmill(b)
            if not self.quiet:
                print(f"{ts()}   Laufband      {fmt(parsed)}")
        except Exception as e:  # noqa: BLE001
            parsed = None
            if not self.quiet:
                print(f"{ts()}   Laufband      ⚠️ {e} raw={b.hex()}")
        self.recorder.write("ftms", FTMS_TREADMILL_DATA, b, parsed)

    def on_status(self, _c, data: bytearray) -> None:
        b = bytes(data)
        self.recorder.write("ftms", FTMS_MACHINE_STATUS, b, None)
        print(f"{ts()} ● Gerätestatus: {describe_status(b)}")

    def on_text(self, _c, data: bytearray) -> None:
        b = bytes(data)
        self.recorder.write("technogym", TG_NOTIFY, b, None)
        text = b.decode("ascii", errors="replace")
        print(f"{ts()} ◆ Technogym-Kanal: {text!r}  raw={b.hex()}")

    async def send_text(self, command: str) -> None:
        """Textbefehl wie myrun_diagnostics: ein ASCII-Byte pro Schreibvorgang, mit Antwort, 40 ms Abstand."""
        print(f"{ts()} → Text {command}")
        for ch in command.encode("ascii"):
            if self.lost.is_set():
                return
            await self.client.write_gatt_char(TG_WRITE, bytes([ch]), response=True)
            await asyncio.sleep(0.04)

    def on_training(self, _c, data: bytearray) -> None:
        b = bytes(data)
        self.recorder.write("ftms", FTMS_TRAINING_STATUS, b, None)
        print(f"{ts()} ● Trainingsstatus: {b.hex()}")

    async def send(self, payload: bytes, label: str) -> bool:
        """Befehl schreiben und auf die Antwort warten. True = vom Gerät bestätigt."""
        if self.lost.is_set():
            return False
        while not self.responses.empty():
            self.responses.get_nowait()
        print(f"{ts()} → {label}  ({payload.hex()})")
        try:
            await self.client.write_gatt_char(FTMS_CONTROL_POINT, payload, response=True)
        except Exception as e:  # noqa: BLE001
            print(f"{ts()} ❌ Schreiben fehlgeschlagen: {type(e).__name__}: {e}")
            return False
        try:
            b = await asyncio.wait_for(self.responses.get(), timeout=5)
        except asyncio.TimeoutError:
            print(f"{ts()} ⚠️  keine Antwort innerhalb von 5 s")
            return False
        return len(b) >= 3 and b[0] == 0x80 and b[1] == payload[0] and b[2] == 1

    async def wait(self, seconds: float) -> None:
        try:
            await asyncio.wait_for(self.lost.wait(), timeout=seconds)
        except asyncio.TimeoutError:
            pass

    async def stop(self) -> None:
        if self.running and not self.lost.is_set():
            await self.send(bytes([0x08, 0x01]), "Stopp")
        self.running = False

    async def run(self) -> None:
        a = self.args
        self.responses = asyncio.Queue()  # im laufenden Loop anlegen
        self.lost = asyncio.Event()
        bleak = _bleak()
        device = await resolve(a, "myrun")
        async with bleak.BleakClient(device, disconnected_callback=self.on_disconnect) as client:
            self.client = client
            print(f"🔗 Verbunden mit {device.address} {device.name or ''}")
            if client.services.get_characteristic(FTMS_CONTROL_POINT) is None:
                sys.exit("❌ Kein FTMS Control Point – dieses Gerät lässt sich so nicht steuern.")
            print("   Dienste: " + ", ".join(sv.uuid[:8] for sv in client.services))
            has_text = client.services.get_characteristic(TG_WRITE) is not None
            print(f"   Technogym-Textkanal (beb7705e): {'vorhanden' if has_text else 'nicht vorhanden'}")
            # Indications am Control Point zuerst einschalten, sonst lehnt FTMS Befehle ab.
            await client.start_notify(FTMS_CONTROL_POINT, self.on_cp)
            if has_text and client.services.get_characteristic(TG_NOTIFY) is not None:
                await client.start_notify(TG_NOTIFY, self.on_text)
            for uuid, handler in [
                (FTMS_TREADMILL_DATA, self.on_data),
                (FTMS_MACHINE_STATUS, self.on_status),
                (FTMS_TRAINING_STATUS, self.on_training),
            ]:
                if client.services.get_characteristic(uuid) is not None:
                    await client.start_notify(uuid, handler)

            print(
                f"\nGeplant: Start → {a.speed:.1f} km/h → nach {a.seconds / 2:.0f} s {a.speed + a.step:.1f} km/h"
                + (f", Steigung {a.incline:.1f} %" if a.incline else "")
                + f" → Stopp nach {a.seconds:.0f} s."
            )
            init = INIT_TECHNOGYM if a.init == "technogym" else bytes([0x00])
            print(f"Steuerung anfordern mit: {init.hex(' ')}"
                  + (" · danach Textbefehle " + " ".join(TG_SETUP) if has_text and a.text_setup else ""))
            await asyncio.sleep(1.5)
            print(f"Live-Daten kommen an ({self.samples} bisher) – bis zur Bestätigung ohne Anzeige.")
            print("Neben dem Band stehen, Stopp-Taste/Not-Aus in Reichweite.")
            answer = await asyncio.to_thread(input, "Band jetzt starten? JA eingeben: ")
            if answer.strip() != "JA":
                print("Abgebrochen, nichts gesendet.")
                return
            self.quiet = False

            try:
                if not await self.send(init, "Steuerung anfordern"):
                    print("❌ Steuerung nicht erteilt – Abbruch.")
                    return
                self.running = True
                await self.wait(0.8)
                if has_text and a.text_setup:
                    setup = TG_SETUP if a.joystick is None else [
                        c.replace(" 1#", f" {a.joystick}#") if "JSK_EN" in c else c for c in TG_SETUP
                    ]
                    for command in setup:
                        await self.send_text(command)
                        await self.wait(0.2)
                if not await self.send(bytes([0x07]), "Start"):
                    print("⚠️  Start nicht bestätigt – versuche trotzdem das Zieltempo.")
                await self.wait(2)
                await self.send(b"\x02" + struct.pack("<H", round(a.speed * 100)), f"Tempo {a.speed:.1f} km/h")
                if a.incline:
                    await self.send(b"\x03" + struct.pack("<h", round(a.incline * 10)), f"Steigung {a.incline:.1f} %")
                await self.wait(a.seconds / 2)
                if a.step and not self.lost.is_set():
                    target = a.speed + a.step
                    await self.send(b"\x02" + struct.pack("<H", round(target * 100)), f"Tempo {target:.1f} km/h")
                await self.wait(a.seconds / 2)
            finally:
                if a.incline and self.running and not self.lost.is_set():
                    await self.send(b"\x03" + struct.pack("<h", 0), "Steigung 0 %")
                await self.stop()
            if not self.lost.is_set():
                print(f"{ts()} Beobachte noch 6 s …")
                await self.wait(6)
            print(f"{ts()} ✅ Test beendet." + (" (Verbindung war unterbrochen)" if self.lost.is_set() else ""))


def main() -> None:
    p = argparse.ArgumentParser(description="FTMS-Steuertest – startet das Laufband!")
    p.add_argument("address", nargs="?", help="Geräteadresse; ohne Angabe wird gesucht")
    p.add_argument("--timeout", type=float, default=20.0, help="Suchdauer in Sekunden")
    p.add_argument("--speed", type=float, default=1.0, help=f"Starttempo km/h (0,8–{MAX_SPEED})")
    p.add_argument("--step", type=float, default=0.5, help="Tempoänderung zur Halbzeit (0 = keine)")
    p.add_argument("--incline", type=float, default=0.0, help=f"Steigung in %% (0–{MAX_INCLINE}, 0,5er-Schritte)")
    p.add_argument("--seconds", type=float, default=10.0, help=f"Laufzeit bis Stopp (höchstens {MAX_SECONDS})")
    p.add_argument("--record", help="Rohdaten als JSON-Lines speichern")
    p.add_argument("--init", choices=["technogym", "plain"], default="technogym",
                   help="Steuerung anfordern: technogym = 9-Byte-Init (Standard), plain = nur 0x00")
    p.add_argument("--no-text-setup", dest="text_setup", action="store_false",
                   help="keine Textbefehle über den Technogym-Kanal senden")
    p.add_argument("--joystick", type=int, choices=[0, 1], default=None,
                   help="Wert für @RJSK_EN/@LJSK_EN (Hebel am Laufband), Standard 1")
    a = p.parse_args()
    a.speed = max(0.8, min(MAX_SPEED, a.speed))
    a.step = max(0.0, min(MAX_SPEED - a.speed, a.step))
    a.incline = max(0.0, min(MAX_INCLINE, round(a.incline * 2) / 2))
    a.seconds = max(4.0, min(MAX_SECONDS, a.seconds))
    t = Test(a)
    try:
        asyncio.run(t.run())
    except KeyboardInterrupt:
        print("\n⏹  Strg+C – Stopp wurde gesendet, falls die Verbindung noch stand. Sonst am Gerät stoppen.")
    finally:
        t.recorder.close()


if __name__ == "__main__":
    main()
