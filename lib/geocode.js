const TIMEOUT_MS = 8000;
const CACHE_TTL = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const GEOCODE_CACHE = new Map();
const REQUESTS = new Map();

function clientIp(req) {
  const headers = req?.headers || {};
  const vercelIp = String(headers["x-vercel-forwarded-for"] || "")
    .split(",")[0]
    .trim();
  if (vercelIp) return vercelIp;
  const realIp = String(headers["x-real-ip"] || "").trim();
  if (realIp) return realIp;
  const forwarded = String(headers["x-forwarded-for"] || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (forwarded.length) return forwarded[forwarded.length - 1];
  return String(req?.socket?.remoteAddress || "unknown");
}

function isCrossOriginRequest(req) {
  const headers = req?.headers || {};
  const fetchSite = String(headers["sec-fetch-site"] || "").toLowerCase();
  if (fetchSite === "cross-site") return true;
  const origin = String(headers.origin || "").trim();
  const host = String(headers["x-forwarded-host"] || headers.host || "").trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== host.toLowerCase()) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function rateAllowed(req, { limit = 8, windowMs = 60_000, store = REQUESTS } = {}) {
  const ip = clientIp(req);
  const now = Date.now();
  const recent = (store.get(ip) || []).filter((time) => now - time < windowMs);
  if (recent.length >= limit) return false;
  recent.push(now);
  store.set(ip, recent);
  if (store.size > 1000) {
    for (const [key, times] of store) {
      if (!times.some((time) => now - time < windowMs)) store.delete(key);
    }
  }
  return true;
}

function setBoundedCache(map, key, value, now) {
  if (map.size >= MAX_CACHE_ENTRIES) {
    for (const [entryKey, entry] of map) {
      if (now - entry.at >= CACHE_TTL) map.delete(entryKey);
    }
  }
  while (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  map.set(key, { at: now, result: value });
}

async function getJson(url, timeout = TIMEOUT_MS) {
  const target = url instanceof URL ? url : new URL(String(url));
  const response = await fetch(target, {
    signal: AbortSignal.timeout(timeout),
    headers: {
      "User-Agent": "PLAYBOOK-Team-Manager/1.0",
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    const provider =
      target.hostname === "photon.komoot.io"
        ? "位置情報検索サービス"
        : "外部サービス";
    let detail = "";
    try {
      detail = (await response.text()).replace(/\s+/g, " ").slice(0, 180);
    } catch {}
    const error = new Error(
      `${provider}からエラー応答がありました（${response.status}）${detail ? `: ${detail}` : "。"}`,
    );
    error.statusCode = 502;
    throw error;
  }
  return response.json();
}

async function geocodeVenue(destination, timeout = TIMEOUT_MS) {
  const query = String(destination || "")
    .trim()
    .slice(0, 300);
  if (!query) {
    const error = new Error("会場名または住所が必要です。");
    error.statusCode = 400;
    throw error;
  }
  const now = Date.now();
  const key = query.toLocaleLowerCase("ja-JP");
  const cached = GEOCODE_CACHE.get(key);
  if (cached && now - cached.at < CACHE_TTL) return cached.result;
  if (cached) GEOCODE_CACHE.delete(key);

  const geocodeUrl = new URL("https://photon.komoot.io/api/");
  geocodeUrl.search = new URLSearchParams({
    q: query,
    limit: "1",
    lat: "35.6114",
    lon: "139.6267",
  }).toString();
  const geocoded = await getJson(geocodeUrl, timeout);
  const feature = geocoded?.features?.[0];
  const coordinates = feature?.geometry?.coordinates;
  if (
    !Array.isArray(coordinates) ||
    coordinates.length < 2 ||
    !coordinates.every(Number.isFinite) ||
    coordinates[1] < 20 ||
    coordinates[1] > 46 ||
    coordinates[0] < 122 ||
    coordinates[0] > 154
  ) {
    const error = new Error(
      "会場の位置を特定できませんでした。住所を入力して再度お試しください。",
    );
    error.statusCode = 404;
    throw error;
  }
  const result = {
    latitude: coordinates[1],
    longitude: coordinates[0],
    label: String(feature.properties?.name || query).slice(0, 160),
    provider: "OpenStreetMap",
  };
  setBoundedCache(GEOCODE_CACHE, key, result, now);
  return result;
}

module.exports = {
  clientIp,
  isCrossOriginRequest,
  rateAllowed,
  geocodeVenue,
  _cache: GEOCODE_CACHE,
  _maxCacheEntries: MAX_CACHE_ENTRIES,
};
