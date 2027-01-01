import pg from "pg";
import { buildApp, guardPool } from "./app.js";
import { backupRecipients, startBackupTimer } from "./backup.js";
import { purgePlatformAudit } from "./audit.js";
import { purgeDeletedClubs } from "./clubs.js";
import { purgeClosedAcceptances } from "./crypto.js";
import { startCalendarFeedWorker } from "./calendarFeeds.js";
import { assertPreloginSecret, purgeRegistrations } from "./auth.js";
import { purgeFeedback, sealStoredFeedback } from "./feedback.js";
import { purgeJoins } from "./join.js";
import { pruneLogs, startGrantWorker } from "./support.js";
import { logErr, prepareDatabase } from "./db.js";
import { assertMailGuard, purgeMail, setTransport, smtpTransport, startMailWorker } from "./mail.js";
import { fcmTransport } from "./fcm.js";
import { apnsTransport, routePush } from "./apns.js";
import { purgeParticipantAbsences, purgePushSent, setPushTransport, startReminderWorker } from "./reminders.js";
import { seed } from "./seed.js";

const appEnv = process.env.APP_ENV ?? "";
if (!["dev", "test", "prod"].includes(appEnv)) {
  console.error('APP_ENV must be "dev", "test" or "prod".');
  process.exit(1);
}
const publicUrl = process.env.PUBLIC_URL ?? "http://localhost:8080";
const feedbackPk = (process.env.FEEDBACK_PK ?? "").toLowerCase();
// the owner connection migrates, seeds and dumps; requests and workers connect as getu_app, which row-level security binds.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const appPool = new pg.Pool({ connectionString: process.env.DATABASE_APP_URL ?? process.env.DATABASE_URL });
guardPool(pool);
guardPool(appPool);

try {
  await prepareDatabase(pool, appEnv);
  if (process.env.SEED_ON_START === "true") await seed(pool);
  // Before listening, so no request sees a plaintext row once the key is set.
  if (feedbackPk) console.log(`FEEDBACK_PK is set: sealed ${await sealStoredFeedback(pool, feedbackPk)} stored feedback rows.`);
  const role = (await appPool.query("SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user")).rows[0];
  if (role.bypass && appEnv === "prod") throw new Error("Refusing to run: the request path (DATABASE_APP_URL) must connect as a role without superuser and BYPASSRLS.");
} catch (e) {
  console.error(String(e));
  process.exit(1);
}

const backupDir = process.env.BACKUP_DIR ?? "/backups";
const cfg = {
  appEnv, publicUrl, backupDir,
  version: process.env.APP_VERSION ?? "dev",
  buildDate: process.env.APP_BUILD_DATE ?? "",
  trustProxy: process.env.TRUST_PROXY ?? "",
  preloginSecret: process.env.PRELOGIN_SECRET ?? "",
  feedbackPk,
  supportPk: (process.env.SUPPORT_PK ?? "").toLowerCase(),
  dump: ["pg_dump", "-Fc", "--dbname", process.env.DATABASE_URL ?? ""],
  backupRecipients: [] as string[],
  mailEnabled: process.env.MAIL_ENABLED === "true",
  smtpHost: process.env.SMTP_HOST ?? "",
  smtpPort: Number(process.env.SMTP_PORT ?? 587),
  smtpUser: process.env.SMTP_USER ?? "",
  smtpPassword: process.env.SMTP_PASSWORD ?? "",
  mailFrom: process.env.MAIL_FROM ?? "",
};
try {
  cfg.backupRecipients = backupRecipients(process.env.BACKUP_AGE_RECIPIENT);
  assertMailGuard(cfg);
  assertPreloginSecret(cfg);
} catch (e) {
  console.error(String(e));
  process.exit(1);
}
if (cfg.mailEnabled) {
  setTransport(smtpTransport(cfg));
  startMailWorker(appPool, cfg);
}
startBackupTimer(appPool, cfg);
// Hourly, on the owner connection: the API role cannot delete proofs of acceptance.
setInterval(() => purgeClosedAcceptances(pool, new Date()).catch((e) => console.error("acceptance purge:", logErr(e))), 3600_000).unref();
setInterval(() => purgeMail(pool, new Date()).catch((e) => console.error("mail purge:", logErr(e))), 3600_000).unref();
setInterval(() => purgeRegistrations(pool, new Date()).catch((e) => console.error("registration purge:", logErr(e))), 3600_000).unref();
setInterval(() => purgeJoins(pool, new Date()).catch((e) => console.error("join purge:", logErr(e))), 3600_000).unref();
setInterval(() => purgeDeletedClubs(pool, new Date()).catch((e) => console.error("club deletion:", logErr(e))), 3600_000).unref();
setInterval(() => purgeFeedback(pool, new Date()).catch((e) => console.error("feedback purge:", logErr(e))), 3600_000).unref();
setInterval(() => purgePushSent(pool, new Date()).catch((e) => console.error("push log purge:", logErr(e))), 3600_000).unref();
setInterval(() => purgeParticipantAbsences(pool, new Date()).catch((e) => console.error("planned absence purge:", logErr(e))), 3600_000).unref();
setInterval(() => purgePlatformAudit(pool, new Date()).catch((e) => console.error("platform log purge:", logErr(e))), 3600_000).unref();
// The support logs keep 2 years (spec §9), also on the owner connection; the end of an expired grant is written on the app connection every minute.
setInterval(() => pruneLogs(pool, new Date()).catch((e) => console.error("support log prune:", logErr(e))), 3600_000).unref();
startGrantWorker(appPool);
startCalendarFeedWorker(appPool);
const fcm = process.env.FCM_SERVICE_ACCOUNT_FILE ? fcmTransport(process.env.FCM_SERVICE_ACCOUNT_FILE) : null;
const apns = process.env.APNS_KEY_FILE ? apnsTransport({ keyFile: process.env.APNS_KEY_FILE, keyId: process.env.APNS_KEY_ID ?? "", teamId: process.env.APNS_TEAM_ID ?? "", topic: process.env.APNS_TOPIC ?? "", sandbox: process.env.APNS_SANDBOX === "true" }) : null;
if (!fcm) console.log("FCM_SERVICE_ACCOUNT_FILE is not set: Android reminders are not sent.");
if (!apns) console.log("APNS_KEY_FILE is not set: iOS reminders are not sent.");
if (fcm || apns) {
  setPushTransport(routePush(fcm, apns));
  startReminderWorker(appPool);
}
const app = buildApp(appPool, cfg);
// Node runs as process 1 in the container, where an unhandled SIGTERM does nothing: let open requests finish, then leave.
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => app.close().finally(() => process.exit(0)));
await app.listen({ port: Number(process.env.PORT ?? 3000), host: "0.0.0.0" });
