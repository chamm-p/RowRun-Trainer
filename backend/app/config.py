"""Technische Grundkonfiguration aus Umgebungsvariablen.

Alles Fachliche (öffentliche Adresse, Keycloak) wird in der Web-App eingestellt und
in der Datenbank gespeichert, siehe ``settings_store``.
"""

from functools import lru_cache

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = "RowRun Trainer"
    database_url: str = "postgresql+asyncpg://rowrun:rowrun-local@db:5432/rowrun"
    access_token_minutes: int = 60
    refresh_token_days: int = 60  # lange angemeldet bleiben am Trainingsgerät


@lru_cache
def get_settings() -> Settings:
    return Settings()
