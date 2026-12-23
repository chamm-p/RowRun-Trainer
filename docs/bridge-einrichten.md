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
2. Im Nginx Proxy Manager beim Proxy-Host der App **Websockets Support** einschalten. Die Pis
   verbinden sich dann über `https://<domain>/mqtt` (MQTT über WebSocket, TLS vom Proxy).
   Port 1883 muss dafür nicht offen sein.
3. In der Web-App unter **Einstellungen → Geräte** stehen der Server und das
   **Bridge-Passwort** (nur für Admins sichtbar). Die App über die Domain öffnen, dann steht dort
   `https://<domain>`.

Ohne Reverse-Proxy geht es auch direkt: Server `<mac-name>.local`, dann muss die macOS-Firewall
eingehende Verbindungen für Docker auf Port 1883 erlauben.

## 2. Bridge installieren (auf dem Pi)

Repository holen, falls noch nicht geschehen:

```bash
git clone https://github.com/chamm-p/RowRun-Trainer.git ~/rowrun
```

Installieren, auf dem Ruder-Pi mit `pm5`, auf dem Lauf-Pi mit `myrun`. Das Passwort wird abgefragt:

```bash
~/rowrun/bridge/install.sh pm5 https://rowrun.example.org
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

## 3. Pulsuhr

Einzurichten ist nichts. Auf der Trainingsseite verbindet sich zuerst PM5 oder Laufband, danach
fordert die App auf, die Uhr bereit zu machen:

- **Apple Watch:** eine Sende-App starten, die den Puls als Bluetooth-Sensor überträgt (z. B. HeartCast).
- **Garmin:** „Herzfrequenz übertragen“ einschalten.

Der Pi verbindet die zuletzt benutzte oder die einzige Uhr von selbst. Senden mehrere, zeigt die App
eine Liste. Nach dem Training ist die Uhr wieder frei. Dafür braucht der Pi die Bridge ab 0.7.0.

## 4. Training

- Vor dem Start zeigt die App, ob das Gerät verbunden ist. Dann kommen alle Werte vom Gerät,
  sonst wird wie bisher simuliert.
- **PM5:** Die Bridge belegt die einzige Bluetooth-Verbindung des PM5. Für ErgData oder Zwift
  unter Einstellungen → Geräte **Pausieren**, danach **Fortsetzen**.
  Batterie: Solange die Bridge verbunden ist, bleibt der PM5 wach. Nach 60 s ohne Rudern (und ohne
  offene Trainingsseite) trennt die Bridge deshalb und verbindet erst wieder, wenn du den PM5 neu
  einschaltest (Taste drücken, nachdem er aus war) oder ein Rudertraining in der App öffnest.
- **MyRun:** Die Steuerung (Manuell/Automatik) läuft über FTMS mit dem Technogym-Ablauf
  (getestet mit MyRun DCKA, Ablauf nach [myrun_diagnostics](https://github.com/kmoellenhoff/myrun_diagnostics)).
  Start am Laufband (Taste grün → rot) startet die gewählte Einheit in der App ohne Countdown.
  Die MyRun trennt dabei kurz die Bluetooth-Verbindung, die Bridge verbindet sich nach ein paar
  Sekunden neu. Pause am Gerät pausiert die Einheit, Start am Gerät setzt sie fort, Auch Stopp am
  Gerät (zurück auf Grün) pausiert nur; beendet und gespeichert wird in der App mit „Beenden“. Kein Tablet mit der Technogym-App gleichzeitig verbinden. Das gemeldete Tempo ist der Sollwert.
  Standby: Solange die Bridge verbunden ist, bleibt die MyRun wach. Nach 60 s Leerlauf
  (kein Lauf, keine Trainingsseite offen) trennt die Bridge deshalb und wartet 3 min, damit das
  Laufband einschlafen kann. Öffnest du ein Lauftraining in der App, verbindet sie sich sofort
  wieder. Einstellbar mit `idle_disconnect_s` in der `config.yaml` (0 = nie trennen).
  Direkter Test ohne App: `tools/zulu_control_test.py` (startet das Band, max. 3 km/h).
  Hebel am Laufband (ab Bridge 0.6.0): Tempo und Steigung lassen sich auch während der App-Steuerung
  an den Hebeln verstellen. Die Bridge übernimmt den neuen Wert, statt zurückzustellen, und die App
  schaltet die Automatik ab (wie bei Plus/Minus in der App). Über dem Höchsttempo im Profil fährt die
  Bridge auf die Grenze zurück.

## Sicherheit der Laufbandsteuerung

- Höchsttempo: das kleinere aus Profil und `max_speed_kmh` in der `config.yaml` des Pi
- Tempo ändert sich höchstens um 1 km/h pro Sekunde (die Bridge fährt in Schritten an)
- Befehle, die älter als 10 s sind, verwirft die Bridge
- Bricht die Verbindung zum Mac ab, hält die Bridge den aktuellen Wert und ändert nichts mehr
- Der Not-Aus am Laufband hat immer Vorrang. Nach Stopp, Pause oder Sicherheitsschlüssel am Gerät
  nimmt die Bridge keine Tempo-Befehle an, bis die App pausiert/beendet oder das Band am Gerät
  wieder gestartet wird. Sie setzt nichts von sich aus fort.
- Kann die Bridge einen Befehl nicht ans Band schreiben, zeigt die App „Laufband reagiert nicht: …“

## Aktualisieren

```bash
git -C ~/rowrun pull
```
```bash
~/rowrun/bridge/install.sh pm5 https://rowrun.example.org
```

(In `config.yaml` wird nur der Server ersetzt, das Passwort bleibt. Am Ende prüft das Skript die Verbindung zum Server.)

## Probleme

| Symptom | Ursache / Lösung |
|---|---|
| Protokoll: „MQTT getrennt: … Connection refused“ | Server nicht erreichbar oder falsch in `~/.zulu-bridge/config.yaml`; bei direkter Verbindung Firewall (1883) |
| „MQTT getrennt“ mit 400/502 oder „Handshake“ | Im Proxy-Host ist Websockets Support aus, oder der Stack läuft nicht |
| „certificate verify failed“ | Zertifikat der Domain ungültig oder Uhrzeit des Pi falsch (`timedatectl`) |
| „Not authorized“ | Passwort falsch oder in der App neu erzeugt: `install.sh` mit `--password` am Ende noch einmal ausführen und das Passwort aus der App eingeben |
| Bridge sucht dauerhaft | Gerät aus oder mit anderer App verbunden; bei Gerätetausch vor dem Start auf **Anderes Gerät** tippen (oder Einstellungen → Geräte → **Neu suchen**) |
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
