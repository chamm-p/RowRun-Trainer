# zulu-training – Konzept

Stand: 2026-12-17

Heim-Trainingssystem für **Concept2 RowErg (PM5)** und **Technogym MyRun**.
Zwei Raspberry Pi Zero 2W dienen als Bluetooth-Bridges. Die Web-App läuft in Docker
auf dem Mac und wird auf iPad oder iPhone im Browser (als PWA) genutzt.

---

## 1. Architektur

```
┌─────────────────┐  BLE   ┌───────────────────┐
│ Concept2 PM5    │◄──────►│ Pi Zero 2W #1     │──┐
└─────────────────┘        │ zulu-bridge (pm5) │  │
                           └───────────────────┘  │  MQTT über WLAN
┌─────────────────┐  BT    ┌───────────────────┐  │
│ Technogym MyRun │◄──────►│ Pi Zero 2W #2     │──┤   ┌──────── Mac (Docker Desktop) ────────┐
└─────────────────┘        │ zulu-bridge(myrun)│  ├──►│ mosquitto  MQTT-Broker (:1883)       │
                           └───────────────────┘  │   │ backend    FastAPI, WebSocket, Logik │
┌─────────────────┐  BLE-HR (Standard-Profil)     │   │ db         PostgreSQL + TimescaleDB  │
│ Garmin / Apple  │──► wird von der Bridge des    │   │ frontend   nginx: PWA + Proxy /api   │
│ Watch (Puls)    │    aktiven Geräts verbunden ──┘   └──────────────────┬───────────────────┘
└─────────────────┘                                                     │ HTTP (später HTTPS) + WebSocket
                                                              iPad / iPhone (Safari, PWA)
                                                                        │ OIDC-Login
                                                              Keycloak (bestehend, Muster aus cura-stro, Abschnitt 15)
```

**Warum Bridges:** Safari auf iOS kann kein Web Bluetooth. Die Pis übersetzen Bluetooth
in MQTT.

### Docker-Host = dieser Mac
- Docker Desktop mit `docker compose`. Alle Dienste stehen in einer `docker-compose.yml` im Projekt.
- Die Pis erreichen den Mac über den Hostnamen (`<mac-name>.local`, mDNS) oder eine feste
  IP-Adresse. Diese Adresse am besten im Router reservieren.
- Freigegebene Ports: `1883` (MQTT, nur für die Pis) und `443` (HTTPS für iPad/iPhone).
  Die macOS-Firewall muss eingehende Verbindungen für Docker erlauben.
- **Der Mac muss während des Trainings wach sein.** Schläft er, puffern die Bridges die
  Daten lokal und senden sie später nach. Die Live-Anzeige fällt dann aber aus.
  Optional mit `caffeinate` oder Energieeinstellungen lösen; später ist ein Umzug auf einen
  kleinen Dauer-Server (z. B. Pi 5 / NAS) ohne Codeänderung möglich.

---

## 2. Bridges (Pi Zero 2W, **ohne Docker**)

- Raspberry Pi OS Lite (64 bit), BlueZ, **Python 3 in einem venv**, gestartet als **systemd-Dienst**.
- **Eine Codebasis für beide Pis.** Die `config.yaml` enthält nur zwei Angaben:
  ```yaml
  server: mac-name.local   # Zielserver (MQTT auf dem Mac), optional mit :Port
  device: pm5              # pm5 | myrun
  ```
  Alles andere ergibt sich automatisch oder wird in der Web-App eingestellt:
  - Bridge-Name = Hostname des Pi (z. B. `zulu-rower`)
  - Geräteadresse: wird automatisch gefunden (siehe unten)
  - Pulssensor: wird pro Nutzer in der Web-App gekoppelt (Abschnitt 5)
  - MQTT-Zugang: wird bei der ersten Anmeldung der Bridge vergeben (Abschnitt 15)

### Automatische Geräteerkennung

Die Bridge sucht selbst nach dem Gerätetyp aus der Config. Man muss keine Adressen ermitteln.

| Gerät | Erkennungsmerkmal in der Bluetooth-Werbung |
|---|---|
| PM5 | Name beginnt mit `PM5` (z. B. `PM5 431234567`) oder Concept2-Service-UUID `CE060000-…` |
| MyRun | FTMS-Service (`0x1826`) mit **Gerätetyp „Laufband“** in den Service-Daten. Fallback: FTMS/RSC-Gerät, das kein PM5 ist. Nach Phase 0 zusätzlich über den Namen des MyRun. |

