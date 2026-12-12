/**
 * Pixel Amdavad — Cloudflare Worker Backend
 * Serves static UI via env.ASSETS, edge-caches DZI WebP tiles from GitHub Pages / Raw,
 * persists visitor presence, memory pins & map reports in Cloudflare D1,
 * and proxies live AMD Airport ADS-B flights with scheduled Runway 05/23 fallback.
 */

const GH_PAGES_BASE = "https://bhargavmehta01.github.io/pixel-amdavad";
const GH_RAW_BASE = "https://raw.githubusercontent.com/bhargavmehta01/pixel-amdavad/main/site-tiles";
const GH_WEB_RAW_BASE = "https://raw.githubusercontent.com/bhargavmehta01/pixel-amdavad/main/web/public";
const AMD_CENTER = { lat: 23.0772, lng: 72.6347 };

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function mimeFor(path) {
  const dot = path.lastIndexOf(".");
  return dot >= 0 ? (MIME_MAP[path.slice(dot).toLowerCase()] || "application/octet-stream") : "application/octet-stream";
}

function jsonRes(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

function logEvent(event, extra = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...extra }));
}

async function handleTileProxy(request, url, ctx) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const path = url.pathname;
  const origins = [
    `${GH_RAW_BASE}${path}`,
    `${GH_PAGES_BASE}${path}`,
  ];

  for (const upstream of origins) {
    try {
      const resp = await fetch(upstream, {
        headers: { "user-agent": "PixelAmdavad-Worker/1.0" },
      });
      if (resp.ok) {
        const headers = new Headers();
        headers.set("content-type", path.endsWith(".webp") ? "image/webp" : mimeFor(path));
        headers.set("cache-control", "public, max-age=31536000, immutable");
        headers.set("access-control-allow-origin", "*");
        const out = new Response(resp.body, { status: 200, headers });
        ctx.waitUntil(cache.put(cacheKey, out.clone()));
        return out;
      }
    } catch (err) {
      logEvent("tile_upstream_error", { upstream, error: String(err) });
    }
  }
  return new Response("Not Found", { status: 404, headers: { "cache-control": "public, max-age=60" } });
}

