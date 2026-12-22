import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLogin, setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => void (s = await setup()));
afterAll(() => s.close());

const post = (v: "v1" | "v2", login: string) =>
  s.app.inject({ method: "POST", url: `/api/${v}/auth/session`, payload: { login, password: "getu-dev" }, headers: { "x-forwarded-for": "10.9.9.9" } });
const get = (v: "v1" | "v2", r: Awaited<ReturnType<typeof post>>) =>
  s.app.inject({ method: "GET", url: `/api/${v}/me`, cookies: { getu_session: r.cookies.find((c) => c.name === "getu_session")!.value } });

describe("Me.accountId", () => {
  it("one club: accountId is the account, id the person; v1 has none", async () => {
    const { id, accountId } = await addLogin(s.db, { username: "one", email: "one@getu.test", verified: true });
    const r = await post("v2", "one@getu.test");
    for (const me of [r.json(), (await get("v2", r)).json()]) expect(me).toMatchObject({ accountId, id });
    expect(id).not.toBe(accountId);
    const r1 = await post("v1", "one@getu.test");
    expect((await get("v1", r1)).json()).not.toHaveProperty("accountId");
  });

  it("no club chosen: accountId = id", async () => {
    const { accountId } = await addLogin(s.db, { username: "two", email: "two@getu.test", verified: true });
    const b = (await s.db.query("INSERT INTO club (slug, name) VALUES ('me-acc-b', 'B') RETURNING id")).rows[0].id;
    await s.db.query("INSERT INTO person (club_id, name, account_id, roles, section) VALUES ($1, 'Two', $2, '{coach}', 'Tu')", [b, accountId]);
    const r = await post("v2", "two@getu.test");
    expect(r.json()).toMatchObject({ id: accountId, accountId, club: null });
    expect((await get("v2", r)).json()).toMatchObject({ id: accountId, accountId });
  });
});
