"""Generischer OIDC-Ablauf für Keycloak (portiert aus cura-stro, Konfiguration aus der DB).

- Discovery über ``<realm>/.well-known/openid-configuration``
- Code-Tausch mit Client-Secret im Backend (vertraulicher Client)
- ID-Token gegen die JWKS des Providers geprüft (iss, aud, exp, nonce)
- Rollen aus Realm-Rollen, Client-Rollen und Gruppen
"""

from __future__ import annotations

import logging
import time
from typing import Any
from urllib.parse import urlencode

import httpx
from authlib.jose import JsonWebKey, jwt as jose_jwt
from authlib.jose.errors import JoseError

logger = logging.getLogger(__name__)

_DISCOVERY: dict[str, tuple[float, dict[str, Any]]] = {}
_JWKS: dict[str, tuple[float, Any]] = {}
TTL = 3600.0


class OidcError(RuntimeError):
    pass


def well_known(discovery_url: str) -> str:
    url = discovery_url.rstrip("/")
    suffix = "/.well-known/openid-configuration"
    return url if url.endswith(suffix) else url + suffix


async def discovery(discovery_url: str, *, force: bool = False) -> dict[str, Any]:
    url = well_known(discovery_url)
    now = time.time()
    cached = _DISCOVERY.get(url)
    if cached and cached[0] > now and not force:
        return cached[1]
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            doc = resp.json()
    except Exception as e:  # noqa: BLE001
        raise OidcError(f"Discovery-Dokument nicht abrufbar ({url}): {e}") from e
    for required in ("issuer", "authorization_endpoint", "token_endpoint", "jwks_uri"):
        if required not in doc:
            raise OidcError(f"Discovery-Dokument ohne '{required}'")
    _DISCOVERY[url] = (now + TTL, doc)
    return doc


async def _jwks(uri: str, *, force: bool = False):
    now = time.time()
    cached = _JWKS.get(uri)
    if cached and cached[0] > now and not force:
        return cached[1]
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(uri)
        resp.raise_for_status()
        keys = JsonWebKey.import_key_set(resp.json())
    _JWKS[uri] = (now + TTL, keys)
    return keys


async def login_url(cfg: dict[str, Any], redirect_uri: str, state: str, nonce: str) -> str:
    doc = await discovery(cfg["discovery_url"])
    params = {
        "client_id": cfg["client_id"],
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "scope": cfg.get("scopes") or "openid profile email",
        "state": state,
        "nonce": nonce,
    }
    return f"{doc['authorization_endpoint']}?{urlencode(params)}"


async def exchange_code(cfg: dict[str, Any], redirect_uri: str, code: str) -> dict[str, Any]:
    doc = await discovery(cfg["discovery_url"])
    data = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "client_id": cfg["client_id"],
    }
    if cfg.get("client_secret"):
        data["client_secret"] = cfg["client_secret"]
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(doc["token_endpoint"], data=data, headers={"Accept": "application/json"})
    if resp.status_code >= 400:
        logger.error("OIDC-Code-Tausch fehlgeschlagen (%s): %s", resp.status_code, resp.text[:500])
        raise OidcError(f"Code-Tausch fehlgeschlagen ({resp.status_code})")
    return resp.json()


async def verify(cfg: dict[str, Any], token: str, *, audience: str | None, nonce: str | None = None) -> dict[str, Any]:
    """Prüft ein vom Provider ausgestelltes JWT (Signatur, iss, exp; optional aud und nonce)."""
    doc = await discovery(cfg["discovery_url"])
    options: dict[str, Any] = {"iss": {"essential": True, "value": doc["issuer"]}, "exp": {"essential": True}}
    if audience:
        options["aud"] = {"essential": True, "value": audience}
    if nonce is not None:
        options["nonce"] = {"essential": True, "value": nonce}

    async def _try(force: bool) -> dict[str, Any]:
        keys = await _jwks(doc["jwks_uri"], force=force)
        claims = jose_jwt.decode(token, keys, claims_options=options)
        claims.validate()
        return dict(claims)

    try:
        return await _try(False)
    except JoseError:
        try:
            return await _try(True)  # Schlüssel könnten rotiert worden sein
        except JoseError as e:
            raise OidcError(f"Token-Prüfung fehlgeschlagen: {e}") from e


def collect_roles(claims: dict[str, Any], client_id: str) -> set[str]:
    roles: set[str] = set()
    roles.update((claims.get("realm_access") or {}).get("roles") or [])
    roles.update(((claims.get("resource_access") or {}).get(client_id) or {}).get("roles") or [])
    for g in claims.get("groups") or []:
        g = str(g)
        roles.add(g)
        roles.add(g.strip("/").split("/")[-1])  # Gruppenpfad /familie/rowrun-user → rowrun-user
    return roles
