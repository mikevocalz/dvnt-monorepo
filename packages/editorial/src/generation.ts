import { generateText, Output, createGateway } from "ai";
import type { LanguageModel } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import type { z } from "zod";
import type { ModelUsageCost } from "./schemas.ts";

export const DEFAULT_ROUTINE_MODEL = "gpt-6-luna";
export const DEFAULT_STRONG_MODEL = "gpt-6-luna";

export interface ModelPricing {
  inputUsdPerMillionTokens: number;
  outputUsdPerMillionTokens: number;
  sourceUrl?: string;
  verifiedAt?: string;
}

export type PricingTable = Readonly<Record<string, ModelPricing>>;

export interface GenerationProviderConfig {
  provider: "openai" | "gateway";
  model: string;
  gatewayModel?: string;
  openAiApiKey?: string;
  gatewayApiKey?: string;
  openAiBaseUrl?: string;
  gatewayBaseUrl?: string;
  organization?: string;
  project?: string;
  pricingTable?: PricingTable;
}

export interface GenerationCallOptions {
  system: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  maxRetries?: number;
  abortSignal?: AbortSignal;
  modelOverride?: string;
  schemaName?: string;
}

export interface GenerationSuccess<T> {
  output: T;
  text: string;
  finishReason: string;
  usage: ModelUsageCost;
  warnings: readonly unknown[];
}

export type GenerationFailureCode = "refusal" | "incomplete" | "invalid_output" | "provider_error";

export class GenerationFailureError extends Error {
  readonly code: GenerationFailureCode;
  readonly cause?: unknown;

  constructor(code: GenerationFailureCode, message: string, cause?: unknown) {
    super(message);
    this.name = "GenerationFailureError";
    this.code = code;
    this.cause = cause;
  }
}

export function generationConfigFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): GenerationProviderConfig {
  const provider = env.EDITORIAL_MODEL_PROVIDER === "openai" ? "openai" : "gateway";
  return {
    provider,
    model: env.EDITORIAL_ROUTINE_MODEL ?? DEFAULT_ROUTINE_MODEL,
    gatewayModel: env.EDITORIAL_GATEWAY_MODEL,
    openAiApiKey: env.OPENAI_API_KEY,
    gatewayApiKey: env.AI_GATEWAY_API_KEY,
    openAiBaseUrl: env.OPENAI_BASE_URL,
    gatewayBaseUrl: env.AI_GATEWAY_BASE_URL,
    organization: env.OPENAI_ORGANIZATION,
    project: env.OPENAI_PROJECT,
    pricingTable: {},
  };
}

export function resolveLanguageModel(config: GenerationProviderConfig, injectedModel?: LanguageModel): LanguageModel {
  if (injectedModel) return injectedModel;
  if (config.provider === "openai") {
    const provider = createOpenAI({
      apiKey: config.openAiApiKey,
      baseURL: config.openAiBaseUrl,
      organization: config.organization,
      project: config.project,
    });
    return provider(config.model as Parameters<typeof provider>[0]);
  }

  const provider = createGateway({ apiKey: config.gatewayApiKey, baseURL: config.gatewayBaseUrl });
  const configured = config.gatewayModel ?? (config.model.includes("/") ? config.model : `openai/${config.model}`);
  return provider(configured as Parameters<typeof provider>[0]);
}

export function estimateModelCost(model: string, inputTokens: number | undefined, outputTokens: number | undefined, pricingTable: PricingTable): Pick<ModelUsageCost, "estimatedCostUsd" | "costStatus" | "pricingSourceUrl" | "pricingVerifiedAt"> {
  const key = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  const pricing = pricingTable[model] ?? pricingTable[key];
  if (!pricing || inputTokens === undefined || outputTokens === undefined) {
    return { estimatedCostUsd: null, costStatus: "unpriced" };
  }
  return {
    estimatedCostUsd: (inputTokens / 1_000_000) * pricing.inputUsdPerMillionTokens + (outputTokens / 1_000_000) * pricing.outputUsdPerMillionTokens,
    costStatus: "estimated",
    pricingSourceUrl: pricing.sourceUrl,
    pricingVerifiedAt: pricing.verifiedAt,
  };
}

