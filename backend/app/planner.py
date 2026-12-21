"""Dynamischer Trainingsplan.

Aufbau einer Woche (je nach Trainingstagen):
    2 Tage: Intervall, lange Einheit
    3 Tage: ruhiger Ausgleich, Intervall, lange Einheit
    4 Tage: ruhiger Ausgleich, Intervall, ruhiger Ausgleich, lange Einheit

Beim Laufen wechselt die harte Einheit zwischen Intervallen, Tempolauf (Wettkampfziele) und
Hügelintervallen; lange Läufe sind wellig (1–3 % Steigung). Für Halbmarathon und Marathon
wachsen die langen Läufe bis auf etwa drei Viertel der Wettkampfzeit (höchstens 2:45 h).

Abnehmen: keine langen Läufe, keine harten Intervalle. Alle Einheiten im ruhigen Pulsbereich
(höchstens ca. 70 % der Herzfrequenzreserve), dafür regelmäßig und mit Steigung statt Tempo.

Kombi und Tages-Mix haben geräteneutrale Ziele: Ausdauer, Kraft & Ausdauer (Kraftintervalle: Rudern mit
niedriger Schlagzahl, Laufen bergauf) oder Abnehmen. Wettkampfziele gibt es nur mit einem Gerät.

Sanfter Einstieg (``goal["ramp"]``): Ist ein Gerät noch ungewohnt (Level < 3 oder ohne Test), bekommt es
erst ca. 25 % der Zeit, dann 35 %, 45 % und ab Woche 7 die Hälfte. Beim Laufen zuerst Traben und Gehen im
Wechsel. Harte Abschnitte auf diesem Gerät gibt es erst nach dem Einstieg.

Steigerung: +6 % Umfang pro Woche (höchstens +45 %), jede 4. Woche Entlastung (−20 %),
die letzte Woche vor dem Ziel wird leichter, die letzte Einheit ist der Zieltest.

Anpassung:
- nach jeder Einheit: Stufe im Training (leichter/härter) und Rückmeldung ändern die Intensität
- nach jeder Woche: Fitness aus den ruhigen Einheiten neu schätzen, Umfang nach Trainingstreue;
  bei Abnehm-Plänen zusätzlich: war der Puls zu hoch, wird das Tempo gesenkt
Alle Änderungen sind begrenzt, damit nichts sprunghaft schwerer wird.
"""

from __future__ import annotations

import math
import statistics
from datetime import date, datetime, timezone
from typing import Any

from app import fitness

TITLES = {
    "easy": "Ruhiger Ausgleich",
    "long": "Lange Einheit",
    "interval": "Intervalle",
    "hill": "Hügelintervalle",
    "tempo": "Tempo",
    "goal": "Zieltest",
    "calm": "Ruhige Ausdauer",
    "calm_long": "Längere ruhige Einheit",
    "incline": "Steigungslauf",
    "power": "Kraftintervalle",
    "walkrun": "Traben und Gehen",
}
TITLES_ROW = {"incline": "Schlagzahl-Wechsel"}
KIND_LABEL = {"pm5": "Rudern", "myrun": "Laufen"}
INTENSITY_TAG = {
    "easy": "locker", "long": "mittel", "interval": "hart", "hill": "hart", "tempo": "hart", "goal": "hart",
    "calm": "locker", "calm_long": "locker", "incline": "locker", "power": "hart", "walkrun": "locker",
}
WEEK_LAYOUT = {
    2: ["interval", "long"],
    3: ["easy", "interval", "long"],
    4: ["easy", "interval", "easy", "long"],
}
WEIGHT_LOSS_LAYOUT = {
    2: ["calm", "incline"],
    3: ["calm", "incline", "calm_long"],
    4: ["calm", "incline", "calm", "calm_long"],
}
STRENGTH_LAYOUT = {
    2: ["power", "long"],
    3: ["easy", "power", "long"],
    4: ["power", "easy", "power", "long"],
}
NEUTRAL_GOALS = ("endurance", "strength", "weight_loss")  # Ziele für Pläne mit beiden Geräten
RAMP_SHARE = (0.25, 0.25, 0.35, 0.35, 0.45, 0.45)  # Anteil des ungewohnten Geräts je Woche, danach die Hälfte
RAMP_LEVEL = 3.0  # darunter gilt ein Gerät als ungewohnt
WEIGHT_LOSS_HRR = 0.70  # Puls-Obergrenze für Abnehm-Pläne (Anteil der Herzfrequenzreserve)
RACE_MIN_M = 5000  # ab dieser Laufstrecke gibt es Tempoläufe im Wechsel mit Intervallen

INTENSITY_RANGE = (0.80, 1.15)
VOLUME_RANGE = (0.70, 1.25)


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def today() -> date:
    return datetime.now(timezone.utc).date()


