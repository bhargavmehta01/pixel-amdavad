/**
 * Pixel Amdavad — Live Animated Ahmedabad Metro (Blue & Red Lines)
 * Click any train or station to inspect or ride along with camera tracking.
 */
(() => {
  const app = window.paApp;
  if (!app) return;

  const canvas = document.createElement("canvas");
  canvas.className = "overlay-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  let metroOn = false;
  let metroData = null;
  let raf = 0;
  let speedMul = 1;
  let ridingTrain = null;
  let simClock = Date.now() / 1000;
  let lastNow = performance.now();
  let drawnTrains = [];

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

  function loadMetro() {
    if (metroData) return Promise.resolve(metroData);
    return fetch("/metro_data.json").then((r) => r.json()).then((d) => {
      metroData = d.lines || [];
      for (const line of metroData) {
        const cum = [0];
        for (let i = 1; i < line.stations.length; i++) {
          const a = line.stations[i - 1], b = line.stations[i];
          cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
        }
        line.cum = cum;
        line.totalLen = cum[cum.length - 1] || 1;
      }
      return metroData;
    });
  }

  function toScreen(ix, iy) {
    const it = app.v.world.getItemAt(0);
    if (!it) return null;
    return app.v.viewport.pixelFromPoint(it.imageToViewportCoordinates(ix, iy), true);
  }

  function posAlong(line, u) {
    const target = Math.max(0, Math.min(1, u)) * line.totalLen;
    const cum = line.cum;
    let i = 0;
    while (i < cum.length - 2 && cum[i + 1] < target) i++;
    const segLen = (cum[i + 1] - cum[i]) || 1;
    const f = (target - cum[i]) / segLen;
    const a = line.stations[i], b = line.stations[i + 1];
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      ang: Math.atan2(b.y - a.y, b.x - a.x),
      nextStation: f > 0.5 ? b : a,
      tunnel: a.tunnel && b.tunnel,
    };
  }

  function drawMetro(now) {
    const dt = Math.min(0.1, (now - lastNow) / 1000);
    lastNow = now;
    simClock += dt * speedMul;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    drawnTrains = [];

    if (!metroOn || !metroData) {
      raf = 0;
      return;
    }

    // Draw tracks & stations
    for (const line of metroData) {
      const pts = line.stations.map((s) => ({ ...s, p: toScreen(s.x, s.y) })).filter((s) => s.p);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        ctx.save();
        ctx.strokeStyle = line.color;
        ctx.lineWidth = 3.5;
        if (a.tunnel && b.tunnel) ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(a.p.x, a.p.y);
        ctx.lineTo(b.p.x, b.p.y);
        ctx.stroke();
        ctx.restore();
      }
      for (const s of pts) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(s.p.x, s.p.y, s.interchange ? 6.5 : 4.2, 0, Math.PI * 2);
        ctx.fillStyle = s.interchange ? "#ffd166" : "#ffffff";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = line.color;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Draw moving trains (6 per line: 3 outbound, 3 inbound)
    for (const line of metroData) {
      const cycle = 220; // seconds per full end-to-end trip at 1x
      for (let tIdx = 0; tIdx < 6; tIdx++) {
        const dir = tIdx % 2 === 0 ? 1 : -1;
        const phase = (Math.floor(tIdx / 2) / 3);
        const uRaw = ((simClock / cycle + phase) % 1);
        const u = dir === 1 ? uRaw : 1 - uRaw;
        const pos = posAlong(line, u);
        const p = toScreen(pos.x, pos.y);
        if (!p) continue;

        const id = `${line.id}-${tIdx}`;
        drawnTrains.push({ id, line, pos, p, dir });

        if (ridingTrain === id) {
          app.flyTo(pos.x, pos.y, Math.max(4.5, app.v.viewport.getZoom(true)), true);
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(pos.ang);
        ctx.globalAlpha = pos.tunnel ? 0.52 : 1;
        ctx.fillStyle = line.color;
        ctx.strokeStyle = "#fff8ee";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-13, -5, 26, 10, 3);
        ctx.fill();
        ctx.stroke();
        // Headlight
        ctx.fillStyle = "#ffe58f";
        ctx.fillRect(dir === 1 ? 10 : -12, -3, 2.5, 6);
        ctx.restore();
      }
    }

    raf = requestAnimationFrame(drawMetro);
  }

  function renderDock() {
    if (!metroData) return;
    const gu = app.lang === "gu";
    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "અમદાવાદ મેટ્રો" : "Ahmedabad Metro"}<span>${gu ? "બ્લુ અને રેડ લાઇન લાઇવ" : "Blue & Red Lines · Click any train to ride"}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        <div class="dock-actions" style="margin-top:0;margin-bottom:12px">
          ${[1, 2, 4].map((sp) => `<button type="button" class="btn ${speedMul === sp ? "primary" : ""}" data-spd="${sp}">${sp}× ${gu ? "ઝડપ" : "Speed"}</button>`).join("")}
          ${ridingTrain ? `<button type="button" class="btn" id="metro-leave">${gu ? "ટ્રેનમાંથી ઉતરો" : "Step Off Train"}</button>` : ""}
        </div>
        ${metroData.map((line) => `
          <div class="transit-card" style="border-left:4px solid ${line.color}">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
              <b>${app.esc(gu ? line.gu : line.name)}</b>
              <button type="button" class="btn" data-ride="${line.id}-0" style="padding:3px 9px;font-size:11px">${gu ? "સવારી કરો" : "Board Train"}</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:5px">
              ${line.stations.map((st) => `
                <button type="button" class="cat-pill" data-st="${line.id}:${st.idx}">${app.esc(gu ? st.gu : st.name)}${st.interchange ? " ★" : ""}</button>
              `).join("")}
            </div>
          </div>
        `).join("")}
      </div>
    `);

    document.querySelectorAll("[data-spd]").forEach((b) => {
      b.addEventListener("click", () => { speedMul = +b.dataset.spd; renderDock(); });
    });
    document.getElementById("metro-leave")?.addEventListener("click", () => { ridingTrain = null; renderDock(); });
    document.querySelectorAll("[data-ride]").forEach((b) => {
      b.addEventListener("click", () => {
        ridingTrain = b.dataset.ride;
        app.toast(gu ? "મેટ્રોમાં સવારી શરૂ!" : "Riding Ahmedabad Metro!");
        renderDock();
      });
    });
    document.querySelectorAll("[data-st]").forEach((b) => {
      b.addEventListener("click", () => {
        ridingTrain = null;
        const [lid, sidx] = b.dataset.st.split(":");
        const st = metroData.find((l) => l.id === lid)?.stations[+sidx];
        if (st) app.flyTo(st.x, st.y, 4.8);
      });
    });
  }

  app.toolEls.metro.addEventListener("click", () => {
    metroOn = !metroOn;
    app.toolEls.metro.setAttribute("aria-pressed", String(metroOn));
    if (!metroOn) {
      ridingTrain = null;
      app.closeDock();
      return;
    }
    loadMetro().then(() => {
      renderDock();
      if (!raf) { lastNow = performance.now(); raf = requestAnimationFrame(drawMetro); }
    });
  });

  window.paMetro = {
    click(pos) {
      if (!metroOn) return false;
      for (const tr of drawnTrains) {
        if (Math.hypot(tr.p.x - pos.x, tr.p.y - pos.y) <= 18) {
          ridingTrain = tr.id;
          app.toast(`Boarding ${tr.line.name} · Next: ${tr.pos.nextStation.name}`);
          renderDock();
          return true;
        }
      }
      return false;
    },
  };
})();
