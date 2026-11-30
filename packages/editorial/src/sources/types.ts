import { z } from "zod";
import { igdbGameFactsSchema } from "../schemas.ts";

export const zodiacSigns = [
  "aries",
  "taurus",
  "gemini",
  "cancer",
  "leo",
  "virgo",
  "libra",
  "scorpio",
  "sagittarius",
  "capricorn",
  "aquarius",
  "pisces",
] as const;

export const zodiacSignSchema = z.enum(zodiacSigns);
export type ZodiacSign = z.infer<typeof zodiacSignSchema>;

export const commercialVerdictSchema = z.enum([
  "allowed",
  "allowed-with-attribution",
  "rights-gated",
  "discovery-only",
  "secondary-only",
  "local-fallback",
  "approval-required",
  "excluded-or-unconfigured",
]);
export type CommercialVerdict = z.infer<typeof commercialVerdictSchema>;

export const sourceStatusSchema = z.enum([
  "configured",
  "unconfigured",
  "disabled",
  "local",
  "optional-unconfigured",
]);
export type SourceStatus = z.infer<typeof sourceStatusSchema>;

export const authRequirementSchema = z.enum([
  "none",
  "user-agent",
  "custom-user-agent-header",
  "optional-key",
  "required-key",
  "oauth-client-credentials",
  "local",
]);
export type AuthRequirement = z.infer<typeof authRequirementSchema>;

export const adapterAuthStateSchema = z.object({
  requirement: authRequirementSchema,
  configured: z.boolean(),
  keyEnvVars: z.array(z.string()),
  missingEnvVars: z.array(z.string()),
  approvalEnvVar: z.string().optional(),
  approvalGranted: z.boolean().optional(),
  reason: z.string().optional(),
});
export type AdapterAuthState = z.infer<typeof adapterAuthStateSchema>;

export const rateLimitPolicySchema = z.object({
  maxRequests: z.number().positive(),
  windowMs: z.number().positive(),
  minIntervalMs: z.number().nonnegative().default(0),
  maxConcurrent: z.number().int().positive().default(1),
  published: z.boolean(),
  note: z.string().optional(),
});
export type RateLimitPolicy = z.infer<typeof rateLimitPolicySchema>;

export const rateLimitStateSchema = z.object({
  requestCount: z.number().int().nonnegative(),
  windowStartedAt: z.string(),
  inFlight: z.number().int().nonnegative(),
  lastRequestAt: z.string().optional(),
  remaining: z.number().int().nonnegative(),
  retryAfterMs: z.number().int().nonnegative().optional(),
});
export type RateLimitState = z.infer<typeof rateLimitStateSchema>;

export const circuitStateSchema = z.enum(["closed", "open", "half-open"]);
export type CircuitState = z.infer<typeof circuitStateSchema>;

export const healthStateSchema = z.object({
  state: z.enum(["healthy", "degraded", "unhealthy", "unconfigured", "unknown"]),
  circuit: circuitStateSchema,
  checkedAt: z.string(),
  detail: z.string().optional(),
});
export type HealthState = z.infer<typeof healthStateSchema>;

export const freshnessPolicySchema = z.object({
  ttlMs: z.number().positive(),
  staleAfterMs: z.number().positive().optional(),
  refreshBeforeExpiryMs: z.number().nonnegative().default(0),
  editorialDateKey: z.boolean().default(false),
});
export type FreshnessPolicy = z.infer<typeof freshnessPolicySchema>;

export const cacheMetadataSchema = z.object({
  cacheKey: z.string().min(1),
  sourceId: z.string().min(1),
  queryHash: z.string().min(1),
  fetchedAt: z.string(),
  expiresAt: z.string(),
  ttlMs: z.number().positive(),
  stale: z.boolean(),
  rawHash: z.string().regex(/^[a-f0-9]{64}$/),
  backendKey: z.string().min(1),
});
export type CacheMetadata = z.infer<typeof cacheMetadataSchema>;

export const licenceSchema = z.object({
  name: z.string().min(1),
  url: z.string().url().optional(),
  shareAlike: z.boolean().default(false),
  commercialUse: z.boolean(),
  requiresAttribution: z.boolean(),
  publicDomain: z.boolean().default(false),
});
export type Licence = z.infer<typeof licenceSchema>;

export const attributionSchema = z.object({
  text: z.string().min(1),
  sourceName: z.string().min(1),
  sourceUrl: z.string().url(),
  author: z.string().optional(),
  licence: licenceSchema.optional(),
});
export type Attribution = z.infer<typeof attributionSchema>;

