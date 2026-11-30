import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { licences } from "../rights.ts";
import type { AdapterFetchContext, AdapterResult, AdapterRuntime } from "../types.ts";
import { RegistryAdapter } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const pointSchema = z.object({
  properties: z.object({
    forecast: z.string().url(),
    gridId: z.string().optional(),
    gridX: z.number().optional(),
    gridY: z.number().optional(),
  }),
});

const periodSchema = z.object({
  name: z.string().min(1),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  temperature: z.number().optional(),
  temperatureUnit: z.string().optional(),
  windSpeed: z.string().optional(),
  windDirection: z.string().optional(),
  shortForecast: z.string().optional(),
  detailedForecast: z.string().optional(),
}).catchall(z.unknown());

const forecastSchema = z.object({
  properties: z.object({
    updated: z.string().optional(),
    periods: z.array(periodSchema).default([]),
  }),
});

export class NoaaWeatherAdapter extends RegistryAdapter<{ latitude: number; longitude: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("noaa-weather"), runtime);
  }

  async fetchItems(query: { latitude: number; longitude: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    if (!Number.isFinite(query.latitude) || Math.abs(query.latitude) > 90 || !Number.isFinite(query.longitude) || Math.abs(query.longitude) > 180) {
      throw new RangeError("latitude or longitude out of range");
    }
    const pointUrl = `https://api.weather.gov/points/${query.latitude.toFixed(4)},${query.longitude.toFixed(4)}`;
    const point = await this.http.requestJson<unknown>(pointUrl, { headers: { accept: "application/geo+json" } });
    const pointData = this.validate(pointSchema, point.data, "points");
    const forecast = await this.http.requestJson<unknown>(pointData.properties.forecast, { headers: { accept: "application/geo+json" } });
    const forecastData = this.validate(forecastSchema, forecast.data, "forecast");
    const rawBody = JSON.stringify({ point: point.data, forecast: forecast.data });
    const cache = this.cacheFor({ operation: "forecast", query, rawBody, context });
    const items = forecastData.properties.periods.map((period, index) => this.item({
      id: `noaa-weather-${query.latitude.toFixed(4)}-${query.longitude.toFixed(4)}-${period.startTime ?? index}`,
      sourceUrl: pointData.properties.forecast,
      title: `${period.name}: ${period.shortForecast ?? "NOAA forecast"}`,
      summary: period.detailedForecast ?? period.shortForecast ?? "NOAA forecast period",
      publishedAt: period.startTime ?? forecastData.properties.updated,
      author: "NOAA National Weather Service",
      licence: licences.government,
      attribution: this.attribution("NOAA/National Weather Service source credit", pointData.properties.forecast, "NOAA National Weather Service", licences.government),
      reuseAllowed: true,
      cache,
      usageConstraints: ["weather-data-can-change", "link-noaa-source"],
    }));
    return this.result({ items, cache });
  }
}
