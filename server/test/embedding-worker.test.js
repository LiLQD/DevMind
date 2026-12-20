import assert from "node:assert/strict";
import { mock, test } from "node:test";

const claim = mock.fn(async () => null);
const next = mock.fn(async () => undefined);
const processJob = mock.fn(async () => undefined);
mock.module(
  new URL("../src/services/note-embedding.service.ts", import.meta.url).href,
  {
    exports: {
      claimEmbedding: claim,
      nextEmbeddingTime: next,
      processEmbedding: processJob,
    },
  },
);
const { startEmbeddingWorker } =
  await import("../src/services/embedding-worker.ts");
const { wakeEmbeddingWorker } =
  await import("../src/services/embedding-scheduler.ts");
const flush = () => new Promise(setImmediate);
const setup = (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100_000 });
  t.mock.method(Math, "random", () => 0.5);
  for (const fn of [claim, next, processJob]) fn.mock.resetCalls();
  claim.mock.mockImplementation(async () => null);
  next.mock.mockImplementation(async () => undefined);
  processJob.mock.mockImplementation(async () => undefined);
  const worker = startEmbeddingWorker();
  t.after(() => worker.stop());
  return worker;
};

test("idle polling backs off with one indexed read per tick; local saves wake it", async (t) => {
  await setup(t);
  t.mock.timers.tick(0);
  await flush();
  assert.equal(next.mock.callCount(), 1);
  assert.equal(claim.mock.callCount(), 0);
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(next.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(next.mock.callCount(), 2);
  t.mock.timers.tick(3999);
  await flush();
  assert.equal(next.mock.callCount(), 2);
  wakeEmbeddingWorker();
  wakeEmbeddingWorker();
  t.mock.timers.tick(0);
  await flush();
  assert.equal(next.mock.callCount(), 3);
});

test("scheduled retries wake before the longer idle backoff", async (t) => {
  await setup(t);
  t.mock.timers.tick(0);
  await flush();
  t.mock.timers.tick(2000);
  await flush();
  next.mock.mockImplementation(async () => Date.now() + 500);
  t.mock.timers.tick(4000);
  await flush();
  const count = next.mock.callCount();
  t.mock.timers.tick(499);
  await flush();
  assert.equal(next.mock.callCount(), count);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(next.mock.callCount(), count + 1);
});

test("one worker never starts a second job while its provider call is outstanding", async (t) => {
  await setup(t);
  next.mock.mockImplementation(async () => Date.now());
  claim.mock.mockImplementation(async () => ({ token: "lease" }));
  const gate = Promise.withResolvers();
  processJob.mock.mockImplementation(async () => gate.promise);
  t.mock.timers.tick(0);
  await flush();
  wakeEmbeddingWorker();
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(claim.mock.callCount(), 1);
  assert.equal(processJob.mock.callCount(), 1);
  gate.resolve();
  await flush();
});

test("database failures back off and local wakeups cannot bypass provider cooldown", async (t) => {
  await setup(t);
  next.mock.mockImplementation(async () => Date.now());
  claim.mock.mockImplementation(async () => ({ token: "lease" }));
  processJob.mock.mockImplementation(async () => Date.now() + 5000);
  t.mock.timers.tick(0);
  await flush();
  wakeEmbeddingWorker();
  t.mock.timers.tick(4999);
  await flush();
  assert.equal(claim.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(claim.mock.callCount(), 2);
  next.mock.mockImplementation(async () => {
    throw new Error("Mongo unavailable");
  });
  t.mock.timers.tick(5000);
  await flush();
  const count = next.mock.callCount();
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(next.mock.callCount(), count);
});

test("shutdown drains, cancels after three seconds and stops all future claims", async (t) => {
  const worker = setup(t);
  next.mock.mockImplementation(async () => Date.now());
  claim.mock.mockImplementation(async () => ({ token: "lease" }));
  let signal;
  processJob.mock.mockImplementation(async (_job, abort) => {
    signal = abort;
    await new Promise((resolve) =>
      abort.addEventListener("abort", resolve, { once: true }),
    );
  });
  t.mock.timers.tick(0);
  await flush();
  const stopping = worker.stop();
  t.mock.timers.tick(2999);
  await flush();
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  await stopping;
  assert.equal(signal.aborted, true);
  wakeEmbeddingWorker();
  t.mock.timers.tick(120_000);
  await flush();
  assert.equal(claim.mock.callCount(), 1);
});
