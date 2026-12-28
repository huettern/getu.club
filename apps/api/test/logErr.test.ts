import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { s = await setup(); });
afterAll(() => s.close());

describe("database errors in the log", () => {
  it("keep names and stack, and no value: a unique violation's e-mail address is in no line", async () => {
    let out = "";
    const app = buildApp(s.appDb, { ...s.cfg, logStream: new Writable({ write: (chunk, _e, done) => { out += chunk; done(); } }) });
    const email = "doppelt@example.test";
    const insert = () => s.appDb.query("INSERT INTO account (email) VALUES ($1)", [email]);
    await insert();
    const violation = await insert().catch((e) => e);
    expect(violation.detail).toContain(email);
    app.get("/logged", async (req) => { req.log.error(violation); req.log.error({ err: violation }, violation.detail); return {}; });
    // the message itself holds the value, and the error handler logs this one
    app.get("/thrown", async () => { await s.appDb.query(`DO $$ BEGIN RAISE '${email}'; END $$`); });
    expect((await app.inject("/logged")).statusCode).toBe(200);
    expect((await app.inject("/thrown")).statusCode).toBe(500);
    await app.close();
    expect(out).not.toContain(email);
    const errs = out.split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.err);
    expect(errs).toHaveLength(3);
    expect(errs[0].err).toMatchObject({ code: "23505", table: "account", constraint: expect.any(String), routine: expect.any(String), stack: expect.stringMatching(/^\s+at /) });
    expect(errs[2]).toMatchObject({ msg: "database error", err: { code: "P0001" } });
  });
});
