/**
 * Aapdu Amdavad — Community Memory Pins backed by Cloudflare D1 (/api/memories)
 * Features zoom-aware clustering (36 px screen radius), year validation (1900..current),
 * and owner "Take it back" deletion via localStorage token.
 */
(() => {
  const app = window.paApp;
  if (!app) return;

  const store = {
    get: (k) => { try { return JSON.parse(localStorage.getItem(k) || "{}"); } catch { return {}; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  let memOn = false;
  let picking = false;
  let memories = [];
  const pins = [];
  let clusterTimer = 0;
  let pendingTimer = 0;

  function clearPins() {
    while (pins.length) {
      app.v.removeOverlay(pins.pop());
    }
  }

  // Attach built-in examples to the same coordinates as their place cards.
  // Coordinates supplied by community members are never moved.
  const seedPlaces = {
    "seed-manek-chowk": "manek-chowk",
    "seed-atal-bridge": "atal-bridge",
    "seed-law-garden": "law-garden-khau-gali",
    "seed-iima-plaza": "iim-ahmedabad",
    "seed-sabarmati-ashram": "sabarmati-ashram",
    "seed-lucky-tea": "lucky-tea-stall",
    "seed-kankaria-lake": "kankaria-lake",
  };
  const byline = m => m.id.startsWith("seed-")
    ? (app.lang === "gu" ? "ઉદાહરણ" : "Example memory")
    : app.esc(m.author || "Amdavadi");

  function openMemoryCard(m) {
    const owned = store.get("pa-mem-tokens")[m.id];
    const gu = app.lang === "gu";
    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "અમદાવાદની યાદ" : "Amdavad Memory"}<span>${byline(m)} ${m.year ? `· ${app.esc(m.year)}` : ""}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        ${m.status === "pending" ? `<div class="badge" style="margin-bottom:10px;display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:rgba(217,119,6,.18);border:1px solid rgba(251,191,36,.45);color:#fde68a;font-size:11px;font-weight:600">${gu ? "AI ચકાસણી બાકી છે" : "Pending AI check"}</div>` : ""}
        <p style="font-size:15px;line-height:1.6;color:#fff7eb">"${app.esc(m.text)}"</p>
        <div class="dock-actions">
          <button type="button" class="pillbtn primary" id="mem-center">${gu ? "અહીં કેન્દ્રિત કરો" : "Center"}</button>
          ${owned ? `<button type="button" class="pillbtn" id="mem-del">${gu ? "પાછું લો" : "Take it back"}</button>` : `<button type="button" class="pillbtn" id="mem-flag">${gu ? "ફ્લેગ કરો" : "Flag"}</button>`}
        </div>
      </div>
    `);
    document.getElementById("mem-center")?.addEventListener("click", () => app.flyTo(m.x, m.y, app.LOGICAL_W / 540));
    document.getElementById("mem-del")?.addEventListener("click", () => {
      fetch(`/api/memories/${encodeURIComponent(m.id)}`, {
        method: "DELETE",
        headers: { "x-memory-token": owned },
      }).then((r) => {
        if (r.ok) {
          const toks = store.get("pa-mem-tokens");
          delete toks[m.id];
          store.set("pa-mem-tokens", toks);
          app.toast(gu ? "યાદ દૂર કરી." : "Memory taken back.");
          app.closeDock();
          loadMemories();
        }
      });
    });
    document.getElementById("mem-flag")?.addEventListener("click", () => {
      fetch(`/api/memories/${encodeURIComponent(m.id)}/flag`, { method: "POST" }).then(() => {
        app.toast(gu ? "આભાર, નોંધ લેવાઈ." : "Thanks, flagged for review.");
      });
    });
  }

  function openClusterCard(group) {
    const gu = app.lang === "gu";
    const cx = group.reduce((s, m) => s + m.x, 0) / group.length;
    const cy = group.reduce((s, m) => s + m.y, 0) / group.length;
    app.flyTo(cx, cy, Math.min(app.v.viewport.getMaxZoom(), app.v.viewport.getZoom(true) * 2.2));
    app.showDock(`
      <div class="dock-h">
        <h2>${group.length} ${gu ? "યાદો અહીં" : "Memories Here"}<span>${gu ? "વાંચવા કોઈપણ પર ક્લિક કરો" : "Click any memory to open"}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        ${group.map((m) => `
          <div class="trail-card mem-item" data-mid="${app.esc(m.id)}">
            <div style="font-size:12px;color:var(--gold);font-weight:600;margin-bottom:4px">${byline(m)}${m.year ? ` · ${app.esc(m.year)}` : ""}</div>
            <div style="font-size:13px;color:var(--cream);line-height:1.45">"${app.esc(m.text)}"</div>
          </div>
        `).join("")}
      </div>
    `);
    document.querySelectorAll(".mem-item").forEach((el) => {
      el.addEventListener("click", () => {
        const hit = group.find((m) => m.id === el.dataset.mid);
        if (hit) openMemoryCard(hit);
      });
    });
  }

  function renderPins() {
    clearPins();
    if (!memOn || !app.v.world.getItemCount()) return;
    // Greedy screen-space clustering within 36 px radius
    const pts = memories.map((m) => ({
      m,
      s: app.v.viewport.pixelFromPoint(app.toVp(m.x, m.y), true),
    }));
    const clusters = [];
    const used = new Uint8Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const group = [pts[i].m];
      let sx = pts[i].s.x, sy = pts[i].s.y;
      for (let j = i + 1; j < pts.length; j++) {
        if (used[j]) continue;
        if (Math.hypot(pts[j].s.x - sx, pts[j].s.y - sy) <= 36) {
          used[j] = 1;
          group.push(pts[j].m);
        }
      }
      const ax = group.reduce((a, b) => a + b.x, 0) / group.length;
      const ay = group.reduce((a, b) => a + b.y, 0) / group.length;
      clusters.push({ x: ax, y: ay, group });
    }

    for (const cl of clusters) {
      const el = document.createElement("div");
      if (cl.group.length === 1) {
        const m = cl.group[0];
        el.className = "mem-pin";
        el.title = m.text.slice(0, 60);
        el.innerHTML = `<div class="mem-dot"><span>♥</span></div>`;
        app.v.addOverlay({
          element: el,
          location: app.toVp(m.x, m.y),
          placement: OpenSeadragon.Placement.BOTTOM,
        });
        new OpenSeadragon.MouseTracker({ element: el, clickHandler: () => openMemoryCard(m) });
      } else {
        el.className = "mem-pin mem-cluster";
        el.title = `${cl.group.length} memories here`;
        el.innerHTML = `<div class="mem-cluster-dot">${cl.group.length}</div>`;
        app.v.addOverlay({
          element: el,
          location: app.toVp(cl.x, cl.y),
          placement: OpenSeadragon.Placement.CENTER,
        });
        new OpenSeadragon.MouseTracker({ element: el, clickHandler: () => openClusterCard(cl.group) });
      }
      pins.push(el);
    }
  }

  function scheduleCluster() {
    if (!memOn) return;
    clearTimeout(clusterTimer);
    clusterTimer = setTimeout(renderPins, 110);
  }
  app.v.addHandler("animation-finish", scheduleCluster);
  app.v.addHandler("resize", scheduleCluster);

  function loadMemories(retried = false) {
    const ownedIds = Object.keys(store.get("pa-mem-tokens")).slice(0, 40);
    const qs = ownedIds.length ? `?mine=${encodeURIComponent(ownedIds.join(","))}` : "";
    return fetch(`/api/memories${qs}`)
      .then((r) => (r.ok ? r.json() : { memories: [] }))
      .then((d) => {
        memories = (d.memories || []).map(m => {
          const slug = seedPlaces[m.id];
          const place = slug && app.data?.places.find(p => p.slug === slug);
          return place ? { ...m, x: place.x, y: place.y } : m;
        });
        renderPins();
        if (!retried && memories.some((m) => m.status === "pending")) {
          clearTimeout(pendingTimer);
          pendingTimer = setTimeout(() => memOn && loadMemories(true), 4000);
        }
      })
      .catch(() => {});
  }

  function showPinModal(x, y) {
    const [lng, lat] = app.px2ll(x, y);
    const gu = app.lang === "gu";
    const maxYear = new Date().getFullYear();
    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "નવી યાદ ઉમેરો" : "Pin a Memory Here"}<span>${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        <form id="mem-form">
          <textarea class="field" id="mem-text" rows="4" maxlength="280" placeholder="${gu ? "આ સ્થળ સાથે જોડાયેલી તમારી ખાસ યાદ લખો..." : "What do you remember about this corner of Amdavad?"}" required></textarea>
          <input class="field" id="mem-author" maxlength="40" placeholder="${gu ? "તમારું નામ (વૈકલ્પિક)" : "Your name (optional, up to 40 chars)"}">
          <input class="field" id="mem-year" type="number" min="1900" max="${maxYear}" placeholder="${gu ? `વર્ષ (૧૯૦૦–${maxYear})` : `Year (optional, 1900–${maxYear})`}">
          <button type="submit" class="pillbtn primary">${gu ? "યાદ સાચવો" : "Save Memory"}</button>
        </form>
      </div>
    `);
    document.getElementById("mem-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = document.getElementById("mem-text").value.trim();
      const author = document.getElementById("mem-author").value.trim();
      const yearRaw = document.getElementById("mem-year").value.trim();
      if (yearRaw) {
        const yNum = Number(yearRaw);
        if (!Number.isInteger(yNum) || yNum < 1900 || yNum > maxYear) {
          app.toast(gu ? `કૃપા કરીને ૧૯૦૦ થી ${maxYear} વચ્ચેનું વર્ષ દાખલ કરો` : `Year must be between 1900 and ${maxYear}.`);
          return;
        }
      }
      fetch("/api/memories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ x, y, lat, lng, text, author, year: yearRaw }),
      })
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok) throw new Error(d.error || "Failed");
          return d;
        })
        .then((res) => {
          if (res.memory) {
            const tokens = store.get("pa-mem-tokens");
            tokens[res.memory.id] = res.token;
            store.set("pa-mem-tokens", tokens);
            app.toast(gu ? "તમારી યાદ નકશા પર ઉમેરાઈ ગઈ!" : "Memory pinned on the map!");
            picking = false;
            loadMemories().then(() => openMemoryCard(res.memory));
          }
        })
        .catch((err) => app.toast(err.message || "Could not save memory."));
    });
  }

  for (const key of ["bus", "rail", "flights", "metro"]) {
    app.toolEls[key]?.addEventListener("click", () => {
      if (!memOn) return;
      memOn = picking = false;
      app.toolEls.memories.setAttribute("aria-pressed", "false");
      clearPins();
    });
  }

  app.toolEls.memories.addEventListener("click", () => {
    memOn = !memOn;
    app.toolEls.memories.setAttribute("aria-pressed", String(memOn));
    if (!memOn) {
      picking = false;
      clearPins();
      app.closeDock();
      return;
    }
    picking = true;
    app.toast(app.lang === "gu" ? "યાદ ઉમેરવા નકશા પર કોઈપણ જગ્યાએ ક્લિક કરો" : "Memories on · Click anywhere on the map to pin yours", 3600);
    loadMemories();
  });

  app.v.addHandler("canvas-click", (e) => {
    if (!memOn || !picking || !e.quick) return;
    if (document.body.classList.contains("transit-view") || window.icFlights?.on || window.icMetro?.on) return;
    if (e.originalEvent?.target?.closest(".pin, .mem-pin, .secret-pin")) return;
    if (!app.v.world.getItemCount()) return;
    const pt = app.elemToLogical(e.position);
    showPinModal(pt.x, pt.y);
  });

  window.paMemories = {
    get picking() { return memOn && picking; },
  };
})();
