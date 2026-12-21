"""Lauf- und Ruder-Videos von einer NAS-Freigabe (SMB). Der Admin trägt die Freigabe in der Web-App ein.

Alle SMB-Zugriffe sind blockierend (smbprotocol) und laufen deshalb in einem eigenen
Thread-Pool. Pfade, die an das Frontend gehen, sind relativ zum Video-Ordner und als
URL-sicheres Base64 kodiert – absolute Pfade oder ``..`` werden nie angenommen.
"""

from __future__ import annotations

import asyncio
import base64
import logging
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, AsyncIterator

import smbclient
from smbprotocol.exceptions import SMBException

logger = logging.getLogger(__name__)

EXTENSIONS = (".mp4", ".m4v", ".mov", ".webm")
MAX_DEPTH = 2  # Unterordner bis zu zwei Ebenen tief
CHUNK = 512 * 1024
# Kennzeichnet Pfade aus dem Ruder-Ordner. „:“ kommt in SMB-Dateinamen nicht vor, also eindeutig.
ROW_PREFIX = "row:/"

DEFAULT_SOURCE: dict[str, Any] = {
    "server": "",  # Hostname oder IP der NAS
    "share": "",  # Name der Freigabe
    "folder": "",  # Laufvideos: Unterordner in der Freigabe, z. B. Videos/Laufen
    "folder_row": "",  # Ruder-Videos: Unterordner in der Freigabe, z. B. Videos/Rudern
    "username": "",
    "password": "",  # wird nie an das Frontend zurückgegeben
    "port": 445,
}

_pool = ThreadPoolExecutor(max_workers=6, thread_name_prefix="smb")
_session_lock = threading.Lock()
_registered: set[tuple] = set()


class VideoSourceError(Exception):
    pass


@dataclass
class VideoFile:
    rel: str  # relativer Pfad mit "/" als Trenner
    size: int

    @property
    def id(self) -> str:
        return encode_id(self.rel)

    @property
    def name(self) -> str:
        return pretty_name(self.rel)


def configured(cfg: dict[str, Any]) -> bool:
    return bool(cfg.get("server") and cfg.get("share"))


def encode_id(rel: str) -> str:
    return base64.urlsafe_b64encode(rel.encode()).decode().rstrip("=")


def decode_id(video_id: str) -> str:
    try:
        rel = base64.urlsafe_b64decode(video_id + "=" * (-len(video_id) % 4)).decode()
    except (ValueError, UnicodeDecodeError):
        raise VideoSourceError("Ungültige Video-ID.")
    parts = rel.split("/")
    if not rel or rel.startswith("/") or any(p in ("", ".", "..") or "\\" in p for p in parts):
        raise VideoSourceError("Ungültige Video-ID.")
    if not rel.lower().endswith(EXTENSIONS):
        raise VideoSourceError("Ungültige Video-ID.")
    return rel


def pretty_name(rel: str) -> str:
    """Dateiname ohne Endung, Unterstriche als Leerzeichen."""
    base = rel.rsplit("/", 1)[-1].rsplit(".", 1)[0]
    return re.sub(r"[_]+", " ", base).strip()


def speed_from_name(rel: str) -> float | None:
    """Tempo aus dem Dateinamen lesen, z. B. „Rheinufer_10,5kmh.mp4“ → 10,5."""
    m = re.search(r"(\d{1,2}(?:[.,]\d)?)\s*km\s*/?\s*h", rel, re.IGNORECASE)
    if not m:
        return None
    v = float(m.group(1).replace(",", "."))
    return v if 3 <= v <= 25 else None


def _unc(cfg: dict[str, Any], rel: str = "") -> str:
    key = "folder"
    if rel.startswith(ROW_PREFIX):
        key, rel = "folder_row", rel[len(ROW_PREFIX):]
    parts = [cfg["server"], cfg["share"], *[p for p in _folder(cfg, key).split("/") if p]]
    if rel:
        parts += rel.split("/")
    return "\\\\" + "\\".join(parts)


