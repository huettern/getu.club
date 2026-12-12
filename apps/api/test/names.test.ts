import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withClub } from "../src/db.js";
import { buildSheet } from "../src/nds.js";
import { lockNames } from "../src/people.js";
import { as, setup } from "./helpers.js";

const URL_ = process.env.TEST_DATABASE_URL ?? "postgres://getu_test:getu_test@127.0.0.1:54329/getu_test";
let s: Awaited<ReturnType<typeof setup>>;
let own: pg.Pool; // the owner without a club scope
let lea: Awaited<ReturnType<typeof as>>;

beforeAll(async () => {
  s = await setup();
  own = new pg.Pool({ connectionString: URL_, options: `-c search_path=${(await s.db.query("SELECT current_schema() AS s")).rows[0].s}` });
  lea = await as(s.app, "lea");
});
afterAll(async () => {
  await own.end();
  await s.close();
});

/** Inserts people the way the v2 API does (display name = first name; the statement trigger fixes it) in the preset club. */
const put = async (...people: [string, string][]) => { for (const [f, l] of people) await s.db.query("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ($1, $1, $2, '{coach}', 'Tu')", [f, l]); };
const shown = async (first: string) => (await s.db.query("SELECT name FROM person WHERE lower(first_name) = lower($1) OR first_name = $1 ORDER BY first_name, last_name", [first])).rows.map((r) => r.name as string);
const parts = async (name: string) => (await s.db.query("SELECT first_name, last_name FROM person WHERE name = $1", [name])).rows[0];

describe("the display name rule", () => {
  it("shows the first name alone, or the shortest distinguishing start of the last name", async () => {
    await put(["Mia", "Roth"]);
    expect(await shown("Mia")).toEqual(["Mia"]);
    await put(["Noa", "Zimmer"], ["Noa", "Meier"]);
    expect((await shown("Noa")).sort()).toEqual(["Noa M.", "Noa Z."]);
    await put(["Ida", "Zimmer"], ["Ida", "Zürcher"]);
    expect((await shown("Ida")).sort()).toEqual(["Ida Zi.", "Ida Zü."]);
    // a last name that is the prefix of another: no dot when the prefix is the whole name
    await put(["Ynes", "Zi"], ["Ynes", "Zimmer"]);
    expect((await shown("Ynes")).sort()).toEqual(["Ynes Zi", "Ynes Zim."]);
  });

  it("shows an empty last name as the first name alone, and identical full names both in full", async () => {
    await put(["Evo", ""], ["Evo", "Keller"]);
    expect((await shown("Evo")).sort()).toEqual(["Evo", "Evo K."]);
    await put(["Uma", "Roth"], ["Uma", "Roth"]);
    expect(await shown("Uma")).toEqual(["Uma Roth", "Uma Roth"]);
  });

  it("compares case-insensitively and by NFKC, and keeps the case of what it shows", async () => {
    await put(["ELI", "Brandt"], ["eli", "Bauer"]);
    expect((await shown("eli")).sort()).toEqual(["ELI Br.", "eli Ba."]);
    await put(["Ａnja", "Müller"], ["Anja", "Meier"]); // a full-width A is the same first name
    expect((await s.db.query("SELECT name FROM person WHERE last_name IN ('Müller', 'Meier') AND first_name ILIKE '%nja' ORDER BY last_name")).rows.map((r) => r.name)).toEqual(["Anja Me.", "Ａnja Mü."]);
  });

  it("shortens the other names when a person is deleted", async () => {
    await put(["Kai", "Berger"], ["Kai", "Lang"]);
    expect((await shown("Kai")).sort()).toEqual(["Kai B.", "Kai L."]);
    await s.db.query("DELETE FROM person WHERE first_name = 'Kai' AND last_name = 'Berger'");
    expect(await shown("Kai")).toEqual(["Kai"]);
  });

  it("is computed inside one club, and nothing happens without a club", async () => {
    const other = (await own.query("INSERT INTO club (slug, name) VALUES ('names-b', 'Names B') RETURNING id")).rows[0].id as string;
    const ins = (club: string, last: string) => own.query("INSERT INTO person (club_id, name, first_name, last_name, roles, section) VALUES ($1, 'Sia', 'Sia', $2, '{coach}', 'Tu')", [club, last]);
    await ins(s.clubId, "Alt");
    await ins(other, "Berg");
    await ins(other, "Cole");
    // inserted without app.club_id: the statement trigger has no club and leaves every name as written
    expect((await own.query("SELECT name FROM person WHERE first_name = 'Sia'")).rows.map((r) => r.name)).toEqual(["Sia", "Sia", "Sia"]);
    expect((await own.query("SELECT person_display_names(NULL)")).rowCount).toBe(1);
    expect((await own.query("SELECT name FROM person WHERE first_name = 'Sia'")).rows.map((r) => r.name)).toEqual(["Sia", "Sia", "Sia"]);
    // on the owner connection each club is computed alone: «Sia Alt» is not disambiguated by the other club's Sias
    await own.query("SELECT person_display_names($1)", [s.clubId]);
    await own.query("SELECT person_display_names($1)", [other]);
    expect((await own.query("SELECT club_id = $1 AS mine, name FROM person WHERE first_name = 'Sia' ORDER BY name", [s.clubId])).rows).toEqual([
      { mine: true, name: "Sia" }, { mine: false, name: "Sia B." }, { mine: false, name: "Sia C." }]);
  });
});

