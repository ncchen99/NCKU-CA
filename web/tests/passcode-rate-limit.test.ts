import assert from "node:assert/strict";
import test from "node:test";
import {
  PASSCODE_MAX_FAILURES,
  PASSCODE_WINDOW_MS,
  formatRetryAfter,
  getPasscodeLock,
  nextPasscodeFailureState,
  remainingPasscodeAttempts,
} from "../src/lib/passcode-rate-limit";

test("passcode attempts lock after max failures within the window", () => {
  const start = 1_000_000;
  let state = null as ReturnType<typeof nextPasscodeFailureState> | null;
  for (let i = 0; i < PASSCODE_MAX_FAILURES - 1; i += 1) {
    state = nextPasscodeFailureState(state, start + i * 1000);
    assert.deepEqual(getPasscodeLock(state, start + i * 1000), { locked: false });
  }
  state = nextPasscodeFailureState(state, start + 10_000);
  assert.equal(state.failures, PASSCODE_MAX_FAILURES);
  assert.equal(remainingPasscodeAttempts(state), 0);

  const lock = getPasscodeLock(state, start + 60_000);
  assert.equal(lock.locked, true);
  assert.equal(lock.locked && lock.retryAfterSec, (PASSCODE_WINDOW_MS - 60_000) / 1000);
});

test("passcode lock expires and the counter restarts after the window", () => {
  const start = 5_000_000;
  const locked = { failures: PASSCODE_MAX_FAILURES, window_started_at_ms: start };
  const after = start + PASSCODE_WINDOW_MS;
  assert.deepEqual(getPasscodeLock(locked, after), { locked: false });
  assert.deepEqual(nextPasscodeFailureState(locked, after), {
    failures: 1,
    window_started_at_ms: after,
  });
});

test("formatRetryAfter rounds up to whole minutes", () => {
  assert.equal(formatRetryAfter(30), "1 分鐘");
  assert.equal(formatRetryAfter(61), "2 分鐘");
  assert.equal(formatRetryAfter(600), "10 分鐘");
});
