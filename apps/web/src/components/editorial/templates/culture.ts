import type { EditorialTemplateInput, SatoriNode } from "./types.ts";
import { FORMAT_DIMENSIONS, h, truncateToFit, uppercaseKicker } from "./types.ts";

// DVNT Culture: magazine cover composition. Masthead band across the top in
// high flash contrast, cover lines racked down the left rail, a diagonal slash
// of accent cutting the field, and a black caption bar across the foot.
export function renderCultureCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#F2179B";
  const secondary = c.secondary ?? "#090909";
  const accent = c.accent ?? "#FFFFFF";
  const background = c.background ?? "#1B0714";
  const pad = Math.round(width * 0.065);
  const mastheadHeight = Math.round(width * 0.16);

  return h("div", {
    width,
    height,
    display: "flex",
    flexDirection: "column",
    backgroundColor: background,
    fontFamily: "Inter",
    position: "relative",
  }, [
    h("div", {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      height: mastheadHeight,
      backgroundColor: primary,
    }, [
      h("div", {
        display: "flex",
        fontFamily: "RepublicaMinor",
        fontSize: Math.round(width * 0.06),
        letterSpacing: 4,
        color: secondary,
        textTransform: "uppercase" as never,
      }, input.account.displayName.toUpperCase()),
    ]),
    h("div", {
      display: "flex",
      position: "absolute",
      top: mastheadHeight,
      right: 0,
      width: Math.round(width * 0.5),
      height: Math.round(height * 0.05),
      backgroundColor: primary,
      transform: "skewY(-4deg)",
      opacity: 0.85,
    }),
    h("div", {
      display: "flex",
      flexDirection: "row",
      flexGrow: 1,
      padding: pad,
    }, [
      h("div", {
        display: "flex",
        flexDirection: "column",
        width: Math.round(width * 0.3),
        borderLeft: `3px solid ${primary}`,
        paddingLeft: Math.round(width * 0.025),
        marginRight: Math.round(width * 0.04),
      }, [
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.02),
          letterSpacing: 3,
          color: primary,
          marginBottom: Math.round(width * 0.03),
          textTransform: "uppercase" as never,
        }, uppercaseKicker(input.kicker)),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.024),
          lineHeight: 1.6,
          color: accent,
        }, truncateToFit(input.summary, input.format === "story" ? 260 : 160)),
        h("div", {
          display: "flex",
          marginTop: "auto",
          fontSize: Math.round(width * 0.018),
          letterSpacing: 2,
          color: primary,
        }, input.dateLabel.toUpperCase()),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        flexGrow: 1,
      }, [
        h("div", {
          display: "flex",
          fontFamily: "RepublicaMinor",
          fontSize: Math.round(width * (input.format === "story" ? 0.082 : 0.074)),
          lineHeight: 1.02,
          color: accent,
          textAlign: "left" as never,
        }, truncateToFit(input.headline, 80)),
        h("div", {
          display: "flex",
          marginTop: Math.round(width * 0.03),
          width: Math.round(width * 0.2),
          height: Math.round(width * 0.014),
          backgroundColor: primary,
        }),
      ]),
    ]),
    h("div", {
      display: "flex",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: secondary,
      paddingLeft: pad,
      paddingRight: pad,
      paddingTop: Math.round(width * 0.03),
      paddingBottom: Math.round(width * 0.03),
    }, [
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.02),
        letterSpacing: 2,
        color: accent,
      }, truncateToFit(input.caption ?? "The look is doing work", 60)),
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.018),
        letterSpacing: 2,
        color: primary,
      }, "AI-ASSISTED EDITORIAL"),
    ]),
  ]);
}