def plan_weeks(start: date, target: date) -> int:
    return int(clamp(math.ceil(((target - start).days + 1) / 7), 2, 52))


def current_week(start: date, on: date | None = None) -> int:
    return max(0, ((on or today()) - start).days // 7)


def fmt_pace(sec: float) -> str:
    sec = round(sec)
    h, rest = divmod(sec, 3600)
    return f"{h}:{rest // 60:02d}:{rest % 60:02d}" if h else f"{sec // 60}:{sec % 60:02d}"


def fmt_speed(v: float) -> str:
    return f"{v:.1f}".replace(".", ",")


def is_weight_loss(goal: dict | None) -> bool:
    return bool(goal) and goal.get("type") == "weight_loss"


def plan_kinds(plan_type: str) -> list[str]:
    return {"row": ["pm5"], "run": ["myrun"]}.get(plan_type, ["pm5", "myrun"])


def is_run_race(goal: dict | None) -> bool:
    return bool(goal) and goal.get("type") == "distance_time" and goal.get("kind") == "myrun" and goal.get("distance_m", 0) >= RACE_MIN_M


def hr_params(profile) -> tuple[int, int]:
    return profile.resting_hr or 65, profile.max_hr or fitness.estimated_max_hr(profile.birth_year)


# ───────────────────────────── Abschnitte ─────────────────────────────


def _step(kind: str, label: str, minutes: float, cap: float, zone: str, intensity: float, incline: float | None = None) -> dict:
    if kind == "pm5":
        target = fitness.row_target(cap, zone, intensity)
    else:
        target = fitness.run_target(cap, zone, intensity, fitness.RUN_INCLINE if incline is None else incline)
    target.pop("watts", None)
    return {"label": label, "duration_s": int(round(minutes * 60)), **target}


def _goal_step(kind: str, goal: dict) -> dict:
    dist, time_s = goal["distance_m"], goal["time_s"]
    label = goal.get("label") or f"Ziel: {fmt_distance(dist)}"
    if kind == "pm5":
        return {"label": label, "duration_s": int(time_s), "pace_s_per_500m": round(time_s / (dist / 500), 1), "spm": 26}
    speed = min(fitness.MAX_SPEED, dist / time_s * 3.6)
    return {"label": label, "duration_s": int(time_s), "speed_kmh": round(speed, 1), "incline_pct": 1.0}


def fmt_distance(m: float) -> str:
    if abs(m - 21097.5) < 60:
        return "Halbmarathon"
    if abs(m - 42195) < 100:
        return "Marathon"
    return f"{m / 1000:g} km".replace(".", ",") if m >= 1000 else f"{int(m)} m"


def _describe(kind: str, steps: list[dict], main_idx: int) -> str:
    s = steps[main_idx]
    if kind == "pm5":
        return f"{fmt_pace(s['pace_s_per_500m'])} /500 m bei {s['spm']} SPM"
    return f"{fmt_speed(s['speed_kmh'])} km/h, {fmt_speed(s.get('incline_pct', 0))} % Steigung"


def _rolling(kind: str, minutes: float, cap: float, zone: str, intensity: float) -> list[dict]:
    """Welliger Dauerlauf: 5-Minuten-Blöcke abwechselnd 1 % und 3 % Steigung, gleiche Belastung."""
    blocks, left, i = [], minutes, 0
    while left > 0.5:
        m = min(5.0, left)
        up = i % 2 == 1
        blocks.append(_step(kind, "Anstieg" if up else "Flach", m, cap, zone, intensity, 3.0 if up else 1.0))
        left -= m
        i += 1
    return blocks


def build_part(
    kind: str,
    category: str,
    cap: float,
    lvl: float,
    minutes: float,
    intensity: float,
    reps: int,
    goal: dict | None = None,
    hr_max: int | None = None,
) -> dict:
    """Erzeugt einen Teil (ein Gerät) einer Einheit mit Abschnitten und Zielwerten."""
    warm = "Einrudern" if kind == "pm5" else "Einlaufen"
    cool = "Ausrudern" if kind == "pm5" else "Auslaufen"
    steps: list[dict]
    if category == "hill" and kind == "pm5":
        category = "interval"  # Hügel gibt es nur auf dem Laufband

    if category == "walkrun":
        # Laufeinstieg: ``reps`` 1 = 1 min traben / 2 min gehen, 2 = 2 min traben / 1 min gehen
        jog, walk = (1, 2) if reps == 1 else (2, 1)
        rounds = max(3, round((minutes - 4) / 3))
        trot = _step(kind, "Traben", jog, cap, "easy", intensity)
        trot["speed_kmh"] = round(clamp(trot["speed_kmh"], 6.0, 9.0), 1)
        go = {"speed_kmh": 5.0, "incline_pct": 1.0}
        steps = [{"label": "Gehen", "duration_s": 120, **go}]
        for i in range(rounds):
            steps.append({**trot, "label": f"Traben {i + 1}/{rounds}"})
            if i < rounds - 1:
                steps.append({"label": "Gehen", "duration_s": walk * 60, **go})
        steps.append({"label": "Gehen", "duration_s": 120, **go})
        subtitle = f"{rounds} × {jog} min traben bei {fmt_speed(trot['speed_kmh'])} km/h, dazwischen {walk} min gehen"
    elif category == "power" and kind == "pm5":
        work = 2 if lvl < 4 else 3
        steps = [_step(kind, warm, 6, cap, "warmup", intensity)]
        for i in range(reps):
            s = _step(kind, f"Kraft {i + 1}/{reps}", work, cap, "tempo", intensity)
            s["spm"] = 18  # wenig Schläge, dafür kräftig
            steps.append(s)
            if i < reps - 1:
                steps.append(_step(kind, f"Locker {i + 1}/{reps - 1}", 2, cap, "recovery", intensity))
        steps.append(_step(kind, cool, 4, cap, "recovery", intensity))
        subtitle = f"{reps} × {work} min kräftig ziehen: {_describe(kind, steps, 1)}"
    elif category == "interval":
        work = 2 if lvl < 4 else 3 if lvl < 7 else 4
        rest = work if lvl < 4 else max(1, work // 2 + 1)
        steps = [_step(kind, warm, 6, cap, "warmup", intensity)]
        for i in range(reps):
            steps.append(_step(kind, f"Belastung {i + 1}/{reps}", work, cap, "interval", intensity))
            if i < reps - 1:
                steps.append(_step(kind, f"Pause {i + 1}/{reps - 1}", rest, cap, "recovery", intensity))
        steps.append(_step(kind, cool, 4, cap, "recovery", intensity))
        subtitle = f"{reps} × {work} min hart: {_describe(kind, steps, 1)}"
    elif category in ("hill", "power"):
        work = 2 if lvl < 5 else 3
        grade = 4.0 if lvl < 4 else 5.0 if lvl < 7 else 6.0
        steps = [_step(kind, warm, 6, cap, "warmup", intensity)]
        for i in range(reps):
            steps.append(_step(kind, f"Anstieg {i + 1}/{reps}", work, cap, "interval", intensity * 0.96, grade))
            if i < reps - 1:
                steps.append(_step(kind, f"Locker {i + 1}/{reps - 1}", 2, cap, "recovery", intensity, 0.5))
        steps.append(_step(kind, cool, 4, cap, "recovery", intensity))
        subtitle = f"{reps} × {work} min bergauf: {_describe(kind, steps, 1)}"
    elif category == "tempo":
        main = clamp(minutes, 12, 35)
        steps = [
            _step(kind, warm, 8, cap, "warmup", intensity),
            _step(kind, "Tempo", main, cap, "tempo", intensity),
            _step(kind, cool, 6, cap, "recovery", intensity),
        ]
        subtitle = f"{round(main)} min zügig: {_describe(kind, steps, 1)}"
    elif category == "goal" and goal and goal.get("type") == "distance_time":
        steps = [
            _step(kind, warm, 6, cap, "warmup", intensity),
            _goal_step(kind, goal),
            _step(kind, cool, 5, cap, "recovery", intensity),
        ]
        subtitle = f"{fmt_distance(goal['distance_m'])} in {fmt_pace(goal['time_s'])} – dein Ziel"
    elif category == "incline":
        # Abnehmen: ruhiges Tempo, Belastung über Steigung (Laufband) bzw. Schlagzahl-Wechsel (Rudern)
        main = max(10.0, minutes - 7)
        steps = [_step(kind, warm, 4, cap, "warmup", intensity, 1.0)]
        left, i = main, 0
        while left > 0.5:
            m = min(4.0 if i % 2 else 3.0, left)
            if kind == "pm5":
                s = _step(kind, "Schlagzahl hoch" if i % 2 else "Ruhig", m, cap, "calm", intensity)
                if i % 2:
                    s["spm"] = 24
            else:
                grade = (4.0 if i % 4 == 1 else 6.0) if i % 2 else 2.0
                s = _step(kind, f"Steigung {fmt_speed(grade)} %" if i % 2 else "Flacher", m, cap, "calm", intensity, grade)
            steps.append(s)
            left -= m
            i += 1
        steps.append(_step(kind, cool, 3, cap, "recovery", intensity, 1.0))
        subtitle = (
            f"{round(main)} min mit Schlagzahl-Wechsel, Puls ruhig" if kind == "pm5"
            else f"{round(main)} min ruhig mit 2–6 % Steigung"
        )
    elif category in ("calm", "calm_long"):
        main = max(10.0, minutes - 6)
        steps = [
            _step(kind, warm, 3, cap, "warmup", intensity),
            _step(kind, "Gleichmäßig ruhig", main, cap, "calm", intensity, 1.5),
            _step(kind, cool, 3, cap, "recovery", intensity),
        ]
        subtitle = f"{round(main)} min ruhig: {_describe(kind, steps, 1)}"
    else:
        zone = "easy" if category == "easy" else "long"
        main = max(5.0, minutes - 5)
        first = _step(kind, warm, 3 if category == "easy" else 4, cap, "warmup", intensity)
        last = _step(kind, cool, 2 if category == "easy" else 3, cap, "recovery", intensity)
        if category == "long" and kind == "myrun" and main >= 20:
            steps = [first, *_rolling(kind, main, cap, zone, intensity), last]
            subtitle = f"{round(main)} min wellig: {fmt_speed(steps[1]['speed_kmh'])} km/h, 1–3 % Steigung"
        else:
            steps = [first, _step(kind, "Gleichmäßig" if category == "easy" else "Ausdauer", main, cap, zone, intensity), last]
            subtitle = f"{round(main)} min gleichmäßig: {_describe(kind, steps, 1)}"

    if hr_max:
        for s in steps:
            s["hr_max"] = hr_max

    title = (TITLES_ROW.get(category) if kind == "pm5" else None) or TITLES[category]
    part: dict[str, Any] = {
        "kind": kind,
        "title": f"{title} · {KIND_LABEL[kind]}",
        "subtitle": subtitle,
        "intensity": INTENSITY_TAG[category],
        "steps": steps,
    }
    if hr_max:
        part["hr_max"] = hr_max
    if kind == "pm5":
        part["damper"] = fitness.damper_for(category)
    return part


# ───────────────────────────── Kraft und Dehnen ─────────────────────────────
# Optionale Blöcke nach der Einheit (``goal["extras"]``): erst Kraft, dann Dehnen.
# Kraft kommt nach dem Gerät, nicht davor: Mit müden Beinen aufs Laufband ist riskant,
# und nach der Einheit sind die Muskeln warm. Die Übungen stehen in frontend/src/data/exercises.ts.

STRENGTH_SETS = (
    (("squat", "reps"), ("pushup", "reps"), ("plank", "hold"), ("glute_bridge", "reps")),
    (("lunge", "reps"), ("crunch", "reps"), ("plank", "hold"), ("glute_bridge", "reps")),
)
STRETCHES = {
    "myrun": ("calf_stretch", "hamstring_stretch", "hip_flexor_stretch"),
    "pm5": ("hamstring_stretch", "hip_flexor_stretch", "childs_pose"),
}
STRETCH_SIDES = {"calf_stretch", "hamstring_stretch", "hip_flexor_stretch"}
BASE_REPS = {"squat": 10, "pushup": 6, "glute_bridge": 12, "lunge": 8, "crunch": 12}
HARD = ("interval", "power", "hill", "tempo", "goal")


def strength_block(lvl: float, week: int, variant: int) -> dict:
    """Kraftblock: 2–3 Runden, Wiederholungen wachsen alle zwei Wochen, Plank-Zeit mit."""
    rounds = 2 if lvl < 5 else 3
    grow = min(6, (week - week // 4) // 2)
    items = []
    for ex, mode in STRENGTH_SETS[variant % 2]:
        if mode == "hold":
            items.append({"id": ex, "hold_s": int(clamp(20 + 2 * lvl + 5 * grow, 20, 60))})
        else:
            reps = BASE_REPS[ex] + round(lvl / 2) + 2 * grow
            items.append({"id": ex, "reps": int(min(reps, 25)), **({"sides": True} if ex == "lunge" else {})})
    work = sum(it.get("hold_s", 0) or it.get("reps", 0) * 3 * (2 if it.get("sides") else 1) for it in items)
    minutes = round(rounds * (work + 20 * len(items)) / 60)
    return {"rounds": rounds, "rest_s": 20, "items": items, "minutes": minutes}


def stretch_block(kinds: list[str]) -> dict:
    ids: list[str] = []
    for kind in kinds:
        for ex in STRETCHES[kind]:
            if ex not in ids:
                ids.append(ex)
    items = [{"id": ex, "hold_s": 30, **({"sides": True} if ex in STRETCH_SIDES else {})} for ex in ids[:4]]
    minutes = round(sum(it["hold_s"] * (2 if it.get("sides") else 1) + 10 for it in items) / 60)
    return {"items": items, "minutes": minutes}


def add_extras(goal: dict, sessions: list[dict], caps: dict[str, float]) -> None:
    """Hängt Kraft- und Dehnblöcke an den letzten Teil der Einheiten (``part["after"]``)."""
    extras = goal.get("extras") or {}
    if not (extras.get("strength") or extras.get("stretch")):
        return
    kinds_all = sorted({p["kind"] for s in sessions for p in s["parts"]})
    lvl = statistics.mean(fitness.level(k, caps[k]) or 3 for k in kinds_all) if kinds_all else 3
    per_week = {}
    for s in sessions:
        per_week.setdefault(s["week"], []).append(s)
    for week, items in per_week.items():
        # Kraft: 2× pro Woche (bei „Kraft & Ausdauer“ jede ruhige Einheit), nicht nach harten Einheiten
        calm = [s for s in items if s["category"] not in HARD] or items[-1:]
        n = len(calm) if goal.get("type") == "strength" else min(2, len(calm))
        strong = calm[:n] if n >= len(calm) else [calm[0], calm[-1]][:n]
        for i, s in enumerate(items):
            after = {}
            if extras.get("strength") and s in strong:
                after["strength"] = strength_block(lvl, week, week * 3 + i)
            if extras.get("stretch"):
                after["stretch"] = stretch_block([p["kind"] for p in s["parts"]])
            if after:
                s["parts"][-1]["after"] = after


# ───────────────────────────── Plan erzeugen ─────────────────────────────


def caps_with_estimate(profile) -> tuple[dict[str, float], set[str]]:
    """Kapazität je Gerät. Fehlt ein Test, vorsichtig schätzen: ein Level unter dem anderen Gerät.

    Gibt (Kapazitäten, geschätzte Geräte) zurück; ganz ohne Test gilt Level 3.
    """
    caps = {"pm5": profile.capacity_row, "myrun": profile.capacity_run}
    missing = {k for k, v in caps.items() if not v}
    for kind in missing:
        other = "myrun" if kind == "pm5" else "pm5"
        lvl = max(1.0, fitness.level(other, caps[other]) - 1) if other not in missing else 3.0
        caps[kind] = fitness.capacity_for_level(kind, lvl)
    return caps, missing


def starting_ramp(plan_type: str, profile) -> dict | None:
    """Braucht ein Gerät einen sanften Einstieg? Laufen geht vor, weil es Sehnen und Gelenke stärker belastet."""
    if len(plan_kinds(plan_type)) < 2:
        return None
    caps, estimated = caps_with_estimate(profile)
    for kind in ("myrun", "pm5"):
        if kind in estimated or fitness.level(kind, caps[kind]) < RAMP_LEVEL:
            return {"kind": kind, "estimated": kind in estimated}
    return None


def ramp_share(goal: dict, week: int) -> float | None:
    """Zeitanteil des ungewohnten Geräts in dieser Woche; None = kein Einstieg (mehr)."""
    return RAMP_SHARE[week] if goal.get("ramp") and week < len(RAMP_SHARE) else None


def _ramp_kinds(plan_type: str, layout: list[str], weak: str, share: float) -> list[list[str]]:
    """Geräte je Einheit während des Einstiegs: das gewohnte zuerst, das ungewohnte nie für harte Einheiten."""
    strong = "pm5" if weak == "myrun" else "myrun"
    if plan_type == "combo":
        return [[strong, weak] for _ in layout]
    n = max(1, round(share * len(layout)))
    order = sorted(range(len(layout)), key=lambda i: ({"easy": 0, "calm": 0, "incline": 1}.get(layout[i], 2), i))
    soft = [i for i in order if layout[i] not in ("interval", "power")][:n]
    return [[weak] if i in soft else [strong] for i in range(len(layout))]


def _progression(week: int, n_weeks: int) -> tuple[float, bool]:
    deload = week % 4 == 3 and week < n_weeks - 1
    effective = week - week // 4
    factor = min(1.45, 1 + 0.06 * effective)
    if deload:
        factor *= 0.8
    if week == n_weeks - 1:
        factor *= 0.85  # Woche vor dem Ziel: frisch werden
    return factor, deload


def _hard_session(goal: dict, week: int) -> str:
    """Welche harte Einheit diese Woche beim Laufen: Intervalle, Tempo oder Hügel."""
    if is_run_race(goal):
        return ("interval", "tempo", "hill")[week % 3]
    return "hill" if week % 2 == 1 else "interval"


def _long_cap(goal: dict) -> float:
    """Längste Einheit in Minuten: normal 90, für lange Wettkämpfe bis 3/4 der Zielzeit (max. 2:45 h)."""
    if is_run_race(goal) and goal["distance_m"] > 15000:
        return clamp(goal["time_s"] * 0.75 / 60, 90, 165)
    return 90.0


def _kinds_for_week(plan_type: str, layout: list[str], week: int, goal_kind: str | None) -> list[list[str]]:
    """Welche Geräte je Einheit (eine Liste pro Einheit; bei Kombi zwei Geräte)."""
    if plan_type == "row":
        return [["pm5"] for _ in layout]
    if plan_type == "run":
        return [["myrun"] for _ in layout]
    if plan_type == "combo":
        out = []
        for i, _ in enumerate(layout):
            first = "pm5" if (week + i) % 2 == 0 else "myrun"
            out.append([first, "myrun" if first == "pm5" else "pm5"])
        return out
    # Tages-Mix: abwechselnd, Intervalle auf dem Zielgerät
    seq = ["pm5", "myrun"] if week % 2 == 0 else ["myrun", "pm5"]
    out, j = [], 0
    for cat in layout:
        if cat == "interval" and goal_kind in ("pm5", "myrun"):
            out.append([goal_kind])
        else:
            out.append([seq[j % 2]])
            j += 1
    return out


def generate(plan, profile, from_week: int = 0) -> list[dict]:
    """Alle Einheiten ab ``from_week`` neu berechnen (bereits erledigte bleiben unberührt)."""
    n_weeks = plan_weeks(plan.start_date, plan.target_date)
    goal = plan.goal or {}
    weight_loss = is_weight_loss(goal)
    neutral = goal.get("type") in ("endurance", "strength")
    layouts = WEIGHT_LOSS_LAYOUT if weight_loss else STRENGTH_LAYOUT if goal.get("type") == "strength" else WEEK_LAYOUT
    layout = layouts[plan.days_per_week]
    caps, _ = caps_with_estimate(profile)
    goal_kind = goal.get("kind")
    resting, max_hr = hr_params(profile)
    hr_max = fitness.hr_ceiling(resting, max_hr, WEIGHT_LOSS_HRR) if weight_loss else None
    long_cap = _long_cap(goal)
    out: list[dict] = []

    for week in range(from_week, n_weeks):
        factor, deload = _progression(week, n_weeks)
        if (weight_loss or neutral) and week == n_weeks - 1:
            factor /= 0.85  # kein Wettkampf, also keine Entlastung vor dem Ende
        weak_share = ramp_share(goal, week)
        weak = goal["ramp"]["kind"] if weak_share else None
        if weak:
            kinds = _ramp_kinds(plan.plan_type, layout, weak, weak_share)
        else:
            kinds = _kinds_for_week(plan.plan_type, layout, week, goal_kind)
        last_week = week == n_weeks - 1
        for order, category in enumerate(layout):
            cat = category
            if last_week and category == "long" and goal.get("type") in ("distance_time", "duration"):
                cat = "goal"
            parts = []
            session_kinds = kinds[order]
            if cat == "goal" and goal_kind in ("pm5", "myrun"):
                session_kinds = [goal_kind]
            for idx, kind in enumerate(session_kinds):
                share = 1.0 / len(session_kinds)
                if weak and len(session_kinds) > 1:
                    share = weak_share if kind == weak else 1 - weak_share
                cap, lvl = caps[kind], fitness.level(kind, caps[kind]) or 3
                c = cat
                if c == "interval" and kind == "myrun":
                    c = _hard_session(goal, week)

                easy_min = min(45, (20 + 1.5 * lvl) * factor * plan.volume)
                long_min = min(long_cap, (25 + 3 * lvl) * factor * plan.volume)
                calm_min = min(45, (25 + 1.5 * lvl) * factor * plan.volume)
                calm_long_min = min(55, (32 + 2 * lvl) * factor * plan.volume)  # bewusst kein langer Lauf
                tempo_min = (12 + 2 * lvl) * factor * plan.volume
                if goal.get("type") == "duration" and goal.get("kind") == kind:
                    # Lange Einheit wächst bis zur vorletzten Woche auf die Zieldauer
                    progress = clamp(week / max(1, n_weeks - 2), 0, 1)
                    long_min = max(long_min, min(goal["minutes"], long_min + (goal["minutes"] - long_min) * progress))
                    if deload or last_week:
                        long_min *= 0.85
                elif is_run_race(goal) and kind == "myrun" and long_cap > 90:
                    # Halbmarathon/Marathon: lange Läufe wachsen bis zur drittletzten Woche auf die Obergrenze
                    progress = clamp(week / max(1, n_weeks - 3), 0, 1)
                    long_min = max(long_min, 60 + (long_cap - 60) * progress)
                    if deload or week >= n_weeks - 2:
                        long_min *= 0.7
                reps = 4 + min(4, (week - week // 4) // 2) - (1 if deload else 0) - (2 if last_week else 0)
                reps = max(3, reps)

                if c == "goal" and goal.get("type") == "duration":
                    c, minutes = "long", float(goal["minutes"])
                elif c == "tempo":
                    minutes = tempo_min
                elif c in ("calm", "incline"):
                    minutes = calm_min * (share if len(session_kinds) > 1 else 1)
                elif c == "calm_long":
                    minutes = calm_long_min * (share if len(session_kinds) > 1 else 1)
                else:
                    minutes = (easy_min if c == "easy" else long_min) * (share if len(session_kinds) > 1 else 1)
                if len(session_kinds) > 1 and cat in ("interval", "power") and idx == 1:
                    c, minutes = "easy", max(10, easy_min * 0.5)  # Kombi: Intervalle auf Gerät 1, ruhig auf Gerät 2
                if len(session_kinds) > 1 and cat in ("interval", "power") and idx == 0:
                    reps = max(3, reps - 1)
                if kind == weak:
                    # Einstieg: ruhig und kurz, beim Laufen in den ersten vier Wochen mit Gehpausen
                    total = calm_min if weight_loss else easy_min
                    c, minutes = ("calm" if weight_loss else "easy"), max(10, total * (share if len(session_kinds) > 1 else 0.9))
                    if kind == "myrun" and week < 4:
                        c, minutes, reps = "walkrun", max(13, minutes), 1 if week < 2 else 2
                part = build_part(kind, c, cap, lvl, minutes, plan.intensity, reps, goal, hr_max)
                if cat == "goal" and goal.get("type") == "duration":
                    part["title"] = f"Zieltest · {KIND_LABEL[kind]}"
                    part["subtitle"] = f"{goal['minutes']} min am Stück – dein Ziel"
                    part["intensity"] = "hart"
                parts.append(part)

            session_cat = cat
            if weak and session_kinds == [weak]:
                session_cat = "calm" if weight_loss else "easy"
            elif cat == "interval" and parts[0]["kind"] == "myrun":
                session_cat = _hard_session(goal, week)
            if len(parts) > 1:
                title = f"{TITLES[session_cat]} · {' + '.join(KIND_LABEL[p['kind']] for p in parts)}"
            else:
                title = parts[0]["title"]
            out.append({"week": week, "order": order, "category": session_cat, "title": title, "parts": parts})
    add_extras(goal, out, caps)
    return out


# ───────────────────────────── Anpassung ─────────────────────────────


def log_entry(plan, text: str, kind: str = "info") -> None:
    plan.log = [*(plan.log or []), {"at": datetime.now(timezone.utc).isoformat(), "text": text, "kind": kind}][-50:]


def adjust_after_session(plan, level_adjust_pct: int) -> str | None:
    """Stufe im Training → Intensität der folgenden Einheiten (halbe Wirkung, begrenzt)."""
    if not level_adjust_pct:
        return None
    delta = clamp(level_adjust_pct * 0.5 / 100, -0.06, 0.03)
    old = plan.intensity
    plan.intensity = round(clamp(old * (1 + delta), *INTENSITY_RANGE), 3)
    if plan.intensity == old:
        return None
    if delta < 0:
        text = f"Im Training {abs(level_adjust_pct)} % leichter gestellt – folgende Einheiten {abs(round(delta * 100))} % leichter."
    else:
        text = f"Im Training {level_adjust_pct} % härter gestellt – folgende Einheiten {round(delta * 100)} % härter."
    log_entry(plan, text, "down" if delta < 0 else "up")
    return text


def adjust_for_feedback(plan, feedback: int) -> str | None:
    """Rückmeldung nach der Einheit: zu schwer −3 %, zu leicht +2 %."""
    if feedback == 0:
        return None
    delta = -0.03 if feedback > 0 else 0.02
    old = plan.intensity
    plan.intensity = round(clamp(old * (1 + delta), *INTENSITY_RANGE), 3)
    if plan.intensity == old:
        return None
    text = "Rückmeldung „zu schwer“ – folgende Einheiten 3 % leichter." if feedback > 0 else (
        "Rückmeldung „zu leicht“ – folgende Einheiten 2 % härter."
    )
    log_entry(plan, text, "down" if feedback > 0 else "up")
    return text


def estimate_capacity(kind: str, sessions: list, resting: int, max_hr: int) -> float | None:
    """Kapazität aus ruhigen Einheiten (≥ 10 min, mit Puls) – Intervalle verfälschen das Bild."""
    values = []
    for s in sessions:
        if s.kind != kind or not s.avg_hr or s.duration_s < 600 or s.category in ("interval", "goal", "hill", "tempo", "incline", "power"):
            continue
        work = s.avg_watts if kind == "pm5" else fitness.flat_speed(s.avg_speed_kmh or 0, s.avg_incline_pct)
        if not work:
            continue
        cap, _ = fitness.capacity(kind, work, s.avg_hr, resting, max_hr)
        values.append(cap)
    return statistics.median(values) if values else None


def evaluate_week(plan, profile, week: int, week_plan_sessions: list, week_sessions: list, resting: int, max_hr: int) -> list[str]:
    """Wochenbilanz: Trainingstreue, Rückmeldungen, Fitness. Gibt die Texte für das Protokoll zurück."""
    notes: list[str] = []
    total = len(week_plan_sessions)
    done = sum(1 for ps in week_plan_sessions if ps.status == "done")
    for ps in week_plan_sessions:
        if ps.status == "planned":
            ps.status = "skipped"

    feedbacks = [s.feedback for s in week_sessions if s.feedback is not None]
    adjusts = [s.level_adjust_pct for s in week_sessions if s.level_adjust_pct]
    too_hard = sum(1 for f in feedbacks if f > 0) + sum(1 for a in adjusts if a < 0)

    if total and done / total < 0.5:
        old = plan.volume
        plan.volume = round(clamp(old * 0.92, *VOLUME_RANGE), 3)
        if plan.volume != old:
            notes.append(f"Woche {week + 1}: {done} von {total} Einheiten – Umfang etwas reduziert.")
    elif total and done == total and too_hard == 0:
        old = plan.volume
        plan.volume = round(clamp(old * 1.03, *VOLUME_RANGE), 3)
        if plan.volume != old:
            notes.append(f"Woche {week + 1}: alle {total} Einheiten geschafft – Umfang leicht erhöht.")
    if too_hard >= 2:
        old = plan.intensity
        plan.intensity = round(clamp(old * 0.97, *INTENSITY_RANGE), 3)
        if plan.intensity != old:
            notes.append(f"Woche {week + 1}: mehrfach zu anstrengend – Intensität 3 % gesenkt.")

    if is_weight_loss(plan.goal):
        # Abnehmen: Der Puls soll ruhig bleiben. Lag er im Schnitt zu hoch, wird das Tempo gesenkt.
        ceiling = fitness.hr_ceiling(resting, max_hr, WEIGHT_LOSS_HRR)
        hrs = [s.avg_hr for s in week_sessions if s.avg_hr and s.duration_s >= 600]
        if hrs:
            median_hr = statistics.median(hrs)
            old = plan.intensity
            if median_hr > ceiling + 3:
                plan.intensity = round(clamp(old * 0.96, *INTENSITY_RANGE), 3)
                if plan.intensity != old:
                    notes.append(
                        f"Woche {week + 1}: Puls im Schnitt {round(median_hr)} statt höchstens {ceiling} – Tempo 4 % gesenkt."
                    )
            elif median_hr < ceiling - 12 and too_hard == 0:
                plan.intensity = round(clamp(old * 1.02, *INTENSITY_RANGE), 3)
                if plan.intensity != old:
                    notes.append(f"Woche {week + 1}: Puls deutlich unter der Grenze – Tempo 2 % erhöht.")

    guessed, _ = caps_with_estimate(profile)
    for kind, attr in (("pm5", "capacity_row"), ("myrun", "capacity_run")):
        old = getattr(profile, attr)
        est = estimate_capacity(kind, week_sessions, resting, max_hr)
        if not old and est and kind in plan_kinds(plan.plan_type):
            # Noch kein Test: die Schätzung durch das ersetzen, was die ruhigen Einheiten zeigen
            new = round(clamp(est, guessed[kind] * 0.8, guessed[kind] * 1.25), 2)
            setattr(profile, attr, new)
            notes.append(f"Fitness {KIND_LABEL[kind]} aus deinen Einheiten bestimmt: Level {str(fitness.level(kind, new)).replace('.', ',')}.")
            continue
        if not old or not est:
            continue
        new = round(old + 0.5 * (clamp(est, old * 0.95, old * 1.05) - old), 2)
        old_lvl, new_lvl = fitness.level(kind, old), fitness.level(kind, new)
        setattr(profile, attr, new)
        if old_lvl != new_lvl:
            word = "gestiegen" if new_lvl > old_lvl else "gesunken"
            notes.append(
                f"Fitness {KIND_LABEL[kind]} {word}: Level {str(old_lvl).replace('.', ',')} → {str(new_lvl).replace('.', ',')}."
            )

    for n in notes:
        log_entry(plan, n, "week")
    if not notes:
        log_entry(plan, f"Woche {week + 1} ausgewertet – Plan bleibt wie er ist.", "week")
    return notes
