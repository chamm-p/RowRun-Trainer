import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class User(Base):
    """Nutzer: lokal (Passwort) oder über Keycloak (OIDC)."""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    username: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    full_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    role: Mapped[str] = mapped_column(String(16), default="user")  # admin | user
    auth_method: Mapped[str] = mapped_column(String(16), default="local")  # local | oidc
    oidc_subject: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    is_active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_login: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AppSetting(Base):
    """Einstellungen, die in der Web-App gepflegt werden (Schlüssel → JSON-Wert)."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON)


# ───────────────────────────── Training ─────────────────────────────


class Profile(Base):
    """Angaben für Pulszonen und die aktuelle Leistungsfähigkeit je Gerät."""

    __tablename__ = "profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    birth_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    resting_hr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_hr: Mapped[int | None] = mapped_column(Integer, nullable=True)  # eigener Wert statt Schätzung
    weight_kg: Mapped[float | None] = mapped_column(Float, nullable=True)  # für die Kalorienschätzung
    sex: Mapped[str | None] = mapped_column(String(1), nullable=True)  # m | w – nur für die Kalorienformel
    max_speed_kmh: Mapped[float] = mapped_column(Float, default=16.0)  # Obergrenze für die Laufbandsteuerung
    # Pulssensor der Person (KONZEPT.md §5): off | any (jeder in der Nähe) | paired (Name + letzte Adresse)
    hr_sensor_mode: Mapped[str] = mapped_column(String(8), default="off")
    hr_sensor_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    hr_sensor_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Leistung bei ca. 70 % Herzfrequenzreserve: Rudern in Watt, Laufen in km/h (flach gerechnet)
    capacity_row: Mapped[float | None] = mapped_column(Float, nullable=True)
    capacity_run: Mapped[float | None] = mapped_column(Float, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class TrainingSession(Base):
    __tablename__ = "training_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(8))  # pm5 | myrun
    workout_id: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(200))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    duration_s: Mapped[int] = mapped_column(Integer)
    distance_m: Mapped[int] = mapped_column(Integer)
    avg_hr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_hr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    calories: Mapped[int] = mapped_column(Integer, default=0)
    avg_pace_s_per_500m: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_watts: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_speed_kmh: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_incline_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    ghost_gap_m: Mapped[int | None] = mapped_column(Integer, nullable=True)
    level_adjust_pct: Mapped[int] = mapped_column(Integer, default=0)  # Stufe im Training verändert (+/- %)
    feedback: Mapped[int | None] = mapped_column(Integer, nullable=True)  # -1 zu leicht, 0 passend, 1 zu schwer
    category: Mapped[str | None] = mapped_column(String(16), nullable=True)  # easy | long | interval | goal | test
    plan_session_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("plan_sessions.id", ondelete="SET NULL"), nullable=True
    )
    part: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_assessment: Mapped[bool] = mapped_column(Boolean, default=False)
    # Auswertung (Pulszonen, Belastung, Erholung) und Kurven (alle 5 s) – von der App berechnet
    analysis: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    series: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Assessment(Base):
    """Einschätzungstest: 5 Minuten in normalem Tempo, bewertet über Leistung und Puls."""

    __tablename__ = "assessments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("training_sessions.id", ondelete="SET NULL"), nullable=True
    )
    kind: Mapped[str] = mapped_column(String(8))
    avg_hr: Mapped[int] = mapped_column(Integer)
    work: Mapped[float] = mapped_column(Float)  # Watt bzw. km/h (flach gerechnet)
    hrr: Mapped[float] = mapped_column(Float)  # Anteil an der Herzfrequenzreserve
    capacity: Mapped[float] = mapped_column(Float)
    level: Mapped[float] = mapped_column(Float)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Plan(Base):
    __tablename__ = "plans"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    plan_type: Mapped[str] = mapped_column(String(8))  # row | run | combo | daymix
    goal: Mapped[dict] = mapped_column(JSON)
    start_date: Mapped[date] = mapped_column(Date)
    target_date: Mapped[date] = mapped_column(Date)
    days_per_week: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(12), default="active")  # active | done | cancelled
    intensity: Mapped[float] = mapped_column(Float, default=1.0)  # Faktor auf Watt/Tempo
    volume: Mapped[float] = mapped_column(Float, default=1.0)  # Faktor auf Dauer
    evaluated_weeks: Mapped[int] = mapped_column(Integer, default=0)  # so viele Wochen sind ausgewertet
    log: Mapped[list] = mapped_column(JSON, default=list)  # Anpassungen mit Begründung
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PlanSession(Base):
    __tablename__ = "plan_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"), index=True)
    week: Mapped[int] = mapped_column(Integer)
    order: Mapped[int] = mapped_column(Integer)
    category: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(String(200))
    parts: Mapped[list] = mapped_column(JSON)  # [{kind, title, subtitle, steps, damper}]
    status: Mapped[str] = mapped_column(String(12), default="planned")  # planned | done | skipped
    parts_done: Mapped[int] = mapped_column(Integer, default=0)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class VideoMeta(Base):
    """Angaben zu einem Video auf der NAS, gemeinsam für alle Nutzer (Schlüssel: relativer Pfad)."""

    __tablename__ = "video_meta"

    path: Mapped[str] = mapped_column(String(500), primary_key=True)
    # Tempo, mit dem das Video aufgenommen wurde – dabei läuft es in Originalgeschwindigkeit
    base_speed_kmh: Mapped[float] = mapped_column(Float, default=10.0)
    duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)


class VideoProgress(Base):
    """Wo jemand in einem Video zuletzt war – dort geht es beim nächsten Lauf weiter."""

    __tablename__ = "video_progress"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    path: Mapped[str] = mapped_column(String(500), primary_key=True)
    position_s: Mapped[float] = mapped_column(Float, default=0.0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
