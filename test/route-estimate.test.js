const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/route-estimate");
const { parseRouteResponse } = handler;

test("parses a valid route into rounded distance and duration", () => {
  assert.deepEqual(
    parseRouteResponse({
      code: "Ok",
      routes: [{ distance: 12840, duration: 1981 }],
    }),
    {
      distanceKm: 12.8,
      durationMinutes: 33,
      mode: "driving",
    },
  );
});

test("rejects missing or invalid route results", () => {
  assert.equal(parseRouteResponse({ code: "NoRoute", routes: [] }), null);
  assert.equal(
    parseRouteResponse({
      code: "Ok",
      routes: [{ distance: "12", duration: NaN }],
    }),
    null,
  );
});

test("API geocodes a venue and returns an estimated route", async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (input) => {
    const url = new URL(input);
    requests.push(url);
    return {
      ok: true,
      json: async () =>
        url.hostname === "photon.komoot.io"
          ? { features: [{ geometry: { coordinates: [139.55, 35.62] } }] }
          : { code: "Ok", routes: [{ distance: 14200, duration: 2400 }] },
    };
  };
  const result = {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  try {
    await handler(
      {
        method: "POST",
        headers: { "x-forwarded-for": `test-${Date.now()}` },
        body: { destination: "横浜市港北区のフットサル会場" },
      },
      result,
    );
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.route.durationMinutes, 40);
    assert.equal(result.body.route.distanceKm, 14.2);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].hostname, "photon.komoot.io");
    assert.equal(requests[0].searchParams.get("zoom"), null);
    assert.equal(requests[0].searchParams.get("lang"), null);
    assert.equal(requests[0].searchParams.get("q"), "横浜市港北区のフットサル会場");
    assert.equal(requests[1].hostname, "routing.openstreetmap.de");
  } finally {
    global.fetch = originalFetch;
  }
});

test("venue geocoding API returns bounded Japan coordinates for saved map pins", async () => {
  const venueGeocode = require("../api/venue-geocode");
  const originalFetch = global.fetch;
  global.fetch = async (input) => {
    assert.equal(new URL(input).hostname, "photon.komoot.io");
    return {
      ok: true,
      json: async () => ({
        features: [
          {
            geometry: { coordinates: [139.6917, 35.6895] },
            properties: { name: "新宿サッカー場" },
          },
        ],
      }),
    };
  };
  const result = {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  try {
    await venueGeocode(
      {
        method: "POST",
        headers: { "x-forwarded-for": `venue-map-${Date.now()}` },
        body: { venues: [{ id: "past-cup", query: "新宿サッカー場" }] },
      },
      result,
    );
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.results[0], {
      id: "past-cup",
      latitude: 35.6895,
      longitude: 139.6917,
      label: "新宿サッカー場",
      provider: "OpenStreetMap",
    });
  } finally {
    global.fetch = originalFetch;
  }
});

test("venue geocoding API processes at most nine venues in one request", async () => {
  const venueGeocode = require("../api/venue-geocode");
  const result = {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await venueGeocode(
    {
      method: "POST",
      headers: { "x-forwarded-for": `venue-limit-${Date.now()}` },
      body: { venues: Array.from({ length: 10 }, (_, index) => ({ id: `venue-${index}` })) },
    },
    result,
  );
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.results.length, 9);
});

test("venue geocoding falls back from an unresolvable address to the venue name", async () => {
  const venueGeocode = require("../api/venue-geocode");
  const originalFetch = global.fetch;
  const queries = [];
  global.fetch = async (input) => {
    const url = new URL(input);
    const query = url.searchParams.get("q");
    queries.push(query);
    return {
      ok: true,
      json: async () => query === "住所が曖昧"
        ? { features: [] }
        : {
            features: [
              {
                geometry: { coordinates: [139.7, 35.7] },
                properties: { name: "味の素スタジアム" },
              },
            ],
          },
    };
  };
  const result = {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  try {
    await venueGeocode(
      {
        method: "POST",
        headers: { "x-forwarded-for": `venue-fallback-${Date.now()}` },
        body: { venues: [{ id: "fallback-cup", address: "住所が曖昧", venue: "味の素スタジアム" }] },
      },
      result,
    );
    assert.equal(result.statusCode, 200);
    assert.deepEqual(queries, ["住所が曖昧", "味の素スタジアム"]);
    assert.equal(result.body.results[0].latitude, 35.7);
    assert.equal(result.body.results[0].longitude, 139.7);
  } finally {
    global.fetch = originalFetch;
  }
});

test("venue geocoding searches a clean venue name without its prefecture label", async () => {
  const venueGeocode = require("../api/venue-geocode");
  const originalFetch = global.fetch;
  const queries = [];
  global.fetch = async (input) => {
    const query = new URL(input).searchParams.get("q");
    queries.push(query);
    return {
      ok: true,
      json: async () => query === "神奈川県横浜市港北区北新横浜1-12"
        ? { features: [] }
        : {
            features: [
              {
                geometry: { coordinates: [139.61, 35.51] },
                properties: { name: "あおばスカイフィールド" },
              },
            ],
          },
    };
  };
  const result = {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  try {
    await venueGeocode(
      {
        method: "POST",
        headers: { "x-forwarded-for": `aoba-clean-name-${Date.now()}` },
        body: {
          venues: [
            {
              id: "aoba-cup",
              address: "神奈川県横浜市港北区北新横浜1-12",
              venue: "神奈川｜あおばスカイフィールド",
            },
          ],
        },
      },
      result,
    );
    assert.equal(result.statusCode, 200);
    assert.deepEqual(queries, [
      "神奈川県横浜市港北区北新横浜1-12",
      "あおばスカイフィールド",
    ]);
    assert.equal(result.body.results[0].latitude, 35.51);
  } finally {
    global.fetch = originalFetch;
  }
});
