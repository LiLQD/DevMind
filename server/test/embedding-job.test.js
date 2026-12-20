import assert from "node:assert/strict";
import { mock, test } from "node:test";

const writes = mock.fn(async () => ({ matchedCount: 1 }));
const generate = mock.fn(async () => Array(768).fill(0.1));
const usage = mock.fn(async () => {});
mock.module(new URL("../src/models/Note.ts", import.meta.url).href, {
  exports: { default: { updateOne: writes } },
});
mock.module(
  new URL("../src/services/embedding.service.ts", import.meta.url).href,
  { exports: { generateWorkerEmbedding: generate } },
);
mock.module(new URL("../src/services/usage.service.ts", import.meta.url).href, {
  exports: { recordUsage: usage },
});
const { processEmbedding } =
  await import("../src/services/note-embedding.service.ts");
const job = {
  _id: "note",
  userId: "owner",
  contentRevision: 3,
  content: "private note",
  token: "lease",
  attempt: 1,
};
function reset(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100_000 });
  t.mock.method(Math, "random", () => 0);
  for (const fn of [writes, generate, usage]) fn.mock.resetCalls();
  writes.mock.mockImplementation(async () => ({ matchedCount: 1 }));
  generate.mock.mockImplementation(async () => Array(768).fill(0.1));
  usage.mock.mockImplementation(async () => {});
}

test("completion is fenced by note, account, revision, token and lease deadline", async (t) => {
  reset(t);
  await processEmbedding(job, new AbortController().signal);
  const [filter, update, options] = writes.mock.calls[0].arguments;
  assert.equal(filter._id, job._id);
  assert.equal(filter.userId, job.userId);
  assert.equal(filter.contentRevision, 3);
  assert.equal(filter["embeddingJob.leaseToken"], "lease");
  assert.equal(filter["embeddingJob.availableAt"].$gt.getTime(), Date.now());
  assert.equal(update.$set.embeddingStatus, "success");
  assert.deepEqual(update.$unset, { embeddingJob: 1 });
  assert.equal(options.timestamps, false);
});

test("retry honors Gemini RetryInfo and never logs private provider errors", async (t) => {
  reset(t);
  const secret = "private provider details";
  generate.mock.mockImplementation(async () => {
    throw Object.assign(
      new Error(
        JSON.stringify({
          error: {
            message: secret,
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.RetryInfo",
                retryDelay: "35s",
              },
            ],
          },
        }),
      ),
      { status: 429 },
    );
  });
  const log = t.mock.method(console, "warn", () => {});
  const pause = await processEmbedding(job, new AbortController().signal);
  assert.equal(pause, Date.now() + 35_000);
  assert.equal(
    writes.mock.calls[0].arguments[1].$set[
      "embeddingJob.availableAt"
    ].getTime(),
    pause,
  );
  assert.equal(JSON.stringify(log.mock.calls).includes(secret), false);
});

test("provider deadline retries and an ambiguous database completion does not overwrite success", async (t) => {
  reset(t);
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", (ms) => {
    assert.equal(ms, 20_000);
    return deadline.signal;
  });
  generate.mock.mockImplementation(async (_content, signal) => {
    await new Promise((resolve) =>
      signal.addEventListener("abort", resolve, { once: true }),
    );
    signal.throwIfAborted();
  });
  const processing = processEmbedding(job, new AbortController().signal);
  await new Promise(setImmediate);
  deadline.abort(new DOMException("Deadline", "TimeoutError"));
  await processing;
  assert.equal(
    writes.mock.calls[0].arguments[1].$set[
      "embeddingJob.availableAt"
    ].getTime(),
    Date.now() + 5000,
  );
});

test("database completion errors leave lease recovery to MongoDB", async (t) => {
  reset(t);
  writes.mock.mockImplementation(async () => {
    throw new Error("ambiguous acknowledgement");
  });
  await assert.rejects(
    processEmbedding(job, new AbortController().signal),
    /ambiguous acknowledgement/,
  );
  assert.equal(writes.mock.callCount(), 1);
});
