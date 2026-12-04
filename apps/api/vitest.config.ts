import { fileURLToPath } from "node:url";

export default {
  // DB_APP_PASSWORD is the password the migration runner sets for the role getu_app (test database only)
  test: { env: { APP_ENV: "test", DB_APP_PASSWORD: "getu-app-test" }, testTimeout: 20000, hookTimeout: 30000 },
  // Tests read the packet's TypeScript source, so they need no build; tsc, dev and the image use its dist.
  resolve: { alias: { "@getu/packet-getu": fileURLToPath(new URL("../../packets/getu/plan.ts", import.meta.url)) } },
};