describe("calling the function directly", () => {
  it("keeps the full last names, is idempotent, and leaves the flag off", async () => {
    await put(["Zed", "Aberdeen"], ["Zed", "Bergmann"]);
    const before = (await own.query("SELECT id, xmin::text AS x FROM person WHERE first_name = 'Zed' ORDER BY id")).rows;
    const c = await own.connect();
    try {
      await c.query("SELECT person_display_names($1)", [s.clubId]); // all names already match: no row is written
      expect((await c.query("SELECT current_setting('getu.names_sync', true) AS f")).rows[0].f).not.toBe("on");
    } finally {
      c.release();
    }
    expect((await own.query("SELECT id, xmin::text AS x FROM person WHERE first_name = 'Zed' ORDER BY id")).rows).toEqual(before);
    expect((await own.query("SELECT name, last_name FROM person WHERE first_name = 'Zed' ORDER BY last_name")).rows).toEqual([{ name: "Zed A.", last_name: "Aberdeen" }, { name: "Zed B.", last_name: "Bergmann" }]);
    // a stale display name written with the flag on (so nothing splits it): the direct call repairs it and leaves the parts alone
    const t = await own.connect();
    try {
      await t.query("BEGIN");
      await t.query("SELECT set_config('getu.names_sync', 'on', true)");
      await t.query("UPDATE person SET name = 'stale' WHERE first_name = 'Zed' AND last_name = 'Aberdeen'");
      await t.query("COMMIT");
    } finally {
      t.release();
    }
    await own.query("SELECT person_display_names($1)", [s.clubId]);
    expect((await own.query("SELECT name, last_name FROM person WHERE first_name = 'Zed' ORDER BY last_name")).rows).toEqual([{ name: "Zed A.", last_name: "Aberdeen" }, { name: "Zed B.", last_name: "Bergmann" }]);
  });

  it("is not left on after a statement, nor after an error inside a savepoint", async () => {
    const flag = async (c: pg.PoolClient) => (await c.query("SELECT current_setting('getu.names_sync', true) AS f")).rows[0].f as string | null;
    await own.query("ALTER TABLE person ADD CONSTRAINT names_test_boom CHECK (name NOT LIKE '% Q.')");
    const c = await own.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.club_id', $1, true)", [s.clubId]);
      await c.query("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ('Pax', 'Pax', 'Rask', '{coach}', 'Tu')");
      expect(await flag(c)).not.toBe("on");
      await c.query("SAVEPOINT a");
      // the recompute writes «Pax Q.», which the check refuses while the flag is on
      await expect(c.query("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ('Pax', 'Pax', 'Quinn', '{coach}', 'Tu')")).rejects.toMatchObject({ code: "23514" });
      await c.query("ROLLBACK TO a");
      expect(await flag(c)).not.toBe("on");
      await c.query("ROLLBACK");
    } finally {
      c.release();
      await own.query("ALTER TABLE person DROP CONSTRAINT names_test_boom");
    }
  });
});

