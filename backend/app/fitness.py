"""Fitness-Bewertung: aus Leistung und Puls eine vergleichbare Größe machen.

Grundidee
---------
Der Puls allein sagt wenig – entscheidend ist, wie viel Leistung man bei welchem Puls bringt.
Wir rechnen jede Einheit auf die Leistung bei **70 % der Herzfrequenzreserve** (HFR) um:

    HFR-Anteil f = (Ø Puls − Ruhepuls) / (Maximalpuls − Ruhepuls)
    Kapazität    = Leistung × 0,70 / f

- Rudern: Leistung in Watt (vom PM5).
- Laufen: Geschwindigkeit in km/h, Steigung nach ACSM auf „flach“ umgerechnet
  (+4,5 % Aufwand je Prozent Steigung).

Die Annahme „Leistung wächst proportional zur HFR“ ist eine Vereinfachung, für den Vergleich
derselben Person über die Zeit aber gut genug. Maximalpuls nach Tanaka: 208 − 0,7 × Alter.

Das ist eine Trainingshilfe, keine medizinische Diagnose.
"""

from __future__ import annotations

from datetime import date

REF_HRR = 0.70

# Fitnesslevel 1–10 aus der Kapazität (für Freizeitsportler kalibriert)
ROW_LEVEL = (50.0, 20.0)  # 50 W → Level 1, +20 W je Level (230 W → 10)
RUN_LEVEL = (6.0, 1.0)  # 6 km/h → Level 1, +1 km/h je Level (15 km/h → 10)


def estimated_max_hr(birth_year: int | None) -> int:
    if not birth_year:
        return 185
    age = max(10, date.today().year - birth_year)
    return round(208 - 0.7 * age)


def hrr_fraction(avg_hr: float, resting: int, max_hr: int) -> float:
    span = max(30, max_hr - resting)
    return min(0.95, max(0.30, (avg_hr - resting) / span))


def flat_speed(speed_kmh: float, incline_pct: float | None) -> float:
    return speed_kmh * (1 + 0.045 * max(0.0, incline_pct or 0.0))


def capacity(kind: str, work: float, avg_hr: float, resting: int, max_hr: int) -> tuple[float, float]:
    """Gibt (Kapazität, HFR-Anteil) zurück. ``work`` = Watt bzw. km/h (flach)."""
    f = hrr_fraction(avg_hr, resting, max_hr)
    return work * REF_HRR / f, f


def level(kind: str, cap: float | None) -> float | None:
    if cap is None:
        return None
    base, step = ROW_LEVEL if kind == "pm5" else RUN_LEVEL
    return round(min(10.0, max(1.0, 1 + (cap - base) / step)), 1)


def capacity_for_level(kind: str, lvl: float) -> float:
    base, step = ROW_LEVEL if kind == "pm5" else RUN_LEVEL
    return base + (lvl - 1) * step


# ───────────────────────────── Umrechnungen ─────────────────────────────


def pace_from_watts(watts: float) -> float:
    """Concept2: Watt = 2,8 / (Pace/500)^3 → Pace in s/500 m."""
    return 500 * (2.8 / max(1.0, watts)) ** (1 / 3)


def watts_from_pace(pace_s_per_500m: float) -> float:
    return 2.8 / (pace_s_per_500m / 500) ** 3


def _race_factor(duration_s: float) -> float:
    """Wie viel mehr als die 70-%-Leistung man über eine Renndauer halten kann (grobe Erfahrungswerte)."""
    m = duration_s / 60
    if m <= 10:
        return 1.40
    if m <= 25:
        return 1.27
    if m <= 45:
        return 1.17
    if m <= 75:
        return 1.10
    return 1.03


def predict_time(kind: str, cap: float, distance_m: float) -> float:
    """Geschätzte Bestzeit über eine Strecke bei aktueller Kapazität (iterativ über die Renndauer)."""
    t = 0.0
    if kind == "pm5":
        t = distance_m / 500 * pace_from_watts(cap)
        for _ in range(4):
            t = distance_m / 500 * pace_from_watts(cap * _race_factor(t))
    else:
        t = distance_m / (cap / 3.6)
        for _ in range(4):
            t = distance_m / (cap * _race_factor(t) / 3.6)
    return t


def capacity_needed(kind: str, distance_m: float, time_s: float) -> float:
    """Welche Kapazität braucht man für Strecke X in Zeit Y?"""
    if kind == "pm5":
        return watts_from_pace(time_s / (distance_m / 500)) / _race_factor(time_s)
    return (distance_m / time_s * 3.6) / _race_factor(time_s)


# ───────────────────────────── Trainingsbereiche ─────────────────────────────

