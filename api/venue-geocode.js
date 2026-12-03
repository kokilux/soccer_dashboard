const {
  geocodeVenue,
  isCrossOriginRequest,
  rateAllowed,
} = require("../lib/geocode");

async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "POSTで会場情報を送信してください。" });
  }
  if (isCrossOriginRequest(req)) {
    return res.status(403).json({ error: "許可されていない送信元からのリクエストです。" });
  }
  if (!rateAllowed(req)) {
    return res.status(429).json({ error: "地図の検索が混み合っています。少し待って再度お試しください。" });
  }

  const venues = Array.isArray(req.body?.venues) ? req.body.venues.slice(0, 9) : [];
  if (!venues.length)
    return res.status(400).json({ error: "会場情報がありません。" });

  const results = [];
  for (let index = 0; index < venues.length; index += 3) {
    const batch = venues.slice(index, index + 3);
    const batchResults = await Promise.all(
      batch.map(async (venue) => {
        const id = String(venue?.id || "").slice(0, 100);
        const address = String(venue?.address || "").trim().slice(0, 300);
        const venueName = String(venue?.venue || "").trim().slice(0, 300);
        const cleanVenueName = venueName.replace(/^[^｜|]{1,12}[｜|]\s*/u, "").trim();
        const queries = [address, cleanVenueName, venue?.query, venueName]
          .map((value) => String(value || "").trim().slice(0, 300))
          .filter((query, position, all) => query && all.indexOf(query) === position)
          .slice(0, 2);
        if (!id || !queries.length)
          return { id, error: "会場名または住所がありません。" };
        let lastError;
        for (const query of queries) {
          try {
            return { id, ...(await geocodeVenue(query, 3000)) };
          } catch (error) {
            lastError = error;
          }
        }
        return {
          id,
          error: lastError?.message || "会場の位置を取得できませんでした。",
        };
      }),
    );
    results.push(...batchResults);
  }
  return res.status(200).json({ results });
}

module.exports = handler;
