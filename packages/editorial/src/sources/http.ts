import type { CircuitState, RateLimitPolicy, RateLimitState } from "./types.ts";

export interface HttpRuntime {
  fetch?: typeof fetch;
  now?: () => Date;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryOnStatuses: number[];
}

export interface CircuitBreakerOptions {
  failureThreshold: number;
  resetAfterMs: number;
  halfOpenMaxInFlight: number;
}

export interface HttpClientOptions extends HttpRuntime {
  userAgent: string;
  rateLimit: RateLimitPolicy;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  retry?: Partial<RetryPolicy>;
  circuitBreaker?: Partial<CircuitBreakerOptions>;
}

export interface HttpRequestOptions {
  method?: "GET" | "POST" | "HEAD";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface HttpResponseData {
  status: number;
  statusText: string;
  url: string;
  headers: Record<string, string>;
  bodyText: string;
  redirects: number;
  retryAfterMs?: number;
}

export class HttpRequestError extends Error {
  readonly status?: number;
  readonly response?: HttpResponseData;

  constructor(message: string, status?: number, response?: HttpResponseData) {
    super(message);
    this.name = "HttpRequestError";
    this.status = status;
    this.response = response;
  }
}

export class CircuitOpenError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super("Circuit breaker is open");
    this.name = "CircuitOpenError";
    this.retryAfterMs = retryAfterMs;
  }
}

const defaultRetry: RetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 250,
  maxDelayMs: 10_000,
  retryOnStatuses: [408, 425, 429, 500, 502, 503, 504],
};