# Anteil der Kapazität je Abschnittstyp. Rudern bezieht sich auf Watt, Laufen auf km/h (flach gerechnet).
# „calm“ ist der ruhige Bereich für Abnehm-Pläne: deutlich unter der Kapazität, Puls bleibt niedrig.
ROW_ZONES = {
    "recovery": 0.55, "calm": 0.64, "easy": 0.72, "long": 0.82, "tempo": 0.95, "interval": 1.18, "warmup": 0.65,
}
RUN_ZONES = {
    "recovery": 0.72, "calm": 0.78, "easy": 0.86, "long": 0.90, "tempo": 1.0, "interval": 1.14, "warmup": 0.80,
}
ROW_SPM = {"recovery": 18, "calm": 19, "easy": 20, "long": 21, "tempo": 24, "interval": 27, "warmup": 20}
RUN_INCLINE = 1.0  # 1 % entspricht etwa dem Laufen im Freien
MAX_INCLINE = 12.0  # MyRun: 0–12 % in 0,5-%-Schritten
MIN_SPEED, MAX_SPEED = 0.8, 20.0  # MyRun: 0,8–20 km/h in 0,1-km/h-Schritten


def row_target(cap: float, zone: str, intensity: float) -> dict:
    watts = cap * ROW_ZONES[zone] * intensity
    return {"pace_s_per_500m": round(pace_from_watts(watts), 1), "spm": ROW_SPM[zone], "watts": round(watts)}


def run_target(cap: float, zone: str, intensity: float, incline: float = RUN_INCLINE) -> dict:
    """Tempo so, dass die Belastung mit Steigung der flachen Zielbelastung entspricht."""
    incline = round(max(0.0, min(MAX_INCLINE, incline)) * 2) / 2
    speed = cap * RUN_ZONES[zone] * intensity / (1 + 0.045 * incline)
    return {"speed_kmh": round(max(3.5, min(MAX_SPEED, speed)), 1), "incline_pct": incline}


def hr_ceiling(resting: int, max_hr: int, fraction: float) -> int:
    """Puls bei einem Anteil der Herzfrequenzreserve (Karvonen)."""
    return round(resting + fraction * (max_hr - resting))


def damper_for(category: str) -> int:
    """Empfohlene Klappenstellung am Concept2: Ausdauer 4, Intervalle 5 (Drag Factor ca. 115–135)."""
    return 5 if category in ("interval", "goal", "tempo") else 4


# ───────────────────────────── Fitness-Score ─────────────────────────────
#
# Ein Wert von 0–100, der zeigt, wie es um die Form steht:
#   Ausdauer   (bis 65): Trainingsbelastung der letzten Wochen (TRIMP, 42-Tage-Mittel, „CTL“).
#                        Steigt mit regelmäßigem Training, sinkt von selbst, wenn nichts passiert.
#   Erholung   (bis 20): Wie schnell der Puls im Auslaufen fällt (Mittel der letzten 5 Messungen).
#   Konstanz   (bis 15): Einheiten in den letzten 14 Tagen.
#   Überlastung (bis −15): Mehrere der letzten Einheiten mit dauerhaft sehr hohem Puls – einmal ist okay.

CTL_DAYS = 42
ATL_DAYS = 7
SCORE_K = 25.0  # CTL, bei der die Ausdauer gut 60 % erreicht


def _trimp_from_avg(duration_s: float, avg_hr: float | None, resting: int, max_hr: int) -> float:
    import math

    minutes = duration_s / 60
    if not avg_hr:
        return minutes * 0.7  # ohne Puls: wie mittlere Belastung
    hrr = min(1.0, max(0.0, (avg_hr - resting) / max(30, max_hr - resting)))
    return minutes * hrr * 0.64 * math.exp(1.92 * hrr)


def session_load(s, resting: int, max_hr: int) -> float:
    a = s.analysis or {}
    if a.get("trimp") is not None and sum(a.get("zones_s") or [0]) > 0:
        return float(a["trimp"])
    return _trimp_from_avg(s.duration_s, s.avg_hr, resting, max_hr)


def _overloaded(s) -> bool:
    a = s.analysis or {}
    main = a.get("main_s") or 0
    high = a.get("high_hr_s") or 0
    return main > 0 and high > max(120, main * 0.25)


