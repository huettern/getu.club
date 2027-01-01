import { lookup as dnsLookup } from "node:dns";
import type { IncomingHttpHeaders } from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { FeedError } from "./feedParse.js";

// The server opens a link that a user typed, from beside the database and inside a home network (ADR 0032 decision 5): only public addresses over https.

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_MS = 15_000;
const MAX_REDIRECTS = 3;

const list = (family: "ipv4" | "ipv6", subnets: [string, number][]) => {
  const b = new BlockList();
  for (const [net, bits] of subnets) b.addSubnet(net, bits, family);
  return b;
};
// The IANA special-purpose registries: this network, private, carrier-grade NAT, loopback, link-local, documentation, benchmarking, multicast and reserved.
const PRIVATE_V4 = list("ipv4", [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]]);
// Only global unicast is public in IPv6, which leaves out loopback, IPv4-mapped, NAT64 (64:ff9b::), unique local, link-local and multicast; inside it the protocol range with Teredo, documentation and 6to4 carry no public host.
const GLOBAL_V6 = list("ipv6", [["2000::", 3]]);
const SPECIAL_V6 = list("ipv6", [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]);

export const isPublicAddress = (address: string) => {
  const family = isIP(address);
  if (family === 4) return !PRIVATE_V4.check(address, "ipv4");
  return family === 6 && GLOBAL_V6.check(address, "ipv6") && !SPECIAL_V6.check(address, "ipv6");
};

/** The link as it is opened, or `not_allowed`: https on port 443 without user name and password; `webcal://` is https. */
export function checkUrl(link: string): URL {
  let url: URL;
  try { url = new URL(link.trim().replace(/^webcals?:\/\//i, "https://")); } catch { throw new FeedError("not_allowed"); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || url.port || url.username || url.password || !host || (isIP(host) && !isPublicAddress(host))) throw new FeedError("not_allowed");
  return url;
}

/** The lookup the socket itself uses, so the checked address is the one connected to (no second lookup that could answer differently, «DNS rebinding»). */
const publicLookup: LookupFunction = (host, options, done) => {
  dnsLookup(host, { ...options, all: true }, (err, addresses) => {
    if (err) return done(err, "", 4);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return done(new FeedError("not_allowed"), "", 4);
    if (options.all) (done as (e: null, a: typeof addresses) => void)(null, addresses);
    else done(null, addresses[0].address, addresses[0].family);
  });
};

export type FeedResponse = { status: number; headers: IncomingHttpHeaders; body: AsyncIterable<Buffer> & { destroy?: () => void } };
export type Get = (url: URL, signal: AbortSignal) => Promise<FeedResponse>;

const httpsGet: Get = (url, signal) => new Promise((resolve, reject) => {
  https.get(url, { signal, agent: false, lookup: publicLookup, headers: { accept: "text/calendar, */*;q=0.1", "accept-encoding": "identity", "user-agent": "GeTu.club" } },
    (res) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res })).on("error", reject);
});

/** The text behind a link. Every failure is a `FeedError` with a fixed code, so neither the link nor the answer reaches a log or a user. `get` is the seam for tests. */
export async function fetchFeed(link: string, get: Get = httpsGet): Promise<string> {
  const signal = AbortSignal.timeout(MAX_MS); // One deadline over all redirects.
  let url = checkUrl(link);
  try {
    for (let redirects = 0; ; redirects++) {
      const res = await get(url, signal);
      try {
        if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location && redirects < MAX_REDIRECTS) {
          url = checkUrl(new URL(res.headers.location, url).href);
          continue;
        }
        if (res.status !== 200) throw new FeedError("http_status");
        // Refused, so that the size limit counts what is kept in memory.
        if ((res.headers["content-encoding"] ?? "identity") !== "identity") throw new FeedError("not_ics");
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of res.body) {
          if ((size += chunk.length) > MAX_BYTES) throw new FeedError("too_large");
          chunks.push(chunk);
        }
        return Buffer.concat(chunks).toString("utf8");
      } finally {
        res.body.destroy?.();
      }
    }
  } catch (e) {
    throw e instanceof FeedError ? e : new FeedError("unreachable");
  }
}
