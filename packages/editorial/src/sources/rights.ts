import type { Attribution, Licence, RightsDecision } from "./types.ts";

export const licences = {
  cc0: {
    name: "CC0 1.0",
    url: "https://creativecommons.org/publicdomain/zero/1.0/",
    shareAlike: false,
    commercialUse: true,
    requiresAttribution: false,
    publicDomain: true,
  },
  ccBy4: {
    name: "CC BY 4.0",
    url: "https://creativecommons.org/licenses/by/4.0/",
    shareAlike: false,
    commercialUse: true,
    requiresAttribution: true,
    publicDomain: false,
  },
  ccBySa4: {
    name: "CC BY-SA 4.0",
    url: "https://creativecommons.org/licenses/by-sa/4.0/",
    shareAlike: true,
    commercialUse: true,
    requiresAttribution: true,
    publicDomain: false,
  },
  publicDomain: {
    name: "Public domain",
    shareAlike: false,
    commercialUse: true,
    requiresAttribution: false,
    publicDomain: true,
  },
  government: {
    name: "Government primary source",
    shareAlike: false,
    commercialUse: true,
    requiresAttribution: true,
    publicDomain: false,
  },
  discoveryOnly: {
    name: "Discovery use only",
    shareAlike: false,
    commercialUse: false,
    requiresAttribution: true,
    publicDomain: false,
  },
} as const satisfies Record<string, Licence>;

export function customLicence(input: {
  name: string;
  url?: string;
  commercialUse: boolean;
  requiresAttribution?: boolean;
  shareAlike?: boolean;
  publicDomain?: boolean;
}): Licence {
  return {
    name: input.name,
    url: input.url,
    commercialUse: input.commercialUse,
    requiresAttribution: input.requiresAttribution ?? true,
    shareAlike: input.shareAlike ?? false,
    publicDomain: input.publicDomain ?? false,
  };
}

export function sanitizeUntrustedText(value: unknown, maxLength = 5000): string {
  const text = typeof value === "string" ? value : "";
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[\u2028\u2029]/g, "\n")
    .trim()
    .slice(0, maxLength);
}

function decodeEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: "\"",
    apos: "'",
    nbsp: " ",
  };
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body[0] === "#") {
      const hex = body[1]?.toLowerCase() === "x";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
    }
    return named[body] ?? entity;
  });
}

export function sanitizeHtmlToText(value: unknown, maxLength = 5000): string {
  const raw = typeof value === "string" ? value : "";
  const withoutDangerousBlocks = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi, " ");
  const withoutTags = withoutDangerousBlocks.replace(/<[^>]*>/g, " ");
  return sanitizeUntrustedText(decodeEntities(withoutTags).replace(/\s+/g, " "), maxLength);
}

export function makeAttribution(input: {
  text: string;
  sourceName: string;
  sourceUrl: string;
  author?: string;
  licence?: Licence;
}): Attribution {
  return {
    text: sanitizeUntrustedText(input.text, 1000),
    sourceName: input.sourceName,
    sourceUrl: input.sourceUrl,
    author: input.author === undefined ? undefined : sanitizeUntrustedText(input.author, 300),
    licence: input.licence,
  };
}

function decision(allowed: boolean, reasons: string[], missing: string[] = [], licence?: Licence, attribution?: Attribution): RightsDecision {
  return { allowed, reasons, missing, licence, attribution };
}

export function requireLicenceAndAttribution(input: {
  licence?: Licence | undefined;
  attribution?: Attribution | undefined;
  requireAuthor?: boolean;
}): RightsDecision {
  const missing: string[] = [];
  if (!input.licence?.name) missing.push("licence");
  if (!input.attribution?.text) missing.push("attribution");
  if (!input.attribution?.sourceUrl) missing.push("source");
  if (input.requireAuthor && !input.attribution?.author) missing.push("author");
  return decision(
    missing.length === 0,
    missing.length === 0 ? ["licence-and-attribution-present"] : ["required-rights-metadata-missing"],
    missing,
    input.licence,
    input.attribution,
  );
}

export function enforceNasaApod(input: {
  copyright?: string | undefined;
  mediaType?: string | undefined;
  title: string;
  sourceUrl: string;
}): RightsDecision {
  const reasons: string[] = [];
  if (input.copyright && input.copyright.trim().length > 0) reasons.push("apod-copyright-field-present");
  if (input.mediaType && input.mediaType !== "image") reasons.push("apod-media-not-image");
  const licence = customLicence({
    name: "NASA media use guidelines, asset-specific",
    url: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
    commercialUse: true,
    requiresAttribution: true,
  });
  const attribution = makeAttribution({
    text: `${input.title}. Credit: NASA${input.copyright ? ` and ${sanitizeUntrustedText(input.copyright, 200)}` : ""}`,
    sourceName: "NASA APOD",
    sourceUrl: input.sourceUrl,
    author: input.copyright,
    licence,
  });
  if (reasons.length > 0) return decision(false, reasons, ["asset-specific-clearance"], licence, attribution);
  return decision(true, ["no-copyright-field-present"], [], licence, attribution);
}