- **Mehrere Treffer:** Das Gerät mit dem stärksten Signal wird genommen. Dabei steht der Pi
  ohnehin direkt am Gerät.
- **Merken:** Das verbundene Gerät wird lokal gespeichert (`~/.zulu-bridge/state.json`).
  Danach sucht die Bridge nur noch dieses eine Gerät, bis es in der App verworfen wird.
- **Neu suchen:** In der Web-App gibt es pro Bridge „Gerät neu suchen“. Die Bridge vergisst dann
  das gemerkte Gerät. Dasselbe geht vor dem Start über „Anderes Gerät“.
- **Start erst mit Verbindung:** Vor dem Training zeigt die App den Verbindungsaufbau
  (Server, Bridge, Gerät). Gestartet werden kann erst, wenn das Gerät verbunden ist.
- Die Web-App zeigt pro Bridge: online, gefundenes Gerät (Name, Signal), verbunden ja/nein.
- Die PM5-Erkennung über den Laufband-Typ ist wichtig, weil neuere PM5-Firmware eventuell
  ebenfalls FTMS anbietet. Ohne den Typ-Filter könnte der Lauf-Pi den PM5 erwischen.
- Bibliotheken: `bleak` (BLE), `paho-mqtt` (MQTT) und für den MyRun ggf. Bluetooth Classic
  über RFCOMM (siehe Abschnitt 4).
- Aufgaben:
  - Das Gerät automatisch finden und sich verbinden; nach Abbruch neu verbinden.
  - Die Daten in ein **gemeinsames Format** umwandeln.
  - Eine Session erkennen (Start und Ende) und Splits/Intervalle mitschreiben.
  - Puls vom Pulssensor einlesen, wenn das Gerät aktiv ist.
  - Daten **lokal puffern** (SQLite), wenn der Mac nicht erreichbar ist, und später nachsenden.
  - Befehle annehmen: Workout auf den PM5 laden, Geschwindigkeit am MyRun setzen.
- Deployment: `git pull` + `systemctl restart zulu-bridge`. Später geht das per Skript vom Mac aus.

### MQTT-Themen

| Thema | Inhalt | Frequenz |
|---|---|---|
| `zulu/<bridge>/status` | `online`, `connected`, `active`, Firmware, Akku/Signal (retained) | bei Änderung |
| `zulu/<bridge>/live` | normalisierte Messwerte (JSON) | 1–2 Hz |
| `zulu/<bridge>/event` | `session_start`, `split`, `session_end` mit Summen | bei Ereignis |
| `zulu/<bridge>/cmd` | Befehle vom Backend (`load_workout`, `set_speed`, `stop`) | bei Bedarf |
| `zulu/<bridge>/cmd/ack` | Bestätigung und Fehler | bei Bedarf |
| `zulu/<bridge>/scan` | Ergebnis einer Suche nach Pulssensoren (Name, Adresse, Signal) | auf Anfrage |
| `zulu/enroll/<bridge>` | erste Anmeldung einer neuen Bridge (Abschnitt 15) | einmalig |

Befehle über `cmd` zur Gerätesuche: `rediscover` (Gerät neu suchen), `scan_hr` (Pulssensoren
in der Nähe suchen), `use_hr` (diesen Pulssensor für die laufende Session verbinden).

Beispiel für `live`:
```json
{"ts": 1766000000.5, "session": "uuid", "elapsed_s": 312.4, "distance_m": 1240,
 "pace_s_per_500m": 118.2, "watts": 212, "spm": 24, "hr": 152}
```
Beim Laufband kommen stattdessen `speed_kmh`, `pace_s_per_km` und `incline_pct` vor.

---

## 3. Concept2 PM5

- Eigene BLE-Services von Concept2, offiziell dokumentiert in der
  „PM5 Bluetooth Smart Interface Specification“.
- Daten: Zeit, Distanz, Pace, Watt, Schlagzahl, Kalorien, Splits/Intervalle,
  Workout-Typ und Puls (falls ein Gurt am PM5 gekoppelt ist).
- **CSAFE über BLE:** Workouts (Distanz, Zeit, Intervalle) lassen sich auf den PM5 laden.
  Damit kann ein Trainingsplan direkt auf dem Gerät landen.
