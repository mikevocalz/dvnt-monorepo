export const EDITORIAL_MAX_BODY_BYTES = 16 * 1024;

export class BodyTooLargeError extends Error {
  constructor(limit: number) {
    super(`Request body exceeded ${limit} bytes`);
    this.name = "BodyTooLargeError";
  }
}

export class InvalidJsonError extends Error {
  constructor() {
    super("Request body is not valid JSON");
    this.name = "InvalidJsonError";
  }
}

// Reads a web stream with a hard byte cap, aborting as soon as the cap is
// passed rather than buffering the whole body first.
export async function readBodyWithCap(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number = EDITORIAL_MAX_BODY_BYTES,
): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export function parseJsonObject(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new InvalidJsonError();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new InvalidJsonError();
  return parsed as Record<string, unknown>;
}

export function streamFromString(text: string): ReadableStream<Uint8Array> {
  const encoded = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoded);
      controller.close();
    },
  });
}

export interface DispatcherBody {
  jobId: string;
  idempotencyKey: string;
}

export function validateDispatcherBody(parsed: Record<string, unknown>): DispatcherBody {
  const jobId = parsed.jobId;
  const idempotencyKey = parsed.idempotencyKey;
  if (typeof jobId !== "string" || jobId.length < 1 || jobId.length > 160) {
    throw new Error("jobId must be a string of 1 to 160 characters");
  }
  if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 160) {
    throw new Error("idempotencyKey must be a string of 8 to 160 characters");
  }
  return { jobId, idempotencyKey };
}