const unsafeHeaderNames = new Set([
  "cookie",
  "cookie2",
  "proxy-authorization",
  "referer",
  "origin",
  "sec-fetch-mode",
  "sec-fetch-site",
  "sec-fetch-dest",
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseRetryAfter(value: string | null, now = new Date()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - now.getTime());
  return undefined;
}

export function backoffWithJitter(input: {
  attempt: number;
  baseDelayMs: number;
  maxDelayMs: number;
  random?: () => number;
  retryAfterMs?: number;
}): number {
  const exponential = input.baseDelayMs * 2 ** Math.max(0, input.attempt - 1);
  const jitterFactor = 0.5 + (input.random?.() ?? Math.random()) * 0.5;
  const jittered = Math.min(input.maxDelayMs, Math.ceil(exponential * jitterFactor));
  return Math.max(jittered, input.retryAfterMs ?? 0);
}

export function retryDecision(input: {
  attempt: number;
  status?: number;
  networkError?: boolean;
  retry: RetryPolicy;
  random?: () => number;
  retryAfterMs?: number;
}): { retry: boolean; delayMs: number; reason: string } {
  if (input.attempt >= input.retry.maxAttempts) {
    return { retry: false, delayMs: 0, reason: "max-attempts" };
  }
  const statusRetry = input.status !== undefined && input.retry.retryOnStatuses.includes(input.status);
  if (!statusRetry && !input.networkError) {
    return { retry: false, delayMs: 0, reason: "not-retryable" };
  }
  return {
    retry: true,
    delayMs: backoffWithJitter({
      attempt: input.attempt,
      baseDelayMs: input.retry.baseDelayMs,
      maxDelayMs: input.retry.maxDelayMs,
      random: input.random,
      retryAfterMs: input.retryAfterMs,
    }),
    reason: input.networkError ? "network-error" : `status-${input.status}`,
  };
}

export class PerSourceRateLimiter {
  private readonly policy: RateLimitPolicy;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private windowStartedAtMs: number;
  private requestCount = 0;
  private inFlightCount = 0;
  private lastRequestAtMs: number | undefined;
  private retryAfterUntilMs = 0;

  constructor(policy: RateLimitPolicy, now: () => Date = () => new Date(), sleep = defaultSleep) {
    this.policy = policy;
    this.now = now;
    this.sleep = sleep;
    this.windowStartedAtMs = now().getTime();
  }

  private rollWindow(): void {
    const current = this.now().getTime();
    if (current - this.windowStartedAtMs >= this.policy.windowMs) {
      this.windowStartedAtMs = current;
      this.requestCount = 0;
    }
  }

  async acquire(): Promise<void> {
    for (;;) {
      this.rollWindow();
      const current = this.now().getTime();
      const sinceLast = this.lastRequestAtMs === undefined ? Number.POSITIVE_INFINITY : current - this.lastRequestAtMs;
      const windowWait = this.requestCount >= this.policy.maxRequests
        ? this.policy.windowMs - (current - this.windowStartedAtMs)
        : 0;
      const intervalWait = Math.max(0, this.policy.minIntervalMs - sinceLast);
      const concurrencyWait = this.inFlightCount >= this.policy.maxConcurrent ? 25 : 0;
      const retryWait = Math.max(0, this.retryAfterUntilMs - current);
      const waitMs = Math.max(windowWait, intervalWait, concurrencyWait, retryWait);
      if (waitMs <= 0) {
        this.requestCount += 1;
        this.inFlightCount += 1;
        this.lastRequestAtMs = current;
        this.retryAfterUntilMs = 0;
        return;
      }
      await this.sleep(waitMs);
    }
  }

  release(retryAfterMs?: number): void {
    this.inFlightCount = Math.max(0, this.inFlightCount - 1);
    if (retryAfterMs !== undefined) {
      this.retryAfterUntilMs = Math.max(this.retryAfterUntilMs, this.now().getTime() + retryAfterMs);
    }
  }

  state(): RateLimitState {
    this.rollWindow();
    return {
      requestCount: this.requestCount,
      windowStartedAt: new Date(this.windowStartedAtMs).toISOString(),
      inFlight: this.inFlightCount,
      lastRequestAt: this.lastRequestAtMs === undefined ? undefined : new Date(this.lastRequestAtMs).toISOString(),
      remaining: Math.max(0, this.policy.maxRequests - this.requestCount),
      retryAfterMs: this.retryAfterUntilMs > this.now().getTime() ? this.retryAfterUntilMs - this.now().getTime() : undefined,
    };
  }
}

export class CircuitBreaker {
  private readonly options: CircuitBreakerOptions;
  private readonly now: () => Date;
  private failures = 0;
  private openedAtMs: number | undefined;
  private halfOpenInFlight = 0;
  private stateValue: CircuitState = "closed";

  constructor(options: Partial<CircuitBreakerOptions> = {}, now: () => Date = () => new Date()) {
    this.options = {
      failureThreshold: options.failureThreshold ?? 3,
      resetAfterMs: options.resetAfterMs ?? 30_000,
      halfOpenMaxInFlight: options.halfOpenMaxInFlight ?? 1,
    };
    this.now = now;
  }

  get state(): CircuitState {
    if (this.stateValue === "open" && this.openedAtMs !== undefined) {
      const elapsed = this.now().getTime() - this.openedAtMs;
      if (elapsed >= this.options.resetAfterMs) {
        this.stateValue = "half-open";
        this.halfOpenInFlight = 0;
      }
    }
    return this.stateValue;
  }

  beforeRequest(): void {
    const state = this.state;
    if (state === "open") {
      const elapsed = this.openedAtMs === undefined ? 0 : this.now().getTime() - this.openedAtMs;
      throw new CircuitOpenError(Math.max(0, this.options.resetAfterMs - elapsed));
    }
    if (state === "half-open") {
      if (this.halfOpenInFlight >= this.options.halfOpenMaxInFlight) {
        throw new CircuitOpenError(this.options.resetAfterMs);
      }
      this.halfOpenInFlight += 1;
    }
  }

  afterSuccess(): void {
    this.failures = 0;
    this.openedAtMs = undefined;
    this.halfOpenInFlight = 0;
    this.stateValue = "closed";
  }

  afterFailure(): void {
    if (this.state === "half-open") {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
      this.failures = this.options.failureThreshold;
    } else {
      this.failures += 1;
    }
    if (this.failures >= this.options.failureThreshold) {
      this.stateValue = "open";
      this.openedAtMs = this.now().getTime();
    }
  }

  snapshot(): { state: CircuitState; failures: number; openedAt?: string } {
    return {
      state: this.state,
      failures: this.failures,
      openedAt: this.openedAtMs === undefined ? undefined : new Date(this.openedAtMs).toISOString(),
    };
  }
}

function sanitizeHeaders(input: Record<string, string> | undefined): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [name, value] of Object.entries(input ?? {})) {
    const lower = name.toLowerCase();
    if (!unsafeHeaderNames.has(lower) && !lower.startsWith("sec-")) {
      output[name] = value;
    }
  }
  return output;
}

function responseHeaders(headers: Headers): Record<string, string> {
  const output: Record<string, string> = {};
  headers.forEach((value, key) => {
    output[key.toLowerCase()] = value;
  });
  return output;
}