- Der PM5 erlaubt **nur eine BLE-Verbindung**. Solange der Pi verbunden ist, kann sich
  ErgData (oder Zwift) nicht verbinden. Der Bridge-Dienst lässt sich deshalb über die
  Web-App pausieren.

## 4. Technogym MyRun

- Die Verbindung zu Zwift hat funktioniert. Der MyRun stellt also standardisierte Daten bereit,
  vermutlich **FTMS** (Fitness Machine Service) oder RSC. **In Phase 0 mit dem Testskript prüfen.**
- **Steuerung (inoffiziell):** Das Open-Source-Projekt **qdomyos-zwift** („QZ“) unterstützt den
  MyRun und kann ihn soweit bekannt auch steuern. Dabei wird anscheinend teilweise
  Bluetooth Classic (RFCOMM, serielles Protokoll) statt BLE verwendet.
  - Vorgehen: den QZ-Quellcode als Protokoll-Referenz lesen und das Protokoll in Python
    nachbauen. QZ steht unter GPL-3. Code direkt zu übernehmen hätte Folgen für die Lizenz
    unseres Projekts, das Protokoll nachzubauen nicht.
  - Ob das mit Baujahr 2021 und der aktuellen Firmware funktioniert, ist zu prüfen.
- **Sicherheit bei automatischer Steuerung** (Pflicht, bevor die Steuerung aktiviert wird):
  - feste Höchstgeschwindigkeit pro Nutzer (z. B. 16 km/h), serverseitig **und** in der Bridge
  - nur schrittweise Änderungen (max. ±1 km/h pro Sekunde)
  - Ankündigung in der App 3 s vor jeder Tempoänderung (Countdown, Ton)
  - Stopp-Taste in der App; bricht die Verbindung ab, wird kein weiterer Befehl gesendet
  - Der Not-Aus am Gerät bleibt immer vorrangig.
  - Die Steuerung ist standardmäßig **aus** und wird pro Training bewusst eingeschaltet.

## 5. Puls

Ziel: Live-Puls von der Apple Watch, alternativ von der Garmin. Für beide Wege gilt: Die
Uhr sendet Puls als **Standard-BLE-Herzfrequenzsensor (HRS)**, und die Bridge des gerade
aktiven Geräts verbindet sich damit.

| Quelle | Weg | Bewertung |
|---|---|---|
| **Garmin Epix 2** | eingebaute Funktion „Herzfrequenz übertragen“ (Broadcast HR) | ✅ robust, Standard, keine Zusatz-App |
| **Apple Watch** | Apple Watch sendet nicht von sich aus als BLE-Sensor. Nötig ist eine watchOS-App, die das tut (z. B. „HeartCast“, „BlueHeart“ o. Ä., Auswahl prüfen) | 🟡 funktioniert, hängt aber von einer Dritt-App ab |
| Apple Watch (nachträglich) | HealthKit-Werte nach dem Training zuordnen | ❌ nicht live und aus einer Web-App nicht möglich |
| später, optional | eigene kleine watchOS-App, die direkt an das Backend sendet | 🔵 großer Aufwand, nur falls nötig |

**Empfehlung:** Den Code auf **Standard-BLE-HRS** ausrichten. Dann funktionieren Garmin,
Apple Watch (mit App) und jeder Brustgurt ohne weiteren Aufwand. In Phase 0 beide Uhren testen.
Der PM5 kann einen BLE-Pulssensor auch selbst koppeln. Das ist eine Alternative auf dem
Ruderergometer, falls zwei Verbindungen den Pi überfordern.

### Pulssensor über die Web-App koppeln

Der Pulssensor gehört zu einer **Person**, nicht zu einem Pi. Deshalb wird er im Profil
eingestellt und nicht in der Config der Bridge.

1. In der Web-App unter *Profil → Pulssensor* auf „Suchen“ tippen und die Übertragung an der Uhr
   starten.
2. Das Backend schickt `scan_hr` an alle Bridges. Diese suchen ca. 15 s nach Geräten mit
   Herzfrequenz-Service und melden die Treffer.
3. Die App zeigt die Liste (Name, Signalstärke, welcher Pi ihn sieht). Man wählt seinen Sensor
   aus und kann ihn benennen („Meine Garmin“). Mehrere Sensoren pro Person sind möglich.
