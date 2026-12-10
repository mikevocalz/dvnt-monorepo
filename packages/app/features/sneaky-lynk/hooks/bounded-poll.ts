/**
 * A poll that gives up.
 *
 * Waiting on a webhook means re-reading until a row appears. If the webhook is
 * delayed, lost, or the purchase belongs to another account, the row never
 * appears, and an unbounded interval keeps firing a network request for as
 * long as the screen is mounted while the UI claims it will only be "a few
 * seconds".
 *
 * NOT here (honest scope): deciding that the thing being waited for failed.
 * Expiry only means "stop asking on a timer"; the caller says what is true.
 */
export function startBoundedPoll(options: {
  intervalMs: number;
  /** Stop once this much time has passed since the poll started. */
  limitMs: number;
  poll: () => void;
  onExpired: () => void;
}): () => void {
  const startedAt = Date.now();
  let timer: ReturnType<typeof setInterval> | null = setInterval(() => {
    if (Date.now() - startedAt > options.limitMs) {
      stop();
      options.onExpired();
      return;
    }
    options.poll();
  }, options.intervalMs);
  function stop(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }
  return stop;
}
