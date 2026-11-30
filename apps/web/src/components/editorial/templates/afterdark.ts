import type { EditorialTemplateInput, SatoriNode, SatoriChild } from "./types.ts";
import { FORMAT_DIMENSIONS, h, hashToUnitInterval, truncateToFit } from "./types.ts";

// DVNT After Dark: gallery composition. Near black field with a single warm
// pool of light approximated by layered translucent discs, a hushed centered
// serif headline high in the light, and a museum plinth label box at the foot
// carrying catalog metadata rows.
export function renderAfterDarkCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#111111";
  const secondary = c.secondary ?? "#C8B79D";
  const accent = c.accent ?? "#F0E9DE";
  const background = c.background ?? "#030303";
  const pad = Math.round(width * 0.08);
  const seed = `${input.dateLabel}|${input.headline}`;
  const lightX = 0.3 + hashToUnitInterval(seed, "light-x") * 0.4;

  const discs: SatoriChild[] = [];
  for (let ring = 4; ring >= 1; ring -= 1) {
    const size = Math.round(width * 0.28 * ring);
    discs.push(h("div", {
      position: "absolute",
      left: Math.round(width * lightX - size / 2),
      top: Math.round(height * 0.16 - size / 2 + width * 0.1),
      width: size,
      height: size,
      borderRadius: size,
      backgroundColor: secondary,
      opacity: 0.05 + (4 - ring) * 0.02,
    }));
  }

  const labelRow = (label: string, value: string) => h("div", {
    display: "flex",
    flexDirection: "row",
    width: "100%",
    paddingTop: 4,
    paddingBottom: 4,
  }, [
    h("div", { display: "flex", width: Math.round(width * 0.16), fontSize: Math.round(width * 0.016), letterSpacing: 2, color: primary }, label),
    h("div", { display: "flex", fontSize: Math.round(width * 0.016), letterSpacing: 1, color: primary }, value),
  ]);

  return h("div", {
    width,
    height,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "space-between",
    position: "relative",
    backgroundColor: background,
    padding: pad,
    fontFamily: "Inter",
  }, [
    ...discs,
    h("div", {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      marginTop: Math.round(height * 0.14),
    }, [
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.018),
        letterSpacing: 8,
        color: secondary,
        marginBottom: Math.round(width * 0.045),
        textTransform: "uppercase" as never,
      }, input.kicker.toUpperCase()),
      h("div", {
        display: "flex",
        fontFamily: "RepublicaMinor",
        fontSize: Math.round(width * (input.format === "story" ? 0.062 : 0.056)),
        lineHeight: 1.25,
        color: accent,
        textAlign: "center" as never,
        maxWidth: Math.round(width * 0.8),
      }, truncateToFit(input.headline, 100)),
      h("div", {
        display: "flex",
        marginTop: Math.round(width * 0.045),
        fontSize: Math.round(width * 0.024),
        lineHeight: 1.7,
        color: secondary,
        textAlign: "center" as never,
        maxWidth: Math.round(width * 0.66),
      }, truncateToFit(input.summary, input.format === "story" ? 280 : 180)),
    ]),
    h("div", {
      display: "flex",
      flexDirection: "column",
      width: Math.round(width * 0.56),
      backgroundColor: accent,
      padding: Math.round(width * 0.028),
    }, [
      h("div", {
        display: "flex",
        fontFamily: "RedHat",
        fontWeight: 700,
        fontSize: Math.round(width * 0.02),
        color: primary,
        marginBottom: 8,
      }, truncateToFit(input.headline, 48)),
      labelRow("SERIES", input.kicker.toUpperCase().slice(0, 30)),
      labelRow("DATE", input.dateLabel.toUpperCase()),
      labelRow("GALLERY", input.account.displayName.toUpperCase()),
      labelRow("NOTE", "AI-ASSISTED EDITORIAL"),
    ]),
  ]);
}
