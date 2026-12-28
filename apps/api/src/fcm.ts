import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

export type PushMessage = { token: string; platform?: "android" | "ios"; title: string; body: string; data: Record<string, string> };
/** Resolves "ok", "unregistered" when the token is dead (the caller deletes it), or "skipped" when no sender exists for the platform; throws on any other failure. */
export type PushTransport = (m: PushMessage) => Promise<"ok" | "unregistered" | "skipped">;

const b64 = (x: string) => Buffer.from(x).toString("base64url");

/** Firebase Cloud Messaging (FCM) HTTP v1, with a service-account JSON Web Token (JWT) signed by Node crypto (no Firebase SDK). The access token is cached until shortly before it expires. */
export function fcmTransport(file: string, fetchFn: typeof fetch = fetch): PushTransport {
  const sa = JSON.parse(readFileSync(file, "utf8")) as { client_email: string; private_key: string; project_id: string; token_uri?: string };
  const tokenUri = sa.token_uri ?? "https://oauth2.googleapis.com/token";
  let access: { token: string; until: number } | null = null;
  const accessToken = async () => {
    if (access && access.until > Date.now() + 60_000) return access.token;
    const iat = Math.floor(Date.now() / 1000);
    const head = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: tokenUri, iat, exp: iat + 3600 }))}`;
    const jwt = `${head}.${createSign("RSA-SHA256").update(head).sign(sa.private_key).toString("base64url")}`;
    const r = await fetchFn(tokenUri, { signal: AbortSignal.timeout(15_000), method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }) });
    if (!r.ok) throw new Error(`FCM token request answered ${r.status}`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    access = { token: j.access_token, until: Date.now() + j.expires_in * 1000 };
    return access.token;
  };
  return async (m) => {
    const r = await fetchFn(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
      body: JSON.stringify({ message: { token: m.token, notification: { title: m.title, body: m.body }, data: m.data, android: { notification: { channel_id: "attendance" } } } }),
    });
    if (r.ok) return "ok";
    const text = await r.text();
    if (r.status === 404 || text.includes("UNREGISTERED")) return "unregistered";
    throw new Error(`FCM answered ${r.status}: ${text.slice(0, 200)}`);
  };
}