describe("writes of the previous tag and v1", () => {
  it("fills first and last name from an insert and a rename that set only name", async () => {
    await s.db.query("INSERT INTO person (name, roles, section) VALUES ('Vera Lindt Hof', '{coach}', 'Tu')");
    expect(await parts("Vera")).toEqual({ first_name: "Vera", last_name: "Lindt Hof" });
    await s.db.query("UPDATE person SET name = 'Vera Neu' WHERE first_name = 'Vera'");
    expect(await parts("Vera")).toEqual({ first_name: "Vera", last_name: "Neu" });
  });

  it("splits on any whitespace and trims", async () => {
    await s.db.query("INSERT INTO person (name, roles, section) VALUES (E'  Gil\\t Anders \\n Frei  ', '{coach}', 'Tu')");
    expect(await parts("Gil")).toEqual({ first_name: "Gil", last_name: "Anders Frei" });
  });

  it("a v1 PATCH that sends the display, first or full name in any case keeps the last name", async () => {
    const made = (await lea("POST", "/people", { name: "Wanda Frei", roles: ["coach"] })).json();
    expect(made.name).toBe("Wanda");
    await s.db.query("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ('Wanda', 'Wanda', 'Weber', '{coach}', 'Tu')");
    const shownNow = (await lea("GET", "/people")).json().find((p: any) => p.id === made.id).name; // «Wanda F.»
    expect(shownNow).toBe("Wanda F.");
    for (const sent of [shownNow, "WANDA f.", "Wanda", "wanda", " WANDA FREI "]) {
      expect((await lea("PATCH", `/people/${made.id}`, { name: sent })).statusCode).toBe(200);
      expect((await s.db.query("SELECT last_name FROM person WHERE id = $1", [made.id])).rows[0].last_name, sent).toBe("Frei");
    }
    expect((await lea("PATCH", `/people/${made.id}`, { name: "Wanda Neu" })).statusCode).toBe(200);
    expect((await s.db.query("SELECT last_name FROM person WHERE id = $1", [made.id])).rows[0].last_name).toBe("Neu");
  });
});

describe("concurrent writers of one club", () => {
  const sleep = "SELECT pg_sleep(0.3)";
  it("two parallel inserts of the same first name both end disambiguated", async () => {
    const add = (last: string) => withClub(s.appDb, s.clubId, async (c) => {
      await c.query("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ('Tia', 'Tia', $1, '{coach}', 'Tu')", [last]);
      await c.query(sleep);
    });
    await Promise.all([add("Xander"), add("Yoder")]);
    expect((await shown("Tia")).sort()).toEqual(["Tia X.", "Tia Y."]);
  });

  it("an insert and a rename in parallel both commit without a deadlock", async () => {
    await put(["Uli", "Aaa"], ["Uli", "Bbb"]);
    const ins = withClub(s.appDb, s.clubId, async (c) => {
      await c.query("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ('Uli', 'Uli', 'Ccc', '{coach}', 'Tu')");
      await c.query(sleep);
    });
    const ren = withClub(s.appDb, s.clubId, async (c) => {
      await c.query("UPDATE person SET last_name = 'Abc' WHERE first_name = 'Uli' AND last_name = 'Aaa'");
      await c.query(sleep);
    });
    await Promise.all([ins, ren]);
    expect((await shown("Uli")).sort()).toEqual(["Uli A.", "Uli B.", "Uli C."]);
  });
});

describe("a PATCH of a person next to an insert of the same first name", () => {
  it("both succeed without a deadlock", async () => {
    await put(["Hana", "Aaa"], ["Hana", "Bbb"]);
    const id = (await s.db.query("SELECT id FROM person WHERE first_name = 'Hana' AND last_name = 'Aaa'")).rows[0].id as string;
    const ins = withClub(s.appDb, s.clubId, async (c) => {
      await lockNames(c); // the insert's own trigger takes it too; holding it first lets the PATCH start its row lock meanwhile
      await c.query("SELECT pg_sleep(0.3)");
      await c.query("INSERT INTO person (name, first_name, last_name, roles, section) VALUES ('Hana', 'Hana', 'Aab', '{coach}', 'Tu')");
    });
    const patch = new Promise((r) => setTimeout(r, 100)).then(() => lea("PATCH", `/people/${id}`, { name: "Hana Abc" }));
    const [, res] = await Promise.all([ins, patch]);
    expect(res.statusCode).toBe(200);
    expect((await shown("Hana")).sort()).toEqual(["Hana Aa.", "Hana Ab.", "Hana B."]);
  });
});

