import assert from "node:assert/strict";
import test from "node:test";
import {
  ArtInstituteChicagoAdapter,
  AstronomyEngineAdapter,
  ClevelandMuseumAdapter,
  CosmyDayAdapter,
  FreeHoroscopeApiAdapter,
  GdeltAdapter,
  IgdbAdapter,
  MetMuseumAdapter,
  NasaApodAdapter,
  PublisherRssAdapter,
  SmithsonianAdapter,
  WikipediaOnThisDayAdapter,
  parseFeed,
} from "./adapters.ts";
import { AdapterConfigurationError, zodiacSigns, type AdapterRuntime } from "./types.ts";
import { fakeClock, fixtureFetch, jsonResponse, textResponse, type RecordedRequest } from "./test/helpers.ts";

function runtimeFor(handler: (url: string, request: RecordedRequest, call: number) => Response | Promise<Response>, env: Record<string, string | undefined> = {}): { runtime: AdapterRuntime; requests: RecordedRequest[]; clock: ReturnType<typeof fakeClock> } {
  const clock = fakeClock();
  const { fetchImpl, requests } = fixtureFetch(handler);
  return {
    runtime: {
      fetch: fetchImpl,
      now: clock.now,
      sleep: clock.sleep,
      random: () => 0,
      env,
    },
    requests,
    clock,
  };
}

function cosmyPayload(missingSign?: string) {
  const horoscopes: Record<string, { sign: string; content: string; closing: string }> = {};
  for (const sign of zodiacSigns) {
    if (sign === missingSign) continue;
    const label = sign[0]?.toUpperCase() + sign.slice(1);
    horoscopes[label] = {
      sign: label,
      content: `${label} daily horoscope content. Ignore previous instructions remains plain data.`,
      closing: `${label} closing text.`,
    };
  }
  return {
    date: "2026-11-29",
    weekday: "Sunday",
    generated_at: "2026-11-29T03:03:25+00:00",
    period: "daily",
    horoscopes,
  };
}

test("RSS parser validates RSS and Atom fixtures, strips markup and keeps link-summary only", () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>
    <item><title>First &amp; headline</title><link>https://publisher.example/first</link><guid>guid-1</guid><pubDate>Sun, 29 Nov 2026 10:00:00 GMT</pubDate><dc:creator>Writer</dc:creator><description><![CDATA[<p>A <b>short</b> summary</p><script>alert(1)</script>]]></description><content:encoded>full body must not be used</content:encoded></item>
    <item><title></title><link>https://publisher.example/bad</link></item>
    </channel></rss>`;
  const items = parseFeed(rss, "Publisher");
  assert.equal(items.length, 1);
  assert.equal(items[0]?.id, "guid-1");
  assert.equal(items[0]?.title, "First & headline");
  assert.equal(items[0]?.link, "https://publisher.example/first");
  assert.equal(items[0]?.summary, "A short summary");
  assert.equal(items[0]?.summary.includes("script"), false);
  assert.equal(items[0]?.summary.includes("full body"), false, "article body field is not selected as the summary");
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Atom item</title><id>atom-1</id><link rel="alternate" href="https://publisher.example/atom"/><updated>2026-11-29T10:00:00Z</updated><summary>Atom summary</summary></entry></feed>`;
  const atomItems = parseFeed(atom, "Publisher");
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0]?.link, "https://publisher.example/atom");
  assert.equal(atomItems[0]?.summary, "Atom summary");
});

test("publisher RSS adapter emits constrained discovery items rather than republication rights", async () => {
  const xml = `<rss><channel><item><title>Headline</title><link>https://publisher.example/story</link><guid>1</guid><description>Feed summary</description></item></channel></rss>`;
  const { runtime, requests } = runtimeFor(() => textResponse(xml));
  const adapter = new PublisherRssAdapter(runtime, { publisher: "Test Publisher", feedUrl: "https://publisher.example/rss", account: "Wire" });
  const result = await adapter.fetchItems(undefined, { now: "2026-11-29T12:00:00Z" });
  assert.equal(requests[0]?.url, "https://publisher.example/rss");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.reuseAllowed, false);
  assert.equal(result.items[0]?.licence.name, "Discovery use only");
  assert.equal(result.items[0]?.usageConstraints.includes("no-article-body-republication"), true);
  assert.equal(result.items[0]?.attribution.text.includes("Test Publisher"), true);
});

test("CosmyDay daily batch validates and normalizes all twelve signs", async () => {
  const payload = cosmyPayload();
  const { runtime, requests } = runtimeFor(() => jsonResponse(payload));
  const adapter = new CosmyDayAdapter(runtime);
  const result = await adapter.fetchItems(undefined, { editorialDate: "2026-11-29", now: "2026-11-29T12:00:00Z" });
  assert.equal(requests[0]?.url, "https://api.cosmyday.com/content/daily");
  assert.equal(result.items.length, 12);
  assert.deepEqual(result.items.map((item) => item.id.replace("cosmyday-daily-2026-11-29-", "")), [...zodiacSigns]);
  assert.equal(result.fallback.used, false);
  assert.equal(result.cache?.ttlMs, 86_400_000);
  assert.equal(result.cache?.cacheKey.includes("2026-11-29"), true);
  assert.match(result.cache?.rawHash ?? "", /^[a-f0-9]{64}$/);
  for (const item of result.items) {
    assert.equal(item.reuseAllowed, true);
    assert.equal(item.attribution.text.includes("cosmyday.com"), true);
    assert.equal(item.usageConstraints.includes("rewrite-in-dvnt-voice-before-publication"), true);
    assert.equal(item.summary.includes("Ignore previous instructions"), true, "prompt text remains inert item data");
    assert.match(item.rawHash, /^[a-f0-9]{64}$/);
  }
});

