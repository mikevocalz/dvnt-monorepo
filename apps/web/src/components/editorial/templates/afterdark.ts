import type { EditorialTemplateInput, SatoriNode, SatoriChild } from "./types.ts";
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
  hashToUnitInterval,
  hexToRgba,
  rootStyle,
  truncateToFit,
} from "./types.ts";

// DVNT After Dark: a single gallery light, framed form and museum label.
export function renderAfterDarkCard(input: EditorialTemplateInput): SatoriNode {
  const { width, height } = FORMAT_DIMENSIONS[input.format];
  const c = input.account.visualTokens.colours;
  const primary = c.primary ?? "#111111";
  const secondary = c.secondary ?? "#C8B79D";
  const accent = c.accent ?? "#F0E9DE";
  const background = c.background ?? "#030303";
  const pad = Math.round(width * 0.062);
  const story = input.format === "story";
  const seed = `${input.dateLabel}|${input.headline}`;
  const lightX = 0.38 + hashToUnitInterval(seed, "light-x") * 0.24;
  const artWidth = Math.round(width * 0.56);
  const artHeight = Math.round(height * (story ? 0.45 : 0.34));
  const artX = Math.round(width / 2 - artWidth / 2);
  const artY = Math.round(height * (story ? 0.31 : 0.3));

  const lightDiscs: SatoriChild[] = [];
  for (let ring = 5; ring >= 1; ring -= 1) {
    const size = Math.round(width * 0.18 * ring);
    lightDiscs.push(h("div", {
      position: "absolute",
      left: Math.round(width * lightX - size / 2),
      top: Math.round(height * 0.12 - size * 0.18),
      width: size,
      height: size,
      borderRadius: size,
      backgroundColor: secondary,
      opacity: 0.025 + (5 - ring) * 0.012,
    }));
  }

  const frame = h("div", {
    display: "flex",
    position: "absolute",
    left: artX,
    top: artY,
    width: artWidth,
    height: artHeight,
    boxSizing: "border-box",
    padding: 12,
    borderRadius: 20,
    backgroundColor: hexToRgba(primary, 0.92),
    border: `1px solid ${hexToRgba(secondary, 0.5)}`,
    boxShadow: "0 30px 90px rgba(0,0,0,0.58)",
  }, [
    h("div", {
      display: "flex",
      position: "relative",
      overflow: "hidden",
      flexGrow: 1,
      borderRadius: 14,
      backgroundColor: background,
      border: `1px solid ${hexToRgba(accent, 0.16)}`,
    }, input.artwork
      ? [
        artworkImage(input, { position: "absolute", left: 0, top: 0, width: "100%", height: "100%" }),
        h("div", {
          position: "absolute",
          left: 0,
          top: 0,
          width: "100%",
          height: "100%",
          backgroundImage: `linear-gradient(180deg, rgba(3,3,3,0) 46%, ${hexToRgba(background, 0.72)} 100%)`,
        }),
      ]
      : [
        h("div", {
          position: "absolute",
          left: "18%",
          top: "18%",
          width: "64%",
          height: "64%",
          borderRadius: width,
          border: `1px solid ${hexToRgba(secondary, 0.42)}`,
        }),
        h("div", {
          position: "absolute",
          left: "34%",
          top: "12%",
          width: "26%",
          height: "72%",
          borderRadius: width,
          backgroundColor: hexToRgba(secondary, 0.13),
          transform: "rotate(8deg)",
        }),
        h("div", {
          position: "absolute",
          left: "22%",
          bottom: "15%",
          width: "56%",
          height: 1,
          backgroundColor: hexToRgba(accent, 0.32),
        }),
      ]),
  ]);

  const labelRow = (label: string, value: string) => h("div", {
    display: "flex",
    flexDirection: "row",
    width: "100%",
    paddingTop: 5,
    paddingBottom: 5,
  }, [
    h("div", { display: "flex", width: Math.round(width * 0.13), fontSize: Math.round(width * 0.012), letterSpacing: 2, color: secondary }, label),
    h("div", { display: "flex", fontSize: Math.round(width * 0.012), letterSpacing: 1.2, color: accent }, value),
  ]);

  return h("div", rootStyle(width, height), [
    ...ambientLayers(width, height, background, primary),
    h("div", {
      position: "absolute",
      left: 0,
      top: 0,
      width,
      height,
      backgroundImage: `radial-gradient(circle at ${Math.round(lightX * 100)}% 8%, ${hexToRgba(secondary, 0.2)} 0%, rgba(200,183,157,0) 42%)`,
    }),
    ...lightDiscs,
    frame,
    h("div", {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      width,
      height,
      boxSizing: "border-box",
      padding: pad,
      position: "relative",
    }, [
      h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", width: "100%", alignItems: "center" }, [
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.014),
          letterSpacing: 4,
          color: secondary,
          textTransform: "uppercase",
        }, input.kicker.toUpperCase()),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.013),
          letterSpacing: 2.4,
          color: DVNT.textFaint,
        }, input.dateLabel.toUpperCase()),
      ]),
      h("div", { display: "flex", flexDirection: "column", alignItems: "center", marginTop: story ? 64 : 42 }, [
        h("div", {
          display: "flex",
          fontFamily: "RepublicaMinor",
          fontSize: Math.round(width * (story ? 0.055 : 0.049)),
          lineHeight: 1.22,
          color: accent,
          textAlign: "center",
          maxWidth: Math.round(width * 0.78),
        }, truncateToFit(input.headline, 88)),
        h("div", { display: "flex", marginTop: 24 }, brandRule(Math.round(width * 0.15), 2, 0.82)),
      ]),
      h("div", {
        display: "flex",
        flexDirection: "column",
        width: Math.round(width * 0.62),
        marginTop: "auto",
        ...glassStyle(18),
        padding: Math.round(width * 0.027),
      }, [
        h("div", {
          display: "flex",
          fontFamily: "RedHat",
          fontWeight: 700,
          fontSize: Math.round(width * 0.017),
          color: accent,
          marginBottom: 10,
        }, truncateToFit(input.headline, 52)),
        h("div", {
          display: "flex",
          fontSize: Math.round(width * 0.02),
          lineHeight: 1.48,
          color: hexToRgba(secondary, 0.82),
          marginBottom: 14,
        }, truncateToFit(input.summary, story ? 190 : 125)),
        labelRow("SERIES", input.kicker.toUpperCase().slice(0, 30)),
        labelRow("DATE", input.dateLabel.toUpperCase()),
        labelRow("ROOM", input.account.displayName.toUpperCase()),
        h("div", { display: "flex", flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 10 }, [
          editorialMeta(input, width, secondary),
          artworkCredit(input, width) ?? h("div", { display: "flex", width: 7, height: 7, borderRadius: 7, backgroundColor: secondary }),
        ]),
      ]),
    ]),
  ]);
}
