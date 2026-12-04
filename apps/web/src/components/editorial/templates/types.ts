import type { EditorialAccountConfig } from "@dvnt/editorial/accounts";

export type TemplateFormat = "feed" | "story";

export const FORMAT_DIMENSIONS: Readonly<Record<TemplateFormat, { width: number; height: number }>> = {
  feed: { width: 1080, height: 1350 },
  story: { width: 1080, height: 1920 },
};

export interface EditorialArtwork {
  url: string;
  altText?: string;
  attribution?: string;
  width?: number;
  height?: number;
}

export interface EditorialHoroscopeDetails {
  signLabel: string;
  glyph: string;
  element: string;
  modality: string;
  energy: string;
  luckyColour: string;
  luckyNumber: number;
  compatibleSign: string;
  visualAccent?: string;
  visualSecondary?: string;
}

export interface EditorialTemplateInput {
  headline: string;
  summary: string;
  caption?: string;
  kicker: string;
  dateLabel: string;
  altText: string;
  account: EditorialAccountConfig;
  format: TemplateFormat;
  artwork?: EditorialArtwork;
  horoscope?: EditorialHoroscopeDetails;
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

export const DVNT = {
  ink: "#06070D",
  inkDeep: "#02030A",
  surface: "rgba(255,255,255,0.04)",
  surface2: "rgba(255,255,255,0.08)",
  hairline: "rgba(255,255,255,0.10)",
  tealDeep: "#0F4961",
  teal: "#379ED8",
  violet: "#874E9F",
  purpleDeep: "#5B2C81",
  text: "#FFFFFF",
  textDim: "rgba(255,255,255,0.66)",
  textFaint: "rgba(255,255,255,0.42)",
} as const;

export const DEVIANT_GRADIENT = `linear-gradient(100deg, ${DVNT.tealDeep} 0%, ${DVNT.teal} 38%, ${DVNT.violet} 72%, ${DVNT.purpleDeep} 100%)`;

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return hex;
  const red = parseInt(clean.slice(0, 2), 16);
  const green = parseInt(clean.slice(2, 4), 16);
  const blue = parseInt(clean.slice(4, 6), 16);
  return `rgba(${red},${green},${blue},${alpha})`;
}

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

export function rootStyle(width: number, height: number): SatoriStyle {
  return {
    width,
    height,
    boxSizing: "border-box",
    display: "flex",
    position: "relative",
    overflow: "hidden",
    backgroundColor: DVNT.inkDeep,
    color: DVNT.text,
    fontFamily: "Inter",
  };
}

export function glassStyle(radius = 20): SatoriStyle {
  return {
    backgroundColor: DVNT.surface,
    border: `1px solid ${DVNT.hairline}`,
    borderRadius: radius,
    boxShadow: "0 24px 80px rgba(0,0,0,0.42)",
  };
}

export function brandRule(widthValue: number | string, heightValue = 2, opacity = 1): SatoriNode {
  return h("div", {
    display: "flex",
    width: widthValue,
    height: heightValue,
    borderRadius: heightValue,
    backgroundImage: DEVIANT_GRADIENT,
    opacity,
  });
}

export function ambientLayers(width: number, height: number, primary: string, secondary: string): SatoriNode[] {
  return [
    h("div", {
      position: "absolute",
      left: 0,
      top: 0,
      width,
      height,
      backgroundImage: `radial-gradient(circle at 16% 4%, ${hexToRgba(DVNT.teal, 0.18)} 0%, rgba(55,158,216,0) 42%), radial-gradient(circle at 86% 16%, ${hexToRgba(DVNT.violet, 0.19)} 0%, rgba(135,78,159,0) 46%), linear-gradient(145deg, ${hexToRgba(primary, 0.22)} 0%, ${DVNT.inkDeep} 44%, ${hexToRgba(secondary, 0.16)} 100%)`,
    }),
    h("div", {
      position: "absolute",
      left: 0,
      top: 0,
      width,
      height: 3,
      backgroundImage: DEVIANT_GRADIENT,
      opacity: 0.9,
    }),
  ];
}

export function artworkImage(input: EditorialTemplateInput, style: SatoriStyle): SatoriNode | null {
  const artwork = input.artwork;
  if (!artwork) return null;
  const extra: Record<string, unknown> = {
    src: artwork.url,
    alt: artwork.altText ?? input.altText,
  };
  return h("img", {
    objectFit: "cover",
    ...style,
  }, undefined, extra);
}

export function artworkCredit(input: EditorialTemplateInput, width: number): SatoriNode | null {
  const attribution = input.artwork?.attribution;
  if (!attribution) return null;
  return h("div", {
    display: "flex",
    fontSize: Math.round(width * 0.012),
    letterSpacing: 1,
    marginLeft: 24,
    maxWidth: Math.round(width * 0.44),
    color: DVNT.textFaint,
    textTransform: "uppercase",
  }, truncateToFit(attribution, 44));
}

export function editorialMeta(input: EditorialTemplateInput, width: number, color: string = DVNT.textDim): SatoriNode {
  return h("div", {
    display: "flex",
    fontSize: Math.round(width * 0.016),
    letterSpacing: 1.6,
    color,
    maxWidth: Math.round(width * 0.48),
    textTransform: "uppercase",
  }, `${input.dateLabel}`.toUpperCase());
}

export function eyebrow(text: string, width: number, color: string = DVNT.teal): SatoriNode {
  return h("div", {
    display: "flex",
    fontFamily: "SpaceGrotesk",
    fontWeight: 700,
    fontSize: Math.round(width * 0.018),
    letterSpacing: 4,
    color,
    textTransform: "uppercase",
  }, uppercaseKicker(text));
}
