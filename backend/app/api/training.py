"""Profil, Einheiten, Einschätzungstests und Trainingspläne – alles pro Nutzer."""

from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import fitness, planner
from app.db import get_db
from app.deps import current_user
from app.models import Assessment, Plan, PlanSession, Profile, TrainingSession, User

router = APIRouter(prefix="/api", tags=["training"])
logger = logging.getLogger(__name__)

Kind = Literal["pm5", "myrun"]
DEFAULT_RESTING = 65


# ───────────────────────────── Profil ─────────────────────────────


async def get_profile(db: AsyncSession, user: User) -> Profile:
    profile = await db.get(Profile, user.id)
    if profile is None:
        profile = Profile(user_id=user.id)
        db.add(profile)
        await db.flush()
    return profile


def hr_params(p: Profile) -> tuple[int, int]:
    return p.resting_hr or DEFAULT_RESTING, p.max_hr or fitness.estimated_max_hr(p.birth_year)


def profile_out(p: Profile) -> dict:
    resting, max_hr = hr_params(p)
    caps, missing = planner.caps_with_estimate(p)
    guess = {k: caps[k] if len(missing) == 1 and k in missing else None for k in caps}  # nur mit einem Test als Grundlage
    return {
        "birth_year": p.birth_year,
        "resting_hr": p.resting_hr,
        "max_hr": p.max_hr,
        "max_hr_effective": max_hr,
        "resting_hr_effective": resting,
        "weight_kg": p.weight_kg,
        "sex": p.sex,
        "max_speed_kmh": p.max_speed_kmh or 16.0,
        "hr_sensor": {"mode": p.hr_sensor_mode or "off", "name": p.hr_sensor_name, "address": p.hr_sensor_address},
        "complete": bool(p.birth_year and p.resting_hr),
        "capacity_row": p.capacity_row,
        "capacity_run": p.capacity_run,
        "level_row": fitness.level("pm5", p.capacity_row),
        "level_run": fitness.level("myrun", p.capacity_run),
        # Ohne Test aus dem anderen Gerät geschätzt, sonst null
        "estimated_row": guess["pm5"],
        "estimated_run": guess["myrun"],
        "estimated_level_row": fitness.level("pm5", guess["pm5"]),
        "estimated_level_run": fitness.level("myrun", guess["myrun"]),
    }


class ProfileIn(BaseModel):
    birth_year: int | None = Field(default=None, ge=1920, le=2020)
    resting_hr: int | None = Field(default=None, ge=30, le=110)
    max_hr: int | None = Field(default=None, ge=120, le=230)
    weight_kg: float | None = Field(default=None, ge=30, le=250)
    sex: Literal["m", "w"] | None = None
    max_speed_kmh: float = Field(default=16.0, ge=4, le=20)  # MyRun kann höchstens 20 km/h


