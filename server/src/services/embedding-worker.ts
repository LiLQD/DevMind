import {
  claimEmbedding,
  nextEmbeddingTime,
  processEmbedding,
} from "./note-embedding.service.ts";
import { setEmbeddingWakeup } from "./embedding-scheduler.ts";

const minIdleMs = 2000;
const maxIdleMs = 60_000;

export function startEmbeddingWorker() {
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerAt = Infinity;
  let running: Promise<void> | undefined;
  let idleMs = minIdleMs;
  let pauseUntil = 0;
  let notified = false;
  const shutdown = new AbortController();

  function schedule(delay: number) {
    if (stopping) return;
    const at = Math.min(
      Date.now() + maxIdleMs,
      Math.max(Date.now() + delay, pauseUntil),
    );
    if (timer && timerAt <= at) return;
    clearTimeout(timer);
    timerAt = at;
    timer = setTimeout(
      () => {
        timer = undefined;
        timerAt = Infinity;
        running = tick().finally(() => {
          running = undefined;
        });
      },
      Math.max(0, at - Date.now()),
    );
    timer.unref();
  }

  function wake() {
    idleMs = minIdleMs;
    notified = true;
    if (!running) schedule(0);
  }

  async function tick() {
    if (stopping) return;
    if (Date.now() < pauseUntil) {
      schedule(0);
      return;
    }
    notified = false;
    try {
      const next = await nextEmbeddingTime();
      const job =
        next !== undefined && next <= Date.now()
          ? await claimEmbedding()
          : null;
      if (job) {
        idleMs = minIdleMs;
        // A claim can finish while shutdown begins. Never start another provider call.
        if (stopping) shutdown.abort();
        pauseUntil = (await processEmbedding(job, shutdown.signal)) ?? 0;
        schedule(0);
      } else {
        // One indexed look-ahead prevents idle backoff delaying short retries.
        const jittered = idleMs * (0.9 + Math.random() * 0.2);
        const delay = notified
          ? 0
          : Math.min(
              jittered,
              next === undefined ? Infinity : Math.max(100, next - Date.now()),
            );
        idleMs = Math.min(maxIdleMs, idleMs * 2);
        schedule(delay);
      }
    } catch {
      // Neither note bodies nor provider/connection credentials belong in logs.
      console.warn(JSON.stringify({ event: "embedding_worker_unavailable" }));
      pauseUntil = Date.now() + idleMs;
      idleMs = Math.min(maxIdleMs, idleMs * 2);
      schedule(idleMs);
    }
  }

  setEmbeddingWakeup(wake);
  schedule(0);
  return {
    async stop() {
      stopping = true;
      setEmbeddingWakeup();
      clearTimeout(timer);
      if (!running) return;
      let drain: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          running,
          new Promise<void>((resolve) => {
            drain = setTimeout(resolve, 3000);
          }),
        ]);
      } finally {
        clearTimeout(drain);
      }
      shutdown.abort();
      await running;
    },
  };
}
