# Phase 0 – Pis einrichten und Bluetooth testen

Ziel: Für alle drei Verbindungen klären, ob und wie sie funktionieren.

1. **PM5:** Daten kommen an; die Felder stimmen mit der Anzeige am PM5 überein.
2. **MyRun:** Welche Services gibt es (FTMS, RSC, eigene)? Ist ein Control Point zur Steuerung vorhanden?
3. **Puls:** Kommt der Puls von der Garmin und von der Apple Watch (mit App) an?

Die Ergebnisse kommen in [phase0-ergebnisse.md](phase0-ergebnisse.md).

---

## 0. Schnelltest am Mac (optional, ohne Pi)

Das Testskript läuft auch auf dem Mac. So lässt sich der PM5 prüfen, bevor die Pis bereit sind.

```bash
python3 -m venv .venv
```
```bash
.venv/bin/pip install -r tools/requirements.txt
```
```bash
.venv/bin/python tools/zulu_probe.py scan
```

macOS fragt beim ersten Mal, ob das Terminal Bluetooth verwenden darf. Auf dem Mac sind die
Geräteadressen lange UUIDs statt MAC-Adressen; sie gelten nur für diesen Mac.

---

## 1. Pi Zero 2W vorbereiten (für beide Pis gleich)

1. **Raspberry Pi Imager** auf dem Mac öffnen:
   - Gerät: *Raspberry Pi Zero 2 W*
   - System: *Raspberry Pi OS Lite (64-bit)*
   - In den Einstellungen:
     - Hostname: `zulu-rower` bzw. `zulu-runner`
     - Benutzer: z. B. `zulu`, eigenes Passwort
     - WLAN: Heimnetz, Land `DE`
     - SSH aktivieren, am besten mit SSH-Schlüssel
2. SD-Karte einlegen, Pi in die Nähe des Geräts stellen und starten. Nach 1–2 Minuten ist er per SSH erreichbar:
   ```bash
   ssh zulu@zulu-rower.local
   ```
3. Auf dem Pi das System aktualisieren und die Pakete installieren:
   ```bash
   sudo apt update && sudo apt full-upgrade -y
   ```
   ```bash
   sudo apt install -y python3-venv bluez git
   ```
4. Bluetooth prüfen. Hier sollte `Powered: yes` stehen:
   ```bash
   bluetoothctl show
   ```
   Steht dort `Powered: no` und `PowerState: off-blocked`, ist Bluetooth per rfkill gesperrt (bei Raspberry Pi OS häufig). Entsperren und einschalten, danach erneut prüfen:
   ```bash
   sudo rfkill unblock bluetooth
   ```
   ```bash
   bluetoothctl power on
   ```
   Die Freigabe bleibt über Neustarts erhalten.

## 2. Testskript auf den Pi bringen

Das Repository ist öffentlich, der Pi holt es direkt von GitHub. Auf dem Pi:

