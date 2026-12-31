import { expect, test } from "vitest";
import { buildApp, logReq } from "../src/app.js";

test("request log carries no token or query", () => {
  const route = logReq({ method: "GET", url: "/api/v2/auth/invites/SECRET?x=1", routeOptions: { url: "/api/v2/auth/invites/:token" }, headers: {} });
  expect(route.url).toBe("/api/v2/auth/invites/:token");
  for (const url of ["/api/v2/auth/invites/SECRET", "/api/v1/auth/invites/SECRET?k=SECRET", "/api/v1/me/devices/SECRET", "/api/v2/auth/join-links/SECRET/confirm"]) {
    expect(JSON.stringify(logReq({ method: "POST", url, headers: {} }))).not.toContain("SECRET");
  }
  expect(logReq({ method: "DELETE", url: "/api/v1/me/devices/SECRET", headers: {} }).url).toBe("/api/v1/me/devices/:token");
  expect(logReq({ method: "GET", url: "/x?token=SECRET", headers: {} }).url).toBe("/x");
  // the logger must use it: pino keeps its serializers under this symbol
  const app = buildApp({} as any, { appEnv: "dev" } as any);
  expect((app.log as any)[Symbol.for("pino.serializers")].req).toBe(logReq);
});
