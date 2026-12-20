import type { Server } from "node:http";
import { env } from "./config/env.ts";
import app from "./app.ts";
import mongoose from "mongoose";
import redis from "./config/redis.ts";
import Note from "./models/Note.ts";

import { startEmbeddingWorker } from "./services/embedding-worker.ts";

let worker: ReturnType<typeof startEmbeddingWorker> | undefined;
let httpServer: Server | undefined;
let shuttingDown = false;

const shutdown = async (signal: "SIGTERM" | "SIGINT") => {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`${signal} received. Shutting down...`);
  const forceExit = setTimeout(() => {
    console.error("Forced shutdown after 10 seconds");
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  try {
    const workerStopped = worker?.stop();
    const server = httpServer;
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    await workerStopped;
    await mongoose.connection.close();
    await redis.quit();
    clearTimeout(forceExit);
    process.exit(0);
  } catch (error) {
    clearTimeout(forceExit);
    console.error("Shutdown error:", error);
    process.exit(1);
  }
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

console.log("Starting DevMind server...");
console.log("PORT:", env.PORT);

mongoose
  .connect(env.MONGODB_URI)
  .then(async () => {
    console.log("MongoDB connected");
    if (shuttingDown) return;
    await Note.init();
    if (shuttingDown) return;
    if (env.EMBEDDING_WORKER_ENABLED) worker = startEmbeddingWorker();
    // Node's listen overload accepts numeric strings at runtime.
    httpServer = app.listen(env.PORT as number, "0.0.0.0", () => {
      console.log(`Backend chạy tại http://localhost:${env.PORT}`);
    });
  })
  .catch((error) => {
    console.error("MongoDB connection error:", error);
    process.exit(1);
  });
