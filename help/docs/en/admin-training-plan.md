---
hide:
  - navigation
---

# Setting up the training plan

*[Deutsch](../admin-trainingsplan.md) · [All pages](index.md)*

Head coaches and admins can do this under «Optionen» (options), «Trainingsplan» (training plan). You define halls, training times and groups. The app creates the single sessions from them. Fields save as soon as you leave them.

## 1. Create a hall

1. Under «Hallen» (halls), click «+ Halle» (add hall) and enter the name.
2. Enter how many of each apparatus there are. The app never plans more groups on an apparatus than the hall has.

## 2. Create a training and its times

1. Click «+ Training» and enter a name, for example «Montagstraining» (Monday training).
2. Under «Trainingszeiten» (training times), click «+ Zeit» (add time). Choose the day, «Von» (from), «Bis» (to) and hall.

If you no longer need a training, click «Training archivieren» (archive training). Under «Archivierte Trainings» (archived trainings), «Wiederherstellen» (restore) brings it back. If you remove only a training time, its regular coaches and its future sessions that nobody has changed disappear too. The app asks first.

## 3. Create groups

1. Under «Gruppen» (groups), click «+ Gruppe» (add group).
2. Enter the group, its «Stufe» (level) and how many coaches it needs.
3. In the column «Geräte-Rotation» (apparatus rotation), click the field and set the [rotation](#rotation).
4. In the columns «Stamm» (regular), choose the [regular coaches](#stammleitung).

In the column «Farbe» (colour) you choose the coloured dot shown before the group in the plan.

If you no longer need a group, choose «⋯» and «Archivieren» (archive).

## 4. Enter holidays

Enter them in the [calendar](admin-calendar.md) before you generate the plan.

## 5. Generate the plan {#plan-generieren}

When you generate the plan, the app turns times, groups, rotation and regular coaches into single sessions. You need this at the start of the season and after changing these rules. **Without this step** there are no sessions.

1. Under «Plan generieren» (generate plan), choose «Von» and «Bis» (365 days at most).
2. Choose the «Modus» (mode):
    - «Nur Lücken füllen» (only fill gaps) adds missing sessions and leaves existing ones alone.
    - «An Regeln anpassen» (adapt to the rules) overwrites or removes existing sessions that no longer fit the rules. Sessions changed by hand stay.
3. Click «Vorschau anzeigen» (show preview) and check the list.
4. If there are apparatus conflicts, fix them or tick «Konflikte in Kauf nehmen» (accept conflicts).
5. Click the button that creates the sessions, for example «24 Termine erzeugen» (create 24 sessions).

Afterwards you change single sessions directly in the [training plan](training-plan.md).

## Apparatus rotation {#rotation}

The rotation is the order in which a group goes through the apparatus. You need it so that the app assigns apparatus to each training and all of them get their turn.

1. Add the apparatus and order them with «↑» and «↓».
2. Under «Geräte pro Training» (apparatus per training), set how many the group does each time.
3. Check the preview and click «Rotation speichern» (save rotation).

The rotation continues after the last training that took place. Existing sessions change only when you [generate](#plan-generieren) the plan again with «An Regeln anpassen» (adapt to the rules).

**Without a rotation** new sessions of the group have no apparatus.

## Regular coaches {#stammleitung}

The regular coaches («Stammleitung») normally lead a group. You need them so that the app enters these people when it generates the plan, and you do not have to staff every session yourself.

Click the field in the column «Stamm» and choose the people. There is one column per training time. Anyone marked «Abwesend» (absent) for a day is not scheduled on that day.

### Coaches who take turns {#rhythmus}

Next to each chosen person you see the rhythm, at first «jede Woche» (every week). Click it to change it:

1. Under «Alle … Wochen» (every … weeks), choose the number of weeks, for example 2.
2. Under «Ab» (from), choose the first session.
3. Under «Bis» (until), choose «ohne Ende» (no end) or a date.

«Nächste Einsätze» (next sessions) shows at once which days these are. If two people take turns, give both «alle 2 Wochen» (every 2 weeks) and let the second start one week later. Others in the same group can still lead every week.

The app counts calendar weeks from the start date. Holidays and the turn of the year do not shift the rhythm. If it is nobody's turn on a day, the slot stays open.

Here too, existing sessions do not change by themselves.

**Without regular coaches** new sessions have no coach, and someone has to [take them on](coach-planning.md).

## Season {#saison}

The season («Saison») is the club year, for example from 1 August to 31 July. The app needs its start so that pay, «Meine Einsätze» (my sessions) and the season ranking count the right period.

You do not set it with the training plan but under «Optionen», «Entschädigung» (pay, for admins) or «J+S» (for J+S coaches). It is the same setting.

1. Under «Saison», enter the day and month on which it starts. It ends the day before.
2. Click «Speichern» (save).

**With the wrong start** sessions and contests end up in the wrong season. The plan itself does not change: there, what you choose under «Von» and «Bis» applies.
