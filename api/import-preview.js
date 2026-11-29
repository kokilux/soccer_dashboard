const cheerio = require("cheerio");

const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 9000;
const ALLOWED_HOSTS = new Set(["www.f-channel.net", "yoyaku.labola.jp"]);
const requestLog = new Map();

function withinRateLimit(req) {
  const ip = String(
    req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown",
  )
    .split(",")[0]
    .trim();
  const now = Date.now();
  const recent = (requestLog.get(ip) || []).filter(
    (time) => now - time < 60_000,
  );
  if (recent.length >= 12) return false;
  recent.push(now);
  requestLog.set(ip, recent);
  if (requestLog.size > 2000) {
    for (const [key, times] of requestLog)
      if (!times.some((time) => now - time < 60_000)) requestLog.delete(key);
  }
  return true;
}

async function readLimitedBody(response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      const error = new Error("ページサイズが上限を超えています。");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

function providerFor(url) {
  if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname) || url.port)
    return null;
  if (
    url.hostname === "www.f-channel.net" &&
    /^\/event\/\d+\/?$/.test(url.pathname)
  )
    return "fchannel";
  if (
    url.hostname === "yoyaku.labola.jp" &&
    /^\/r\/shop\/\d+\/event\/show\/\d+\/?$/.test(url.pathname)
  )
    return "labola";
  return null;
}

function safeText($, selector) {
  return $(selector).first().text().replace(/\s+/g, " ").trim();
}

