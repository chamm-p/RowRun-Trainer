"""Konfiguration der Bridge (config.yaml).

Pflicht sind nur ``server`` und ``device``. Alles andere hat sinnvolle Vorgaben.
"""

from __future__ import annotations

import os
import socket
from dataclasses import dataclass
from pathlib import Path

import yaml

KINDS = ("pm5", "myrun")


@dataclass
class Config:
    server: str
    port: int
    device: str  # pm5 | myrun
    name: str  # Bridge-Name = Hostname des Pi
    user: str
    password: str
    max_speed_kmh: float  # Obergrenze der Bridge, gilt zusätzlich zur Grenze im Profil
    simulate: bool  # ohne Bluetooth, für Tests am Mac
    state_dir: Path


def load(path: str | Path) -> Config:
    raw = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    server = str(raw.get("server") or "").strip()
    if not server:
        raise SystemExit("config.yaml: 'server' fehlt (z. B. server: mein-mac.local)")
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
        device=device,
        name=str(raw.get("name") or socket.gethostname().split(".")[0]),
        user=str(raw.get("user") or "bridge"),
        password=password,
        max_speed_kmh=max(0.8, min(20.0, float(raw.get("max_speed_kmh") or 20.0))),
        simulate=bool(raw.get("simulate", False)),
        state_dir=Path(os.path.expanduser(str(raw.get("state_dir") or "~/.zulu-bridge"))),
    )
