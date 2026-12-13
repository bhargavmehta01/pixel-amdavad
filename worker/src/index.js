/**
 * Pixel Amdavad — Cloudflare Worker Backend
 * Serves versioned app UI assets + edge-caches 32K DZI WebP tiles, GTFS bus chunks,
 * curved Metro data, and airport lights/streets from GitHub Raw;
 * persists visitor presence, memory pins, map reports & live flight fixes in D1;
 * serves Pixel Chennai-compatible /api/flights with VAAH METAR + OpenSky + SVPI Runway 05/23 ops.
 */

const GH_PAGES_BASE = "https://bhargavmehta01.github.io/pixel-amdavad";
const GH_RAW_BASE = "https://raw.githubusercontent.com/bhargavmehta01/pixel-amdavad/82ba44930fe84a1fc62b09799e3d4a1069a836fd/site-tiles";
const GH_WEB_RAW_BASE = "https://raw.githubusercontent.com/bhargavmehta01/pixel-amdavad/82ba44930fe84a1fc62b09799e3d4a1069a836fd/web/public";
const REV = "v7-65k";

// Quadratic lon/lat -> 32768x16384 isometric pixel fit (from out/meta.json)
const GEO_C0 = [72.5775, 23.047];
const GEO_FX = [16382.596576307633, 104207.76074713307, -108934.9120058363, -377.69430610320444, -702.1012030130325, 31.979151461008257];
const GEO_FY = [8191.011534937409, -50406.08158178185, -56302.05368343181, -162.4370969305107, 408.1265934821739, -21.736423163459897];

