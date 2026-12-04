import type { EditorialTemplateInput, SatoriNode } from "./types.ts";
import {
  DVNT,
  FORMAT_DIMENSIONS,
  ambientLayers,
  artworkCredit,
  artworkImage,
  brandRule,
  editorialMeta,
  glassStyle,
  h,
  hexToRgba,
  rootStyle,
  truncateToFit,
  uppercaseKicker,
} from "./types.ts";

// DVNT Culture: a fashion cover system translated into DVNT glass and darkness.
export function renderCultureCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#F2179B";
  const secondary = c.secondary ?? "#090909";
  const accent = c.accent ?? "#FFFFFF";
  const background = c.background ?? "#1B0714";
  const pad = Math.round(width * 0.055);
  const story = input.format === "story";
  const masthead = Math.round(width * 0.12);
  const artWidth = Math.round(width * 0.52);
  const artHeight = Math.round(height * (story ? 0.56 : 0.5));
  const artX = width - pad - artWidth;
  const artY = masthead + Math.round(height * (story ? 0.055 : 0.045));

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
      left: -28,
      top: 34,
      width: artWidth,
      height: 18,
      borderRadius: 18,
      backgroundColor: primary,
      transform: "rotate(-18deg)",
      opacity: 0.82,
    }),
    h("div", {
      display: "flex",
      position: "absolute",
      left: 0,
      top: 0,
      width: artWidth,
      height: artHeight,
      overflow: "hidden",
      borderRadius: 24,
      border: `1px solid ${DVNT.hairline}`,
      backgroundColor: secondary,
    }, input.artwork
      ? [
        artworkImage(input, { position: "absolute", left: 0, top: 0, width: artWidth, height: artHeight }),
        h("div", {
          position: "absolute",
          left: 0,
          top: 0,
          width: artWidth,
          height: artHeight,
          backgroundImage: `linear-gradient(90deg, ${hexToRgba(background, 0.6)} 0%, rgba(2,3,10,0) 44%), linear-gradient(180deg, rgba(2,3,10,0) 48%, ${hexToRgba(secondary, 0.86)} 100%)`,
        }),
      ]
      : [
        h("div", {
          position: "absolute",
          left: 0,
          top: 0,
          width: artWidth,
          height: artHeight,
          backgroundImage: `linear-gradient(155deg, ${hexToRgba(background, 0.95)} 0%, ${hexToRgba(primary, 0.24)} 100%)`,
        }),
        h("div", {
          position: "absolute",
          right: Math.round(artWidth * 0.1),
          top: Math.round(artHeight * 0.12),
          width: Math.round(artWidth * 0.5),
          height: Math.round(artHeight * 0.72),
          borderRadius: 24,
          border: `1px solid ${hexToRgba(accent, 0.18)}`,
        }),
        h("div", {
          position: "absolute",
          right: Math.round(artWidth * 0.18),
          top: Math.round(artHeight * 0.22),
          width: Math.round(artWidth * 0.28),
          height: Math.round(artHeight * 0.46),
          borderRadius: artWidth,
          backgroundColor: hexToRgba(primary, 0.32),
        }),
      ]),
  ]);

  return h("div", rootStyle(width, height), [
    ...ambientLayers(width, height, background, primary),
    h("div", {
      position: "absolute",
      left: -Math.round(width * 0.18),
      top: Math.round(height * 0.45),
      width: Math.round(width * 1.2),
      height: 3,
      backgroundImage: `linear-gradient(90deg, rgba(242,23,155,0) 0%, ${primary} 32%, ${DVNT.violet} 68%, rgba(135,78,159,0) 100%)`,
      transform: "rotate(-11deg)",
      opacity: 0.78,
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
      h("div", {
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        height: masthead,
        borderBottom: `1px solid ${DVNT.hairline}`,
      }, [
        h("div", {
          display: "flex",
          fontFamily: "RepublicaMinor",
          fontSize: Math.round(width * 0.047),
          letterSpacing: 2.6,
          color: accent,
          textTransform: "uppercase",
        }, input.account.displayName.toUpperCase()),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.014),
          letterSpacing: 3,
          color: primary,
          textTransform: "uppercase",
        }, input.dateLabel.toUpperCase()),
      ]),
      h("div", { display: "flex", flexDirection: "row", flexGrow: 1, marginTop: story ? 52 : 34 }, [
        h("div", {
          display: "flex",
          flexDirection: "column",
          width: Math.round(width * 0.32),
          borderLeft: `2px solid ${primary}`,
          paddingLeft: 22,
          marginRight: 30,
        }, [
          h("div", {
            display: "flex",
            fontFamily: "SpaceGrotesk",
            fontWeight: 700,
            fontSize: Math.round(width * 0.017),
            letterSpacing: 3,
            color: primary,
            textTransform: "uppercase",
          }, uppercaseKicker(input.kicker)),
          h("div", {
            display: "flex",
            marginTop: 24,
            fontSize: Math.round(width * 0.023),
            lineHeight: 1.54,
            color: DVNT.textDim,
          }, truncateToFit(input.summary, story ? 210 : 140)),
          h("div", { display: "flex", marginTop: "auto", marginBottom: story ? 260 : 170 }, brandRule(Math.round(width * 0.12), 3)),
        ]),
        h("div", { display: "flex", flexGrow: 1 }),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        ...glassStyle(22),
        padding: Math.round(width * 0.034),
        marginTop: -Math.round(height * (story ? 0.25 : 0.22)),
      }, [
        h("div", {
          display: "flex",
          fontFamily: "RepublicaMinor",
          fontSize: Math.round(width * (story ? 0.058 : 0.05)),
          lineHeight: 1.05,
          color: accent,
          maxWidth: Math.round(width * 0.86),
        }, truncateToFit(input.headline, 78)),
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 26 }, [
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.018),
            lineHeight: 1.35,
            color: DVNT.textDim,
            maxWidth: Math.round(width * 0.56),
          }, truncateToFit(input.caption ?? "Cultural receipt", 76)),
          h("div", { display: "flex", flexDirection: "column", alignItems: "flex-end" }, [
            editorialMeta(input, width, primary),
            artworkCredit(input, width) ?? h("div", { display: "flex", marginTop: 8, fontSize: Math.round(width * 0.013), letterSpacing: 2, color: DVNT.textFaint }, "SCENE REPORT"),
          ]),
        ]),
      ]),
    ]),
  ]);
}
