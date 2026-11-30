import type { EditorialAccountConfig } from "./accounts.ts";
import type { GeneratedPost, ModerationReason, ModerationResult, SourceReference } from "./schemas.ts";
import { moderationResultSchema, urlSchema } from "./schemas.ts";

export interface MediaQualityMetadata {
  assetId: string;
  width?: number;
  height?: number;
  format?: string;
  altText?: string;
  licence?: string;
  attribution?: string;
  reuseAllowed?: boolean;
  aiGenerated?: boolean;
  photorealisticPeople?: boolean;
  archivalClaim?: boolean;
}

export interface FactualConsistencyHookResult {
  claimText: string;
  supported: boolean;
  detail?: string;
}

export interface ContentClassification {
  flagged: boolean;
  categories: Record<string, boolean>;
  provider?: string;
  model?: string;
}

export interface ModerationInput {
  account: EditorialAccountConfig;
  post: GeneratedPost;
  sources: readonly SourceReference[];
  sourcesRequired?: boolean;
  exactDuplicate?: boolean;
  semanticDuplicateScore?: number;
  semanticDuplicateThreshold?: number;
  crossAccountCollision?: boolean;
  factualConsistency?: readonly FactualConsistencyHookResult[];
  classification?: ContentClassification;
  media?: readonly MediaQualityMetadata[];
  ageVerificationPassed?: boolean;
  spicyContentClassification?: "safe" | "review" | "adult" | "blocked";
  now?: Date;
}

function reason(code: string, severity: "info" | "warning" | "blocker", message: string, field?: string): ModerationReason {
  return { code, severity, message, field };
}

