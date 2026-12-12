/**
 * Pixel Amdavad — Live & Scheduled SVPI (AMD) Airport Flights
 * Draws lit isometric pixel-art planes with altitude lift and ground shadows.
 */
(() => {
  const app = window.paApp;
  if (!app) return;

  const canvas = document.createElement("canvas");
  canvas.className = "overlay-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  let flightsOn = false;
  let aircraft = [];
  let drawnPlanes = [];
  let pollTimer = 0;
  let raf = 0;
  let lastFetchMs = performance.now();

  function resize() {
    const dpr = devicePixelRatio || 1;
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    canvas.style.width = `${innerWidth}px`;
    canvas.style.height = `${innerHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  addEventListener("resize", resize);

  function toScreen(ix, iy) {
    const it = app.v.world.getItemAt(0);
    if (!it) return null;
    return app.v.viewport.pixelFromPoint(it.imageToViewportCoordinates(ix, iy), true);
  }

  function fetchFlights() {
    return fetch("/api/flights")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.aircraft)) {
          aircraft = d.aircraft;
          lastFetchMs = performance.now();
          if (app.toolEls.flights.getAttribute("aria-pressed") === "true" && !document.querySelector(".dock").hidden) {
            renderDock();
          }
        }
      })
      .catch(() => {});
  }

  function drawPlane(px, py, lift, screenAng, label) {
    // Ground shadow
    ctx.save();
    ctx.translate(px + lift * 0.45, py + lift * 0.25);
    ctx.rotate(screenAng);
    ctx.fillStyle = "rgba(18, 15, 12, 0.34)";
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-4, -12);
    ctx.lineTo(-8, -12);
    ctx.lineTo(-4, -2);
    ctx.lineTo(-12, -2);
    ctx.lineTo(-14, -6);
    ctx.lineTo(-16, -6);
    ctx.lineTo(-14, 0);
    ctx.lineTo(-16, 6);
    ctx.lineTo(-14, 6);
    ctx.lineTo(-12, 2);
    ctx.lineTo(-4, 2);
    ctx.lineTo(-8, 12);
    ctx.lineTo(-4, 12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Lit fuselage above shadow
    ctx.save();
    ctx.translate(px, py - lift);
    ctx.rotate(screenAng);
    ctx.fillStyle = "#f9f7f2";
    ctx.strokeStyle = "#26323e";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(15, 0);
    ctx.lineTo(5, -2.6);
    ctx.lineTo(-4, -14);
    ctx.lineTo(-8, -14);
    ctx.lineTo(-4, -2.4);
    ctx.lineTo(-12, -2);
    ctx.lineTo(-15, -7);
    ctx.lineTo(-17, -7);
    ctx.lineTo(-15, 0);
    ctx.lineTo(-17, 7);
    ctx.lineTo(-15, 7);
    ctx.lineTo(-12, 2);
    ctx.lineTo(-4, 2.4);
    ctx.lineTo(-8, 14);
    ctx.lineTo(-4, 14);
    ctx.lineTo(5, 2.6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tail accent
    ctx.fillStyle = "#e07a5f";
    ctx.fillRect(-15, -2, 3, 4);
    ctx.restore();

    if (label) {
      ctx.save();
      ctx.font = "600 10.5px DM Sans, sans-serif";
      ctx.fillStyle = "#ffe29a";
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,0.85)";
      ctx.shadowBlur = 4;
      ctx.fillText(label, px, py - lift - 18);
      ctx.restore();
    }
  }

  function drawFrame() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    drawnPlanes = [];
    if (!flightsOn) { raf = 0; return; }

    const dt = (performance.now() - lastFetchMs) / 1000;
    for (const ac of aircraft) {
      // Smooth dead-reckoning between 10s polls
      const rad = (ac.track * Math.PI) / 180;
      const distDeg = ((ac.gs_kt || 160) * 0.5144 * dt) / 111000;
      const lat = ac.lat + Math.cos(rad) * distDeg;
      const lng = ac.lng + (Math.sin(rad) * distDeg) / Math.cos((ac.lat * Math.PI) / 180);

      const [ix0, iy0] = app.ll2px(lng, lat);
      const [ix1, iy1] = app.ll2px(lng + Math.sin(rad) * 0.002, lat + Math.cos(rad) * 0.002);
      const p0 = toScreen(ix0, iy0);
      const p1 = toScreen(ix1, iy1);
      if (!p0 || !p1) continue;

      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      const lift = Math.min(48, Math.max(4, Math.sqrt(Math.max(0, ac.alt_ft || 0)) * 0.85));
      drawPlane(p0.x, p0.y, lift, ang, ac.flight);
      drawnPlanes.push({ ac, x: p0.x, y: p0.y - lift, ix: ix0, iy: iy0 });
    }
    raf = requestAnimationFrame(drawFrame);
  }

  function renderDock() {
    const gu = app.lang === "gu";
    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "અમદાવાદ એરપોર્ટ ફ્લાઇટ્સ" : "SVPI Airport Skies (AMD)"}<span>${gu ? "રનવે ૦૫/૨૩ લાઇવ અને શેડ્યૂલ" : "Runway 05/23 · Live ADS-B & scheduled traffic"}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        <button type="button" class="btn primary" id="fly-amd" style="margin-bottom:12px">${gu ? "એરપોર્ટ પર જાઓ" : "Focus SVPI Airport"}</button>
        ${aircraft.map((ac) => `
          <div class="transit-card" data-flight="${app.esc(ac.hex)}">
            <div style="display:flex;align-items:center;justify-content:space-between">
              <b>✈ ${app.esc(ac.flight)}</b>
              <span class="badge ${ac.source === "adsb" ? "open" : "era"}">${ac.source === "adsb" ? "Live ADS-B" : "AMD Schedule"}</span>
            </div>
            <div style="font-size:12px;color:#b5a795;margin-top:4px">${app.esc(ac.airline)} · ${app.esc(ac.type)} · ${ac.alt_ft} ft · ${ac.gs_kt} kt</div>
          </div>
        `).join("")}
      </div>
    `);
    document.getElementById("fly-amd")?.addEventListener("click", () => {
      const [x, y] = app.ll2px(72.6347, 23.0772);
      app.flyTo(x, y, 2.8);
    });
    document.querySelectorAll("[data-flight]").forEach((el) => {
      el.addEventListener("click", () => {
        const hit = drawnPlanes.find((d) => d.ac.hex === el.dataset.flight);
        if (hit) app.flyTo(hit.ix, hit.iy, 3.8);
      });
    });
  }

  app.toolEls.flights.addEventListener("click", () => {
    flightsOn = !flightsOn;
    app.toolEls.flights.setAttribute("aria-pressed", String(flightsOn));
    if (!flightsOn) {
      clearInterval(pollTimer);
      pollTimer = 0;
      app.closeDock();
      return;
    }
    fetchFlights().then(() => {
      renderDock();
      if (!raf) raf = requestAnimationFrame(drawFrame);
    });
    pollTimer = setInterval(fetchFlights, 10000);
  });

  window.paFlights = {
    click(pos) {
      if (!flightsOn) return false;
      for (const pl of drawnPlanes) {
        if (Math.hypot(pl.x - pos.x, pl.y - pos.y) <= 22) {
          app.toast(`${pl.ac.flight} (${pl.ac.type}) · ${pl.ac.alt_ft} ft`);
          return true;
        }
      }
      return false;
    },
  };
})();
