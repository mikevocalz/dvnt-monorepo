import satori from "satori";
import type { SatoriFontConfig } from "./fonts.ts";
import type { EditorialTemplateInput, SatoriNode, TemplateFormat } from "../../components/editorial/templates/index.ts";
import { FORMAT_DIMENSIONS, renderTemplateForAccount } from "../../components/editorial/templates/index.ts";

export interface RenderedCard {
  format: TemplateFormat;
  width: number;
  height: number;
  svg: string;
}

export async function renderTemplateSvg(
  node: SatoriNode,
  width: number,
  height: number,
  fonts: readonly SatoriFontConfig[],
): Promise<string> {
  return satori(node as never, {
    width,
    height,
    fonts: fonts as never,
  });
}

// Renders one card per format. Fully deterministic for a given input because
// templates derive every position and ornament from input strings only.
export async function renderEditorialCards(
  input: Omit<EditorialTemplateInput, "format">,
  fonts: readonly SatoriFontConfig[],
  formats: readonly TemplateFormat[] = ["feed", "story"],
): Promise<readonly RenderedCard[]> {
  const cards: RenderedCard[] = [];
  for (const format of formats) {
    const dimensions = FORMAT_DIMENSIONS[format];
    const node = renderTemplateForAccount({ ...input, format });
    const svg = await renderTemplateSvg(node, dimensions.width, dimensions.height, fonts);
    cards.push({ format, width: dimensions.width, height: dimensions.height, svg });
  }
  return cards;
}

export async function svgToWebp(svg: string): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp(Buffer.from(svg, "utf8"))
    .webp({ quality: 88 })
    .toBuffer();
}
