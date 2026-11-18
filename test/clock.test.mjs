import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manualClock, systemClock } from '../src/index.mjs';

test('the manual clock only moves when told', () => {
  const clock = manualClock(5000);
  assert.equal(clock.now(), 5000);
  assert.equal(clock.now(), 5000);
  clock.advance(250);
  assert.equal(clock.now(), 5250);
  assert.throws(() => clock.advance(-1), RangeError);
});

test('the system clock reports the current time in milliseconds', () => {
  const now = systemClock().now();
  assert.ok(Number.isInteger(now));
  assert.ok(now > 1_600_000_000_000);
});
