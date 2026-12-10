"use client";

/**
 * Semantic elements for DVNT, rendered by NYC-Tron UI
 * (`@nyc-tron/ui/components/html`): real `<main>`, `<section>`, `<h1>`, `<a>`
 * on web; View and Text with the matching ARIA role on iOS and Android.
 *
 * The 15 names this file has always exported keep their call sites working:
 * `Main`, `Section`, `Article`, `Aside`, `Nav`, `Header`, `Footer`, `H1`-`H3`,
 * `P`, `A`, plus the three `useCssElement` wrappers at the bottom. New code
 * should use Tron's `Page`, `Text`, `Heading`, `Paragraph` and `Link`,
 * re-exported here, with DVNT's type-scale classes (`text-display`,
 * `text-title`, `text-heading`, `text-body`).
 *
 * PLATFORM BEHAVIOR:
 * - Landmarks (`main`, `navigation`, `banner`, ...) are real elements on web.
 *   iOS and Android have no landmark traits, so they are silent to VoiceOver
 *   and TalkBack there.
 * - `Section` is `<section>` / role `region`; it used to carry the invalid
 *   role `summary`. `Header` is `<header>` / role `banner`; on native it used
 *   to be announced as a heading.
 * - `A` on web is an anchor with the real href. On native a press runs the
 *   caller's `onPress`, then sends an app path to the router and an http(s),
 *   mailto or tel href to the OS, unless the handler prevented default.
 *
 * NOT in this file (honest scope):
 * - `H1`-`H3` and `P` keep the font size and vertical margin
 *   @expo/html-elements gave them, because the call sites were laid out
 *   against those. They do NOT take DVNT's type scale by default.
 * - A React Native `<Text>` nested inside `P`, `H1`-`H3` or `A` no longer
 *   inherits the parent's font on web: the parent is a plain DOM element now,
 *   not a React Native Web `Text`, so the child renders with its own base
 *   style. Give the child its own style, as the landing sections do. For the
 *   same reason a `<View>` inside `A` is a full-width block on web, where it
 *   used to shrink to its content like an inline box.
 * - `onLayout` on a block element is forwarded on native. On web the DOM
 *   element cannot report layout, so the element is wrapped in a View that
 *   does; the wrapper is unstyled, so measure a block whose box matches its
 *   parent's, or measure a View directly.
 */

import type { ComponentProps, ComponentType, ReactElement } from "react";
import {
  Linking,
  PixelRatio,
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type TextStyle,
} from "react-native";
import { router } from "expo-router";
import { useCssElement } from "react-native-css";
import { SafeAreaView as RNSafeAreaView } from "react-native-safe-area-context";
import { BottomSheetView as GBottomSheetView } from "@gorhom/bottom-sheet";
import { LinearGradient as EXLinearGradient } from "expo-linear-gradient";
import {
  Article as TronArticle,
  Aside as TronAside,
  Footer as TronFooter,
  Header as TronHeader,
  Heading,
  Link,
  Main as TronMain,
  Nav as TronNav,
  Page,
  Paragraph,
  Section as TronSection,
  Text,
  type HeadingProps,
  type LinkProps,
  type SemanticBlockProps,
  type SemanticTextProps,
} from "@nyc-tron/ui/components/html";

import {
  legacyTextStyle,
  linkAction,
  semanticIdentity,
  type LegacySemanticProps,
  type LegacyTextTag,
} from "./html-props";

export { Heading, Link, Page, Paragraph, Text };
export type { HeadingProps, LinkProps, SemanticBlockProps, SemanticTextProps };

type CN = { className?: string };

/** React Native spellings the old elements accepted and call sites still pass. */
type LegacyProps = Pick<LegacySemanticProps, "nativeID" | "accessibilityLiveRegion">;

export type BlockProps = SemanticBlockProps &
  LegacyProps & {
    onLayout?: (event: LayoutChangeEvent) => void;
  };

export type TextElementProps = SemanticTextProps & LegacyProps;

export type AnchorProps = LinkProps & LegacyProps;

type TronBlock = (props: SemanticBlockProps) => ReactElement;

function block(Element: TronBlock, displayName: string) {
  function Block({
    nativeID,
    accessibilityLiveRegion,
    onLayout,
    ...props
  }: BlockProps): ReactElement {
    const identity = semanticIdentity({ nativeID, accessibilityLiveRegion, id: props.id });
    if (onLayout === undefined) return <Element {...props} {...identity} />;
    if (Platform.OS !== "web") {
      // Tron's native block spreads unknown props onto its View, so the
      // handler reaches the element itself and no wrapper is needed.
      const measured = { onLayout };
      return <Element {...props} {...identity} {...measured} />;
    }
    return (
      <View onLayout={onLayout}>
        <Element {...props} {...identity} />
      </View>
    );
  }
  Block.displayName = displayName;
  return Block;
}

