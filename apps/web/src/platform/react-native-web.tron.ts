/**
 * `react-native` as NYC-Tron UI sees it on Next.
 *
 * Tron components put Tailwind classes on React Native primitives through
 * `className`. React Native Web drops that prop, so through the app-wide alias
 * (./react-native-web.ts) a Tron Button would render with no background and
 * no label colour. RNW does accept precompiled class names as a `$$css` style
 * entry and writes them to the DOM `class` attribute; this module forwards
 * `className` that way. It is the pattern Tron's own browser test lane uses.
 *
 * SCOPE: next.config.ts aliases `react-native$` to this file only for modules
 * under node_modules/@nyc-tron/. App code keeps the plain alias, where a
 * dropped `className` is what the `.web.tsx` screens were written against.
 *
 * The Tailwind utilities win over RNW's own atomic classes because
 * globals.css imports them with `important`.
 */
import {
  createElement,
  type ComponentType,
  type Ref,
} from "react";
import {
  Image as RNWImage,
  Pressable as RNWPressable,
  ScrollView as RNWScrollView,
  Text as RNWText,
  TextInput as RNWTextInput,
  View as RNWView,
} from "react-native-web";

import { forwardClassName, type ClassNameProps } from "./tron-class-name";

export * from "react-native-web";

/**
 * Wraps one RNW primitive. React 19 passes `ref` as a prop, so no forwardRef.
 * The wrapper keeps the primitive's own prop types and adds `className`.
 */
function withClassName<P extends object>(
  Component: ComponentType<P>,
  displayName: string,
): ComponentType<P & { className?: string; ref?: Ref<unknown> }> {
  function Bridged(props: P & { className?: string; ref?: Ref<unknown> }) {
    // RNW's primitives type `style` per component; the forwarder only reads
    // and re-wraps it, so the shared structural shape is enough here.
    const forwarded = forwardClassName(props as P & ClassNameProps);
    return createElement(Component, forwarded as P);
  }
  Bridged.displayName = `TronClassName(${displayName})`;
  return Bridged;
}

export const View = withClassName(RNWView, "View");
export const Text = withClassName(RNWText, "Text");
export const Pressable = withClassName(RNWPressable, "Pressable");
export const TextInput = withClassName(RNWTextInput, "TextInput");
export const ScrollView = withClassName(RNWScrollView, "ScrollView");
export const Image = withClassName(RNWImage, "Image");
