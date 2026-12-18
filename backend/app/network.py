"""Erkennt, ob eine Anfrage aus dem Heimnetz kommt.

Lokale Konten (Passwort) sollen nur im Heimnetz funktionieren, Keycloak von überall.
Die Prüfung ist bewusst streng („im Zweifel extern“):

- Jede IP-Adresse, die wir sehen (direkter Absender, X-Forwarded-For, X-Real-IP,
  Forwarded, CF-Connecting-IP, True-Client-IP), muss privat sein. Eine einzige
  öffentliche oder unlesbare Adresse macht die Anfrage zu „extern“. Wer im Heimnetz
  einen falschen Header mitschickt, sperrt sich damit höchstens selbst aus.
- Kommt die Anfrage über den Hostnamen der öffentlichen Adresse (Host oder
  X-Forwarded-Host), gilt sie ebenfalls als extern – auch wenn der Reverse-Proxy
  keine Absender-IP weitergibt.

Voraussetzung: Der Reverse-Proxy setzt X-Forwarded-For oder reicht den Host durch.
In den Einstellungen zeigt die App an, wie sie die aktuelle Verbindung einordnet.
"""

from __future__ import annotations

import ipaddress
from dataclasses import dataclass
from urllib.parse import urlsplit

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

IP_HEADERS = ("x-forwarded-for", "x-real-ip", "cf-connecting-ip", "true-client-ip")


@dataclass
class NetworkInfo:
    lan: bool
    client_ip: str
    reason: str


def _is_local(value: str) -> bool:
    value = value.strip().strip('"')
    if value.startswith("[") and "]" in value:  # [IPv6]:port
        value = value[1 : value.index("]")]
    elif value.count(":") == 1:  # IPv4:port
        value = value.split(":")[0]
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_private or ip.is_loopback or ip.is_link_local


def _collect_ips(request: Request) -> list[str]:
    ips: list[str] = []
    for name in IP_HEADERS:
        for raw in request.headers.getlist(name):
            ips.extend(p.strip() for p in raw.split(",") if p.strip())
    for raw in request.headers.getlist("forwarded"):
        for part in raw.replace(",", ";").split(";"):
            key, _, val = part.strip().partition("=")
            if key.lower() == "for" and val:
                ips.append(val)
    if request.client and request.client.host:
        ips.append(request.client.host)
    return ips


def _host_of(value: str) -> str:
    return value.split(",")[0].strip().split(":")[0].lower()


def classify(request: Request, public_base_url: str) -> NetworkInfo:
    ips = _collect_ips(request)
    client_ip = ips[0] if ips else "unbekannt"

    public_host = (urlsplit(public_base_url).hostname or "").lower() if public_base_url else ""
    if public_host:
        for header in ("x-forwarded-host", "host"):
            value = request.headers.get(header)
            if value and _host_of(value) == public_host:
                return NetworkInfo(False, client_ip, f"Aufruf über die öffentliche Adresse ({public_host})")

    for ip in ips:
        if not _is_local(ip):
            return NetworkInfo(False, client_ip, f"Öffentliche Absenderadresse ({ip})")
    if not ips:
        return NetworkInfo(False, client_ip, "Keine Absenderadresse erkennbar")
    return NetworkInfo(True, client_ip, "Private Absenderadresse")


async def network_for(request: Request, db: AsyncSession) -> NetworkInfo:
    from app.settings_store import get_public_base_url

    return classify(request, await get_public_base_url(db))


async def local_login_allowed(request: Request, db: AsyncSession) -> tuple[bool, NetworkInfo]:
    """Darf diese Anfrage ein lokales Konto (Passwort) benutzen?"""
    from app.settings_store import get_local_lan_only

    info = await network_for(request, db)
    return (info.lan or not await get_local_lan_only(db)), info


LOCAL_ONLY_MESSAGE = "Lokale Konten funktionieren nur im Heimnetz. Von unterwegs bitte über Keycloak anmelden."
