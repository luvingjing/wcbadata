import test from "node:test";
import assert from "node:assert/strict";
import {
  failureCooldownSeconds,
  evaluateLoginRateLimit
} from "../worker/admin-login-security.js";

test("administrator login cooldown grows after consecutive failures", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(failureCooldownSeconds), [1, 7, 20, 60, 300, 300]);
});

test("three requests in a minute are allowed; the fourth is rate limited", () => {
  const now = 1_800_000_000;
  assert.equal(evaluateLoginRateLimit([now - 50, now - 30], now), "allowed");
  assert.equal(evaluateLoginRateLimit([now - 50, now - 30, now - 10], now), "minute_limited");
});

test("the sixth request within fifteen minutes triggers a two-hour ban", () => {
  const now = 1_800_000_000;
  assert.equal(evaluateLoginRateLimit([now - 800, now - 600, now - 400, now - 200], now), "allowed");
  assert.equal(evaluateLoginRateLimit([now - 800, now - 600, now - 400, now - 200, now - 100], now), "banned");
});

test("rate windows are rolling and expired requests do not count", () => {
  const now = 1_800_000_000;
  assert.equal(evaluateLoginRateLimit([now - 901, now - 902, now - 903, now - 904, now - 905], now), "allowed");
  assert.equal(evaluateLoginRateLimit([now - 61, now - 62, now - 63], now), "allowed");
});
