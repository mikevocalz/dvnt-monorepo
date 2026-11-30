import type { EditorialTemplateInput, SatoriNode } from "./types.ts";
import { FORMAT_DIMENSIONS, h, truncateToFit } from "./types.ts";

// DVNT Unseen: field-notes specimen composition. Deep sea gradient field,
// corner tick frame marks, wide-tracked cinematic headline top left, and a
// specimen evidence label box pinned bottom left with mono-style metadata rows.
export function renderUnseenCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#071B33";
  const secondary = c.secondary ?? "#123D2D";
  const accent = c.accent ?? "#78C6A3";
  const background = c.background ?? "#020A12";
  const pad = Math.round(width * 0.07);
  const tick = Math.round(width * 0.05);
  const tickWeight = 3;
  const inset = Math.round(width * 0.04);

  const cornerNodes = (["top-left", "top-right", "bottom-left", "bottom-right"] as const).map((position) => {
    const style: Record<string, string | number> = {
      position: "absolute",
      width: tick,
      height: tick,
      display: "flex",
    };
    if (position.endsWith("left")) style.borderLeft = `${tickWeight}px solid ${accent}`;
    else style.borderRight = `${tickWeight}px solid ${accent}`;
    if (position.startsWith("top")) style.borderTop = `${tickWeight}px solid ${accent}`;
    else style.borderBottom = `${tickWeight}px solid ${accent}`;
    if (position.endsWith("left")) style.left = inset;
    else style.right = inset;
    if (position.startsWith("top")) style.top = inset;
    else style.bottom = inset;
    return h("div", style);
  });

  const metaRow = (label: string, value: string) => h("div", {
    display: "flex",
    flexDirection: "row",
    justifyContent: "space-between",
    width: "100%",
    paddingTop: 6,
    paddingBottom: 6,
    borderBottom: `1px solid ${secondary}`,
  }, [
    h("div", { display: "flex", fontSize: Math.round(width * 0.017), letterSpacing: 2, color: accent }, label),
    h("div", { display: "flex", fontSize: Math.round(width * 0.017), letterSpacing: 1, color: "#E8F4EE" }, value),
  ]);

  return h("div", {
    width,
    height,
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    position: "relative",
    padding: pad,
    backgroundColor: background,
    backgroundImage: `linear-gradient(160deg, ${primary} 0%, ${background} 55%, ${secondary} 130%)`,
    fontFamily: "Inter",
  }, [
    ...cornerNodes,
    h("div", { display: "flex", flexDirection: "column", marginTop: Math.round(height * 0.06) }, [
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.02),
        letterSpacing: 6,
        color: accent,
        marginBottom: Math.round(width * 0.035),
      }, `FIELD NOTES · ${input.dateLabel}`.toUpperCase()),
      h("div", {
        display: "flex",
        fontFamily: "SpaceGrotesk",
        fontWeight: 700,
        fontSize: Math.round(width * (input.format === "story" ? 0.075 : 0.068)),
        lineHeight: 1.02,
        letterSpacing: 2,
        color: "#E8F4EE",
        textAlign: "left" as never,
        textTransform: "uppercase" as never,
      }, truncateToFit(input.headline, 80)),
      h("div", {
        display: "flex",
        marginTop: Math.round(width * 0.04),
        fontSize: Math.round(width * 0.028),
        lineHeight: 1.55,
        color: accent,
        maxWidth: Math.round(width * 0.82),
      }, truncateToFit(input.summary, input.format === "story" ? 300 : 200)),
    ]),
    h("div", {
      display: "flex",
      flexDirection: "column",
      width: Math.round(width * 0.62),
      border: `1px solid ${accent}`,
      backgroundColor: `${background}`,
      padding: Math.round(width * 0.03),
    }, [
      h("div", {
        display: "flex",
        fontSize: Math.round(width * 0.018),
        letterSpacing: 3,
        color: "#E8F4EE",
        marginBottom: 8,
      }, "EVIDENCE LABEL"),
      metaRow("STATUS", "DOCUMENTED"),
      metaRow("SERIES", input.kicker.toUpperCase().slice(0, 28)),
      metaRow("FILED", input.dateLabel.toUpperCase()),
      metaRow("DESK", input.account.displayName.toUpperCase()),
    ]),
  ]);
}
