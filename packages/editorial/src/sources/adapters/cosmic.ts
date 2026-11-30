import * as Astronomy from "astronomy-engine";
import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { customLicence, licences, sanitizeUntrustedText } from "../rights.ts";
import {
  AdapterValidationError,
  zodiacSigns,
  type AdapterFetchContext,
  type AdapterResult,
  type AdapterRuntime,
  type SanitizedItem,
  type ZodiacSign,
} from "../types.ts";
import { RegistryAdapter } from "./base.ts";

const cosmyHoroscopeSchema = z.object({
  sign: z.string().min(1),
  content: z.string().min(1),
  closing: z.string().optional(),
});

const cosmyDailySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  generated_at: z.string().min(1),
  period: z.literal("daily"),
  horoscopes: z.record(z.string(), cosmyHoroscopeSchema),
});

export type CosmyDaily = z.infer<typeof cosmyDailySchema>;

const cosmyLicence = customLicence({
  name: "CosmyDay free commercial use with visible link",
  url: "https://cosmyday.com/api-docs",
  commercialUse: true,
  requiresAttribution: true,
});

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

export class CosmyDayAdapter extends RegistryAdapter<{ editorialDate?: string } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("cosmyday"), runtime);
  }

  async fetchItems(query?: { editorialDate?: string }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const operationQuery = { endpoint: "daily", editorialDate: query?.editorialDate ?? context?.editorialDate ?? null };
    try {
      const { data, response } = await this.http.requestJson<unknown>("https://api.cosmyday.com/content/daily");
      const parsed = this.validate(cosmyDailySchema, data, "daily");
      const normalized = new Map<string, z.infer<typeof cosmyHoroscopeSchema>>();
      for (const [key, value] of Object.entries(parsed.horoscopes)) {
        normalized.set(key.toLowerCase(), value);
        normalized.set(value.sign.toLowerCase(), value);
      }
      const missing = zodiacSigns.filter((sign) => !normalized.has(sign));
      if (missing.length > 0) {
        throw new AdapterValidationError(this.definition.id, "CosmyDay daily response does not contain all twelve signs", { missing });
      }
      const cache = this.cacheFor({ operation: "daily", query: operationQuery, rawBody: response.bodyText, context });
      const items = zodiacSigns.map((sign) => {
        const horoscope = normalized.get(sign);
        if (!horoscope) throw new AdapterValidationError(this.definition.id, `CosmyDay missing ${sign}`, { sign });
        return this.item({
          id: `cosmyday-daily-${parsed.date}-${sign}`,
          sourceUrl: "https://cosmyday.com/",
          title: `${horoscope.sign} daily horoscope for ${parsed.date}`,
          summary: horoscope.content,
          body: horoscope.closing,
          publishedAt: parsed.generated_at,
          licence: cosmyLicence,
          attribution: this.attribution("CosmyDay data with a visible link to cosmyday.com", "https://cosmyday.com/", undefined, cosmyLicence),
          reuseAllowed: true,
          cache,
          usageConstraints: [
            "rewrite-in-dvnt-voice-before-publication",
            "visible-cosmyday-link-required",
            "untrusted-generated-text",
          ],
        });
      });
      return this.result({ items, cache });
    } catch (error) {
      const fallback = new AstronomyEngineAdapter(this.runtime);
      const fallbackResult = await fallback.fetchItems({ date: context?.now ?? query?.editorialDate }, context);
      return this.result({
        items: fallbackResult.items,
        cache: fallbackResult.cache,
        skipped: [{ id: "cosmyday-daily", reason: error instanceof Error ? error.message : "unknown failure" }],
        fallback: { used: true, name: this.definition.fallback.name, reason: "cosmyday-unavailable-or-invalid" },
      });
    }
  }
}


const freeHoroscopeSchema = z.object({
  data: z.object({
    date: z.string().min(1),
    period: z.enum(["daily", "weekly", "monthly"]),
    sign: z.string().min(1),
    horoscope: z.string().min(1),
  }),
});