function llToPx(lon, lat) {
  const dl = lon - GEO_C0[0];
  const da = lat - GEO_C0[1];
  const vec = [1, dl, da, dl * dl, dl * da, da * da];
  let x = 0, y = 0;
  for (let i = 0; i < 6; i++) {
    x += GEO_FX[i] * vec[i];
    y += GEO_FY[i] * vec[i];
  }
  return [x, y];
}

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
      "access-control-allow-origin": "*",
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
  const cacheKey = new Request(`${url.origin}${url.pathname}?rev=${REV}`, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const path = url.pathname;
  const origins = [
    `${GH_RAW_BASE}${path}?rev=${REV}`,
    `${GH_PAGES_BASE}${path}?rev=${REV}`,
  ];

  for (const upstream of origins) {
    try {
      const resp = await fetch(upstream, {
        headers: { "user-agent": "PixelAmdavad-Worker/2.0" },
      });
      if (resp.ok) {
        const headers = new Headers();
        headers.set("content-type", path.endsWith(".webp") ? "image/webp" : mimeFor(path));
        headers.set(
          "cache-control",
          path.endsWith(".json") ? "public, max-age=3600" : "public, max-age=31536000, immutable"
        );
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
  const stripped = url.pathname.replace(/^\/v\d+(?=\/)/, "");
  const assetPath = stripped === "/" ? "/index.html" : stripped;
  if (!/^\/(index\.html|favicon\.svg|og\.jpg|[a-z0-9_.-]+\.(css|js|json))$/i.test(assetPath)) {
    return new Response("Not Found", { status: 404 });
  }
  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}${url.pathname}?rev=${REV}`, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const upstream = `${GH_WEB_RAW_BASE}${assetPath}?rev=${REV}`;
  const resp = await fetch(upstream, { headers: { "user-agent": "PixelAmdavad-Worker/2.0" } });
  if (!resp.ok) {
    return new Response("Not Found", { status: 404 });
  }
  const isVersioned = /^\/v\d+\//.test(url.pathname);
  const isMedia = /\.(jpg|jpeg|png|webp|svg)$/i.test(assetPath);
  const headers = new Headers();
  headers.set("content-type", mimeFor(assetPath));
  headers.set(
    "cache-control",
    assetPath === "/index.html" ? "no-store, no-cache, must-revalidate" : isVersioned ? "public, max-age=31536000, immutable" : isMedia ? "public, max-age=86400" : "public, max-age=300"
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
    if (/https?:\/\/|www\./i.test(text)) return jsonRes({ error: "Links are not allowed in memories" }, 400);
    if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > new Date().getUTCFullYear())) {
      return jsonRes({ error: "Year must be between 1900 and current year" }, 400);
    }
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

async function handleReports(request, env, url) {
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
    const token = crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      "INSERT INTO reports (id, x, y, lat, lng, category, note, token, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)"
    ).bind(id, x, y, Number.isFinite(lat) ? lat : 0, Number.isFinite(lng) ? lng : 0, category, note, token, now).run();

    logEvent("report_created", { id, category });
    return jsonRes({ ok: true, id, token, created_at: now }, 201);
  }
  if (request.method === "DELETE") {
    const id = url.pathname.split("/").pop();
    const token = request.headers.get("x-report-token") || url.searchParams.get("token") || "";
    if (!id || !token) return jsonRes({ error: "Missing id or token" }, 400);
    const res = await env.DB.prepare(
      "DELETE FROM reports WHERE id = ?1 AND token = ?2"
    ).bind(id, token).run();
    if (!res.meta?.changes) return jsonRes({ error: "Not found or unauthorized" }, 404);
    return jsonRes({ ok: true, id });
  }
  return jsonRes({ error: "Method Not Allowed" }, 405);
}

// ---------------------------------------------------------------- Live VAAH METAR + OpenSky + SVPI Runway 05/23 Engine
const COVER_OCTAS = { CAVOK: 0, CLR: 0, SKC: 0, NSC: 0, NCD: 0, FEW: 2, SCT: 4, BKN: 6, OVC: 8, VV: 8 };

function parseMetarTuple(m, fallbackTs) {
  if (!m) return [fallbackTs, 28, 16, 45, 7, null, 10000, "", 1];
  const obsTs = Number(m.obsTime) || fallbackTs;
  const temp = Number.isFinite(m.temp) ? m.temp : 28;
  const dewp = Number.isFinite(m.dewp) ? m.dewp : 16;
  const wdir = m.wdir === "VRB" || m.wdir == null ? null : Number(m.wdir);
  const wspd = Number.isFinite(m.wspd) ? m.wspd : 6;
  const wgst = Number.isFinite(m.wgst) ? m.wgst : null;
  let visM = 10000;
  if (m.visib != null) {
    const vs = String(m.visib).replace("+", "");
    const vn = parseFloat(vs);
    if (Number.isFinite(vn)) visM = String(m.visib).includes("+") || vn >= 6 ? 10000 : Math.round(vn * 1609.34);
  }
  const wxStr = String(m.wxString || "").trim();
  let octas = 0;
  if (Array.isArray(m.clouds)) {
    for (const c of m.clouds) {
      const o = COVER_OCTAS[String(c.cover || "").toUpperCase()];
      if (o != null && o > octas) octas = o;
    }
  }
  return [obsTs, temp, dewp, wdir, wspd, wgst, visM, wxStr, octas];
}

async function getVaahWeather(env, nowSec) {
  try {
    const cached = await env.DB.prepare("SELECT val, updated_at FROM flight_meta WHERE key = 'vaah_wx'").first();
    if (cached && nowSec - Number(cached.updated_at) < 600) {
      return JSON.parse(cached.val);
    }
  } catch {}

  let wxList = [[nowSec - 300, 27, 15, 40, 6, null, 10000, "", 1]];
  try {
    const res = await fetch("https://aviationweather.gov/api/data/metar?ids=VAAH&format=json", {
      headers: { "user-agent": "PixelAmdavad/2.0" },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const arr = await res.json();
      if (Array.isArray(arr) && arr.length) {
        wxList = arr.map((m) => parseMetarTuple(m, nowSec)).sort((a, b) => a[0] - b[0]);
        try {
          await env.DB.prepare(
            "INSERT OR REPLACE INTO flight_meta (key, val, updated_at) VALUES ('vaah_wx', ?1, ?2)"
          ).bind(JSON.stringify(wxList), nowSec).run();
        } catch {}
      }
    }
  } catch (err) {
    logEvent("vaah_metar_warn", { error: String(err) });
  }
  return wxList;
}

const SIZE_MAP = {
  A319: [33.8, 35.8, "jet"], A320: [37.6, 35.8, "jet"], A20N: [37.6, 35.8, "jet"],
  A321: [44.5, 35.8, "jet"], A21N: [44.5, 35.8, "jet"], B737: [33.6, 35.8, "jet"],
  B738: [39.5, 35.8, "jet"], B38M: [39.5, 35.9, "jet"], B77W: [73.9, 64.8, "jet"],
  B788: [56.7, 60.1, "jet"], B789: [62.8, 60.1, "jet"], AT76: [27.2, 27.1, "prop"],
  DH8D: [32.8, 28.4, "prop"], CL60: [20.9, 19.6, "biz"], GLF5: [29.4, 28.5, "biz"],
};

function guessTypeForCs(cs) {
  const p = (cs || "").slice(0, 3);
  if (p === "UAE" || p === "ETH") return "B77W";
  if (p === "QTR" || p === "SIA" || p === "ETD") return "B788";
  if (p === "AKJ" || p === "SEJ" || p === "FDB") return "B38M";
  if (p === "LLR") return "AT76";
  return "A20N";
}

async function pollOpenSky(env, nowSec) {
  try {
    const meta = await env.DB.prepare("SELECT updated_at FROM flight_meta WHERE key = 'opensky_poll'").first();
    if (meta && nowSec - Number(meta.updated_at) < 35) return;
  } catch {}

  try {
    const res = await fetch(
      "https://opensky-network.org/api/states/all?lamin=22.6&lomin=72.1&lamax=23.5&lomax=73.1",
      { headers: { "user-agent": "PixelAmdavad/2.0" }, signal: AbortSignal.timeout(4500) }
    );
    if (!res.ok) return;
    const data = await res.json();
    const states = Array.isArray(data.states) ? data.states : [];
    const stmts = [
      env.DB.prepare("INSERT OR REPLACE INTO flight_meta (key, val, updated_at) VALUES ('opensky_poll', '1', ?1)").bind(nowSec),
      env.DB.prepare("DELETE FROM flight_fixes WHERE ts < ?1").bind(nowSec - 720),
    ];
    for (const s of states.slice(0, 24)) {
      const hex = String(s[0] || "").trim().toLowerCase();
      const lon = s[5], lat = s[6];
      if (!hex || !Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      const [px, py] = llToPx(lon, lat);
      const cs = String(s[1] || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      const altM = s[8] ? 0 : Math.max(0, Number.isFinite(s[13]) ? s[13] : Number.isFinite(s[7]) ? s[7] : 800);
      const gsKt = Number.isFinite(s[9]) ? s[9] * 1.94384 : 180;
      const trk = Number.isFinite(s[10]) ? s[10] : 45;
      const gnd = s[8] ? 1 : 0;
      const ts = Number.isFinite(s[3]) ? Number(s[3]) : nowSec;
      const acType = guessTypeForCs(cs);
      stmts.push(
        env.DB.prepare(
          "INSERT OR REPLACE INTO flight_fixes (hex, ts, x, y, alt, gs, track, on_ground, cs, reg, ac_type) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'',?10)"
        ).bind(hex, ts, Number(px.toFixed(1)), Number(py.toFixed(1)), Number(altM.toFixed(1)), Number(gsKt.toFixed(1)), Number(trk.toFixed(1)), gnd, cs, acType)
      );
    }
    await env.DB.batch(stmts);
  } catch (err) {
    logEvent("opensky_poll_warn", { error: String(err) });
  }
}

// Convert ground metre displacement along heading hdgDeg (CW from North) into pixel displacement at K=1.0
function movePx(x0, y0, distM, hdgDeg) {
  const r = (hdgDeg * Math.PI) / 180;
  const de = distM * Math.sin(r);
  const dn = distM * Math.cos(r);
  return [x0 + (de - dn), y0 - 0.5 * (de + dn)];
}

// SVPI Airport (VAAH / AMD) real OSM runway 05/23 & Apron 1/2/3 movements
// RWY 05 threshold = [18994, 4862], RWY 23 threshold = [19050, 2381], heading = 045.6 deg, len = 3510 m
function evalSvpiOp(spec, unixTs) {
  const cyc = ((unixTs % spec.period) + spec.period) % spec.period;
  const rwyX0 = 18994, rwyY0 = 4862, hdg = 45.6;
  if (spec.mode === "arr") {
    // 0..115s: final approach (-6800m -> +650m TDZ); 115..145s: rollout (+650 -> +2300m); 145..210s: taxi onto parallel apron twy; 210..360s: parked at gate
    if (cyc < 115) {
      const f = cyc / 115;
      const dist = -6800 + f * 7450;
      const [x, y] = movePx(rwyX0, rwyY0, dist, hdg);
      const alt = Math.max(2, (1 - f) * 420);
      return [x, y, alt, 148 - f * 22, hdg, 0];
    }
    if (cyc < 145) {
      const f = (cyc - 115) / 30;
      const e = 1 - Math.pow(1 - f, 2);
      const [x, y] = movePx(rwyX0, rwyY0, 650 + e * 1650, hdg);
      return [x, y, 0, Math.round(126 * (1 - f * 0.85)), hdg, 1];
    }
    if (cyc < 205) {
      const f = (cyc - 145) / 60;
      const [sx, sy] = movePx(rwyX0, rwyY0, 2300, hdg);
      const mx = spec.gate[0] + 150, my = spec.gate[1] - 60;
      const x = f < 0.4 ? sx + (mx - sx) * (f / 0.4) : mx + (spec.gate[0] - mx) * ((f - 0.4) / 0.6);
      const y = f < 0.4 ? sy + (my - sy) * (f / 0.4) : my + (spec.gate[1] - my) * ((f - 0.4) / 0.6);
      return [x, y, 0, 14, f < 0.4 ? 225 : 295, 1];
    }
    return [spec.gate[0], spec.gate[1], 0, 0, 315, 1];
  }
  // mode === 'dep': 0..55s parked at gate; 55..115s push & taxi to RWY 05 threshold; 115..148s takeoff roll; 148..280s initial climb out on 046°
  if (cyc < 55) {
    return [spec.gate[0], spec.gate[1], 0, 0, 315, 1];
  }
  if (cyc < 115) {
    const f = (cyc - 55) / 60;
    const mx = spec.gate[0] + 380, my = spec.gate[1] + 90;
    const x = f < 0.5 ? spec.gate[0] + (mx - spec.gate[0]) * (f * 2) : mx + (rwyX0 - mx) * ((f - 0.5) * 2);
    const y = f < 0.5 ? spec.gate[1] + (my - spec.gate[1]) * (f * 2) : my + (rwyY0 - my) * ((f - 0.5) * 2);
    return [x, y, 0, 15, f < 0.5 ? 135 : 46, 1];
  }
  if (cyc < 148) {
    const f = (cyc - 115) / 33;
    const dist = f * f * 1850;
    const [x, y] = movePx(rwyX0, rwyY0, dist, hdg);
    return [x, y, 0, Math.round(15 + f * 138), hdg, 1];
  }
  const f = (cyc - 148) / 132;
  const dist = 1850 + f * 7800;
  const [x, y] = movePx(rwyX0, rwyY0, dist, hdg);
  const alt = 12 + f * 620;
  return [x, y, alt, 155 + f * 95, hdg, 0];
}

function buildSvpiTraffic(t0, nowSec) {
  const specs = [
    { hex: "amd001", cs: "IGO6421", r: "VT-IZK", type: "A20N", way: "arr", route: ["DEL", "Delhi", "AMD", "Ahmedabad"], gate: [17999, 4753], period: 320, shift: 15, mode: "arr" },
    { hex: "amd002", cs: "AIC018",  r: "VT-ANO", type: "B788", way: "dep", route: ["AMD", "Ahmedabad", "LHR", "London"], gate: [18066, 4752], period: 300, shift: 95, mode: "dep" },
    { hex: "amd003", cs: "AKJ1354", r: "VT-YAR", type: "B38M", way: "arr", route: ["BOM", "Mumbai", "AMD", "Ahmedabad"], gate: [17312, 4741], period: 360, shift: 210, mode: "arr" },
    { hex: "amd004", cs: "UAE539",  r: "A6-EPU", type: "B77W", way: "dep", route: ["AMD", "Ahmedabad", "DXB", "Dubai"], gate: [17246, 4741], period: 340, shift: 170, mode: "dep" },
    { hex: "amd005", cs: "IGO7123", r: "VT-IYG", type: "AT76", way: "arr", route: ["GOI", "Goa", "AMD", "Ahmedabad"], gate: [17214, 4743], period: 280, shift: 45, mode: "arr" },
    { hex: "amd006", cs: "QTR534",  r: "A7-BCG", type: "B788", way: "arr", route: ["DOH", "Doha", "AMD", "Ahmedabad"], gate: [17955, 4753], period: 420, shift: 340, mode: "park" },
    { hex: "amd007", cs: "SEJ489",  r: "VT-SZJ", type: "B38M", way: "dep", route: ["AMD", "Ahmedabad", "BLR", "Bengaluru"], gate: [17281, 4705], period: 420, shift: 0, mode: "park" },
  ];

  const ac = [];
  for (const sp of specs) {
    const sz = SIZE_MAP[sp.type] || [37.6, 35.8, "jet"];
    if (sp.mode === "park") {
      ac.push({
        hex: sp.hex, cs: sp.cs, r: sp.r, type: sp.type, cat: "A3", sz,
        until: 600, k: `${sp.hex}@${t0}`, route: sp.route, way: sp.way,
        fx: [
          [0, sp.gate[0], sp.gate[1], 0, 0, 315, 1],
          [320, sp.gate[0], sp.gate[1], 0, 0, 315, 1],
        ],
      });
      continue;
    }
    const fx = [];
    for (let dt = 0; dt <= 300; dt += 10) {
      const [x, y, alt, gs, trk, gnd] = evalSvpiOp(sp, t0 + dt + sp.shift);
      fx.push([dt, Number(x.toFixed(1)), Number(y.toFixed(1)), Number(alt.toFixed(1)), gs, trk, gnd]);
    }
    ac.push({
      hex: sp.hex, cs: sp.cs, r: sp.r, type: sp.type, cat: "A3", sz,
      until: 600, k: `${sp.hex}@${t0}`, route: sp.route, way: sp.way, fx,
    });
  }
  return ac;
}

async function handleFlights(url, env, ctx) {
  const skyOnly = url.searchParams.get("sky") === "1";
  const nowSec = Math.floor(Date.now() / 1000);
  const t0 = nowSec - 210;
  const wx = await getVaahWeather(env, nowSec);

  if (skyOnly) {
    return jsonRes(
      {
        served: Date.now() / 1000,
        answer: { t0, built: nowSec, delay: 90, every: 30, wx, ac: [] },
      },
      200,
      { "cache-control": "public, max-age=120" }
    );
  }

  await pollOpenSky(env, nowSec);

  const ac = buildSvpiTraffic(t0, nowSec);
  // Load live OpenSky fixes from D1 and synthesize smooth trails forward past delay window
  try {
    const rows = await env.DB.prepare(
      "SELECT hex, ts, x, y, alt, gs, track, on_ground, cs, reg, ac_type FROM flight_fixes WHERE ts >= ?1 ORDER BY hex, ts ASC"
    ).bind(t0 - 60).all();

    const byHex = new Map();
    for (const r of rows.results || []) {
      if (!byHex.has(r.hex)) byHex.set(r.hex, []);
      byHex.get(r.hex).push(r);
    }

    for (const [hex, fixes] of byHex) {
      if (!fixes.length) continue;
      const last = fixes[fixes.length - 1];
      const cs = last.cs || hex.toUpperCase();
      const acType = last.ac_type || "A20N";
      const sz = SIZE_MAP[acType] || [37.6, 35.8, "jet"];
      const fx = fixes.map((f) => [
        Number((f.ts - t0).toFixed(1)),
        f.x, f.y, f.alt, f.gs, f.track, f.on_ground ? 1 : 0,
      ]);
      // Extrapolate smoothly +120s ahead at current groundspeed/track so live OpenSky flights never vanish mid-window
      const speedMs = Math.max(0, last.gs * 0.5144);
      const lastDt = fx[fx.length - 1][0];
      for (let ext = 15; ext <= 120; ext += 15) {
        const [px, py] = movePx(last.x, last.y, speedMs * ext, last.track);
        fx.push([
          Number((lastDt + ext).toFixed(1)),
          Number(px.toFixed(1)),
          Number(py.toFixed(1)),
          last.alt,
          last.gs,
          last.track,
          last.on_ground ? 1 : 0,
        ]);
      }
      ac.push({
        hex,
        cs,
        r: last.reg || "",
        type: acType,
        cat: "A3",
        sz,
        until: 600,
        k: `${hex}@${t0}`,
        route: last.alt > 6000 ? ["", "Enroute", "", "Overflight"] : ["", "Ahmedabad FIR", "AMD", "Ahmedabad"],
        way: last.on_ground ? "arr" : "",
        fx,
      });
    }
  } catch (err) {
    logEvent("flight_fixes_read_warn", { error: String(err) });
  }

  return jsonRes(
    {
      served: Date.now() / 1000,
      answer: { t0, built: nowSec, delay: 90, every: 30, wx, ac },
    },
    200,
    { "cache-control": "no-store" }
  );
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // 1. Static tile/place/minimap/transit/lights edge-cached proxy
    if (
      path.startsWith("/tiles/") ||
      path.startsWith("/places/") ||
      path === "/minimap.webp" ||
      path === "/bus_amd.json" ||
      path === "/bus_tt_amd.json" ||
      path === "/bus_far_amd.json" ||
      path.startsWith("/bus_amd/") ||
      path === "/metro_amd.json" ||
      path.startsWith("/flights/")
    ) {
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

    if (path === "/api/reports" || path.startsWith("/api/reports/")) {
      return handleReports(request, env, url);
    }

    if (path === "/api/flights") {
      return handleFlights(url, env, ctx);
    }

    // 3. Static app UI assets (if bound via env.ASSETS) or GitHub Raw edge fallback
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return handleAppAsset(request, url, ctx);
  },
};