```bash
git clone https://github.com/chamm-p/RowRun-Trainer.git ~/rowrun
```
```bash
ln -s ~/rowrun/tools ~/zulu-tools
```
```bash
cd ~/zulu-tools && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

Später reicht `git -C ~/rowrun pull`, um neue Versionen zu holen.
```bash
.venv/bin/python zulu_probe.py selftest
```

## 3. Tests

Alle Befehle auf dem Pi im Ordner `~/zulu-tools`. Abkürzung für diese Anleitung:
`probe` = `.venv/bin/python zulu_probe.py`.

> Wichtig: Andere Apps (ErgData, Zwift, Technogym-App) dürfen während des Tests **nicht**
> mit dem Gerät verbunden sein. Am einfachsten die Bluetooth-Verbindung am iPhone/iPad trennen.

Adressen muss man nicht ermitteln: Das Skript erkennt die Geräte automatisch, mit denselben
Regeln, die später die Bridge verwendet. Phase 0 prüft, ob diese Regeln an deinen Geräten greifen.

### 3.1 Automatische Erkennung prüfen

Alle Geräte einschalten (PM5 aufwecken, MyRun an, Pulsübertragung an der Uhr starten), dann:

```bash
.venv/bin/python zulu_probe.py find
```

Für PM5, Laufband und Pulssensor zeigt das Skript, welches Gerät es wählen würde und warum
(z. B. „Name beginnt mit PM5“ oder „FTMS-Gerätetyp Laufband“).
Steht bei einem Treffer **„unsicher“** oder wird ein Gerät nicht gefunden, bitte zusätzlich
die vollständige Liste speichern, damit die Regeln angepasst werden können:

```bash
.venv/bin/python zulu_probe.py scan --all --timeout 20
```

### 3.2 PM5 (auf `zulu-rower`)

1. PM5 aufwecken (eine Taste drücken). Falls er nicht gefunden wird: im PM5-Menü
   *Connect* bzw. *Verbinden* öffnen.
2. Live-Daten mit Aufzeichnung (der PM5 wird automatisch gefunden):
   ```bash
   .venv/bin/python zulu_probe.py pm5 --record recordings/pm5-test1.jsonl
   ```
3. Ein kurzes Workout rudern (z. B. *Just Row* 2–3 Minuten) und dann ein festes Workout
   (z. B. 500 m), damit auch Split- und Workout-Ende-Daten kommen.
4. Prüfen: Stimmen Zeit, Distanz, Pace/500 m, SPM und Watt mit der PM5-Anzeige überein?
5. Optional die komplette Service-Liste speichern:
   ```bash
   .venv/bin/python zulu_probe.py inspect --kind pm5 --json recordings/pm5-services.json
   ```

### 3.3 MyRun (auf `zulu-runner`)

1. MyRun einschalten. Ist er mit Zwift oder der Technogym-App verbunden, diese Verbindung trennen.
2. **Alle Services auflisten und speichern.** Das ist das wichtigste Ergebnis für den MyRun,
   einmalig für die Entwicklung:
   ```bash
   .venv/bin/python zulu_probe.py inspect --kind myrun --json recordings/myrun-services.json
   ```
3. Live-Daten beim Gehen und Laufen, dabei Geschwindigkeit und Steigung (falls vorhanden) ändern:
   ```bash
   .venv/bin/python zulu_probe.py ftms --record recordings/myrun-test1.jsonl
   ```
   - Am Anfang zeigt das Skript die unterstützten Funktionen, den Geschwindigkeitsbereich und
     ob ein **Control Point** zur Steuerung vorhanden ist. Es sendet **keine** Steuerbefehle.
   - Erscheint `_unerwartete_restbytes`, weichen die Daten vom Standard ab. Die Aufzeichnung
     enthält die Rohdaten für die Auswertung.
4. **Bluetooth Classic prüfen** (für die inoffizielle Steuerung wie in qdomyos-zwift):
   ```bash
   bluetoothctl --timeout 20 scan on
   ```
   Erscheint der MyRun dort zusätzlich mit einer anderen Adresse oder als Classic-Gerät, bitte notieren.

### 3.4 Puls (auf beiden Pis testen)

**Garmin Epix 2:** In den Steuerungen bzw. im Menü einer Aktivität *Herzfrequenz übertragen*
aktivieren.

**Apple Watch:** Eine watchOS-App installieren, die den Puls als Bluetooth-Herzfrequenzsensor
sendet (z. B. *HeartCast* oder *BlueHeart*; Auswahl im App Store prüfen) und die Übertragung starten.

Dann:

```bash
.venv/bin/python zulu_probe.py hr --record recordings/hr-garmin.jsonl
```

- Am PM5-Pi zusätzlich testen, ob **PM5 und Puls gleichzeitig** laufen: die Befehle `pm5` und `hr`
  in zwei SSH-Fenstern parallel starten.
- Gleiches am MyRun-Pi mit `ftms` und `hr`.
- Hinweis: Viele Pulssensoren erlauben nur eine oder zwei Verbindungen gleichzeitig. Andere
  Empfänger (z. B. das Handy) dabei trennen.
- **Bleibt die Adresse gleich?** Später koppelt man den Pulssensor einmal in der Web-App,
  und die Bridge muss ihn wiedererkennen. Deshalb `find hr` zweimal ausführen, dazwischen die
  Übertragung an der Uhr beenden und neu starten (bei der Apple Watch zusätzlich die Uhr einmal
  neu starten). Notieren, ob sich Adresse und Name ändern:
  ```bash
  .venv/bin/python zulu_probe.py find hr
  ```

### 3.5 Funk-Stabilität

Den Test aus 3.2 bzw. 3.3 einmal **20–30 Minuten** laufen lassen, mit Aufzeichnung. Prüfen,
ob die Verbindung abreißt (`⚠️ Verbindung getrennt`) und ob SSH (WLAN) stabil bleibt.
Der Pi Zero 2W nutzt einen gemeinsamen Funkchip für WLAN und Bluetooth.

## 4. Ergebnisse zurück auf den Mac

Im Ordner `zulu-training` auf dem Mac:

```bash
mkdir -p recordings
```
```bash
scp -r zulu@zulu-rower.local:~/zulu-tools/recordings recordings/rower
```
```bash
scp -r zulu@zulu-runner.local:~/zulu-tools/recordings recordings/runner
```

Der Ordner `recordings/` wird nicht ins Git-Repository übernommen (`.gitignore`), weil er
Gesundheitsdaten enthalten kann. Die Aufzeichnungen dienen später als Testdaten für den
MQTT-Simulator.
