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

    # Kombi und Tages-Mix: sanfter Einstieg für das ungewohnte Gerät, Schätzung ohne Test
    base = dict(resting_hr=60, max_hr=None, birth_year=date.today().year - 40)
    beginner = SimpleNamespace(capacity_row=130.0, capacity_run=7.0, **base)
    untested = SimpleNamespace(capacity_row=130.0, capacity_run=None, **base)
    weak_row = SimpleNamespace(capacity_row=60.0, capacity_run=11.0, **base)
    fit = SimpleNamespace(capacity_row=130.0, capacity_run=11.0, **base)
    assert planner.starting_ramp("combo", fit) is None and planner.starting_ramp("run", beginner) is None
    assert planner.starting_ramp("combo", untested) == {"kind": "myrun", "estimated": True}
    assert planner.starting_ramp("daymix", weak_row)["kind"] == "pm5"
    caps, missing = planner.caps_with_estimate(untested)
    assert missing == {"myrun"} and fitness.level("myrun", caps["myrun"]) == fitness.level("pm5", 130.0) - 1

    def minutes(p):
        return sum(s["duration_s"] for s in p["steps"]) / 60

    for name, prof in (("Laufanfänger", beginner), ("ohne Lauftest", untested), ("schwach im Rudern", weak_row), ("fit", fit)):
        for plan_type in ("combo", "daymix"):
            for goal_type in planner.NEUTRAL_GOALS:
                for days in (2, 3, 4):
                    ramp = planner.starting_ramp(plan_type, prof)
                    goal = {"type": goal_type, **({"ramp": ramp} if ramp else {})}
                    plan = SimpleNamespace(
                        plan_type=plan_type, goal=goal, start_date=start, target_date=start + timedelta(weeks=10),
                        days_per_week=days, intensity=1.0, volume=1.0,
                    )
                    items = planner.generate(plan, prof)
                    assert len(items) == planner.plan_weeks(plan.start_date, plan.target_date) * days
                    show = days == 3 and goal_type == "strength" and name in ("Laufanfänger", "schwach im Rudern")
                    if show:
                        print(f"\n{plan_type} · {name} · {goal_type}")
                    for week in range(10):
                        parts = [p for it in items if it["week"] == week for p in it["parts"]]
                        run = sum(minutes(p) for p in parts if p["kind"] == "myrun")
                        row = sum(minutes(p) for p in parts if p["kind"] == "pm5")
                        assert run and row, (name, plan_type, goal_type, days, week)
                        if ramp and week < len(planner.RAMP_SHARE):
                            assert all(p["intensity"] == "locker" for p in parts if p["kind"] == ramp["kind"])
                            if days > 2:
                                weak_min = run if ramp["kind"] == "myrun" else row
                                assert weak_min / (run + row) < 0.55, (name, plan_type, goal_type, days, week, weak_min, run + row)
                        for p in parts:
                            for s in p["steps"]:
                                assert s["duration_s"] > 0
                                assert "speed_kmh" in s if p["kind"] == "myrun" else "pace_s_per_500m" in s
                        if show and week in (0, 2, 4, 6, 9):
                            print(f"  Woche {week + 1}: Rudern {row:3.0f} min, Laufen {run:3.0f} min")
                            for it in items:
                                if it["week"] == week:
                                    print(f"     {it['title']:<44}", " | ".join(p["subtitle"] for p in it["parts"]))

    # Ohne Test: ruhige Einheiten ersetzen die Schätzung, aber nur für Geräte im Plan
    ran = SimpleNamespace(kind="myrun", avg_hr=140, duration_s=1500, category="easy", avg_watts=None, avg_speed_kmh=8.0,
                          avg_incline_pct=1.0, feedback=None, level_adjust_pct=0)
    for plan_type, expected in (("row", False), ("combo", True)):
        prof = SimpleNamespace(**vars(untested))
        plan = SimpleNamespace(plan_type=plan_type, goal={"type": "endurance"}, intensity=1.0, volume=1.0, log=[])
        planner.evaluate_week(plan, prof, 0, [], [ran], 60, 180)
        assert bool(prof.capacity_run) is expected
    assert prof.capacity_row == 130.0

    # Kraft und Dehnen: Kraft nie nach harten Einheiten, Dehnen nach jeder
    for goal_type, days in (("endurance", 3), ("strength", 4), ("distance_time", 2)):
        goal = {"type": goal_type, "extras": {"strength": True, "stretch": True}}
        plan_type = "combo"
        if goal_type == "distance_time":
            goal.update(kind="myrun", distance_m=5000, time_s=1800)
            plan_type = "run"
        plan = SimpleNamespace(plan_type=plan_type, goal=goal, start_date=start, target_date=start + timedelta(weeks=8),
                               days_per_week=days, intensity=1.0, volume=1.0)
        items = planner.generate(plan, fit)
        for week in range(8):
            ws = [it for it in items if it["week"] == week]
            strong = [it for it in ws if "strength" in it["parts"][-1].get("after", {})]
            assert strong and all(it["category"] not in planner.HARD for it in strong) or days == 2, (goal_type, week)
            assert all("stretch" in it["parts"][-1]["after"] for it in ws)
            assert len(strong) <= (days if goal_type == "strength" else 2)
        ex = items[0]["parts"][-1]["after"]
        print(f"\nZusatz {goal_type}: Kraft {[len([i for i in items if 'strength' in i['parts'][-1]['after'] and i['week'] == 0])]}× in Woche 1",
              ex.get("strength"), ex["stretch"])
    plain = SimpleNamespace(plan_type="run", goal={"type": "duration", "kind": "myrun", "minutes": 30}, start_date=start,
                            target_date=start + timedelta(weeks=4), days_per_week=3, intensity=1.0, volume=1.0)
    assert not any("after" in p for it in planner.generate(plain, fit) for p in it["parts"])

    # Anpassung bleibt in Grenzen
    plan = SimpleNamespace(intensity=1.0, log=[])
    for _ in range(20):
        planner.adjust_after_session(plan, -20)
    assert plan.intensity >= planner.INTENSITY_RANGE[0]
    print(f"\nNach 20× „leichter“: Intensität {plan.intensity:.2f} (Untergrenze {planner.INTENSITY_RANGE[0]})")
    print("\nSelbsttest OK")


if __name__ == "__main__":
    main()
