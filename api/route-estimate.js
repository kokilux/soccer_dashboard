const ORIGIN = [139.6267, 35.6114]; // Futako-Tamagawa Station (lon, lat)
const TIMEOUT_MS = 8000;
const CACHE_TTL = 6 * 60 * 60 * 1000;
const CACHE = new Map();
const GEOCODE_CACHE = new Map();
const REQUESTS = new Map();

function parseRouteResponse(json) {
  const route = json?.code === "Ok" ? json.routes?.[0] : null;
  if (
    !route ||
    !Number.isFinite(route.distance) ||
    !Number.isFinite(route.duration)
  )
    return null;
  return {
    distanceKm: Math.round(route.distance / 100) / 10,
    durationMinutes: Math.max(1, Math.round(route.duration / 60)),
    mode: "driving",
  };
}

function rateAllowed(req) {
  const ip = String(
    req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown",
  )
    .split(",")[0]
    .trim();
  const now = Date.now();
  const recent = (REQUESTS.get(ip) || []).filter((time) => now - time < 60_000);
  if (recent.length >= 8) return false;
  recent.push(now);
  REQUESTS.set(ip, recent);
  if (REQUESTS.size > 1000)
    for (const [key, times] of REQUESTS)
      if (!times.some((time) => now - time < 60_000)) REQUESTS.delete(key);
  return true;
}

async function getJson(url, timeout = TIMEOUT_MS) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: {
      "User-Agent": "PLAYBOOK-Team-Manager/1.0",
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    const provider =
      url.hostname === "photon.komoot.io" ? "位置情報検索サービス" : "経路検索サービス";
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
  const key = query.toLocaleLowerCase("ja-JP");
  const cached = GEOCODE_CACHE.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.result;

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
  GEOCODE_CACHE.set(key, { at: Date.now(), result });
  return result;
}

async function estimate(destination) {
  const query = String(destination || "")
    .trim()
    .slice(0, 300);
  if (!query) {
    const error = new Error("会場名または住所が必要です。");
    error.statusCode = 400;
    throw error;
  }
  const key = query.toLocaleLowerCase("ja-JP");
  const cached = CACHE.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.result;

  const location = await geocodeVenue(query);
  const routeUrl = `https://routing.openstreetmap.de/routed-car/route/v1/driving/${ORIGIN.join(",")};${location.longitude},${location.latitude}?overview=false`;
  const routeData = await getJson(routeUrl);
  const parsed = parseRouteResponse(routeData);
  if (!parsed) {
    const error = new Error(
      "経路を計算できませんでした。地図アプリで経路をご確認ください。",
    );
    error.statusCode = 502;
    throw error;
  }
  const result = {
    ...parsed,
    from: "二子玉川駅",
    fetchedAt: new Date().toISOString(),
    provider: "OpenStreetMap",
  };
  CACHE.set(key, { at: Date.now(), result });
  return result;
}

async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res
      .status(405)
      .json({ error: "POSTで会場情報を送信してください。" });
  }
  if (!rateAllowed(req))
    return res.status(429).json({
      error: "経路検索が混み合っています。少し待って再度お試しください。",
    });
  try {
    const result = await estimate(req.body?.destination);
    return res.status(200).json({ route: result });
  } catch (error) {
    const status = error.statusCode || 502;
    return res
      .status(status)
      .json({ error: error.message || "経路を取得できませんでした。" });
  }
}

module.exports = handler;
module.exports.parseRouteResponse = parseRouteResponse;
module.exports.geocodeVenue = geocodeVenue;
module.exports.rateAllowed = rateAllowed;
