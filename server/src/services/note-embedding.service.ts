import { randomUUID } from "node:crypto";
import Note from "../models/Note.ts";
import { generateWorkerEmbedding } from "./embedding.service.ts";
import { recordUsage } from "./usage.service.ts";

export const embeddingLeaseMs = 60_000;
export const embeddingTimeoutMs = 20_000;
export const embeddingMaxAttempts = 5;
const scheduled = {
  embeddingStatus: "pending",
  "embeddingJob.availableAt": { $type: "date" },
} as const;

export async function claimEmbedding() {
  const now = new Date();
  const token = randomUUID();
  // Return the old snapshot: its attempt count distinguishes an exhausted lease.
  const note = await Note.findOneAndUpdate(
    { ...scheduled, "embeddingJob.availableAt": { $type: "date", $lte: now } },
    {
      $set: {
        "embeddingJob.leaseToken": token,
        "embeddingJob.availableAt": new Date(now.getTime() + embeddingLeaseMs),
      },
      $inc: { "embeddingJob.attempts": 1 },
    },
    {
      sort: { "embeddingJob.availableAt": 1, _id: 1 },
      returnDocument: "before",
      timestamps: false,
      maxTimeMS: 5000,
    },
  )
    .select("content userId +contentRevision +embeddingJob")
    .lean();
  if (!note?.embeddingJob) return null;
  return { ...note, token, attempt: note.embeddingJob.attempts + 1 };
}

type Claim = NonNullable<Awaited<ReturnType<typeof claimEmbedding>>>;

function ownedLease(job: Claim) {
  return {
    _id: job._id,
    userId: job.userId,
    contentRevision: job.contentRevision,
    embeddingStatus: "pending" as const,
    "embeddingJob.leaseToken": job.token,
    "embeddingJob.availableAt": { $gt: new Date() },
  };
}

export async function nextEmbeddingTime() {
  const note = await Note.findOne(scheduled)
    .sort({ "embeddingJob.availableAt": 1, _id: 1 })
    .select("_id +embeddingJob")
    .maxTimeMS(5000)
    .lean();
  return note?.embeddingJob?.availableAt.getTime();
}

function retryDelay(error: unknown): number {
  // The SDK exposes google.rpc.RetryInfo in the JSON error message, not headers.
  if (!(error instanceof Error)) return 0;
  try {
    const value: unknown = JSON.parse(error.message);
    if (!value || typeof value !== "object" || !("error" in value)) return 0;
    const detail = value.error;
    if (
      !detail ||
      typeof detail !== "object" ||
      !("details" in detail) ||
      !Array.isArray(detail.details)
    )
      return 0;
    for (const item of detail.details) {
      if (
        item?.["@type"] !== "type.googleapis.com/google.rpc.RetryInfo" ||
        typeof item.retryDelay !== "string"
      )
        continue;
      if (!/^\d+(?:\.\d+)?s$/.test(item.retryDelay)) continue;
      const ms = Math.ceil(Number(item.retryDelay.slice(0, -1)) * 1000);
      if (
        Number.isSafeInteger(ms) &&
        ms >= 0 &&
        ms <= Number.MAX_SAFE_INTEGER - Date.now()
      )
        return ms;
    }
  } catch {
    /* A non-JSON message has no retry hint. */
  }
  return 0;
}

function providerFailure(error: unknown) {
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? Number(error.status)
      : undefined;
  return {
    retryable:
      status === undefined || status === 408 || status === 429 || status >= 500,
    status,
    retryAfterMs: retryDelay(error),
  };
}

export async function processEmbedding(job: Claim, shutdown: AbortSignal) {
  const finish = (embedding?: number[]) =>
    Note.updateOne(
      ownedLease(job),
      {
        $set: embedding
          ? { embedding, embeddingStatus: "success" }
          : { embeddingStatus: "failed" },
        $unset: { embeddingJob: 1 },
      },
      { timestamps: false, maxTimeMS: 5000 },
    );

  // A crash during the last attempt must not permit an unlimited extra attempt.
  if (job.attempt > embeddingMaxAttempts) {
    await finish();
    return undefined;
  }
  const signal = AbortSignal.any([
    shutdown,
    AbortSignal.timeout(embeddingTimeoutMs),
  ]);
  let embedding: number[];
  try {
    signal.throwIfAborted();
    await recordUsage(job.userId, "noteEmbeddingRequests");
    signal.throwIfAborted();
    embedding = await generateWorkerEmbedding(job.content, signal);
    signal.throwIfAborted();
  } catch (error) {
    if (shutdown.aborted) {
      // Normal shutdown is recoverable, and does not consume the retry budget.
      await Note.updateOne(
        ownedLease(job),
        {
          $set: { "embeddingJob.availableAt": new Date() },
          $unset: { "embeddingJob.leaseToken": 1 },
          $inc: { "embeddingJob.attempts": -1 },
        },
        { timestamps: false, maxTimeMS: 5000 },
      );
      return undefined;
    }
    const { retryable, status, retryAfterMs } = providerFailure(error);
    const delay = Math.ceil(
      5000 * 2 ** (job.attempt - 1) * (1 + Math.random() * 0.2),
    );
    const retryAt = Date.now() + Math.max(delay, retryAfterMs);
    if (retryable && job.attempt < embeddingMaxAttempts) {
      await Note.updateOne(
        ownedLease(job),
        {
          $set: { "embeddingJob.availableAt": new Date(retryAt) },
          $unset: { "embeddingJob.leaseToken": 1 },
        },
        { timestamps: false, maxTimeMS: 5000 },
      );
    } else {
      await finish();
    }
    console.warn(
      JSON.stringify({
        event: "embedding_attempt_failed",
        status,
        attempt: job.attempt,
        retryable,
      }),
    );
    // Slow the whole local worker during provider trouble, not just this note.
    return retryable ? retryAt : Date.now() + 5000;
  }
  // Keep database errors outside the provider catch. An ambiguous acknowledgement
  // must leave recovery to the lease, rather than overwrite a possible success.
  await finish(embedding);
  return undefined;
}
