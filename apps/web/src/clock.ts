let offset: number | undefined;

export function clockSample(serverNow: number, received: number, rtt = 0, previous?: number) {
  const sample = serverNow - (received - rtt / 2);
  return previous === undefined || Math.abs(sample - previous) > 1000
    ? sample
    : previous + (sample - previous) * 0.2;
}

export function observeClock(serverNow: number, sent?: number) {
  const received = performance.now();
  offset = clockSample(serverNow, received, sent === undefined ? 0 : received - sent, offset);
}

export function now() {
  return offset === undefined ? Date.now() : performance.now() + offset;
}
