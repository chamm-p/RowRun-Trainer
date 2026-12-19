"""RowRun-Backend – FastAPI.

Beim Start: Tabellen anlegen (Alembic folgt, sobald sich das Schema stabilisiert)
und den Signaturschlüssel für App-Tokens laden bzw. beim ersten Start erzeugen.
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy import text

from app.api import auth, settings, training, videos
from app.config import get_settings
from app.db import Base, SessionLocal, engine
from app.security import set_secret
from app.settings_store import ensure_jwt_secret

logging.basicConfig(level=logging.INFO)


# Kleine Schema-Änderungen an bestehenden Tabellen (create_all legt nur neue Tabellen an).
MIGRATIONS = [
    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS weight_kg DOUBLE PRECISION",
    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS sex VARCHAR(1)",
    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS max_speed_kmh DOUBLE PRECISION DEFAULT 16",
    "DROP TABLE IF EXISTS videos",  # YouTube-Bibliothek, ersetzt durch Videos von der NAS
]


@asynccontextmanager
async def lifespan(_: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        for stmt in MIGRATIONS:
            await conn.execute(text(stmt))
    async with SessionLocal() as db:
        secret = await ensure_jwt_secret(db)
        await db.commit()
    set_secret(secret)
    yield
    await engine.dispose()


app = FastAPI(title=get_settings().app_name, lifespan=lifespan)
app.include_router(auth.router)
app.include_router(settings.router)
app.include_router(training.router)
app.include_router(videos.router)


@app.get("/api/health")
async def health():
    return {"status": "ok"}
