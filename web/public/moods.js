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

  const MOODS = ["day", "night", "uttarayan"];
  const MOOD_LABELS = {
    en: { day: "Daylight", night: "Amdavad Night", uttarayan: "Uttarayan Kites" },
    gu: { day: "દિવસ", night: "અમદાવાદ રાત્રિ", uttarayan: "ઉત્તરાયણ પતંગ" },
  };
  let mood = "day";
  let raf = 0;

  // Seeded Uttarayan patang kites across the Walled City & Riverfront
  const KITE_COLORS = ["#e63946", "#f4a261", "#e9c46a", "#2a9d8f", "#457b9d", "#ff6b6b", "#9b5de5", "#00bbf9"];
  const kites = Array.from({ length: 42 }, (_, i) => ({
    x: 11200 + ((i * 791) % 3400) - 900,
    y: 4400 + ((i * 523) % 2400),
    vx: 14 + (i % 5) * 4,
    vy: -6 + ((i % 7) - 3) * 2.5,
    phase: i * 0.7,
    size: 7 + (i % 4) * 2,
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
    const it = app.v.world.getItemAt(0);
    if (!it) return null;
    return app.v.viewport.pixelFromPoint(it.imageToViewportCoordinates(ix, iy), true);
  }

  function drawFrame(nowMs) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (mood === "day") {
      raf = 0;
      return;
    }
    const t = nowMs / 1000;
    const zoom = app.v.viewport.getZoom(true);

    if (mood === "night") {
      // Subtle night vignette + glowing city hubs
      const grad = ctx.createRadialGradient(innerWidth / 2, innerHeight / 2, innerWidth * 0.2, innerWidth / 2, innerHeight / 2, innerWidth * 0.78);
      grad.addColorStop(0, "rgba(10, 14, 28, 0)");
      grad.addColorStop(1, "rgba(8, 12, 24, 0.42)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, innerWidth, innerHeight);

      if (app.data) {
        for (const [lon, lat, rBase, col] of NIGHT_LIGHTS) {
          const [ix, iy] = app.ll2px(lon, lat);
          const p = toScreen(ix, iy);
          if (!p || p.x < -150 || p.x > innerWidth + 150 || p.y < -150 || p.y > innerHeight + 150) continue;
          const r = Math.max(18, Math.min(180, rBase * Math.sqrt(zoom) * (0.94 + 0.06 * Math.sin(t * 2 + ix))));
          const g = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, r);
          g.addColorStop(0, col);
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (mood === "uttarayan") {
      for (const k of kites) {
        const kx = k.x + Math.sin(t * 0.7 + k.phase) * 90 + ((t * k.vx) % 1800) - 900;
        const ky = k.y + Math.cos(t * 0.9 + k.phase) * 45 + Math.sin(t * 0.35 + k.phase) * 60;
        const p = toScreen(kx, ky);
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
    document.body.classList.toggle("mood-night", mood === "night");
    app.toolEls.mood.setAttribute("aria-pressed", String(mood !== "day"));
    const lbl = MOOD_LABELS[app.lang]?.[mood] || MOOD_LABELS.en[mood];
    app.toast(lbl);
    if (mood !== "day" && !raf) {
      raf = requestAnimationFrame(drawFrame);
    } else if (mood === "day") {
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
