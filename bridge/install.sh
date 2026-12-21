#!/usr/bin/env bash
# Richtet zulu-bridge auf einem Raspberry Pi ein (venv, config.yaml, systemd-Dienst).
#
#   ~/rowrun/bridge/install.sh pm5 https://rowrun.example.org     (über den Reverse-Proxy, empfohlen)
#   ~/rowrun/bridge/install.sh myrun mein-mac.local                (direkt, Port 1883)
#
# Das Bridge-Passwort wird beim ersten Mal abgefragt (steht in der Web-App unter Einstellungen → Geräte).
# Erneut ausführen ist harmlos: Pakete werden aktualisiert, in einer vorhandenen config.yaml
# wird nur der Server ersetzt. Neues Passwort eingeben: --password anhängen.
set -euo pipefail

DEVICE="${1:-}"
SERVER="${2:-}"
NEW_PASSWORD="${3:-}"
if [[ "$DEVICE" != "pm5" && "$DEVICE" != "myrun" ]] || [[ -z "$SERVER" ]]; then
  echo "Aufruf: $0 pm5|myrun <server>   z. B. https://rowrun.example.org oder mein-mac.local" >&2
  exit 1
fi
if [[ -n "$NEW_PASSWORD" && "$NEW_PASSWORD" != "--password" ]]; then
  echo "Unbekannte Option: $NEW_PASSWORD (möglich: --password)" >&2
  exit 1
fi

REPO="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$HOME/.zulu-bridge"
mkdir -p "$STATE"

echo "▶ Pakete"
sudo apt-get install -y python3-venv bluez >/dev/null
sudo usermod -aG bluetooth "$USER"
# Raspberry Pi OS startet Bluetooth oft gesperrt (PowerState: off-blocked)
sudo rfkill unblock bluetooth
sudo systemctl enable --now bluetooth >/dev/null
bluetoothctl power on >/dev/null || true

echo "▶ Python-Umgebung"
[[ -d "$STATE/venv" ]] || python3 -m venv "$STATE/venv"
"$STATE/venv/bin/pip" install -q --upgrade pip
"$STATE/venv/bin/pip" install -q -r "$REPO/bridge/requirements.txt"
# Bridge-Code aus dem Repository importierbar machen (z. B. für den Selbsttest von überall)
SITE="$("$STATE/venv/bin/python" -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
echo "$REPO/bridge" > "$SITE/zulu_bridge.pth"

if [[ -f "$STATE/config.yaml" ]]; then
  # Passwort und übrige Einstellungen bleiben, nur der Server wird übernommen
  sed -i "s|^server:.*|server: $SERVER|" "$STATE/config.yaml"
  echo "▶ config.yaml ist schon da, Server auf $SERVER gesetzt ($STATE/config.yaml)"
  # Nicht ungefragt nach dem Passwort fragen: Beim Einfügen mehrerer Befehle würde sonst
  # die nächste Zeile als Passwort gespeichert.
  PASSWORD=""
  if [[ "$NEW_PASSWORD" == "--password" ]]; then
    read -r -s -p "Neues Bridge-Passwort (aus der Web-App): " PASSWORD
    echo
  fi
  if [[ -n "$PASSWORD" ]]; then
    PASSWORD="${PASSWORD//[[:space:]]/}"
    grep -v '^password:' "$STATE/config.yaml" > "$STATE/config.yaml.new"
    echo "password: \"$PASSWORD\"" >> "$STATE/config.yaml.new"
    chmod 600 "$STATE/config.yaml.new"
    mv "$STATE/config.yaml.new" "$STATE/config.yaml"
    echo "▶ Passwort ersetzt"
  fi
else
  read -r -s -p "Bridge-Passwort (aus der Web-App): " PASSWORD
  echo
  PASSWORD="${PASSWORD//[[:space:]]/}"
  umask 077
  cat > "$STATE/config.yaml" <<EOF
server: $SERVER
device: $DEVICE
password: "$PASSWORD"
EOF
  echo "▶ config.yaml geschrieben"
fi

echo "▶ Dienst"
sed -e "s|__USER__|$USER|g" -e "s|__HOME__|$HOME|g" -e "s|__REPO__|$REPO|g" \
  "$REPO/bridge/systemd/zulu-bridge.service" | sudo tee /etc/systemd/system/zulu-bridge.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable zulu-bridge >/dev/null
SINCE="$(date '+%Y-%m-%d %H:%M:%S')"
sudo systemctl restart zulu-bridge

echo "▶ Verbindung zum Server"
OK=""
for _ in $(seq 1 20); do
  sleep 1
  LOG="$(sudo journalctl -u zulu-bridge --since "$SINCE" --no-pager -o cat || true)"
  if [[ "$LOG" == *"MQTT verbunden"* ]]; then OK=1; break; fi
  if [[ "${LOG,,}" == *"not authori"* ]]; then
    echo "❌ Das Bridge-Passwort ist falsch. Es steht in der Web-App unter Einstellungen → Geräte. Neu eingeben mit:" >&2
    echo "   $0 $DEVICE $SERVER --password" >&2
    exit 1
  fi
done
if [[ -z "$OK" ]]; then
  echo "❌ Der Dienst läuft, hat den Server aber noch nicht erreicht. Protokoll:  journalctl -u zulu-bridge -f" >&2
  exit 1
fi

echo "✅ Fertig, mit dem Server verbunden. Protokoll ansehen mit:  journalctl -u zulu-bridge -f"
