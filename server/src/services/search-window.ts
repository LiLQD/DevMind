export const userSearchLimit = 50;
export const userSearchWindowMs = 60 * 60 * 1000;
export const userSearchKeyPrefix = "devmind:rate-limit:user-search:v1:";

// One declared key, server-clock microsecond scores, and at most `limit` members.
// Keep values in ARGV so every request uses the same cached script body.
export const searchWindowScript = `
local limit = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000000 + tonumber(clock[2])
local window = windowMs * 1000
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
local count = redis.call('ZCARD', KEYS[1])
if count < limit then
  local added = redis.call('ZADD', KEYS[1], 'NX', now, ARGV[3])
  count = count + added
  -- A retransmitted member must not move its score or extend the key lifetime.
  -- Expiry has millisecond precision; never expire before a microsecond score.
  if added == 1 then redis.call('PEXPIRE', KEYS[1], windowMs + 1) end
  return {1, limit - count, 0}
end
local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
local retryAfter = math.max(1, math.ceil((tonumber(oldest[2]) + window - now) / 1000000))
return {0, 0, retryAfter}
`;
