/**
 * Pixel Amdavad — Community Memory Pins backed by Cloudflare D1 (/api/memories)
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

  function clearPins() {
    while (pins.length) {
      const el = pins.pop();
      app.v.removeOverlay(el);
    }
  }

  function openMemoryCard(m) {
    const owned = store.get("pa-mem-tokens")[m.id];
    const gu = app.lang === "gu";
    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "અમદાવાદની યાદ" : "Amdavad Memory"}<span>${app.esc(m.author || "Amdavadi")} ${m.year ? `· ${app.esc(m.year)}` : ""}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        <p style="font-size:15px;line-height:1.6;color:#fff7eb">"${app.esc(m.text)}"</p>
        <div class="dock-actions">
          <button type="button" class="btn" id="mem-center">${gu ? "અહીં કેન્દ્રિત કરો" : "Center"}</button>
          ${owned ? `<button type="button" class="btn" id="mem-del">${gu ? "કાઢી નાખો" : "Delete mine"}</button>` : `<button type="button" class="btn" id="mem-flag">${gu ? "ફ્લેગ કરો" : "Flag"}</button>`}
        </div>
      </div>
    `);
    document.getElementById("mem-center")?.addEventListener("click", () => app.flyTo(m.x, m.y, 4.5));
    document.getElementById("mem-del")?.addEventListener("click", () => {
      fetch(`/api/memories/${encodeURIComponent(m.id)}`, {
        method: "DELETE",
        headers: { "x-memory-token": owned },
      }).then((r) => {
        if (r.ok) {
          app.toast(gu ? "યાદ દૂર કરી." : "Memory removed.");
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

  function renderPins() {
    clearPins();
    if (!memOn) return;
    const it = app.v.world.getItemAt(0);
    if (!it) return;
    for (const m of memories) {
      const el = document.createElement("div");
      el.className = "mem-pin";
      el.title = m.text.slice(0, 60);
      el.innerHTML = `<div class="mem-dot"><span>♥</span></div>`;
      app.v.addOverlay({
        element: el,
        location: it.imageToViewportCoordinates(m.x, m.y),
        placement: OpenSeadragon.Placement.BOTTOM,
      });
      new OpenSeadragon.MouseTracker({ element: el, clickHandler: () => openMemoryCard(m) });
      pins.push(el);
    }
  }

  function loadMemories() {
    return fetch("/api/memories")
      .then((r) => (r.ok ? r.json() : { memories: [] }))
      .then((d) => {
        memories = d.memories || [];
        renderPins();
      })
      .catch(() => {});
  }

  function showPinModal(x, y) {
    const [lng, lat] = app.px2ll(x, y);
    const gu = app.lang === "gu";
    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "નવી યાદ ઉમેરો" : "Pin a Memory Here"}<span>${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        <form id="mem-form">
          <textarea class="field" id="mem-text" rows="4" maxlength="280" placeholder="${gu ? "આ સ્થળ સાથે જોડાયેલી તમારી ખાસ યાદ લખો..." : "What do you remember about this corner of Amdavad?"}" required></textarea>
          <input class="field" id="mem-author" maxlength="40" placeholder="${gu ? "તમારું નામ (વૈકલ્પિક)" : "Your name (optional)"}">
          <input class="field" id="mem-year" maxlength="12" placeholder="${gu ? "વર્ષ (દા.ત. ૨૦૧૮)" : "Year (optional, e.g. 2018)"}">
          <button type="submit" class="btn primary">${gu ? "યાદ સાચવો" : "Save Memory"}</button>
        </form>
      </div>
    `);
    document.getElementById("mem-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = document.getElementById("mem-text").value.trim();
      const author = document.getElementById("mem-author").value.trim();
      const year = document.getElementById("mem-year").value.trim();
      fetch("/api/memories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ x, y, lat, lng, text, author, year }),
      })
        .then((r) => r.json())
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
        .catch(() => app.toast("Could not save memory."));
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
    if (e.originalEvent?.target?.closest(".pin, .mem-pin")) return;
    const it = app.v.world.getItemAt(0);
    if (!it) return;
    const pt = it.viewerElementToImageCoordinates(e.position);
    showPinModal(pt.x, pt.y);
  });

  window.paMemories = {
    get picking() { return memOn && picking; },
  };
})();
