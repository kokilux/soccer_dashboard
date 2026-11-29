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
    assert.equal(requests[1].hostname, "routing.openstreetmap.de");
  } finally {
    global.fetch = originalFetch;
  }
});
