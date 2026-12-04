import "server-only";

import { accountHandles, type AccountHandle } from "@dvnt/editorial/accounts";
import type { EditorialTemplateInput, TemplateFormat } from "../../components/editorial/templates/index.ts";
import type { ZodiacSign } from "./cosmic-signs.ts";
import { FORMAT_DIMENSIONS, renderTemplateForAccount } from "../../components/editorial/templates/index.ts";
import { loadEditorialFontsCached } from "./fonts.ts";
import { renderTemplateSvg, svgToWebp } from "./render.ts";

export type EditorialPreviewInput = Omit<EditorialTemplateInput, "format">;

export function normalizeEditorialPreviewHandle(rawHandle: string): AccountHandle | null {
  let decoded = rawHandle;
  try {
    decoded = decodeURIComponent(rawHandle);
  } catch {
    decoded = rawHandle;
  }
  const withPrefix = decoded.startsWith("@") ? decoded : `@${decoded}`;
  return accountHandles.includes(withPrefix as AccountHandle) ? withPrefix as AccountHandle : null;
}

export function isEditorialPreviewFormat(value: string): value is TemplateFormat {
  return value === "feed" || value === "story";
}

const EDITORIAL_TEMPLATE_PREVIEW_VERSION = "2026-12-01-sign-visuals-v2";

export function editorialTemplatePreviewImagePath(handle: AccountHandle, format: TemplateFormat, sign?: ZodiacSign, artwork = false): string {
  const params = new URLSearchParams();
  params.set("v", EDITORIAL_TEMPLATE_PREVIEW_VERSION);
  if (sign) params.set("sign", sign);
  if (artwork) params.set("artwork", "openai");
  const suffix = params.size ? `?${params.toString()}` : "";
  return `/ai-studio/templates/preview/${encodeURIComponent(handle)}/${format}${suffix}`;
}

async function renderOneFormat(
  input: EditorialPreviewInput,
  format: TemplateFormat,
  fonts: Awaited<ReturnType<typeof loadEditorialFontsCached>>,
): Promise<Buffer> {
  const dimensions = FORMAT_DIMENSIONS[format];
  const node = renderTemplateForAccount({ ...input, format });
  const svg = await renderTemplateSvg(node, dimensions.width, dimensions.height, fonts);
  return svgToWebp(svg);
}

// This is deliberately memory-only. It never writes generated preview media to
// storage, editorial_media_assets, posts, or any editorial job table.
export async function renderEditorialTemplatePreviewImage(
  input: EditorialPreviewInput,
  format: TemplateFormat,
): Promise<Buffer> {
  const fonts = await loadEditorialFontsCached();
  return renderOneFormat(input, format, fonts);
}
