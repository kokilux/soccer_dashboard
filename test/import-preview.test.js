const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/import-preview");
const { parseEvent, providerFor, parseEndTime } = handler;

function mockResponse() {
  return {
    statusCode: 0,
    body: null,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    },
  };
}

test("allows only supported public event detail URLs without credentials", () => {
  assert.equal(
    providerFor(new URL("https://www.f-channel.net/event/35842/")),
    "fchannel",
  );
  assert.equal(
    providerFor(
      new URL("https://yoyaku.labola.jp/r/shop/2123/event/show/2917649/"),
    ),
    "labola",
  );
  assert.equal(providerFor(new URL("https://evil.example/event/35842/")), null);
  assert.equal(
    providerFor(new URL("https://www.f-channel.net/search/ソサイチ/")),
    null,
  );
  assert.equal(
    providerFor(new URL("http://www.f-channel.net/event/35842/")),
    null,
  );
  assert.equal(
    providerFor(new URL("https://user:pass@www.f-channel.net/event/35842/")),
    null,
  );
});

test("parses an F-Channel event detail into the shared format", () => {
  const html = `<html><head><meta name="description" content="スパイク使用可。4試合保証。"></head><body>
    <h1>大会詳細</h1><table>
    <tr><th>大会名</th><td>[残り1枠] Anker生田ソサイチ大会</td></tr>
    <tr><th>状況</th><td>残りわずか</td></tr>
    <tr><th>開催日時</th><td>2026/12/13(日) 9:00 ～ 12:00</td></tr>
    <tr><th>会場</th><td><a href="/venue/detail/?no=288">神奈川｜Anker フロンタウン生田（ソサイチ）</a></td></tr>
    <tr><th>参加費</th><td>36,000円</td></tr></table>
    <p>神奈川県川崎市多摩区生田1-1-1</p></body></html>`;
  const item = parseEvent(
    html,
    new URL("https://www.f-channel.net/event/35842/"),
    "fchannel",
  );
  assert.match(item.title, /Anker生田ソサイチ大会/);
  assert.equal(item.startsAt, "2026-12-13T00:00:00.000Z");
  assert.equal(item.endsAt, "2026-12-13T03:00:00.000Z");
  assert.equal(item.venue, "神奈川｜Anker フロンタウン生田（ソサイチ）");
  assert.equal(item.fee, 36000);
  assert.equal(item.sourceStatus, "残りわずか");
});

test("handles midnight, rollover, and invalid end times safely without crashing", () => {
  assert.equal(
    parseEndTime("2026-12-13T12:00:00.000Z", "24", "00"),
    "2026-12-13T15:00:00.000Z",
  );
  assert.equal(
    parseEndTime("2026-12-13T13:00:00.000Z", "01", "00"),
    "2026-12-13T16:00:00.000Z",
  );
  assert.equal(parseEndTime("2026-12-13T00:00:00.000Z", "25", "00"), null);
  assert.equal(parseEndTime("2026-12-13T00:00:00.000Z", "12", "99"), null);

  const html = `<html><body><h1>深夜フットサル大会</h1>
    <p>開催日時 2026/12/13(日) 21:00 ～ 25:00</p>
    <a href="/venue/detail/?no=123">多摩フットボールパーク</a>
    <p>参加費 10,000円</p></body></html>`;
  const item = parseEvent(
    html,
    new URL("https://www.f-channel.net/event/12345/"),
    "fchannel",
  );
  assert.equal(item.endsAt, null);
});

test("treats timezone-free HTML datetime attributes as Japan time", () => {
  const html = `<html><body><h1>東京ソサイチ大会</h1>
    <time datetime="2026-12-13T09:00:00">2026年12月13日 9:00</time>
    <a href="/venue/detail/?no=123">多摩フットボールパーク</a>
    <p>参加費 10,000円</p></body></html>`;
  const item = parseEvent(
    html,
    new URL("https://www.f-channel.net/event/12345/"),
    "fchannel",
  );
  assert.equal(item.startsAt, "2026-12-13T00:00:00.000Z");
});

test("ignores an invalid timezone-free datetime instead of normalizing it", () => {
  const html = `<html><body><h1>東京ソサイチ大会</h1>
    <time datetime="2026-02-31T09:00:00">2026年12月13日 9:00</time>
    <a href="/venue/detail/?no=123">多摩フットボールパーク</a>
    <p>参加費 10,000円</p></body></html>`;
  const item = parseEvent(
    html,
    new URL("https://www.f-channel.net/event/12345/"),
    "fchannel",
  );
  assert.equal(item.startsAt, "2026-12-13T00:00:00.000Z");
});

test("keeps an explicit UTC datetime timezone unchanged", () => {
  const html = `<html><body><h1>東京ソサイチ大会</h1>
    <time datetime="2026-12-13T00:00:00Z">2026年12月13日 9:00</time>
    <a href="/venue/detail/?no=123">多摩フットボールパーク</a>
    <p>参加費 10,000円</p></body></html>`;
  const item = parseEvent(
    html,
    new URL("https://www.f-channel.net/event/12345/"),
    "fchannel",
  );
  assert.equal(item.startsAt, "2026-12-13T00:00:00.000Z");
});

