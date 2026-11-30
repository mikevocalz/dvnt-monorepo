import { z } from "zod";

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const isoDateTimeSchema = z.string().refine((value) => !Number.isNaN(Date.parse(value)), {
  message: "Must be a parseable ISO date-time",
});
export const urlSchema = z.string().url().max(2048);

export const igdbMediaReferenceSchema = z.strictObject({
  kind: z.enum(["cover", "screenshot", "artwork", "video"]),
  igdbId: z.number().int().positive().optional(),
  imageId: z.string().min(1).max(160).optional(),
  videoId: z.string().min(1).max(160).optional(),
  name: z.string().min(1).max(300).optional(),
  url: urlSchema.optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  rightsStatus: z.literal("metadata-only-asset-rights-review-required"),
});

export const igdbReleaseDateFactSchema = z.strictObject({
  igdbId: z.number().int().positive().optional(),
  date: isoDateTimeSchema.optional(),
  human: z.string().min(1).max(160).optional(),
  platformName: z.string().min(1).max(160).optional(),
});

export const igdbRatingsFactSchema = z.strictObject({
  user: z.number().min(0).max(100).optional(),
  userCount: z.number().int().nonnegative().optional(),
  aggregated: z.number().min(0).max(100).optional(),
  aggregatedCount: z.number().int().nonnegative().optional(),
  total: z.number().min(0).max(100).optional(),
  totalCount: z.number().int().nonnegative().optional(),
});

export const igdbGameFactsSchema = z.strictObject({
  kind: z.literal("igdb-game"),
  igdbId: z.number().int().positive(),
  slug: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(300),
  url: urlSchema.optional(),
  firstReleaseAt: isoDateTimeSchema.optional(),
  releaseDates: z.array(igdbReleaseDateFactSchema).max(30).default([]),
  platforms: z.array(z.string().min(1).max(160)).max(50).default([]),
  genres: z.array(z.string().min(1).max(160)).max(50).default([]),
  gameModes: z.array(z.string().min(1).max(160)).max(50).default([]),
  themes: z.array(z.string().min(1).max(160)).max(50).default([]),
  franchises: z.array(z.string().min(1).max(160)).max(50).default([]),
  collections: z.array(z.string().min(1).max(160)).max(50).default([]),
  companies: z.array(z.string().min(1).max(160)).max(50).default([]),
  ratings: igdbRatingsFactSchema.optional(),
  media: z.array(igdbMediaReferenceSchema).max(30).default([]),
  attributionRequired: z.literal(true),
  rights: z.strictObject({
    productionAuthorizationDate: z.literal("2026-11-30"),
    partnershipStatus: z.literal("waitlisted-not-final"),
    dataDumps: z.literal("disabled-until-formal-access"),
    mediaUse: z.literal("rights-conscious-asset-review-required"),
  }),
});

export const sourceReferenceSchema = z.strictObject({
  id: z.string().min(1).max(160),
  provider: z.string().min(1).max(120),
  title: z.string().min(1).max(300),
  url: urlSchema,
  publishedAt: isoDateTimeSchema.optional(),
  fetchedAt: isoDateTimeSchema,
  license: z.string().min(1).max(160),
  attribution: z.string().min(1).max(500),
  termsUrl: urlSchema,
  termsCheckedAt: isoDateSchema,
  reuseAllowed: z.boolean(),
  independent: z.boolean().default(true),
  igdbGame: igdbGameFactsSchema.optional(),
});

export const editorialClaimSchema = z.strictObject({
  text: z.string().min(1).max(500),
  sourceIds: z.array(z.string().min(1)).max(8).default([]),
  material: z.boolean().default(true),
});

export const generatedPostSchema = z.strictObject({
  headline: z.string().min(1).max(120),
  caption: z.string().min(1).max(2200),
  summary: z.string().min(1).max(800),
  altText: z.string().min(1).max(1000),
  category: z.string().min(1).max(80),
  series: z.string().min(1).max(120).optional(),
  disclosures: z.array(z.string().min(1).max(240)).min(1).max(8),
  hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_]+$/u).max(80)).max(12).default([]),
  claims: z.array(editorialClaimSchema).max(20).default([]),
  sourceIds: z.array(z.string().min(1)).max(12).default([]),
  callToActionUrl: urlSchema.optional(),
});

export const moderationDecisionSchema = z.enum(["pass", "manual", "refuse"]);
export const moderationSeveritySchema = z.enum(["info", "warning", "blocker"]);

