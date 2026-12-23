# zulu-training

Heim-Trainingssystem für **Concept2 RowErg (PM5)** und **Technogym MyRun**:
Zwei Raspberry Pi Zero 2W leiten die Bluetooth-Daten an eine Web-App weiter, die in Docker auf
dem Mac läuft und auf iPad oder iPhone im Browser genutzt wird.

Das vollständige Konzept steht in [KONZEPT.md](KONZEPT.md).

## Aktueller Stand: Phase 0 – Machbarkeit

Geprüft wird, ob alle drei Bluetooth-Wege funktionieren: PM5, MyRun und Puls (Garmin / Apple Watch).

| Datei | Zweck |
|---|---|
| [tools/zulu_probe.py](tools/zulu_probe.py) | Testskript: Geräte scannen, Services auflisten, Live-Daten von PM5, Laufband (FTMS) und Pulssensor anzeigen und aufzeichnen |
| [docs/phase0-pi-setup.md](docs/phase0-pi-setup.md) | Pi einrichten und Testablauf Schritt für Schritt |
| [docs/phase0-ergebnisse.md](docs/phase0-ergebnisse.md) | Vorlage für die Testergebnisse |
| [docs/bridge-einrichten.md](docs/bridge-einrichten.md) | Bridge-Dienst auf den Pis installieren, Pulsuhr verbinden |

## Web-App starten

Stack `rowrun-trainer`: PostgreSQL, Backend (FastAPI) und Frontend (Vite).
Ein Training startet erst, wenn das Gerät über seine Bridge verbunden ist. Zum Ausprobieren ohne Gerät:
Einstellungen → Geräte → „Demo ohne Gerät“ (Zeitraffer über den Knopf „Simulation 1×“ oben rechts in der Live-Ansicht).

```bash
docker compose up -d --build
```

- Am Mac: http://localhost:5173
- Vom iPad/iPhone im Heimnetz: `http://<mac-name>.local:5173`

Der Container liefert die fertig gebaute App aus. Nach Änderungen am Frontend neu bauen mit
`docker compose restart frontend` und die Seite neu laden. Nicht während eines Trainings: Beim Neustart
sind auch die Bridges kurz getrennt.

Beim ersten Aufruf legst du das Admin-Konto an. Unter **Einstellungen** trägst du danach
die öffentliche Adresse (die du über deinen Reverse-Proxy vergibst) und den Keycloak-Client ein.
Die Seite zeigt die Werte für „Valid redirect URIs“ und „Web origins“ zum Kopieren an.
Das lokale Admin-Konto bleibt als Notzugang erhalten.

## Geplante Struktur

```
zulu-training/
├── KONZEPT.md
├── docker-compose.yml   # ab Phase 1: mosquitto, db, backend, frontend
├── backend/             # FastAPI (ab Phase 1)
├── frontend/            # React + Vite PWA (ab Phase 1)
├── bridge/              # Python-Dienst für die Pis, ohne Docker (ab Phase 1)
├── tools/               # Test- und Hilfsskripte
└── docs/                # Anleitungen und Ergebnisse
```
