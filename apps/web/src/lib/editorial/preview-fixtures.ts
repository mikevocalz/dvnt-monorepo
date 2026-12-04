import { editorialAccounts, type AccountHandle } from "@dvnt/editorial/accounts";
import { cosmicSignSpecs, type ZodiacSign } from "./cosmic-signs.ts";
import type { EditorialTemplateInput } from "../../components/editorial/templates/index.ts";

export type EditorialPreviewCopy = Omit<EditorialTemplateInput, "account" | "format">;

export const editorialPreviewCopy: Readonly<Record<AccountHandle, EditorialPreviewCopy>> = {
  "@dvntcosmic": {
    headline: "The moon reads the room first",
    summary: "The sky is flirting with restraint tonight. Keep the plan small, keep the circle honest, and let the pause answer before you do.",
    caption: "A little cosmic side-eye for the after-hours crowd. Astrology for entertainment. AI-assisted editorial.",
    kicker: "Moon Tonight",
    dateLabel: "2026-12-01",
    altText: "A violet celestial editorial card with a gold crescent, stars, and the headline The moon reads the room first.",
  },
  "@dvntwire": {
    headline: "What is confirmed before what is loud",
    summary: "A Wire brief leads with verified facts, names its sources, and leaves interpretation until the record is clear.",
    caption: "Newsroom format preview. AI-assisted editorial.",
    kicker: "Wire Brief",
    dateLabel: "2026-12-01",
    altText: "A light newsroom editorial card with a red rule, condensed headline, and source-focused layout.",
  },
  "@dvntlegacy": {
    headline: "Memory is evidence",
    summary: "Before us, Black queer people built rooms where style, safety and courage could exist in public. The record is fragmentary because the archive was never neutral.",
    caption: "Before us. AI-assisted editorial.",
    kicker: "Before Us",
    dateLabel: "2026-12-01",
    altText: "A sepia archival editorial card with a framed composition and the headline Memory is evidence.",
  },
  "@dvntunseen": {
    headline: "Look closer below the midnight zone",
    summary: "Below the reach of sunlight, bioluminescent animals turn darkness into signal. Documented science ends here; the deeper census is still incomplete.",
    caption: "The Deep File. AI-assisted editorial.",
    kicker: "The Deep File",
    dateLabel: "2026-12-01",
    altText: "A deep blue documentary editorial card with an evidence label and a dark oceanic field.",
  },
  "@dvntmultiverse": {
    headline: "Respect the classics, then argue about canon",
    summary: "Retro Cart looks at the design choices that made older games endure: tight loops, readable art and music that knows exactly when to enter.",
    caption: "Opinion, clearly marked. Canon check. AI-assisted editorial.",
    kicker: "Retro Cart",
    dateLabel: "2026-12-01",
    altText: "A blue and orange retro gaming editorial card with comic-panel energy and the headline Respect the classics, then argue about canon.",
  },
  "@dvntculture": {
    headline: "The chorus knows when to enter",
    summary: "A release can live or die on restraint. The best pop records know when the hook should arrive, when the bass should move, and when silence is doing the work.",
    caption: "Cultural receipt. AI-assisted editorial.",
    kicker: "Cultural Receipt",
    dateLabel: "2026-12-01",
    altText: "A hot pink and black magazine-style editorial card with large cover typography and a music headline.",
  },
  "@dvntescapes": {
    headline: "The line is the luxury",
    summary: "Arrival Notes looks at architecture through proportion, shadow and the movement of a body through space. Good design does not need to announce itself.",
    caption: "Design editorial, not a booking offer. AI-assisted editorial.",
    kicker: "Arrival Notes",
    dateLabel: "2026-12-01",
    altText: "A minimal luxury editorial card with a thin border, large negative space, and architectural typography.",
  },
  "@dvntafterdark": {
    headline: "Shadow carries the form",
    summary: "In the gallery quiet, a figure can become line, weight and interval before it becomes narrative. The eye learns the body by what the light refuses to show.",
    caption: "Gallery quiet. AI-assisted editorial.",
    kicker: "Gallery Quiet",
    dateLabel: "2026-12-01",
    altText: "A black gallery editorial card with warm light, centered serif type, and a museum label at the foot.",
  },
};

export const editorialTemplatePreviewInputs = editorialAccounts.map((account) => ({
  ...editorialPreviewCopy[account.handle],
  account,
}));

export function editorialPreviewInputForHandle(handle: AccountHandle) {
  const input = editorialTemplatePreviewInputs.find((candidate) => candidate.account.handle === handle);
  if (!input) throw new Error(`No editorial preview fixture for ${handle}`);
  return input;
}

export const cosmicSignPreviewInputs = cosmicSignSpecs.map((spec) => ({
  headline: spec.headline,
  summary: spec.reading,
  caption: `${spec.label} daily reading. Astrology for entertainment. AI-assisted editorial.`,
  kicker: `${spec.label} ${spec.glyph} · Daily reading`,
  dateLabel: "2026-12-01",
  altText: `${spec.label} horoscope editorial card with abstract ${spec.element} celestial artwork. Astrology for entertainment.`,
  sign: spec.sign,
  horoscope: {
    signLabel: spec.label,
    glyph: spec.glyph,
    element: spec.element,
    modality: spec.modality,
    energy: spec.energy,
    luckyColour: spec.luckyColour,
    luckyNumber: spec.luckyNumber,
    compatibleSign: spec.compatibleSign,
    visualAccent: spec.visualAccent,
    visualSecondary: spec.visualSecondary,
  },
  account: editorialAccounts.find((account) => account.handle === "@dvntcosmic")!,
}));

export function cosmicSignPreviewInputFor(sign: ZodiacSign) {
  const input = cosmicSignPreviewInputs.find((candidate) => candidate.sign === sign);
  if (!input) throw new Error(`No cosmic sign preview fixture for ${sign}`);
  return input;
}
