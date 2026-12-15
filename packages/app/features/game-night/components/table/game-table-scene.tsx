import { useEffect, useMemo } from "react";
import { create } from "zustand";
import {
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import {
  Canvas,
  Circle,
  Group,
  Paragraph,
  Rect,
  RoundedRect,
  Skia,
  TextAlign,
  vec,
  type SkParagraph,
  type SkTypefaceFontProvider,
} from "@shopify/react-native-skia";
import {
  cancelAnimation,
  Easing,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { layoutSeats, orderReveal } from "./table-logic";
import type { GameTableProps } from "./types";

const TABLE_MAX_WIDTH = 920;
const TABLE_HEIGHT = 620;
const CARD_W = 126;
const CARD_H = 164;

const FONT_FAMILY = "SpaceGrotesk";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const FONT_URL = require("../../../../assets/fonts/SpaceGrotesk-Regular.ttf");

let fontProviderPromise: Promise<SkTypefaceFontProvider | null> | null = null;

// CanvasKit requires an explicit TypefaceFontProvider; native uses the system
// font manager and never needs one.
function getFontProvider() {
  if (!fontProviderPromise) {
    fontProviderPromise = (async () => {
      try {
        const data = await Skia.Data.fromURI(FONT_URL as string);
        const typeface = Skia.Typeface.MakeFreeTypeFaceFromData(data);
        if (!typeface) return null;
        const provider = Skia.TypefaceFontProvider.Make();
        provider.registerFont(typeface, FONT_FAMILY);
        return provider;
      } catch {
        return null;
      }
    })();
  }
  return fontProviderPromise;
}

// The provider is one module-wide value, so every Label reads it from one
// store: once it resolves, later Labels render with it on their first frame.
const useFontProviderStore = create<{ provider: SkTypefaceFontProvider | null }>(
  () => ({ provider: null }),
);

function useFontProvider() {
  const provider = useFontProviderStore((s) => s.provider);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    void getFontProvider().then((v) => {
      if (useFontProviderStore.getState().provider !== v) {
        useFontProviderStore.setState({ provider: v });
      }
    });
  }, []);
  return provider;
}

function useParagraph(
  text: string,
  size: number,
  color: string | undefined,
  provider: SkTypefaceFontProvider | null,
) {
  const paragraph = useMemo(() => {
    if (Platform.OS === "web" && !provider) return null;
    const builder = Skia.ParagraphBuilder.Make(
      { textAlign: TextAlign.Center },
      provider ?? undefined,
    );
    builder.pushStyle({
      fontSize: size,
      color: Skia.Color(color ?? "#f7f4ff"),
      fontFamilies: provider ? [FONT_FAMILY] : undefined,
    });
    builder.addText(text);
    return builder.build();
  }, [text, size, color, provider]);
  useEffect(() => () => paragraph?.dispose(), [paragraph]);
  return paragraph;
}

function Label({ text, x, y, width, size = 14, color }: {
  text: string; x: number; y: number; width: number; size?: number; color?: string;
}) {
  const provider = useFontProvider();
  const paragraph = useParagraph(text, size, color, provider);
  useMemo(() => paragraph?.layout(width), [paragraph, width]);
  if (!paragraph) return null;
  return <Paragraph paragraph={paragraph} x={x} y={y} width={width} />;
}

function Card({ x, y, text, selected = false, concealed = false, winner = false, opacity = 1 }: {
  x: number; y: number; text: string; selected?: boolean; concealed?: boolean;
  winner?: boolean; opacity?: number | { value: number };
}) {
  const r = 13;
  const bandH = CARD_H * 0.09;
  const clip = Skia.RRectXY(Skia.XYWHRect(x, y, CARD_W, CARD_H), r, r);
  return (
    <Group opacity={opacity as number}>
      {winner ? <RoundedRect x={x - 7} y={y - 7} width={CARD_W + 14} height={CARD_H + 14} r={18} color="#d9a41955" /> : null}
      <RoundedRect x={x} y={y} width={CARD_W} height={CARD_H} r={r} color="#ffffff" />
      <Group clip={clip}>
        <Rect x={x} y={y + CARD_H - bandH} width={CARD_W} height={bandH} color="#283C81" />
      </Group>
      {selected ? <RoundedRect x={x + 4} y={y + 4} width={CARD_W - 8} height={CARD_H - 8} r={10} style="stroke" strokeWidth={3} color="#d9a419" /> : null}
      {concealed ? (
        <>
          <Label text="KEEP IT 100" x={x + 11} y={y + 30} width={CARD_W - 22} size={17} color="#283C81" />
          <Label text="THE COOKOUT" x={x + 11} y={y + 58} width={CARD_W - 22} size={13} color="#283C81" />
        </>
      ) : (
        <>
          <Label text="KEEP IT 100" x={x + 11} y={y + 10} width={CARD_W - 22} size={9} color="#283C81" />
          <Label text="THE COOKOUT" x={x + 11} y={y + 21} width={CARD_W - 22} size={11} color="#283C81" />
          <Label text={text} x={x + 11} y={y + 44} width={CARD_W - 22} size={12} color="#141414" />
        </>
      )}
    </Group>
  );
}