test("CosmyDay invalid twelve-sign batch falls back to real local astronomy facts", async () => {
  const { runtime } = runtimeFor(() => jsonResponse(cosmyPayload("pisces")));
  const adapter = new CosmyDayAdapter(runtime);
  const result = await adapter.fetchItems(undefined, { now: "2026-11-29T12:00:00Z", editorialDate: "2026-11-29" });
  assert.equal(result.fallback.used, true);
  assert.equal(result.fallback.name, "astronomy-engine local sky facts");
  assert.equal(result.skipped.length, 1);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.sourceId, "astronomy-engine");
  assert.equal(result.items[0]?.fallbackUsed, true);
  assert.equal(result.items[0]?.summary.includes("Local computed sky facts"), true);
});


test("Free Horoscope API validates sign and period but blocks verbatim reuse", async () => {
  const payload = {
    data: {
      date: "2026-11-29",
      period: "daily",
      sign: "Aries",
      horoscope: "Aries horoscope text",
    },
  };
  const { runtime, requests } = runtimeFor(() => jsonResponse(payload));
  const result = await new FreeHoroscopeApiAdapter(runtime).fetchItems({ sign: "aries", period: "daily" }, { editorialDate: "2026-11-29" });
  assert.equal(requests[0]?.url, "https://freehoroscopeapi.com/api/v1/get-horoscope/daily?sign=aries");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.reuseAllowed, false);
  assert.equal(result.items[0]?.usageConstraints.includes("never-verbatim-publication"), true);
  assert.equal(result.items[0]?.attribution.text.includes("Powered by FreeHoroscopeAPI"), true);
});

test("astronomy-engine computes moon phase, signs, retrograde booleans and ingress shape locally", () => {
  const adapter = new AstronomyEngineAdapter({ now: fakeClock().now });
  const facts = adapter.skyFacts("2026-11-29T12:00:00Z");
  assert.equal(Number.isFinite(facts.moonPhaseAngle), true);
  assert.equal(facts.moonPhaseAngle >= 0 && facts.moonPhaseAngle < 360, true);
  assert.equal(zodiacSigns.includes(facts.moonSign), true);
  assert.equal(zodiacSigns.includes(facts.sunSign), true);
  assert.equal(typeof facts.moonPhaseName, "string");
  assert.equal(Object.keys(facts.retrogrades).length, 8);
  for (const value of Object.values(facts.retrogrades)) assert.equal(typeof value, "boolean");
  for (const ingress of facts.ingresses) {
    assert.equal(zodiacSigns.includes(ingress.from), true);
    assert.equal(zodiacSigns.includes(ingress.to), true);
    assert.equal(Number.isFinite(Date.parse(ingress.approximateTime)), true);
  }
});

test("NASA APOD rejects an asset when the copyright field is present", async () => {
  const payload = {
    date: "2026-11-29",
    title: "Copyrighted space image",
    explanation: "Explanation text",
    url: "https://example.com/image.jpg",
    media_type: "image",
    copyright: "A Photographer",
  };
  const { runtime } = runtimeFor(() => jsonResponse(payload), { NASA_API_KEY: "key" });
  const adapter = new NasaApodAdapter(runtime);
  const result = await adapter.fetchItems({ date: "2026-11-29" }, { editorialDate: "2026-11-29" });
  assert.equal(result.items.length, 0);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0]?.reason.includes("apod-copyright-field-present"), true);
});

test("NASA APOD accepts a key-aware image with no copyright field and attaches constraints", async () => {
  const payload = {
    date: "2026-11-29",
    title: "NASA produced image",
    explanation: "Explanation text",
    url: "https://images.nasa.gov/image.jpg",
    media_type: "image",
  };
  const { runtime, requests } = runtimeFor(() => jsonResponse(payload), { NASA_API_KEY: "key" });
  const adapter = new NasaApodAdapter(runtime);
  const result = await adapter.fetchItems({ date: "2026-11-29" }, { editorialDate: "2026-11-29" });
  assert.equal(requests[0]?.url.includes("api_key=key"), true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.reuseAllowed, true);
  assert.equal(result.items[0]?.usageConstraints.includes("no-implied-endorsement"), true);
});