4. Beim Training schickt das Backend der aktiven Bridge `use_hr` mit dem Sensor der Person,
   die trainiert. Die Bridge verbindet sich nur dann und trennt nach der Session wieder.
5. Die Live-Ansicht zeigt den Pulsstatus (verbunden / nicht gefunden) mit „Erneut versuchen“.

**Wichtig für die Apple Watch:** iPhone und Apple Watch wechseln ihre Bluetooth-Adresse
regelmäßig (Datenschutz). Ein Sensor wird deshalb über **Adresse und Name** wiedererkannt:
zuerst die gespeicherte Adresse, sonst der gespeicherte Name. Die Garmin hat in der Regel eine
feste Adresse. Phase 0 prüft, wie sich beide Uhren verhalten.

Option für einen einzelnen Nutzer: „Jeden Pulssensor in der Nähe verwenden“. Das ist bequem,
bei mehreren Personen im Raum aber nicht eindeutig.

---

## 6. Backend (Docker auf dem Mac)

- **Python 3 + FastAPI**, async SQLAlchemy + asyncpg, Alembic (Migrationen beim Start,
  wie in cura-stro), `aiomqtt`; Auth-Bibliotheken siehe Abschnitt 15.
- Aufgaben:
  - MQTT abonnieren, Sessions und Samples speichern, Live-Daten per **WebSocket** an die
    App weitergeben.
  - Eine Session dem **aktiven Nutzer** des Geräts zuordnen.
  - Statistiken berechnen: Bestzeiten, Volumen, Trends, Pulszonen.
  - Eine Plan-Engine (Abschnitt 8) und Befehle an die Bridges.
- REST-API mit automatisch erzeugter OpenAPI-Beschreibung. Daraus entsteht ein
  typisierter Client für das Frontend.

### Datenmodell (Kern)

| Tabelle | Zweck |
|---|---|
| `users` | Keycloak-`sub` (eindeutige ID), Anzeigename, Profil, Geburtsjahr, Max-/Ruhepuls, Zonen, Höchstgeschwindigkeit Laufband |
| `bridges` | Pi-Name, Gerätetyp, freigegeben ja/nein, zuletzt online, gefundenes Gerät |
| `devices` | PM5, MyRun (automatisch erkannt); aktueller Nutzer pro Gerät |
| `hr_sensors` | Pulssensoren pro Nutzer: Anzeigename, Bluetooth-Name, letzte Adresse |
| `sessions` | Nutzer, Gerät, Typ, Start/Ende, Summen (Distanz, Zeit, Ø-Pace, Ø-Watt, Ø-Puls), Bezug zum Plan |
| `samples` | Zeitreihe (TimescaleDB-Hypertable) |
| `splits` | Splits und Intervalle einer Session |
| `plans`, `plan_workouts` | Trainingspläne und geplante Einheiten |
| `workout_templates` | wiederverwendbare Workouts (Intervalle, Zielzonen) |
| `exercises`, `exercise_logs` | Übungen ohne Gerät (Plank, Kniebeugen …) |
| `records` | Bestleistungen je Disziplin und Distanz |

`user_id` gehört von Anfang an überall dazu. Mehrere Nutzer kosten später nur die
Profilauswahl in der App.

---

## 7. Frontend (PWA für iPad und iPhone)

**Technik** (wie in cura-stro, damit Muster und Erfahrung übertragbar sind):
**React 19 + TypeScript + Vite**, **Tailwind CSS 4**, **zustand** (Zustand, Login-Tokens),
**framer-motion** (Animationen), **lucide-react** (Icons), **react-three-fiber + drei +
postprocessing** (3D-Modus). Neu für zulu: **TanStack Query** (Datenzugriff), **uPlot**
(Live-Diagramme), **ECharts** (Auswertung), optional **shadcn/ui** für Bedienelemente.
Auslieferung wie in cura-stro: nginx im Frontend-Container, der `/api/` und `/ws` an das
Backend weiterleitet.

> Warum jetzt React statt Svelte: Für den 3D-Wettkampf hat react-three-fiber das größte
> Ökosystem (fertige Modelle, Wasser-Shader, Kameras, Effekte). Das ist der ausschlaggebende Punkt.

- **PWA:** Start vom Home-Bildschirm im Vollbild, App-Icon, **Screen Wake Lock** während
  des Trainings.
