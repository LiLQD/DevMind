import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import redis from "../config/redis.ts";
import {
  searchWindowScript,
  userSearchKeyPrefix,
  userSearchLimit,
  userSearchWindowMs,
} from "../services/search-window.ts";

export const userSearchLimiter: RequestHandler = async (req, res, next) => {
  // Mounted after protect: never derive the key from a caller-supplied account ID.
  if (!req.user) {
    res
      .status(401)
      .json({ code: "AUTH_REQUIRED", message: "Sign in to continue." });
    return;
  }
  try {
    // Direct EVAL keeps both cache hits and cache eviction to one round trip.
    const result: unknown = await redis.eval(
      searchWindowScript,
      1,
      `${userSearchKeyPrefix}${req.user.id.toString()}`,
      userSearchLimit,
      userSearchWindowMs,
      randomUUID(),
    );
    if (
      !Array.isArray(result) ||
      result.length !== 3 ||
      !result.every(Number.isSafeInteger) ||
      (result[0] !== 0 && result[0] !== 1) ||
      result[1] < 0 ||
      result[1] > userSearchLimit ||
      (result[0] === 1
        ? result[2] !== 0
        : result[1] !== 0 ||
          result[2] < 1 ||
          result[2] > userSearchWindowMs / 1000)
    )
      throw new Error("Invalid search-window reply");
    if (result[0] === 0) {
      // Successful requests retain the upstream IP-policy headers. A user-policy
      // rejection reports the policy actually responsible for this HTTP 429.
      res.set({
        "Retry-After": String(result[2]),
        "RateLimit-Limit": String(userSearchLimit),
        "RateLimit-Remaining": "0",
        "RateLimit-Reset": String(result[2]),
        "RateLimit-Policy": `${userSearchLimit};w=${userSearchWindowMs / 1000}`,
      });
      res
        .status(429)
        .json({ error: "Search limit exceeded. Try again in an hour." });
      return;
    }
  } catch (error) {
    // Match existing store failures: fail closed through the API error handler.
    next(error);
    return;
  }
  next();
};
