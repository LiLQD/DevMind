import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Redis } from "ioredis";
import express from "express";
import request from "supertest";
import {
  searchWindowScript,
  userSearchKeyPrefix,
} from "../src/services/search-window.ts";

const uri = process.env.SEARCH_WINDOW_TEST_REDIS_URL;
const keyFor = (user) => userSearchKeyPrefix + user;
const serverMicros = async (redis) => {
  const [s, us] = await redis.time();
  return Number(s) * 1_000_000 + Number(us);
};

test(
  "Redis sliding-window log with 50 concurrent workers",
  {
    skip: !uri && !process.env.CI && "Requires disposable Redis",
    timeout: 30_000,
  },
  async (suite) => {
    assert.ok(uri, "CI requires SEARCH_WINDOW_TEST_REDIS_URL");
    assert.ok(
      ["127.0.0.1", "localhost"].includes(new URL(uri).hostname),
      "Use disposable loopback Redis only",
    );
    const control = new Redis(uri);
    const workers = Array.from({ length: 50 }, () => new Redis(uri));
    const keys = new Set();
    const fresh = () => {
      const key = keyFor(randomUUID());
      keys.add(key);
      return key;
    };
    suite.after(async () => {
      try {
        if (keys.size) await control.del(...keys);
      } finally {
        await Promise.all([control, ...workers].map((r) => r.quit()));
      }
    });
    await Promise.all([control, ...workers].map((r) => r.ping()));
    async function burst(key, limit = 50, windowMs = 3_600_000) {
      return Promise.all(
        workers.map(async (redis) => {
          const result = [];
          for (let i = 0; i < 2; i++)
            result.push(
              await redis.eval(
                searchWindowScript,
                1,
                key,
                limit,
                windowMs,
                randomUUID(),
              ),
            );
          return result;
        }),
      ).then((r) => r.flat());
    }

    await suite.test(
      "exactly 50 of 100 attempts admitted in each burst; users are independent",
      async () => {
        for (let repetition = 0; repetition < 3; repetition++) {
          const a = fresh();
          const b = fresh();
          const outcomes = await Promise.all([burst(a), burst(b)]);
          for (const [i, results] of outcomes.entries()) {
            assert.equal(
              results.filter(([allowed]) => allowed === 1).length,
              50,
            );
            assert.equal(
              results.filter(([allowed]) => allowed === 0).length,
              50,
            );
            assert.equal(await control.zcard([a, b][i]), 50);
            assert.ok((await control.pttl([a, b][i])) > 0);
          }
        }
      },
    );

    await suite.test(
      "uses Redis time despite a skewed application clock",
      async (t) => {
        const key = fresh();
        const before = await serverMicros(control);
        t.mock.method(Date, "now", () => 0);
        await control.eval(
          searchWindowScript,
          1,
          key,
          50,
          3_600_000,
          randomUUID(),
        );
        const after = await serverMicros(control);
        const [, score] = await control.zrange(key, 0, 0, "WITHSCORES");
        assert.ok(Number(score) >= before && Number(score) <= after);
        const expiresAtMicros = (await control.pexpiretime(key)) * 1000;
        assert.ok(expiresAtMicros >= Number(score) + 3_600_000_000);
      },
    );

    await suite.test(
      "same-microsecond requests are distinct and the exact lower boundary expires",
      async () => {
        const key = fresh();
        // Freeze TIME to one actual Redis timestamp for this deterministic boundary
        // check. All admissions below execute the unchanged production script.
        const wrapper = `
      local backend = redis
      local clock = redis.call('TIME')
      local now = tonumber(clock[1]) * 1000000 + tonumber(clock[2])
      redis.call('ZADD', KEYS[1], now - tonumber(ARGV[2]) * 1000, 'expired')
      local redis = {call = function(command, ...)
        if command == 'TIME' then return clock end
        return backend.call(command, ...)
      end}
      local parameters = ARGV
      local function attempt(member)
        local ARGV = {parameters[1], parameters[2], member}
        ${searchWindowScript}
      end
      local admitted = 0
      for i = 1, 51 do admitted = admitted + attempt('unique-' .. i)[1] end
      return admitted
    `;
        assert.equal(await control.eval(wrapper, 1, key, 50, 1000), 50);
        assert.equal(await control.zcard(key), 50);
        const values = await control.zrange(key, 0, -1, "WITHSCORES");
        assert.equal(new Set(values.filter((_v, i) => i % 2 === 1)).size, 1);
        assert.equal(await control.zscore(key, "expired"), null);
        assert.equal(await control.zscore(key, "unique-51"), null);
      },
    );

    await suite.test(
      "rejections neither grow the log nor extend TTL, and duplicate members do not move",
      async () => {
        const key = fresh();
        const first = randomUUID();
        await control.eval(searchWindowScript, 1, key, 2, 10_000, first);
        const original = await control.zscore(key, first);
        const ttl = await control.pttl(key);
        await delay(20);
        await control.eval(searchWindowScript, 1, key, 2, 10_000, first);
        assert.equal(await control.zscore(key, first), original);
        assert.ok((await control.pttl(key)) < ttl);
        await control.eval(searchWindowScript, 1, key, 2, 10_000, randomUUID());
        const fullTTL = await control.pttl(key);
        const rejected = await burst(key, 2, 10_000);
        assert.ok(rejected.every(([allowed]) => allowed === 0));
        assert.equal(await control.zcard(key), 2);
        assert.ok((await control.pttl(key)) <= fullTTL);
      },
    );

    await suite.test(
      "expired entries reopen only their slots; inactive keys expire",
      async () => {
        const key = fresh();
        const now = await serverMicros(control);
        // One record is already expired, another remains relevant for most of the window.
        await control.zadd(key, now - 10_001_000, "expired", now, "live");
        assert.equal(
          (
            await control.eval(
              searchWindowScript,
              1,
              key,
              2,
              10_000,
              randomUUID(),
            )
          )[0],
          1,
        );
        assert.equal(await control.zscore(key, "expired"), null);
        assert.equal(
          (
            await control.eval(
              searchWindowScript,
              1,
              key,
              2,
              10_000,
              randomUUID(),
            )
          )[0],
          0,
        );
        const short = fresh();
        await control.eval(searchWindowScript, 1, short, 1, 80, randomUUID());
        assert.equal(
          (
            await control.eval(
              searchWindowScript,
              1,
              short,
              1,
              80,
              randomUUID(),
            )
          )[0],
          0,
        );
        await delay(120);
        assert.equal(await control.exists(short), 0);
        assert.equal(
          (
            await control.eval(
              searchWindowScript,
              1,
              short,
              1,
              80,
              randomUUID(),
            )
          )[0],
          1,
        );
      },
    );

    mock.module(new URL("../src/config/redis.ts", import.meta.url).href, {
      exports: { default: control },
    });
    const { userSearchLimiter } =
      await import("../src/middleware/user-search-limiter.ts");
    const { generalLimiter, searchLimiter } =
      await import("../src/middleware/rateLimiter.ts");
    const app = express();
    app.set("trust proxy", 1); // Test-only proxy simulation; production trust configuration is unchanged.
    app.use(express.json(), generalLimiter);
    app.use("/search", searchLimiter);
    app.use((req, res, next) => {
      const account = req.get("X-Test-Account");
      if (!account) {
        res.status(401).end();
        return;
      }
      req.user = { id: account };
      next();
    });
    let handled = 0;
    app.post("/search", userSearchLimiter, (_req, res) => {
      handled++;
      res.json({ ok: true });
    });
    app.use((_err, _req, res, _next) =>
      res.status(500).json({ error: "Internal server error" }),
    );
    const client = request(app);
    function trackIP(ip) {
      keys.add(`devmind:rate-limit:general:${ip}`);
      keys.add(`devmind:rate-limit:search:${ip}`);
      return ip;
    }
    const search = (account, ip) =>
      client
        .post("/search")
        .set("X-Test-Account", account)
        .set("X-Forwarded-For", trackIP(ip));

    await suite.test(
      "50 HTTP workers rotating IPs still share one user quota and return correct 429",
      async () => {
        const account = randomUUID();
        keys.add(keyFor(account));
        const responses = (
          await Promise.all(
            workers.map(async (_worker, i) => {
              return [
                await search(account, `198.18.0.${i + 1}`),
                await search(account, `198.18.0.${i + 51}`),
              ];
            }),
          )
        ).flat();
        assert.equal(responses.filter((r) => r.status === 200).length, 50);
        assert.equal(responses.filter((r) => r.status === 429).length, 50);
        for (const response of responses.filter((r) => r.status === 429)) {
          assert.deepEqual(response.body, {
            error: "Search limit exceeded. Try again in an hour.",
          });
          assert.ok(Number(response.headers["retry-after"]) >= 3590);
          assert.ok(Number(response.headers["retry-after"]) <= 3600);
          assert.equal(response.headers["ratelimit-remaining"], "0");
        }
        assert.equal(await control.zcard(keyFor(account)), 50);
      },
    );

    await suite.test(
      "Retry-After follows the oldest accepted record, not a fresh hour",
      async () => {
        const account = randomUUID();
        const key = keyFor(account);
        keys.add(key);
        const now = await serverMicros(control);
        const entries = Array.from({ length: 50 }, (_, i) => [
          i === 0 ? now - 3_600_000_000 + 5_000_000 : now,
          randomUUID(),
        ]).flat();
        await control.zadd(key, ...entries);
        await control.pexpire(key, 3_600_000);
        const response = await search(account, "198.18.1.1").expect(429);
        assert.ok(
          Number(response.headers["retry-after"]) >= 4 &&
            Number(response.headers["retry-after"]) <= 5,
        );
        assert.equal(await control.zcard(key), 50);
      },
    );

    await suite.test(
      "shared-IP protection still caps different users before their own limiter",
      async () => {
        const accounts = Array.from({ length: 51 }, () => randomUUID());
        for (const a of accounts) keys.add(keyFor(a));
        for (const a of accounts.slice(0, 50))
          await search(a, "198.18.2.1").expect(200);
        const response = await search(accounts[50], "198.18.2.1").expect(429);
        assert.equal(response.headers["ratelimit-remaining"], "0");
        assert.equal(await control.exists(keyFor(accounts[50])), 0);
        assert.ok(Number(response.headers["retry-after"]) > 0);
        // The caller may not choose another account through the request body.
        const other = randomUUID();
        const key = keyFor(other);
        keys.add(key);
        await search(other, "198.18.3.1")
          .send({ userId: accounts[0] })
          .expect(200);
        assert.equal(await control.zcard(key), 1);
      },
    );

    await suite.test(
      "Redis failure stops the HTTP handler and unauthenticated requests allocate no user key",
      async (t) => {
        const before = handled;
        await client
          .post("/search")
          .set("X-Forwarded-For", trackIP("198.18.4.1"))
          .expect(401);
        const account = randomUUID();
        keys.add(keyFor(account));
        t.mock.method(control, "eval", async () => {
          throw new Error("Redis unavailable");
        });
        await search(account, "198.18.4.2").expect(500);
        assert.equal(handled, before);
        assert.equal(await control.exists(keyFor(account)), 0);
      },
    );
  },
);