export function GameTableScene(props: GameTableProps) {
  const window = useWindowDimensions();
  const width = Math.min(TABLE_MAX_WIDTH, Math.max(340, window.width - 24));
  const height = Math.min(TABLE_HEIGHT, Math.max(500, window.height * 0.72));
  const seats = layoutSeats(props.members, width, height - 110);
  const reveals = orderReveal(props.reveal);
  const displayCards = props.state === "duel" ? props.duelOptions ?? [] : props.myHand;
  const revealProgress = useSharedValue(0);
  const dealProgress = useSharedValue(0);
  const winnerPulse = useSharedValue(0.35);

  useEffect(() => {
    dealProgress.value = 0;
    dealProgress.value = withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) });
    return () => cancelAnimation(dealProgress);
  }, [displayCards.length, dealProgress]);

  useEffect(() => {
    revealProgress.value = 0;
    revealProgress.value = withTiming(reveals.length ? 1 : 0, { duration: 520 });
    winnerPulse.value = withRepeat(withTiming(0.9, { duration: 700 }), -1, true);
    return () => {
      cancelAnimation(revealProgress);
      cancelAnimation(winnerPulse);
    };
  }, [reveals.length, revealProgress, winnerPulse]);

  const handOpacity = useDerivedValue(() => dealProgress.value);
  const shownOpacity = useDerivedValue(() => revealProgress.value);
  const winnerOpacity = useDerivedValue(() => winnerPulse.value);
  const handY = height - CARD_H - 12;
  const gap = Math.min(CARD_W + 12, (width - 24) / Math.max(displayCards.length, 1));
  const handStart = (width - gap * displayCards.length) / 2;

  return (
    <View style={[styles.frame, { width, height }]}>
      <Canvas style={StyleSheet.absoluteFill}>
        <RoundedRect x={0} y={0} width={width} height={height} r={34} color="#120b1b" />
        <RoundedRect x={12} y={12} width={width - 24} height={height - 24} r={27} color="#253c37" />
        <RoundedRect x={24} y={24} width={width - 48} height={height - 48} r={23} color="#172e2a" />
        <RoundedRect x={width / 2 - 150} y={28} width={300} height={112} r={14} color="#ffffff" />
        <Group clip={Skia.RRectXY(Skia.XYWHRect(width / 2 - 150, 28, 300, 112), 14, 14)}>
          <Rect x={width / 2 - 150} y={28 + 112 - 14} width={300} height={14} color="#283C81" />
        </Group>
        <Label text="KEEP IT 100  ·  THE COOKOUT" x={width / 2 - 138} y={36} width={276} size={10} color="#283C81" />
        <Label text={`PICK ${props.prompt.pick}\n${props.prompt.text}`} x={width / 2 - 138} y={52} width={276} size={14} color="#141414" />
        {seats.map((seat) => (
          <Group key={seat.user_id}>
            <Circle cx={seat.x} cy={seat.y} r={seat.user_id === props.judgeUserId ? 29 : 25} color={seat.user_id === props.judgeUserId ? "#f4c95d" : "#8f63c6"} />
            <Label text={seat.avatar || seat.name.slice(0, 1).toUpperCase()} x={seat.x - 22} y={seat.y - 13} width={44} size={18} />
            <Label text={seat.name} x={seat.x - 55} y={seat.y + 31} width={110} size={12} />
          </Group>
        ))}
        {!reveals.length && props.state !== "lobby" ? Array.from({ length: props.submissionsIn }).map((_, i) => (
          <Card key={`down-${i}`} x={width / 2 - CARD_W / 2 + (i - (props.submissionsIn - 1) / 2) * 34} y={175 + Math.abs(i - 2) * 4} text="" concealed />
        )) : null}
        {reveals.slice(0, 5).map((entry, i) => (
          <Card key={entry.submission_id} x={width / 2 - (Math.min(reveals.length, 5) * 142) / 2 + i * 142 + 8} y={165} text={entry.texts.join("\n")} winner={entry.is_winner} opacity={entry.is_winner ? winnerOpacity : shownOpacity} />
        ))}
        <Label text={`${props.submissionsIn}/${props.submissionsExpected} submitted`} x={width / 2 - 90} y={145} width={180} size={12} color="#b7cabf" />
        {displayCards.map((card, i) => (
          <Card key={card.card_id} x={handStart + i * gap} y={handY} text={card.text} selected={props.selected.includes(card.card_id)} opacity={handOpacity} />
        ))}
      </Canvas>
      {props.interactive !== false ? displayCards.map((card, i) => (
        <Pressable key={card.card_id} accessibilityRole="button" accessibilityLabel={card.text} onPress={() => props.state === "duel" ? props.onDuelPick?.(card.card_id) : props.onSelectCard(card.card_id)} style={[styles.hit, { left: handStart + i * gap, top: handY, width: CARD_W, height: CARD_H }]} />
      )) : null}
      {props.interactive !== false && props.state === "judging" ? reveals.slice(0, 5).map((entry, i) => (
        <Pressable key={entry.submission_id} accessibilityRole="button" accessibilityLabel={`Pick submission ${i + 1}`} onPress={() => props.onPickWinner(entry.submission_id)} style={[styles.hit, { left: width / 2 - (Math.min(reveals.length, 5) * 142) / 2 + i * 142 + 8, top: 165, width: CARD_W, height: CARD_H }]} />
      )) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { alignSelf: "center", overflow: "hidden" },
  hit: { position: "absolute" },
});
