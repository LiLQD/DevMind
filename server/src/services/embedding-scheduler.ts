// MongoDB is the queue. This hint only reduces latency for writes in this process.
let wake: (() => void) | undefined;

export function newEmbeddingJob() {
  return { availableAt: new Date(), attempts: 0 };
}

export function setEmbeddingWakeup(callback?: () => void) {
  wake = callback;
}

export function wakeEmbeddingWorker() {
  wake?.();
}
