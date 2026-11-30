import type { EditorialTemplateInput, SatoriNode } from "./types.ts";
import { FORMAT_DIMENSIONS, h, truncateToFit, uppercaseKicker } from "./types.ts";

// DVNT Legacy: archival frame composition. Dark field with a double sepia
// archive frame, magazine serif headline centered inside the inner frame, an
// inked marginalia ornament line, and a provenance plaque at the foot.
export function renderLegacyCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#651C2D";
  const secondary = c.secondary ?? "#F0E2C8";
  const accent = c.accent ?? "#1E1712";
  const background = c.background ?? "#120E0C";
  const outerInset = Math.round(width * 0.045);
  const innerInset = Math.round(width * 0.028);
  const pad = Math.round(width * 0.085);

  return h("div", {
    width,
    height,
    display: "flex",
    backgroundColor: background,
    padding: outerInset,
    fontFamily: "RedHat",
  }, [
    h("div", {
      display: "flex",
      flexGrow: 1,
      border: `2px solid ${secondary}`,
      padding: innerInset,
    }, [
      h("div", {
        display: "flex",
        flexGrow: 1,
        border: `1px solid ${primary}`,
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "space-between",
        padding: pad,
      }, [
        h("div", { display: "flex", flexDirection: "column", alignItems: "center" }, [
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.022),
            letterSpacing: 8,
            color: secondary,
            textTransform: "uppercase" as never,
          }, uppercaseKicker(input.kicker)),
          h("div", {
            display: "flex",
            marginTop: 14,
            fontSize: Math.round(width * 0.018),
            letterSpacing: 3,
            color: primary,
            textTransform: "uppercase" as never,
          }, input.dateLabel.toUpperCase()),
        ]),
        h("div", { display: "flex", flexDirection: "column", alignItems: "center" }, [
          h("div", {
            display: "flex",
            fontFamily: "Oasis",
            fontSize: Math.round(width * (input.format === "story" ? 0.07 : 0.062)),
            lineHeight: 1.18,
            color: secondary,
            textAlign: "center" as never,
          }, truncateToFit(input.headline, 100)),
          h("div", {
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            marginTop: Math.round(width * 0.04),
            marginBottom: Math.round(width * 0.04),
          }, [
            h("div", { display: "flex", width: Math.round(width * 0.12), height: 1, backgroundColor: primary }),
            h("div", { display: "flex", width: 10, height: 10, backgroundColor: secondary, transform: "rotate(45deg)", marginLeft: 12, marginRight: 12 }),
            h("div", { display: "flex", width: Math.round(width * 0.12), height: 1, backgroundColor: primary }),
          ]),
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.027),
            lineHeight: 1.65,
            color: secondary,
            textAlign: "center" as never,
            maxWidth: width - pad * 2 - outerInset * 2,
          }, truncateToFit(input.summary, input.format === "story" ? 300 : 190)),
        ]),
        h("div", {
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          borderTop: `1px solid ${primary}`,
          paddingTop: Math.round(width * 0.03),
          width: "100%",
        }, [
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.019),
            letterSpacing: 5,
            color: primary,
            textTransform: "uppercase" as never,
          }, "THE RECORD SHOWS · MEMORY IS EVIDENCE"),
          h("div", {
            display: "flex",
            marginTop: 10,
            fontSize: Math.round(width * 0.019),
            letterSpacing: 3,
            color: secondary,
          }, `${input.account.displayName} · AI-assisted editorial`),
        ]),
      ]),
    ]),
  ]);
}