export const Main = block(TronMain, "Main");
export const Section = block(TronSection, "Section");
export const Article = block(TronArticle, "Article");
/**
 * The `complementary` landmark. Its first use is the web feed's right rail, so
 * an advertising unit sits inside a labelled region a screen-reader user can
 * skip by landmark instead of scrolling past.
 */
export const Aside = block(TronAside, "Aside");
export const Nav = block(TronNav, "Nav");
export const Header = block(TronHeader, "Header");
export const Footer = block(TronFooter, "Footer");

/**
 * Each tag's pre-Tron default metrics, placed under the caller's style.
 *
 * Built once with StyleSheet.create, as @expo/html-elements built its own:
 * on web a registered style compiles to class names, which lose to anything
 * the caller passes, so `margin: 0` at a call site still clears the default
 * `marginVertical`. An inline object here would win that contest instead.
 *
 * The web entries (em lengths, white-space) are CSS values React Native's
 * TextStyle does not model; Tron's web elements hand them to the DOM as is.
 */
const legacy = (tag: LegacyTextTag) =>
  legacyTextStyle(tag, Platform.OS, PixelRatio.getFontScale()) as TextStyle;

const LEGACY_STYLES = StyleSheet.create({
  h1: legacy("h1"),
  h2: legacy("h2"),
  h3: legacy("h3"),
  p: legacy("p"),
  a: legacy("a"),
});

function withLegacyStyle(tag: LegacyTextTag, style: SemanticTextProps["style"]) {
  return [LEGACY_STYLES[tag], style];
}

function heading(level: 1 | 2 | 3, tag: "h1" | "h2" | "h3") {
  function LegacyHeading({
    nativeID,
    accessibilityLiveRegion,
    style,
    ...props
  }: TextElementProps): ReactElement {
    return (
      <Heading
        {...props}
        {...semanticIdentity({ nativeID, accessibilityLiveRegion, id: props.id })}
        level={level}
        style={withLegacyStyle(tag, style)}
      />
    );
  }
  LegacyHeading.displayName = tag.toUpperCase();
  return LegacyHeading;
}

export const H1 = heading(1, "h1");
export const H2 = heading(2, "h2");
export const H3 = heading(3, "h3");

export function P({
  nativeID,
  accessibilityLiveRegion,
  style,
  ...props
}: TextElementProps): ReactElement {
  return (
    <Paragraph
      {...props}
      {...semanticIdentity({ nativeID, accessibilityLiveRegion, id: props.id })}
      style={withLegacyStyle("p", style)}
    />
  );
}

export function A({
  nativeID,
  accessibilityLiveRegion,
  style,
  href,
  onPress,
  ...props
}: AnchorProps): ReactElement {
  const identity = semanticIdentity({ nativeID, accessibilityLiveRegion, id: props.id });
  const legacyStyle = withLegacyStyle("a", style);

  if (Platform.OS === "web") {
    // The browser follows the href; the caller's handler may prevent that.
    return <Link {...props} {...identity} href={href} onPress={onPress} style={legacyStyle} />;
  }

  const press = (event: GestureResponderEvent) => {
    onPress?.(event);
    const action = linkAction(href, event.isDefaultPrevented());
    if (action === "route" && href !== undefined) {
      router.push(href as Parameters<typeof router.push>[0]);
    } else if (action === "open" && href !== undefined) {
      // A device with no handler for the scheme rejects; a dead link must not
      // surface as an unhandled rejection.
      Linking.openURL(href).catch(() => {});
    }
  };
  // Without an href and a handler there is nowhere to go: Tron renders plain
  // text rather than a control that does nothing.
  const interactive = onPress !== undefined || linkAction(href, false) !== "none";
  return (
    <Link
      {...props}
      {...identity}
      href={href}
      onPress={interactive ? press : undefined}
      style={legacyStyle}
    />
  );
}

// ---- third-party components this app styles with className ----------------
// NativeWind wires `className` for core React Native components only. A
// third-party component receives it as an unknown prop and drops it, silently:
// 32 screens open with `<SafeAreaView className="flex-1 ...">`, and with the
// class dropped every one collapses to zero height. `useCssElement` is called
// here and nowhere else.

export const SafeAreaView = (
  props: ComponentProps<typeof RNSafeAreaView> & CN,
) => useCssElement(RNSafeAreaView, props, { className: "style" });
SafeAreaView.displayName = "CSS(SafeAreaView)";

export const BottomSheetView = (
  props: ComponentProps<typeof GBottomSheetView> & CN,
) =>
  useCssElement(
    GBottomSheetView as ComponentType<object>,
    props,
    { className: "style" } as never,
  );
BottomSheetView.displayName = "CSS(BottomSheetView)";

export const LinearGradient = (
  props: ComponentProps<typeof EXLinearGradient> & CN,
) => useCssElement(EXLinearGradient, props, { className: "style" });
LinearGradient.displayName = "CSS(LinearGradient)";
