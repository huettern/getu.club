# J+S courses: scope, place and leader function

Status: reviewed with the club's J+S coach (a co-maintainer) on 2026-12-07; the proposals are accepted as the starting point, and the decisions are in [ADR 0015](../adr/0015-js-course-scope.md). Questions 1 to 7 stay open there, apart from the first half of question 6, which R4 settles. Source: their test of the app, December 2026. Nothing here is built yet.

J+S and the NDS export are the core of GeTu: a club uses it to get its J+S subsidies right. The terms are in [NDS export notes](reference.md).

## Today

- A J+S course has a name, an NDS course number, a period and a set of **groups** (`js_course_group`). Its members are the groups' gymnasts and regular coaches, and everyone recorded as present or as Leitung in those groups during the period.
- Attendance is one entry per person per day, in one group. Any active gymnast can be recorded in another group on a date (shown as moved); the entry carries that group.
- The AWK export writes the session's **facility name** (for example «Halle 4») as ORT, and only a group's earliest session per day.
- FUNKTION is `Leiter/in` for every leader. The coach function (Leiter/in or Hilfsleiter/in) is set per person, copied into each saved Leitung (per day and group), and read by pay and by the course member list.

## R1. The place is the course's locality

According to the J+S coach, NDS asks for a locality (Ortschaft) when a course is created, and ORT in the AWK file must match it. A facility name does not. This is not in the [reference](reference.md) yet and needs checking against the AWK specification.

Options:

- **A. A place on the course.** The J+S coach enters it with the course (Admin › J+S), and the export uses it for every line. This matches NDS, where the place belongs to the course.
- **B. A locality on each facility.** The export writes the facility's locality. Each line follows the hall it was held in, but a course with halls in two localities would export two places.

Proposal: A. The export refuses to run for a course that has no place, and names the course. Data class of the new field: structure.

## R2. A course covers sessions, not groups

How a club's courses can be cut (here with the Trainings Jugend, Aktive and VGT, Vereinsgeräteturnen):

- Course 1 covers every session from 18:30 to 20:00, with everyone in it, including members of Aktive who train there.
- Course 2 covers the sessions from 20:00 to 21:30 and the Saturday session of Aktive.

So a course is defined by the sessions it covers, by time of day and day of the week, not by groups. Today's model cannot express this:

- The group is the unit: putting the Aktive group into course 1 also puts its 20:00 and Saturday sessions there. A member of Aktive reaches course 1 only by being recorded in a youth group that day, and then drops out of their own group's session.
- A person who trains from 18:30 to 21:30 belongs in both courses on the same day, but attendance holds one entry per person per day.
- The export takes only a group's earliest session per day.

Proposal: a course covers **weekly training times** (a Training, a weekday and a start time). Its participants are the people recorded as present in those sessions. This needs attendance per session instead of per day: a schema change in the API and in all three clients, with a migration of the existing days.

The J+S coach suggests binding Trainings (such as «Tu Jugend») to a course instead of participant lists. They will explain the use case they have in mind. That is the coarser form of the same idea, and it fits only if every session of a Training belongs to the same course.

## R3. Length of an activity

According to the J+S coach, a training activity lasts at most 90 minutes. That is why the evening is split into two courses. Today the export rounds a session's length to the nearest allowed value, up to 300 minutes ([reference](reference.md), «Nutzergruppe»). This needs checking against the AWK specification: is 90 minutes a J+S rule for Training, or a rule of the course's Nutzergruppe? If R2 is built and the plan holds two sessions, a long evening becomes two activities on its own; a single 18:30–21:30 session still exports as one 180-minute activity.

## R4. Leader function

Internal pay is correct only if every leader has the right function (Leiter/in or Hilfsleiter/in), and today the function is set per person. Questions:

- Can a person be Leiter/in in one course and Hilfsleiter/in in another? If so, the function belongs to the person in the course, not to the person.
- How does NDS want Hilfsleiter/innen in the AWK file? This is open item 2 in [reference](reference.md).

## Questions for the J+S coach

1. R1: must ORT match the course's locality (source?), and does one place per course always hold, or are there courses held in two localities?
2. R2: is the cut always by time of day, or sometimes by group? Does the 18:30 course really take in every member of Aktive who trains then?
3. R2: the use case behind «Trainings instead of participant lists».
4. R2: should a session that belongs to no course be exported, warned about, or ignored?
5. R3: where does the 90-minute limit come from, and does it apply to every course?
6. R4: the function per course or per person, and how Hilfsleiter/innen appear in NDS.
7. The official AWK specification and template file, to close «To verify» in the [reference](reference.md).
