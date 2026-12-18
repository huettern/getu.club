import { expect, test } from "vitest";
import { buildApp } from "../src/app.js";

test("x-forwarded-for is believed only from the trusted peer", async () => {
  const ip = async (trustProxy: string) => {
    const app = buildApp({} as any, { appEnv: "test", trustProxy } as any);
    app.get("/ip", async (req) => req.ip);
    return (await app.inject({ url: "/ip", headers: { "x-forwarded-for": "203.0.113.9" }, remoteAddress: "127.0.0.1" })).body;
  };
  expect(await ip("127.0.0.1")).toBe("203.0.113.9");
  expect(await ip("")).toBe("127.0.0.1");
  expect(await ip("172.30.10.3")).toBe("127.0.0.1");
});
