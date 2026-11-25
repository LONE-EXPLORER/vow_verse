import test from "node:test";
import assert from "node:assert/strict";
import {
  FallbackRateLimitStore,
  MemoryRateLimitStore,
  RedisRateLimitStore,
  type RedisLike,
} from "../rate-limit";

test("memory store counts within a window and resets after it", async () => {
  let t = 1000;
  const s = new MemoryRateLimitStore(() => t);
  assert.equal(await s.hit("a", 100), 1);
  assert.equal(await s.hit("a", 100), 2);
  assert.equal(await s.hit("b", 100), 1);
  t += 100;
  assert.equal(await s.hit("a", 100), 1);
});

test("memory store stays bounded under key flooding", async () => {
  const s = new MemoryRateLimitStore(() => 0);
  for (let i = 0; i < 10_050; i++) await s.hit(`k${i}`, 60_000);
  const size = (s as unknown as { hits: Map<string, unknown> }).hits.size;
  assert.ok(size <= 10_000);
});

function fakeRedis() {
  const counts = new Map<string, number>();
  const expires: Array<[string, number]> = [];
  let quit = false;
  const redis: RedisLike = {
    async incr(k) {
      const n = (counts.get(k) ?? 0) + 1;
      counts.set(k, n);
      return n;
    },
    async pexpire(k, ms) {
      expires.push([k, ms]);
      return 1;
    },
    async quit() {
      quit = true;
      return "OK";
    },
  };
  return { redis, expires, wasQuit: () => quit };
}

test("redis store prefixes keys, sets expiry once, and closes", async () => {
  const f = fakeRedis();
  const s = new RedisRateLimitStore(f.redis);
  assert.equal(await s.hit("x", 5000), 1);
  assert.equal(await s.hit("x", 5000), 2);
  assert.deepEqual(f.expires, [["vv:rl:x", 5000]]);
  await s.close();
  assert.ok(f.wasQuit());
});

test("fallback store uses local memory and reports when primary fails", async () => {
  const errors: unknown[] = [];
  const failing = {
    async hit(): Promise<number> {
      throw new Error("redis down");
    },
  };
  const s = new FallbackRateLimitStore(failing, (e) => errors.push(e));
  assert.equal(await s.hit("k", 1000), 1);
  assert.equal(await s.hit("k", 1000), 2);
  assert.equal(errors.length, 2);
});