export function enforceSmithsonianCc0(usageAccess: unknown): RightsDecision {
  const access = typeof usageAccess === "string" ? usageAccess.trim().toUpperCase() : "";
  if (access !== "CC0") {
    return decision(false, ["smithsonian-usage-access-not-cc0"], ["cc0-usage-access"], licences.cc0);
  }
  return decision(true, ["smithsonian-cc0"], [], licences.cc0);
}

export function enforceMuseumRights(input: {
  museum: string;
  isPublicDomain?: boolean | undefined;
  licenceName?: string | undefined;
  sourceUrl: string;
  attributionText: string;
}): RightsDecision {
  const normalized = input.licenceName?.trim().toLowerCase() ?? "";
  const licence = normalized.includes("cc0") || input.isPublicDomain === true ? licences.cc0 : undefined;
  const attribution = makeAttribution({
    text: input.attributionText,
    sourceName: input.museum,
    sourceUrl: input.sourceUrl,
    licence,
  });
  if (!licence) {
    return decision(false, [`${input.museum}-rights-not-public-domain-or-cc0`], ["public-domain-or-cc0"], undefined, attribution);
  }
  return requireLicenceAndAttribution({ licence, attribution });
}

export function extractCommonsLicence(metadata: {
  LicenseShortName?: string;
  UsageTerms?: string;
  Artist?: string;
  ImageDescription?: string;
  LicenseUrl?: string;
  attribution?: string;
}, sourceUrl: string): RightsDecision {
  const licenceName = sanitizeUntrustedText(metadata.LicenseShortName ?? metadata.UsageTerms ?? "", 200);
  const author = sanitizeHtmlToText(metadata.Artist ?? "", 300);
  const licenceUrl = typeof metadata.LicenseUrl === "string" ? metadata.LicenseUrl : undefined;
  if (!licenceName || !author || !sourceUrl) {
    return decision(false, ["commons-required-licence-author-or-source-missing"], [
      ...(licenceName ? [] : ["licence"]),
      ...(author ? [] : ["author"]),
      ...(sourceUrl ? [] : ["source"]),
    ]);
  }
  const lower = licenceName.toLowerCase();
  const nonCommercial = lower.includes("-nc") || lower.includes("noncommercial") || lower.includes("non-commercial");
  const licence = lower === "cc0" || lower.includes("public domain")
    ? licences.cc0
    : nonCommercial
      ? customLicence({ name: licenceName, url: licenceUrl, commercialUse: false })
      : lower.includes("cc by-sa")
        ? customLicence({ name: licenceName, url: licenceUrl, commercialUse: true, shareAlike: true })
        : lower.includes("cc by")
          ? customLicence({ name: licenceName, url: licenceUrl, commercialUse: true })
          : customLicence({ name: licenceName, url: licenceUrl, commercialUse: false });
  const attribution = makeAttribution({
    text: `${author}, ${licenceName}, via Wikimedia Commons`,
    sourceName: "Wikimedia Commons",
    sourceUrl,
    author,
    licence,
  });
  if (!licence.commercialUse) {
    return decision(false, ["commons-licence-not-clearly-commercial"], ["commercial-licence"], licence, attribution);
  }
  return decision(true, ["commons-licence-author-source-present"], [], licence, attribution);
}

export function enforceRssRights(input: {
  publisher: string;
  link: string;
  summary: string;
  body?: string | undefined;
}): RightsDecision {
  if (input.body !== undefined && input.body.length > 0) {
    return decision(false, ["publisher-rss-body-republication-not-allowed"], ["republication-rights"], licences.discoveryOnly);
  }
  const attribution = makeAttribution({
    text: `${input.publisher}: headline, link and short original summary`,
    sourceName: input.publisher,
    sourceUrl: input.link,
    licence: licences.discoveryOnly,
  });
  return decision(true, ["rss-link-and-summary-only"], [], licences.discoveryOnly, attribution);
}

export function enforceLocRights(rightsStatement: unknown): RightsDecision {
  const rights = sanitizeUntrustedText(rightsStatement, 1000);
  if (!rights) {
    return decision(false, ["loc-rights-statement-missing"], ["rights-statement"]);
  }
  const normalized = rights.toLowerCase();
  const restrictive = normalized.includes("rights advisory") || normalized.includes("restricted") || normalized.includes("permission required");
  if (restrictive) {
    return decision(false, ["loc-rights-statement-not-clear"], ["clear-rights-statement"]);
  }
  return decision(true, ["loc-rights-statement-present"]);
}

export function commercialLicenceAllowed(licenceName: string): boolean {
  const normalized = licenceName.toLowerCase();
  if (normalized.includes("noncommercial") || normalized.includes("non-commercial") || normalized.includes("cc by-nc")) return false;
  return normalized.includes("cc0")
    || normalized.includes("public domain")
    || normalized.includes("cc by")
    || normalized.includes("cc-by")
    || normalized.includes("pexels");
}

export function injectionTextIsInert(value: string): boolean {
  return typeof value === "string" && !value.includes("\u0000");
}