def _session(cfg: dict[str, Any]) -> None:
    key = (cfg["server"], int(cfg.get("port") or 445), cfg.get("username") or "", cfg.get("password") or "")
    with _session_lock:
        if key in _registered:
            return
        smbclient.register_session(
            cfg["server"],
            username=cfg.get("username") or None,
            password=cfg.get("password") or None,
            port=int(cfg.get("port") or 445),
            connection_timeout=8,
        )
        _registered.add(key)


def reset_sessions() -> None:
    """Nach dem Ändern der Zugangsdaten: bestehende Verbindungen verwerfen."""
    with _session_lock:
        _registered.clear()
        try:
            smbclient.reset_connection_cache()
        except Exception:  # noqa: BLE001 – Cache war leer
            pass


def _wrap(e: Exception) -> VideoSourceError:
    msg = str(e)
    if "STATUS_LOGON_FAILURE" in msg or "STATUS_ACCESS_DENIED" in msg:
        return VideoSourceError("Anmeldung an der NAS fehlgeschlagen – Benutzer oder Passwort prüfen.")
    if "STATUS_BAD_NETWORK_NAME" in msg or "STATUS_NOT_FOUND" in msg:
        return VideoSourceError("Die Freigabe gibt es auf der NAS nicht – Namen prüfen.")
    if any(s in msg for s in ("STATUS_OBJECT_NAME_NOT_FOUND", "STATUS_OBJECT_PATH_NOT_FOUND", "0xc0000034", "0xc000003a")):
        return VideoSourceError("Der Ordner wurde in der Freigabe nicht gefunden.")
    if "Failed to connect" in msg or "Name or service not known" in msg or isinstance(e, TimeoutError):
        return VideoSourceError("NAS nicht erreichbar – Adresse prüfen und ob die NAS eingeschaltet ist.")
    if isinstance(e, (ConnectionError, OSError)) and not isinstance(e, SMBException):
        return VideoSourceError(f"NAS nicht erreichbar: {msg or type(e).__name__}")
    return VideoSourceError(f"Fehler beim Zugriff auf die NAS: {msg or type(e).__name__}")


def _folder(cfg: dict[str, Any], key: str) -> str:
    return "/".join(p for p in str(cfg.get(key) or "").replace("\\", "/").split("/") if p)


def kind_of(cfg: dict[str, Any], rel: str) -> str:
    """pm5 oder myrun. Ohne eigenen Ruder-Ordner entscheidet der Name (Ordner oder Datei mit „Rudern“/„Row“)."""
    if rel.startswith(ROW_PREFIX):
        return "pm5"
    if _folder(cfg, "folder_row"):
        return "myrun"
    return "pm5" if re.search(r"rud|row", rel, re.IGNORECASE) else "myrun"


def _walk(cfg: dict[str, Any], prefix: str, skip: str | None) -> list[VideoFile]:
    """Alle Videos eines Ordners. ``skip``: Ordner (ab der Freigabe), der zum anderen Gerät gehört."""
    root = _folder(cfg, "folder_row" if prefix else "folder")
    found: list[VideoFile] = []

    def walk(sub: str, depth: int) -> None:
        for entry in smbclient.scandir(_unc(cfg, prefix + sub)):
            if entry.name.startswith((".", "@", "#")):  # versteckte und NAS-interne Ordner (@eaDir)
                continue
            rel = f"{sub}/{entry.name}" if sub else entry.name
            if entry.is_dir():
                full = f"{root}/{rel}" if root else rel
                if depth < MAX_DEPTH and (skip is None or full.lower() != skip.lower()):
                    walk(rel, depth + 1)
            elif entry.name.lower().endswith(EXTENSIONS):
                found.append(VideoFile(rel=prefix + rel, size=entry.stat().st_size))

    walk("", 0)
    found.sort(key=lambda f: f.rel.lower())
    return found