async function readCappedText(response: Response, maxBytes: number): Promise<string> {
  const length = response.headers.get("content-length");
  if (length !== null && Number(length) > maxBytes) {
    throw new HttpRequestError(`Response exceeds ${maxBytes} byte cap`, response.status);
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new HttpRequestError(`Response exceeds ${maxBytes} byte cap`, response.status);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    if (part.value) {
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new HttpRequestError(`Response exceeds ${maxBytes} byte cap`, response.status);
      }
      chunks.push(part.value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export class HttpClient {
  readonly userAgent: string;
  readonly limiter: PerSourceRateLimiter;
  readonly breaker: CircuitBreaker;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly maxRedirects: number;
  private readonly retry: RetryPolicy;

  constructor(options: HttpClientOptions) {
    this.userAgent = options.userAgent;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.sleep = options.sleep ?? defaultSleep;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.maxBytes = options.maxBytes ?? 2_000_000;
    this.maxRedirects = options.maxRedirects ?? 3;
    this.retry = { ...defaultRetry, ...options.retry };
    this.limiter = new PerSourceRateLimiter(options.rateLimit, this.now, this.sleep);
    this.breaker = new CircuitBreaker(options.circuitBreaker, this.now);
  }

  rateLimitState(): RateLimitState {
    return this.limiter.state();
  }

  async request(url: string, options: HttpRequestOptions = {}): Promise<HttpResponseData> {
    let attempt = 0;
    let lastError: unknown;
    let latestRetryAfterMs: number | undefined;
    while (attempt < this.retry.maxAttempts) {
      attempt += 1;
      try {
        const response = await this.requestOnce(url, options);
        if (response.status >= 400) {
          const decision = retryDecision({
            attempt,
            status: response.status,
            retry: this.retry,
            random: this.random,
            retryAfterMs: response.retryAfterMs,
          });
          latestRetryAfterMs = response.retryAfterMs;
          if (decision.retry) {
            await this.sleep(decision.delayMs);
            continue;
          }
          this.breaker.afterFailure();
          throw new HttpRequestError(`HTTP ${response.status} for ${url}`, response.status, response);
        }
        this.breaker.afterSuccess();
        latestRetryAfterMs = response.retryAfterMs;
        return response;
      } catch (error) {
        lastError = error;
        if (error instanceof CircuitOpenError) {
          throw error;
        }
        if (error instanceof HttpRequestError && (error.response !== undefined || error.message.includes("byte cap") || error.message.includes("Redirect limit"))) {
          throw error;
        }
        this.breaker.afterFailure();
        const decision = retryDecision({
          attempt,
          networkError: true,
          retry: this.retry,
          random: this.random,
        });
        if (!decision.retry) break;
        await this.sleep(decision.delayMs);
      } finally {
        if (this.limiter.state().inFlight > 0) {
          this.limiter.release(latestRetryAfterMs);
        }
      }
    }
    if (lastError instanceof Error) throw lastError;
    throw new HttpRequestError(`Request failed for ${url}`);
  }

  async requestJson<T>(url: string, options: HttpRequestOptions = {}): Promise<{ data: T; response: HttpResponseData }> {
    const response = await this.request(url, options);
    let data: unknown;
    try {
      data = JSON.parse(response.bodyText);
    } catch (error) {
      throw new HttpRequestError(`Invalid JSON for ${url}: ${error instanceof Error ? error.message : "parse failure"}`, response.status, response);
    }
    return { data: data as T, response };
  }

  private async requestOnce(url: string, options: HttpRequestOptions): Promise<HttpResponseData> {
    this.breaker.beforeRequest();
    await this.limiter.acquire();
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const maxBytes = options.maxBytes ?? this.maxBytes;
    const maxRedirects = options.maxRedirects ?? this.maxRedirects;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let currentUrl = url;
      let redirects = 0;
      for (;;) {
        const headers = sanitizeHeaders(options.headers);
        headers["user-agent"] = this.userAgent;
        headers.accept = headers.accept ?? "application/json, application/xml, text/xml, text/plain;q=0.8";
        const response = await this.fetchImpl(currentUrl, {
          method: options.method ?? "GET",
          headers,
          body: options.body,
          redirect: "manual",
          signal: controller.signal,
        });
        const headersObject = responseHeaders(response.headers);
        const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), this.now());
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get("location");
          if (!location) {
            throw new HttpRequestError(`Redirect without location for ${currentUrl}`, response.status);
          }
          redirects += 1;
          if (redirects > maxRedirects) {
            throw new HttpRequestError(`Redirect limit ${maxRedirects} exceeded for ${url}`, response.status);
          }
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }
        const bodyText = await readCappedText(response, maxBytes);
        return {
          status: response.status,
          statusText: response.statusText,
          url: currentUrl,
          headers: headersObject,
          bodyText,
          redirects,
          retryAfterMs,
        };
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

export function identifyingUserAgent(product = "DVNT-Editorial", contactEnv?: string): string {
  const contact = contactEnv?.trim();
  return contact ? `${product}/0.1 (${contact})` : `${product}/0.1 (editorial-source-registry)`;
}
