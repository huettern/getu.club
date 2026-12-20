import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect } from "node:http2";
import type { PushMessage, PushTransport } from "./fcm.js";

export type ApnsConfig = { keyFile: string; keyId: string; teamId: string; topic: string; sandbox: boolean };
/** One HTTP/2 POST; injectable so tests stay offline. */
export type ApnsRequest = (origin: string, path: string, headers: Record<string, string>, body: string) => Promise<{ status: number; body: string }>;

const b64 = (x: string) => Buffer.from(x).toString("base64url");

const h2: ApnsRequest = (origin, path, headers, body) => new Promise((resolve, reject) => {
  const c = connect(origin);
  c.on("error", reject);
  const r = c.request({ ":method": "POST", ":path": path, ...headers });
  let status = 0, text = "";
  r.on("response", (h) => { status = Number(h[":status"]); });
  r.on("data", (d) => { text += d; });
  r.on("end", () => { c.close(); resolve({ status, body: text }); });
  r.on("error", (e) => { c.close(); reject(e); });
  r.setTimeout(15_000, () => r.close());
  r.end(body);
});

/** Apple Push Notification service (APNs) over HTTP/2, with a provider JSON Web Token (JWT) signed with ES256 from the .p8 key by Node crypto and cached for about 50 minutes; no dependency. Node's fetch is HTTP/1.1 only, which APNs refuses. */
export function apnsTransport(cfg: ApnsConfig, send: ApnsRequest = h2): PushTransport {
  const key = readFileSync(cfg.keyFile, "utf8");
  const origin = cfg.sandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  let jwt: { token: string; at: number } | null = null;
  const provider = () => {
    if (jwt && Date.now() - jwt.at < 50 * 60_000) return jwt.token;
    const head = `${b64(JSON.stringify({ alg: "ES256", kid: cfg.keyId }))}.${b64(JSON.stringify({ iss: cfg.teamId, iat: Math.floor(Date.now() / 1000) }))}`;
    const sig = createSign("SHA256").update(head).sign({ key, dsaEncoding: "ieee-p1363" }).toString("base64url");
    jwt = { token: `${head}.${sig}`, at: Date.now() };
    return jwt.token;
  };
  return async (m) => {
    const r = await send(origin, `/3/device/${m.token}`, {
      authorization: `bearer ${provider()}`, "apns-topic": cfg.topic, "apns-push-type": "alert", "apns-priority": "10", "content-type": "application/json",
    }, JSON.stringify({ ...m.data, aps: { alert: { title: m.title, body: m.body }, sound: "default" } }));
    if (r.status === 200) return "ok";
    if (r.status === 410 || /BadDeviceToken|Unregistered/.test(r.body)) return "unregistered";
    throw new Error(`APNs answered ${r.status}: ${r.body.slice(0, 200)}`);
  };
}

/** Routes by the token's platform. A platform without a sender is skipped (logged once per platform, tokens kept): the reminder counts as sent only if another token delivered, so nothing is lost or burst once the sender is configured. */
export const routePush = (fcm: PushTransport | null, apns: PushTransport | null, log: (s: string) => void = console.log): PushTransport => {
  const warned = new Set<string>();
  return async (m: PushMessage) => {
    const platform = m.platform ?? "android";
    const send = platform === "ios" ? apns : fcm;
    if (send) return send(m);
    if (!warned.has(platform)) { warned.add(platform); log(`${platform === "ios" ? "APNs" : "FCM"} not configured, skipping ${platform} devices`); }
    return "skipped";
  };
};
