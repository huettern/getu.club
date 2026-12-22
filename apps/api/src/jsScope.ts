// Leaf module of the J+S (Jugend+Sport) course scope (ADR 0015), imported by js, nds, attendance and rules.
import type { Q } from "./db.js";

/** A session `x` is in course `c` when its date is in the period and its slot (training, weekday, start time: those of its training time, else its own) is one of the course's times. Every reader of the course scope uses this. */
export const covers = (x: string, c: string) =>
  `(${x}.date BETWEEN ${c}.date_from AND ${c}.date_to AND EXISTS (SELECT 1 FROM js_course_time jct LEFT JOIN training_time jtt ON jtt.id = ${x}.training_time_id
     WHERE jct.course_id = ${c}.id AND jct.training_id = ${x}.training_id AND jct.weekday = COALESCE(jtt.weekday, extract(isodow FROM ${x}.date)::int) AND jct.start_time = COALESCE(jtt.start_time, ${x}.start_time)))`;
/** The same for the course with the id `id` (SQL expression or parameter). */
export const coveredBy = (x: string, id: string) => `EXISTS (SELECT 1 FROM js_course jcc WHERE jcc.id = ${id} AND ${covers(x, "jcc")})`;

/** Two active courses with overlapping periods that cover the same time of the training (the rule `check` in `js.ts` applies to a course write). */
export const courseClash = async (q: Q, trainingId: string, weekday: number, start: string) => (await q.query(
  `SELECT 1 FROM js_course a JOIN js_course_time at ON at.course_id = a.id JOIN js_course_time bt ON bt.training_id = at.training_id AND bt.weekday = at.weekday AND bt.start_time = at.start_time AND bt.course_id <> a.id
   JOIN js_course b ON b.id = bt.course_id WHERE at.training_id = $1 AND at.weekday = $2 AND at.start_time = $3 AND NOT a.archived AND NOT b.archived AND a.date_from <= b.date_to AND a.date_to >= b.date_from LIMIT 1`, [trainingId, weekday, start])).rowCount! > 0;
