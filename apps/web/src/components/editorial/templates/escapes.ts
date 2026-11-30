import type { EditorialTemplateInput, SatoriNode } from "./types.ts";
import { FORMAT_DIMENSIONS, h, truncateToFit, uppercaseKicker } from "./types.ts";

// DVNT Escapes: minimal luxury composition. Vast negative space on a near
// black field, one thin inset border, a spaced small caps kicker high on the
// page, headline anchored to the lower third above a hairline rule, caption in
// quiet grotesque beneath it. No ornament beyond the border.
export function renderEscapesCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#D8C49A";
  const secondary = c.secondary ?? "#E9E2D4";
  const accent = c.accent ?? "#0D5941";
  const background = c.background ?? "#080807";
  const inset = Math.round(width * 0.055);
  const pad = Math.round(width * 0.09);

  return h("div", {
    width,
    height,
    display: "flex",
    backgroundColor: background,
    padding: inset,
    fontFamily: "Inter",
  }, [
    h("div", {
      display: "flex",
      flexGrow: 1,
      flexDirection: "column",
      justifyContent: "space-between",
      border: `1px solid ${primary}`,
      padding: pad,
    }, [
      h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }, [
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.02),
          letterSpacing: 10,
          color: primary,
          textTransform: "uppercase" as never,
        }, uppercaseKicker(input.kicker)),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.018),
          letterSpacing: 4,
          color: secondary,
        }, input.dateLabel.toUpperCase()),
      ]),
      h("div", { display: "flex", flexDirection: "column" }, [
        h("div", {
          display: "flex",
          fontFamily: "Inter",
          fontWeight: 600,
          letterSpacing: 1,
          fontSize: Math.round(width * (input.format === "story" ? 0.068 : 0.06)),
          lineHeight: 1.22,
          color: secondary,
          textAlign: "left" as never,
        }, truncateToFit(input.headline, 90)),
        h("div", {
          display: "flex",
          width: "100%",
          height: 1,
          backgroundColor: primary,
          marginTop: Math.round(width * 0.045),
          marginBottom: Math.round(width * 0.045),
        }),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.026),
          lineHeight: 1.7,
          color: primary,
          maxWidth: Math.round(width * 0.72),
        }, truncateToFit(input.summary, input.format === "story" ? 300 : 200)),
        h("div", {
          display: "flex",
          flexDirection: "row",
          justifyContent: "space-between",
          marginTop: Math.round(width * 0.05),
        }, [
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.018),
            letterSpacing: 6,
            color: accent,
            textTransform: "uppercase" as never,
          }, "ARRIVAL NOTES"),
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.018),
            letterSpacing: 3,
            color: secondary,
          }, `${input.account.displayName} · AI-assisted editorial`),
        ]),
      ]),
    ]),
  ]);
}
