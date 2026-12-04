import type { AccountHandle } from "@dvnt/editorial/accounts";
import type { EditorialTemplateInput, SatoriNode, TemplateRenderer } from "./types.ts";
import { renderCosmicCard } from "./cosmic.ts";
import { renderWireCard } from "./wire.ts";
import { renderLegacyCard } from "./legacy.ts";
import { renderUnseenCard } from "./unseen.ts";
import { renderMultiverseCard } from "./multiverse.ts";
import { renderCultureCard } from "./culture.ts";
import { renderEscapesCard } from "./escapes.ts";
import { renderAfterDarkCard } from "./afterdark.ts";

export const templateRenderers: Readonly<Record<AccountHandle, TemplateRenderer>> = {
  "@dvntcosmic": renderCosmicCard,
  "@dvntwire": renderWireCard,
  "@dvntlegacy": renderLegacyCard,
  "@dvntunseen": renderUnseenCard,
  "@dvntmultiverse": renderMultiverseCard,
  "@dvntculture": renderCultureCard,
  "@dvntescapes": renderEscapesCard,
  "@dvntafterdark": renderAfterDarkCard,
};

export function renderTemplateForAccount(input: EditorialTemplateInput): SatoriNode {
  const renderer = templateRenderers[input.account.handle];
  if (!renderer) throw new Error(`No editorial template registered for ${input.account.handle}`);
  return renderer(input);
}

export { FORMAT_DIMENSIONS } from "./types.ts";
export type { EditorialHoroscopeDetails, EditorialTemplateInput, SatoriNode, TemplateFormat, TemplateRenderer } from "./types.ts";
