/**
 * Pixel Amdavad — BRTS Janmarg Buses running on IST schedule
 */
(() => {
  const app = window.paApp;
  if (!app) return;

  const canvas = document.createElement("canvas");
  canvas.className = "overlay-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  let busOn = false;
  let routes = null;
  let raf = 0;
  let followBus = null;
  let drawnBuses = [];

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

  function loadBus() {
    if (routes) return Promise.resolve(routes);
    return fetch("/bus_data.json").then((r) => r.json()).then((d) => {
      routes = d.routes || [];
      for (const rt of routes) {
        const cum = [0];
        for (let i = 1; i < rt.stops.length; i++) {
          const a = rt.stops[i - 1], b = rt.stops[i];
          cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
        }
        rt.cum = cum;
        rt.totalLen = cum[cum.length - 1] || 1;
      }
      return routes;
    });
  }

  function toScreen(ix, iy) {
    const it = app.v.world.getItemAt(0);
    if (!it) return null;
    return app.v.viewport.pixelFromPoint(it.imageToViewportCoordinates(ix, iy), true);
  }

  function posAlong(rt, u) {
    const target = Math.max(0, Math.min(1, u)) * rt.totalLen;
    let i = 0;
    while (i < rt.cum.length - 2 && rt.cum[i + 1] < target) i++;
    const segLen = (rt.cum[i + 1] - rt.cum[i]) || 1;
    const f = (target - rt.cum[i]) / segLen;
    const a = rt.stops[i], b = rt.stops[i + 1];
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, ang: Math.atan2(b.y - a.y, b.x - a.x), next: f > 0.5 ? b : a };
  }

  function drawBuses() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    drawnBuses = [];
    if (!busOn || !routes) { raf = 0; return; }

    const nowSec = Date.now() / 1000;
    for (const rt of routes) {
      const pts = rt.stops.map((s) => toScreen(s.x, s.y)).filter(Boolean);
      if (pts.length > 1) {
        ctx.save();
        ctx.strokeStyle = rt.color;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
        ctx.restore();
      }

      for (let bIdx = 0; bIdx < 4; bIdx++) {
        const dir = bIdx % 2 === 0 ? 1 : -1;
        const uRaw = ((nowSec / 180 + bIdx * 0.25) % 1);
        const u = dir === 1 ? uRaw : 1 - uRaw;
        const pos = posAlong(rt, u);
        const p = toScreen(pos.x, pos.y);
        if (!p) continue;
        const bid = `${rt.num}-${bIdx}`;
        drawnBuses.push({ bid, rt, pos, p });
        if (followBus === bid) app.flyTo(pos.x, pos.y, Math.max(4.5, app.v.viewport.getZoom(true)), true);

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(pos.ang);
        ctx.fillStyle = rt.color;
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(-9, -4, 18, 8, 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
    raf = requestAnimationFrame(drawBuses);
  }

  function renderDock() {
    if (!routes) return;
    const gu = app.lang === "gu";
    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "BRTS જનમાર્ગ બસ" : "BRTS Janmarg Buses"}<span>${gu ? "અમદાવાદ કોરિડોર" : "Dedicated BRT corridors · Click bus to follow"}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        ${followBus ? `<button type="button" class="btn" id="bus-unfollow" style="margin-bottom:10px">${gu ? "બસ છોડો" : "Stop Following"}</button>` : ""}
        ${routes.map((rt) => `
          <div class="transit-card" style="border-left:4px solid ${rt.color}" data-broute="${rt.num}">
            <div style="display:flex;align-items:center;justify-content:space-between">
              <b>#${rt.num} · ${app.esc(gu ? rt.gu : rt.name)}</b>
              <span class="badge">${rt.stops.length} stops</span>
            </div>
            <div style="font-size:11.5px;color:#b5a795;margin-top:4px">${rt.stops.map((s) => s.name).join(" → ")}</div>
          </div>
        `).join("")}
      </div>
    `);
    document.getElementById("bus-unfollow")?.addEventListener("click", () => { followBus = null; renderDock(); });
    document.querySelectorAll("[data-broute]").forEach((el) => {
      el.addEventListener("click", () => {
        const rt = routes.find((r) => r.num === el.dataset.broute);
        if (rt && rt.stops[0]) {
          followBus = `${rt.num}-0`;
          renderDock();
        }
      });
    });
  }

  app.toolEls.bus.addEventListener("click", () => {
    busOn = !busOn;
    app.toolEls.bus.setAttribute("aria-pressed", String(busOn));
    if (!busOn) { followBus = null; app.closeDock(); return; }
    loadBus().then(() => {
      renderDock();
      if (!raf) raf = requestAnimationFrame(drawBuses);
    });
  });

  window.paBus = {
    click(pos) {
      if (!busOn) return false;
      for (const b of drawnBuses) {
        if (Math.hypot(b.p.x - pos.x, b.p.y - pos.y) <= 16) {
          followBus = b.bid;
          app.toast(`BRTS #${b.rt.num} · Next stop: ${b.pos.next.name}`);
          renderDock();
          return true;
        }
      }
      return false;
    },
  };
})();
