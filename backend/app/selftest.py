"""Schneller Selbsttest für Fitness-Bewertung und Plan-Generator (ohne Datenbank).

    docker compose exec backend python -m app.selftest
"""

from datetime import date, timedelta
from types import SimpleNamespace

from app import fitness, planner


def main() -> None:
    # Test: 40 Jahre, Ruhepuls 60 → Max 180; Rudern 120 W bei Puls 135, Laufen 9 km/h @1 % bei Puls 145
    max_hr = fitness.estimated_max_hr(date.today().year - 40)
    assert max_hr == 180, max_hr
    cap_row, f = fitness.capacity("pm5", 120, 135, 60, max_hr)
    cap_run, _ = fitness.capacity("myrun", fitness.flat_speed(9, 1), 145, 60, max_hr)
    print(f"Rudern: Kapazität {cap_row:.0f} W (HFR {f:.0%}) → Level {fitness.level('pm5', cap_row)}")
    print(f"Laufen: Kapazität {cap_run:.1f} km/h → Level {fitness.level('myrun', cap_run)}")
    print(f"Prognose 2000 m Rudern: {planner.fmt_pace(fitness.predict_time('pm5', cap_row, 2000))}")
    print(f"Prognose 5 km Laufen:   {planner.fmt_pace(fitness.predict_time('myrun', cap_run, 5000))}")
    assert 1 <= fitness.level("pm5", cap_row) <= 10

    profile = SimpleNamespace(
        capacity_row=cap_row, capacity_run=cap_run, resting_hr=60, max_hr=None, birth_year=date.today().year - 40
    )
    start = date.today()
    for plan_type, days, goal in [
        ("row", 3, {"type": "distance_time", "kind": "pm5", "distance_m": 2000, "time_s": 540}),
        ("run", 2, {"type": "duration", "kind": "myrun", "minutes": 60}),
        ("combo", 4, {"type": "level", "kind": "myrun", "level": 6}),
        ("daymix", 3, {"type": "distance_time", "kind": "myrun", "distance_m": 5000, "time_s": 1800}),
        ("run", 3, {"type": "distance_time", "kind": "myrun", "distance_m": 21098, "time_s": 7200, "label": "Halbmarathon"}),
        ("run", 4, {"type": "distance_time", "kind": "myrun", "distance_m": 42195, "time_s": 16200, "label": "Marathon"}),
        ("run", 3, {"type": "weight_loss", "kind": "myrun"}),
        ("combo", 4, {"type": "weight_loss", "kind": "pm5"}),
    ]:
        plan = SimpleNamespace(
            plan_type=plan_type, goal=goal, start_date=start,
            target_date=start + timedelta(weeks=16 if goal.get("label") == "Marathon" else 10),
            days_per_week=days, intensity=1.0, volume=1.0,
        )
        items = planner.generate(plan, profile)
        weeks = planner.plan_weeks(plan.start_date, plan.target_date)
        assert len(items) == weeks * days, (len(items), weeks, days)
        print(f"\n{plan_type} · {days} Tage · {weeks} Wochen · Ziel {goal.get('label') or goal['type']}")
        for it in items:
            if it["week"] in (0, 3, weeks - 1):
                mins = sum(s["duration_s"] for p in it["parts"] for s in p["steps"]) / 60
                print(f"  W{it['week'] + 1} {it['title']:<42} {mins:4.0f} min  {it['parts'][0]['subtitle']}")
            for p in it["parts"]:
                assert p["steps"], it
                for s in p["steps"]:
                    assert s["duration_s"] > 0
                    if p["kind"] == "pm5":
                        assert 80 < s["pace_s_per_500m"] < 260, s
                    else:
                        assert 0.8 <= s["speed_kmh"] <= 20, s
                        assert 0 <= s["incline_pct"] <= 12 and (s["incline_pct"] * 2) % 1 == 0, s
        if goal["type"] == "weight_loss":
            longest = max(sum(s["duration_s"] for p in it["parts"] for s in p["steps"]) for it in items) / 60
            assert longest <= 62, longest
            assert all(it["category"] in ("calm", "calm_long", "incline") for it in items)
            assert all(s.get("hr_max") for it in items for p in it["parts"] for s in p["steps"])
            print(f"  längste Einheit {longest:.0f} min, Puls höchstens {items[0]["parts"][0]["hr_max"]}")
        elif goal["type"] != "level":
            assert items[-1]["category"] == "goal", items[-1]["category"]

    # Anpassung bleibt in Grenzen
    plan = SimpleNamespace(intensity=1.0, log=[])
    for _ in range(20):
        planner.adjust_after_session(plan, -20)
    assert plan.intensity >= planner.INTENSITY_RANGE[0]
    print(f"\nNach 20× „leichter“: Intensität {plan.intensity:.2f} (Untergrenze {planner.INTENSITY_RANGE[0]})")
    print("\nSelbsttest OK")


if __name__ == "__main__":
    main()