@router.get("/profile")
async def read_profile(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return profile_out(await get_profile(db, user))


@router.put("/profile")
async def write_profile(req: ProfileIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    p = await get_profile(db, user)
    p.birth_year, p.resting_hr, p.max_hr = req.birth_year, req.resting_hr, req.max_hr
    p.weight_kg, p.sex, p.max_speed_kmh = req.weight_kg, req.sex, req.max_speed_kmh
    await db.flush()
    return profile_out(p)


# ───────────────────────────── Einheiten ─────────────────────────────


class SessionIn(BaseModel):
    kind: Kind
    workout_id: str = Field(max_length=64)
    title: str = Field(max_length=200)
    started_at: datetime
    duration_s: int = Field(ge=0, le=6 * 3600)
    distance_m: int = Field(ge=0, le=200_000)
    avg_hr: int | None = Field(default=None, ge=30, le=230)
    max_hr: int | None = Field(default=None, ge=30, le=240)
    calories: int = Field(default=0, ge=0)
    avg_pace_s_per_500m: float | None = None
    avg_watts: float | None = None
    avg_speed_kmh: float | None = None
    avg_incline_pct: float | None = None
    ghost_gap_m: int | None = None
    level_adjust_pct: int = Field(default=0, ge=-50, le=50)
    category: str | None = Field(default=None, max_length=16)
    plan_session_id: uuid.UUID | None = None
    part: int | None = Field(default=None, ge=0, le=5)
    # Einschätzungstest: Mittelwerte nur über die 5 Testminuten (ohne Einrollen)
    is_assessment: bool = False
    test_avg_hr: float | None = None
    test_avg_watts: float | None = None
    test_avg_speed_kmh: float | None = None
    test_avg_incline_pct: float | None = None
    analysis: dict | None = None
    series: dict | None = None

    @model_validator(mode="after")
    def _limit_series(self):
        # Kurven: höchstens ~6 h bei 5 s Abstand, sonst verwerfen
        if self.series and any(isinstance(v, list) and len(v) > 4500 for v in self.series.values()):
            self.series = None
        return self


def session_out(s: TrainingSession, with_series: bool = False) -> dict:
    return {
        "id": str(s.id),
        "kind": s.kind,
        "workout_id": s.workout_id,
        "title": s.title,
        "started_at": s.started_at.isoformat(),
        "duration_s": s.duration_s,
        "distance_m": s.distance_m,
        "avg_hr": s.avg_hr,
        "max_hr": s.max_hr,
        "calories": s.calories,
        "avg_pace_s_per_500m": s.avg_pace_s_per_500m,
        "avg_watts": s.avg_watts,
        "avg_speed_kmh": s.avg_speed_kmh,
        "avg_incline_pct": s.avg_incline_pct,
        "ghost_gap_m": s.ghost_gap_m,
        "level_adjust_pct": s.level_adjust_pct,
        "feedback": s.feedback,
        "category": s.category,
        "plan_session_id": str(s.plan_session_id) if s.plan_session_id else None,
        "part": s.part,
        "is_assessment": s.is_assessment,
        "analysis": s.analysis,
        **({"series": s.series} if with_series else {}),
    }


@router.get("/sessions")
async def list_sessions(limit: int = 300, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(
        select(TrainingSession)
        .where(TrainingSession.user_id == user.id)
        .order_by(TrainingSession.started_at.desc())
        .limit(min(1000, max(1, limit)))
    )
    return [session_out(s) for s in rows]


@router.get("/sessions/{session_id}")
async def get_session(session_id: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    s = await db.get(TrainingSession, session_id)
    if not s or s.user_id != user.id:
        raise HTTPException(status_code=404, detail="Einheit nicht gefunden")
    return session_out(s, with_series=True)


@router.delete("/sessions/{session_id}")
async def delete_session(session_id: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Einheit löschen (z. B. Fehlstart). Plan und Fitnesslevel werden so gestellt, als hätte es sie nie gegeben."""
    s = await db.get(TrainingSession, session_id)
    if not s or s.user_id != user.id:
        raise HTTPException(status_code=404, detail="Einheit nicht gefunden")
    profile = await get_profile(db, user)
    plan = await active_plan(db, user)
    notes: list[str] = []

    if s.plan_session_id:
        ps = await db.get(PlanSession, s.plan_session_id)
        if ps and ps.parts_done > (s.part or 0):
            ps.parts_done = s.part or 0
            ps.completed_at = None
            owner = await db.get(Plan, ps.plan_id)
            # Schon ausgewertete Wochen bleiben ausgewertet: dort gilt die Einheit dann als ausgelassen
            ps.status = "skipped" if owner and ps.week < owner.evaluated_weeks else "planned"
            notes.append("Die Einheit ist im Plan wieder offen." if ps.status == "planned" else "Die Einheit gilt im Plan als ausgelassen.")

    if s.is_assessment:
        await db.execute(delete(Assessment).where(Assessment.session_id == s.id))
        attr = "capacity_row" if s.kind == "pm5" else "capacity_run"
        previous = await db.scalar(
            select(Assessment).where(Assessment.user_id == user.id, Assessment.kind == s.kind, Assessment.session_id != s.id)
            .order_by(Assessment.created_at.desc()).limit(1)
        )
        setattr(profile, attr, previous.capacity if previous else None)
        name = planner.KIND_LABEL[s.kind]
        notes.append(f"Fitness {name} wieder auf dem vorherigen Test." if previous else f"Für {name} gibt es jetzt keinen Test mehr.")
        if plan:
            planner.log_entry(plan, f"Test {name} gelöscht.", "test")

    await db.delete(s)
    await db.flush()
    if plan and notes:
        await regenerate(db, plan, profile, planner.current_week(plan.start_date))
    return {"ok": True, "notes": notes}


@router.get("/fitness-score")
async def fitness_score(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    profile = await get_profile(db, user)
    resting, max_hr = hr_params(profile)
    since = datetime.now(timezone.utc) - timedelta(days=400)
    rows = list(
        await db.scalars(
            select(TrainingSession)
            .where(TrainingSession.user_id == user.id, TrainingSession.started_at >= since)
            .order_by(TrainingSession.started_at)
        )
    )
    return fitness.score(rows, resting, max_hr, date.today())


async def active_plan(db: AsyncSession, user: User) -> Plan | None:
    return await db.scalar(
        select(Plan).where(Plan.user_id == user.id, Plan.status == "active").order_by(Plan.created_at.desc())
    )


@router.post("/sessions")
async def create_session(req: SessionIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    profile = await get_profile(db, user)
    data = req.model_dump(exclude={"test_avg_hr", "test_avg_watts", "test_avg_speed_kmh", "test_avg_incline_pct"})
    session = TrainingSession(user_id=user.id, **data)

    # Gehört die Einheit zu einem Plan des Nutzers?
    ps: PlanSession | None = None
    plan: Plan | None = None
    if req.plan_session_id:
        ps = await db.get(PlanSession, req.plan_session_id)
        plan = await db.get(Plan, ps.plan_id) if ps else None
        if not ps or not plan or plan.user_id != user.id:
            session.plan_session_id, ps, plan = None, None, None
        else:
            session.category = ps.category
    db.add(session)
    await db.flush()

    result: dict = {"session": session_out(session), "assessment": None, "plan_notes": [], "next_part": None}

    if req.is_assessment:
        result["assessment"] = await _store_assessment(db, user, profile, session, req)

    if ps and plan and plan.status == "active":
        part = req.part or 0
        ps.parts_done = max(ps.parts_done, part + 1)
        if ps.parts_done >= len(ps.parts):
            ps.status, ps.completed_at = "done", datetime.now(timezone.utc)
        else:
            result["next_part"] = {"plan_session_id": str(ps.id), "part": ps.parts_done, "kind": ps.parts[ps.parts_done]["kind"]}
        note = planner.adjust_after_session(plan, req.level_adjust_pct)
        if note:
            result["plan_notes"].append(note)
            await regenerate(db, plan, profile, planner.current_week(plan.start_date))
    return result


async def _store_assessment(db: AsyncSession, user: User, profile: Profile, session: TrainingSession, req: SessionIn) -> dict:
    if not req.test_avg_hr:
        raise HTTPException(status_code=422, detail="Für den Test wird ein Puls benötigt.")
    if req.kind == "pm5":
        work = req.test_avg_watts or 0
    else:
        work = fitness.flat_speed(req.test_avg_speed_kmh or 0, req.test_avg_incline_pct)
    if work <= 0:
        raise HTTPException(status_code=422, detail="Der Test enthält keine Leistungswerte.")
    resting, max_hr = hr_params(profile)
    cap, hrr = fitness.capacity(req.kind, work, req.test_avg_hr, resting, max_hr)
    attr = "capacity_row" if req.kind == "pm5" else "capacity_run"
    previous = fitness.level(req.kind, getattr(profile, attr))
    setattr(profile, attr, round(cap, 2))
    lvl = fitness.level(req.kind, cap)
    db.add(
        Assessment(
            user_id=user.id, session_id=session.id, kind=req.kind, avg_hr=round(req.test_avg_hr),
            work=round(work, 2), hrr=round(hrr, 3), capacity=round(cap, 2), level=lvl,
        )
    )
    plan = await active_plan(db, user)
    if plan:
        ramp = (plan.goal or {}).get("ramp")
        if ramp and ramp["kind"] == req.kind and ramp["estimated"] and lvl >= planner.RAMP_LEVEL:
            # Der Einstieg galt nur, weil der Test fehlte
            plan.goal = {k: v for k, v in plan.goal.items() if k != "ramp"}
            planner.log_entry(plan, f"{planner.KIND_LABEL[req.kind]} ist fit genug – der sanfte Einstieg entfällt.", "test")
        planner.log_entry(plan, f"Neuer Test {planner.KIND_LABEL[req.kind]}: Level {str(lvl).replace('.', ',')}.", "test")
        await regenerate(db, plan, profile, planner.current_week(plan.start_date))
    return {
        "kind": req.kind,
        "level": lvl,
        "previous_level": previous,
        "capacity": round(cap, 1),
        "hrr_pct": round(hrr * 100),
        "avg_hr": round(req.test_avg_hr),
        "work": round(work, 1),
    }


class FeedbackIn(BaseModel):
    feedback: Literal[-1, 0, 1]


@router.patch("/sessions/{session_id}/feedback")
async def session_feedback(
    session_id: uuid.UUID, req: FeedbackIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    s = await db.get(TrainingSession, session_id)
    if not s or s.user_id != user.id:
        raise HTTPException(status_code=404, detail="Einheit nicht gefunden")
    first = s.feedback is None
    s.feedback = req.feedback
    note = None
    if first and s.plan_session_id:
        ps = await db.get(PlanSession, s.plan_session_id)
        plan = await db.get(Plan, ps.plan_id) if ps else None
        if plan and plan.status == "active" and plan.user_id == user.id:
            note = planner.adjust_for_feedback(plan, req.feedback)
            if note:
                await regenerate(db, plan, await get_profile(db, user), planner.current_week(plan.start_date))
    return {"session": session_out(s), "plan_note": note}


@router.get("/assessments")
async def list_assessments(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(
        select(Assessment).where(Assessment.user_id == user.id).order_by(Assessment.created_at.desc()).limit(100)
    )
    return [
        {"id": str(a.id), "kind": a.kind, "level": a.level, "avg_hr": a.avg_hr, "work": a.work,
         "hrr_pct": round(a.hrr * 100), "created_at": a.created_at.isoformat()}
        for a in rows
    ]


# ───────────────────────────── Pläne ─────────────────────────────


class GoalIn(BaseModel):
    type: Literal["distance_time", "duration", "level", "weight_loss", "endurance", "strength"]
    kind: Kind | None = None  # fehlt bei Plänen mit beiden Geräten
    distance_m: int | None = Field(default=None, ge=100, le=100_000)
    time_s: int | None = Field(default=None, ge=60, le=8 * 3600)
    minutes: int | None = Field(default=None, ge=10, le=240)
    level: float | None = Field(default=None, ge=1, le=10)
    label: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def check(self):
        if self.type == "distance_time" and not (self.distance_m and self.time_s):
            raise ValueError("Strecke und Zielzeit angeben")
        if self.type == "duration" and not self.minutes:
            raise ValueError("Dauer angeben")
        if self.type == "level" and not self.level:
            raise ValueError("Ziel-Level angeben")
        return self


class PlanIn(BaseModel):
    plan_type: Literal["row", "run", "combo", "daymix"]
    goal: GoalIn
    target_date: date
    days_per_week: int = Field(ge=2, le=4)
    strength: bool = False  # Kraftblock nach der Einheit
    stretch: bool = False  # Dehnen am Ende


@router.post("/plans")
async def create_plan(req: PlanIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    profile = await get_profile(db, user)
    start = planner.today()
    if req.target_date < start + timedelta(days=13):
        raise HTTPException(status_code=422, detail="Das Zieldatum sollte mindestens zwei Wochen entfernt sein.")
    if req.target_date > start + timedelta(days=366):
        raise HTTPException(status_code=422, detail="Das Zieldatum darf höchstens ein Jahr entfernt sein.")
    kinds = planner.plan_kinds(req.plan_type)
    if len(kinds) > 1:
        if req.goal.type not in planner.NEUTRAL_GOALS:
            raise HTTPException(
                status_code=422,
                detail="Mit beiden Geräten gibt es Ausdauer, Kraft & Ausdauer oder Abnehmen. Für Strecken und Zeiten wähle Rudern oder Laufen.",
            )
    elif req.goal.kind != kinds[0] or req.goal.type in ("endurance", "strength"):
        raise HTTPException(status_code=422, detail="Das Ziel passt nicht zum Planungstyp.")
    if not (profile.capacity_row or profile.capacity_run):
        raise HTTPException(status_code=422, detail="Bitte zuerst einen Einschätzungstest machen, Rudern oder Laufen.")
    goal = req.goal.model_dump(exclude_none=True)
    if req.strength or req.stretch:
        goal["extras"] = {"strength": req.strength, "stretch": req.stretch}
    if len(kinds) > 1:
        goal.pop("kind", None)
        caps, _ = planner.caps_with_estimate(profile)
        goal["start_levels"] = {k: fitness.level(k, caps[k]) for k in kinds}
        ramp = planner.starting_ramp(req.plan_type, profile)
        if ramp:
            goal["ramp"] = ramp

    old = await active_plan(db, user)
    if old:
        old.status = "cancelled"

    plan = Plan(
        user_id=user.id, plan_type=req.plan_type, goal=goal,
        start_date=start, target_date=req.target_date, days_per_week=req.days_per_week,
        status="active", intensity=1.0, volume=1.0, evaluated_weeks=0, log=[],
    )
    db.add(plan)
    await db.flush()
    planner.log_entry(plan, "Plan erstellt.", "info")
    if goal.get("ramp"):
        weak = goal["ramp"]["kind"]
        planner.log_entry(plan, f"Sanfter Einstieg: {planner.KIND_LABEL[weak]} beginnt mit einem Viertel der Zeit und wächst bis Woche 7 auf die Hälfte.", "info")
    await regenerate(db, plan, profile, 0)
    return await plan_out(db, plan, profile)


async def regenerate(db: AsyncSession, plan: Plan, profile: Profile, from_week: int) -> None:
    """Offene Einheiten ab ``from_week`` neu berechnen; Erledigtes bleibt."""
    existing = list(await db.scalars(select(PlanSession).where(PlanSession.plan_id == plan.id)))
    keep = {(ps.week, ps.order) for ps in existing if ps.status != "planned" or ps.parts_done > 0 or ps.week < from_week}
    await db.execute(
        delete(PlanSession).where(
            PlanSession.plan_id == plan.id,
            PlanSession.status == "planned",
            PlanSession.parts_done == 0,
            PlanSession.week >= from_week,
        )
    )
    for item in planner.generate(plan, profile, from_week):
        if (item["week"], item["order"]) in keep:
            continue
        db.add(PlanSession(plan_id=plan.id, **item))
    await db.flush()


async def sync_plan(db: AsyncSession, plan: Plan, profile: Profile, user: User) -> None:
    """Abgelaufene Wochen auswerten und den Rest des Plans anpassen (wird beim Abruf erledigt)."""
    now_week = planner.current_week(plan.start_date)
    n_weeks = planner.plan_weeks(plan.start_date, plan.target_date)
    if plan.evaluated_weeks >= min(now_week, n_weeks):
        return
    resting, max_hr = hr_params(profile)
    changed = False
    for week in range(plan.evaluated_weeks, min(now_week, n_weeks)):
        week_ps = list(await db.scalars(select(PlanSession).where(PlanSession.plan_id == plan.id, PlanSession.week == week)))
        begin = datetime.combine(plan.start_date + timedelta(days=7 * week), datetime.min.time(), tzinfo=timezone.utc)
        week_sessions = list(
            await db.scalars(
                select(TrainingSession).where(
                    TrainingSession.user_id == user.id,
                    TrainingSession.started_at >= begin,
                    TrainingSession.started_at < begin + timedelta(days=7),
                )
            )
        )
        planner.evaluate_week(plan, profile, week, week_ps, week_sessions, resting, max_hr)
        plan.evaluated_weeks = week + 1
        changed = True
    if now_week >= n_weeks:
        plan.status = "done"
        planner.log_entry(plan, "Plan abgeschlossen.", "info")
    elif changed:
        await regenerate(db, plan, profile, now_week)
    await db.flush()


def goal_status(plan: Plan, profile: Profile) -> dict:
    goal = plan.goal or {}
    kind = goal.get("kind")
    caps, _ = planner.caps_with_estimate(profile)
    if goal.get("start_levels"):
        return {"kind": None, "level": None, "levels": [
            {"kind": k, "start": v, "now": fitness.level(k, caps[k])} for k, v in goal["start_levels"].items()
        ]}
    cap = caps.get(kind)
    out: dict = {"kind": kind, "level": fitness.level(kind, cap) if kind else None}
    if not cap:
        return out
    if goal.get("type") == "distance_time":
        out["predicted_s"] = round(fitness.predict_time(kind, cap, goal["distance_m"]))
        out["goal_s"] = goal["time_s"]
        out["needed_level"] = fitness.level(kind, fitness.capacity_needed(kind, goal["distance_m"], goal["time_s"]))
    elif goal.get("type") == "level":
        out["needed_level"] = goal["level"]
    return out


async def plan_out(db: AsyncSession, plan: Plan, profile: Profile) -> dict:
    rows = list(
        await db.scalars(
            select(PlanSession).where(PlanSession.plan_id == plan.id).order_by(PlanSession.week, PlanSession.order)
        )
    )
    now_week = planner.current_week(plan.start_date)
    n_weeks = planner.plan_weeks(plan.start_date, plan.target_date)
    nxt = next((ps for ps in rows if ps.status == "planned" and ps.week == now_week), None)
    if nxt is None:
        nxt = next((ps for ps in rows if ps.status == "planned" and ps.week > now_week), None)

    # Kalorien seit Planbeginn und in der aktuellen Planwoche
    begin = datetime.combine(plan.start_date, datetime.min.time(), tzinfo=timezone.utc)
    week_begin = begin + timedelta(days=7 * min(now_week, n_weeks - 1))
    sessions = list(
        await db.scalars(
            select(TrainingSession).where(TrainingSession.user_id == plan.user_id, TrainingSession.started_at >= begin)
        )
    )
    status = goal_status(plan, profile)
    status["kcal_total"] = sum(s.calories or 0 for s in sessions)
    status["kcal_week"] = sum(s.calories or 0 for s in sessions if s.started_at >= week_begin)
    if planner.is_weight_loss(plan.goal):
        resting, max_hr = hr_params(profile)
        status["hr_ceiling"] = fitness.hr_ceiling(resting, max_hr, planner.WEIGHT_LOSS_HRR)
        hrs = [s.avg_hr for s in sessions if s.avg_hr and s.started_at >= week_begin]
        status["avg_hr_week"] = round(sum(hrs) / len(hrs)) if hrs else None
    return {
        "id": str(plan.id),
        "plan_type": plan.plan_type,
        "goal": plan.goal,
        "start_date": plan.start_date.isoformat(),
        "target_date": plan.target_date.isoformat(),
        "days_per_week": plan.days_per_week,
        "status": plan.status,
        "intensity": plan.intensity,
        "volume": plan.volume,
        "weeks": n_weeks,
        "current_week": min(now_week, n_weeks - 1),
        "log": list(reversed(plan.log or [])),
        "goal_status": status,
        "next_session_id": str(nxt.id) if nxt else None,
        "sessions": [plan_session_out(ps) for ps in rows],
    }


def plan_session_out(ps: PlanSession) -> dict:
    return {
        "id": str(ps.id),
        "week": ps.week,
        "order": ps.order,
        "category": ps.category,
        "title": ps.title,
        "parts": ps.parts,
        "status": ps.status,
        "parts_done": ps.parts_done,
        "completed_at": ps.completed_at.isoformat() if ps.completed_at else None,
    }


@router.get("/plans/active")
async def get_active_plan(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    plan = await active_plan(db, user)
    if not plan:
        return None
    profile = await get_profile(db, user)
    await sync_plan(db, plan, profile, user)
    return await plan_out(db, plan, profile)


@router.delete("/plans/{plan_id}")
async def cancel_plan(plan_id: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    plan = await db.get(Plan, plan_id)
    if not plan or plan.user_id != user.id:
        raise HTTPException(status_code=404, detail="Plan nicht gefunden")
    plan.status = "cancelled"
    planner.log_entry(plan, "Plan beendet.", "info")
    return {"ok": True}


@router.get("/plan-sessions/{ps_id}")
async def get_plan_session(ps_id: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    ps = await db.get(PlanSession, ps_id)
    plan = await db.get(Plan, ps.plan_id) if ps else None
    if not ps or not plan or plan.user_id != user.id:
        raise HTTPException(status_code=404, detail="Einheit nicht gefunden")
    return {**plan_session_out(ps), "plan_id": str(plan.id), "plan_type": plan.plan_type}


@router.get("/plans")
async def list_plans(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Frühere Pläne (beendet oder abgeschlossen) mit kurzer Bilanz."""
    plans = list(
        await db.scalars(
            select(Plan).where(Plan.user_id == user.id, Plan.status != "active").order_by(Plan.created_at.desc())
        )
    )
    out = []
    for p in plans:
        rows = list(await db.scalars(select(PlanSession).where(PlanSession.plan_id == p.id)))
        out.append(
            {
                "id": str(p.id),
                "plan_type": p.plan_type,
                "goal": p.goal,
                "start_date": p.start_date.isoformat(),
                "target_date": p.target_date.isoformat(),
                "days_per_week": p.days_per_week,
                "status": p.status,
                "sessions_total": len(rows),
                "sessions_done": sum(1 for r in rows if r.status == "done"),
                "can_resume": p.status == "cancelled" and p.target_date >= planner.today() + timedelta(days=7),
            }
        )
    return out


@router.post("/plans/{plan_id}/resume")
async def resume_plan(plan_id: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Beendeten Plan wieder aufnehmen. Verpasste Wochen werden nicht nachträglich bewertet."""
    plan = await db.get(Plan, plan_id)
    if not plan or plan.user_id != user.id:
        raise HTTPException(status_code=404, detail="Plan nicht gefunden")
    if plan.status != "cancelled" or plan.target_date < planner.today() + timedelta(days=7):
        raise HTTPException(status_code=422, detail="Dieser Plan lässt sich nicht mehr fortsetzen.")
    old = await active_plan(db, user)
    if old:
        old.status = "cancelled"
    profile = await get_profile(db, user)
    now_week = planner.current_week(plan.start_date)
    rows = list(await db.scalars(select(PlanSession).where(PlanSession.plan_id == plan.id, PlanSession.week < now_week)))
    for r in rows:
        if r.status == "planned":
            r.status = "skipped"
    plan.status = "active"
    plan.evaluated_weeks = max(plan.evaluated_weeks, now_week)
    planner.log_entry(plan, "Plan fortgesetzt.", "info")
    await db.flush()
    await regenerate(db, plan, profile, now_week)
    return await plan_out(db, plan, profile)
