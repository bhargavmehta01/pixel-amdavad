/**
 * Aapdu Amdavad — Heritage Walks & Food Trails Overlay + Guided Tour
 */
(() => {
  const app = window.paApp;
  if (!app) return;

  const canvas = document.createElement("canvas");
  canvas.className = "overlay-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  let trailsData = null;
  let activeTrail = null;
  let tourIdx = 0;
  let tourTimer = 0;
  let raf = 0;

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

  function loadTrails() {
    if (trailsData) return Promise.resolve(trailsData);
    return fetch("/trails_data.json").then((r) => r.json()).then((d) => { trailsData = d.trails || []; return trailsData; });
  }

  function toScreen(ix, iy) {
    if (!app.v.world.getItemCount()) return null;
    return app.v.viewport.pixelFromPoint(app.toVp(ix, iy), true);
  }

  function drawOverlay(nowMs) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (!activeTrail || !activeTrail.stops?.length) {
      raf = 0;
      return;
    }
    const pts = activeTrail.stops.map((s) => ({ ...s, p: toScreen(s.x, s.y) })).filter((s) => s.p);
    if (pts.length > 1) {
      ctx.save();
      ctx.strokeStyle = activeTrail.color || "#e5b35a";
      ctx.lineWidth = 4;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.setLineDash([10, 7]);
      ctx.lineDashOffset = -(nowMs / 45);
      ctx.shadowColor = activeTrail.color || "#e5b35a";
      ctx.shadowBlur = 10;
      ctx.beginPath();
      pts.forEach((s, idx) => (idx === 0 ? ctx.moveTo(s.p.x, s.p.y) : ctx.lineTo(s.p.x, s.p.y)));
      ctx.stroke();
      ctx.restore();
    }

    for (const s of pts) {
      const isCur = activeTrail.stops[tourIdx]?.slug === s.slug;
      ctx.save();
      ctx.beginPath();
      ctx.arc(s.p.x, s.p.y, isCur ? 13 : 10, 0, Math.PI * 2);
      ctx.fillStyle = isCur ? "#ffffff" : (activeTrail.color || "#e5b35a");
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#1a1410";
      ctx.stroke();
      ctx.fillStyle = "#1a1410";
      ctx.font = "bold 11px DM Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(s.n), s.p.x, s.p.y + 0.5);
      ctx.restore();
    }
    raf = requestAnimationFrame(drawOverlay);
  }

  function stopTour() {
    clearInterval(tourTimer);
    tourTimer = 0;
  }

  function focusStop(idx) {
    if (!activeTrail || !activeTrail.stops[idx]) return;
    tourIdx = idx;
    const st = activeTrail.stops[idx];
    renderTrailDock();
    app.flyTo(st.x, st.y, app.LOGICAL_W / (innerWidth<760?560:940));
  }

  function renderTrailDock() {
    if (!trailsData) return;
    const gu = app.lang === "gu";
    if (!activeTrail) {
      app.showDock(`
        <div class="dock-h">
          <h2>${gu ? "હેરિટેજ અને ફૂડ પથ" : "Heritage Walks & Food Trails"}<span>${gu ? "અમદાવાદની ૬ ખાસ સફર" : "6 curated routes across Amdavad"}</span></h2>
          <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
        </div>
        <div class="dock-body">
          ${trailsData.map((tr) => `
            <div class="trail-card" data-tid="${tr.id}">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px">
                <b style="color:${tr.color}">${app.esc(gu ? tr.gu : tr.name)}</b>
                <span class="badge">${app.esc(tr.kind === "food" ? (gu ? "ખાણીપીણી" : "Food") : (gu ? "વારસો" : "Heritage"))}</span>
              </div>
              <div style="font-size:11.5px;color:#b5a795;margin-bottom:5px">${app.esc(tr.duration)} · ${app.esc(tr.distance)} · ${app.esc(tr.bestTime)}</div>
              <div style="font-size:12.5px;color:#e4dacb">${app.esc(gu ? tr.summaryGu : tr.summary)}</div>
            </div>
          `).join("")}
        </div>
      `, "trails");
      document.querySelectorAll(".trail-card").forEach((el) => {
        el.addEventListener("click", () => {
          activeTrail = trailsData.find((t) => t.id === el.dataset.tid);
          tourIdx = 0;
          stopTour();
          if (!raf) raf = requestAnimationFrame(drawOverlay);
          focusStop(0);
        });
      });
      return;
    }

    app.showDock(`
      <div class="dock-h">
        <h2>${app.esc(gu ? activeTrail.gu : activeTrail.name)}<span>${app.esc(activeTrail.duration)} · ${app.esc(activeTrail.distance)}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        <div class="dock-actions" style="margin-top:0;margin-bottom:12px">
          <button type="button" class="btn" id="trail-back">← ${gu ? "બધા પથ" : "All Trails"}</button>
          <button type="button" class="btn primary" id="trail-auto">${tourTimer ? (gu ? "થોભો" : "Pause Tour") : (gu ? "સફર શરૂ કરો" : "Walk Trail")}</button>
          <button type="button" class="btn" id="trail-next">${gu ? "આગળ" : "Next"} →</button>
        </div>
        <p style="font-size:12.5px;color:#b5a795">${app.esc(activeTrail.bestTime)} · ${app.esc(gu ? activeTrail.summaryGu : activeTrail.summary)}</p>
        <div>
          ${activeTrail.stops.map((st, idx) => {
            const open = app.isOpenNow(st);
            return `
              <div class="stop-item" data-sidx="${idx}" style="${idx === tourIdx ? "background:rgba(229,179,90,0.12);border-radius:8px;padding:8px" : ""}">
                <span class="stop-num">${st.n}</span>
                <div style="min-width:0">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                    <b>${app.esc(gu ? st.gu : st.name)}</b>
                    <span class="badge ${open ? "open" : "closed"}" style="font-size:10px;padding:2px 6px">${open===null ? (gu ? "સ્થાનિક માહિતી તપાસો" : "Check local access") : open ? (gu ? "સામાન્ય રીતે ખુલ્લું" : "Usually open") : (gu ? "સામાન્ય રીતે બંધ" : "Usually closed")}</span>
                  </div>
                  <div style="font-size:12px;color:#b5a795;margin-top:2px">${app.esc(st.note)}</div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `, "trails");

    document.getElementById("trail-back")?.addEventListener("click", () => {
      activeTrail = null;
      stopTour();
      renderTrailDock();
    });
    document.getElementById("trail-next")?.addEventListener("click", () => {
      focusStop((tourIdx + 1) % activeTrail.stops.length);
    });
    document.getElementById("trail-auto")?.addEventListener("click", () => {
      if (tourTimer) {
        stopTour();
        renderTrailDock();
      } else {
        tourTimer = setInterval(() => focusStop((tourIdx + 1) % activeTrail.stops.length), 5200);
        renderTrailDock();
      }
    });
    document.querySelectorAll(".stop-item").forEach((el) => {
      el.addEventListener("click", () => {
        stopTour();
        focusStop(+el.dataset.sidx);
      });
    });
  }

  app.toolEls.trails.addEventListener("click", () => {
    const on = app.toolEls.trails.getAttribute("aria-pressed") === "true";
    if (on) {
      activeTrail = null;
      stopTour();
      app.toolEls.trails.setAttribute("aria-pressed", "false");
      app.closeDock();
      return;
    }
    app.toolEls.trails.setAttribute("aria-pressed", "true");
    loadTrails().then(() => renderTrailDock());
  });

  function dismiss() {
    stopTour();
    activeTrail=null;
    app.toolEls.trails.setAttribute("aria-pressed","false");
    cancelAnimationFrame(raf);raf=0;
    ctx.clearRect(0,0,innerWidth,innerHeight);
  }
  window.paTrails = { stopTour, dismiss };
  addEventListener("pa-lang-change",()=>{if(document.querySelector(".dock").dataset.mode==="trails")renderTrailDock();});
})();
