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

// DVNT Unseen: a documentary specimen reticle over a deep field.
export function renderUnseenCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#071B33";
  const secondary = c.secondary ?? "#123D2D";
  const accent = c.accent ?? "#78C6A3";
  const background = c.background ?? "#020A12";
  const pad = Math.round(width * 0.06);
  const story = input.format === "story";
  const specimen = Math.round(width * (story ? 0.46 : 0.44));
  const specimenX = Math.round(width * 0.53);
  const specimenY = Math.round(height * (story ? 0.31 : 0.28));

  const rings: SatoriChild[] = [];
  for (let index = 0; index < 3; index += 1) {
    const size = specimen + index * 64;
    rings.push(h("div", {
      position: "absolute",
      left: specimenX + Math.round(specimen / 2) - Math.round(size / 2),
      top: specimenY + Math.round(specimen / 2) - Math.round(size / 2),
      width: size,
      height: size,
      borderRadius: size,
      border: `${index === 0 ? 2 : 1}px solid ${hexToRgba(accent, 0.52 - index * 0.12)}`,
    }));
  }

  const reticleTicks: SatoriChild[] = [];
  for (let index = 0; index < 12; index += 1) {
    const angle = index * 30;
    const distance = Math.round(specimen * 0.63);
    reticleTicks.push(h("div", {
      position: "absolute",
      left: specimenX + Math.round(specimen / 2) - 1,
      top: specimenY + Math.round(specimen / 2) - distance,
      width: 2,
      height: index % 3 === 0 ? 28 : 15,
      backgroundColor: accent,
      opacity: index % 3 === 0 ? 0.8 : 0.42,
      transform: `rotate(${angle}deg)`,
      transformOrigin: `1px ${distance}px`,
    }));
  }

  const specimenVisual = input.artwork
    ? h("div", {
      display: "flex",
      position: "absolute",
      left: specimenX,
      top: specimenY,
      width: specimen,
      height: specimen,
      overflow: "hidden",
      borderRadius: 26,
      border: `1px solid ${hexToRgba(accent, 0.64)}`,
      backgroundColor: primary,
    }, [
      artworkImage(input, { position: "absolute", left: 0, top: 0, width: specimen, height: specimen }),
      h("div", {
        position: "absolute",
        left: 0,
        top: 0,
        width: specimen,
        height: specimen,
        backgroundImage: `linear-gradient(180deg, rgba(2,10,18,0) 34%, ${hexToRgba(background, 0.78)} 100%)`,
      }),
    ])
    : h("div", {
      display: "flex",
      position: "absolute",
      left: specimenX,
      top: specimenY,
      width: specimen,
      height: specimen,
      borderRadius: 26,
      border: `1px solid ${hexToRgba(accent, 0.56)}`,
      backgroundImage: `linear-gradient(155deg, ${hexToRgba(primary, 0.92)} 0%, ${hexToRgba(secondary, 0.72)} 100%)`,
      overflow: "hidden",
    }, [
      h("div", {
        position: "absolute",
        left: Math.round(specimen * 0.18),
        top: Math.round(specimen * 0.18),
        width: Math.round(specimen * 0.64),
        height: Math.round(specimen * 0.64),
        borderRadius: specimen,
        border: `1px solid ${hexToRgba(accent, 0.44)}`,
      }),
      h("div", {
        position: "absolute",
        left: Math.round(specimen * 0.5),
        top: Math.round(specimen * 0.08),
        width: 1,
        height: Math.round(specimen * 0.84),
        backgroundColor: hexToRgba(accent, 0.34),
      }),
      h("div", {
        position: "absolute",
        left: Math.round(specimen * 0.08),
        top: Math.round(specimen * 0.5),
        width: Math.round(specimen * 0.84),
        height: 1,
        backgroundColor: hexToRgba(accent, 0.34),
      }),
    ]);

  const metaRow = (label: string, value: string, last = false) => h("div", {
    display: "flex",
    flexDirection: "row",
    justifyContent: "space-between",
    width: "100%",
    paddingTop: 8,
    paddingBottom: 8,
    borderBottom: last ? "0px solid rgba(255,255,255,0)" : `1px solid ${hexToRgba(accent, 0.16)}`,
  }, [
    h("div", { display: "flex", fontSize: Math.round(width * 0.014), letterSpacing: 2.2, color: accent }, label),
    h("div", { display: "flex", fontSize: Math.round(width * 0.014), letterSpacing: 1.3, color: DVNT.text }, value),
  ]);

  return h("div", rootStyle(width, height), [
    ...ambientLayers(width, height, primary, secondary),
    ...rings,
    ...reticleTicks,
    specimenVisual,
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
        eyebrow(`Field notes · ${input.kicker}`, width, accent),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.015),
          letterSpacing: 2.2,
          color: DVNT.textFaint,
        }, input.dateLabel.toUpperCase()),
      ]),
      h("div", { display: "flex", flexDirection: "column", width: Math.round(width * 0.48), marginTop: story ? 76 : 54 }, [
        h("div", {
          display: "flex",
          fontFamily: "SpaceGrotesk",
          fontWeight: 700,
          fontSize: Math.round(width * (story ? 0.068 : 0.061)),
          lineHeight: 1.04,
          letterSpacing: 1.4,
          color: DVNT.text,
          textTransform: "uppercase",
        }, truncateToFit(input.headline, 78)),
        h("div", { display: "flex", marginTop: 26 }, brandRule(Math.round(width * 0.2), 3)),
        h("div", {
          display: "flex",
          marginTop: 24,
          fontSize: Math.round(width * 0.024),
          lineHeight: 1.52,
          color: hexToRgba(accent, 0.84),
          maxWidth: Math.round(width * 0.42),
        }, truncateToFit(input.summary, story ? 220 : 145)),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        width: Math.round(width * 0.58),
        marginTop: "auto",
        ...glassStyle(20),
        padding: Math.round(width * 0.03),
      }, [
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }, [
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.015),
            letterSpacing: 3.2,
            color: DVNT.text,
          }, "EVIDENCE LABEL"),
          h("div", {
            display: "flex",
            fontSize: Math.round(width * 0.013),
            letterSpacing: 2,
            color: accent,
            backgroundColor: primary,
            border: `1px solid ${secondary}`,
            borderRadius: 8,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 5,
            paddingBottom: 5,
          }, "DOCUMENTED"),
        ]),
        metaRow("SERIES", input.kicker.toUpperCase().slice(0, 28)),
        metaRow("FILED", input.dateLabel.toUpperCase()),
        metaRow("DESK", input.account.displayName.toUpperCase(), true),
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 14 }, [
          editorialMeta(input, width, accent),
          artworkCredit(input, width) ?? h("div", { display: "flex", width: 8, height: 8, borderRadius: 8, backgroundColor: accent }),
        ]),
      ]),
    ]),
  ]);
}
