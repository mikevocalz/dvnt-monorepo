import type { EditorialTemplateInput, SatoriNode, SatoriChild } from "./types.ts";
import {
  DVNT,
  FORMAT_DIMENSIONS,
  ambientLayers,
  artworkCredit,
  artworkImage,
  brandRule,
  editorialMeta,
  eyebrow,
  glassStyle,
  h,
  hexToRgba,
  rootStyle,
  truncateToFit,
} from "./types.ts";

// DVNT Legacy: an archival plate, provenance frame and quiet museum metadata.
export function renderLegacyCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#651C2D";
  const secondary = c.secondary ?? "#F0E2C8";
  const accent = c.accent ?? "#1E1712";
  const background = c.background ?? "#120E0C";
  const outer = Math.round(width * 0.042);
  const story = input.format === "story";
  const artHeight = Math.round(height * (story ? 0.38 : 0.34));

  const catalogueLines: SatoriChild[] = [];
  for (let index = 0; index < 8; index += 1) {
    catalogueLines.push(h("div", {
      position: "absolute",
      left: outer + 24 + index * Math.round(width * 0.105),
      top: outer + 22,
      width: 1,
      height: height - outer * 2 - 44,
      backgroundColor: hexToRgba(secondary, 0.07),
    }));
  }

  const plate = h("div", {
    display: "flex",
    position: "relative",
    overflow: "hidden",
    height: artHeight,
    borderRadius: 20,
    border: `1px solid ${hexToRgba(secondary, 0.42)}`,
    backgroundColor: hexToRgba(accent, 0.82),
  }, input.artwork
    ? [
      artworkImage(input, { position: "absolute", left: 0, top: 0, width: "100%", height: artHeight }),
      h("div", {
        position: "absolute",
        left: 0,
        top: 0,
        width: "100%",
        height: artHeight,
        backgroundImage: `linear-gradient(180deg, rgba(2,3,10,0.08) 0%, ${hexToRgba(background, 0.78)} 100%)`,
      }),
      h("div", {
        position: "absolute",
        left: 24,
        bottom: 22,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 7,
        paddingBottom: 7,
        borderRadius: 8,
        backgroundColor: hexToRgba(accent, 0.88),
        color: secondary,
        fontSize: Math.round(width * 0.014),
        letterSpacing: 2,
      }, "ARCHIVAL IMAGE"),
    ]
    : [
      h("div", {
        position: "absolute",
        left: 28,
        top: 28,
        width: "88%",
        height: artHeight - 56,
        border: `1px solid ${hexToRgba(primary, 0.9)}`,
      }),
      h("div", {
        position: "absolute",
        left: 46,
        top: 46,
        width: "84%",
        height: artHeight - 92,
        border: `1px solid ${hexToRgba(secondary, 0.36)}`,
      }),
      h("div", {
        position: "absolute",
        left: Math.round(width * 0.42),
        top: Math.round(artHeight * 0.22),
        width: Math.round(width * 0.12),
        height: Math.round(width * 0.12),
        borderRadius: width,
        border: `2px solid ${hexToRgba(secondary, 0.52)}`,
      }),
      h("div", {
        position: "absolute",
        left: 54,
        bottom: 34,
        fontSize: Math.round(width * 0.015),
        letterSpacing: 4,
        color: secondary,
      }, "MEMORY IS EVIDENCE"),
    ]);

  return h("div", rootStyle(width, height), [
    ...ambientLayers(width, height, primary, background),
    ...catalogueLines,
    h("div", {
      display: "flex",
      width,
      height,
      boxSizing: "border-box",
      padding: outer,
      position: "relative",
    }, [
      h("div", {
        display: "flex",
        flexGrow: 1,
        border: `1px solid ${hexToRgba(secondary, 0.5)}`,
        borderRadius: 24,
        padding: 16,
        backgroundColor: "rgba(255,255,255,0.025)",
      }, [
        h("div", {
          display: "flex",
          flexGrow: 1,
          flexDirection: "column",
          border: `1px solid ${hexToRgba(primary, 0.82)}`,
          borderRadius: 18,
          padding: Math.round(width * 0.036),
        }, [
          h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }, [
            eyebrow(input.kicker, width, secondary),
            h("div", {
              display: "flex",
              fontSize: Math.round(width * 0.014),
              letterSpacing: 2.8,
              color: primary,
              textTransform: "uppercase",
            }, input.dateLabel.toUpperCase()),
          ]),
          plate,
          h("div", { display: "flex", flexDirection: "column", alignItems: "center", marginTop: story ? 54 : 34 }, [
            h("div", {
              display: "flex",
              fontFamily: "RepublicaMinor",
              fontSize: Math.round(width * (story ? 0.061 : 0.055)),
              lineHeight: 1.18,
              color: secondary,
              textAlign: "center",
              maxWidth: Math.round(width * 0.78),
            }, truncateToFit(input.headline, 90)),
            h("div", { display: "flex", marginTop: 24, marginBottom: 24 }, brandRule(Math.round(width * 0.2), 2)),
            h("div", {
              display: "flex",
              fontSize: Math.round(width * 0.024),
              lineHeight: 1.58,
              color: hexToRgba(secondary, 0.78),
              textAlign: "center",
              maxWidth: Math.round(width * 0.72),
            }, truncateToFit(input.summary, story ? 250 : 160)),
            h("div", { display: "flex", flexDirection: "row", justifyContent: "center", marginTop: 44 }, [
              h("div", { display: "flex", width: 74, height: 34, border: `1px solid ${hexToRgba(primary, 0.76)}`, borderRadius: 8, marginRight: 18, alignItems: "center", justifyContent: "center", color: secondary, fontSize: Math.round(width * 0.012), letterSpacing: 2 }, "CAT."),
              h("div", { display: "flex", width: 74, height: 34, border: `1px solid ${hexToRgba(secondary, 0.34)}`, borderRadius: 8, marginRight: 18, alignItems: "center", justifyContent: "center", color: primary, fontSize: Math.round(width * 0.012), letterSpacing: 2 }, "ARCH."),
              h("div", { display: "flex", width: 74, height: 34, border: `1px solid ${hexToRgba(primary, 0.76)}`, borderRadius: 8, alignItems: "center", justifyContent: "center", color: secondary, fontSize: Math.round(width * 0.012), letterSpacing: 2 }, "EVID."),
            ]),
          ]),
          h("div", {
            display: "flex",
            flexDirection: "column",
            marginTop: "auto",
            ...glassStyle(16),
            padding: Math.round(width * 0.026),
          }, [
            h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, [
              h("div", {
                display: "flex",
                fontSize: Math.round(width * 0.014),
                letterSpacing: 3,
                color: primary,
                textTransform: "uppercase",
              }, "THE RECORD SHOWS"),
              editorialMeta(input, width, secondary),
            ]),
            h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", marginTop: 12, alignItems: "center" }, [
              h("div", {
                display: "flex",
                fontSize: Math.round(width * 0.014),
                letterSpacing: 2.2,
                color: hexToRgba(secondary, 0.62),
                textTransform: "uppercase",
              }, `${input.account.displayName} · BEFORE US`.toUpperCase()),
              artworkCredit(input, width) ?? h("div", { display: "flex", width: 10, height: 10, backgroundColor: primary, transform: "rotate(45deg)" }),
            ]),
          ]),
        ]),
      ]),
    ]),
  ]);
}
