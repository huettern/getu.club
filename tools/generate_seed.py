"""Write the fictional seed: seed/leiterplanung.json and seed/gymnasts.json. Deterministic (fixed seed), stdlib only.

Usage: python3 tools/generate_seed.py          (run from the repo root)
Same shape as tools/import_leiterplanung.py output: Monday and Friday trainings of 8 groups, invented coaches, events and absences.
"""
import datetime, json, os, random
from import_leiterplanung import derive, next_rotation

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "seed")
rnd = random.Random(2026)

COACHES = [("marco", "Marco"), ("ueli", "Ueli"), ("reto", "Reto"), ("lea", "Lea"), ("urs", "Urs"), ("timo", "Timo"), ("luca", "Luca")]
TI_COACHES = ["anna", "claudia", "heidi", "chantal", "ruth", "ines", "doris", "eva", "petra", "sonja", "julia", "greta", "karin", "laura", "tanja"]
GYMNAST_PEOPLE = [("max", "Max"), ("nils", "Nils"), ("moritz", "Moritz")]  # in the sheet without a group
LEVELS = [("tu1", "Tu 1", "Rookies - K1"), ("tu2", "Tu 2", "K1 - K2"), ("tu3", "Tu 3", "K3 - K4"), ("tu4", "Tu/Ti", "K5+"),
          ("ti1", "Ti 1", "K1"), ("ti2", "Ti 2", "K2"), ("ti3", "Ti 3", "K3"), ("ti4", "Ti 4", "K4")]
DEVICES = ["Ba", "Re", "Bo", "SR", "Sp"]
START = {"tu1": ["Bo", "SR", "Sp"], "tu2": ["Re", "Bo", "SR"], "tu3": ["Ba", "Re", "Bo"], "tu4": ["Sp", "Ba", "Re"]}
# the API tests rely on this Friday: Tu 1 and Tu 3 are covered by their regular coach, Tu/Ti has an open slot
PINNED = {("2026-11-13", "tu1"): ["marco"], ("2026-11-13", "tu3"): ["timo"], ("2026-11-13", "tu4"): []}
FIRST_DISCIPLINES, LAST_COACHED = "2026-10-12", "2027-02-05"

# (from, to, label) in training dates; ranges become day notes on every training date inside
EVENTS = [("2026-09-25", "2026-09-25", "Aufstellen Sommer-Cup"), ("2026-09-28", "2026-10-09", "Herbstferien"), ("2026-10-12", "2026-10-12", "Leitersitzung"),
          ("2026-11-27", "2026-11-27", "Delegiertenversammlung, Luca und Timo bis 19.15 anwesend"), ("2026-12-21", "2027-01-01", "Weihnachtsferien"),
          ("2027-01-29", "2027-01-29", "Generalversammlung 2027"), ("2027-02-08", "2027-02-19", "Sportferien"), ("2027-04-12", "2027-04-23", "Frühlingsferien"),
          ("2027-07-05", "2027-08-06", "Sommerferien"), ("2027-10-04", "2027-10-15", "Herbstferien"), ("2027-12-24", "2027-12-31", "Weihnachtsferien")]

# Moritz, Max, Nils, Urs, Timo, Laura are people of the sheet and are linked by name (see apps/api/src/seed.ts); the rest are invented
GYMNASTS = {"Tu 1": ["Noel", "Moritz", "Samuel", "Sven", "Pascal", "Livio", "Kevin", "Max"], "Tu 2": ["Marcel", "Simon", "Andreas", "Beat", "Gabriel", "Nils"],
            "Tu 3": ["Patrick", "Silas", "Tobias", "Joel", "Rafael"],
            "Tu/Ti": ["Jannis", "Lukas", "David", "Florian", "Manuel", "Yannick", "Stefan", "Dennis", "Laura", "Sabrina", "Urs", "Timo"],
            "Ti 1": ["Tina", "Miriam", "Nadja", "Manuela", "Vanessa", "Elena"], "Ti 2": ["Rahel", "Mara", "Jasmin", "Chloé"],
            "Ti 3": ["Lisa", "Melanie", "Larissa", "Olivia"], "Ti 4": ["Bettina", "Fiona", "Carla", "Hanna"]}


