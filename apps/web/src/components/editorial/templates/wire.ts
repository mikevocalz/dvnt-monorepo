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

// DVNT Wire: a dark verified news brief with source ticks and a dateline rail.
export function renderWireCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#C51F2E";
  const secondary = c.secondary ?? "#25262A";
  const accent = c.accent ?? "#FFFFFF";
  const background = c.background ?? "#F4F4F2";
  const pad = Math.round(width * 0.058);
  const story = input.format === "story";
  const seed = `${input.dateLabel}|${input.kicker}`;
  const railX = Math.round(width * 0.055);

  const ticks: SatoriChild[] = [];
  for (let index = 0; index < 18; index += 1) {
    const major = index % 4 === 0;
    ticks.push(h("div", {
      position: "absolute",
      left: railX,
      top: Math.round(height * 0.16) + index * Math.round(height * 0.034),
      width: major ? 42 : 22,
      height: major ? 3 : 2,
      backgroundColor: major ? primary : hexToRgba(accent, 0.34),
      opacity: 0.44 + hashToUnitInterval(seed, `tick-${index}`) * 0.38,
    }));
  }

  const artWidth = Math.round(width * 0.39);
  const artHeight = Math.round((story ? height * 0.52 : height * 0.5));
  const artX = width - pad - artWidth;
  const artY = Math.round(height * (story ? 0.15 : 0.14));

  const panelTicks: SatoriChild[] = [];
  for (let index = 0; index < 12; index += 1) {
    panelTicks.push(h("div", {
      position: "absolute",
      left: 28,
      top: 34 + index * Math.round(artHeight * 0.055),
      width: index % 3 === 0 ? Math.round(artWidth * 0.32) : Math.round(artWidth * 0.18),
      height: 2,
      backgroundColor: index % 3 === 0 ? primary : hexToRgba(accent, 0.28),
      opacity: 0.72,
    }));
  }
  for (let index = 0; index < 5; index += 1) {
    panelTicks.push(h("div", {
      position: "absolute",
      left: Math.round(artWidth * 0.52) + index * Math.round(artWidth * 0.08),
      top: Math.round(artHeight * 0.52),
      width: 1,
      height: Math.round(artHeight * 0.28),
      backgroundColor: hexToRgba(accent, 0.16),
    }));
  }

  const visualPanel = input.artwork
    ? h("div", {
      display: "flex",
      position: "absolute",
      left: artX,
      top: artY,
      width: artWidth,
      height: artHeight,
      overflow: "hidden",
      borderRadius: 24,
      border: `1px solid ${DVNT.hairline}`,
      backgroundColor: secondary,
    }, [
      artworkImage(input, { position: "absolute", left: 0, top: 0, width: artWidth, height: artHeight }),
      h("div", {
        position: "absolute",
        left: 0,
        top: 0,
        width: artWidth,
        height: artHeight,
        backgroundImage: `linear-gradient(90deg, ${hexToRgba(DVNT.inkDeep, 0.72)} 0%, rgba(2,3,10,0) 58%), linear-gradient(180deg, rgba(2,3,10,0) 48%, ${hexToRgba(DVNT.inkDeep, 0.78)} 100%)`,
      }),
      h("div", {
        position: "absolute",
        left: 22,
        bottom: 20,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 7,
        paddingBottom: 7,
        borderRadius: 8,
        backgroundColor: hexToRgba(secondary, 0.86),
        color: accent,
        fontSize: Math.round(width * 0.014),
        letterSpacing: 2,
      }, "VERIFIED IMAGE"),
    ])
    : h("div", {
      display: "flex",
      position: "absolute",
      left: artX,
      top: artY,
      width: artWidth,
      height: artHeight,
      borderRadius: 24,
      border: `1px solid ${DVNT.hairline}`,
      backgroundImage: `linear-gradient(145deg, ${hexToRgba(secondary, 0.94)} 0%, ${hexToRgba(primary, 0.24)} 100%)`,
      overflow: "hidden",
    }, [
      ...panelTicks,
      h("div", {
        position: "absolute",
        right: 30,
        top: 28,
        width: Math.round(artWidth * 0.52),
        height: Math.round(artWidth * 0.52),
        borderRadius: artWidth,
        border: `1px solid ${hexToRgba(accent, 0.2)}`,
      }),
      h("div", {
        position: "absolute",
        right: 64,
        top: 62,
        width: Math.round(artWidth * 0.28),
        height: Math.round(artWidth * 0.28),
        borderRadius: artWidth,
        border: `2px solid ${hexToRgba(primary, 0.72)}`,
      }),
      h("div", {
        position: "absolute",
        left: 28,
        bottom: 26,
        display: "flex",
        fontSize: Math.round(width * 0.016),
        letterSpacing: 4,
        color: accent,
      }, "TWO SOURCE CHECK"),
    ]);

  return h("div", rootStyle(width, height), [
    ...ambientLayers(width, height, secondary, primary),
    ...ticks,
    visualPanel,
    h("div", {
      display: "flex",
      flexDirection: "column",
      width,
      height,
      boxSizing: "border-box",
      padding: pad,
      position: "relative",
    }, [
      h("div", {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        ...glassStyle(18),
        paddingLeft: 24,
        paddingRight: 24,
        paddingTop: 18,
        paddingBottom: 18,
      }, [
        h("div", {
          display: "flex",
          fontFamily: "RedHat",
          fontWeight: 700,
          fontSize: Math.round(width * 0.028),
          letterSpacing: 2.8,
          color: accent,
          textTransform: "uppercase",
        }, input.account.displayName.toUpperCase()),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.015),
          letterSpacing: 2.2,
          color: primary,
          textTransform: "uppercase",
        }, `DATELINE ${input.dateLabel}`.toUpperCase()),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        width: Math.round(width * 0.43),
        marginTop: Math.round(height * (story ? 0.13 : 0.1)),
        marginLeft: Math.round(width * 0.035),
      }, [
        eyebrow(input.kicker, width, primary),
        h("div", {
          display: "flex",
          fontFamily: "RedHat",
          fontWeight: 700,
          fontSize: Math.round(width * (story ? 0.06 : 0.054)),
          lineHeight: 1.08,
          color: accent,
          marginTop: 22,
          maxWidth: Math.round(width * 0.43),
        }, truncateToFit(input.headline, 94)),
        h("div", {
          display: "flex",
          flexDirection: "column",
          marginTop: 42,
          width: Math.round(width * 0.39),
          ...glassStyle(16),
          padding: 18,
        }, [
          h("div", { display: "flex", flexDirection: "row", alignItems: "center", marginBottom: 12 }, [
            h("div", { display: "flex", width: 8, height: 8, borderRadius: 8, backgroundColor: primary, marginRight: 12 }),
            h("div", { display: "flex", fontSize: Math.round(width * 0.013), letterSpacing: 2, color: accent }, "SOURCE 01 · CONFIRMED"),
          ]),
          h("div", { display: "flex", flexDirection: "row", alignItems: "center" }, [
            h("div", { display: "flex", width: 8, height: 8, borderRadius: 8, backgroundColor: primary, marginRight: 12 }),
            h("div", { display: "flex", fontSize: Math.round(width * 0.013), letterSpacing: 2, color: accent }, "SOURCE 02 · CONFIRMED"),
          ]),
        ]),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        marginTop: "auto",
        ...glassStyle(22),
        padding: Math.round(width * 0.036),
      }, [
        h("div", { display: "flex", flexDirection: "row", alignItems: "center", marginBottom: 20 }, [
          brandRule(Math.round(width * 0.16), 3),
          h("div", {
            display: "flex",
            marginLeft: 18,
            fontSize: Math.round(width * 0.014),
            letterSpacing: 2.6,
            color: primary,
            textTransform: "uppercase",
          }, "CONFIRMED BEFORE INTERPRETATION"),
        ]),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.026),
          lineHeight: 1.52,
          color: DVNT.textDim,
          maxWidth: Math.round(width * 0.82),
        }, truncateToFit(input.summary, story ? 280 : 190)),
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 24 }, [
          editorialMeta(input, width, accent),
          artworkCredit(input, width) ?? h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.014),
            letterSpacing: 2,
            color: hexToRgba(background, 0.72),
          }, "WIRE BRIEF"),
        ]),
      ]),
    ]),
  ]);
}