- **Responsiv:**
  - iPhone hochkant: eine Spalte, 3–4 große Werte, wischen zwischen Ansichten
  - iPad quer: Raster mit vielen Werten, Live-Diagramm, Split-Tabelle, Plan-Fortschritt
  - Lesbar aus 2 m Abstand; dunkles Design als Standard
- **HTTPS kommt später** (Phase 3b). Bis dahin gilt im Heimnetz über `http://<mac>.local`:
  - Die App läuft normal im Safari-Tab; Live-Daten per WebSocket funktionieren auch ohne HTTPS.
  - **Wake Lock fehlt** (braucht HTTPS). Workaround: Auf dem Trainings-iPad
    „Automatische Sperre: Nie“ einstellen.
  - Die App lässt sich zum Home-Bildschirm hinzufügen, aber ohne Offline-Funktionen
    (Service Worker braucht HTTPS).
  - Am Mac selbst ist `http://localhost` für den Browser bereits „sicher“; dort lässt sich
    alles inklusive Wake Lock entwickeln und testen.

### Ansichten
1. **Start:** Wer trainiert? (Profil), Gerätestatus (Pi online, Gerät verbunden, Puls),
   heutige Einheit aus dem Plan
2. **Live Rudern:** Pace/500 m, Watt, SPM, Distanz, Zeit, Puls/Zone, Splits, Abweichung vom Ziel
3. **Live Laufen:** km/h, Pace/km, Distanz, Zeit, Puls/Zone, Steigung, nächste Intervallstufe
4. **Historie:** Sessions mit Filter, Detailansicht mit Kurven und Splits
5. **Fortschritt:** Bestzeiten, Wochen-/Monatsvolumen, Pace-/Watt-Trend, Zeit in Pulszonen
6. **Pläne:** Kalender, Vorlagen, Editor, Vorschläge
7. **Übungen** (optional): Katalog, Timer, Protokoll
8. **Einstellungen:** Profile, Zonen, Sicherheitsgrenzen, Geräte

---

## 8. Trainingspläne und Vorschläge

- **Workout-Bausteine:** Aufwärmen, Block (Dauer oder Distanz), Intervalle (n × Belastung/Pause),
  Ziel als Pace, Watt, Pulszone oder SPM, Abwärmen.
- **Zonen** werden aus Tests abgeleitet (2k-Rudertest, 5k-Lauf oder 30-Minuten-Test, Max-Puls)
  und nach jedem Test aktualisiert.
- **Vorlagen:** z. B. 2k-Vorbereitung (8 Wochen), Grundlagen-Rudern, 5k-Laufplan,
  gemischte Woche Rudern + Laufen + Kraft.
- **Vorschläge, zuerst regelbasiert:**
  - keine zwei harten Einheiten hintereinander
  - Wochenvolumen höchstens +10 % gegenüber dem Schnitt der letzten 3 Wochen
  - Verhältnis locker zu hart ca. 80/20
  - Anpassung, wenn eine Einheit ausgelassen wurde oder deutlich zu leicht oder zu schwer war
- **Ausführung:**
  - Rudern: Workout per CSAFE auf den PM5 laden und dort starten.
  - Laufen: Die App zeigt die Zielwerte an; optional setzt sie die Geschwindigkeit automatisch
    (Abschnitt 4).
- Später möglich: ein LLM als „Coach“, der Pläne erklärt oder Vorschläge begründet.

---

## 9. Fun-Wettkampf / 3D-Modus

- **Rudern:** Ein Boot auf einem Fluss oder See, die Kamera folgt dem Boot.
  **Geisterboote** fahren
  - die Plan-Pace,
  - die eigene Bestleistung,
  - das letzte Mal,
  - und optional die Bestleistung eines anderen Nutzers.
- **Laufen:** Ein Läufer auf einer Strecke (Wald, Küste, Stadion) mit Geisterläufern nach
  demselben Prinzip.
- **Anzeige:** Abstand in Metern und Sekunden, „Überholt!“-Momente, Zwischenziele,
  letzte Meter mit Countdown.
- **Motivation:** Abzeichen (erster 2k unter X, 100 km im Monat), Serien
  (Trainingstage in Folge), Konfetti bei einer neuen Bestleistung.
