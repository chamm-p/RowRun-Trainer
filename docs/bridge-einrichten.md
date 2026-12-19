# Bridge auf dem Pi einrichten

Je ein Raspberry Pi Zero 2W verbindet ein Gerät per Bluetooth mit der App:

| Pi | Gerät | Befehl |
|---|---|---|
| `zulu-rower` | Concept2 PM5 | `install.sh pm5 …` |
| `zulu-runner` | Technogym MyRun | `install.sh myrun …` |

Voraussetzung: Der Pi ist wie in [phase0-pi-setup.md](phase0-pi-setup.md) Abschnitt 1 vorbereitet
(Raspberry Pi OS Lite 64 bit, WLAN, SSH) und das Repository liegt unter `~/rowrun`.

## 1. Mac vorbereiten

1. Den Stack neu starten, damit der MQTT-Broker läuft:
   ```bash
   docker compose up -d --build
   ```
2. Die macOS-Firewall muss eingehende Verbindungen für Docker erlauben (Port 1883).
3. In der Web-App unter **Einstellungen → Geräte** stehen der Servername und das
   **Bridge-Passwort** (nur für Admins sichtbar). Ist dort `<mac-name>.local` angegeben, die App
   einmal über `http://<mac-name>.local:5173` öffnen; dann steht der richtige Name da.

## 2. Bridge installieren (auf dem Pi)

Repository holen, falls noch nicht geschehen:

```bash
git clone https://github.com/chamm-p/RowRun-Trainer.git ~/rowrun
```

Installieren, auf dem Ruder-Pi mit `pm5`, auf dem Lauf-Pi mit `myrun`. Das Passwort wird abgefragt:

```bash
~/rowrun/bridge/install.sh pm5 mein-mac.local
```

Das Skript legt eine Python-Umgebung unter `~/.zulu-bridge/venv` an, schreibt
`~/.zulu-bridge/config.yaml` und richtet den Dienst `zulu-bridge` ein, der beim Booten startet.

Prüfen:

```bash
~/.zulu-bridge/venv/bin/python -m zulu_bridge.selftest
```
```bash
journalctl -u zulu-bridge -f
```

Im Protokoll sollte „MQTT verbunden“ stehen und, sobald das Gerät an ist, „Gerät verbunden“.
In der App erscheint die Bridge unter **Einstellungen → Geräte** und auf der Startseite.

## 3. Pulssensor koppeln

**Einstellungen → Pulssensor → Sensor suchen**, dabei an der Uhr die Pulsübertragung starten
(Garmin: „Herzfrequenz übertragen“). Den gefundenen Sensor antippen. Beim Training verbindet
sich der Pi am Gerät dann mit diesem Sensor und gibt ihn danach wieder frei.

## 4. Training

- Vor dem Start zeigt die App, ob das Gerät verbunden ist. Dann kommen alle Werte vom Gerät,
  sonst wird wie bisher simuliert.
- **PM5:** Die Bridge belegt die einzige Bluetooth-Verbindung des PM5. Für ErgData oder Zwift
  unter Einstellungen → Geräte **Pausieren**, danach **Fortsetzen**.
- **MyRun:** Die Steuerung (Manuell/Automatik) funktioniert nur, wenn das Laufband den
  Standard-Steuerkanal (FTMS Control Point) anbietet. Ob der MyRun das tut, zeigt Phase 0
  (`zulu_probe.py inspect --kind myrun`). Kann er es nicht, zeigt die App „nur lesen“ und die
  Steuerung bleibt aus.

## Sicherheit der Laufbandsteuerung

- Höchsttempo: das kleinere aus Profil und `max_speed_kmh` in der `config.yaml` des Pi
- Tempo ändert sich höchstens um 1 km/h pro Sekunde (die Bridge fährt in Schritten an)
- Befehle, die älter als 10 s sind, verwirft die Bridge
- Bricht die Verbindung zum Mac ab, hält die Bridge den aktuellen Wert und ändert nichts mehr
- Der Not-Aus am Laufband hat immer Vorrang

## Aktualisieren

```bash
git -C ~/rowrun pull
```
```bash
~/rowrun/bridge/install.sh pm5 mein-mac.local
```

(`config.yaml` bleibt dabei erhalten.)

## Probleme

| Symptom | Ursache / Lösung |
|---|---|
| Protokoll: „MQTT getrennt: … Connection refused“ | Mac nicht erreichbar, Firewall, falscher Servername in `~/.zulu-bridge/config.yaml` |
| „Not authorized“ | Passwort falsch oder in der App neu erzeugt: in `config.yaml` eintragen, `sudo systemctl restart zulu-bridge` |
| Bridge sucht dauerhaft | Gerät aus oder mit anderer App verbunden; in der App **Neu suchen** |
| Puls fehlt | Übertragung an der Uhr läuft nicht oder Sensor ist schon mit einem anderen Empfänger verbunden |

## Test am Mac ohne Pi

Zwei simulierte Bridges laufen als Container und gehen denselben Weg über MQTT:

```bash
docker compose -f docker-compose.yml -f docker-compose.test.yml --profile test up -d bridge-sim-rower bridge-sim-runner
```

Beenden:

```bash
docker compose -f docker-compose.yml -f docker-compose.test.yml --profile test stop bridge-sim-rower bridge-sim-runner
```
