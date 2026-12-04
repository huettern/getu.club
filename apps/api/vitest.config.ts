export default {
  // DB_APP_PASSWORD is the password the migration runner sets for the role getu_app (test database only)
  test: { env: { APP_ENV: "test", DB_APP_PASSWORD: "getu-app-test" }, testTimeout: 20000, hookTimeout: 30000 },
};
