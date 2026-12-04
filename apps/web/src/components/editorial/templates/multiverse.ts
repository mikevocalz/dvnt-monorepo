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
  hashToUnitInterval,
  hexToRgba,
  rootStyle,
  truncateToFit,
} from "./types.ts";

// DVNT Multiverse: premium comic panel language with controlled halftone energy.
export function renderMultiverseCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#165DFF";
  const secondary = c.secondary ?? "#F47B20";
  const accent = c.accent ?? "#FFF05A";
  const background = c.background ?? "#070B1D";
  const pad = Math.round(width * 0.055);
  const story = input.format === "story";
  const seed = `${input.dateLabel}|${input.kicker}`;

  const dots: SatoriChild[] = [];
  const spacing = Math.round(width * 0.038);
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const falloff = 1 - (row + column) / 14;
      const size = Math.max(3, Math.round(spacing * 0.46 * falloff));
      dots.push(h("div", {
        position: "absolute",
        left: Math.round(width * 0.05) + column * spacing,
        top: Math.round(height * 0.48) + row * spacing,
        width: size,
        height: size,
        borderRadius: size,
        backgroundColor: column % 3 === 0 ? accent : primary,
        opacity: 0.16 + falloff * (0.24 + hashToUnitInterval(seed, `dot-${row}-${column}`) * 0.24),
      }));
    }
  }

  const artWidth = Math.round(width * 0.44);
  const artHeight = Math.round(height * (story ? 0.34 : 0.31));
  const artX = width - pad - artWidth;
  const artY = Math.round(height * (story ? 0.13 : 0.12));
  const tilt = hashToUnitInterval(seed, "tilt") > 0.5 ? -2 : 2;

  const artPanel = h("div", {
    display: "flex",
    position: "absolute",
    left: artX,
    top: artY,
    width: artWidth,
    height: artHeight,
  }, [
    h("div", {
      position: "absolute",
      left: 18,
      top: 18,
      width: artWidth - 18,
      height: artHeight - 18,
      borderRadius: 24,
      backgroundColor: secondary,
      opacity: 0.6,
      transform: `rotate(${tilt}deg)`,
    }),
    h("div", {
      display: "flex",
      position: "absolute",
      left: 0,
      top: 0,
      width: artWidth - 28,
      height: artHeight - 28,
      overflow: "hidden",
      borderRadius: 24,
      border: `1px solid ${hexToRgba(accent, 0.54)}`,
      backgroundColor: hexToRgba(primary, 0.34),
    }, input.artwork
      ? [
        artworkImage(input, { position: "absolute", left: 0, top: 0, width: artWidth - 28, height: artHeight - 28 }),
        h("div", {
          position: "absolute",
          left: 0,
          top: 0,
          width: artWidth - 28,
          height: artHeight - 28,
          backgroundImage: `linear-gradient(180deg, rgba(7,11,29,0) 30%, ${hexToRgba(background, 0.82)} 100%)`,
        }),
      ]
      : [
        h("div", {
          position: "absolute",
          left: 0,
          top: 0,
          width: artWidth,
          height: artHeight,
          backgroundImage: `linear-gradient(135deg, ${hexToRgba(primary, 0.72)} 0%, ${hexToRgba(background, 0.88)} 55%, ${hexToRgba(secondary, 0.5)} 100%)`,
        }),
        h("div", {
          position: "absolute",
          left: Math.round(artWidth * 0.12),
          top: Math.round(artHeight * 0.18),
          width: Math.round(artWidth * 0.52),
          height: 12,
          borderRadius: 12,
          backgroundColor: accent,
          transform: "rotate(-14deg)",
        }),
        h("div", {
          position: "absolute",
          left: Math.round(artWidth * 0.2),
          top: Math.round(artHeight * 0.36),
          width: Math.round(artWidth * 0.46),
          height: Math.round(artWidth * 0.46),
          borderRadius: artWidth,
          border: `3px solid ${hexToRgba(accent, 0.68)}`,
        }),
      ]),
  ]);

  return h("div", rootStyle(width, height), [
    ...ambientLayers(width, height, primary, background),
    ...dots,
    h("div", {
      position: "absolute",
      left: -Math.round(width * 0.1),
      top: Math.round(height * 0.52),
      width: Math.round(width * 1.2),
      height: 4,
      backgroundImage: `linear-gradient(90deg, rgba(22,93,255,0) 0%, ${primary} 24%, ${secondary} 68%, rgba(244,123,32,0) 100%)`,
      transform: "rotate(-8deg)",
      opacity: 0.72,
    }),
    artPanel,
    h("div", {
      display: "flex",
      flexDirection: "column",
      width,
      height,
      boxSizing: "border-box",
      padding: pad,
      position: "relative",
    }, [
      h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, [
        h("div", {
          display: "flex",
          paddingLeft: 14,
          paddingRight: 14,
          paddingTop: 8,
          paddingBottom: 8,
          borderRadius: 10,
          backgroundColor: accent,
          color: background,
          fontFamily: "SpaceGrotesk",
          fontWeight: 700,
          fontSize: Math.round(width * 0.017),
          letterSpacing: 2.4,
          textTransform: "uppercase",
        }, input.kicker.toUpperCase()),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.015),
          letterSpacing: 2,
          color: accent,
        }, input.dateLabel.toUpperCase()),
      ]),
      h("div", { display: "flex", flexDirection: "column", width: Math.round(width * 0.39), marginTop: story ? 112 : 82 }, [
        eyebrow("Canon check", width, secondary),
        h("div", {
          display: "flex",
          fontFamily: "SpaceGrotesk",
          fontWeight: 700,
          fontSize: Math.round(width * (story ? 0.062 : 0.052)),
          lineHeight: 1.1,
          color: DVNT.text,
          textTransform: "uppercase",
          marginTop: 18,
        }, truncateToFit(input.headline, 58)),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        marginTop: "auto",
        ...glassStyle(22),
        padding: Math.round(width * 0.034),
      }, [
        h("div", { display: "flex", flexDirection: "row", alignItems: "center", marginBottom: 18 }, [
          brandRule(Math.round(width * 0.14), 3),
          h("div", {
            display: "flex",
            marginLeft: 16,
            fontSize: Math.round(width * 0.014),
            letterSpacing: 2.8,
            color: accent,
            fontFamily: "LightBrighter",
            textTransform: "uppercase",
          }, "PLAYER TWO ENTERS"),
        ]),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.026),
          lineHeight: 1.5,
          color: DVNT.textDim,
          maxWidth: Math.round(width * 0.84),
        }, truncateToFit(input.summary, story ? 250 : 170)),
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 24 }, [
          h("div", {
            display: "flex",
            fontFamily: "SpaceGrotesk",
            fontWeight: 700,
            fontSize: Math.round(width * 0.016),
            letterSpacing: 2.2,
            color: primary,
          }, input.account.displayName.toUpperCase()),
          artworkCredit(input, width) ?? editorialMeta(input, width, accent),
        ]),
      ]),
    ]),
  ]);
}
