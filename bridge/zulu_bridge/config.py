"""Konfiguration der Bridge (config.yaml).

Pflicht sind nur ``server`` und ``device``. Alles andere hat sinnvolle Vorgaben.

``server`` kann sein:
  https://rowrun.example.org   MQTT über WebSocket mit TLS durch den Reverse-Proxy (Pfad /mqtt)
  http://mac.local:5173        MQTT über WebSocket ohne TLS (direkt am Frontend-Container)
  mac.local[:1883]             MQTT direkt über TCP
"""

from __future__ import annotations

import os
import socket
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

import yaml

KINDS = ("pm5", "myrun")


@dataclass
class Config:
    server: str
    port: int
    transport: str  # tcp | websockets
    ws_path: str
    tls: bool
    device: str  # pm5 | myrun
    name: str  # Bridge-Name = Hostname des Pi
    user: str
    password: str
    max_speed_kmh: float  # Obergrenze der Bridge, gilt zusätzlich zur Grenze im Profil
    simulate: bool  # ohne Bluetooth, für Tests am Mac
    idle_disconnect_s: float  # nach so langem Leerlauf trennen: Laufband geht in den Standby, PM5 schont die Batterie (0 = nie)
    state_dir: Path

    def describe(self) -> str:
        if self.transport == "websockets":
            return f"{'wss' if self.tls else 'ws'}://{self.server}:{self.port}{self.ws_path}"
        return f"{self.server}:{self.port}"


def load(path: str | Path) -> Config:
    raw = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    server = str(raw.get("server") or "").strip()
    if not server:
        raise SystemExit("config.yaml: 'server' fehlt (z. B. server: mein-mac.local)")
    transport, tls, ws_path = "tcp", False, "/mqtt"
    if "://" in server:
        url = urlsplit(server)
        if url.scheme not in ("https", "wss", "http", "ws") or not url.hostname:
            raise SystemExit("config.yaml: 'server' muss https://…, http://… oder ein Hostname sein")
        transport, tls = "websockets", url.scheme in ("https", "wss")
        host, port = url.hostname, str(url.port or (443 if tls else 80))
        if url.path not in ("", "/"):
            ws_path = url.path
    else:
        host, _, port = server.partition(":")
    device = str(raw.get("device") or "").strip().lower()
    if device not in KINDS:
        raise SystemExit("config.yaml: 'device' muss pm5 oder myrun sein")

    password = os.environ.get("ZULU_MQTT_PASSWORD") or str(raw.get("password") or "")
    pw_file = raw.get("password_file")
    if not password and pw_file:
        password = Path(pw_file).read_text(encoding="utf-8").strip()
    if not password:
        raise SystemExit("config.yaml: 'password' fehlt (steht in der Web-App unter Einstellungen → Geräte)")

    return Config(
        server=host,
        port=int(port or raw.get("port") or 1883),
        transport=transport,
        ws_path=ws_path,
        tls=tls,
        device=device,
        name=str(raw.get("name") or socket.gethostname().split(".")[0]),
        user=str(raw.get("user") or "bridge"),
        password=password,
        max_speed_kmh=max(0.8, min(20.0, float(raw.get("max_speed_kmh") or 20.0))),
        simulate=bool(raw.get("simulate", False)),
        idle_disconnect_s=max(0.0, float(raw.get("idle_disconnect_s", 60))),
        state_dir=Path(os.path.expanduser(str(raw.get("state_dir") or "~/.zulu-bridge"))),
    )
