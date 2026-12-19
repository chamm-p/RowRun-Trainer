#!/bin/sh
# Startet Mosquitto mit den Zugangsdaten, die das Backend erzeugt.
#
# Das Backend schreibt beim Start /mqtt-auth/credentials (je Zeile „benutzer passwort“).
# Daraus wird die Passwortdatei von Mosquitto gebaut. Ändert sich die Datei (z. B. neues
# Bridge-Passwort in den Einstellungen), wird sie neu gebaut und Mosquitto lädt sie per SIGHUP.

umask 077
CRED=/mqtt-auth/credentials
PASSWD=/mosquitto/data/passwd

build() {
  rm -f "$PASSWD.new"
  touch "$PASSWD.new"
  while read -r user pass; do
    [ -n "$user" ] && [ -n "$pass" ] && mosquitto_passwd -b "$PASSWD.new" "$user" "$pass"
  done < "$CRED"
  chown mosquitto:mosquitto "$PASSWD.new" 2>/dev/null
  chmod 0700 "$PASSWD.new"
  mv "$PASSWD.new" "$PASSWD"
}

until [ -s "$CRED" ]; do
  echo "Warte auf Zugangsdaten vom Backend …"
  sleep 2
done
build

mosquitto -c /mosquitto/config/mosquitto.conf &
PID=$!
SUM=$(md5sum "$CRED")

trap 'kill -TERM $PID; wait $PID; exit 0' TERM INT

while kill -0 "$PID" 2>/dev/null; do
  sleep 5
  NEW=$(md5sum "$CRED")
  if [ "$NEW" != "$SUM" ]; then
    echo "Zugangsdaten geändert, lade neu"
    build
    kill -HUP "$PID"
    SUM=$NEW
  fi
done
wait "$PID"
