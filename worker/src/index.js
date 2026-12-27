/** Aapdu Amdavad · Worker assets, community features and observed transit feeds. */
const GH_PAGES_BASE = "https://bhargavmehta01.github.io/pixel-amdavad";
const GH_RAW_BASE = "https://raw.githubusercontent.com/bhargavmehta01/pixel-amdavad/8b60a010f496b823e6b215e192b53c95ca1199a3/site-tiles";
const GH_WEB_RAW_BASE = "https://raw.githubusercontent.com/bhargavmehta01/pixel-amdavad/8b60a010f496b823e6b215e192b53c95ca1199a3/web/public";
const GH_REPO_RAW = "https://raw.githubusercontent.com/bhargavmehta01/pixel-amdavad";
const GH_MANIFEST_URL = `${GH_REPO_RAW}/tiles-manifest/ai_cover.json`;
const AI_TILE_RE = /^\/tiles\/amdavad_ai_files\/(\d+)\/(\d+)_(\d+)\.webp$/;
const REV = "v10-131k-sr";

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

async function handleAiManifest(request, url, ctx, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}/ai_cover.json`, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    const resp = await fetch(GH_MANIFEST_URL, {
      headers: { "user-agent": "PixelAmdavad-Worker/3.0" },
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      const body = await resp.text();
      if (body.trimStart().startsWith("{")) {
        const headers = new Headers();
        headers.set("content-type", "application/json; charset=utf-8");
        headers.set("cache-control", "public, max-age=60");
        headers.set("access-control-allow-origin", "*");
        headers.set("x-ai-manifest-source", "tiles-manifest");
        const out = new Response(body, { status: 200, headers });
        ctx.waitUntil(cache.put(cacheKey, out.clone()));
        return out;
      }
    }
  } catch (err) {
    logEvent("manifest_upstream_error", { error: String(err) });
  }

  if (env.ASSETS) {
    const fallback = await env.ASSETS.fetch(new Request(new URL("/ai_cover.json", url.origin)));
    if (fallback.ok) {
      const headers = new Headers(fallback.headers);
      headers.set("content-type", "application/json; charset=utf-8");
      headers.set("cache-control", "public, max-age=30");
      headers.set("access-control-allow-origin", "*");
      headers.set("x-ai-manifest-source", "assets-fallback");
      return new Response(fallback.body, { status: 200, headers });
    }
  }
  return new Response("Not Found", { status: 404, headers: { "cache-control": "public, max-age=30" } });
}

async function handleTileProxy(request, url, ctx) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const cache = caches.default;
  const path = url.pathname;
  const aiMatch = path.match(AI_TILE_RE);

  if (aiMatch) {
    const [, lvl, colStr, rowStr] = aiMatch;
    const col = Number(colStr);
    const shard = ((col % 8) + 8) % 8;
    const vParam = url.searchParams.get("v") || REV;
    const cacheKey = new Request(`${url.origin}${path}?v=${encodeURIComponent(vParam)}`, { method: "GET" });
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    const origins = [
      { url: `${GH_REPO_RAW}/tiles-${shard}/tiles/${lvl}/${colStr}_${rowStr}.webp`, shard: `tiles-${shard}` },
      { url: `${GH_RAW_BASE}${path}?rev=${REV}`, shard: "legacy-raw" },
      { url: `${GH_PAGES_BASE}${path}?rev=${REV}`, shard: "legacy-pages" },
    ];
    for (const entry of origins) {
      try {
        const resp = await fetch(entry.url, {
          headers: { "user-agent": "PixelAmdavad-Worker/3.0" },
        });
        if (resp.ok) {
          const headers = new Headers();
          headers.set("content-type", "image/webp");
          headers.set("cache-control", "public, max-age=31536000, immutable");
          headers.set("access-control-allow-origin", "*");
          headers.set("x-tile-shard", entry.shard);
          const out = new Response(resp.body, { status: 200, headers });
          ctx.waitUntil(cache.put(cacheKey, out.clone()));
          return out;
        }
      } catch (err) {
        logEvent("tile_upstream_error", { upstream: entry.url, error: String(err) });
      }
    }
    return new Response("Not Found", { status: 404, headers: { "cache-control": "public, max-age=30" } });
  }

  const cacheKey = new Request(`${url.origin}${path}?rev=${REV}`, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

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

async function moderateMemory(env, id, text, author) {
  let decision = "approved";
  if (env.AI) {
    try {
      const prompt = [
        "Classify a user-submitted city memory pin for a public map of Ahmedabad.",
        'Reply ONLY with valid JSON: {"approve":true} or {"approve":false}.',
        "Reject hate speech, slurs, harassment, doxxing, explicit content, violence, or spam.",
        "Approve normal memories, heritage stories, food tips, or anecdotes in English or Gujarati.",
        `Author: ${author || "anonymous"}`,
        `Memory: ${text}`,
      ].join("\n");
      const out = await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", {
        messages: [{ role: "user", content: prompt }],
        max_tokens: 32,
        temperature: 0,
      });
      const raw = String(out?.response || "").toLowerCase();
      if (
        raw.includes('"approve":false') ||
        raw.includes('"approve": false') ||
        raw.startsWith("no") ||
        raw.includes("reject")
      ) {
        decision = "rejected";
      }
    } catch {
      decision = "approved";
    }
  }
  await env.DB.prepare("UPDATE memories SET status = ?1 WHERE id = ?2").bind(decision, id).run();
}

async function handleRepairs(url, env) {
  let cover = null;
  try {
    const r = await fetch(GH_MANIFEST_URL, {
      headers: { "user-agent": "PixelAmdavad-Worker/3.0" },
      signal: AbortSignal.timeout(4000),
    });
    if (r.ok) cover = await r.json();
  } catch {}
  if (!cover && env.ASSETS) {
    try {
      const r = await env.ASSETS.fetch(new Request(new URL("/ai_cover.json", url.origin)));
      if (r.ok) cover = await r.json();
    } catch {}
  }
  return jsonRes({
    ok: true,
    model: cover?.model || "flux2-klein-4b-mflux-q4",
    runtime: "apple-silicon-mlx",
    costUsd: 0,
    aiCover: "/ai_cover.json",
    stats: cover?.stats || null,
    shards: cover?.shards || 0,
    zones: cover?.zones || [
      { id: "pilot", label: "Central Walled City & Sabarmati Riverfront Showcase", cols: [73, 78], rows: [35, 39] },
    ],
    tileCounts: cover?.tiles
      ? Object.fromEntries(Object.entries(cover.tiles).map(([k, v]) => [k, v.length]))
      : {},
  });
}

async function handleMemories(request, env, url, ctx) {
  if (request.method === "GET") {
    const mineRaw = (url.searchParams.get("mine") || "").slice(0, 1200);
    const mineSet = new Set(mineRaw.split(",").map((s) => s.trim()).filter(Boolean));
    const rows = await env.DB.prepare(
      "SELECT id, x, y, lat, lng, text, author, year, flags, status, created_at " +
      "FROM memories WHERE hidden = 0 AND status != 'rejected' ORDER BY created_at DESC LIMIT 300"
    ).all();
    const memories = (rows.results || []).filter(
      (r) => !r.status || r.status === "approved" || mineSet.has(r.id)
    );
    return jsonRes({ memories });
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
      "INSERT INTO memories (id, x, y, lat, lng, text, author, year, token, flags, hidden, status, created_at) " +
      "VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, 0, 'pending', ?10)"
    ).bind(id, x, y, lat, lng, text, author, year, token, now).run();

    ctx?.waitUntil?.(moderateMemory(env, id, text, author));
    logEvent("memory_created", { id });
    return jsonRes({
      memory: { id, x, y, lat, lng, text, author, year, flags: 0, status: "pending", created_at: now },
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

  let wxList = [];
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

const clean = s => typeof s === "string" ? s.trim().slice(0,60) : "";
const inMap = (x,y) => x>=-16384 && y>=-8192 && x<49152 && y<24576;
const seconds = () => Math.floor(Date.now()/1000);

async function upstream(url, env) {
  const headers={"Accept":"application/json","User-Agent":"AapduAmdavad/1.0 (https://amdavad.mehtaghar.com)"};
  if(url===FIA.url)headers["X-Api-Key"]=env.FLYITALYADSB_API_KEY;
  if(url.startsWith("https://api.adsb.lol/") && env.ADSB_LOL_KEY)headers["x-api-key"]=env.ADSB_LOL_KEY;
  const response=await fetch(url,{headers,redirect:'manual',signal:AbortSignal.timeout(6500)});
  if(!response.ok)throw Error("upstream "+response.status);
  return response.json();
}

// Two short-lived fixed keys per edge. The second holds at most one
// earlier observation for each vehicle, never a trail or a prediction.
async function handleBuses(url,env,ctx) {
  const key=new Request(url.origin+"/api/buses?v=2");
  const history=new Request(url.origin+"/api/buses?v=2&history=1");
  const cache=caches.default;
  const cached=await cache.match(key);
  if(cached)return cached;
  try{
    const base="https://maps.reclaim.city/amts/rt/";
    const [feed,extra,prior]=await Promise.all([upstream(base+"vehicle_positions.json",env),
      upstream(base+"vehicles_info.json",env).catch(()=>null),
      cache.match(history).then(r=>r?.json()).catch(()=>null)]);
    const previous=new Map(prior?.version===feed.header?.feedVersion?
      (prior?.buses||[]).map(b=>[b.id,b]):[]);
    const t=seconds(), issued=Number(feed.header?.timestamp);
    if(!Number.isFinite(issued)||issued<t-180||issued>t+30||!Array.isArray(feed.entity))throw Error("stale feed");
    const details=Math.abs(extra?.t-issued)<45?extra.v:null;
    const buses=[];
    for(const {vehicle:b} of feed.entity){
      const fix=Number(b?.timestamp), pos=b?.position;
      if(!Number.isFinite(fix)||fix>t+5||fix<t-180||!Number.isFinite(pos?.latitude)||!Number.isFinite(pos.longitude))continue;
      const [x,y]=llToPx(pos.longitude,pos.latitude);
      if(!inMap(x,y))continue;
      const id=clean(b.vehicle?.id), info=details?.[id];
      const route=clean(b.trip?.routeId);
      if(!id||(!route&&!info?.route))continue;
      const name=clean(info?.route);
      const bus={id,route,name,next:clean(info?.next_stop),fix,
        fleet:clean(b.vehicle?.label),service:clean(info?.service),
        speed:Number.isFinite(pos.speed)&&pos.speed>=0&&pos.speed<=23?pos.speed:null,
        x:+x.toFixed(2),y:+y.toFixed(2),bearing:Number.isFinite(pos.bearing)?pos.bearing:null};
      const last=previous.get(id);
      if(last && (route||name) && name===last.name && route===last.route){
        const prev=last.fix===fix?last.prev:last;
        if(prev && prev.fix<fix && fix-prev.fix<=90 && t-prev.fix<=180){
          bus.prev={fix:prev.fix,x:prev.x,y:prev.y,bearing:prev.bearing};
        }
      }
      buses.push(bus);
    }
    const snapshot={issued,buses,version:feed.header.feedVersion};
    const response=jsonRes(snapshot,200,{"cache-control":"public,max-age=15"});
    ctx.waitUntil(Promise.all([cache.put(key,response.clone()),
      cache.put(history,jsonRes(snapshot,200,{"cache-control":"public,max-age=180"}))]));
    return response;
  }catch(error){
    logEvent("bus_feed_unavailable",{error:String(error)});
    return jsonRes({unavailable:true,buses:[]},503);
  }
}

// One refresh lease per provider across all viewers and all Cloudflare regions.
// adsb.fi is for personal, non-commercial sites only (set DISABLE_ADSB_FI=1
// to use only the ODbL source). adsb.lol's public tier allows 500 calls/day.
const FI={name:'adsb.fi',key:'adsb_fi_v1',interval:12,url:'https://opendata.adsb.fi/api/v3/lat/23.077/lon/72.635/dist/40'};
const LOL={name:'adsb.lol',key:'adsb_lol_v1',interval:185,url:'https://api.adsb.lol/v2/point/23.077/72.635/40'};
// Only a server-configured URL is eligible. No receiver endpoint, credentials,
// raw messages or receiver metadata are forwarded to a visiting browser.
// 10 s between globally leased requests = at most 267,840 in a 31-day month.
const FIA={name:'FlyItalyADSB',key:'amd_fia_v1',interval:10,url:'https://api.flyitalyadsb.com/v2/lat/23.077/lon/72.635/dist/80'};
const LOCAL={name:'readsb',key:'amd_readsb_v1',interval:5};
async function localAircraft(env){
  const url=new URL(env.AMD_RECEIVER_URL);
  if(url.protocol!=="https:" || url.username || url.password)throw Error("invalid receiver URL");
  const headers={Accept:"application/json"};
  if(env.AMD_RECEIVER_TOKEN)headers.Authorization="Bearer "+env.AMD_RECEIVER_TOKEN;
  const response=await fetch(url.href,{headers,redirect:"manual",signal:AbortSignal.timeout(3500)});
  if(!response.ok)throw Error("receiver unavailable");
  const {now,aircraft}=await response.json();
  return {now,ac:aircraft};
}
async function aircraft(env,now,provider){
  const db=env.DB;
  const {key}=provider;
  const previous=await db.prepare("SELECT val,updated_at FROM flight_meta WHERE key=?1").bind(key).first();
  const saved=previous && JSON.parse(previous.val);
  const interval=saved?.every??provider.interval;
  if(previous && now-previous.updated_at<interval){
    if(saved?.built===previous.updated_at)return saved;
    return now-previous.updated_at<9?{refreshing:true}:null;
  }
  // Bank unused checks during quiet hours. Spend at most 20 plus one per
  // 185 seconds elapsed in this UTC day (487 max, below the 500 daily limit).
  // Count attempts before fetching, including timeouts and non-200 responses.
  const day=Math.floor(now/86400), earned=Math.floor((now%86400)/LOL.interval);
  const budget=20+earned;
  const used=provider===LOL ? 1+(saved?.day===day?saved.used:
    (previous && Math.floor(previous.updated_at/86400)===day ? earned : 0)) : 0;
  if(used>budget)return saved?.built===previous?.updated_at?saved:null;
  const claim=JSON.stringify({day,used});
  // Compare the exact version read above. A concurrent update must invalidate
  // this claim even if it chose a different interval for the next observation.
  const acquired=previous
    ? await db.prepare("UPDATE flight_meta SET val=?1,updated_at=?2 WHERE key=?3 AND updated_at=?4")
        .bind(claim,now,key,previous.updated_at).run()
    : await db.prepare("INSERT OR IGNORE INTO flight_meta(key,val,updated_at) VALUES(?1,?2,?3)")
        .bind(key,claim,now).run();
  if(!acquired.meta.changes)return saved?.built && now-saved.built<=interval+9?saved:{refreshing:true};
  const raw=provider===LOCAL?await localAircraft(env):await upstream(provider.url,env);
  const timestamp=raw.now>1e11?raw.now/1000:raw.now;
  if(!Array.isArray(raw.ac)||!Number.isFinite(timestamp)||Math.abs(timestamp-now)>45)throw Error("invalid aircraft feed");
  const ac=[];
  const prior=new Map((saved?.ac||[]).map(t=>[t.hex,t]));
  for(const a of raw.ac){
    if(!Number.isFinite(a.lat)||!Number.isFinite(a.lon)||!Number.isFinite(a.seen_pos)||a.seen_pos<0||a.seen_pos>45)continue;
    const hex=clean(a.hex)?.toLowerCase();
    if(!/^[0-9a-f]{6}$/i.test(hex)||/^C/.test(a.category||"")||a.t==="TWR")continue;
    const [x,y]=llToPx(a.lon,a.lat);
    // Skip flagged military and privacy programme aircraft. Positions outside
    // the illustrated atlas belong only in the airport-centred 80 km inset.
    if((a.dbFlags & 13) || Math.hypot((a.lat-23.077)*110.75,(a.lon-72.635)*102.47)>80)continue;
    if(!inMap(x,y) && provider!==FIA)continue;
    const ground=a.alt_baro==="ground",ft=a.alt_geom??a.alt_baro;
    if(ground && (a.lon<72.613||a.lon>72.658||a.lat<23.059||a.lat>23.098))continue;
    if(!ground&&!Number.isFinite(ft))continue;
    const type=clean(a.t),gs=Number.isFinite(a.gs)?a.gs:null;
    const heading=[a.track,a.true_heading,a.mag_heading].find(Number.isFinite);
    const rate=a.geom_rate??a.baro_rate;
    ac.push({hex,cs:clean(a.flight)||hex.toUpperCase(),type,r:provider===FIA?undefined:clean(a.r),sz:SIZE_MAP[type],
      fix:Math.min(seconds(),timestamp-a.seen_pos),x,y,ground,gs,heading,
      vs:Number.isFinite(rate)?rate*.00508:null,alt:ground?0:ft*.3048});
  }
  // Keep only corroborated reports from this receiver network. A long gap
  // starts a new track. Never fabricate a taxi, takeoff, or arrival.
  for(const t of ac){
    const old=prior.get(t.hex);
    const history=old?.history?.filter(f=>f[0]>=now-105) || [];
    const last=history.at(-1)?.[0] || 0;
    if(t.fix<last){Object.assign(t,old);continue;}
    if(t.fix-last>45)history.length=0;
    if(t.fix>last)history.push([t.fix,t.x,t.y,t.alt,t.heading,t.gs,t.vs,t.ground]);
    t.history=history;
  }
  logEvent("aircraft_snapshot",{provider:provider.name,received:raw.ac.length,displayed:ac.length});
  // A 185-second gap is too long for motion. Follow a detected plane at
  // 12-second intervals only while there is spare capacity for paired fixes.
  // While the public quota has accumulated a large unused reserve, sample
  // quiet periods more frequently so a short arrival is less likely to be missed.
  let every=provider.interval;
  if(provider===LOL && used<budget){
    if(ac.length)every=12;
    else if(budget-used>20)every=45;
  }
  const snapshot={ac,built:now,every,day,used};
  await db.prepare("UPDATE flight_meta SET val=?1 WHERE key=?2 AND updated_at=?3")
    .bind(JSON.stringify(snapshot),key,now).run();
  return snapshot;
}

async function handleFlights(url,env){
  const now=seconds(), skyOnly=url.searchParams.get("sky")==="1";
  const providers=env.DISABLE_ADSB_FI==='1'?[LOL]:[FI,LOL];
  if(env.FLYITALYADSB_API_KEY)providers.unshift(FIA);
  if(env.AMD_RECEIVER_URL)providers.unshift(LOCAL);
  const [wx,...results]=await Promise.all([getVaahWeather(env,now),...(skyOnly?[]:
    providers.map(provider=>aircraft(env,now,provider).catch(error=>{
      logEvent("aircraft_unavailable",{provider:provider.name,error:provider===LOCAL?"receiver unavailable":String(error)});return null;
    })))]);
  const served=Date.now()/1000;
  const snapshots=results.map((snap,i)=>({snap,p:providers[i]}))
    .filter(({snap,p})=>snap && !snap.refreshing && served-snap.built<p.interval+15);
  const refreshing=results.some(s=>s?.refreshing) && !snapshots.length;
  const latest=new Map();
  for(const {snap,p} of snapshots)for(const plane of snap.ac){
    const previous=latest.get(plane.hex);
    if(served-plane.fix>(p===LOL?225:70) || previous?.fix>=plane.fix)continue;
    latest.set(plane.hex,{...plane,source:p.name});
  }
  const ac=[],regional=[];
  for(const a of latest.values())(inMap(a.x,a.y)?ac:regional).push(a);
  const source=ac[0]?.source||snapshots[0]?.p.name||providers[0].name;
  return jsonRes({served,answer:{wx,built:Math.max(...snapshots.map(({snap})=>snap.built),snapshots.length?0:now),t0:now,delay:0,
    every:Math.min(providers[0].interval,...snapshots.map(({snap,p})=>snap.every??p.interval)),
    sources:snapshots.map(({p})=>p.name),regional,source,refreshing,unavailable:!skyOnly&&!snapshots.length&&!refreshing,ac}},
    200,skyOnly?{"cache-control":"public, max-age=120"}:{"access-control-allow-origin":url.origin});

}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/ai_cover.json") {
      return handleAiManifest(request, url, ctx, env);
    }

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

    if (path === "/api/repairs") return handleRepairs(url, env);

    if (path === "/api/memories" || path.startsWith("/api/memories/")) {
      const flagMatch = path.match(/^\/api\/memories\/([^/]+)\/flag$/);
      if (flagMatch) return handleMemoryFlag(request, env, flagMatch[1]);
      return handleMemories(request, env, url, ctx);
    }

    if (path === "/api/reports" || path.startsWith("/api/reports/")) {
      return handleReports(request, env, url);
    }

    if (path === "/api/buses") return handleBuses(url, env, ctx);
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
