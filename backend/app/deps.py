import logging
import uuid

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import User
from app.network import LOCAL_ONLY_MESSAGE, local_login_allowed
from app.security import decode_token

bearer = HTTPBearer(auto_error=False)
logger = logging.getLogger(__name__)


async def current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    unauthorized = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Nicht angemeldet")
    if creds is None:
        raise unauthorized
    payload = decode_token(creds.credentials, "access")
    if not payload:
        raise unauthorized
    try:
        user = await db.get(User, uuid.UUID(payload["sub"]))
    except (KeyError, ValueError):
        raise unauthorized
    if user is None or not user.is_active:
        raise unauthorized
    if user.auth_method == "local":
        # Auch eine im Heimnetz begonnene Sitzung gilt unterwegs nicht.
        allowed, info = await local_login_allowed(request, db)
        if not allowed:
            logger.info("Lokales Konto '%s' von außen abgewiesen: %s", user.username, info.reason)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=LOCAL_ONLY_MESSAGE)
    return user


async def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Nur für Administratoren")
    return user
