export function systemClock() {
  return { now: () => Date.now() };
}

// Tests move time only through advance(), so nothing ever sleeps.
export function manualClock(start = 1_000_000) {
  let current = start;
  return {
    now: () => current,
    advance(ms) {
      if (!(ms >= 0)) throw new RangeError('the clock cannot move backwards');
      current += ms;
      return current;
    },
  };
}
