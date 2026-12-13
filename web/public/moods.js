/**
 * Pixel Amdavad — Amdavad Moods (Daylight / Amdavad Night / Uttarayan Kites)
 * & 1411–2026 Era Timeline Bar
 */
(() => {
  const app = window.paApp;
  if (!app) return;

  const canvas = document.createElement("canvas");
  canvas.className = "overlay-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  const MOODS = ["auto", "day", "night", "uttarayan"];
  const MOOD_LABELS = {
    en: { auto: "Auto Live Sky", day: "Daylight", night: "Amdavad Night", uttarayan: "Uttarayan Kites" },
    gu: { auto: "ઓટો લાઇવ આકાશ", day: "દિવસ", night: "અમદાવાદ રાત્રિ", uttarayan: "ઉત્તરાયણ પતંગ" },
  };
  let mood = new URLSearchParams(location.search).get("light") || "day";
  let raf = 0;

  // Seeded Uttarayan patang kites across the 32K Walled City & Riverfront
  const KITE_COLORS = ["#e63946", "#f4a261", "#e9c46a", "#2a9d8f", "#457b9d", "#ff6b6b", "#9b5de5", "#00bbf9"];
  const kites = Array.from({ length: 46 }, (_, i) => ({
    x: 17600 + ((i * 1191) % 4400) - 900,
    y: 7400 + ((i * 723) % 3400),
    vx: 16 + (i % 5) * 4,
    vy: -6 + ((i % 7) - 3) * 2.5,
    phase: i * 0.7,
    size: 8 + (i % 4) * 2,
    col: KITE_COLORS[i % KITE_COLORS.length],
  }));

  // Glowing night hotspots (lon, lat, radius, warm/teal tint)
  const NIGHT_LIGHTS = [
    [72.5835, 23.0265, 95, "rgba(255, 185, 80, 0.45)"], // Manek Chowk
    [72.5800, 23.0260, 75, "rgba(255, 175, 70, 0.38)"], // Bhadra
    [72.5752, 23.0155, 85, "rgba(95, 215, 235, 0.45)"], // Atal Bridge
    [72.5735, 23.0255, 70, "rgba(255, 200, 110, 0.35)"], // Riverfront
    [72.6012, 23.0063, 110, "rgba(255, 195, 95, 0.42)"], // Kankaria Lake
    [72.5975, 23.0919, 130, "rgba(215, 235, 255, 0.48)"], // Motera Stadium
    [72.5612, 23.0257, 75, "rgba(255, 170, 90, 0.38)"], // Law Garden
    [72.6347, 23.0772, 90, "rgba(130, 220, 255, 0.38)"], // SVPI Airport
    [72.5055, 23.0422, 85, "rgba(255, 190, 100, 0.35)"], // Sindhu Bhavan Rd
  ];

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
    if (!app.v.world.getItemCount()) return null;
    return app.v.viewport.pixelFromPoint(app.toVp(ix, iy), true);
  }

  function drawFrame(nowMs) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (mood !== "uttarayan") {
      raf = 0;
      return;
    }
    const t = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : nowMs / 1000;
    const zoom = app.v.viewport.getZoom(true);

    if (mood === "uttarayan") {
      for (const k of kites) {
        const kx = k.x + Math.sin(t * 0.7 + k.phase) * 90 + ((t * k.vx) % 1800) - 900;
        const ky = k.y + Math.cos(t * 0.9 + k.phase) * 45 + Math.sin(t * 0.35 + k.phase) * 60;
        // Keep a few festival kites in view when visiting other neighbourhoods.
        const p = k.phase<6
          ? {x:((k.x + t*k.vx*.4)%(innerWidth+80))-40,y:(k.y*1.7%innerHeight)+Math.sin(t+k.phase)*14}
          : toScreen(kx, ky);
        if (!p || p.x < -40 || p.x > innerWidth + 40 || p.y < -40 || p.y > innerHeight + 40) continue;

        const tilt = Math.sin(t * 2.8 + k.phase) * 0.32;
        const s = Math.max(5, Math.min(18, k.size * Math.sqrt(zoom * 0.7)));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(tilt);

        // String trail
        ctx.strokeStyle = "rgba(255,255,255,0.28)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, s);
        ctx.quadraticCurveTo(-8, s + 22, -14, s + 44);
        ctx.stroke();

        // Diamond patang body
        ctx.fillStyle = k.col;
        ctx.strokeStyle = "#1d1610";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.85, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.85, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Triangular tail (fuddi)
        ctx.beginPath();
        ctx.moveTo(0, s);
        ctx.lineTo(-s * 0.35, s * 1.45);
        ctx.lineTo(s * 0.35, s * 1.45);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    raf = requestAnimationFrame(drawFrame);
  }

  function setMood(next) {
    mood = next;
    document.body.classList.toggle("dark-map", mood==="night");
    app.toolEls.mood.setAttribute("aria-pressed", String(mood !== "auto"));
    const fl = window.icFlights;
    if (fl && fl.setLightMode) {
      fl.setLightMode(mood === "uttarayan" ? "day" : mood);
    }
    const lbl = MOOD_LABELS[app.lang]?.[mood] || MOOD_LABELS.en[mood];
    app.toast(lbl);
    if (mood === "uttarayan" && !raf) {
      raf = requestAnimationFrame(drawFrame);
    } else if (mood !== "uttarayan") {
      cancelAnimationFrame(raf);
      raf = 0;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
    }
  }

  app.toolEls.mood.addEventListener("click", () => {
    const idx = (MOODS.indexOf(mood) + 1) % MOODS.length;
    setMood(MOODS[idx]);
  });

  // 1411–2026 Era Timeline Floating Bar
  const eraBar = document.createElement("div");
  eraBar.className = "era-bar chip";
  eraBar.hidden = true;
  document.body.appendChild(eraBar);
  let activeEpoch = "all";

  function renderEraBar() {
    const epochs = app.data?.epochs || [];
    eraBar.innerHTML = epochs.map((ep) => `
      <button type="button" class="era-btn ${activeEpoch === ep.id ? "on" : ""}" data-epoch="${ep.id}">
        ${app.esc(app.lang === "gu" ? ep.gu : ep.label)}
      </button>
    `).join("");
  }

  eraBar.addEventListener("click", (e) => {
    const btn = e.target.closest(".era-btn");
    if (!btn) return;
    activeEpoch = btn.dataset.epoch;
    app.setEpochFilter(activeEpoch);
    renderEraBar();
  });

  app.toolEls.eras.addEventListener("click", () => {
    eraBar.hidden = !eraBar.hidden;
    app.toolEls.eras.setAttribute("aria-pressed", String(!eraBar.hidden));
    if (!eraBar.hidden) renderEraBar();
  });

  addEventListener("pa-lang-change", () => { if (!eraBar.hidden) renderEraBar(); });
  addEventListener("pa-ready", () => { if (!eraBar.hidden) renderEraBar(); });
})();
