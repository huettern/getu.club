---
hide:
  - navigation
---

# Calendar

*[Deutsch](../admin-kalender.md) · [All pages](index.md)*

Head coaches and admins enter holidays and closed halls here, under «Optionen» (options), «Kalender» (calendar).

1. Click «Eintrag hinzufügen» (add entry).
2. Enter the name and choose the type: Schulferien (school holidays), Feiertag (public holiday), Halle gesperrt (hall closed), Wettkampf (contest) or Anlass (event).
3. Choose «Erster Tag» (first day) and «Letzter Tag» (last day).
4. Under «Gilt für» (applies to), choose all trainings, one training, one hall or «Einzelne Gruppen …» (single groups).
5. Choose the «Wirkung» (effect): «Kein Training» (no training) or «Nur Hinweis» (note only).
6. If «Kein Training» covers trainings that are already in the plan, the app asks whether to cancel them. Choose «Ja, absagen» (yes, cancel) or «Nein, behalten» (no, keep).
7. Click «Speichern» (save). Nothing is saved before that.

To change an entry, click it in the list. There you also find «Eintrag löschen» (delete entry). The column «Quelle» (source) shows whether an entry was made by hand («Manuell») or comes from a subscribed calendar.

!!! warning "Existing sessions do not change by themselves"
    If you chose «Nein, behalten», the trainings stay in the plan. «Auswirkung auf den Plan» (effect on the plan) lists them below the entries. Click «Zur Vorschau» (to the preview), check them and [generate the plan again](admin-training-plan.md).

## Subscribe to a calendar {#abonnieren}

If, for example, your club office publishes its dates as a calendar (ICS), the app takes them over and keeps them up to date.

1. Click «Kalender abonnieren» (subscribe to calendar).
2. Enter a name and the link. It starts with `https://` or `webcal://`.
3. Choose «Art neuer Einträge» (type of new entries) and «Wirkung neuer Einträge» (effect of new entries). The defaults are «Anlass» (event) and «Nur Hinweis» (note only).
4. If only a few dates matter to you, tick «Neue Einträge zuerst ausblenden» (hide new entries first). You then show only the relevant ones.
5. Click «Abonnieren» (subscribe).

The app takes over events that end today or later and start within 24 months, as whole days.

### What follows by itself

The app reads the calendar every hour. «Jetzt aktualisieren» (update now) reads it at once.

- New events are added.
- Changed names and dates are taken over.
- Removed or cancelled events disappear.

If reading fails, all entries stay as they are. The subscribed calendar then shows the reason and the time of the last successful update.

### What you change yourself stays

- If you change the name or the dates of an entry, the app does not overwrite your change. The entry is «angepasst» (changed). To follow the calendar again, open it, click «Original übernehmen» (use original) and then «Speichern» (save).
- Type, effect and «Gilt für» (applies to) are yours. An update never changes them.
- If a changed entry disappears from the calendar, it stays and is marked «im Original entfernt» (removed in the original).

### Hide or delete

- «Ausblenden» (hide): the entry counts neither in the plan nor in the apps. It keeps following the calendar, and you can show it again at any time: switch on «Ausgeblendete zeigen» (show hidden) and click «Einblenden».
- «Eintrag löschen» (delete entry): the entry is gone and does not come back with an update.

### Remove a subscription

Click «Entfernen» (remove) at the calendar and choose:

- «Einträge behalten» (keep entries): they become entries made by hand. Hidden ones are removed.
- «Einträge löschen» (delete entries): all entries of this calendar are deleted, changed and past ones too.

!!! note "A subscribed date never cancels a training by itself"
    Also with «Kein Training», sessions already in the plan stay. «Auswirkung auf den Plan» lists them.

## Only some groups are off {#gruppen}

Does only one group train during the sports holidays? Choose «Einzelne Gruppen …», tick the groups that are off and click «Übernehmen» (apply). With «Kein Training», these groups get no sessions and no open slots. Their [rotation](admin-training-plan.md#rotation) then continues where it stopped. The other groups train as usual.

An entry of the type Wettkampf is only a calendar entry. You record scores under [Contests](contests.md).