def dates():
    d, out = datetime.date(2026, 9, 14), []
    while d <= datetime.date(2027, 12, 31):
        if d.weekday() in (0, 4):
            out.append(d.isoformat())
        d += datetime.timedelta(days=1)
    return out


def leiterplanung():
    all_dates = dates()
    people = [{"key": k, "name": n, "roles": ["coach", "head_coach", "admin"] if k == "lea" else ["coach"], "section": "Tu"} for k, n in COACHES]
    people += [{"key": k, "name": k.capitalize(), "roles": ["coach"], "section": "Ti"} for k in TI_COACHES]
    people += [{"key": k, "name": n, "roles": ["gymnast"], "section": "Tu"} for k, n in GYMNAST_PEOPLE]
    coaches = {"Tu": [k for k, _ in COACHES], "Ti": TI_COACHES}

    absences = set()
    while len(absences) < 108:
        a = (rnd.choice(coaches["Tu"] + coaches["Ti"]), rnd.choice(all_dates))
        if a[1] != "2026-11-13" or a[0] not in ("marco", "timo"):
            absences.add(a)
    absent = {}
    for who, date in absences:
        absent.setdefault(date, set()).add(who)

    trainings, prev = [], {}
    for i, date in enumerate(all_dates):
        wd = datetime.date.fromisoformat(date).weekday()
        free = {s: [c for c in cs if c not in absent.get(date, ())] for s, cs in coaches.items()}
        for gi, (key, _, _) in enumerate(LEVELS):
            if key == "ti1" and wd == 0:
                continue  # Ti 1 does not train on Mondays
            disc = []
            if date >= FIRST_DISCIPLINES and key in START:  # only the Tu groups have devices; the starts are staggered so the hall has no clashes
                prev[key] = next_rotation(prev[key]) if key in prev else START[key]
                disc = prev[key]
            sec = "Tu" if key.startswith("tu") else "Ti"
            pool = free[sec]
            # the same coach per group and weekday, so regularCoaches has something to derive; the last group of a section often has none
            coach = [pool[(gi + wd) % len(pool)]] if date <= LAST_COACHED and (gi % 4 != 3 or i % 3) else []
            if coach and key == "tu1" and i % 5 == 0:
                coach.append(pool[(gi + wd + 1) % len(pool)])
            coach = PINNED.get((date, key), coach)
            trainings.append({"date": date, "group": key, "disciplines": disc, "coaches": list(dict.fromkeys(coach))})

    day_notes = [{"date": d, "text": label} for a, b, label in EVENTS for d in all_dates if a <= d <= b]
    regular, calendar = derive(trainings, day_notes)
    return {
        "disciplines": [{"code": "Ba", "name": "Barren"}, {"code": "Re", "name": "Reck"}, {"code": "Bo", "name": "Boden"}, {"code": "SSB", "name": "Schulstufenbarren"}, {"code": "SR", "name": "Schaukelringe"}, {"code": "Sp", "name": "Sprung"}],
        "groups": [{"key": k, "name": n, "level": lv, "section": "Tu" if k.startswith("tu") else "Ti", "coachesNeeded": 1, "startTime": "18:00", "endTime": "20:00", "hall": "Turnhalle"} for k, n, lv in LEVELS],
        "people": people, "trainings": trainings,
        "absences": [{"person": p, "date": d, "kind": "A"} for p, d in sorted(absences, key=lambda x: (x[1], x[0]))],
        "dayNotes": day_notes, "regularCoaches": regular, "calendar": calendar,
    }


if __name__ == "__main__":
    lp, gy = leiterplanung(), GYMNASTS
    flat = sum(gy.values(), [])
    assert len(flat) == len(set(flat)), "duplicate gymnast name"
    with open(os.path.join(ROOT, "leiterplanung.json"), "w", encoding="utf-8") as f:
        json.dump(lp, f, ensure_ascii=False, indent=1)
        f.write("\n")
    with open(os.path.join(ROOT, "gymnasts.json"), "w", encoding="utf-8") as f:  # one line per group
        f.write("{\n" + ",\n".join(f" {json.dumps(g, ensure_ascii=False)}: {json.dumps(n, ensure_ascii=False)}" for g, n in gy.items()) + "\n}\n")
