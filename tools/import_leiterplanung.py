"""Convert the club's Leiterplanung.xlsx into seed/leiterplanung.json.

Usage: python3 tools/import_leiterplanung.py Leiterplanung.xlsx > seed/leiterplanung.json
       python3 tools/import_leiterplanung.py seed/leiterplanung.json > out.json   (re-derive only, no xlsx needed)
Needs openpyxl for the xlsx. Cell meaning: number = group the coach takes, A = absent, E = maybe.
Besides the occurrences the output carries `regularCoaches` and `calendar`, derived from them (see derive()).
"""
import json, os, sys, datetime, unicodedata

DEVICES = ["Ba", "Re", "Bo", "SR", "Sp"]
# shortcut: times and hall are not in the sheet; placeholders until the club supplies them.
START, END, HALL = "18:00", "20:00", "Turnhalle"
# shortcut: the head coach is not in the sheet; pass the sheet's column header via GETU_HEAD_COACH (empty: nobody is admin).
HEAD_COACH = os.environ.get("GETU_HEAD_COACH", "").split(",")

def slug(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return "".join(c for c in s.lower() if c.isalnum())

def next_rotation(prev):  # same rule as the sheet's LET formula
    i = DEVICES.index(prev[0])
    return [DEVICES[(i + k) % 5] for k in (3, 4, 5)]

def holiday_kind(label):
    """Calendar kind of a day note: school holidays, public holidays, else a plain event."""
    if "ferien" in label.lower():
        return "school_holidays"
    if label.split()[0].rstrip(",") in ("Neujahr", "Berchtoldstag", "Karfreitag", "Ostermontag", "Auffahrt", "Pfingstmontag", "Bundesfeier", "Weihnachten", "Stephanstag"):
        return "public_holiday"
    return "event"

def derive(trainings, day_notes):
    """regularCoaches: per group and ISO weekday, every coach assigned in at least half of the occurrences that have any coach.
    calendar: day notes on consecutive sheet dates with the same label become one range. Holiday labels (see holiday_kind)
    get that `kind` and noTraining true, so the seed plans no sessions on them; other notes are events and keep noTraining false."""
    seen = {}  # (group, weekday) -> [occurrences with coaches, {coach: count}]
    for t in trainings:
        if not t["coaches"]:
            continue
        wd = datetime.date.fromisoformat(t["date"]).isoweekday()
        n, counts = seen.setdefault((t["group"], wd), [0, {}])
        seen[(t["group"], wd)][0] = n + 1
        for c in t["coaches"]:
            counts[c] = counts.get(c, 0) + 1
    regular = [{"group": g, "weekday": wd, "coaches": [c for c, k in sorted(counts.items(), key=lambda x: (-x[1], x[0])) if 2 * k >= n]}
               for (g, wd), (n, counts) in sorted(seen.items())]
    dates = sorted({t["date"] for t in trainings})
    calendar, prev_i = [], None
    for note in sorted(day_notes, key=lambda x: x["date"]):
        i = dates.index(note["date"])
        last = calendar[-1] if calendar else None
        if last and last["label"] == note["text"] and prev_i is not None and i == prev_i + 1:
            last["to"] = note["date"]
        else:
            calendar.append({"from": note["date"], "to": note["date"], "label": note["text"], "kind": holiday_kind(note["text"]), "noTraining": holiday_kind(note["text"]) != "event"})
        prev_i = i
    return regular, calendar

def parse_xlsx(path):
    import openpyxl
    ws = openpyxl.load_workbook(path).active
    head = {c.column: str(c.value).strip() for c in ws[1] if c.value is not None}

    groups, people, group_cols, person_cols = [], [], {}, {}
    section, in_gymnasts, n = "Tu", False, {"Tu": 0, "Ti": 0}
    for col in sorted(head):
        h = head[col]
        if h in ("Datum", "Bemerkung") or h.startswith(("Gruppen:", "Abwesenheit:")):
            continue
        if h == "Turner":
            in_gymnasts = True
            continue
        if h.startswith("Gruppe"):
            name, level = (p.strip() for p in h.replace("Gruppe ", "").split("\n"))
            sec = "Ti" if name.startswith("Ti") else "Tu"
            n[sec] += 1
            key = f"{sec.lower()}{n[sec]}"
            groups.append({"key": key, "name": name, "level": level, "section": sec, "coachesNeeded": 1,
                           "startTime": START, "endTime": END, "hall": HALL})
            group_cols[col] = key
            if sec == "Tu" and n["Tu"] == 4:
                section = "Ti"  # coach columns after the Tu groups belong to the Ti side
            continue
        key = slug(h)
        roles = ["gymnast"] if in_gymnasts else ["coach"]
        if h in HEAD_COACH:
            roles += ["head_coach", "admin"]
        people.append({"key": key, "name": h, "roles": roles, "section": "Tu" if in_gymnasts else section})
        person_cols[col] = key

    note_col = next(c for c, h in head.items() if h == "Bemerkung")
    trainings, absences, day_notes = [], [], []
    date, prev_disc, last_note = None, {}, None
    for row in ws.iter_rows(min_row=2):
        cells = {c.column: c.value for c in row if c.value is not None}
        a = cells.get(1)
        if a is None:
            break
        if isinstance(a, datetime.datetime):
            date = a.date()
        else:  # "=A2+4"
            date += datetime.timedelta(days=int(a.rsplit("+", 1)[1]))
        d = date.isoformat()

        note = cells.get(note_col)
        if note == "|":
            note = last_note
        elif note:
            last_note = note
        if note:
            day_notes.append({"date": d, "text": note})

        coaches = {}
        for col, key in person_cols.items():
            v = cells.get(col)
            if v in ("A", "E"):
                absences.append({"person": key, "date": d, "kind": v})
            elif isinstance(v, (int, float)):
                coaches.setdefault(f"tu{int(v)}", []).append(key)

        for col, key in group_cols.items():
            v = cells.get(col)
            if v == "-" or (key == "ti1" and date.weekday() == 0):  # Ti 1 does not train on Mondays
                continue
            disc = []
            if isinstance(v, str) and v.startswith("="):
                disc = next_rotation(prev_disc[key])
            elif isinstance(v, str):
                disc = [x.strip() for x in v.split(",")]
            if disc:
                prev_disc[key] = disc
            trainings.append({"date": d, "group": key, "disciplines": disc, "coaches": coaches.get(key, [])})

    return {
        "disciplines": [{"code": "Ba", "name": "Barren"}, {"code": "Re", "name": "Reck"}, {"code": "Bo", "name": "Boden"},
                        {"code": "SSB", "name": "Schulstufenbarren"}, {"code": "SR", "name": "Schaukelringe"}, {"code": "Sp", "name": "Sprung"}],
        "groups": groups, "people": people, "trainings": trainings, "absences": absences, "dayNotes": day_notes,
    }

if __name__ == "__main__":
    src = sys.argv[1]
    data = json.load(open(src, encoding="utf-8")) if src.endswith(".json") else parse_xlsx(src)
    data["regularCoaches"], data["calendar"] = derive(data["trainings"], data["dayNotes"])
    json.dump(data, sys.stdout, ensure_ascii=False, indent=1)