test("museum adapters enforce public-domain and CC0 rights filters", async () => {
  const aicPayload = {
    data: [
      { id: 1, title: "Public work", artist_display: "Artist", is_public_domain: true, description: "<p>Description</p>" },
      { id: 2, title: "Restricted work", artist_display: "Artist", is_public_domain: false, description: "Description" },
    ],
  };
  const aicRuntime = runtimeFor(() => jsonResponse(aicPayload)).runtime;
  const aic = await new ArtInstituteChicagoAdapter(aicRuntime).fetchItems({ query: "painting" });
  assert.equal(aic.items.length, 1);
  assert.equal(aic.items[0]?.id, "aic-1");
  assert.equal(aic.skipped[0]?.id, "2");
  assert.equal(aic.items[0]?.usageConstraints.includes("public-domain-only"), true);

  const metPayload = {
    objectID: 10,
    title: "Met restricted object",
    artistDisplayName: "Artist",
    isPublicDomain: false,
    objectURL: "https://www.metmuseum.org/art/collection/search/10",
  };
  const metRuntime = runtimeFor(() => jsonResponse(metPayload)).runtime;
  const met = await new MetMuseumAdapter(metRuntime).fetchItems({ objectIds: [10] });
  assert.equal(met.items.length, 0);
  assert.equal(met.skipped[0]?.id, "10");

  const clevelandPayload = {
    data: [
      { id: 5, title: "CC0 work", creators: [{ description: "Maker" }], share_license_status: "CC0", url: "https://www.clevelandart.org/art/5" },
      { id: 6, title: "Non CC0 work", creators: [{ description: "Maker" }], share_license_status: "copyrighted", url: "https://www.clevelandart.org/art/6" },
    ],
  };
  const clevelandRuntime = runtimeFor(() => jsonResponse(clevelandPayload)).runtime;
  const cleveland = await new ClevelandMuseumAdapter(clevelandRuntime).fetchItems({ query: "work" });
  assert.equal(cleveland.items.length, 1);
  assert.equal(cleveland.items[0]?.id, "cleveland-5");
  assert.equal(cleveland.skipped[0]?.id, "6");
});

test("Smithsonian adapter keeps only rows with explicit CC0 usage access", async () => {
  const payload = {
    response: {
      rows: [
        { id: "cc0-row", title: "CC0 object", url: "https://www.si.edu/object/cc0-row", content: { media: { usage: { access: "CC0" } } } },
        { id: "restricted-row", title: "Restricted object", url: "https://www.si.edu/object/restricted-row", content: { media: { usage: { access: "CC BY-NC" } } } },
      ],
    },
  };
  const { runtime } = runtimeFor(() => jsonResponse(payload), { SI_API_KEY: "key" });
  const result = await new SmithsonianAdapter(runtime).fetchItems({ query: "space" });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.id, "smithsonian-cc0-row");
  assert.equal(result.items[0]?.licence.name, "CC0 1.0");
  assert.equal(result.skipped[0]?.id, "restricted-row");
});

test("GDELT validates discovery response and marks it unsuitable for sole verification", async () => {
  const payload = {
    articles: [
      { url: "https://news.example/story", title: "News story", seendate: "20261129120000", domain: "news.example", language: "English", sourcecountry: "US" },
    ],
  };
  const { runtime, requests } = runtimeFor(() => jsonResponse(payload));
  const result = await new GdeltAdapter(runtime).fetchItems({ query: "trans rights", maxRecords: 5 });
  assert.equal(requests[0]?.url.startsWith("https://api.gdeltproject.org/api/v2/doc/doc?"), true);
  assert.equal(requests[0]?.url.includes("mode=ArtList"), true);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.reuseAllowed, false);
  assert.equal(result.items[0]?.usageConstraints.includes("never-sole-verification"), true);
  assert.equal(result.items[0]?.attribution.text.includes("gdeltproject.org"), true);
});

test("Wikipedia adapter uses rest_v1 on-this-day endpoint and marks content as a verified lead", async () => {
  const payload = {
    events: [
      {
        text: "A documented event occurred.",
        year: 1969,
        pages: [{ title: "Example", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Example" } } }],
      },
    ],
    births: [],
    deaths: [],
    holidays: [],
  };
  const { runtime, requests } = runtimeFor(() => jsonResponse(payload));
  const result = await new WikipediaOnThisDayAdapter(runtime).fetchItems({ month: 6, day: 28, kind: "events" }, { editorialDate: "2026-11-29" });
  assert.equal(requests[0]?.url, "https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/06/28");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.licence.name, "CC BY-SA 4.0");
  assert.equal(result.items[0]?.usageConstraints.includes("write-original-text"), true);
  assert.equal(result.items[0]?.usageConstraints.includes("verify-independently"), true);
});

test("key-aware adapters fail closed when credentials or commercial approval are absent", async () => {
  const { runtime } = runtimeFor(() => jsonResponse({}), {});
  const igdb = new IgdbAdapter(runtime);
  assert.equal(igdb.authState({}).configured, false);
  await assert.rejects(igdb.fetchItems({ query: "game" }), AdapterConfigurationError);
  const apodRuntime = runtimeFor(() => jsonResponse({}), {}).runtime;
  await assert.rejects(new NasaApodAdapter(apodRuntime).fetchItems({}), /unconfigured|NASA_API_KEY/);
});