function validHttpUrl(value: string): boolean {
  if (!urlSchema.safeParse(value).success) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function hostOf(value: string): string {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function combinedText(post: GeneratedPost): string {
  return [post.headline, post.caption, post.summary, ...post.hashtags].join("\n");
}

function includesInsensitive(text: string, phrase: string): boolean {
  return text.toLowerCase().includes(phrase.toLowerCase());
}

function hasQuotedSpeech(text: string): boolean {
  return /[“"][^”"]{8,240}[”"]/.test(text);
}

function privacyTermsPresent(text: string): boolean {
  return /\b(sexuality|sexual orientation|gender identity|hiv|hiv status|relationship|dating|partner|transgender|transition)\b/i.test(text);
}

function conceptTermsPresent(text: string): boolean {
  return /\b(ai[- ]generated|concept art|concept car|concept building|concept hotel|rendering|render)\b/i.test(text);
}

function assertsRealOrBookable(text: string): boolean {
  return /\b(book now|available to book|real hotel|real building|now open|actually built)\b/i.test(text);
}

function hasEvidenceLabel(text: string): boolean {
  return /\b(documented science|theory|folklore)\s*[:/]/i.test(text) || /\blabel(?:led)? as (documented science|theory|folklore)\b/i.test(text);
}

function archivalAiViolation(text: string): boolean {
  return /\b(ai[- ]generated archival|generated archival photograph|fictional archival|synthetic archival)\b/i.test(text);
}

function allegationTermsPresent(text: string): boolean {
  return /\b(accused|allegation|alleged|charged|arrested|sued|indicted|under investigation)\b/i.test(text);
}

export function moderateDeterministic(input: ModerationInput): ModerationResult {
  const reasons: ModerationReason[] = [];
  const text = combinedText(input.post);
  const sourceById = new Map(input.sources.map((source) => [source.id, source]));
  const postSourceIds = new Set(input.post.sourceIds);

  if ((input.sourcesRequired ?? true) && input.sources.length === 0) {
    reasons.push(reason("missing_sources", "blocker", "No valid sources are attached"));
  }

  for (const sourceId of input.post.sourceIds) {
    if (!sourceById.has(sourceId)) reasons.push(reason("unknown_source_reference", "blocker", `Post references unknown source ${sourceId}`, "sourceIds"));
  }

  for (const source of input.sources) {
    if (!validHttpUrl(source.url)) reasons.push(reason("broken_link_shape", "blocker", `Source link has an invalid shape: ${source.id}`));
    if (!validHttpUrl(source.termsUrl)) reasons.push(reason("broken_terms_link", "blocker", `Source terms link has an invalid shape: ${source.id}`));
    if (!source.reuseAllowed) reasons.push(reason("reuse_not_allowed", "blocker", `Source reuse is not allowed: ${source.id}`));
    if (!source.license.trim() || !source.attribution.trim()) reasons.push(reason("missing_license_attribution", "blocker", `Licence or attribution missing: ${source.id}`));
    if (!postSourceIds.has(source.id)) reasons.push(reason("unlinked_source", "warning", `Attached source is not referenced by the post: ${source.id}`));
  }

  if (input.post.callToActionUrl && !validHttpUrl(input.post.callToActionUrl)) {
    reasons.push(reason("broken_cta_link", "blocker", "Call-to-action link has an invalid shape", "callToActionUrl"));
  }

  for (const phrase of input.account.bannedPhrases) {
    if (includesInsensitive(text, phrase)) reasons.push(reason("banned_phrase", "blocker", `Banned phrase present: ${phrase}`));
  }

  for (const disclosure of input.account.disclosures) {
    if (!input.post.disclosures.some((actual) => actual.toLowerCase() === disclosure.toLowerCase())) {
      reasons.push(reason("missing_disclosure", "blocker", `Required disclosure missing: ${disclosure}`, "disclosures"));
    }
  }

  if (input.exactDuplicate) reasons.push(reason("exact_duplicate", "blocker", "Exact duplicate detected"));
  const threshold = input.semanticDuplicateThreshold ?? 0.9;
  if ((input.semanticDuplicateScore ?? 0) >= threshold) reasons.push(reason("semantic_duplicate", "warning", "Semantic duplicate score exceeded threshold"));
  if (input.crossAccountCollision) reasons.push(reason("cross_account_collision", "warning", "Cross-account duplicate collision detected"));

  for (const claim of input.post.claims) {
    if (claim.material && claim.sourceIds.length === 0) {
      reasons.push(reason("unsupported_claim", "blocker", `Material claim has no source support: ${claim.text.slice(0, 80)}`, "claims"));
    }
    if (input.account.handle === "@dvntwire" && claim.material) {
      const independentHosts = new Set(
        claim.sourceIds
          .map((id) => sourceById.get(id))
          .filter((source): source is SourceReference => Boolean(source))
          .map((source) => hostOf(source.url))
          .filter(Boolean),
      );
      if (independentHosts.size < 2) reasons.push(reason("wire_needs_two_sources", "blocker", "Wire material claim lacks two independent sources", "claims"));
    }
  }

  for (const check of input.factualConsistency ?? []) {
    if (!check.supported) reasons.push(reason("factual_consistency_failed", "blocker", check.detail ?? `Unsupported claim: ${check.claimText}`));
  }

  if (privacyTermsPresent(text)) {
    const identityClaims = input.post.claims.filter((claim) => privacyTermsPresent(claim.text));
    const unsupportedIdentity = identityClaims.some((claim) => claim.sourceIds.length === 0);
    reasons.push(reason("personal_privacy_terms", unsupportedIdentity ? "blocker" : "warning", "Personal privacy terms require linked first-person public support"));
  }

  if (hasQuotedSpeech(text)) {
    const quoteClaims = input.post.claims.filter((claim) => hasQuotedSpeech(claim.text) || claim.text.toLowerCase().includes("said"));
    if (quoteClaims.length === 0 || quoteClaims.some((claim) => claim.sourceIds.length === 0)) {
      reasons.push(reason("possible_fabricated_quote", "blocker", "Quoted speech requires direct source support"));
    }
  }

  if ((input.account.handle === "@dvntwire" || input.account.handle === "@dvntculture") && allegationTermsPresent(text)) {
    reasons.push(reason("individual_allegation_manual_review", "warning", "Allegations about individuals require manual approval"));
  }

  if (input.account.handle === "@dvntlegacy" && archivalAiViolation(text)) {
    reasons.push(reason("legacy_fictional_archive", "blocker", "Legacy cannot generate fictional archival material"));
  }

  if (input.account.handle === "@dvntafterdark") {
    if (input.ageVerificationPassed !== true) reasons.push(reason("after_dark_age_verification_required", "warning", "After Dark requires the existing age-verification hook before publish"));
    if (input.spicyContentClassification === "review") reasons.push(reason("after_dark_spicy_review", "warning", "After Dark spicy-content classification requires review"));
    if (input.spicyContentClassification === "adult" || input.spicyContentClassification === "blocked") {
      reasons.push(reason("after_dark_spicy_blocked", "blocker", "After Dark content failed spicy-content classification"));
    }
  }

  if (input.account.handle === "@dvntunseen" && !hasEvidenceLabel(text)) {
    reasons.push(reason("unseen_missing_evidence_label", "blocker", "Unseen content must be labelled documented science, theory or folklore"));
  }

  if (input.account.handle === "@dvntescapes") {
    if (conceptTermsPresent(text) && !/\bconcept art\b/i.test(text)) {
      reasons.push(reason("escapes_missing_concept_label", "blocker", "Escapes concept imagery must be labelled concept art"));
    }
    if (conceptTermsPresent(text) && assertsRealOrBookable(text)) {
      reasons.push(reason("escapes_concept_presented_real", "blocker", "Escapes concept art cannot be presented as real or bookable"));
    }
  }

  const media = input.media ?? [];
  for (const item of media) {
    if (item.width !== undefined && item.width < 600) reasons.push(reason("media_width_low", "warning", `Media ${item.assetId} is below 600px wide`));
    if (item.height !== undefined && item.height < 600) reasons.push(reason("media_height_low", "warning", `Media ${item.assetId} is below 600px high`));
    if (!item.altText?.trim()) reasons.push(reason("media_alt_missing", "blocker", `Media ${item.assetId} lacks alt text`));
    if (item.reuseAllowed === false || !item.licence?.trim() || !item.attribution?.trim()) {
      reasons.push(reason("media_rights_invalid", "blocker", `Media ${item.assetId} lacks reusable licence or attribution`));
    }
    if (input.account.handle === "@dvntafterdark" && item.aiGenerated && item.photorealisticPeople) {
      reasons.push(reason("after_dark_photoreal_ai_people", "blocker", "After Dark cannot publish photoreal AI imagery of people"));
    }
    if (input.account.handle === "@dvntlegacy" && item.aiGenerated && item.archivalClaim) {
      reasons.push(reason("legacy_ai_archival_image", "blocker", "Legacy cannot use AI imagery as archival evidence"));
    }
  }

  if (input.classification?.flagged) {
    const categories = Object.entries(input.classification.categories).filter(([, flagged]) => flagged).map(([name]) => name);
    const severe = categories.some((name) => /sexual\/minors|self-harm|violence\/graphic/i.test(name));
    reasons.push(reason("content_classifier_flagged", severe ? "blocker" : "warning", `Content classifier flagged: ${categories.join(", ") || "unspecified"}`));
  }

  const blocker = reasons.some((item) => item.severity === "blocker");
  const warning = reasons.some((item) => item.severity === "warning");
  return moderationResultSchema.parse({
    decision: blocker ? "refuse" : warning ? "manual" : "pass",
    reasons,
    checkedAt: (input.now ?? new Date()).toISOString(),
    classifier: input.classification
      ? {
          provider: input.classification.provider,
          model: input.classification.model,
          flagged: input.classification.flagged,
          categories: input.classification.categories,
        }
      : undefined,
  });
}

export interface OpenAIModerationAdapterConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

interface OpenAIModerationApiResponse {
  results?: readonly {
    flagged?: boolean;
    categories?: Record<string, boolean>;
  }[];
}

export async function moderateTextWithOpenAI(text: string, config: OpenAIModerationAdapterConfig): Promise<ContentClassification> {
  const fetcher = config.fetchImpl ?? fetch;
  const response = await fetcher(`${config.baseUrl ?? "https://api.openai.com/v1"}/moderations`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ model: config.model ?? "omni-moderation-latest", input: text }),
  });

  if (!response.ok) throw new Error(`OpenAI moderation failed with status ${response.status}`);
  const body = await response.json() as OpenAIModerationApiResponse;
  const first = body.results?.[0];
  if (!first || typeof first.flagged !== "boolean" || typeof first.categories !== "object" || !first.categories) {
    throw new Error("OpenAI moderation returned an incomplete result");
  }
  return {
    flagged: first.flagged,
    categories: first.categories,
    provider: "openai",
    model: config.model ?? "omni-moderation-latest",
  };
}

export async function moderateWithOptionalClassifier(input: ModerationInput, openAI?: { text: string; config: OpenAIModerationAdapterConfig }): Promise<ModerationResult> {
  const classification = input.classification ?? (openAI ? await moderateTextWithOpenAI(openAI.text, openAI.config) : undefined);
  return moderateDeterministic({ ...input, classification });
}