test("parses a LaBOLA event detail into the shared format", () => {
  const html = `<html><head><meta property="og:title" content="東京ソサイチ大会｜LaBOLA"></head><body>
    <h1>イベント詳細</h1><h2>東京ソサイチ大会</h2>
    <p>開催日時 2026/12/05(土) 10:00</p>
    <a href="/r/shop/2123/">J-SOCIETY FOOTBALL PARK 調布</a>
    <p>東京都調布市染地2-50</p><p>参加費：29,000円</p><p>受付け中</p>
  </body></html>`;
  const item = parseEvent(
    html,
    new URL("https://yoyaku.labola.jp/r/shop/2123/event/show/12345/"),
    "labola",
  );
  assert.equal(item.title, "東京ソサイチ大会");
  assert.equal(item.startsAt, "2026-12-05T01:00:00.000Z");
  assert.equal(item.venue, "J-SOCIETY FOOTBALL PARK 調布");
  assert.equal(item.fee, 29000);
  assert.equal(item.sourceStatus, "受付中");
});

test("fails closed when important event fields are missing", () => {
  assert.throws(
    () =>
      parseEvent(
        "<html><body><h1>大会詳細</h1></body></html>",
        new URL("https://www.f-channel.net/event/35842/"),
        "fchannel",
      ),
    /特定できません/,
  );
});

test("keeps a copy of the source page text in the import preview payload", () => {
  const longRules = `${"大会要項の詳細情報。".repeat(180)}最後まで保存されるルール。`;
  const html = `<html><head><meta name="description" content="大会概要のメタ情報"></head><body>
    <h1>東京ソサイチ大会</h1><p>開催日時 2026/12/05(土) 10:00 ～ 12:00</p>
    <a href="/r/shop/2123/">J-SOCIETY FOOTBALL PARK 調布</a>
    <p>東京都調布市染地2-50</p><p>参加費：29,000円</p>
    <p>試合形式は8人制。4試合保証。スパイク使用可。</p><p>${longRules}</p>
  </body></html>`;
  const item = parseEvent(
    html,
    new URL("https://yoyaku.labola.jp/r/shop/2123/event/show/12345/"),
    "labola",
  );
  assert.match(item.description, /大会概要のメタ情報/);
  assert.match(item.description, /4試合保証/);
  assert.match(item.description, /最後まで保存されるルール/);
  assert.ok(item.description.length > 1200);
  assert.ok(item.description.length <= 5000);
});

test("refuses a redirect from an allowed tournament host to an untrusted host", async () => {
  const originalFetch = global.fetch;
  let fetchCount = 0;
  global.fetch = async () => {
    fetchCount += 1;
    return {
      status: 302,
      headers: {
        get: (name) =>
          name === "location" ? "https://evil.example/steal" : null,
      },
    };
  };
  const response = mockResponse();
  try {
    await handler(
      {
        method: "POST",
        headers: { "x-vercel-forwarded-for": `redirect-test-${Date.now()}` },
        body: { url: "https://www.f-channel.net/event/35842/" },
      },
      response,
    );
    assert.equal(response.statusCode, 400);
    assert.match(response.body.error, /許可されていないドメイン/);
    assert.equal(fetchCount, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test("enforces method, cross-origin, content-type, size limit, malformed redirect, and rate limit", async () => {
  const originalFetch = global.fetch;
  try {
    const getRes = mockResponse();
    await handler({ method: "GET", headers: {} }, getRes);
    assert.equal(getRes.statusCode, 405);

    const corsRes = mockResponse();
    await handler(
      {
        method: "POST",
        headers: { host: "app.example", origin: "https://attacker.example" },
        body: { url: "https://www.f-channel.net/event/35842/" },
      },
      corsRes,
    );
    assert.equal(corsRes.statusCode, 403);

    global.fetch = async () => ({
      ok: true,
      status: 200,
      headers: {
        get: (name) => (name === "content-type" ? "application/json" : null),
      },
    });
    const nonHtmlRes = mockResponse();
    await handler(
      {
        method: "POST",
        headers: { "x-vercel-forwarded-for": `nonhtml-${Date.now()}` },
        body: { url: "https://www.f-channel.net/event/35842/" },
      },
      nonHtmlRes,
    );
    assert.equal(nonHtmlRes.statusCode, 415);

    let cancelled = false;
    global.fetch = async () => ({
      ok: true,
      status: 200,
      headers: {
        get: (name) => (name === "content-type" ? "text/html" : null),
      },
      body: {
        getReader() {
          let emitted = false;
          return {
            async read() {
              if (emitted) return { done: true };
              emitted = true;
              return { done: false, value: Buffer.alloc(1_600_000) };
            },
            async cancel() {
              cancelled = true;
            },
          };
        },
      },
    });
    const tooLargeRes = mockResponse();
    await handler(
      {
        method: "POST",
        headers: { "x-vercel-forwarded-for": `large-${Date.now()}` },
        body: { url: "https://www.f-channel.net/event/35842/" },
      },
      tooLargeRes,
    );
    assert.equal(tooLargeRes.statusCode, 413);
    assert.equal(cancelled, true);

    global.fetch = async () => ({
      status: 302,
      headers: {
        get: (name) => (name === "location" ? "http://[invalid" : null),
      },
    });
    const badRedirectRes = mockResponse();
    await handler(
      {
        method: "POST",
        headers: { "x-vercel-forwarded-for": `badredir-${Date.now()}` },
        body: { url: "https://www.f-channel.net/event/35842/" },
      },
      badRedirectRes,
    );
    assert.equal(badRedirectRes.statusCode, 502);

    const ip = `ratelimit-${Date.now()}`;
    let lastRes;
    for (let i = 0; i < 13; i++) {
      lastRes = mockResponse();
      await handler(
        {
          method: "POST",
          headers: { "x-vercel-forwarded-for": ip },
          body: { url: "" },
        },
        lastRes,
      );
    }
    assert.equal(lastRes.statusCode, 429);
  } finally {
    global.fetch = originalFetch;
  }
});
