# Phase 0 – Ergebnisse

Datum der Tests: ____

## Pis

| | zulu-rower | zulu-runner |
|---|---|---|
| OS-Version (`cat /etc/os-release`) | | |
| Python-Version (`python3 --version`) | | |
| Selbsttest bestanden | ☐ | ☐ |
| WLAN stabil während 30-Minuten-Test | ☐ | ☐ |

## Automatische Erkennung (`find`)

| | Erkannt | Begründung laut Skript | Richtiges Gerät gewählt |
|---|---|---|---|
| PM5 | ☐ | | ☐ |
| MyRun | ☐ | | ☐ |
| Pulssensor | ☐ | | ☐ |

## PM5

- [ ] Wird automatisch gefunden (Name: ____)
- [ ] Verbindung klappt ohne Kopplung
- [ ] Zeit und Distanz stimmen mit der Anzeige überein
- [ ] Pace/500 m, SPM und Watt stimmen
- [ ] Split-Daten kommen bei einem festen Workout
- [ ] Workout-Ende-Daten kommen
- [ ] 30 Minuten ohne Verbindungsabbruch
- Aufzeichnungen: `recordings/rower/…`
- Auffälligkeiten:

## MyRun

- Name im Scan: ____ · Adresse: ____
- Gefundene Services (aus `inspect`):
  - [ ] FTMS (0x1826)
  - [ ] RSC (0x1814)
  - [ ] Herzfrequenz (0x180D)
  - [ ] eigene/unbekannte Services: ____
- FTMS-Funktionen (Ausgabe „Funktionen“): ____
- Geschwindigkeitsbereich: ____
- [ ] **Control Point vorhanden**
- [ ] Treadmill Data kommt; Geschwindigkeit stimmt mit der Anzeige
- [ ] Distanz und Zeit stimmen
- [ ] `_unerwartete_restbytes` tritt auf (Rohdaten aufheben!)
- [ ] Zusätzlich als Bluetooth-Classic-Gerät sichtbar (Adresse: ____)
- Firmware/Modell (aus Device Information): ____
- Aufzeichnungen: `recordings/runner/…`
- Auffälligkeiten:

## Puls

| | Garmin Epix 2 | Apple Watch (App: ____) |
|---|---|---|
| Im Scan als `⭐ Puls` sichtbar | ☐ | ☐ |
| Puls kommt an | ☐ | ☐ |
| Werte plausibel (Vergleich mit Uhr) | ☐ | ☐ |
| gleichzeitig mit PM5 auf zulu-rower | ☐ | ☐ |
| gleichzeitig mit MyRun auf zulu-runner | ☐ | ☐ |
| Verbindung bleibt 30 Minuten stabil | ☐ | ☐ |
| Adresse bleibt nach Neustart der Übertragung gleich | ☐ | ☐ |
| Name bleibt gleich (Name: ____) | ☐ | ☐ |

## Entscheidungen für Phase 1

- PM5:
- MyRun lesen über:
- MyRun-Steuerung möglich über:
- Pulsquelle:
- USB-Bluetooth-Stick nötig: ja / nein
