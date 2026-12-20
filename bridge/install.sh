#!/usr/bin/env bash
# Richtet zulu-bridge auf einem Raspberry Pi ein (venv, config.yaml, systemd-Dienst).
#
#   ~/rowrun/bridge/install.sh pm5 https://rowrun.example.org     (über den Reverse-Proxy, empfohlen)
#   ~/rowrun/bridge/install.sh myrun mein-mac.local                (direkt, Port 1883)
#
# Das Bridge-Passwort wird abgefragt (steht in der Web-App unter Einstellungen → Geräte).
# Erneut ausführen ist harmlos: Pakete werden aktualisiert, in einer vorhandenen config.yaml
# wird nur der Server ersetzt.
set -euo pipefail

DEVICE="${1:-}"
SERVER="${2:-}"
if [[ "$DEVICE" != "pm5" && "$DEVICE" != "myrun" ]] || [[ -z "$SERVER" ]]; then
  echo "Aufruf: $0 pm5|myrun <server>   z. B. https://rowrun.example.org oder mein-mac.local" >&2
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
  read -r -s -p "Neues Bridge-Passwort (Enter = bisheriges behalten): " PASSWORD
  echo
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
sudo systemctl restart zulu-bridge

echo "✅ Fertig. Protokoll ansehen mit:  journalctl -u zulu-bridge -f"