export const moderationReasonSchema = z.strictObject({
  code: z.string().min(1).max(100),
  severity: moderationSeveritySchema,
  message: z.string().min(1).max(500),
  field: z.string().max(120).optional(),
});

export const moderationResultSchema = z.strictObject({
  decision: moderationDecisionSchema,
  reasons: z.array(moderationReasonSchema).max(100),
  checkedAt: isoDateTimeSchema,
  classifier: z.strictObject({
    provider: z.string().max(80).optional(),
    model: z.string().max(120).optional(),
    flagged: z.boolean().optional(),
    categories: z.record(z.string(), z.boolean()).default({}),
  }).optional(),
});

export const modelUsageCostSchema = z.strictObject({
  provider: z.string().min(1).max(80),
  model: z.string().min(1).max(120),
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  totalTokens: z.number().int().nonnegative().nullable(),
  estimatedCostUsd: z.number().nonnegative().nullable(),
  costStatus: z.enum(["estimated", "unpriced", "provider_reported"]),
  pricingSourceUrl: urlSchema.optional(),
  pricingVerifiedAt: isoDateSchema.optional(),
  recordedAt: isoDateTimeSchema,
});

export const editorialContentStatusSchema = z.enum([
  "draft",
  "rendered",
  "manual_review",
  "approved",
  "scheduled",
  "published",
  "refused",
  "failed",
  "corrected",
  "expired",
]);

export const editorialContentRecordSchema = z.strictObject({
  id: z.string().min(1).max(160),
  accountId: z.string().min(1).max(160),
  editorialDate: isoDateSchema,
  slotKey: z.string().min(1).max(160),
  status: editorialContentStatusSchema,
  post: generatedPostSchema,
  sources: z.array(sourceReferenceSchema).max(20),
  moderation: moderationResultSchema.optional(),
  usage: z.array(modelUsageCostSchema).max(30).default([]),
  exactHash: z.string().regex(/^[a-f0-9]{64}$/),
  semanticEmbeddingKey: z.string().max(200).optional(),
  renderAssetIds: z.array(z.string().min(1).max(160)).max(10).default([]),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  publishedAt: isoDateTimeSchema.optional(),
  correctionNote: z.string().max(800).optional(),
});

export const zodiacSignSchema = z.enum([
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
]);

export const horoscopeSignOutputSchema = z.strictObject({
  sign: zodiacSignSchema,
  headline: z.string().min(1).max(120),
  dailyReading: z.string().min(1).max(900),
  love: z.string().min(1).max(350),
  careerAndMoney: z.string().min(1).max(350),
  todaysEnergy: z.string().min(1).max(240),
  luckyColour: z.string().min(1).max(80),
  luckyNumber: z.number().int().min(1).max(99),
  mostCompatibleSign: zodiacSignSchema,
  closingLine: z.string().min(1).max(180),
  disclosure: z.string().min(1).max(240),
});

export const horoscopeBatchOutputSchema = z.strictObject({
  editorialDate: isoDateSchema,
  signs: z.array(horoscopeSignOutputSchema).length(12),
});

export type IgdbMediaReference = z.infer<typeof igdbMediaReferenceSchema>;
export type IgdbReleaseDateFact = z.infer<typeof igdbReleaseDateFactSchema>;
export type IgdbRatingsFact = z.infer<typeof igdbRatingsFactSchema>;
export type IgdbGameFacts = z.infer<typeof igdbGameFactsSchema>;
export type SourceReference = z.infer<typeof sourceReferenceSchema>;
export type EditorialClaim = z.infer<typeof editorialClaimSchema>;
export type GeneratedPost = z.infer<typeof generatedPostSchema>;
export type ModerationDecision = z.infer<typeof moderationDecisionSchema>;
export type ModerationReason = z.infer<typeof moderationReasonSchema>;
export type ModerationResult = z.infer<typeof moderationResultSchema>;
export type ModelUsageCost = z.infer<typeof modelUsageCostSchema>;
export type EditorialContentRecord = z.infer<typeof editorialContentRecordSchema>;
export type ZodiacSign = z.infer<typeof zodiacSignSchema>;
export type HoroscopeSignOutput = z.infer<typeof horoscopeSignOutputSchema>;
export type HoroscopeBatchOutput = z.infer<typeof horoscopeBatchOutputSchema>;