- **Leistung:** Szene einfach halten (Low-Poly-Stil), 60 fps auf dem iPad, auf dem iPhone
  automatisch reduzierte Qualität.
- **Grundlage:** Die Geister-Logik nutzt dieselben Daten wie der 2D-Live-Modus. Sie wird zuerst
  als 2D-Balken umgesetzt; der 3D-Modus ist danach „nur“ eine andere Darstellung.

---

## 10. Übungen ohne Gerät (optional)

- Katalog mit Kategorie, Beschreibung, Muskelgruppe und Art (Wiederholungen, Haltezeit, Sätze).
- Timer für Halteübungen (Plank) und Intervalle (Tabata, EMOM), mit Ton und Vibration.
- Eingabe der Wiederholungen von Hand; Puls über dieselbe Bridge, wenn gewünscht.
- Lässt sich in Pläne einbauen und zählt ins Wochenvolumen.

## 11. Später / optional

- Export und Synchronisierung: Concept2 Logbook, Strava, FIT/TCX-Dateien.
- Umzug des Docker-Stacks auf einen Dauer-Server.

---

## 12. Repo-Struktur (Vorschlag)

```
zulu-training/
├── KONZEPT.md
├── docker-compose.yml          # mosquitto, db, backend, frontend/caddy
├── mosquitto/                  # Broker-Konfiguration
├── caddy/                      # Caddyfile (HTTPS, Proxy)
├── backend/                    # FastAPI (Dockerfile)
│   └── app/{api,mqtt,models,services,plans}/
├── frontend/                   # React + Vite PWA (Dockerfile, Build → Caddy)
│   └── src/{views,components,live,three,api}/
├── bridge/                     # Python für die Pis, KEIN Docker
│   ├── zulu_bridge/
│   │   ├── main.py
│   │   ├── mqtt.py
│   │   ├── buffer.py           # lokale SQLite-Pufferung
│   │   └── devices/{pm5.py, myrun.py, heart_rate.py}
│   ├── config.example.yaml
│   ├── systemd/zulu-bridge.service
│   └── install.sh              # venv anlegen, Dienst einrichten
├── tools/                      # Test- und Scan-Skripte (BLE-Scan, MQTT-Simulator)
└── shared/                     # gemeinsames Datenformat (JSON-Schema)
```

Ein **MQTT-Simulator** in `tools/` sendet aufgezeichnete Trainings. So lassen sich Backend und
Frontend am Mac ohne Pi und Gerät entwickeln.

---

## 13. Phasen

| Phase | Ziel | Ergebnis |
|---|---|---|
| **0 – Machbarkeit** | Pis einrichten; **automatische Erkennung** von PM5 und MyRun prüfen; PM5 per Python auslesen; MyRun-Services ermitteln (FTMS oder RFCOMM?) und QZ-Code sichten; Puls von Garmin und Apple Watch per BLE-HRS empfangen und prüfen, ob ihre Adressen gleich bleiben | Klarheit über alle drei Bluetooth-Wege und die Erkennungsregeln |
| **1 – MVP Rudern** | PM5-Bridge, Docker-Stack (MQTT, DB, Backend, Frontend mit nginx), **Login-Gerüst nach Cura-Vorlage mit lokalem Login** (Keycloak-Code vorhanden, per Umgebungsvariablen noch aus), Live-Ansicht Rudern, Sessions speichern; Zugriff über `http://<mac>.local` | Rudern live auf dem iPad, Daten bleiben erhalten und gehören einem Nutzer |
| **2 – Laufen + Historie** | MyRun-Bridge (lesen), Live-Ansicht Laufen, Historie, Fortschrittsdiagramme, Puls | Beide Geräte, Fortschritt sichtbar |
| **3 – Pläne** | Zonen, Vorlagen, Editor, Vorschläge, Workout-Upload zum PM5, Ziele in der Live-Ansicht | Training nach Plan |
| **3b – HTTPS + Keycloak** | feste HTTPS-Adresse vergeben (z. B. Reverse-Proxy wie bei cura-stro), Keycloak-Client anlegen, `OIDC_*` und `PUBLIC_BASE_URL` setzen, PWA-Installation und Login auf dem iPhone/iPad testen | Anmeldung über Keycloak, App vom Home-Bildschirm, Display bleibt an |
| **4 – Spaß** | Geister im 2D-Modus, danach 3D-Modus Rudern und Laufen, Abzeichen | Wettkampf gegen Plan und Bestleistung |
| **5 – Optional** | MyRun-Steuerung (mit Sicherheitsgrenzen), weitere Nutzer freischalten (Gerätemodus fürs gemeinsame iPad), Übungen ohne Gerät, Export | – |

