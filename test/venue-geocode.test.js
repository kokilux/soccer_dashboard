const test = require("node:test");
const assert = require("node:assert/strict");
const venueGeocode = require("../api/venue-geocode");
const {
  clientIp,
  isCrossOriginRequest,
  geocodeVenue,
  rateAllowed,
  _cache,
  _maxCacheEntries,
} = require("../lib/geocode");

function mockResponse() {
  return {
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
}

test("venue geocoding API returns bounded Japan coordinates for saved map pins", async () => {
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
  const result = mockResponse();
  try {
    await venueGeocode(
      {
        method: "POST",
        headers: { "x-vercel-forwarded-for": `venue-map-${Date.now()}` },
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
  const result = mockResponse();
  await venueGeocode(
    {
      method: "POST",
      headers: { "x-vercel-forwarded-for": `venue-limit-${Date.now()}` },
      body: {
        venues: Array.from({ length: 10 }, (_, index) => ({
          id: `venue-${index}`,
        })),
      },
    },
    result,
  );
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.results.length, 9);
});

test("venue geocoding falls back from an unresolvable address to the venue name", async () => {
  const originalFetch = global.fetch;
  const queries = [];
  global.fetch = async (input) => {
    const query = new URL(input).searchParams.get("q");
    queries.push(query);
    return {
      ok: true,
      json: async () =>
        query === "住所が曖昧"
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
  const result = mockResponse();
  try {
    await venueGeocode(
      {
        method: "POST",
        headers: { "x-vercel-forwarded-for": `venue-fallback-${Date.now()}` },
        body: {
          venues: [
            {
              id: "fallback-cup",
              address: "住所が曖昧",
              venue: "味の素スタジアム",
            },
          ],
        },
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
  const originalFetch = global.fetch;
  const queries = [];
  global.fetch = async (input) => {
    const query = new URL(input).searchParams.get("q");
    queries.push(query);
    return {
      ok: true,
      json: async () =>
        query === "神奈川県横浜市港北区北新横浜1-12"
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
  const result = mockResponse();
  try {
    await venueGeocode(
      {
        method: "POST",
        headers: { "x-vercel-forwarded-for": `aoba-clean-name-${Date.now()}` },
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

test("venue geocoding rejects cross-origin requests and prefers trusted Vercel IP headers", async () => {
  const result = mockResponse();
  await venueGeocode(
    {
      method: "POST",
      headers: {
        host: "playbook.vercel.app",
        origin: "https://evil.example",
      },
      body: { venues: [{ id: "x", venue: "東京" }] },
    },
    result,
  );
  assert.equal(result.statusCode, 403);
  assert.equal(
    isCrossOriginRequest({
      headers: { "sec-fetch-site": "cross-site" },
    }),
    true,
  );
  assert.equal(
    isCrossOriginRequest({
      headers: {
        host: "playbook.vercel.app",
        origin: "https://playbook.vercel.app",
        "sec-fetch-site": "same-origin",
      },
    }),
    false,
  );
  assert.equal(
    clientIp({
      headers: {
        "x-forwarded-for": "spoofed-ip, real-proxy-ip",
        "x-vercel-forwarded-for": "203.0.113.10",
      },
    }),
    "203.0.113.10",
  );
  assert.equal(
    clientIp({
      headers: { "x-forwarded-for": "spoofed-ip, 198.51.100.7" },
    }),
    "198.51.100.7",
  );
});

test("rateAllowed enforces per-IP limits and geocode cache stays bounded", async () => {
  const store = new Map();
  const req = { headers: { "x-vercel-forwarded-for": "198.51.100.99" } };
  for (let i = 0; i < 3; i++) {
    assert.equal(rateAllowed(req, { limit: 3, store }), true);
  }
  assert.equal(rateAllowed(req, { limit: 3, store }), false);

  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      features: [
        {
          geometry: { coordinates: [139.65, 35.65] },
          properties: { name: "会場" },
        },
      ],
    }),
  });
  try {
    _cache.clear();
    for (let i = 0; i < _maxCacheEntries + 15; i++) {
      await geocodeVenue(`東京会場-${i}`);
    }
    assert.ok(_cache.size <= _maxCacheEntries);
  } finally {
    _cache.clear();
    global.fetch = originalFetch;
  }
});
