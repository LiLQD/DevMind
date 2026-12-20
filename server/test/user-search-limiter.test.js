import assert from "node:assert/strict";
import { mock, test, beforeEach } from "node:test";

const evaluate = mock.fn(async () => [1, 49, 0]);
mock.module(new URL("../src/config/redis.ts", import.meta.url).href, {
  exports: { default: { eval: evaluate } },
});
const { userSearchLimiter } =
  await import("../src/middleware/user-search-limiter.ts");
const { searchWindowScript, userSearchKeyPrefix } =
  await import("../src/services/search-window.ts");
beforeEach(() => {
  evaluate.mock.resetCalls();
  evaluate.mock.mockImplementation(async () => [1, 49, 0]);
});

function response() {
  return {
    headers: { "RateLimit-Remaining": "17" },
    set(values) {
      Object.assign(this.headers, values);
      return this;
    },
    status(value) {
      this.statusCode = value;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    },
  };
}
const user = { id: { toString: () => "account" } };

test("uses the authenticated account, constant script and distinct request IDs in one call", async () => {
  const next = mock.fn();
  const res = response();
  for (let i = 0; i < 50; i++)
    await userSearchLimiter({ user, body: { userId: "forged" } }, res, next);
  const args = evaluate.mock.calls.map((call) => call.arguments);
  assert.ok(
    args.every(
      (a) =>
        a[0] === searchWindowScript &&
        a[1] === 1 &&
        a[2] === userSearchKeyPrefix + "account" &&
        a[3] === 50 &&
        a[4] === 3_600_000,
    ),
  );
  assert.equal(new Set(args.map((a) => a[5])).size, 50);
  assert.equal(next.mock.callCount(), 50);
  assert.equal(res.headers["RateLimit-Remaining"], "17");
});

test("user quota rejection reports its own policy and rounded Redis retry time", async () => {
  evaluate.mock.mockImplementation(async () => [0, 0, 13]);
  const next = mock.fn();
  const res = response();
  await userSearchLimiter({ user }, res, next);
  assert.equal(res.statusCode, 429);
  assert.deepEqual(res.body, {
    error: "Search limit exceeded. Try again in an hour.",
  });
  assert.equal(res.headers["Retry-After"], "13");
  assert.equal(res.headers["RateLimit-Remaining"], "0");
  assert.equal(res.headers["RateLimit-Reset"], "13");
  assert.equal(next.mock.callCount(), 0);
});

test("missing authentication cannot allocate a quota key", async () => {
  const res = response();
  const next = mock.fn();
  await userSearchLimiter({ body: { userId: "forged" } }, res, next);
  assert.equal(res.statusCode, 401);
  assert.equal(evaluate.mock.callCount(), 0);
  assert.equal(next.mock.callCount(), 0);
});

test("Redis outages and malformed replies fail closed rather than admitting searches", async () => {
  const outage = new Error("Redis unavailable");
  evaluate.mock.mockImplementation(async () => {
    throw outage;
  });
  const next = mock.fn();
  await userSearchLimiter({ user }, response(), next);
  assert.equal(next.mock.calls[0].arguments[0], outage);
  for (const value of [
    null,
    [],
    [true, 49, 1],
    [1, -1, 10],
    [1, 51, 10],
    [0, 0, 0],
    [0, 0, 3601],
    [1, 49, NaN],
  ]) {
    evaluate.mock.mockImplementation(async () => value);
    const rejected = mock.fn();
    await userSearchLimiter({ user }, response(), rejected);
    assert.ok(rejected.mock.calls[0].arguments[0] instanceof Error);
  }
});