export const rightsDecisionSchema = z.object({
  allowed: z.boolean(),
  reasons: z.array(z.string()),
  missing: z.array(z.string()).default([]),
  licence: licenceSchema.optional(),
  attribution: attributionSchema.optional(),
});
export type RightsDecision = z.infer<typeof rightsDecisionSchema>;

export const sanitizedItemSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  sourceUrl: z.string().url(),
  title: z.string().min(1).max(500),
  summary: z.string().max(5000),
  body: z.string().max(20000).optional(),
  publishedAt: z.string().optional(),
  fetchedAt: z.string(),
  author: z.string().max(300).optional(),
  licence: licenceSchema,
  attribution: attributionSchema,
  reuseAllowed: z.boolean(),
  rawHash: z.string().regex(/^[a-f0-9]{64}$/),
  cache: cacheMetadataSchema.optional(),
  usageConstraints: z.array(z.string()).default([]),
  fallbackUsed: z.boolean().default(false),
  igdbGame: igdbGameFactsSchema.optional(),
});
export type SanitizedItem = z.infer<typeof sanitizedItemSchema>;

export const fallbackPolicySchema = z.object({
  name: z.string().min(1),
  kind: z.enum(["none", "local", "secondary-source", "skip"]),
  useWhen: z.array(z.enum(["unconfigured", "request-failed", "validation-failed", "circuit-open", "rights-rejected"])),
});
export type FallbackPolicy = z.infer<typeof fallbackPolicySchema>;

export const sourceDefinitionSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  accounts: z.array(z.string().min(1)).min(1),
  termsUrl: z.string().url(),
  documentationUrl: z.string().url(),
  dateChecked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  commercialVerdict: commercialVerdictSchema,
  attribution: z.string().min(1),
  authRequirement: authRequirementSchema,
  keyEnvVars: z.array(z.string()).default([]),
  keyRequired: z.boolean().default(false),
  approvalEnvVar: z.string().optional(),
  rateLimit: rateLimitPolicySchema,
  freshness: freshnessPolicySchema,
  fallback: fallbackPolicySchema,
  sourceNote: z.string().min(1),
  launchState: z.string().min(1),
});
export type SourceDefinition = z.infer<typeof sourceDefinitionSchema>;

export const adapterFetchContextSchema = z.object({
  now: z.string().optional(),
  editorialDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  env: z.record(z.string(), z.string().optional()).optional(),
});
export type AdapterFetchContext = z.infer<typeof adapterFetchContextSchema>;

export const adapterResultSchema = z.object({
  items: z.array(sanitizedItemSchema),
  cache: cacheMetadataSchema.optional(),
  rateLimit: rateLimitStateSchema,
  health: healthStateSchema,
  skipped: z.array(z.object({ id: z.string(), reason: z.string() })).default([]),
  fallback: z.object({
    used: z.boolean(),
    name: z.string().optional(),
    reason: z.string().optional(),
  }),
});
export type AdapterResult = z.infer<typeof adapterResultSchema>;

export interface SourceAdapter<TQuery = unknown> {
  readonly definition: SourceDefinition;
  authState(env?: Record<string, string | undefined>): AdapterAuthState;
  health(env?: Record<string, string | undefined>): Promise<HealthState>;
  fetchItems(query: TQuery, context?: AdapterFetchContext): Promise<AdapterResult>;
}

export interface AdapterRuntime {
  fetch?: typeof fetch;
  now?: () => Date;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  env?: Record<string, string | undefined>;
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export class AdapterConfigurationError extends Error {
  readonly sourceId: string;

  constructor(sourceId: string, message: string) {
    super(message);
    this.name = "AdapterConfigurationError";
    this.sourceId = sourceId;
  }
}

export class AdapterValidationError extends Error {
  readonly sourceId: string;
  readonly issues: unknown;

  constructor(sourceId: string, message: string, issues: unknown) {
    super(message);
    this.name = "AdapterValidationError";
    this.sourceId = sourceId;
    this.issues = issues;
  }
}

export class AdapterRightsError extends Error {
  readonly sourceId: string;
  readonly decision: RightsDecision;

  constructor(sourceId: string, decision: RightsDecision) {
    super(`Rights rejected for ${sourceId}: ${decision.reasons.join("; ")}`);
    this.name = "AdapterRightsError";
    this.sourceId = sourceId;
    this.decision = decision;
  }
}