async function handleAppAsset(request, url, ctx) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const assetPath = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!/^\/(index\.html|favicon\.svg|og\.jpg|[a-z0-9_.-]+\.(css|js|json))$/i.test(assetPath)) {
    return new Response("Not Found", { status: 404 });
  }
  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}${assetPath}?v=3`, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const upstream = `${GH_WEB_RAW_BASE}${assetPath}?v=3`;
  const resp = await fetch(upstream, { headers: { "user-agent": "PixelAmdavad-Worker/1.0" } });
  if (!resp.ok) {
    return new Response("Not Found", { status: 404 });
  }
  const isMedia = /\.(jpg|jpeg|png|webp|svg)$/i.test(assetPath);
  const headers = new Headers();
  headers.set("content-type", mimeFor(assetPath));
  headers.set(
    "cache-control",
    assetPath === "/index.html" ? "no-cache, must-revalidate" : isMedia ? "public, max-age=86400" : "public, max-age=300"
  );
  headers.set("access-control-allow-origin", "*");
  const out = new Response(resp.body, { status: 200, headers });
  ctx.waitUntil(cache.put(cacheKey, out.clone()));
  return out;
}

async function handlePresence(request, env) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonRes({ error: "Invalid JSON" }, 400);
  }
  const sid = typeof body.sid === "string" ? body.sid.trim().slice(0, 80) : "";
  if (!sid) return jsonRes({ error: "Missing sid" }, 400);

  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    "INSERT INTO visitors (sid, first_seen, last_seen) VALUES (?1, ?2, ?2) " +
    "ON CONFLICT(sid) DO UPDATE SET last_seen = excluded.last_seen"
  ).bind(sid, now).run();

  const liveRow = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM visitors WHERE last_seen >= ?1"
  ).bind(now - 90).first();

  const totalRow = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM visitors"
  ).first();

  return jsonRes({
    live: Number(liveRow?.cnt ?? 1),
    total: Number(totalRow?.cnt ?? 1),
  });
}

async function handleMemories(request, env, url) {
  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT id, x, y, lat, lng, text, author, year, flags, created_at " +
      "FROM memories WHERE hidden = 0 ORDER BY created_at DESC LIMIT 300"
    ).all();
    return jsonRes({ memories: rows.results || [] });
  }

  if (request.method === "POST") {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonRes({ error: "Invalid JSON" }, 400);
    }
    const text = typeof body.text === "string" ? body.text.trim().slice(0, 280) : "";
    const author = typeof body.author === "string" ? body.author.trim().slice(0, 48) : "";
    const year = typeof body.year === "string" ? body.year.trim().slice(0, 12) : "";
    const x = Number(body.x);
    const y = Number(body.y);
    const lat = Number(body.lat);
    const lng = Number(body.lng);

    if (!text || text.length < 2) return jsonRes({ error: "Memory text too short" }, 400);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return jsonRes({ error: "Invalid coordinates" }, 400);
    }

    const id = crypto.randomUUID();
    const token = crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);

    await env.DB.prepare(
      "INSERT INTO memories (id, x, y, lat, lng, text, author, year, token, flags, hidden, created_at) " +
      "VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, 0, ?10)"
    ).bind(id, x, y, lat, lng, text, author, year, token, now).run();

    logEvent("memory_created", { id });
    return jsonRes({
      memory: { id, x, y, lat, lng, text, author, year, flags: 0, created_at: now },
      token,
    }, 201);
  }

  if (request.method === "DELETE") {
    const id = url.pathname.split("/").pop();
    const token = request.headers.get("x-memory-token") || url.searchParams.get("token") || "";
    if (!id || !token) return jsonRes({ error: "Missing id or token" }, 400);
    const res = await env.DB.prepare(
      "DELETE FROM memories WHERE id = ?1 AND token = ?2"
    ).bind(id, token).run();
    if (!res.meta?.changes) return jsonRes({ error: "Not found or unauthorized" }, 404);
    return jsonRes({ ok: true, id });
  }

  return jsonRes({ error: "Method Not Allowed" }, 405);
}

async function handleMemoryFlag(request, env, id) {
  if (request.method !== "POST") return jsonRes({ error: "Method Not Allowed" }, 405);
  await env.DB.prepare(
    "UPDATE memories SET flags = flags + 1, hidden = CASE WHEN flags + 1 >= 3 THEN 1 ELSE hidden END WHERE id = ?1"
  ).bind(id).run();
  return jsonRes({ ok: true, id });
}

async function handleReports(request, env) {
  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT id, x, y, lat, lng, category, note, created_at FROM reports ORDER BY created_at DESC LIMIT 100"
    ).all();
    return jsonRes({ reports: rows.results || [] });
  }
  if (request.method === "POST") {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonRes({ error: "Invalid JSON" }, 400);
    }
    const category = typeof body.category === "string" ? body.category.trim().slice(0, 32) : "missing";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 400) : "";
    const x = Number(body.x);
    const y = Number(body.y);
    const lat = Number(body.lat);
    const lng = Number(body.lng);

    if (!note || note.length < 3) return jsonRes({ error: "Please include a brief note" }, 400);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return jsonRes({ error: "Invalid coordinates" }, 400);

    const id = crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      "INSERT INTO reports (id, x, y, lat, lng, category, note, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"
    ).bind(id, x, y, Number.isFinite(lat) ? lat : 0, Number.isFinite(lng) ? lng : 0, category, note, now).run();

    logEvent("report_created", { id, category });
    return jsonRes({ ok: true, id, created_at: now }, 201);
  }
  return jsonRes({ error: "Method Not Allowed" }, 405);
}

function buildScheduledAmdFlights(nowSec) {
  // Deterministic realistic SVPI (AMD) Runway 05/23 traffic along 046° / 226° corridor
  const templates = [
    { flight: "6E 6421", airline: "IndiGo", type: "A320neo", dir: 1, period: 260, phase: 0.12 },
    { flight: "AI 018", airline: "Air India", type: "B787-8", dir: -1, period: 310, phase: 0.45 },
    { flight: "QP 1354", airline: "Akasa Air", type: "B737 MAX", dir: 1, period: 290, phase: 0.68 },
    { flight: "EK 539", airline: "Emirates", type: "B777-300ER", dir: -1, period: 340, phase: 0.85 },
  ];
  const rwStart = { lat: 23.0630, lng: 72.6213 };
  const rwEnd = { lat: 23.0902, lng: 72.6485 };
  const out = [];
  for (const t of templates) {
    const u = ((nowSec / t.period + t.phase) % 1.0);
    // Extend approach/departure 6 km before & after runway
    const s = t.dir === 1 ? -1.4 + u * 3.8 : 2.4 - u * 3.8;
    const lat = rwStart.lat + (rwEnd.lat - rwStart.lat) * s;
    const lng = rwStart.lng + (rwEnd.lng - rwStart.lng) * s;
    let altFt = 150;
    if (s < 0) altFt = Math.round(Math.abs(s) * 1800 + 250);
    else if (s > 1) altFt = Math.round((s - 1) * 2100 + 350);
    else altFt = Math.round(Math.max(0, (s - 0.35) * 400));
    out.push({
      hex: `amd-${t.flight.replace(/\s+/g, "").toLowerCase()}`,
      flight: t.flight,
      airline: t.airline,
      type: t.type,
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5)),
      alt_ft: altFt,
      gs_kt: s >= 0 && s <= 1 && altFt < 120 ? 118 : 175,
      track: t.dir === 1 ? 45 : 225,
      source: "scheduled",
    });
  }
  return out;
}

async function handleFlights(url, ctx) {
  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}/api/flights?v=1`, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const nowSec = Math.floor(Date.now() / 1000);
  let live = [];
  try {
    const res = await fetch(
      `https://opendata.adsb.fi/api/v2/lat/${AMD_CENTER.lat}/lon/${AMD_CENTER.lng}/dist/30`,
      { headers: { "user-agent": "PixelAmdavad/1.0" }, signal: AbortSignal.timeout(4500) }
    );
    if (res.ok) {
      const data = await res.json();
      const ac = Array.isArray(data.aircraft) ? data.aircraft : [];
      live = ac
        .filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lon))
        .slice(0, 12)
        .map((a) => ({
          hex: a.hex || "live",
          flight: (a.flight || a.r || "AMD").trim(),
          airline: "Live ADS-B",
          type: a.t || "Aircraft",
          lat: a.lat,
          lng: a.lon,
          alt_ft: Number.isFinite(a.alt_baro) ? Number(a.alt_baro) : 2500,
          gs_kt: Number.isFinite(a.gs) ? Math.round(a.gs) : 180,
          track: Number.isFinite(a.track) ? Math.round(a.track) : 45,
          source: "adsb",
        }));
    }
  } catch (err) {
    logEvent("adsb_fetch_warn", { error: String(err) });
  }

  const aircraft = live.length >= 2 ? live : [...live, ...buildScheduledAmdFlights(nowSec)];
  const response = jsonRes(
    { now: nowSec, liveCount: live.length, aircraft },
    200,
    { "cache-control": "public, max-age=10" }
  );
  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // 1. Static tile/place/minimap edge-cached proxy
    if (path.startsWith("/tiles/") || path.startsWith("/places/") || path === "/minimap.webp") {
      return handleTileProxy(request, url, ctx);
    }

    // 2. API routes
    if (path === "/api/health") {
      try {
        const mems = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM memories WHERE hidden = 0").first();
        const vis = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM visitors").first();
        return jsonRes({
          ok: true,
          city: "Amdavad",
          memories: Number(mems?.cnt ?? 0),
          visitors: Number(vis?.cnt ?? 0),
        });
      } catch (err) {
        logEvent("health_error", { error: String(err) });
        return jsonRes({ ok: false, error: "D1 check failed" }, 500);
      }
    }

    if (path === "/api/presence" && request.method === "POST") {
      return handlePresence(request, env);
    }

    if (path === "/api/memories" || path.startsWith("/api/memories/")) {
      const flagMatch = path.match(/^\/api\/memories\/([^/]+)\/flag$/);
      if (flagMatch) return handleMemoryFlag(request, env, flagMatch[1]);
      return handleMemories(request, env, url);
    }

    if (path === "/api/reports") {
      return handleReports(request, env);
    }

    if (path === "/api/flights") {
      return handleFlights(url, ctx);
    }

    // 3. Static app UI assets
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return handleAppAsset(request, url, ctx);
  },
};