function titleFrom($, text, provider) {
  const h1 = safeText($, "h1");
  const h2 = safeText($, "h2");
  const og = $('meta[property="og:title"]').attr("content") || "";
  const candidates = [
    $('[itemprop="name"]').first().text(),
    $("h1,h2")
      .map((_, el) => $(el).text())
      .get()
      .find((x) => /大会|ソサイチ|フットサル/.test(x)),
    (() => {
      const m = text.match(
        /大会名\s*(.+?)\s*(?:競技種別|カテゴリー|開催日時|状況)/,
      );
      return m?.[1];
    })(),
    provider === "fchannel" ? og.replace(/\s*[｜|].*$/, "") : "",
    h1,
    h2,
    og,
  ]
    .map((s) =>
      String(s || "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  return (
    candidates.find(
      (s) => !/^(大会詳細|イベント詳細|検索|Event|Fチャンネル|LaBOLA)/i.test(s),
    ) || ""
  );
}

function dateFrom($, text) {
  const timeAttr = $("time[datetime]").first().attr("datetime")?.trim();
  if (timeAttr) {
    const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(timeAttr);
    const localParts = timeAttr.match(
      /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/,
    );
    if (hasTimezone && !Number.isNaN(Date.parse(timeAttr)))
      return new Date(timeAttr).toISOString();
    if (localParts) {
      const [, year, month, day, hour = "00", minute = "00", second = "00"] =
        localParts;
      const check = new Date(
        Date.UTC(+year, +month - 1, +day, +hour, +minute, +second),
      );
      const isValidDate =
        check.getUTCFullYear() === +year &&
        check.getUTCMonth() === +month - 1 &&
        check.getUTCDate() === +day &&
        +hour <= 23 &&
        +minute <= 59 &&
        +second <= 59;
      if (isValidDate) {
        const localValue = timeAttr.includes("T")
          ? timeAttr
          : `${timeAttr}T00:00:00`;
        const date = new Date(`${localValue}+09:00`);
        if (!Number.isNaN(date.getTime())) return date.toISOString();
      }
    }
  }
  const m =
    text.match(
      /(?:開催日時|開催日|日時)\s*(\d{4})[年\/.\-](\d{1,2})[月\/.\-](\d{1,2})日?[^\d]{0,24}(\d{1,2})[:：](\d{2})/,
    ) ||
    text.match(
      /(20\d{2})[年\/.\-](\d{1,2})[月\/.\-](\d{1,2})日?[^\d]{0,24}(\d{1,2})[:：](\d{2})/,
    );
  if (!m) return null;
  const [, y, mo, day, hour, minute] = m;
  const check = new Date(Date.UTC(+y, +mo - 1, +day, +hour, +minute));
  if (
    check.getUTCFullYear() !== +y ||
    check.getUTCMonth() !== +mo - 1 ||
    check.getUTCDate() !== +day ||
    +hour > 23 ||
    +minute > 59
  )
    return null;
  // Tournament pages express their times in Japan Standard Time.
  return new Date(
    `${y}-${String(mo).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${minute}:00+09:00`,
  ).toISOString();
}

function sourceStatus(text) {
  if (/予約終了|受付終了|募集終了|完売|満席/.test(text))
    return "受付終了・満席";
  if (/キャンセル待ち|空いたら通知/.test(text)) return "キャンセル待ち";
  if (/残りわずか|あと\s*\d+\s*枠/.test(text)) return "残りわずか";
  if (/受付け中|受付中|募集中/.test(text)) return "受付中";
  return "要確認";
}

function parseEvent(html, url, provider) {
  const $ = cheerio.load(html);
  $("script,style,noscript,svg,iframe").remove();
  const text = $("body")
    .text()
    .replace(/[\u00a0\u3000]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const title = titleFrom($, text, provider);
  const startsAt = dateFrom($, text);
  const venueLink = $('a[href*="/venue/detail/"], a[href*="/r/shop/"]')
    .filter((_, el) => /venue|\d/.test($(el).attr("href") || ""))
    .first();
  const venue =
    venueLink.text().replace(/\s+/g, " ").trim() ||
    (() => {
      const match = text.match(
        /会場\s*([^\n]{2,80}?)\s*(?:参加費|開催日時|施設詳細)/,
      );
      return match?.[1]?.trim() || "";
    })();
  const feeMatch = text.match(
    /参加費(?:\s*\([^)]*\))?\s*[:：]?\s*[¥￥]?\s*([\d,]+)\s*円/,
  );
  const fee = feeMatch ? Number(feeMatch[1].replace(/,/g, "")) : null;
  const addressMatch = text.match(
    /((?:北海道|東京都|大阪府|京都府|.{2,3}県)[^\s、]{3,50}(?:\d|丁目|番地)[^\s、]{0,24})/,
  );
  const metaDescription = $('meta[name="description"]').attr("content") || "";
  const detailText = text
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4000);
  const description = [metaDescription, detailText]
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
    .join("\n\n")
    .slice(0, 5000);
  const titleText = title || "";
  const endMatch = text.match(
    /(?:開催日時|開催時間)[^\d]{0,20}\d{4}[年\/.\-]\d{1,2}[月\/.\-]\d{1,2}日?[^\d]{0,24}\d{1,2}[:：]\d{2}\s*[～〜-]\s*(\d{1,2})[:：](\d{2})/,
  );
  let endsAt = null;
  if (startsAt && endMatch) {
    const startJst = new Date(Date.parse(startsAt) + 9 * 60 * 60 * 1000);
    const y = startJst.getUTCFullYear();
    const mo = String(startJst.getUTCMonth() + 1).padStart(2, "0");
    const day = String(startJst.getUTCDate()).padStart(2, "0");
    endsAt = new Date(
      `${y}-${mo}-${day}T${String(endMatch[1]).padStart(2, "0")}:${endMatch[2]}:00+09:00`,
    ).toISOString();
  }

  if (!title || !startsAt || !venue) {
    const missing = [
      !title && "大会名",
      !startsAt && "開催日時",
      !venue && "会場",
    ]
      .filter(Boolean)
      .join("・");
    const error = new Error(
      `ページから${missing}を特定できませんでした。大会詳細ページのURLか確認してください。`,
    );
    error.statusCode = 422;
    throw error;
  }

  return {
    provider,
    sourceUrl: url.href,
    sourceId: url.pathname.match(/(\d+)/g)?.at(-1) || "",
    title: titleText,
    startsAt,
    endsAt,
    venue,
    address: addressMatch?.[1] || "",
    fee,
    feeUnit: "チーム",
    sourceStatus: sourceStatus(text),
    description: String(description).slice(0, 1200),
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchAllowedPage(initialUrl) {
  let current = new URL(initialUrl);
  for (let hop = 0; hop <= 3; hop++) {
    if (!providerFor(current)) {
      const error = new Error(
        "許可されていないドメイン、または大会詳細URLです。LaBOLA／Fチャンネルの大会詳細リンクを使用してください。",
      );
      error.statusCode = 400;
      throw error;
    }
    let response;
    try {
      response = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "User-Agent": "PlaybookTournamentImporter/0.1 (event-link preview)",
        },
      });
    } catch (cause) {
      const error = new Error(
        cause.name === "TimeoutError" || cause.name === "AbortError"
          ? "大会ページの応答がタイムアウトしました。"
          : "大会ページを取得できませんでした。時間をおいて再度お試しください。",
      );
      error.statusCode = 502;
      throw error;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || hop === 3) break;
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) {
      const error = new Error(
        `大会ページを取得できませんでした（HTTP ${response.status}）。URLや公開状態をご確認ください。`,
      );
      error.statusCode = 502;
      throw error;
    }
    const type = response.headers.get("content-type") || "";
    if (!type.includes("text/html")) {
      const error = new Error("HTML形式の大会詳細ページではありません。");
      error.statusCode = 415;
      throw error;
    }
    const declaredSize = Number(response.headers.get("content-length") || 0);
    if (declaredSize > MAX_BYTES) {
      const error = new Error("ページサイズが上限を超えています。");
      error.statusCode = 413;
      throw error;
    }
    const html = await readLimitedBody(response);
    return { html, provider: providerFor(current), url: current };
  }
  const error = new Error("大会ページの転送先を確認できませんでした。");
  error.statusCode = 400;
  throw error;
}

async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "POSTでURLを送信してください。" });
  }
  if (!withinRateLimit(req))
    return res.status(429).json({
      error:
        "短時間の取り込み回数が上限に達しました。少し待って再度お試しください。",
    });
  try {
    const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!rawUrl || rawUrl.length > 2048)
      return res.status(400).json({ error: "大会詳細URLを入力してください。" });
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: "URLの形式を確認してください。" });
    }
    if (!providerFor(url))
      return res.status(400).json({
        error:
          "現在はLaBOLAとFチャンネルの大会詳細URLに対応しています。検索一覧URLではなく、個別大会の詳細リンクを貼ってください。",
      });
    const page = await fetchAllowedPage(url.href);
    const tournament = parseEvent(page.html, page.url, page.provider);
    return res.status(200).json({ tournament });
  } catch (error) {
    const status =
      error.statusCode || (error.name === "TimeoutError" ? 502 : 500);
    return res
      .status(status)
      .json({ error: error.message || "大会情報を読み込めませんでした。" });
  }
}

module.exports = handler;
module.exports.parseEvent = parseEvent;
module.exports.providerFor = providerFor;
