import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { licences } from "../rights.ts";
import type { AdapterFetchContext, AdapterResult, AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const artistSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  "sort-name": z.string().optional(),
  disambiguation: z.string().optional(),
  country: z.string().optional(),
  "life-span": z.object({ begin: z.string().optional(), end: z.string().optional() }).optional(),
}).catchall(z.unknown());

const musicBrainzResponseSchema = z.object({
  artists: z.array(artistSchema).default([]),
});

export class MusicBrainzAdapter extends RegistryAdapter<{ query: string; limit?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("musicbrainz"), runtime);
  }

  async fetchItems(query: { query: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams({ query: requireQueryString(query.query, "query"), fmt: "json", limit: String(query.limit ?? 10) });
    const url = `https://musicbrainz.org/ws/2/artist/?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(musicBrainzResponseSchema, data, "artist-search");
    const cache = this.cacheFor({ operation: "artist-search", query, rawBody: response.bodyText, context });
    const items = parsed.artists.map((artist) => {
      const sourceUrl = `https://musicbrainz.org/artist/${artist.id}`;
      return this.item({
        id: `musicbrainz-artist-${artist.id}`,
        sourceUrl,
        title: artist.name,
        summary: artist.disambiguation ?? `MusicBrainz artist metadata for ${artist.name}.`,
        publishedAt: artist["life-span"]?.begin,
        author: artist.name,
        licence: licences.cc0,
        attribution: this.attribution("MusicBrainz credit", sourceUrl, "MusicBrainz", licences.cc0),
        reuseAllowed: true,
        cache,
        usageConstraints: ["cc0-core-data-only", "no-cover-art-archive-images"],
      });
    });
    return this.result({ items, cache });
  }
}

const vpicResultSchema = z.object({
  MakeId: z.number().optional(),
  MakeName: z.string().optional(),
  Make_ID: z.number().optional(),
  Make_Name: z.string().optional(),
  Model_ID: z.number().optional(),
  Model_Name: z.string().optional(),
  VehicleTypeName: z.string().optional(),
}).catchall(z.unknown());

const vpicResponseSchema = z.object({
  Count: z.number(),
  Results: z.array(vpicResultSchema).default([]),
});

export class NhtsaVpicAdapter extends RegistryAdapter<{ vehicleType?: string; makeId?: number; modelYear?: number } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("nhtsa-vpic"), runtime);
  }

  async fetchItems(query?: { vehicleType?: string; makeId?: number; modelYear?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const vehicleType = encodeURIComponent(query?.vehicleType ?? "car");
    const endpoint = query?.makeId && query.modelYear
      ? `https://vpic.nhtsa.dot.gov/api/vehicles/GetModelsForMakeIdYear/makeId/${query.makeId}/modelyear/${query.modelYear}?format=json`
      : `https://vpic.nhtsa.dot.gov/api/vehicles/GetMakesForVehicleType/${vehicleType}?format=json`;
    const { data, response } = await this.http.requestJson<unknown>(endpoint);
    const parsed = this.validate(vpicResponseSchema, data, "vehicle-metadata");
    const cache = this.cacheFor({ operation: query?.makeId ? "models" : "makes", query: query ?? {}, rawBody: response.bodyText, context });
    const items = parsed.Results.flatMap((result) => {
      const make = result.MakeName ?? result.Make_Name;
      const model = result.Model_Name;
      const title = model ? `${make ?? "Unknown make"} ${model}` : make;
      if (!title) return [];
      const id = result.Model_ID ?? result.MakeId ?? result.Make_ID ?? title;
      return [this.item({
        id: `nhtsa-vpic-${id}`,
        sourceUrl: endpoint,
        title,
        summary: `NHTSA vPIC vehicle metadata${result.VehicleTypeName ? ` for ${result.VehicleTypeName}` : ""}.`,
        author: "NHTSA",
        licence: licences.government,
        attribution: this.attribution("NHTSA/source credit", endpoint, "NHTSA", licences.government),
        reuseAllowed: true,
        cache,
        usageConstraints: ["vehicle-metadata-only", "no-images"],
      })];
    });
    return this.result({ items, cache });
  }
}
