import type { EditorialAccountConfig } from "@dvnt/editorial/accounts";

export type TemplateFormat = "feed" | "story";

export const FORMAT_DIMENSIONS: Readonly<Record<TemplateFormat, { width: number; height: number }>> = {
  feed: { width: 1080, height: 1350 },
  story: { width: 1080, height: 1920 },
};

export interface EditorialTemplateInput {
  headline: string;
  summary: string;
  caption?: string;
  kicker: string;
  dateLabel: string;
  altText: string;
  account: EditorialAccountConfig;
  format: TemplateFormat;
}

export type SatoriStyle = Record<string, string | number>;

export interface SatoriNode {
  type: string;
  props: {
    style?: SatoriStyle;
    children?: SatoriChild;
    [key: string]: unknown;
  };
}

export type SatoriChild =
  | SatoriNode
  | string
  | number
  | null
  | undefined
  | boolean
  | readonly SatoriChild[];

export function h(type: string, style: SatoriStyle, children?: SatoriChild, extraProps?: Readonly<Record<string, unknown>>): SatoriNode {
  return { type, props: { ...(extraProps ?? {}), style, children } };
}

export type TemplateRenderer = (input: EditorialTemplateInput) => SatoriNode;

export function hashToUnitInterval(value: string, salt: string): number {
  let hash = 2166136261;
  const input = `${salt}|${value}`;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

export function truncateToFit(value: string, maxCharacters: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= maxCharacters) return clean;
  const sliced = clean.slice(0, Math.max(0, maxCharacters - 1)).trimEnd();
  return `${sliced}\u2026`;
}

export function uppercaseKicker(value: string): string {
  return value.replace(/\s+/g, " ").trim().toUpperCase();
}
