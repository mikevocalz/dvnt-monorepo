import {
  ArtInstituteChicagoAdapter,
  AstronomyEngineAdapter,
  ClevelandMuseumAdapter,
  CongressGovAdapter,
  CosmyDayAdapter,
  FreeHoroscopeApiAdapter,
  GdeltAdapter,
  IgdbAdapter,
  LibraryOfCongressAdapter,
  MetMuseumAdapter,
  MusicBrainzAdapter,
  NasaApodAdapter,
  NasaEonetAdapter,
  NasaEpicAdapter,
  NasaImageLibraryAdapter,
  NhtsaVpicAdapter,
  NoaaRssAdapter,
  NoaaWeatherAdapter,
  NycCouncilRssAdapter,
  OpenverseAdapter,
  PexelsAdapter,
  PublisherRssAdapter,
  RijksmuseumAdapter,
  SmithsonianAdapter,
  WikidataAdapter,
  WikipediaOnThisDayAdapter,
  WikimediaCommonsAdapter,
} from "./adapters.ts";
import type { AdapterRuntime } from "./types.ts";

export const adapterConstructors = {
  "cosmyday": CosmyDayAdapter,
  "free-horoscope-api": FreeHoroscopeApiAdapter,
  "astronomy-engine": AstronomyEngineAdapter,
  "gdelt": GdeltAdapter,
  "publisher-rss": PublisherRssAdapter,
  "nyc-council-rss": NycCouncilRssAdapter,
  "congress-gov": CongressGovAdapter,
  "library-of-congress": LibraryOfCongressAdapter,
  "wikipedia-on-this-day": WikipediaOnThisDayAdapter,
  "smithsonian": SmithsonianAdapter,
  "nasa-images": NasaImageLibraryAdapter,
  "nasa-epic": NasaEpicAdapter,
  "nasa-eonet": NasaEonetAdapter,
  "nasa-apod": NasaApodAdapter,
  "noaa-weather": NoaaWeatherAdapter,
  "noaa-rss": NoaaRssAdapter,
  "igdb": IgdbAdapter,
  "musicbrainz": MusicBrainzAdapter,
  "nhtsa-vpic": NhtsaVpicAdapter,
  "art-institute-chicago": ArtInstituteChicagoAdapter,
  "met": MetMuseumAdapter,
  "cleveland": ClevelandMuseumAdapter,
  "rijksmuseum": RijksmuseumAdapter,
  "wikidata": WikidataAdapter,
  "wikimedia-commons": WikimediaCommonsAdapter,
  "openverse": OpenverseAdapter,
  "pexels": PexelsAdapter,
} as const;

export type RegistryAdapterId = keyof typeof adapterConstructors;
export type RegistryAdapterInstance<K extends RegistryAdapterId> = InstanceType<(typeof adapterConstructors)[K]>;

export function createSourceAdapter<K extends RegistryAdapterId>(id: K, runtime: AdapterRuntime = {}): RegistryAdapterInstance<K> {
  const Constructor = adapterConstructors[id] as unknown as new (runtime?: AdapterRuntime) => RegistryAdapterInstance<K>;
  return new Constructor(runtime);
}
