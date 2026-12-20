import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock, test } from "node:test";
import express from "express";
import mongoose from "mongoose";
import request from "supertest";
import Note from "../src/models/Note.ts";
import { newEmbeddingJob } from "../src/services/embedding-scheduler.ts";

const uri = process.env.COLLECTION_OWNERSHIP_TEST_MONGODB_URI;
const expire = (id) =>
  Note.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    { $set: { "embeddingJob.availableAt": new Date(0) } },
  );

test(
  "durable note embedding jobs and overlapping writes in MongoDB",
  {
    skip: !uri && !process.env.CI && "Requires disposable MongoDB",
    timeout: 60_000,
  },
  async (suite) => {
    assert.ok(uri, "CI requires COLLECTION_OWNERSHIP_TEST_MONGODB_URI");
    process.env.MONGODB_URI = uri;
    process.env.REDIS_URL = "redis://note-concurrency-test";
    process.env.GEMINI_API_KEY = "note-concurrency-test-key";
    const generate = mock.fn(async () => [1, 0]);
    mock.module(
      new URL("../src/services/embedding.service.ts", import.meta.url).href,
      {
        exports: {
          generateWorkerEmbedding: generate,
          generateQueryEmbedding: async () => [1, 0],
          cosineSimilarity: () => 1,
        },
      },
    );
    mock.module(
      new URL("../src/services/subscription.service.ts", import.meta.url).href,
      {
        exports: {
          getAccountSubscription: async () => ({
            plan: "pro",
            entitlements: { bulkMarkdownImport: true },
          }),
        },
      },
    );
    const { bulkImportNotes } =
      await import("../src/controllers/note-import.controller.ts");
    const { createNote, updateNote, deleteNote, getNote, getNotes } =
      await import("../src/controllers/note.controller.ts");
    const { searchNotes } =
      await import("../src/controllers/search.controller.ts");
    const { claimEmbedding, processEmbedding, nextEmbeddingTime } =
      await import("../src/services/note-embedding.service.ts");
    const { getMonthlyUsage } =
      await import("../src/services/usage.service.ts");
    await mongoose.connect(uri, {
      dbName: `devmind_note_worker_${randomUUID()}`,
      serverSelectionTimeoutMS: 5000,
    });
    await Note.init();
    suite.after(async () => {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    suite.beforeEach(async () => {
      await Note.deleteMany({});
      generate.mock.resetCalls();
      generate.mock.mockImplementation(async () => [1, 0]);
    });
    const userId = new mongoose.Types.ObjectId();
    function clientFor(id) {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.user = { id };
        next();
      });
      app.post("/notes", createNote);
      app.post("/import", bulkImportNotes);
      app.post("/search", searchNotes);
      app.put("/notes/:id", updateNote);
      app.get("/notes", getNotes);
      app.get("/notes/:id", getNote);
      app.delete("/notes/:id", deleteNote);
      return request(app);
    }
    const client = clientFor(userId);
    const create = (content = "A") =>
      client.post("/notes").send({ title: "Fixture", content }).expect(201);
    const edit = (id, fields) =>
      client.put(`/notes/${id}`).send(fields).expect(200);
    const stored = (id) =>
      Note.collection.findOne({ _id: new mongoose.Types.ObjectId(id), userId });
    const run = async () => {
      const job = await claimEmbedding();
      assert.ok(job);
      await processEmbedding(job, new AbortController().signal);
      return job;
    };

    await suite.test(
      "persists and responds before provider work, hides metadata in every note response",
      async () => {
        const { body } = await create();
        assert.equal(body.embeddingStatus, "pending");
        assert.equal(generate.mock.callCount(), 0);
        assert.equal((await stored(body._id)).embeddingJob.attempts, 0);
        const updated = await edit(body._id, { content: "Updated" });
        for (const value of [
          body,
          updated.body,
          (await client.get(`/notes/${body._id}`).expect(200)).body,
          ...(await client.get("/notes").expect(200)).body,
          ...(await client.get("/notes?page=true").expect(200)).body.notes,
          ...(
            await client
              .post("/search")
              .send({ query: "Updated", mode: "exact" })
              .expect(200)
          ).body.results,
        ]) {
          assert.equal(Object.hasOwn(value, "embeddingJob"), false);
        }
        const before = await stored(body._id);
        await run();
        const after = await stored(body._id);
        assert.equal(after.embeddingStatus, "success");
        assert.equal(after.embeddingJob, undefined);
        assert.deepEqual(after.updatedAt, before.updatedAt);
        assert.equal((await getMonthlyUsage(userId)).noteEmbeddingRequests, 1);
      },
    );

    await suite.test(
      "bulk imports enqueue once, retain idempotency and hide private job state",
      async () => {
        const input = {
          notes: [{ key: "one", title: "Import", content: "Import content" }],
        };
        const first = await client.post("/import").send(input).expect(200);
        const retry = await client.post("/import").send(input).expect(200);
        assert.deepEqual(retry.body, first.body);
        assert.equal(first.body.results[0].embeddingStatus, "pending");
        assert.equal(
          JSON.stringify(first.body).includes("embeddingJob"),
          false,
        );
        assert.equal(await Note.countDocuments({ userId }), 1);
        assert.equal(generate.mock.callCount(), 0);
        await run();
        const after = await client.post("/import").send(input).expect(200);
        assert.equal(after.body.results[0].embeddingStatus, "success");
        assert.equal(generate.mock.callCount(), 1);
      },
    );

    await suite.test(
      "partial index excludes unscheduled legacy pending and failed notes",
      async () => {
        await Note.create([
          { userId, title: "old pending", content: "old" },
          {
            userId,
            title: "old failed",
            content: "old",
            embeddingStatus: "failed",
          },
        ]);
        assert.equal(await claimEmbedding(), null);
        assert.equal(await nextEmbeddingTime(), undefined);
        const index = (await Note.collection.indexes()).find(
          (i) => i.name === "scheduled_embeddings",
        );
        assert.equal(index.partialFilterExpression.embeddingStatus, "pending");
        assert.deepEqual(
          index.partialFilterExpression["embeddingJob.availableAt"],
          { $type: "date" },
        );
        const { body } = await create();
        const plan = await Note.find({
          embeddingStatus: "pending",
          "embeddingJob.availableAt": { $type: "date", $lte: new Date() },
        })
          .sort({ "embeddingJob.availableAt": 1, _id: 1 })
          .hint("scheduled_embeddings")
          .explain("executionStats");
        assert.equal(plan.executionStats.nReturned, 1);
        assert.ok(await claimEmbedding());
        assert.equal((await stored(body._id)).embeddingStatus, "pending");
      },
    );

    await suite.test(
      "twenty competing claims obtain only one unexpired lease",
      async () => {
        await create();
        const claims = await Promise.all(
          Array.from({ length: 20 }, () => claimEmbedding()),
        );
        assert.equal(claims.filter(Boolean).length, 1);
        assert.equal(await claimEmbedding(), null);
      },
    );

    for (const lateFailure of [false, true]) {
      await suite.test(
        `late ${lateFailure ? "failure" : "success"} cannot overwrite a newer revision or metadata`,
        async () => {
          const { body } = await create();
          const old = await claimEmbedding();
          const entered = Promise.withResolvers();
          const finish = Promise.withResolvers();
          generate.mock.mockImplementationOnce(async () => {
            entered.resolve();
            return finish.promise;
          });
          const processing = processEmbedding(
            old,
            new AbortController().signal,
          );
          await entered.promise;
          await edit(body._id, { content: "B" });
          await edit(body._id, { title: "Renamed" });
          generate.mock.mockImplementation(async () => [0, 1]);
          await run();
          if (lateFailure)
            finish.reject(
              Object.assign(new Error("permanent"), { status: 400 }),
            );
          else finish.resolve([1, 0]);
          await processing;
          const row = await stored(body._id);
          assert.equal(row.content, "B");
          assert.equal(row.contentRevision, 2);
          assert.equal(row.title, "Renamed");
          assert.equal(row.embeddingStatus, "success");
          assert.deepEqual(row.embedding, [0, 1]);
        },
      );
    }

    await suite.test(
      "coalesces A to B to A, identical content and metadata do not reset work",
      async () => {
        const { body } = await create();
        const old = await claimEmbedding();
        await edit(body._id, { content: "B" });
        await edit(body._id, { content: "A" });
        const before = await stored(body._id);
        await edit(body._id, { content: "A", title: "Metadata" });
        assert.deepEqual(
          (await stored(body._id)).embeddingJob,
          before.embeddingJob,
        );
        await processEmbedding(old, new AbortController().signal);
        assert.equal((await stored(body._id)).embeddingStatus, "pending");
        await run();
        assert.equal((await stored(body._id)).contentRevision, 3);
      },
    );

    await suite.test(
      "expired lease recovers and fences the original owner, even at the same revision",
      async () => {
        const { body } = await create();
        const old = await claimEmbedding();
        await expire(body._id);
        const recovered = await claimEmbedding();
        assert.notEqual(recovered.token, old.token);
        await processEmbedding(old, new AbortController().signal);
        assert.equal((await stored(body._id)).embeddingStatus, "pending");
        await processEmbedding(recovered, new AbortController().signal);
        assert.equal((await stored(body._id)).embeddingStatus, "success");
      },
    );

    await suite.test(
      "retries with exponential backoff, then stops at five provider attempts",
      async (t) => {
        t.mock.method(Math, "random", () => 0);
        generate.mock.mockImplementation(async () => {
          throw Object.assign(new Error("unavailable"), { status: 503 });
        });
        const { body } = await create();
        for (let attempt = 1; attempt <= 5; attempt++) {
          const start = Date.now();
          await run();
          const row = await stored(body._id);
          if (attempt < 5) {
            assert.equal(row.embeddingStatus, "pending");
            assert.ok(
              row.embeddingJob.availableAt.getTime() >=
                start + 5000 * 2 ** (attempt - 1),
            );
            assert.equal(await claimEmbedding(), null);
            await expire(body._id);
          } else {
            assert.equal(row.embeddingStatus, "failed");
            assert.equal(row.embeddingJob, undefined);
          }
        }
        assert.equal(generate.mock.callCount(), 5);
        assert.equal(await claimEmbedding(), null);
      },
    );

    await suite.test(
      "a crash during the last attempt cannot exceed the provider retry budget",
      async () => {
        const { body } = await create();
        await Note.collection.updateOne(
          { _id: new mongoose.Types.ObjectId(body._id) },
          { $set: { "embeddingJob.attempts": 5 } },
        );
        await run();
        assert.equal(generate.mock.callCount(), 0);
        assert.equal((await stored(body._id)).embeddingStatus, "failed");
      },
    );

    await suite.test(
      "deletion and wrong-account completion cannot resurrect or modify notes",
      async () => {
        const { body } = await create();
        const job = await claimEmbedding();
        await processEmbedding(
          { ...job, userId: new mongoose.Types.ObjectId() },
          new AbortController().signal,
        );
        assert.equal((await stored(body._id)).embeddingStatus, "pending");
        await clientFor(new mongoose.Types.ObjectId())
          .put(`/notes/${body._id}`)
          .send({ content: "forbidden" })
          .expect(403);
        await client.delete(`/notes/${body._id}`).expect(200);
        await processEmbedding(job, new AbortController().signal);
        assert.equal(await stored(body._id), null);
      },
    );

    await suite.test(
      "permanent provider errors fail promptly; content edits reset exhausted work",
      async () => {
        const { body } = await create();
        generate.mock.mockImplementation(async () => {
          throw Object.assign(new Error("bad input"), { status: 400 });
        });
        await run();
        assert.equal((await stored(body._id)).embeddingStatus, "failed");
        await edit(body._id, { content: "Valid new revision" });
        assert.equal((await stored(body._id)).embeddingJob.attempts, 0);
        generate.mock.mockImplementation(async () => [0, 1]);
        await run();
        assert.equal((await stored(body._id)).embeddingStatus, "success");
      },
    );

    await suite.test(
      "ambiguous database completion leaves a recoverable lease",
      async (t) => {
        const { body } = await create();
        const job = await claimEmbedding();
        const write = t.mock.method(Note, "updateOne", () => {
          throw new Error("database unavailable");
        });
        await assert.rejects(
          processEmbedding(job, new AbortController().signal),
          /database unavailable/,
        );
        write.mock.restore();
        assert.equal(
          (await stored(body._id)).embeddingJob.leaseToken,
          job.token,
        );
        await expire(body._id);
        await run();
        assert.equal((await stored(body._id)).embeddingStatus, "success");
      },
    );

    await suite.test(
      "shutdown cancellation releases work without consuming another attempt",
      async () => {
        const { body } = await create();
        const job = await claimEmbedding();
        const controller = new AbortController();
        controller.abort();
        await processEmbedding(job, controller.signal);
        assert.equal(generate.mock.callCount(), 0);
        assert.equal((await stored(body._id)).embeddingJob.attempts, 0);
        assert.equal(
          (await stored(body._id)).embeddingJob.leaseToken,
          undefined,
        );
        assert.ok(await claimEmbedding());
      },
    );

    await suite.test(
      "legacy missing revisions become scheduled only after content edits",
      async () => {
        const row = await Note.collection.insertOne({
          userId,
          title: "Legacy",
          content: "old",
          embeddingStatus: "failed",
        });
        await edit(row.insertedId, { content: "new" });
        assert.equal((await stored(row.insertedId)).contentRevision, 1);
        await run();
        assert.equal((await stored(row.insertedId)).embeddingStatus, "success");
      },
    );

    await suite.test(
      "new documents hide job metadata even before a database projection",
      () => {
        const row = new Note({
          userId,
          title: "Private",
          content: "private",
          embeddingJob: newEmbeddingJob(),
        });
        assert.equal(Object.hasOwn(row.toObject(), "embeddingJob"), false);
        assert.equal(
          Object.hasOwn(JSON.parse(JSON.stringify(row)), "embeddingJob"),
          false,
        );
      },
    );
  },
);