describe("people created through the API", () => {
  it("addMember and createClub give the new person a display name and parts", async () => {
    const platform = await as(s.app, "lea", "v2");
    const club = (await platform("POST", "/platform/clubs", { slug: "names-c", name: "Names C", adminEmail: "cleo@getu.test", adminFirstName: "Cleo", adminLastName: "Brandt", features: [] }));
    expect(club.statusCode).toBe(201);
    const cid = club.json().id as string;
    const add = await platform("POST", `/platform/clubs/${cid}/members`, { email: "dora@getu.test", firstName: "Dora", lastName: "Egli", role: "coach", send: false });
    expect(add.statusCode).toBe(201);
    expect((await own.query("SELECT name, first_name, last_name FROM person WHERE club_id = $1 ORDER BY first_name", [cid])).rows).toEqual([
      { name: "Cleo", first_name: "Cleo", last_name: "Brandt" }, { name: "Dora", first_name: "Dora", last_name: "Egli" }]);
    const v1 = await (await as(s.app, "lea"))("POST", "/platform/clubs", { slug: "names-d", name: "Names D", adminEmail: "finn@getu.test", adminName: "Finn Gerber", features: [] });
    expect(v1.statusCode).toBe(201);
    expect((await own.query("SELECT name, first_name, last_name FROM person WHERE club_id = $1", [v1.json().id])).rows).toEqual([{ name: "Finn", first_name: "Finn", last_name: "Gerber" }]);
  });
});

describe("v2 people routes take the parts", () => {
  it("creates and renames with firstName and lastName, trims, and refuses empty or partial names", async () => {
    const v2 = await as(s.app, "lea", "v2");
    const made = await v2("POST", "/people", { firstName: " Nolan ", lastName: " Odermatt ", roles: ["coach"] });
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ name: "Nolan", firstName: "Nolan", lastName: "Odermatt" });
    expect((await v2("POST", "/people", { firstName: "  ", lastName: "X", roles: ["coach"] })).statusCode).toBe(400);
    expect((await v2("POST", "/people", { name: "Nolan X", roles: ["coach"] })).statusCode).toBe(400);
    const second = (await v2("POST", "/people", { firstName: "Nolan", lastName: "Pfister", roles: ["coach"] })).json();
    expect(second.name).toBe("Nolan P.");
    const ren = await v2("PATCH", `/people/${made.json().id}`, { lastName: "Peter" });
    expect(ren.json()).toMatchObject({ firstName: "Nolan", lastName: "Peter", name: "Nolan Pe." });
    expect((await v2("PATCH", `/people/${made.json().id}`, { lastName: "" })).statusCode).toBe(400);
    const group = (await v2("GET", "/groups")).json()[0].id;
    const part = await v2("POST", "/participants", { firstName: "Olga", lastName: "Quade", groupIds: [group] });
    expect(part.statusCode).toBe(201);
    expect(part.json()).toMatchObject({ name: "Olga", firstName: "Olga", lastName: "Quade" });
    // v1 shows the display name and no parts
    expect(Object.keys((await (await as(s.app, "lea"))("GET", "/people")).json()[0])).not.toContain("firstName");
  });
});

describe("files use the parts", () => {
  it("the sheet export writes Nachname and Vorname from the columns", async () => {
    await put(["Rhea", "Lang Stolz"]);
    const gid = (await s.db.query("SELECT id FROM training_group LIMIT 1")).rows[0].id;
    await s.db.query("INSERT INTO attendance_group (date, group_id) VALUES ('2026-01-05', $1)", [gid]);
    await s.db.query("INSERT INTO attendance (date, person_id, group_id) SELECT '2026-01-05', id, $1 FROM person WHERE first_name = 'Rhea'", [gid]);
    const rows = await buildSheet(s.db, "2026-01-05", "2026-01-05");
    expect(rows.map((r) => r.slice(8, 11))).toContainEqual(["Lang Stolz", "Rhea", "anwesend"]);
  });
});
