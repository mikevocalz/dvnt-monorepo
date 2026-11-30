import type { EditorialTemplateInput, SatoriNode, SatoriChild } from "./types.ts";
import { FORMAT_DIMENSIONS, h, hashToUnitInterval, truncateToFit, uppercaseKicker } from "./types.ts";

// DVNT Cosmic: centered celestial composition. A gold ring and crescent sit over
// a deep violet field with deterministic star placements, headline centered in
// the ring, moon-phase footer strip.
export function renderCosmicCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = dimsFor(input);
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#23103F";
  const secondary = c.secondary ?? "#B79CFF";
  const accent = c.accent ?? "#D8B24A";
  const background = c.background ?? "#090313";
  const pad = Math.round(width * 0.075);
  const ring = Math.round(width * 0.52);
  const seed = `${input.dateLabel}|${input.headline}`;

  const stars: SatoriChild[] = [];
  for (let index = 0; index < 26; index += 1) {
    const x = hashToUnitInterval(seed, `star-x-${index}`);
    const y = hashToUnitInterval(seed, `star-y-${index}`);
    const size = 2 + Math.round(hashToUnitInterval(seed, `star-s-${index}`) * 5);
    stars.push(h("div", {
      position: "absolute",
      left: Math.round(x * (width - 20)) + 10,
      top: Math.round(y * (height - 20)) + 10,
      width: size,
      height: size,
      borderRadius: size,
      backgroundColor: index % 5 === 0 ? accent : secondary,
      opacity: 0.35 + hashToUnitInterval(seed, `star-o-${index}`) * 0.6,
    }));
  }

  const crescentSize = Math.round(ring * 0.34);
  const crescent = h("div", {
    display: "flex",
    width: crescentSize,
    height: crescentSize,
    borderRadius: crescentSize,
    backgroundColor: accent,
    position: "relative",
  }, [
    h("div", {
      position: "absolute",
      top: -Math.round(crescentSize * 0.08),
      left: Math.round(crescentSize * 0.22),
      width: crescentSize,
      height: crescentSize,
      borderRadius: crescentSize,
      backgroundColor: background,
    }),
  ]);

  return h("div", {
    width,
    height,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: background,
    position: "relative",
    padding: pad,
    fontFamily: "Inter",
  }, [
    ...stars,
    h("div", {
      display: "flex",
      letterSpacing: 6,
      fontSize: Math.round(width * 0.024),
      color: secondary,
      fontFamily: "SpaceGrotesk",
      textTransform: "uppercase" as never,
    }, uppercaseKicker(input.kicker)),
    h("div", {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      width: ring,
      height: ring,
      borderRadius: ring,
      border: `3px solid ${accent}`,
      position: "relative",
      flexDirection: "column",
      padding: Math.round(ring * 0.14),
    }, [
      h("div", { display: "flex", marginBottom: Math.round(ring * 0.06) }, crescent),
      h("div", {
        display: "flex",
        fontFamily: "BraveGates",
        fontSize: Math.round(width * 0.052),
        lineHeight: 1.15,
        color: "#FFFFFF",
        textAlign: "center" as never,
      }, truncateToFit(input.headline, 90)),
    ]),
    h("div", { display: "flex", flexDirection: "column", alignItems: "center" }, [
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.026),
        lineHeight: 1.5,
        color: secondary,
        textAlign: "center" as never,
        maxWidth: width - pad * 2,
      }, truncateToFit(input.summary, input.format === "story" ? 220 : 150)),
      h("div", {
        display: "flex",
        marginTop: 18,
        fontSize: Math.round(width * 0.02),
        letterSpacing: 4,
        color: accent,
        textTransform: "uppercase" as never,
      }, `${input.dateLabel} · ${input.account.displayName}`.toUpperCase()),
    ]),
  ]);
}

function dimsFor(input: EditorialTemplateInput): { width: number; height: number } {
  return FORMAT_DIMENSIONS[input.format];
}