def _score_at(day: date, ctl: float, sessions: list, resting: int, max_hr: int) -> dict:
    import math
    from datetime import timedelta

    past = [s for s in sessions if s.started_at.date() <= day]
    recent14 = [s for s in past if s.started_at.date() > day - timedelta(days=14)]
    endurance = 65 * (1 - math.exp(-ctl / SCORE_K))
    hrrs = [
        (s.analysis or {}).get("hrr_60")
        for s in past
        if s.started_at.date() > day - timedelta(days=60) and (s.analysis or {}).get("hrr_60") is not None
    ][-5:]
    hrr = sum(hrrs) / len(hrrs) if hrrs else None
    active = any(s.started_at.date() > day - timedelta(days=60) for s in past)
    # ohne Messung neutral (halbe Punkte), solange überhaupt trainiert wird
    recovery = 20 * min(1.0, max(0.0, (hrr - 8) / 22)) if hrr is not None else (10.0 if active else 0.0)
    consistency = min(15.0, len(recent14) * 3.75)  # 4 Einheiten in 14 Tagen = volle Punkte
    last5 = recent14[-5:]
    over = sum(1 for s in last5 if _overloaded(s))
    penalty = min(15.0, 7.5 * (over - 1)) if over >= 2 else 0.0
    total = max(0.0, min(100.0, endurance + recovery + consistency - penalty))
    return {
        "score": round(total),
        "endurance": endurance,
        "recovery": recovery,
        "hrr": hrr,
        "hrr_n": len(hrrs),
        "consistency": consistency,
        "sessions_14d": len(recent14),
        "penalty": penalty,
        "overloaded": over,
    }


def score(sessions: list, resting: int, max_hr: int, today: date, days: int = 90) -> dict:
    """Fitness-Score heute, Verlauf der letzten ``days`` Tage und eine Erklärung der Anteile."""
    import math
    from datetime import timedelta

    daily: dict[date, float] = {}
    for s in sessions:
        d = s.started_at.date()
        daily[d] = daily.get(d, 0.0) + session_load(s, resting, max_hr)
    start = min(daily) if daily else today
    start = max(start, today - timedelta(days=400))
    a_ctl = 1 - math.exp(-1 / CTL_DAYS)
    a_atl = 1 - math.exp(-1 / ATL_DAYS)
    ctl = atl = 0.0
    history: list[dict] = []
    d = start
    current: dict | None = None
    while d <= today:
        load = daily.get(d, 0.0)
        ctl += (load - ctl) * a_ctl
        atl += (load - atl) * a_atl
        if d > today - timedelta(days=days):
            current = _score_at(d, ctl, sessions, resting, max_hr)
            history.append({"date": d.isoformat(), "score": current["score"]})
        d += timedelta(days=1)
    if current is None:
        current = _score_at(today, 0.0, sessions, resting, max_hr)
    week_ago = history[-8]["score"] if len(history) >= 8 else (history[0]["score"] if history else current["score"])

    parts = [
        {
            "key": "endurance",
            "label": "Ausdauer",
            "points": round(current["endurance"]),
            "max": 65,
            "text": "Wächst mit regelmäßigem Training und sinkt langsam, wenn Pausen länger werden.",
        },
        {
            "key": "recovery",
            "label": "Erholung",
            "points": round(current["recovery"]),
            "max": 20,
            "text": (
                f"Puls fällt im Auslaufen im Schnitt um {round(current['hrr'])} Schläge in der ersten Minute "
                f"({current['hrr_n']} Messung{'en' if current['hrr_n'] != 1 else ''})."
                if current["hrr"] is not None
                else "Noch keine Messung – mit Pulsgurt wird beim Auslaufen gemessen."
            ),
        },
        {
            "key": "consistency",
            "label": "Regelmäßigkeit",
            "points": round(current["consistency"]),
            "max": 15,
            "text": f"{current['sessions_14d']} Einheit{'en' if current['sessions_14d'] != 1 else ''} in den letzten 14 Tagen (4 = volle Punkte).",
        },
    ]
    if current["penalty"]:
        parts.append(
            {
                "key": "overload",
                "label": "Überlastung",
                "points": -round(current["penalty"]),
                "max": 0,
                "text": f"{current['overloaded']} der letzten Einheiten mit dauerhaft sehr hohem Puls. Etwas ruhiger trainieren hilft der Form mehr.",
            }
        )
    hints: list[str] = []
    if ctl > 10 and atl > ctl * 1.6:
        hints.append("Die letzten Tage waren deutlich härter als sonst – plane eine lockere Einheit oder einen Ruhetag.")
    last = max((s.started_at.date() for s in sessions), default=None)
    if last and (today - last).days >= 5:
        hints.append(f"Seit {(today - last).days} Tagen kein Training – der Score sinkt langsam. Schon 20 Minuten locker helfen.")
    return {
        "score": current["score"],
        "change_7d": current["score"] - week_ago,
        "load_42d": round(ctl, 1),
        "load_7d": round(atl, 1),
        "parts": parts,
        "hints": hints,
        "history": history,
    }
