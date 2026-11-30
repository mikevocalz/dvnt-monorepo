import type { EditorialTemplateInput, SatoriNode } from "./types.ts";
import { FORMAT_DIMENSIONS, h, truncateToFit, uppercaseKicker } from "./types.ts";

// DVNT Wire: newsroom broadsheet composition. Light paper field, red top rule,
// dateline strip in small caps, left aligned condensed headline, black thick
// rule, then a two-source attribution footer bar. Nothing centered, no motifs.
export function renderWireCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#C51F2E";
  const secondary = c.secondary ?? "#25262A";
  const background = c.background ?? "#F4F4F2";
  const pad = Math.round(width * 0.07);
  const topBar = Math.round(height * 0.018);
  const headlineSize = Math.round(width * (input.format === "story" ? 0.078 : 0.072));

  return h("div", {
    width,
    height,
    display: "flex",
    flexDirection: "column",
    backgroundColor: background,
    fontFamily: "Inter",
  }, [
    h("div", { display: "flex", width, height: topBar, backgroundColor: primary }),
    h("div", {
      display: "flex",
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingLeft: pad,
      paddingRight: pad,
      paddingTop: Math.round(width * 0.045),
      paddingBottom: Math.round(width * 0.03),
      borderBottom: `2px solid ${secondary}`,
    }, [
      h("div", {
        display: "flex",
        fontFamily: "RedHat",
        fontSize: Math.round(width * 0.03),
        letterSpacing: 2,
        color: primary,
        textTransform: "uppercase" as never,
      }, input.account.displayName.toUpperCase()),
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.022),
        letterSpacing: 3,
        color: secondary,
        textTransform: "uppercase" as never,
      }, input.dateLabel.toUpperCase()),
    ]),
    h("div", {
      display: "flex",
      flexDirection: "column",
      paddingLeft: pad,
      paddingRight: pad,
      paddingTop: Math.round(width * 0.05),
      flexGrow: 1,
    }, [
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.024),
        letterSpacing: 5,
        color: primary,
        marginBottom: Math.round(width * 0.03),
        textTransform: "uppercase" as never,
      }, uppercaseKicker(input.kicker)),
      h("div", {
        display: "flex",
        fontFamily: "RedHat",
        fontWeight: 700,
        fontSize: headlineSize,
        lineHeight: 1.05,
        color: secondary,
        textAlign: "left" as never,
      }, truncateToFit(input.headline, 110)),
      h("div", {
        display: "flex",
        width: Math.round(width * 0.28),
        height: Math.round(width * 0.012),
        backgroundColor: primary,
        marginTop: Math.round(width * 0.04),
        marginBottom: Math.round(width * 0.04),
      }),
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.03),
        lineHeight: 1.55,
        color: secondary,
        textAlign: "left" as never,
      }, truncateToFit(input.summary, input.format === "story" ? 320 : 210)),
    ]),
    h("div", {
      display: "flex",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: secondary,
      paddingLeft: pad,
      paddingRight: pad,
      paddingTop: Math.round(width * 0.032),
      paddingBottom: Math.round(width * 0.032),
    }, [
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.02),
        letterSpacing: 3,
        color: "#FFFFFF",
        textTransform: "uppercase" as never,
      }, "VERIFIED · TWO INDEPENDENT SOURCES"),
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.02),
        letterSpacing: 3,
        color: primary,
        textTransform: "uppercase" as never,
      }, "AI-ASSISTED EDITORIAL"),
    ]),
  ]);
}
