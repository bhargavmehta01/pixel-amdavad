/**
 * Aapdu Amdavad — Core OpenSeadragon Dual-Layer Deep-Zoom Viewer
 * Inspired by pixelchennai.com (@rcdexta, MIT) with bilingual EN/GU support,
 * Van Wijk & Nuij smooth camera flights, decluttered pins, search, and presence.
 */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  };

  const I18N = {
    en: {
      searchPh: "Search places, streets & food",
      places: "Places",
      trails: "Trails",
      metro: "Metro",
      bus: "Buses",
      rail: "Railways",
      flights: "Flights",
      mood: "Mood",
      eras: "Eras",
      dice: "Surprise",
      secrets: "Secrets",
      postcard: "Postcard",
      sound: "Sound",
      memories: "Memories",
      labels: "Labels",
      layer: "AI Art",
      layerAi: "AI Art",
      layerPlain: "Illustrated",
      layerPlan: "Blueprint",
      share: "Share",
      report: "Report",
      about: "About",
      lang: "ગુજ",
      full: "Full",
      allCats: "All",
      openNow: "Usually open (IST)",
      closedNow: "Usually closed",
      center: "Center here",
      copied: "Link copied to clipboard",
      focusHint: "Focus mode — click the map again to bring controls back",
      hereNow: "here now",
      visitor: "visitor",
      visitors: "visitors",
      close: "Close",
      aboutH: "About Aapdu Amdavad",
      aboutSub: "આપણું અમદાવાદ",
      noResults: "No matching place, street, or landmark found.",
      outsidePrefix: "Outside map bounds · ",
    },
    gu: {
      searchPh: "સ્થળ, પોળ કે ખાણીપીણી શોધો",
      places: "સ્થળો",
      trails: "હેરિટેજ પથ",
      metro: "મેટ્રો",
      bus: "બસ",
      rail: "રેલવે",
      flights: "ફ્લાઇટ્સ",
      mood: "માહોલ",
      eras: "યુગ",
      dice: "આશ્ચર્ય",
      secrets: "રહસ્યો",
      postcard: "પોસ્ટકાર્ડ",
      sound: "અવાજ",
      memories: "યાદો",
      labels: "નામો",
      layer: "AI કલા",
      layerAi: "AI કલા",
      layerPlain: "ચિત્ર નકશો",
      layerPlan: "બ્લુપ્રિન્ટ",
      share: "શેર",
      report: "સૂચન",
      about: "માહિતી",
      lang: "EN",
      full: "પૂર્ણ",
      allCats: "બધા",
      openNow: "સામાન્ય રીતે ખુલ્લું (IST)",
      closedNow: "સામાન્ય રીતે બંધ",
      center: "કેન્દ્રિત કરો",
      copied: "લિંક કોપી થઈ ગઈ",
      focusHint: "ફોકસ મોડ — મેનૂ પાછું લાવવા નકશા પર ક્લિક કરો",
      hereNow: "અહીં છે",
      visitor: "મુલાકાતી",
      visitors: "મુલાકાતીઓ",
      close: "બંધ કરો",
      aboutH: "આપણું અમદાવાદ વિશે",
      aboutSub: "Aapdu Amdavad",
      noResults: "કોઈ સ્થળ કે રસ્તો મળ્યો નહીં.",
      outsidePrefix: "નકશાની બહાર · ",
    },
  };

  const urlQ = new URLSearchParams(location.search);
  let lang = urlQ.get("lang") || store.get("pa-lang") || (navigator.language?.startsWith("gu") ? "gu" : "en");
  if (lang !== "en" && lang !== "gu") lang = "en";
  document.documentElement.lang = lang;

  const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
  const pname = (p) => (lang === "gu" && p.gu ? p.gu : p.name);
  const pother = (p) => (lang === "gu" ? p.name : p.gu || "");

  const ICONS = {
    places: '<svg viewBox="0 0 24 24"><path d="M12 21s-6-5.5-6-11a6 6 0 1 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/></svg>',
    trails: '<svg viewBox="0 0 24 24"><path d="M4 18c4-2 4-8 8-8s4 6 8 4"/><circle cx="4" cy="18" r="2"/><circle cx="20" cy="14" r="2"/></svg>',
    metro: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 12h14M8 21l2-3M16 21l-2-3"/><circle cx="9" cy="15" r="1"/><circle cx="15" cy="15" r="1"/></svg>',
    rail: '<svg viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="15" rx="4"/><path d="M5 10h14M8 17l-4 5m12-5 4 5M7 20h10M9 13h.4m5.6 0h.4"/></svg>',
    bus: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="14" rx="2"/><path d="M4 11h16M7 20v-2M17 20v-2"/></svg>',
    flights: '<svg viewBox="0 0 24 24"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>',
    mood: '<svg viewBox="0 0 24 24"><path d="M12 3l6 6-6 9-6-9z"/><path d="M12 18c0 2 1 3 3 3"/></svg>',
    eras: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    dice: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.2" fill="currentColor"/><circle cx="15" cy="9" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="9" cy="15" r="1.2" fill="currentColor"/><circle cx="15" cy="15" r="1.2" fill="currentColor"/></svg>',
    secrets: '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.4 6 .9-4.3 4.2 1 6-5.3-2.8-5.3 2.8 1-6-4.3-4.2 6-.9z"/></svg>',
    postcard: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10.5" r="1.5"/><path d="m21 15-5-5-9 9"/></svg>',
    sound: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    memories: '<svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/></svg>',
    labels: '<svg viewBox="0 0 24 24"><path d="M4 7V4h16v3M9 20h6M12 4v16"/></svg>',
    layer: '<svg viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
    share: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>',
    report: '<svg viewBox="0 0 24 24"><path d="M4 21V4h11l-1 4 4 2-4 2v4H4"/></svg>',
    about: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>',
    full: '<svg viewBox="0 0 24 24"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    left: '<svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>',
    right: '<svg viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg>',
    chev: '<svg viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg>',
    search: '<svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  };

  const TOOLS = [
    ["places", "P"],
    ["trails", "W"],
    ["metro", "M"],
    ["bus", "B"],
    ["rail", "R"],
    ["flights", "T"],
    ["mood", "G"],
    ["eras", "E"],
    ["dice", "D"],
    ["secrets", "H"],
    ["postcard", "C"],
    ["sound", "S"],
    ["memories", ""],
    ["labels", "N"],
    ["layer", "L"],
    ["lang", ""],
    ["share", ""],
    ["report", ""],
    ["full", "F"],
    ["about", ""],
  ];

  const toolsNav = $(".tools");
  const toolEls = {};
  for (const [id, key] of TOOLS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tool";
    b.dataset.tool = id;
    b.title = key ? `${t(id)} (${key})` : t(id);
    b.innerHTML = `${ICONS[id] || ""}<span>${t(id)}</span>`;
    toolsNav.appendChild(b);
    toolEls[id] = b;
  }

  const dock = $(".dock");
  dock.hidden = true;
  dock.style.display = "none";
  const strip = $(".strip");
  const results = $("#results");
  const input = $("#q");
  input.placeholder = t("searchPh");

  const LOGICAL_W = 32768;
  const v = OpenSeadragon({
    id: "map",
    showNavigationControl: false,
    crossOriginPolicy: "Anonymous",
    gestureSettingsMouse: { clickToZoom: false, dblClickToZoom: true },
    gestureSettingsTouch: { pinchToZoom: true, clickToZoom: false },
    animationTime: 0.7,
    blendTime: 0.15,
    maxZoomPixelRatio: 0.74,
    minZoomLevel: Math.max(.5, innerHeight / innerWidth),
    constrainDuringPan: true,
    visibilityRatio: 1,
    tileSources: [false,true].map(plan=>({
      tileSource:atlasSource(plan),width:2,x:-.5,y:-.25,opacity:plan?0:1,
    })),
    imageLoaderLimit: 10,
    maxImageCacheCount: 240,
    minPixelRatio: 0.68,
    imageSmoothingEnabled: true,
  });
  window.viewer = v;
  v.addHandler("resize",()=>{
    v.viewport.minZoomLevel=Math.max(.5,innerHeight/innerWidth);
    v.viewport.applyConstraints(true);
  });

  const toVp = (x, y) => new OpenSeadragon.Point(x / LOGICAL_W, y / LOGICAL_W);
  const fromVp = (pt) => ({ x: pt.x * LOGICAL_W, y: pt.y * LOGICAL_W });
  const elemToLogical = (pos) => fromVp(v.viewport.viewerElementToViewportCoordinates(pos));

  let D = null;
  let S = null;
  let opened = false;
  const aiPreview = urlQ.get("ai") === "1";
  let layerMode = aiPreview ? "ai" : "plain"; // "ai" | "plain" | "plan"
  let aiHasTiles = false;
  let aiLayerItem = null;
  let aiOn = true;
  let labelsOn = store.get("pa-labels") !== "off";
  let current = null;
  let activeCat = "all";
  let activeEpoch = "all";
  let spotPin = null;

  let baseLayerItem = null;
  let planLayerItem = null;
  const baseItem = () => baseLayerItem || v.world.getItemAt(0);
  const planItem = () => planLayerItem || v.world.getItemAt(v.world.getItemCount() - 1);

  let aiCoverSig = "";
  let aiLastPoll = 0;

  function mountOrSwapAiCover(cover, sig) {
    const tileEntries = Object.entries(cover?.tiles || {});
    if (!tileEntries.some(([, arr]) => Array.isArray(arr) && arr.length > 0)) return;
    const aiTileSets = {};
    for (const [lvl, keys] of tileEntries) {
      aiTileSets[Number(lvl)] = new Set(keys);
    }
    const tileRevs = cover.rv || {};
    const mountAiLayer = () => {
      if (!baseLayerItem && v.world.getItemAt(0)) baseLayerItem = v.world.getItemAt(0);
      if (!planLayerItem) {
        const last = v.world.getItemAt(v.world.getItemCount() - 1);
        if (last && last !== aiLayerItem) planLayerItem = last;
      }
      const aiSource = new OpenSeadragon.TileSource({
        width: cover.width || 262144,
        height: cover.height || 131072,
        tileSize: cover.tileSize || 512,
        tileOverlap: 0,
        minLevel: cover.minLevel || 11,
        maxLevel: cover.maxLevel || 18,
      });
      aiSource.tileExists = (level, x, y) => Boolean(aiTileSets[level]?.has(`${x}_${y}`));
      aiSource.getTileUrl = (level, x, y) => {
        const k = `${x}_${y}`;
        if (!aiTileSets[level]?.has(k)) return "";
        const ver =
          level <= 16
            ? cover.rev || cover.updatedAt || cover.version || 4
            : tileRevs[`${level}/${k}`] || cover.version || 4;
        return `/tiles/amdavad_ai_files/${level}/${k}.webp?v=${ver}`;
      };
      v.addTiledImage({
        tileSource: aiSource,
        width: 1,
        x: 0,
        y: 0,
        index: aiLayerItem ? 2 : 1,
        opacity: layerMode === "ai" ? computeAiOpacity() : 0,
        success(ev) {
          const prev = aiLayerItem;
          aiLayerItem = ev.item;
          aiHasTiles = true;
          aiCoverSig = sig;
          if (prev && prev !== aiLayerItem) {
            v.world.removeItem(prev);
            v.world.setItemIndex(aiLayerItem, 1);
          }
          syncLayerState();
        },
      });
    };
    if (v.world.getItemCount() >= 2) {
      mountAiLayer();
    } else {
      v.addOnceHandler("open", mountAiLayer);
    }
  }

  function pollAiCover() {
    aiLastPoll = Date.now();
    fetch("/ai_cover.json", { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((cover) => {
        if (!cover?.tiles) return;
        const count = Object.values(cover.tiles).reduce(
          (a, b) => a + (Array.isArray(b) ? b.length : 0),
          0
        );
        if (!count) return;
        const sig = `${cover.updatedAt || 0}:${cover.rev || 0}:${cover.maxLevel || 17}:${count}`;
        if (sig && sig !== aiCoverSig) mountOrSwapAiCover(cover, sig);
      })
      .catch(() => {});
  }

  if (aiPreview) {
    pollAiCover();
    setInterval(() => {
      if (!document.hidden) pollAiCover();
    }, 90000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && Date.now() - aiLastPoll > 90000) pollAiCover();
    });
  }

  function ll2px(lon, lat) {
    if (!D || !D.geo) return [16384, 8192];
    const g = D.geo;
    const dl = lon - g.c0[0];
    const da = lat - g.c0[1];
    const vec = [1, dl, da, dl * dl, dl * da, da * da];
    const dot = (c) => c.reduce((acc, w, i) => acc + w * vec[i], 0);
    return [dot(g.fx), dot(g.fy)];
  }

  function px2ll(x, y) {
    if (!D || !D.geo) return [72.58, 23.026];
    const g = D.geo;
    const dx = (x - g.p0[0]) / 10000;
    const dy = (y - g.p0[1]) / 10000;
    const vec = [1, dx, dy, dx * dx, dx * dy, dy * dy];
    const dot = (c) => c.reduce((acc, w, i) => acc + w * vec[i], 0);
    return [dot(g.glo), dot(g.gla)];
  }

  function covered(lng,lat){
    if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat-23)>1||Math.abs(lng-72.6)>1)return false;
    const [x,y]=ll2px(lng,lat);
    return x>=-16384&&x<49152&&y>=-8192&&y<24576;
  }
  function centre() {
    if (!baseItem()) return [16384, 8192, 1];
    const pt = fromVp(v.viewport.getCenter(true));
    return [pt.x, pt.y, v.viewport.getZoom(true)];
  }

  let flight = 0;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const stopFly = () => { cancelAnimationFrame(flight); flight = 0; };

  function glide(c1, w1) {
    const c0 = v.viewport.getCenter(true);
    const w0 = 1 / v.viewport.getZoom(true);
    const R = 1.42, R2 = R * R;
    const dx = c1.x - c0.x, dy = c1.y - c0.y, d = Math.hypot(dx, dy);
    let S_arc, at;
    if (d * R2 < 1e-6 * w0) {
      S_arc = Math.log(w1 / w0) / R;
      at = (t) => [t, w0 * Math.exp(R * t * S_arc)];
    } else {
      const r = (w, k) => {
        const b = (w1 * w1 - w0 * w0 + k * R2 * R2 * d * d) / (2 * w * R2 * d);
        return Math.log(Math.sqrt(b * b + 1) - b);
      };
      const r0 = r(w0, 1), r1 = r(w1, -1);
      const ch = Math.cosh(r0), sh = Math.sinh(r0);
      S_arc = (r1 - r0) / R;
      at = (t) => {
        const q = R * t * S_arc + r0;
        return [(w0 / (R2 * d)) * (ch * Math.tanh(q) - sh), (w0 * ch) / Math.cosh(q)];
      };
    }
    const ms = Math.max(900, Math.min(3400, Math.abs(S_arc) * 760));
    const t0 = performance.now();
    const ease = (t) => 0.5 - Math.cos(Math.PI * t) / 2;
    const step = (now) => {
      const u_t = Math.min(1, (now - t0) / ms);
      const [u, w] = u_t < 1 ? at(ease(u_t)) : [1, w1];
      v.viewport.zoomTo(1 / w, null, true);
      v.viewport.panTo(new OpenSeadragon.Point(c0.x + u * dx, c0.y + u * dy), true);
      flight = u_t < 1 ? requestAnimationFrame(step) : 0;
      if (!flight) writeUrl();
    };
    flight = requestAnimationFrame(step);
  }

  for (const ev of ["canvas-press", "canvas-scroll", "canvas-pinch", "canvas-key"]) {
    v.addHandler(ev, stopFly);
  }

  function flyTo(x, y, z = 4.2, instant = false, place = null) {
    if (!baseItem()) return;
    z=Math.max(v.viewport.getMinZoom(), Math.min(z,v.viewport.getMaxZoom()));
    const pt = toVp(x, y);
    const W = v.container.clientWidth || innerWidth;
    const dw = innerWidth > 760 && !dock.hidden ? 390 : 0;
    const sh = innerWidth<=760 && !dock.hidden ? Math.min(dock.offsetHeight+28,innerHeight*.43) : !strip.hidden ? strip.offsetHeight + 12 : 0;
    // Never let UI offsets fling a low-zoom mobile overview outside the city.
    const transit = ["bus","rail","airport"].includes(dock.dataset.mode);
    let offset = transit ? Math.max(0,sh/2-20) : Math.min(sh/2, z*W*.065);
    if(place && innerWidth<=760 && !dock.hidden){
      // Share the visible band between the search bar and the bottom sheet.
      // Leave space for the pin above the roof and for the base below its point.
      const top=164, bottom=dock.offsetTop-10, height=Math.max(1,bottom-top);
      const limit=Math.min(innerHeight*.32,height*.76)/place.clearance;
      z=Math.max(v.viewport.getMinZoom(),Math.min(z,limit*LOGICAL_W/W));
      const lift=z*W/LOGICAL_W*place.clearance;
      offset=innerHeight/2-(top+bottom+lift*.72)/2;
    }
    const c = new OpenSeadragon.Point(pt.x - Math.min(dw/2/(z*W),.14), pt.y + offset/(z*W));
    stopFly();
    const hw=.5/z, hh=hw*innerHeight/W;
    c.x=Math.max(-.5+hw,Math.min(1.5-hw,c.x));
    c.y=Math.max(-.25+hh,Math.min(.75-hh,c.y));
    if (!instant && !calm.matches) return glide(c, 1 / z);
    v.viewport.zoomTo(z, null, true);
    v.viewport.panTo(c, true);
  }

  // Keep image smoothing enabled for clean, non-pixelated rendering
  function updateSmooth() {
    if (v.drawer?.setImageSmoothingEnabled) v.drawer.setImageSmoothingEnabled(true);
  }
  v.addHandler("zoom", updateSmooth);

  // Toast
  let toastT = 0;
  function toast(msg, ms = 2400) {
    const el = $(".toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove("show"), ms);
  }

  // IST Open/Close check
  function istHour() {
    const now = new Date();
    const utcMin = now.getUTCHours() * 60 + now.getUTCMinutes();
    const istMin = (utcMin + 330) % 1440;
    const dayUtc = now.getUTCDay();
    const dayShift = utcMin + 330 >= 1440 ? 1 : 0;
    const istDay = (dayUtc + dayShift + 6) % 7; // 0=Mon..6=Sun
    return { hour: istMin / 60, day: istDay };
  }

  function isOpenNow(p) {
    if (["subhash-bridge","isro-sac","harkunvar-haveli","sidi-bashir-minars"].includes(p.slug)) return null;
    if (p.openH === 0 && p.closeH === 24) return null;
    const { hour, day } = istHour();
    if (Array.isArray(p.closedDays) && p.closedDays.includes(day)) return false;
    if (p.closeH > p.openH) return hour >= p.openH && hour < p.closeH;
    return hour >= p.openH || hour < p.closeH; // crosses midnight (e.g. Manek Chowk)
  }

  // Road labels & decluttered pins
  const roadLayer = document.createElement("div");
  roadLayer.className = "roads";
  $("#map").appendChild(roadLayer);
  const categoryIcons = {
    heritage:'<path d="M3 20h18M5 20V9h14v11M10 20v-4a2 2 0 014 0v4M7 9q0-4 5-6 5 2 5 6M3 9h18"/>',
    food:'<path d="M5 9h13v5a6 6 0 01-6 6h-1a6 6 0 01-6-6zM18 10h1a3 3 0 010 6h-2M9 6V3m5 3V3"/>',
    waterfront:'<path d="M2 10q2 2 5 0t5 0 5 0 5 0M2 15q2 2 5 0t5 0 5 0 5 0M2 20q2 2 5 0t5 0 5 0 5 0M8 6a4 4 0 018 0"/>',
    landmarks:'<path d="M3 20h18M5 20V5l9-2v17m0-11h5v11M9 8h1m-1 4h1m-1 4h1"/>',
    areas:'<path d="M3 12l9-8 9 8M6 10v10h12V10M10 20v-6h4v6"/>'
  };
  const highlights = ['atal-bridge','kankaria-lake','bhadra-fort','law-garden-khau-gali','sabarmati-ashram','jama-masjid','narendra-modi-stadium','sanskar-kendra','sarkhej-roza','iim-ahmedabad','manek-chowk','kalupur-railway-station'];
  const PRI = { heritage: 0, waterfront: 1, food: 1, landmarks: 1, areas: 2 };

  function drawRoads(kept) {
    window.paStreets?.draw(roadLayer, kept, labelsOn && opened, lang, v);
  }

  let declT = 0;
  function declutter() {
    if (!D || !D.places[0]?.pin) return;
    const kept = $$(".weather,.brand,.topright,.rail,.explore,.actions,.mini,.dock,.strip,#daily").filter(el=>!el.hidden).map(el=>{
      const r=el.getBoundingClientRect();
      return [r.left-8,r.top-8,r.right+8,r.bottom+8];
    });
    const density = centre()[2]*innerWidth/LOGICAL_W;
    const rank = p=>highlights.includes(p.slug) ? highlights.indexOf(p.slug) : 20 + PRI[p.cat];
    const order = [...D.places].sort((a, b) => (b === current) - (a === current) || rank(a) - rank(b) || a.n - b.n);
    for (const p of order) {
      const point=v.viewport.pixelFromPoint(toVp(p.x,p.y),true);
      const room=Math.max(0,point.y-(innerWidth<=760?160:122));
      const lift=Math.min(room,innerHeight*.32, density * p.clearance);
      p.pin.style.setProperty("--lift",lift.toFixed(1)+"px");
    }
    for (const p of order) {
      const matchEpoch = activeEpoch === "all" || p.epoch === activeEpoch;
      const matchCat = byCategory(p);
      p.pin.classList.toggle("dim", !(matchEpoch && matchCat));

      const r = p.pin.getBoundingClientRect();
      const gap = density < .25 ? 18 : 8;
      const box = [r.left - gap, r.top - gap, r.right + gap, r.bottom + 6 + parseFloat(p.pin.style.getPropertyValue("--lift"))];
      const hit = p !== current && (!labelsOn || !matchCat || !matchEpoch ||
        (density < .18 && !highlights.includes(p.slug) && activeCat==="all" && activeEpoch==="all") ||
        r.left<4 || r.right>innerWidth-4 || r.top<5 || r.bottom>innerHeight-4 || kept.some((k) => box[0] < k[2] && box[2] > k[0] && box[1] < k[3] && box[3] > k[1]));
      p.pin.classList.toggle("hide", hit);
      const tab=hit||!labelsOn?-1:0;
      if(p.pin.tabIndex!==tab)p.pin.tabIndex=tab;
      if (!hit) kept.push(box);
    }
    drawRoads(kept);
  }
  v.addHandler("update-viewport", () => {
    cancelAnimationFrame(declT);
    declT = requestAnimationFrame(declutter);
    updateMini();
  });

  // URL Sync
  function writeUrl() {
    if (!D || !opened || flight) return;
    // The first camera update can run before deferred flights.js reads the URL.
    if (!window.icFlights && urlQ.get("flights") === "1") return;
    if (dock.dataset.mode === "airport") {
      history.replaceState(null, "", location.pathname + "?flights=1");
      return;
    }
    const [x, y, z] = centre();
    const [lon, lat] = px2ll(x, y);
    const next = current ? `#${current.slug}` : activeCat==="shared" ? "?picks="+encodeURIComponent([...shared].join(",")) : `?lat=${lat.toFixed(5)}&lng=${lon.toFixed(5)}&zoom=${z.toFixed(2)}`;
    history.replaceState(null, "", location.pathname + next);
  }
  v.addHandler("animation-finish", writeUrl);

  // Dock helpers
  function showDock(html, mode) {
    if (mode!=="trails") window.paTrails?.dismiss();
    if (mode!=="place" && current) {
      current.pin?.classList.remove("on");
      current=null;
    }
    const was = !dock.hidden;
    dock.innerHTML = html;
    if (mode) dock.dataset.mode = mode;
    else delete dock.dataset.mode;
    dock.style.display = "";
    dock.hidden = false;
    document.body.classList.add("dock-open");
    if (mode === "airport") writeUrl();
    if (was) return;
    dock.classList.add("enter");
    requestAnimationFrame(() => requestAnimationFrame(() => dock.classList.remove("enter")));
  }

  function closeDock() {
    current?.pin?.classList.remove("on");
    current = null;
    dock.hidden = true;
    dock.style.display = "none";
    delete dock.dataset.mode;
    document.body.classList.remove("dock-open");
    window.paTrails?.dismiss();
    window.dispatchEvent(new CustomEvent("pa-close"));
    writeUrl();
  }
  dock.addEventListener("click", (e) => {
    if (e.target.closest('[data-act="close"]')) closeDock();
  });

  // A shared collection is read-only. Only an explicit Save changes this browser's list.
  const pick = (en,gu) => lang === "gu" ? gu : en;
  const saved = new Set((store.get("pa-saved") || "").split(",").filter(Boolean));
  const shared = new Set((urlQ.get("picks") || "").split(",").slice(0,100).filter(Boolean));
  const thumb = p => "/overview/thumb/" + p.slug + ".webp";
  const large = p => "/overview/large/" + p.slug + ".webp";
  const byCategory = p => activeCat === "all" || activeCat === p.cat ||
    (activeCat === "saved" && saved.has(p.slug)) || (activeCat === "shared" && shared.has(p.slug));

  function collection() {
    const items = D.places.filter(p => byCategory(p) && (activeEpoch === "all" || p.epoch === activeEpoch));
    const list = activeCat === "saved" ? [...saved] : activeCat === "shared" ? [...shared] : null;
    if (list) items.sort((a,b) => list.indexOf(a.slug) - list.indexOf(b.slug));
    return items;
  }

  function nearby(p) {
    // Approximate great-circle distance between map pins, independent of camera projection.
    return D.places.filter(q => q !== p && q.cat !== "areas").map(q => {
      const rad = Math.PI / 180;
      const dx = (q.lng-p.lng)*Math.cos((p.lat+q.lat)*rad/2);
      const metres = Math.hypot(q.lat-p.lat,dx)*rad*6371000;
      return {q, metres};
    }).sort((a,b) => a.metres-b.metres).slice(0,3).map(({q,metres}) => {
      const distance = metres<1000 ? Math.max(10,Math.round(metres/10)*10)+pick(" m"," મી") :
        (metres/1000).toFixed(1)+pick(" km"," કિમી");
      return `<button class="near" data-near="${q.n}" type="button">
        <img alt="" loading="lazy" src="${thumb(q)}"><span>${esc(pname(q))}</span><small>${distance}</small>${ICONS.right}
      </button>`;
    }).join("");
  }

  const gallery = $("#gallery");
  let slides = [], pageIndex = 0;
  function slide(delta) {
    pageIndex = (pageIndex + delta + slides.length) % slides.length;
    const p = slides[pageIndex];
    const img = $("img",gallery);
    img.alt = pname(p);
    img.src = large(p);
    $("small",gallery).textContent = (pageIndex+1)+" / "+slides.length+"   ·   "+p.area;
    $("#gallery-name").textContent = pname(p);
  }
  function openGallery(p) {
    slides = collection();
    if (!slides.includes(p)) slides = D.places;
    pageIndex = slides.indexOf(p);
    const buttons = {close:[ICONS.x,t("close")],prev:[ICONS.left,pick("Previous","પાછળ")],
      next:[ICONS.right,pick("Next","આગળ")],visit:["",pick("View on map","નકશા પર જુઓ")]};
    for (const [action,[icon,label]] of Object.entries(buttons)) {
      const b = $('[data-gallery="'+action+'"]', gallery);
      b.innerHTML = icon || label;
      b.setAttribute("aria-label",label);
    }
    $(".step",gallery).hidden = slides.length<2;
    slide(0);
    gallery.showModal();
  }
  gallery.addEventListener("click", e => {
    const action = e.target.closest("button")?.dataset.gallery;
    if (action==="prev" || action==="next") slide(action==="prev"?-1:1);
    if (e.target===gallery || action==="close" || action==="visit") gallery.close();
    if (action==="visit") openPlace(slides[pageIndex]);
  });
  gallery.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key==="ArrowLeft" || e.key==="ArrowRight") slide(e.key==="ArrowLeft"?-1:1);
  });
  let swipe;
  gallery.addEventListener("touchstart", e => {swipe=e.touches.length===1?e.touches[0]:null;}, {passive:true});
  gallery.addEventListener("touchend", e => {
    if (!swipe) return;
    const dx=e.changedTouches[0].clientX-swipe.clientX, dy=e.changedTouches[0].clientY-swipe.clientY;
    if (Math.abs(dx)>48 && Math.abs(dx)>Math.abs(dy)*1.5) slide(dx<0?1:-1);
    swipe=null;
  }, {passive:true});

  // Places Strip
  function renderStrip() {
    if (!D) return;
    const cats = [["all", t("allCats")], ...Object.entries(D.cats).map(([k, v]) => [k, lang === "gu" ? v[1] : v[0]])];
    cats.splice(1,0,["saved",pick("Saved","સાચવેલ")+" · "+saved.size]);
    if (shared.size) cats.splice(1,0,["shared",pick("Shared picks","મળેલી યાદી")]);
    const items = collection();
    const empty = activeCat==="saved" && !saved.size
      ? pick("Tap Save on a place card to start your list.","યાદી બનાવવા સ્થળના કાર્ડ પર સાચવો દબાવો.")
      : pick("No places in this era.","આ યુગમાં કોઈ સ્થળ નથી.");

    strip.innerHTML = `
      <div class="strip-filters">
        ${activeCat==="saved" && items.length ? `<button class="cat-pill share-picks">${pick("Copy list link","યાદીની લિંક કૉપી કરો")}</button>`:""}
        ${cats.map(([k, label]) => `<button type="button" class="cat-pill ${activeCat === k ? "on" : ""}" data-cat="${k}">${esc(label)}</button>`).join("")}
      </div>
      <div class="strip-inner">
        <button class="strip-go" type="button" data-dir="-1" aria-label="Earlier">${ICONS.left}</button>
        <ol class="strip-row">
          ${items.length?"":`<li class="empty-places">${empty}</li>`}
          ${items.map((p) => `
            <li>
              <button class="pc" type="button" data-n="${p.n}" aria-current="${current && current.n === p.n ? "true" : "false"}">
                <img src="${thumb(p)}" alt="" loading="lazy" width="72" height="54">
                <span class="pc-t">
                  <span class="num">#${p.n} · ${esc(p.era)}</span>
                  <b>${esc(pname(p))}</b>
                  <span>${esc(pother(p))}</span>
                </span>
              </button>
            </li>
          `).join("")}
        </ol>
        <button class="strip-go" type="button" data-dir="1" aria-label="Later">${ICONS.right}</button>
      </div>
    `;
  }

  function showPlaces() {
    if (!D) return;
    renderStrip();
    const was = !strip.hidden;
    strip.hidden = false;
    document.body.classList.add("strip-open");
    toolEls.places.setAttribute("aria-pressed", "true");
    if (was) return;
    strip.classList.add("enter");
    requestAnimationFrame(() => requestAnimationFrame(() => strip.classList.remove("enter")));
  }

  function closePlaces() {
    strip.hidden = true;
    document.body.classList.remove("strip-open");
    toolEls.places.setAttribute("aria-pressed", "false");
    activeCat = "all";
    declutter();
    writeUrl();
  }

  strip.addEventListener("click", (e) => {
    if (e.target.closest(".share-picks")) {
      const url = new URL(location.pathname,location.origin);
      url.searchParams.set("picks",collection().map(p=>p.slug).join(","));
      return copyUrl(url.href);
    }
    const catBtn = e.target.closest(".cat-pill");
    if (catBtn) {
      activeCat = catBtn.dataset.cat;
      writeUrl();
      renderStrip();
      declutter();
      return;
    }
    const go = e.target.closest(".strip-go");
    if (go) {
      const row = $(".strip-row", strip);
      row.scrollBy({ left: +go.dataset.dir * row.clientWidth * 0.75, behavior: "smooth" });
      return;
    }
    const card = e.target.closest(".pc");
    if (card) {
      const p = D.places.find((pl) => pl.n === +card.dataset.n);
      if (p) openPlace(p);
    }
  });

  strip.addEventListener("wheel", (e) => {
    const row = $(".strip-row", strip);
    if (row && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      row.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, { passive: false });

  function openPlace(p, instant = false, zOverride = null) {
    if (!p) return;
    window.paStreets?.select(null);
    if (current && current.pin) current.pin.classList.remove("on");
    current = p;
    if (p.pin) p.pin.classList.add("on");
    if (!strip.hidden) {
      $$(".pc", strip).forEach((el) => el.setAttribute("aria-current", +el.dataset.n === p.n ? "true" : "false"));
    }
    const kind = {
      building:pick("Building illustration","ઇમારતનું ચિત્ર"), site:pick("Site vicinity","સ્થળની આસપાસ"),
      area:pick("Neighbourhood","વિસ્તાર"), venue:pick("Venue vicinity","સ્થળની આસપાસ"),
      street:pick("Street view","રસ્તાનું ચિત્ર"), lake:pick("Lake","તળાવ"),
      park:pick("Park","ઉદ્યાન"), bridge:pick("Bridge","પુલ")
    }[p.kind] || pick("Illustration","ચિત્ર");
    const mapUrl = 'https://www.openstreetmap.org/?mlat='+p.lat+'&mlon='+p.lng+'#map=19/'+p.lat+'/'+p.lng;
    const extent = {"sidi-bashir-minars":141,"sabarmati-ashram":165,"harkunvar-haveli":151,"cept-university":158,
      "shah-alam-roza":172,"magen-abraham-synagogue":147,"calico-museum":184,"teen-darwaja":165,
      "sidi-saiyyed-mosque":174,"jagannath-mandir-jamalpur":327,"mill-owners-association":218,
      "dada-harir-vav":175, "dutch-armenian-tombs":224, "kalupur-railway-station":640, "swaminarayan-kalupur":310, "isro-sac":218, "badshah-no-hajiro":215, "tagore-memorial-hall":248, "atal-bridge": 640, "ellis-bridge": 820, "subhash-bridge": 910, "kankaria-lake": 1450, "narendra-modi-stadium": 670, "svpi-airport": 3000};
    const room = innerWidth>760 ? innerWidth-410 : innerWidth;
    const z = zOverride || LOGICAL_W * room / innerWidth / (extent[p.slug] || (p.cat==="areas" ? 1400 : 390));
    showDock(`
      <div class="dock-h">
        <h2>${esc(pname(p))}<span>${esc(pother(p))} · ${esc(p.area)}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="${t("close")}">${ICONS.x}</button>
      </div>
      <div class="dock-body">
        <button class="art-open" type="button" aria-label="${pick("Expand illustration","ચિત્ર મોટું જુઓ")}">
          <img class="place-hero" src="${esc(p.img)}" srcset="${esc(p.img)} 800w, ${large(p)} 1600w"
            sizes="(max-width:760px) calc(100vw - 50px), 332px" alt="${esc(pname(p))}" width="800" height="500">
          <span>${ICONS.full}</span>
        </button>
        <div class="meta-badges">
          <span class="badge era">${esc(p.era)}</span>
          <span class="badge" data-kind="${esc(p.kind)}">${kind}</span>
        </div>
        <p style="font-weight:600;color:#fff5e6">${esc(p.highlight)}</p>
        <p>${esc(lang === "gu" && p.blurbGu ? p.blurbGu : p.blurb)}</p>
        <div class="dock-actions">
          <button type="button" class="btn" id="save-place"></button>
          <button type="button" class="btn" id="dock-center">${t("center")}</button>
          <button type="button" class="btn" id="dock-share">${t("share")}</button>
        </div>
        <div class="place-links">
          <a href="${mapUrl}" rel="noopener noreferrer" target="_blank">${pick("View pin on OSM","OSM પર જુઓ")} ↗</a>
          ${p.source ? `<a href="${esc(p.source)}" rel="noopener noreferrer" target="_blank">${pick("Source","સ્રોત")} ↗</a>` : ""}
          ${p.heritage ? `<a href="${esc(p.heritage)}" rel="noopener noreferrer" target="_blank">${pick("Architecture","સ્થાપત્ય")} ↗</a>` : ""}
        </div>
        <div class="nearby"><h3>${pick("Explore nearby","નજીકનાં સ્થળો")}</h3>${nearby(p)}</div>
      </div>
    `, "place");
    const save = $("#save-place");
    function refreshSave() {
      const on = saved.has(p.slug);
      save.setAttribute("aria-pressed", String(on));
      save.innerHTML = ICONS.memories+(on?pick("Saved","સાચવેલ"):pick("Save","સાચવો"));
    }
    refreshSave();
    save.onclick = () => {
      if (saved.has(p.slug)) saved.delete(p.slug); else saved.add(p.slug);
      store.set("pa-saved",[...saved].join(","));
      refreshSave();
      if (!strip.hidden) renderStrip();
      declutter();
      toast(saved.has(p.slug)?pick("Saved in Places → Saved","સ્થળો → સાચવેલમાં ઉમેર્યું"):pick("Removed from Saved","યાદીમાંથી દૂર કર્યું"));
    };
    $(".art-open").onclick = () => openGallery(p);
    $(".nearby").onclick = e => {
      const button = e.target.closest("[data-near]");
      if (button) openPlace(D.places.find(q=>q.n===Number(button.dataset.near)));
    };
    $("#dock-center")?.addEventListener("click", () => flyTo(p.x, p.y, z, false, p));
    $("#dock-share")?.addEventListener("click", shareCurrent);
    flyTo(p.x, p.y, z, instant, p);
    declutter();
    writeUrl();
  }

  function showAbout() {
    showDock(`
      <div class="dock-h">
        <h2>${t("aboutH")}<span>${t("aboutSub")}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="${t("close")}">${ICONS.x}</button>
      </div>
      <div class="dock-body">
        <p><b>Aapdu Amdavad</b> is an interactive isometric illustrated map of Greater Ahmedabad, Gujarat. Explore the old city, follow the Sabarmati or head out to Bopal, Vastral and GIFT City.</p>
        <h3>How it works</h3>
        <p>Zoom in to see balconies, rooftops and shopfronts drawn in your browser. The map uses 844,216 building footprints from OpenStreetMap and Overture. Heights use mapped data or estimates. Colours, façades and rooftop details are illustrations. Area pins and food stops show the surrounding neighbourhood. Cars, rickshaws, boats and the Metro are simulated. City buses use recent GPS reports matched to roads. The Flights panel shows reported positions when receivers have coverage. Open the separate regional map for AvioADSB coverage. Railways shows tracks and stations with a link to NTES for train status.</p>
        <p>Find the hidden patang in Daily Kite. Everyone gets the same clue each day at midnight in Ahmedabad.</p>
        <h3>Keyboard Shortcuts</h3>
        <div class="keys">
          <kbd>/</kbd><span>Search places, streets, or lat, lng</span>
          <kbd>P</kbd><span>Toggle Places strip</span>
          <kbd>W</kbd><span>Heritage Walks &amp; Food Trails</span>
          <kbd>M</kbd><span>Ahmedabad Metro (Blue &amp; Red Lines)</span>
          <kbd>B</kbd><span>BRTS &amp; AMTS buses</span>
          <kbd>R</kbd><span>Railway stations</span>
          <kbd>T</kbd><span>Reported aircraft near AMD</span>
          <kbd>D</kbd><span>Surprise Me random spot teleport</span>
          <kbd>H</kbd><span>10 Amdavad Secrets Scavenger Hunt</span>
          <kbd>C</kbd><span>Save Postcard Snapshot PNG</span>
          <kbd>S</kbd><span>Toggle Ambient Amdavad Soundscape</span>
          <kbd>G</kbd><span>Cycle Moods: Daylight / Night / Uttarayan</span>
          <kbd>E</kbd><span>1411–2026 Era Timeline</span>
          <kbd>L</kbd><span>Cycle AI Art, Illustrated Vector, and Blueprint layers</span>
          <kbd>N</kbd><span>Toggle Place &amp; Road Labels</span>
          <kbd>F</kbd><span>Fullscreen</span>
        </div>
        <h3>Credits &amp; Companions</h3>
        <ul>
          <li>Architecture &amp; viewer inspired by <a href="https://pixelchennai.com/" target="_blank" rel="noopener">Pixel Chennai</a> (@rcdexta, MIT) &amp; <a href="https://isometriccities.com/" target="_blank" rel="noopener">Isometric Cities</a>.</li>
          <li>Heritage &amp; food culture companion: <a href="https://www.iamdavad.com/" target="_blank" rel="noopener">I Amdavad</a>.</li>
          <li>Buildings, venues &amp; map geometry: <a href="https://overturemaps.org/" target="_blank" rel="noopener">Overture Maps</a> &amp; © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>.</li>
          <li>Buses from Amdavad ONE via <a href="https://api.reclaim.city/docs/">reclaim.city</a>. Aircraft reports from <a href="https://flyitalyadsb.com/">FlyItalyADSB</a> (<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, filtered and interpolated) and <a href="https://www.adsb.lol/">adsb.lol</a> (ODbL). Weather from AviationWeather (VAAH). Metro rides are simulated.</li>
          <li>Height estimates adapted from <a target="_blank" rel="noopener" href="https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1">Google Open Buildings Temporal v1</a> (2023), <a target="_blank" rel="noopener" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Contains modified Copernicus Sentinel data (2023).</li>
          <li>Deep-zoom engine: <a href="https://openseadragon.github.io/" target="_blank" rel="noopener">OpenSeadragon</a>.</li>
        </ul>
      </div>
    `);
  }

  // Minimap
  const mini = $(".mini");
  function initMini() {
    $("img",mini).src="/plan/9/0_0.webp";
    mini.hidden=false;
  }
  function updateMini() {
    if(!opened || mini.hidden)return;
    const b=v.viewport.getBounds(true);
    const x=(b.x+.5)*.5, y=b.y+.25, w=b.width*.5, h=b.height;
    const W=mini.clientWidth-10, H=mini.clientHeight-10;
    $("polygon",mini).setAttribute("points",[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
      .map(([a,b])=>[a*W,b*H].join(",")).join(" "));
  }
  mini.addEventListener("click",e=>{
    const r=mini.getBoundingClientRect();
    const x=(e.clientX-r.left-5)/(r.width-10);
    const y=(e.clientY-r.top-5)/(r.height-10);
    flyTo(x*65536-16384,y*32768-8192,Math.max(3,centre()[2]));
  });



  // Search
  let hits = [];
  let sel = 0;

  function loadSearch() {
    if (S) return Promise.resolve(S);
    return fetch("/search_data.json").then((r) => r.json()).then((d) => { S = d; return d; });
  }

  function norm(s) {
    return String(s || "").toLowerCase().normalize("NFKD");
  }

  // Allow one insertion, deletion, substitution or adjacent transposition.
  function closeWord(a,b) {
    if(a===b)return true;
    if(a.length<4 || Math.abs(a.length-b.length)>1)return false;
    if(a.length>b.length)[a,b]=[b,a];
    let i=0;
    while(i<a.length && a[i]===b[i])i++;
    if(a.length!==b.length)return a.slice(i)===b.slice(i+1);
    return a.slice(i+1)===b.slice(i+1) ||
      (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
  }
  const words = s=>norm(s).replace(/darwaza/g,"darwaja").replace(/masjeed/g,"masjid").split(/[^\p{L}\p{M}\d]+/u).filter(Boolean);
  function runSearch(qStr) {
    const q = qStr.trim();
    if (!q || !D) {
      hits = [];
      results.hidden = true;
      return;
    }
    const coordMatch = q.match(/^\s*(-?\d+\.\d+)\s*[,\s]\s*(-?\d+\.\d+)\s*$/);
    if (coordMatch) {
      const a = parseFloat(coordMatch[1]), b = parseFloat(coordMatch[2]);
      const [lat, lng] = a < 40 ? [a, b] : [b, a];
      if(!covered(lng,lat)){hits=[];renderResults();return;}
      const [x, y] = ll2px(lng, lat);
      hits = [{ kind: "coord", label: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, sub: "Coordinates", x, y }];
      sel = 0;
      renderResults();
      return;
    }

    const nq = norm(q);
    const out = [];
    for (const p of D.places) {
      if (norm(p.name).includes(nq) || norm(p.gu).includes(nq) || norm(p.area).includes(nq) || norm(p.highlight).includes(nq)) {
        out.push({ kind: "place", label: pname(p), sub: pother(p) || p.area, place: p });
      }
    }
    if (S) {
      for (const a of S.areas) {
        if (norm(a[0]).includes(nq) || norm(a[1]).includes(nq)) {
          out.push({ kind: "area", label: lang === "gu" && a[1] ? a[1] : a[0], sub: a[2], x: a[3], y: a[4] });
        }
        if (out.length > 22) break;
      }
      out.push(...window.paStreets.search(S.streets,q,lang));
      for (const poi of S.pois) {
        if (norm(poi[0]).includes(nq) || norm(poi[1]).includes(nq)) {
          out.push({ kind: "poi", label: lang === "gu" && poi[1] ? poi[1] : poi[0], sub: poi[2], x: poi[3], y: poi[4] });
        }
        if (out.length > 40) break;
      }
      for (const o of S.outside) {
        if (norm(o[0]).includes(nq) || norm(o[1]).includes(nq)) {
          out.push({ kind: "outside", label: lang === "gu" && o[1] ? o[1] : o[0], sub: `${t("outsidePrefix")}${o[2]}` });
        }
      }
    }
    const terms=words(q);
    if(terms.length && terms.some(w=>w.length>=4)) {
      const match=name=>{const tokens=words(name);return terms.every(a=>tokens.some(b=>closeWord(a,b)));};
      for(const p of D.places){
        if((match(p.name)||match(p.gu)) && !out.some(h=>h.place===p))
          out.push({kind:"place",label:pname(p),sub:pother(p)||p.area,place:p});
      }
      if(!out.length && S)for(const a of [...S.areas,...S.streets,...S.pois]){
        if(match(a[0])||match(a[1]))out.push({kind:"poi",label:lang==="gu"&&a[1]?a[1]:a[0],sub:a[5]||a[2],x:a[3],y:a[4]});
        if(out.length>=14)break;
      }
    }
    const score=h=>h.kind==='street' && h.rank===0 ? -1 : [h.label,h.sub].some(s=>norm(s)===nq)?0:norm(h.label).startsWith(nq)?1:h.place?2:3;
    hits = out.sort((a,b)=>score(a)-score(b)).slice(0, 14);
    sel = 0;
    renderResults();
  }

  function renderResults() {
    results.hidden = false;
    if (!hits.length) {
      results.innerHTML = `<div class="empty">${t("noResults")}</div>`;
      return;
    }
    results.innerHTML = hits.map((h, i) => `
      <button type="button" class="row ${i === sel ? "sel" : ""}" data-i="${i}">
        <span><b>${esc(h.label)}</b></span>
        <small>${esc(h.sub)}</small>
      </button>
    `).join("");
  }

  function pickHit(h) {
    if (!h) return;
    results.hidden = true;
    input.blur();
    input.value="";
    hits=[];
    if (h.kind === "outside") {
      toast(`${h.label} — ${h.sub}`, 4000);
      return;
    }
    if (h.kind === "place") {
      openPlace(h.place);
      return;
    }
    closeDock();
    window.paStreets?.select(h.kind==='street' ? h : null);
    flyTo(h.x, h.y, LOGICAL_W / (h.kind==="area" ? 1800 : 520));
    toast(h.label);
  }

  input.addEventListener("focus", () => loadSearch().then(() => { if (input.value) runSearch(input.value); }));
  input.addEventListener("input", () => loadSearch().then(() => runSearch(input.value)));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!hits.length) return;
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      renderResults();
    } else if (e.key === "Escape") {
      results.hidden = true;
      input.blur();
    }
  });
  $(".search").addEventListener("submit", (e) => { e.preventDefault(); pickHit(hits[sel] || hits[0]); });
  results.addEventListener("click", (e) => {
    const r = e.target.closest(".row");
    if (r) pickHit(hits[+r.dataset.i]);
  });

  // Share
  async function shareCurrent() {
    const [x, y, z] = centre();
    const [lon, lat] = px2ll(x, y);
    if (activeCat==="shared" && !current) return copyUrl(location.href);
    const url = location.origin + location.pathname + (current ? `#${current.slug}` : `?lat=${lat.toFixed(5)}&lng=${lon.toFixed(5)}&zoom=${z.toFixed(2)}`);
    return copyUrl(url);
  }
  async function copyUrl(url) {
    try {
      await navigator.clipboard.writeText(url);
      toast(t("copied"));
    } catch {
      window.prompt(pick("Copy this link","આ લિંક કૉપી કરો"), url);
    }
  }

  // Layer & Labels & Language
  function transitView(active){
    document.body.classList.toggle('transit-view',active);
  }
  function layerBtnLabel() {
    if (layerMode === "plan") return t("layerPlan");
    if (layerMode === "plain" || !aiHasTiles) return t("layerPlain");
    return t("layerAi");
  }

  function computeAiOpacity() {
    return layerMode === "ai" && aiHasTiles ? 1 : 0;
  }

  function syncLayerState() {
    const mode = !aiHasTiles && layerMode === "ai" ? "plain" : layerMode;
    aiOn = mode !== "plan";
    document.body.classList.toggle("blueprint", mode === "plan");
    const b = baseItem();
    const p = planItem();
    if (b) b.setOpacity(mode === "plan" ? 0 : 1);
    if (aiLayerItem) aiLayerItem.setOpacity(mode === "ai" ? computeAiOpacity() : 0);
    if (p && p !== aiLayerItem) p.setOpacity(mode === "plan" ? 1 : 0);
    toolEls.layer.setAttribute("aria-pressed", String(mode === "plan" || (aiHasTiles && mode === "plain")));
    const sp = $("span", toolEls.layer);
    if (sp) sp.textContent = layerBtnLabel();
    toolEls.layer.title = `${layerBtnLabel()} (L)`;
  }

  v.addHandler("zoom", () => {
    if (aiLayerItem && layerMode === "ai") {
      aiLayerItem.setOpacity(computeAiOpacity());
    }
  });

  function setLayer(next, announce = false) {
    if (typeof next === "boolean") {
      layerMode = next ? (aiHasTiles ? "ai" : "plain") : "plan";
    } else {
      layerMode = next;
    }
    syncLayerState();
    if (announce) {
      const gu = lang === "gu";
      const msg = layerMode === "ai"
        ? (gu ? "લેયર: AI કલા" : "Layer: AI Art")
        : layerMode === "plain"
        ? (gu ? "લેયર: ચિત્ર નકશો" : "Layer: Illustrated Vector")
        : (gu ? "લેયર: બ્લુપ્રિન્ટ" : "Layer: Blueprint");
      toast(msg, 2200);
    }
  }

  function cycleLayer() {
    if (aiHasTiles) {
      const order = ["ai", "plain", "plan"];
      const idx = order.indexOf(layerMode);
      setLayer(order[(idx + 1) % order.length], true);
    } else {
      setLayer(layerMode === "plan" ? "plain" : "plan", true);
    }
  }

  function setLabels(on) {
    labelsOn = on;
    store.set("pa-labels", on ? "on" : "off");
    document.body.classList.toggle("labels", on);
    toolEls.labels.setAttribute("aria-pressed", String(on));
    declutter();
  }

  function setLang(next) {
    lang = next;
    store.set("pa-lang", next);
    document.documentElement.lang = next;
    input.placeholder = t("searchPh");
    for (const [id, key] of TOOLS) {
      const b = toolEls[id];
      const lbl = id === "layer" ? layerBtnLabel() : t(id);
      b.title = key ? `${lbl} (${key})` : lbl;
      const sp = $("span", b);
      if (sp) sp.textContent = lbl;
    }
    if (D) {
      D.places.forEach((p) => {
        if (p.pin) {
          $(".nm", p.pin).textContent = pname(p);
          p.pin.title = pname(p);
          p.pin.setAttribute("aria-label",pname(p));
        }
      });
      if (!strip.hidden) renderStrip();
      if (current && dock.dataset.mode==="place") openPlace(current, true);
      drawPresence();
      declutter();
    }
    window.dispatchEvent(new CustomEvent("pa-lang-change", { detail: { lang } }));
  }

  // Tool click handlers
  toolEls.places.addEventListener("click", () => {
    if (!dock.hidden && innerWidth<=980) { closeDock();showPlaces();return; }
    if (strip.hidden) showPlaces(); else closePlaces();
  });
  toolEls.metro.addEventListener("click", () => window.icMetro?.toggle?.());
  toolEls.rail.addEventListener("click", () => window.icBus?.rail?.());
  toolEls.bus.addEventListener("click", () => window.icBus?.toggle?.());
  toolEls.flights.addEventListener("click", () => window.icFlights?.toggle?.());
  toolEls.labels.addEventListener("click", () => setLabels(!labelsOn));
  toolEls.layer.addEventListener("click", () => cycleLayer());
  toolEls.lang.addEventListener("click", () => setLang(lang === "en" ? "gu" : "en"));
  toolEls.share.addEventListener("click", shareCurrent);
  toolEls.about.addEventListener("click", () => (dock.hidden ? showAbout() : closeDock()));
  toolEls.full.addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.();
  });

  // Focus Mode & Keyboard shortcuts
  let dismissed = false;
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".topright")) {
      dismissed = !results.hidden || document.activeElement === input;
      results.hidden = true;
    }
  });

  v.addHandler("canvas-click", (e) => {
    if (e.originalEvent?.target?.closest(".pin, .mem-pin, .secret-pin, .patang")) return;
    if (window.paReport?.active || window.paMemories?.picking) return;
    if(!e.quick)return;
    if (window.icFlights?.click?.(e.position)) return;
    if (window.icMetro?.click?.(e.position)) return;
    if (window.icBus?.click?.(e.position)) return;
    if (dismissed) { dismissed = false; return; }
    document.body.classList.remove("focus");
  });

  addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === "/") { e.preventDefault(); input.focus(); }
    else if (k === "p" || k === "P") toolEls.places.click();
    else if (k === "w" || k === "W") toolEls.trails.click();
    else if (k === "m" || k === "M") toolEls.metro.click();
    else if(k.toLowerCase()==="r")toolEls.rail.click();
    else if (k === "b" || k === "B") toolEls.bus.click();
    else if (k === "t" || k === "T") toolEls.flights.click();
    else if (k === "g" || k === "G") toolEls.mood.click();
    else if (k === "e" || k === "E") toolEls.eras.click();
    else if (k === "d" || k === "D") toolEls.dice?.click();
    else if (k === "h" || k === "H") toolEls.secrets?.click();
    else if (k === "c" || k === "C") toolEls.postcard?.click();
    else if (k === "s" || k === "S") toolEls.sound?.click();
    else if (k === "n" || k === "N") toolEls.labels.click();
    else if (k === "l" || k === "L") toolEls.layer.click();
    else if (k === "f" || k === "F") toolEls.full.click();
    else if (k === "Escape") {
      if (!results.hidden) results.hidden = true;
      else if (window.icFlights?.leave?.()) return;
      else if (window.icBus?.leave?.()) return;
      else if (window.icMetro?.leave?.()) return;
      else if (!dock.hidden) closeDock();
      else if (!strip.hidden) closePlaces();
      else document.body.classList.remove("focus");
    }
  });

  let badgePress=null;
  document.addEventListener("pointerdown", e=>{
    const badge=e.target.closest(".pin .b")?.closest(".pin");
    badgePress=e.isPrimary && e.button===0 && badge ? {badge,id:e.pointerId,x:e.clientX,y:e.clientY,time:performance.now()} : null;
  },true);
  document.addEventListener("pointermove", e=>{
    if(badgePress && Math.hypot(e.clientX-badgePress.x,e.clientY-badgePress.y)>7)badgePress.moved=true;
  },true);
  // OpenSeadragon captures the pointer during a pan. Inspect the actual
  // element under the release, since the event target may be the canvas.
  document.addEventListener("pointerup", e=>{
    const press=badgePress;
    badgePress=null;
    if(!press || press.id!==e.pointerId || press.moved || !labelsOn ||
        performance.now()-press.time>650 || Math.hypot(e.clientX-press.x,e.clientY-press.y)>7)return;
    const here=document.elementFromPoint(e.clientX,e.clientY)?.closest(".pin .b")?.closest(".pin");
    if(here!==press.badge || here.matches(".hide,.dim"))return;
    const place=D.places.find(p=>p.pin===here);
    if(place)queueMicrotask(()=>openPlace(place));
  },true);
  for(const type of ["pointercancel","wheel","blur"])window.addEventListener(type,()=>{badgePress=null;},true);

  // Boot once OpenSeadragon opens & viewer_data.json loads
  function ready() {
    if (!D || !opened) return;
    for (const p of D.places) {
      const el = document.createElement("div");
      el.className = "pin " + p.cat;
      el.title = pname(p);
      el.setAttribute("role","button");el.setAttribute("aria-label",pname(p));
      el.addEventListener("keydown",e=>{
        if(e.key==="Enter"||e.key===" "){e.preventDefault();e.stopPropagation();openPlace(p);}
      });
      el.innerHTML = `<span class="b"><svg viewBox="0 0 24 24">${categoryIcons[p.cat]}</svg><em class="nm">${esc(pname(p))}</em></span><i></i>`;
      v.addOverlay({ element: el, location: toVp(p.x, p.y), placement: OpenSeadragon.Placement.BOTTOM });
      // OSD reports click events even after a pan. Require an intentional
      // tap on the visible badge, never the empty space under its leader.
      el.dataset.place=p.slug;
      p.clearance=({"sidi-bashir-minars":36,"harkunvar-haveli":27,"sabarmati-ashram":18,"cept-university":20,"magen-abraham-synagogue":25,"shah-alam-roza":30,"calico-museum":30,"jagannath-mandir-jamalpur":74,"swaminarayan-kalupur":77,"isro-sac":42,"sarkhej-roza":45,"moti-shahi-mahal":60,"hutheesing-jain-temple":58,"dutch-armenian-tombs":41,"kalupur-railway-station":55,"vastrapur-lake":62,"badshah-no-hajiro":45,"tagore-memorial-hall":62,"nid-paldi":55,"atal-bridge":82,"bhadra-fort":54,"teen-darwaja":37,"sidi-saiyyed-mosque":38,"jama-masjid":76,"narendra-modi-stadium":112,"kankaria-lake":44})[p.slug]||12;
      p.pin = el;
    }

    setLabels(labelsOn);
    initMini();

    const hash = location.hash.slice(1);
    const lat = parseFloat(urlQ.get("lat"));
    const lng = parseFloat(urlQ.get("lng"));
    const z = parseFloat(urlQ.get("zoom"));
    const hit = hash && D.places.find((p) => p.slug === hash);

    if (covered(lng,lat)) {
      const [x, y] = ll2px(lng, lat);
      flyTo(x, y, Number.isFinite(z) && z>0 ? Math.max(v.viewport.getMinZoom(), Math.min(z,v.viewport.getMaxZoom())) : 3.5, true);
    } else if (shared.size && D.places.some(p=>shared.has(p.slug))) {
      activeCat="shared";
      showPlaces();
      const first=collection()[0];
      flyTo(first.x,first.y,LOGICAL_W/1150,true);
    } else if (hit) {
      openPlace(hit, true);
    } else {
      const pick = D.places.find(p=>p.slug==="atal-bridge");
      flyTo(pick.x,pick.y, LOGICAL_W / (innerWidth<720?820:1670), true);
    }
    declutter();
    updateMini();
    updateSmooth();
    window.dispatchEvent(new CustomEvent("pa-ready"));
  }

  v.addOnceHandler("open", () => { opened = true; ready(); });
  fetch("/viewer_data.json").then((r) => r.json()).then((d) => { D = d; window.paApp.data = d; ready(); });

  // Visitor presence heartbeat
  let sid = store.get("pa-sid");
  let lastPresence = null;
  if (!sid) {
    sid = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now();
    store.set("pa-sid", sid);
  }
  function drawPresence() {
    if (!lastPresence) return;
    const pres = $(".presence");
    pres.hidden = false;
    pres.classList.toggle("live", lastPresence.live > 0);
    const f = (n) => n.toLocaleString("en-IN");
    $("span", pres).innerHTML = `<b>${f(lastPresence.live)}</b> ${t("hereNow")} <i class="sep">·</i> <b>${f(lastPresence.total)}</b> ${t(lastPresence.total === 1 ? "visitor" : "visitors")}`;
  }
  function beat() {
    if (document.hidden) return;
    fetch("/api/presence", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sid }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (!c || !Number.isFinite(c.total)) return;
        lastPresence = c;
        drawPresence();
      })
      .catch(() => {});
  }
  beat();
  setInterval(beat, 30000);
  document.addEventListener("visibilitychange", beat);

  window.icUi = {
    dock: (mode, html) => showDock(html, mode),
    clear: closeDock,
    toast,
    icon: (k) => ICONS[k] || "",
    places: () => (D ? D.places : []),
    fly: (x, y, zPxPerArtPx) => {
      const cw = v.container.clientWidth || innerWidth;
      flyTo(x, y, zPxPerArtPx * LOGICAL_W / cw);
    },
    flying: () => !!flight,
  };

  window.paApp = {
    v,
    toolEls,transitView,
    get data() { return D; },
    set data(val) { D = val; },
    get lang() { return lang; },
    get current() { return current; },
    flyTo,
    declutter,
    openPlace,
    showDock,
    closeDock,
    showPlaces,
    closePlaces,
    ll2px,
    px2ll,
    toast,
    isOpenNow,
    esc,
    ICONS,
    LOGICAL_W,
    toVp,
    fromVp,
    elemToLogical,
    setEpochFilter(epochId) {
      activeEpoch = epochId;
      const pill = $("#era-pill");
      if (epochId === "all") {
        pill.hidden = true;
      } else {
        const ep = D?.epochs?.find((e) => e.id === epochId);
        pill.textContent = ep ? (lang === "gu" ? ep.gu : ep.label) : epochId;
        pill.hidden = false;
      }
      if (!strip.hidden) renderStrip();
      declutter();
    },
  };
})();
