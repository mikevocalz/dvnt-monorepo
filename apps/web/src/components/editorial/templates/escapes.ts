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

// DVNT Escapes: architectural grid, disciplined negative space and a lower anchored edit.
export function renderEscapesCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#D8C49A";
  const secondary = c.secondary ?? "#E9E2D4";
  const accent = c.accent ?? "#0D5941";
  const background = c.background ?? "#080807";
  const pad = Math.round(width * 0.062);
  const story = input.format === "story";

  const grid: SatoriChild[] = [];
  for (let index = 1; index < 6; index += 1) {
    grid.push(h("div", {
      position: "absolute",
      left: Math.round(width * index / 6),
      top: 0,
      width: 1,
      height,
      backgroundColor: hexToRgba(secondary, index === 3 ? 0.11 : 0.055),
    }));
  }
  for (let index = 1; index < 8; index += 1) {
    grid.push(h("div", {
      position: "absolute",
      left: 0,
      top: Math.round(height * index / 8),
      width,
      height: 1,
      backgroundColor: hexToRgba(secondary, index === 4 ? 0.1 : 0.045),
    }));
  }

  const artWidth = Math.round(width * 0.42);
  const artHeight = Math.round(height * (story ? 0.66 : 0.62));
  const artX = width - pad - artWidth;
  const artY = Math.round(height * (story ? 0.12 : 0.11));

  const architecturePlate = h("div", {
    display: "flex",
    position: "absolute",
    left: artX,
    top: artY,
    width: artWidth,
    height: artHeight,
    overflow: "hidden",
    borderRadius: 22,
    border: `1px solid ${hexToRgba(primary, 0.42)}`,
    backgroundColor: hexToRgba(accent, 0.2),
  }, input.artwork
    ? [
      artworkImage(input, { position: "absolute", left: 0, top: 0, width: artWidth, height: artHeight }),
      h("div", {
        position: "absolute",
        left: 0,
        top: 0,
        width: artWidth,
        height: artHeight,
        backgroundImage: `linear-gradient(180deg, rgba(2,3,10,0.04) 30%, ${hexToRgba(background, 0.72)} 100%)`,
      }),
      h("div", {
        position: "absolute",
        left: 24,
        top: 24,
        width: 54,
        height: 54,
        borderLeft: `2px solid ${primary}`,
        borderTop: `2px solid ${primary}`,
      }),
    ]
    : [
      h("div", {
        position: "absolute",
        left: 0,
        top: 0,
        width: artWidth,
        height: artHeight,
        backgroundImage: `linear-gradient(150deg, ${hexToRgba(background, 0.92)} 0%, ${hexToRgba(accent, 0.42)} 100%)`,
      }),
      h("div", {
        position: "absolute",
        left: Math.round(artWidth * 0.16),
        top: Math.round(artHeight * 0.16),
        width: Math.round(artWidth * 0.5),
        height: Math.round(artHeight * 0.62),
        border: `1px solid ${hexToRgba(primary, 0.58)}`,
      }),
      h("div", {
        position: "absolute",
        left: Math.round(artWidth * 0.34),
        top: Math.round(artHeight * 0.08),
        width: Math.round(artWidth * 0.5),
        height: Math.round(artHeight * 0.78),
        border: `1px solid ${hexToRgba(secondary, 0.28)}`,
      }),
      h("div", {
        position: "absolute",
        left: Math.round(artWidth * 0.12),
        top: Math.round(artHeight * 0.55),
        width: Math.round(artWidth * 0.74),
        height: 1,
        backgroundColor: primary,
      }),
      h("div", {
        position: "absolute",
        left: Math.round(artWidth * 0.62),
        top: Math.round(artHeight * 0.14),
        width: 1,
        height: Math.round(artHeight * 0.7),
        backgroundColor: primary,
      }),
    ]);

  return h("div", rootStyle(width, height), [
    ...ambientLayers(width, height, background, accent),
    ...grid,
    architecturePlate,
    h("div", {
      display: "flex",
      flexDirection: "column",
      width,
      height,
      boxSizing: "border-box",
      padding: pad,
      position: "relative",
    }, [
      h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }, [
        h("div", { display: "flex", flexDirection: "column" }, [
          eyebrow(input.kicker, width, primary),
          h("div", {
            display: "flex",
            marginTop: 12,
            fontSize: Math.round(width * 0.014),
            letterSpacing: 4,
            color: hexToRgba(secondary, 0.58),
            textTransform: "uppercase",
          }, "ARRIVAL NOTES"),
        ]),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.014),
          letterSpacing: 2.4,
          color: primary,
        }, input.dateLabel.toUpperCase()),
      ]),
      h("div", { display: "flex", flexDirection: "column", width: Math.round(width * 0.43), marginTop: story ? 150 : 100 }, [
        h("div", {
          display: "flex",
          fontFamily: "SpaceGrotesk",
          fontWeight: 700,
          fontSize: Math.round(width * (story ? 0.057 : 0.052)),
          lineHeight: 1.16,
          letterSpacing: -0.5,
          color: secondary,
        }, truncateToFit(input.headline, 88)),
        h("div", { display: "flex", marginTop: 30 }, brandRule(Math.round(width * 0.18), 2)),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        width: Math.round(width * 0.64),
        marginTop: "auto",
        ...glassStyle(20),
        padding: Math.round(width * 0.032),
      }, [
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.024),
          lineHeight: 1.58,
          color: hexToRgba(secondary, 0.78),
        }, truncateToFit(input.summary, story ? 230 : 165)),
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 24 }, [
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.014),
            letterSpacing: 3.4,
            color: accent,
            textTransform: "uppercase",
          }, "DESIGNED FOR ESCAPE"),
          editorialMeta(input, width, primary),
        ]),
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 12 }, [
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.013),
            letterSpacing: 2,
            color: DVNT.textFaint,
          }, input.account.displayName.toUpperCase()),
          artworkCredit(input, width) ?? h("div", { display: "flex", width: 36, height: 1, backgroundColor: primary }),
        ]),
      ]),
    ]),
  ]);
}
