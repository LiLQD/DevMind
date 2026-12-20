import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const required = {
  MONGODB_URI: "mongodb://test",
  REDIS_URL: "redis://test",
  GEMINI_API_KEY: "test-key",
};
const envModule = new URL("../src/config/env.ts", import.meta.url).href;

function loadEnv(t, settings) {
  const cwd = mkdtempSync(join(tmpdir(), "devmind-env-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `const { env } = await import(${JSON.stringify(envModule)});
      console.log(JSON.stringify(env));`,
    ],
    {
      cwd,
      env: { DOTENV_CONFIG_QUIET: "true", ...settings },
      encoding: "utf8",
    },
  );
  assert.ifError(result.error);
  return result;
}

function readEnv(t, settings) {
  const { status, stdout, stderr } = loadEnv(t, settings);
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

test("loads required settings and development defaults", (t) => {
  assert.deepEqual(readEnv(t, required), {
    ...required,
    PORT: 8080,
    EMBEDDING_WORKER_ENABLED: true,
    NODE_ENV: "development",
    MOCK_BILLING_ENABLED: false,
    GEMINI_SUGGESTION_MODEL: "gemini-3.1-flash-lite",
    GEMINI_SUGGESTION_TIMEOUT_MS: 10_000,
    TRUST_PROXY: false,
  });
});

test("mock billing requires the opt-in for the active environment", (t) => {
  for (const [settings, enabled] of [
    [{ ENABLE_MOCK_BILLING: "true" }, false],
    [{ NODE_ENV: "production", ENABLE_MOCK_BILLING: "true" }, false],
    [{ NODE_ENV: "test", ENABLE_MOCK_BILLING: "true" }, false],
    [{ ENABLE_PRODUCTION_MOCK_BILLING: "true" }, false],
    [
      { NODE_ENV: "development", ENABLE_PRODUCTION_MOCK_BILLING: "true" },
      false,
    ],
    [{ NODE_ENV: "production", ENABLE_PRODUCTION_MOCK_BILLING: "1" }, false],
    [{ NODE_ENV: "production", ENABLE_PRODUCTION_MOCK_BILLING: "true" }, true],
    [{ NODE_ENV: "development", ENABLE_MOCK_BILLING: "1" }, false],
    [{ NODE_ENV: "development", ENABLE_MOCK_BILLING: "true" }, true],
  ]) {
    assert.equal(
      readEnv(t, { ...required, ...settings }).MOCK_BILLING_ENABLED,
      enabled,
    );
  }
});

test("uses production proxy defaults", (t) => {
  const config = readEnv(t, { ...required, NODE_ENV: "production" });
  assert.equal(config.TRUST_PROXY, 1);
});

test("preserves an explicit port and zero proxy hop count", (t) => {
  const config = readEnv(t, {
    ...required,
    PORT: "5000",
    TRUST_PROXY: "0",
  });
  assert.equal(config.PORT, "5000");
  assert.equal(config.TRUST_PROXY, 0);
});

test("reports absent and blank required values together", (t) => {
  const result = loadEnv(t, {
    REDIS_URL: "   ",
    GEMINI_API_KEY: required.GEMINI_API_KEY,
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Missing required environment variables: MONGODB_URI, REDIS_URL\n/,
  );
});

test("rejects a negative proxy hop count", (t) => {
  const result = loadEnv(t, { ...required, TRUST_PROXY: "-1" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /TRUST_PROXY must be a non-negative integer/);
});

test("allows configured suggestion settings and rejects an invalid deadline", (t) => {
  const config = readEnv(t, {
    ...required,
    GEMINI_SUGGESTION_MODEL: " configured-model ",
    GEMINI_SUGGESTION_TIMEOUT_MS: "8000",
  });
  assert.equal(config.GEMINI_SUGGESTION_MODEL, "configured-model");
  assert.equal(config.GEMINI_SUGGESTION_TIMEOUT_MS, 8000);
  const result = loadEnv(t, {
    ...required,
    GEMINI_SUGGESTION_TIMEOUT_MS: "30001",
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /GEMINI_SUGGESTION_TIMEOUT_MS must be an integer/,
  );
});

test("worker can be paused without changing other environment settings", (t) => {
  assert.equal(
    readEnv(t, { ...required, EMBEDDING_WORKER_ENABLED: "false" })
      .EMBEDDING_WORKER_ENABLED,
    false,
  );
});