function usageCost(provider: string, model: string, usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number }, pricingTable: PricingTable): ModelUsageCost {
  return {
    provider,
    model,
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    totalTokens: usage.totalTokens ?? null,
    ...estimateModelCost(model, usage.inputTokens, usage.outputTokens, pricingTable),
    recordedAt: new Date().toISOString(),
  };
}

function finishFailure(finishReason: string): GenerationFailureError | undefined {
  if (finishReason === "content-filter") return new GenerationFailureError("refusal", "Model output was refused or filtered");
  if (finishReason === "length" || finishReason === "interrupted" || finishReason === "error") {
    return new GenerationFailureError("incomplete", `Model output was incomplete: ${finishReason}`);
  }
  return undefined;
}

export async function generateStructuredObject<T>(input: {
  config: GenerationProviderConfig;
  schema: z.ZodType<T>;
  options: GenerationCallOptions;
  model?: LanguageModel;
}): Promise<GenerationSuccess<T>> {
  const modelId = input.options.modelOverride ?? input.config.model;
  const model = resolveLanguageModel({ ...input.config, model: modelId }, input.model);

  try {
    const result = await generateText({
      model,
      system: input.options.system,
      prompt: input.options.prompt,
      temperature: input.options.temperature,
      maxOutputTokens: input.options.maxOutputTokens,
      maxRetries: input.options.maxRetries ?? 0,
      abortSignal: input.options.abortSignal,
      output: Output.object({ schema: input.schema, name: input.options.schemaName ?? "editorial_output" }),
    });

    const failed = finishFailure(result.finishReason);
    if (failed) throw failed;
    if (result.finishReason !== "stop") throw new GenerationFailureError("incomplete", `Unexpected finish reason: ${result.finishReason}`);

    let parsed: T;
    try {
      parsed = input.schema.parse(result.output);
    } catch (error) {
      throw new GenerationFailureError("invalid_output", "Structured output failed schema validation", error);
    }

    return {
      output: parsed,
      text: result.text,
      finishReason: result.finishReason,
      usage: usageCost(input.config.provider, modelId, result.usage, input.config.pricingTable ?? {}),
      warnings: result.warnings ?? [],
    };
  } catch (error) {
    if (error instanceof GenerationFailureError) throw error;
    throw new GenerationFailureError("provider_error", "Generation provider call failed", error);
  }
}

export async function generatePlainText(input: {
  config: GenerationProviderConfig;
  options: GenerationCallOptions;
  model?: LanguageModel;
}): Promise<GenerationSuccess<string>> {
  const modelId = input.options.modelOverride ?? input.config.model;
  const model = resolveLanguageModel({ ...input.config, model: modelId }, input.model);

  try {
    const result = await generateText({
      model,
      system: input.options.system,
      prompt: input.options.prompt,
      temperature: input.options.temperature,
      maxOutputTokens: input.options.maxOutputTokens,
      maxRetries: input.options.maxRetries ?? 0,
      abortSignal: input.options.abortSignal,
      output: Output.text(),
    });
    const failed = finishFailure(result.finishReason);
    if (failed) throw failed;
    if (result.finishReason !== "stop" || result.text.trim().length === 0) {
      throw new GenerationFailureError("incomplete", `Plain text generation did not complete: ${result.finishReason}`);
    }
    return {
      output: result.text,
      text: result.text,
      finishReason: result.finishReason,
      usage: usageCost(input.config.provider, modelId, result.usage, input.config.pricingTable ?? {}),
      warnings: result.warnings ?? [],
    };
  } catch (error) {
    if (error instanceof GenerationFailureError) throw error;
    throw new GenerationFailureError("provider_error", "Generation provider call failed", error);
  }
}