export class FreeHoroscopeApiAdapter extends RegistryAdapter<{ sign: ZodiacSign; period?: "daily" | "weekly" | "monthly" }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("free-horoscope-api"), runtime);
  }

  async fetchItems(query: { sign: ZodiacSign; period?: "daily" | "weekly" | "monthly" }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const period = query.period ?? "daily";
    const params = new URLSearchParams({ sign: query.sign });
    const url = `https://freehoroscopeapi.com/api/v1/get-horoscope/${period}?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(freeHoroscopeSchema, data, "horoscope");
    if (parsed.data.sign.toLowerCase() !== query.sign || parsed.data.period !== period) {
      throw new AdapterValidationError(this.definition.id, "Free Horoscope API response sign or period mismatch", {
        requested: { sign: query.sign, period },
        received: { sign: parsed.data.sign, period: parsed.data.period },
      });
    }
    const cache = this.cacheFor({ operation: `horoscope-${period}`, query, rawBody: response.bodyText, context });
    const licence = customLicence({
      name: "Free Horoscope API secondary use with unclear upstream text ownership",
      url: "https://www.freehoroscopeapi.com/terms",
      commercialUse: false,
      requiresAttribution: true,
    });
    const item = this.item({
      id: `free-horoscope-${period}-${parsed.data.date}-${query.sign}`,
      sourceUrl: "https://www.freehoroscopeapi.com/",
      title: `${parsed.data.sign} ${period} horoscope lead`,
      summary: parsed.data.horoscope,
      publishedAt: parsed.data.date,
      licence,
      attribution: this.attribution("Powered by FreeHoroscopeAPI", "https://www.freehoroscopeapi.com/", undefined, licence),
      reuseAllowed: false,
      cache,
      usageConstraints: ["secondary-only", "upstream-text-ownership-unclear", "never-verbatim-publication", "powered-by-link-required"],
    });
    return this.result({ items: [item], cache });
  }
}

export interface SkyFacts {
  date: string;
  moonPhaseAngle: number;
  moonPhaseName: string;
  moonSign: ZodiacSign;
  sunSign: ZodiacSign;
  retrogrades: Record<"mercury" | "venus" | "mars" | "jupiter" | "saturn" | "uranus" | "neptune" | "pluto", boolean>;
  ingresses: { body: "sun" | "moon"; from: ZodiacSign; to: ZodiacSign; approximateTime: string }[];
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

function signedLongitudeDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

export function zodiacSignFromLongitude(longitude: number): ZodiacSign {
  const index = Math.floor(normalizeDegrees(longitude) / 30) % 12;
  const sign = zodiacSigns[index];
  if (!sign) throw new Error(`Invalid zodiac index ${index}`);
  return sign;
}

export function moonPhaseName(angle: number): string {
  const normalized = normalizeDegrees(angle);
  if (normalized < 22.5 || normalized >= 337.5) return "new";
  if (normalized < 67.5) return "waxing-crescent";
  if (normalized < 112.5) return "first-quarter";
  if (normalized < 157.5) return "waxing-gibbous";
  if (normalized < 202.5) return "full";
  if (normalized < 247.5) return "waning-gibbous";
  if (normalized < 292.5) return "last-quarter";
  return "waning-crescent";
}

function geocentricEclipticLongitude(body: Astronomy.Body, date: Date): number {
  if (body === Astronomy.Body.Moon) return Astronomy.EclipticGeoMoon(date).lon;
  if (body === Astronomy.Body.Sun) return normalizeDegrees(Astronomy.SunPosition(date).elon);
  return normalizeDegrees(Astronomy.Ecliptic(Astronomy.GeoVector(body, date, true)).elon);
}

function isRetrograde(body: Astronomy.Body, date: Date): boolean {
  const dayMs = 24 * 60 * 60 * 1000;
  const before = geocentricEclipticLongitude(body, new Date(date.getTime() - dayMs));
  const after = geocentricEclipticLongitude(body, new Date(date.getTime() + dayMs));
  return signedLongitudeDelta(before, after) < 0;
}

function detectIngress(body: Astronomy.Body, label: "sun" | "moon", start: Date): SkyFacts["ingresses"][number] | undefined {
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const startLongitude = geocentricEclipticLongitude(body, start);
  const endLongitude = geocentricEclipticLongitude(body, end);
  const startSign = zodiacSignFromLongitude(startLongitude);
  const endSign = zodiacSignFromLongitude(endLongitude);
  if (startSign === endSign) return undefined;
  const travel = signedLongitudeDelta(startLongitude, endLongitude);
  if (travel <= 0) return undefined;
  const boundary = (Math.floor(normalizeDegrees(startLongitude) / 30) + 1) * 30;
  const distance = signedLongitudeDelta(startLongitude, boundary);
  const fraction = Math.min(1, Math.max(0, distance / travel));
  return {
    body: label,
    from: startSign,
    to: endSign,
    approximateTime: new Date(start.getTime() + fraction * 24 * 60 * 60 * 1000).toISOString(),
  };
}

export class AstronomyEngineAdapter extends RegistryAdapter<{ date?: string } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("astronomy-engine"), runtime);
  }

  skyFacts(dateInput?: string | Date): SkyFacts {
    const date = dateInput instanceof Date ? dateInput : new Date(dateInput ?? Date.now());
    if (!Number.isFinite(date.getTime())) throw new AdapterValidationError(this.definition.id, "Invalid date for astronomy-engine", { dateInput });
    const moonLongitude = Astronomy.EclipticGeoMoon(date).lon;
    const sunLongitude = geocentricEclipticLongitude(Astronomy.Body.Sun, date);
    const moonPhaseAngle = Astronomy.MoonPhase(date);
    const ingresses = [
      detectIngress(Astronomy.Body.Sun, "sun", date),
      detectIngress(Astronomy.Body.Moon, "moon", date),
    ].filter((entry): entry is SkyFacts["ingresses"][number] => entry !== undefined);
    return {
      date: date.toISOString(),
      moonPhaseAngle,
      moonPhaseName: moonPhaseName(moonPhaseAngle),
      moonSign: zodiacSignFromLongitude(moonLongitude),
      sunSign: zodiacSignFromLongitude(sunLongitude),
      retrogrades: {
        mercury: isRetrograde(Astronomy.Body.Mercury, date),
        venus: isRetrograde(Astronomy.Body.Venus, date),
        mars: isRetrograde(Astronomy.Body.Mars, date),
        jupiter: isRetrograde(Astronomy.Body.Jupiter, date),
        saturn: isRetrograde(Astronomy.Body.Saturn, date),
        uranus: isRetrograde(Astronomy.Body.Uranus, date),
        neptune: isRetrograde(Astronomy.Body.Neptune, date),
        pluto: isRetrograde(Astronomy.Body.Pluto, date),
      },
      ingresses,
    };
  }

  async fetchItems(query?: { date?: string }, context?: AdapterFetchContext): Promise<AdapterResult> {
    const facts = this.skyFacts(query?.date ?? context?.now);
    const rawBody = JSON.stringify(facts);
    const cache = this.cacheFor({ operation: "sky-facts", query: { date: facts.date.slice(0, 10) }, rawBody, context });
    const retrogradeText = Object.entries(facts.retrogrades)
      .filter(([, value]) => value)
      .map(([name]) => name)
      .join(", ") || "none";
    const summary = `Local computed sky facts: Moon ${facts.moonSign}, ${facts.moonPhaseName}, Sun ${facts.sunSign}, retrograde bodies: ${retrogradeText}.`;
    const item: SanitizedItem = this.item({
      id: `astronomy-engine-${facts.date.slice(0, 10)}`,
      sourceUrl: "https://github.com/cosinekitty/astronomy",
      title: `Computed sky facts for ${facts.date.slice(0, 10)}`,
      summary,
      body: sanitizeUntrustedText(rawBody, 20_000),
      publishedAt: facts.date,
      licence: customLicence({
        name: "MIT",
        url: "https://github.com/cosinekitty/astronomy/blob/v2.1.19/LICENSE",
        commercialUse: true,
        requiresAttribution: true,
      }),
      attribution: this.attribution("astronomy-engine by Don Cross, MIT license", "https://github.com/cosinekitty/astronomy"),
      reuseAllowed: true,
      cache,
      usageConstraints: ["computed-astronomical-facts-only", "astrological-interpretation-requires-editorial-review"],
      fallbackUsed: true,
    });
    return this.result({ items: [item], cache, fallback: { used: true, name: "astronomy-engine local sky facts", reason: "local-computation" } });
  }
}

export { licences };