def _list_sync(cfg: dict[str, Any]) -> tuple[list[VideoFile], dict[str, str]]:
    _session(cfg)
    run, row = _folder(cfg, "folder"), _folder(cfg, "folder_row")
    files: list[VideoFile] = []
    errors: dict[str, str] = {}
    # Ein falscher Ordner soll die Videos des anderen Geräts nicht mitreißen.
    folders = [("myrun", "", row or None)] + ([("pm5", ROW_PREFIX, run or None)] if row else [])
    for kind, prefix, skip in folders:
        try:
            files += _walk(cfg, prefix, skip)
        except Exception as e:  # noqa: BLE001
            logger.warning("Videoliste (%s) fehlgeschlagen: %s", kind, e)
            errors[kind] = str(_wrap(e))
    if not row and errors:
        errors["pm5"] = errors["myrun"]  # ein gemeinsamer Ordner
    return files, errors


async def list_videos(cfg: dict[str, Any]) -> tuple[list[VideoFile], dict[str, str]]:
    """Videos und je Gerät ein Fehler, falls dessen Ordner nicht lesbar ist."""
    if not configured(cfg):
        return [], {}
    try:
        return await asyncio.get_running_loop().run_in_executor(_pool, _list_sync, cfg)
    except VideoSourceError:
        raise
    except Exception as e:  # noqa: BLE001 – SMB-/Netzwerkfehler verständlich melden
        logger.warning("Videoliste von der NAS fehlgeschlagen: %s", e)
        raise _wrap(e) from e


def _explain_sync(cfg: dict[str, Any], key: str) -> str | None:
    """Welcher Teil des Ordnerpfads fehlt, und welche Ordner gibt es dort? None = Pfad ist da."""
    _session(cfg)
    base = f"\\\\{cfg['server']}\\{cfg['share']}"
    where = cfg["share"]
    for part in [p for p in _folder(cfg, key).split("/") if p]:
        names = sorted(
            (e.name for e in smbclient.scandir(base) if e.is_dir() and not e.name.startswith((".", "@", "#"))),
            key=str.lower,
        )
        if part.lower() not in (n.lower() for n in names):
            there = ", ".join(f"„{n}“" for n in names[:15]) + (" …" if len(names) > 15 else "")
            return f"In „{where}“ gibt es keinen Ordner „{part}“. Vorhanden: {there or 'keine Ordner'}."
        base += f"\\{part}"
        where += f"/{part}"
    return None


async def explain(cfg: dict[str, Any], kind: str) -> str | None:
    """Genauere Meldung für den Verbindungstest (nur für Admins, nennt Ordnernamen der NAS)."""
    key = "folder_row" if kind == "pm5" else "folder"
    try:
        return await asyncio.get_running_loop().run_in_executor(_pool, _explain_sync, cfg, key)
    except Exception as e:  # noqa: BLE001 – dann bleibt es bei der allgemeinen Meldung
        logger.info("Ordnerprüfung nicht möglich: %s", e)
        return None


def _size_sync(cfg: dict[str, Any], rel: str) -> int:
    _session(cfg)
    return smbclient.stat(_unc(cfg, rel)).st_size


async def file_size(cfg: dict[str, Any], rel: str) -> int:
    try:
        return await asyncio.get_running_loop().run_in_executor(_pool, _size_sync, cfg, rel)
    except Exception as e:  # noqa: BLE001
        raise _wrap(e) from e


async def read_range(cfg: dict[str, Any], rel: str, start: int, end: int) -> AsyncIterator[bytes]:
    """Liest Bytes ``start`` bis einschließlich ``end`` in Blöcken."""
    loop = asyncio.get_running_loop()

    def open_at():
        _session(cfg)
        f = smbclient.open_file(_unc(cfg, rel), mode="rb", share_access="r")
        f.seek(start)
        return f

    f = await loop.run_in_executor(_pool, open_at)
    try:
        remaining = end - start + 1
        while remaining > 0:
            data = await loop.run_in_executor(_pool, f.read, min(CHUNK, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data
    finally:
        await loop.run_in_executor(_pool, f.close)