## 14. Risiken

| Risiko | Gegenmaßnahme |
|---|---|
| MyRun-Steuerung nur inoffiziell / Protokoll unbekannt | Steuerung erst in Phase 5; Lesen über Standard-FTMS reicht für alles andere |
| Apple Watch sendet nur mit Dritt-App Puls | Garmin-Broadcast als zuverlässige Alternative; Code nutzt nur Standard-HRS |
| Mac schläft während des Trainings | Puffer in der Bridge; Energieeinstellungen; späterer Umzug möglich |
| WLAN und Bluetooth teilen sich auf dem Pi Zero 2W einen Chip | 2,4-GHz-Funk testen; notfalls USB-Bluetooth-Stick am OTG-Port |
| PM5 erlaubt nur eine Verbindung | Bridge-Dienst lässt sich aus der App pausieren |
| Login-Weiterleitung in der iOS-PWA (Home-Bildschirm) springt nach Safari und kommt nicht zurück | in Phase 1 früh testen; notfalls Login im normalen Safari-Tab und Übergabe an die PWA per Einmal-Code; lokaler Fallback-Login als Notlösung |

---

## 15. Login und mehrere Nutzer (Keycloak)

Keycloak ist die bevorzugte Lösung. Vorlage ist **cura-stro**, wo die Einbindung funktioniert
(ursprünglich aus curai übernommen). Gelesen und als Vorlage übernommen werden:
- Backend: `backend/app/api/auth.py`, `core/security.py`, `services/oidc_service.py`,
  `services/oidc_config.py`, `models/user.py`
- Frontend: `src/pages/Login.tsx`, `src/components/ProtectedRoute.tsx`
- Proxy und Compose: `frontend/nginx.conf`, `deploy/docker-compose.yml`

### So funktioniert das Muster aus cura-stro

```
iPad ──► GET /api/auth/oidc/login ──► Backend erzeugt nonce + signiertes state-Token
     ◄── {url} (Keycloak-Login-Seite)
iPad ──► Keycloak (Login) ──► Weiterleitung zurück auf <App>/login?code=…&state=…
iPad ──► POST /api/auth/oidc/token {code, state}
         Backend: state prüfen → Code mit Client-Secret bei Keycloak tauschen
                  → ID-Token gegen JWKS prüfen (iss, aud, exp, nonce)
                  → Nutzer über `sub` finden oder anlegen
     ◄── eigenes Access- + Refresh-Token der App (JWT, mit SECRET_KEY signiert)
```

- **Vertraulicher Client** mit Client-Secret. Der Code-Tausch passiert im Backend, nicht im Browser.
  Das Frontend braucht keine Keycloak-Bibliothek.
- **Das Backend stellt eigene Tokens aus** (python-jose, HS256). Der Rest der App prüft nur
  diese Tokens und ist damit unabhängig von Keycloak. Erneuern über `POST /api/auth/refresh`.
- **Lokaler Fallback-Login** (Benutzername/Passwort, bcrypt) neben Keycloak. Ist
  `OIDC_DISCOVERY_URL` leer, gibt es nur den lokalen Login.
- **Konfiguration per Umgebungsvariablen:** `OIDC_DISCOVERY_URL` (Realm-Basis-URL),
  `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI` (= `<App>/login`),
  `OIDC_PROVIDER_LABEL`, `SECRET_KEY`, `DEFAULT_USER_*`.
- **Gleiche Adresse für App und API:** nginx im Frontend-Container leitet `/api/` an das Backend
  weiter. Dadurch gibt es kein CORS und nur eine Adresse für die Weiterleitung von Keycloak.
- **Bibliotheken:** Backend `authlib` (Discovery, JWKS), `python-jose`, `bcrypt`, `httpx`;
  Frontend `zustand` (Token-Speicher mit `persist`), `axios`.
- **Schutz:** state-Token gegen CSRF, nonce gegen Replay. Ein bestehendes lokales Konto mit
  derselben E-Mail wird nicht automatisch übernommen.

### Anpassungen für zulu-training (mehrere Nutzer)

