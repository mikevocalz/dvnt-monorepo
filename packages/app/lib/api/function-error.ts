// No imports: safe to pull into any bundle, including isolated test bundles.

/**
 * Pull the real status + body off a supabase-js FunctionsHttpError, whose
 * `context` is the underlying Response. Best-effort: a network error has no
 * context at all.
 */
export interface FunctionErrorDescription {
  message: string;
  status?: number;
  code?: string;
  /** Typed refusal reason, from the body or its error detail. */
  reason?: string;
  /** Start window sent with reason "too_early". */
  opensAt?: string;
}

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields | null => (value && typeof value === "object" ? value as Fields : null);
const str = (value: unknown) => (typeof value === "string" && value ? value : undefined);

function refusalExtras(parsed: unknown): Pick<FunctionErrorDescription, "reason" | "opensAt"> {
  const body = fields(parsed);
  const detail = fields(fields(body?.error)?.detail) ?? fields(body?.detail);
  const reason = str(body?.reason) ?? str(detail?.reason);
  const opensAt = str(body?.opensAt) ?? str(detail?.opensAt);
  return { ...(reason ? { reason } : {}), ...(opensAt ? { opensAt } : {}) };
}

export async function describeFunctionError(
  error: any,
): Promise<FunctionErrorDescription> {
  const res: Response | undefined = error?.context;
  const status = typeof res?.status === "number" ? res.status : undefined;
  if (res && typeof res.text === "function") {
    try {
      const body = (await res.text()).trim();
      if (body) {
        try {
          const parsed = JSON.parse(body);
          const detail = parsed?.error ?? parsed?.message;
          if (detail && typeof detail === "object" && typeof detail.message === "string") {
            return { message: detail.message, status, ...(typeof detail.code === "string" ? { code: detail.code } : {}), ...refusalExtras(parsed) };
          }
          if (typeof detail === "string" && detail) return { message: detail, status, ...(typeof parsed.code === "string" ? { code: parsed.code } : {}), ...refusalExtras(parsed) };
        } catch {
          // not JSON — fall through to the raw body
        }
        return { message: body.slice(0, 300), status };
      }
    } catch {
      // body already consumed or unreadable
    }
  }
  return { message: error?.message || "Edge function error", status };
}
