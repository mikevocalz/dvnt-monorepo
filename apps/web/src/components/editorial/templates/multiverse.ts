import type { EditorialTemplateInput, SatoriNode, SatoriChild } from "./types.ts";
import { FORMAT_DIMENSIONS, h, hashToUnitInterval, truncateToFit, uppercaseKicker } from "./types.ts";

// DVNT Multiverse: comic panel composition. Navy field with a deterministic
// halftone dot cluster in the top right, a tilted accent block behind a heavy
// retro display headline inside a thick white panel border, and a cartridge
// label footer strip.
export function renderMultiverseCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#165DFF";
  const secondary = c.secondary ?? "#F47B20";
  const accent = c.accent ?? "#FFF05A";
  const background = c.background ?? "#070B1D";
  const pad = Math.round(width * 0.06);
  const seed = `${input.dateLabel}|${input.kicker}`;

  const dots: SatoriChild[] = [];
  const spacing = Math.round(width * 0.042);
  for (let row = 0; row < 7; row += 1) {
    for (let column = 0; column < 7; column += 1) {
      const fade = 1 - (row + column) / 13;
      const size = Math.max(3, Math.round(spacing * 0.55 * fade));
      dots.push(h("div", {
        position: "absolute",
        top: Math.round(width * 0.05) + row * spacing,
        right: Math.round(width * 0.05) + column * spacing,
        width: size,
        height: size,
        borderRadius: size,
        backgroundColor: primary,
        opacity: 0.25 + fade * 0.55 * (0.5 + hashToUnitInterval(seed, `dot-${row}-${column}`) * 0.5),
      }));
    }
  }

  const tilt = hashToUnitInterval(seed, "tilt") > 0.5 ? "-2deg" : "2deg";

  return h("div", {
    width,
    height,
    display: "flex",
    flexDirection: "column",
    position: "relative",
    backgroundColor: background,
    padding: pad,
    fontFamily: "SpaceGrotesk",
  }, [
    ...dots,
    h("div", { display: "flex", flexGrow: 1, flexDirection: "column", position: "relative" }, [
      h("div", {
        display: "flex",
        position: "absolute",
        top: Math.round(height * 0.3),
        left: pad,
        width: width - pad * 2,
        height: Math.round(height * 0.24),
        backgroundColor: secondary,
        transform: `rotate(${tilt})`,
      }),
      h("div", {
        display: "flex",
        flexDirection: "column",
        flexGrow: 1,
        border: `6px solid #FFFFFF`,
        padding: Math.round(width * 0.055),
        justifyContent: "space-between",
      }, [
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between" }, [
          h("div", {
            display: "flex",
            backgroundColor: accent,
            color: background,
            fontWeight: 700,
            fontSize: Math.round(width * 0.024),
            letterSpacing: 3,
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: 8,
            paddingBottom: 8,
          }, uppercaseKicker(input.kicker)),
          h("div", {
            display: "flex",
            color: "#FFFFFF",
            fontSize: Math.round(width * 0.022),
            letterSpacing: 2,
            alignItems: "center",
          }, input.dateLabel.toUpperCase()),
        ]),
        h("div", { display: "flex", flexDirection: "column", marginTop: Math.round(height * 0.1) }, [
          h("div", {
            display: "flex",
            fontFamily: "LightBrighter",
            fontSize: Math.round(width * (input.format === "story" ? 0.095 : 0.085)),
            lineHeight: 1,
            color: "#FFFFFF",
            textTransform: "uppercase" as never,
          }, truncateToFit(input.headline, 60)),
          h("div", {
            display: "flex",
            marginTop: Math.round(width * 0.04),
            fontSize: Math.round(width * 0.028),
            lineHeight: 1.5,
            color: accent,
            maxWidth: Math.round(width * 0.8),
          }, truncateToFit(input.summary, input.format === "story" ? 260 : 170)),
        ]),
        h("div", { display: "flex" }),
      ]),
    ]),
    h("div", {
      display: "flex",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: secondary,
      marginTop: pad,
      paddingLeft: Math.round(width * 0.04),
      paddingRight: Math.round(width * 0.04),
      paddingTop: Math.round(width * 0.026),
      paddingBottom: Math.round(width * 0.026),
    }, [
      h("div", {
        display: "flex",
        fontWeight: 700,
        fontSize: Math.round(width * 0.024),
        letterSpacing: 2,
        color: background,
      }, `${input.account.displayName}`.toUpperCase()),
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.02),
        letterSpacing: 2,
        color: accent,
      }, "PLAYER TWO ENTERS · AI-ASSISTED EDITORIAL"),
    ]),
  ]);
}