cura-stro ist für einen Nutzer gebaut: Jeder neue Keycloak-Nutzer wird dort Admin, und
`OIDC_GROUPS_CLAIM` ist zwar konfigurierbar, wird aber nicht ausgewertet. Für zulu ändert sich:

- **Rollen aus Keycloak übernehmen:** Gruppen oder Client-Rollen aus dem Token auswerten
  (Mapper im Keycloak-Client nötig):
  - `zulu-user`: eigene Trainings, Pläne, Statistiken
  - `zulu-admin`: Geräte, Bridges, Sicherheitsgrenzen, Nutzerverwaltung
  - Wer keine der beiden Rollen hat, wird abgewiesen.
  - Die Rolle wird bei jedem Login neu gesetzt; Keycloak ist die führende Quelle.
- **Eigener Client** im bestehenden Realm, z. B. `zulu-training`, mit Redirect-URI `<App>/login`.
- **Lange Anmeldung:** Refresh-Token z. B. 60 Tage gültig, damit man sich am Trainingsgerät
  nicht ständig neu anmelden muss.
- **WebSocket:** Das App-Access-Token wird beim Verbindungsaufbau mitgeschickt und vom Backend geprüft.
- **Lokaler Fallback-Login bleibt:** Training funktioniert auch, wenn Keycloak gerade nicht
  erreichbar ist.
- **Nutzer anlegen:** Beim ersten Login legt das Backend den Nutzer anhand der Keycloak-`sub`
  automatisch an. Passwörter verwaltet Keycloak.
- **Bridges melden sich nicht bei Keycloak an.** Sie authentifizieren sich am MQTT-Broker mit
  eigenem Benutzernamen und Passwort pro Pi (Mosquitto-ACL: jede Bridge darf nur ihre eigenen
  Themen schreiben bzw. lesen). Diese Zugangsdaten stehen **nicht** in der Config, sondern
  werden bei der Freigabe vergeben:
  1. Eine neue Bridge meldet sich beim ersten Start über einen eingeschränkten Anmelde-Zugang,
     der nur auf `zulu/enroll/<bridge>` schreiben darf.
  2. In der Web-App erscheint „Neue Bridge `zulu-rower` (PM5) – zulassen?“. Freigeben darf nur
     `zulu-admin`.
  3. Das Backend legt im Broker eigene Zugangsdaten für diese Bridge an (Mosquitto
     „Dynamic Security“) und schickt sie ihr. Die Bridge speichert sie lokal und nutzt ab dann nur noch diese.
  - Bis Phase 3b (nur Heimnetz) reicht als vereinfachte Variante ein gemeinsamer
    Bridge-Zugang ohne Freigabe; die Freigabe kommt spätestens mit HTTPS und Keycloak.
- **Session-Zuordnung:** Wer in der App auf „Training starten“ tippt, wird zum aktiven Nutzer
  des Geräts. Alle Daten der Bridge gehören dann zu dieser Person, bis die Session endet.

**Gemeinsames iPad am Gerät (Phase 5):** Ständiges An- und Abmelden ist am Trainingsgerät lästig.
Geplant ist deshalb ein **Gerätemodus**: Das iPad bleibt mit einem Konto angemeldet, und
Mitglieder einer Keycloak-Gruppe (z. B. `zulu-household`) können per Profilauswahl als aktive
Person gewählt werden. Eigene Geräte (iPhone) melden sich normal mit dem eigenen Konto an.

**Noch offen:**
- Adresse der Keycloak-Instanz und Name des Realms (stehen in cura-stro nur in der `.env`,
  die nicht gelesen wurde)
- **HTTPS-Adresse: wird bewusst später vergeben (Phase 3b).** Bis dahin läuft zulu über
  `http://<mac>.local` mit dem lokalen Login. Keycloak wird erst mit der HTTPS-Adresse
  eingeschaltet. Weil Adresse und Keycloak nur über Umgebungsvariablen
  (`PUBLIC_BASE_URL`, `OIDC_*`) eingestellt werden, ist dafür keine Codeänderung nötig.
- **iOS-PWA testen:** Login aus der Home-Bildschirm-App starten und prüfen, ob die Rückkehr von
  Keycloak in der App landet und die Tokens dort gespeichert bleiben. In cura-stro ist das kein
  Thema, weil es nur im Desktop-Browser genutzt wird.
