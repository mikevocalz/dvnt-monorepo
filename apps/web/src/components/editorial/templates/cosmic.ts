import type { EditorialTemplateInput, SatoriNode, SatoriChild } from "./types.ts";
import {
  DVNT,
  FORMAT_DIMENSIONS,
  ambientLayers,
  artworkCredit,
  artworkImage,
  brandRule,
  eyebrow,
  glassStyle,
  h,
  hashToUnitInterval,
  hexToRgba,
  rootStyle,
  truncateToFit,
} from "./types.ts";

// DVNT Cosmic: an orbital chart held inside the shared dark glass system.
export function renderCosmicCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#23103F";
  const secondary = input.horoscope?.visualSecondary ?? c.secondary ?? "#B79CFF";
  const accent = input.horoscope?.visualAccent ?? c.accent ?? "#D8B24A";
  const background = c.background ?? "#090313";
  const pad = Math.round(width * 0.06);
  const story = input.format === "story";
  const seed = `${input.dateLabel}|${input.headline}`;
  const medallion = Math.round(width * (story ? 0.62 : 0.58));

  const stars: SatoriChild[] = [];
  for (let index = 0; index < 44; index += 1) {
    const size = 2 + Math.round(hashToUnitInterval(seed, `star-size-${index}`) * 4);
    stars.push(h("div", {
      position: "absolute",
      left: Math.round(hashToUnitInterval(seed, `star-x-${index}`) * (width - 48)) + 24,
      top: Math.round(hashToUnitInterval(seed, `star-y-${index}`) * (height - 48)) + 24,
      width: size,
      height: size,
      borderRadius: size,
      backgroundColor: index % 7 === 0 ? accent : secondary,
      opacity: 0.28 + hashToUnitInterval(seed, `star-opacity-${index}`) * 0.58,
    }));
  }

  const orbitCenterY = Math.round(height * (story ? 0.43 : 0.44));
  const orbitNodes: SatoriChild[] = [0, 1, 2].map((index) => {
    const size = medallion + 64 + index * 74;
    return h("div", {
      position: "absolute",
      left: Math.round(width / 2 - size / 2),
      top: Math.round(orbitCenterY - size / 2),
      width: size,
      height: Math.round(size * (index === 1 ? 0.78 : 1)),
      borderRadius: size,
      border: `1px solid ${hexToRgba(index === 0 ? accent : secondary, 0.34 - index * 0.07)}`,
      transform: `rotate(${index === 1 ? -14 : index === 2 ? 11 : 0}deg)`,
    });
  });


  const horoscopeChips = input.horoscope
    ? h("div", {
      display: "flex",
      flexDirection: "row",
      flexWrap: "wrap",
      marginTop: 18,
    }, [
      `Element ${input.horoscope.element} · ${input.horoscope.modality}`,
      `Energy ${truncateToFit(input.horoscope.energy, 24)}`,
      `Lucky ${input.horoscope.luckyColour} · ${input.horoscope.luckyNumber}`,
      `Match ${input.horoscope.compatibleSign}`,
    ].map((label) => h("div", {
      display: "flex",
      borderRadius: 999,
      border: `1px solid ${hexToRgba(secondary, 0.28)}`,
      backgroundColor: "rgba(255,255,255,0.065)",
      color: DVNT.textDim,
      fontSize: Math.round(width * 0.0145),
      letterSpacing: 1.05,
      textTransform: "uppercase",
      paddingTop: 9,
      paddingBottom: 9,
      paddingLeft: 13,
      paddingRight: 13,
      marginRight: 9,
      marginTop: 9,
    }, label)))
    : null;

  const artworkHero = input.artwork
    ? h("div", {
      display: "flex",
      position: "absolute",
      left: 0,
      top: 0,
      width: medallion,
      height: medallion,
      overflow: "hidden",
      borderRadius: medallion,
    }, [
      artworkImage(input, {
        position: "absolute",
        left: 0,
        top: 0,
        width: medallion,
        height: medallion,
      }),
      h("div", {
        position: "absolute",
        left: 0,
        top: 0,
        width: medallion,
        height: medallion,
        backgroundImage: `linear-gradient(180deg, rgba(2,3,10,0.05) 18%, rgba(2,3,10,0.18) 48%, ${hexToRgba(background, 0.9)} 100%)`,
      }),
      h("div", {
        display: "flex",
        position: "absolute",
        left: Math.round(medallion * 0.12),
        top: Math.round(medallion * 0.58),
        width: Math.round(medallion * 0.76),
        justifyContent: "center",
      }, [
        h("div", {
          display: "flex",
          maxWidth: Math.round(medallion * 0.78),
          borderRadius: 22,
          border: "1px solid rgba(255,255,255,0.16)",
          backgroundColor: "rgba(2,3,10,0.44)",
          boxShadow: "0 18px 54px rgba(0,0,0,0.38)",
          paddingTop: 13,
          paddingBottom: 15,
          paddingLeft: 18,
          paddingRight: 18,
        }, [
          h("div", {
            display: "flex",
            fontFamily: "SpaceGrotesk",
            fontWeight: 700,
            fontSize: Math.round(width * (story ? 0.05 : 0.044)),
            lineHeight: 1.14,
            color: DVNT.text,
            textAlign: "center",
          }, truncateToFit(input.headline, 74)),
        ]),
      ]),
    ])
    : null;

  const fallbackSymbol = h("div", {
    display: "flex",
    width: Math.round(medallion * 0.2),
    height: Math.round(medallion * 0.2),
    borderRadius: medallion,
    backgroundColor: accent,
    marginBottom: 30,
    position: "relative",
  }, [
    h("div", {
      position: "absolute",
      left: Math.round(medallion * 0.055),
      top: -Math.round(medallion * 0.018),
      width: Math.round(medallion * 0.2),
      height: Math.round(medallion * 0.2),
      borderRadius: medallion,
      backgroundColor: background,
    }),
  ]);

  return h("div", rootStyle(width, height), [
    ...ambientLayers(width, height, primary, background),
    ...stars,
    ...orbitNodes,
    h("div", {
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      width,
      height,
      boxSizing: "border-box",
      padding: pad,
      position: "relative",
    }, [
      h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, [
        eyebrow(input.kicker, width, secondary),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.016),
          letterSpacing: 2.4,
          color: accent,
          textTransform: "uppercase",
        }, input.dateLabel.toUpperCase()),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        alignSelf: "center",
        width: medallion,
        height: medallion,
        borderRadius: medallion,
        position: "relative",
        border: `1px solid ${hexToRgba(accent, 0.72)}`,
        backgroundColor: "rgba(255,255,255,0.045)",
        padding: input.artwork ? 0 : Math.round(medallion * 0.1),
        overflow: input.artwork ? "hidden" : "visible",
        marginTop: story ? 76 : 34,
      }, [
        artworkHero,
        ...(input.artwork ? [] : [
          fallbackSymbol,
          h("div", {
            display: "flex",
            fontFamily: "SpaceGrotesk",
            fontWeight: 700,
            fontSize: Math.round(width * (story ? 0.052 : 0.046)),
            lineHeight: 1.16,
            color: DVNT.text,
            textAlign: "center",
          }, truncateToFit(input.headline, 74)),
        ]),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        ...glassStyle(22),
        backgroundColor: "rgba(6,7,13,0.70)",
        padding: Math.round(width * 0.034),
        marginTop: story ? 88 : 32,
      }, [
        brandRule(Math.round(width * 0.22), 3),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.025),
          lineHeight: 1.52,
          color: DVNT.textDim,
          marginTop: 20,
        }, truncateToFit(input.summary, story ? 230 : 150)),
        horoscopeChips,
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", marginTop: 22, alignItems: "center" }, [
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.016),
            letterSpacing: 1.6,
            color: secondary,
            maxWidth: Math.round(width * 0.48),
            textTransform: "uppercase",
          }, input.dateLabel.toUpperCase()),
          artworkCredit(input, width) ?? h("div", { display: "flex", fontSize: Math.round(width * 0.015), letterSpacing: 2, color: accent }, input.account.displayName.toUpperCase()),
        ]),
      ]),
    ]),
  ]);
}
