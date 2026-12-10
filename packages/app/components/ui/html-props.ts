/**
 * Prop and default-style rules behind ./html.tsx, free of React and React
 * Native so node:test can check them.
 *
 * html.tsx used to wrap @expo/html-elements; it now renders NYC-Tron UI's
 * semantic elements. Tron's elements take DOM-shaped props and apply no
 * default text metrics, so the rules that keep the existing call sites
 * rendering as before live here.
 */

export type LiveRegion = "none" | "polite" | "assertive";

export interface LegacySemanticProps {
  /** React Native's name for the element id. Tron's elements take `id`. */
  nativeID?: string;
  id?: string;
  /** React Native's live-region prop. Tron's elements take `aria-live`. */
  accessibilityLiveRegion?: LiveRegion;
  "aria-live"?: "off" | "polite" | "assertive";
}

export interface SemanticIdentity {
  id?: string;
  "aria-live"?: "off" | "polite" | "assertive";
}

/**
 * Tron's native elements overwrite `nativeID` with their own `id` prop, so a
 * caller's `nativeID` has to travel as `id` or it is lost. An explicit `id`
 * or `aria-live` wins over its React Native spelling.
 */
export function semanticIdentity(props: LegacySemanticProps): SemanticIdentity {
  const out: SemanticIdentity = {};
  const id = props.id ?? props.nativeID;
  if (id !== undefined) out.id = id;
  const live =
    props["aria-live"] ??
    (props.accessibilityLiveRegion === undefined
      ? undefined
      : props.accessibilityLiveRegion === "none"
        ? "off"
        : props.accessibilityLiveRegion);
  if (live !== undefined) out["aria-live"] = live;
  return out;
}

export type LegacyTextTag = "h1" | "h2" | "h3" | "p" | "a";

/**
 * Font size and vertical margin, in em, that @expo/html-elements gave each
 * tag (WebKit's UA sheet). 34 call sites were laid out against these: most
 * set their own font size but lean on the margin, so dropping them moves
 * content. Tron's Heading and Paragraph apply none; new code should use those
 * with DVNT's type-scale classes instead.
 */
export const LEGACY_EM: Readonly<
  Record<LegacyTextTag, { fontSize?: number; marginVertical?: number; bold: boolean }>
> = {
  h1: { fontSize: 2, marginVertical: 0.67, bold: true },
  h2: { fontSize: 1.5, marginVertical: 0.83, bold: true },
  h3: { fontSize: 1.17, marginVertical: 1, bold: true },
  p: { marginVertical: 1, bold: false },
  a: { bold: false },
};

export interface LegacyTextStyle {
  fontSize?: number | string;
  marginVertical?: number | string;
  fontWeight?: "bold" | "400";
  fontFamily?: string;
  fontStyle?: "normal";
  lineHeight?: "normal";
  color?: string;
  flexShrink?: 0;
  position?: "relative";
  whiteSpace?: "pre-wrap";
  wordWrap?: "break-word";
}

/**
 * The style a tag had before any caller style, on the given platform.
 *
 * Native: em resolved against a 16pt base scaled by the user's font scale,
 * as @expo/html-elements did.
 *
 * Web: em stays a CSS length. The other entries reproduce React Native Web's
 * `Text` base class, which the old elements rendered through and Tron's
 * `<h1>`/`<p>`/`<a>` do not: without them a call site that sets no font size
 * or colour would inherit the page's instead of 14px system black.
 */
export function legacyTextStyle(
  tag: LegacyTextTag,
  platform: string,
  fontScale: number,
): LegacyTextStyle {
  const spec = LEGACY_EM[tag];
  const em = (value: number): number | string =>
    platform === "web" ? `${value}em` : fontScale * 16 * value;

  const style: LegacyTextStyle = {};
  if (platform === "web") {
    style.color = "black";
    style.flexShrink = 0;
    style.fontFamily = "System";
    style.fontSize = 14;
    style.fontStyle = "normal";
    style.fontWeight = "400";
    style.lineHeight = "normal";
    style.position = "relative";
    style.whiteSpace = "pre-wrap";
    style.wordWrap = "break-word";
  }
  if (spec.fontSize !== undefined) style.fontSize = em(spec.fontSize);
  if (spec.marginVertical !== undefined) style.marginVertical = em(spec.marginVertical);
  if (spec.bold) style.fontWeight = "bold";
  return style;
}

export type LinkAction = "none" | "route" | "open";

const EXTERNAL = /^(?:https?:|mailto:|tel:)/i;

/**
 * What a native press on a link does after the caller's own `onPress` ran.
 *
 * Tron's native Link opens only absolute http(s), mailto and tel hrefs, and
 * not at all once the caller passes `onPress`. DVNT hrefs are mostly router
 * paths ("/auth/login"), so those go to the router. A handler that called
 * `preventDefault()` has already navigated (landing `clientNav`) and must not
 * be followed by a second push.
 */
export function linkAction(href: string | undefined, defaultPrevented: boolean): LinkAction {
  if (defaultPrevented || href === undefined || href === "") return "none";
  if (EXTERNAL.test(href)) return "open";
  if (href.startsWith("/")) return "route";
  // "#section", a relative path or an unknown scheme: nothing safe to do on native.
  return "none";
}
