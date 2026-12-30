import type { Q } from "./db.js";

export const DEFAULTS = {
  sessionDays: 30,
  maxFailedLogins: 5,
  lockMinutes: 15,
  passwordMinLength: 10,
  inviteDays: 7,
  backupEnabled: true,
  backupTime: "03:00",
  backupKeepDays: 14,
  clubName: "TV Musterdorf",
  privacyUrl: "",
  webmasterEmail: "",
  resetMinutes: 60,
  passwordResetEnabled: true,
  usernameLoginUntil: null as string | null, // The migration sets this to today plus 42 days, the end of username login.
};
export type Settings = typeof DEFAULTS;

const int = (minimum: number, maximum: number) => ({ type: "integer", minimum, maximum });
const text = (maxLength: number, minLength = 0) => ({ type: "string", minLength, maxLength });
/** Per-key validation; keep in step with `SettingsPatch` in api/openapi.yaml. */
export const SETTING_PROPS = {
  sessionDays: int(1, 365),
  maxFailedLogins: int(1, 100),
  lockMinutes: int(1, 1440),
  passwordMinLength: int(8, 128),
  inviteDays: int(1, 90),
  backupEnabled: { type: "boolean" },
  backupTime: { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" },
  backupKeepDays: int(1, 365),
  clubName: text(100, 1),
  privacyUrl: { type: "string", maxLength: 500, pattern: "^(https?://\\S+)?$" }, // Only http or https, so the link cannot be a javascript: URL.
  webmasterEmail: text(200),
  resetMinutes: int(5, 1440),
  passwordResetEnabled: { type: "boolean" },
  usernameLoginUntil: { type: ["string", "null"], format: "date" },
};

export const LABELS: Record<keyof Settings, string> = {
  sessionDays: "Sitzungsdauer (Tage)",
  maxFailedLogins: "Sperre nach Fehlversuchen",
  lockMinutes: "Dauer der Sperre (Minuten)",
  passwordMinLength: "Passwort-Mindestlänge",
  inviteDays: "Einmal-Link gültig (Tage)",
  backupEnabled: "Automatische Sicherung",
  backupTime: "Uhrzeit der Sicherung",
  backupKeepDays: "Sicherungen aufbewahren (Tage)",
  clubName: "Vereinsname",
  privacyUrl: "Link zur Datenschutzerklärung",
  webmasterEmail: "Webmaster (erhält Feedback und Fehlermeldungen)",
  resetMinutes: "Link «Passwort vergessen» gültig (Minuten)",
  passwordResetEnabled: "«Passwort vergessen?» anbieten",
  usernameLoginUntil: "Anmeldung mit Benutzername bis",
};

/** Keys that belong to the platform, not to a club: login and session rules (needed before a club is chosen) and backups of the whole database. Stored in `platform_setting`. */
export const PLATFORM_KEYS: (keyof Settings)[] = ["sessionDays", "maxFailedLogins", "lockMinutes", "passwordMinLength", "resetMinutes", "passwordResetEnabled", "usernameLoginUntil", "backupEnabled", "backupTime", "backupKeepDays", "privacyUrl", "inviteDays", "webmasterEmail"];

/** Writes platform keys to `platform_setting`. */
export const storePlatform = async (c: Q, entries: [string, unknown][]) => {
  if (entries.length) await c.query("INSERT INTO platform_setting (key, value) SELECT key, value FROM jsonb_each($1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(Object.fromEntries(entries))]);
};

/** Defaults, then the platform keys, then the club's own: row-level security (RLS) shows only the current club's rows, and `clubName` is the club's name. */
export const getSettings = async (q: Q): Promise<Settings> => {
  const rows = (await q.query(
    `SELECT key, value FROM platform_setting
     UNION ALL SELECT key, value FROM setting WHERE key <> ALL($1)
     UNION ALL SELECT 'clubName', to_jsonb(name) FROM club WHERE id = nullif(current_setting('app.club_id', true), '')::uuid`,
    [[...PLATFORM_KEYS, "clubName"]], // Old club rows of keys that became platform keys stay in the table but are not read.
  )).rows;
  return { ...DEFAULTS, ...Object.fromEntries(rows.filter((r) => r.key in DEFAULTS).map((r) => [r.key, r.value])) };
};

/** Platform settings that only version 2 shows, stored in `platform_setting`: the lowest client build per platform ("0" lets every build in) and `privacyVersion` (null = privacy gate off, ADR 0008 decision 4), self-registration with the version of the club's contracts (ADR 0026), and the links to the test versions of the apps. */
export const CLIENT_MINIMUMS = { minAndroidVersion: "0", minIosVersion: "0", privacyVersion: null as string | null, registrationEnabled: false, clubTermsVersion: null as string | null, androidTestGroupUrl: "", androidTestUrl: "", iosTestUrl: "" };
export const CLIENT_MINIMUM_PROPS = {
  ...Object.fromEntries(["minAndroidVersion", "minIosVersion"].map((k) => [k, { type: "string", pattern: "^\\d+(\\.\\d+){0,3}$" }])),
  privacyVersion: { type: ["string", "null"], minLength: 1, maxLength: 40 },
  registrationEnabled: { type: "boolean" },
  clubTermsVersion: { type: ["string", "null"], minLength: 1, maxLength: 40 },
  ...Object.fromEntries(["androidTestGroupUrl", "androidTestUrl", "iosTestUrl"].map((k) => [k, { type: "string", maxLength: 500, pattern: "^(https://\\S+)?$" }])), // https only, so the link cannot be a javascript: URL.
};
export const CLIENT_MINIMUM_LABELS = { minAndroidVersion: "Mindestversion Android", minIosVersion: "Mindestversion iOS", privacyVersion: "Version der Datenschutzerklärung", registrationEnabled: "Neue Vereine können sich registrieren", clubTermsVersion: "Version der Vereinsverträge", androidTestGroupUrl: "Google-Gruppe der Testpersonen", androidTestUrl: "Play Store: Link zum geschlossenen Test", iosTestUrl: "TestFlight: öffentlicher Link" };

export const getClientMinimums = async (q: Q): Promise<typeof CLIENT_MINIMUMS> => ({
  ...CLIENT_MINIMUMS,
  ...Object.fromEntries((await q.query("SELECT key, value FROM platform_setting WHERE key = ANY($1)", [Object.keys(CLIENT_MINIMUMS)])).rows.map((r) => [r.key, r.value])),
});
