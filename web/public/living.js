/**
 * Pixel Amdavad — Living City Layer
 * Animated Kankaria Lake Toy Train (Atal Express), Sabarmati Akshar River Cruise & boats,
 * and live green-yellow Ahmedabad auto-rickshaws & cars on main avenues.
 */
(() => {
  const app = window.paApp;
  const v = window.viewer;
  if (!app || !v) return;

  const cv = Object.assign(document.createElement("canvas"), { id: "living-layer" });
  cv.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;z-index:2";
  v.canvas.insertBefore(cv, v.overlaysContainer || null);
  const ctx = cv.getContext("2d");

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let enabled = localStorage.getItem("pa-living") !== "off";
  let raf = 0;

  // Build closed Kankaria Lake perimeter loop (~2.25 km circle) + Sabarmati Riverfront cruise channel
  let loopTrain = null;
  let riverChannels = null;
  let trafficRoutes = null;

  function buildPaths() {
    if (loopTrain || !app.data?.geo) return;
    // 1. Kankaria Lake perimeter ring around center (72.6012, 23.0063)
    const klon = 72.6012, klat = 23.0063;
    const ptsT = [];
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const lon = klon + 0.00335 * Math.cos(a);
      const lat = klat + 0.00310 * Math.sin(a);
      ptsT.push(app.ll2px(lon, lat));
    }
    loopTrain = measurePoly(ptsT, true);

    // 2. Sabarmati River channel segments (Subhash Bridge -> Ellis Bridge -> Atal Bridge -> Sardar Bridge)
    const rPts = [
      [72.5812, 23.0635],
      [72.5784, 23.0510],
      [72.5758, 23.0385],
      [72.5748, 23.0272],
      [72.5754, 23.0195],
      [72.5751, 23.0128],
      [72.5742, 23.0020],
    ].map(([lo, la]) => app.ll2px(lo, la));
    riverChannels = measurePoly(rPts, false);

    // 3. Key arterial traffic corridors for moving auto-rickshaws & cars
    const corridors = [
      // Ashram Road (Paldi -> Income Tax -> Wadaj)
      [[72.5675, 23.0085], [72.5698, 23.0218], [72.5702, 23.0345], [72.5696, 23.0468], [72.5720, 23.0595]],
      // Sabarmati Riverfront West Drive
      [[72.5718, 23.0018], [72.5731, 23.0148], [72.5735, 23.0275], [72.5744, 23.0410], [72.5772, 23.0560]],
      // Sabarmati Riverfront East Drive
      [[72.5762, 23.0025], [72.5771, 23.0155], [72.5768, 23.0285], [72.5782, 23.0430], [72.5808, 23.0565]],
      // C.G. Road (Panchvati -> Navrangpura -> Stadium Cross Rd)
      [[72.5558, 23.0245], [72.5596, 23.0315], [72.5624, 23.0382], [72.5665, 23.0438]],
      // Relief Road / Bhadra -> Kalupur Railway Station
      [[72.5805, 23.0262], [72.5875, 23.0268], [72.5945, 23.0276], [72.6005, 23.0278]],
      // S.G. Highway (Pakwan -> Thaltej -> Sola)
      [[72.5078, 23.0210], [72.5092, 23.0380], [72.5112, 23.0550], [72.5150, 23.0715]],
    ];
    trafficRoutes = corridors.map((c) => measurePoly(c.map(([lo, la]) => app.ll2px(lo, la)), false));
  }

  function measurePoly(pts, closed) {
    const segs = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dy = pts[i + 1][1] - pts[i][1];
      const len = Math.hypot(dx, dy);
      segs.push({ x0: pts[i][0], y0: pts[i][1], x1: pts[i + 1][0], y1: pts[i + 1][1], dx, dy, len, start: total });
      total += len;
    }
    return { segs, total, closed };
  }

  function samplePoly(poly, dist) {
    let d = poly.closed ? ((dist % poly.total) + poly.total) % poly.total : Math.max(0, Math.min(poly.total, dist));
    for (const s of poly.segs) {
      if (d <= s.start + s.len || s === poly.segs[poly.segs.length - 1]) {
        const t = s.len ? Math.max(0, Math.min(1, (d - s.start) / s.len)) : 0;
        return { x: s.x0 + s.dx * t, y: s.y0 + s.dy * t, angle: Math.atan2(s.dy, s.dx) };
      }
    }
    return { x: 0, y: 0, angle: 0 };
  }

  // Deterministic fleet of 44 moving street vehicles (autos, cars, AMTS)
  const fleet = Array.from({ length: 44 }, (_, i) => ({
    routeIdx: i % 6,
    dir: i % 2 === 0 ? 1 : -1,
    offset: (i * 0.137) % 1,
    speed: 22 + (i % 5) * 6,
    kind: i % 3 === 0 ? "car" : i % 7 === 0 ? "bus" : "auto",
    col: ["#f2f1ec", "#be3b2e", "#2d5a94", "#b8bcc2"][i % 4],
  }));

  function viewMetrics() {
    const b = v.viewport.getBounds(true);
    const cw = v.container.clientWidth || innerWidth;
    const ch = v.container.clientHeight || innerHeight;
    const aw = app.LOGICAL_W || 32768;
    const z = cw / (b.width * aw);
    return { z, x0: b.x * aw, y0: b.y * aw, cw, ch };
  }

  function nightFactor() {
    const fl = window.icFlights;
    if (!fl || !fl.light) return 0;
    const t = Date.now() / 1000;
    const sky = fl.light(t);
    return sky ? sky.n : 0;
  }

  function draw(nowMs) {
    raf = 0;
    if (!enabled || !app.data) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      return;
    }
    buildPaths();
    if (!loopTrain) return;

    const dpr = Math.min(devicePixelRatio || 1, 2);
    const V = viewMetrics();
    const w = Math.ceil(V.cw * dpr);
    const h = Math.ceil(V.ch * dpr);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
      cv.style.width = `${V.cw}px`;
      cv.style.height = `${V.ch}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, V.cw, V.ch);

    const ai = v.world.getItemAt(0);
    if (!ai || ai.getOpacity() < 0.25) return;

    const t = calm.matches ? 12 : nowMs / 1000;
    const s = V.z;
    const N = nightFactor();
    const toScr = (px, py) => [(px - V.x0) * s, (py - V.y0) * s];

    // 1. Kankaria Lake Toy Train (Atal Express): locomotive + 3 coaches
    if (V.z >= 0.14) {
      const trainBase = t * 24;
      const coachCols = ["#d94a38", "#f4a261", "#2a9d8f", "#3a86ff"];
      for (let c = 3; c >= 0; c--) {
        const pt = samplePoly(loopTrain, trainBase - c * (12 / Math.max(0.25, Math.min(1, s * 2)) * 0.45));
        const [sx, sy] = toScr(pt.x, pt.y);
        if (sx < -40 || sx > V.cw + 40 || sy < -40 || sy > V.ch + 40) continue;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(pt.angle);
        const bw = Math.max(6, Math.min(16, 11 * Math.sqrt(s)));
        const bh = Math.max(3.5, bw * 0.52);
        ctx.fillStyle = "rgba(25,22,20,0.4)";
        ctx.fillRect(-bw / 2 + 1.5, -bh / 2 + 2, bw, bh);
        ctx.fillStyle = coachCols[c];
        ctx.strokeStyle = "#1f1a16";
        ctx.lineWidth = 1;
        ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
        ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
        if (c === 0) {
          // Smokestack puff & warm front headlamp
          ctx.fillStyle = "#ffe08a";
          ctx.beginPath();
          ctx.arc(bw / 2 + 1, 0, Math.max(1.5, bh * 0.35), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 2. Sabarmati Riverfront Boats & Akshar River Cruise
    if (V.z >= 0.12 && riverChannels) {
      for (let b = 0; b < 4; b++) {
        const rawPhase = ((t * (10 + b * 2.5) + b * 680) % (riverChannels.total * 2));
        const forward = rawPhase <= riverChannels.total;
        const d = forward ? rawPhase : (riverChannels.total * 2 - rawPhase);
        const pt = samplePoly(riverChannels, d);
        const [sx, sy] = toScr(pt.x, pt.y);
        if (sx < -40 || sx > V.cw + 40 || sy < -40 || sy > V.ch + 40) continue;
        const ang = forward ? pt.angle : pt.angle + Math.PI;
        const isCruise = b === 0;
        const bl = Math.max(7, Math.min(22, (isCruise ? 17 : 10) * Math.sqrt(s)));
        const bw = bl * 0.42;

        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(ang);
        // V-shaped white water wake
        ctx.strokeStyle = "rgba(240, 250, 255, 0.45)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-bl * 0.4, 0);
        ctx.lineTo(-bl * 1.4, -bw * 1.3);
        ctx.moveTo(-bl * 0.4, 0);
        ctx.lineTo(-bl * 1.4, bw * 1.3);
        ctx.stroke();

        // Boat hull + cabin
        ctx.fillStyle = isCruise ? "#f7f3eb" : "#e88b3a";
        ctx.strokeStyle = "#20303c";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bl * 0.6, 0);
        ctx.lineTo(bl * 0.15, -bw * 0.55);
        ctx.lineTo(-bl * 0.55, -bw * 0.45);
        ctx.lineTo(-bl * 0.55, bw * 0.45);
        ctx.lineTo(bl * 0.15, bw * 0.55);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (isCruise) {
          ctx.fillStyle = "#2a6f97";
          ctx.fillRect(-bl * 0.35, -bw * 0.3, bl * 0.55, bw * 0.6);
        }
        ctx.restore();
      }
    }

    // 3. Moving Ahmedabad Auto-Rickshaws & Avenue Traffic (visible on zoom-in)
    if (V.z >= 0.34 && trafficRoutes) {
      for (const vh of fleet) {
        const route = trafficRoutes[vh.routeIdx];
        if (!route) continue;
        const prog = ((vh.offset * route.total + vh.dir * t * vh.speed) % route.total + route.total) % route.total;
        const pt = samplePoly(route, prog);
        const laneOff = vh.dir * 3.5;
        const px = pt.x - Math.sin(pt.angle) * laneOff;
        const py = pt.y + Math.cos(pt.angle) * laneOff;
        const [sx, sy] = toScr(px, py);
        if (sx < -24 || sx > V.cw + 24 || sy < -24 || sy > V.ch + 24) continue;

        const ang = vh.dir > 0 ? pt.angle : pt.angle + Math.PI;
        const sc = Math.max(0.75, Math.min(1.8, Math.sqrt(s) * 0.95));
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(ang);
        ctx.scale(sc, sc);
        if (vh.kind === "auto") {
          // Authentic green & yellow Ahmedabad auto-rickshaw
          ctx.fillStyle = "rgba(0,0,0,0.32)";
          ctx.fillRect(-4, -2, 8, 5.5);
          ctx.fillStyle = "#1c7c45";
          ctx.fillRect(-4, -3, 8, 5);
          ctx.fillStyle = "#f2c22b";
          ctx.fillRect(1, -2.5, 3, 4);
          ctx.fillStyle = "#202226";
          ctx.fillRect(-4, -2.5, 5, 4);
        } else if (vh.kind === "bus") {
          ctx.fillStyle = "rgba(0,0,0,0.32)";
          ctx.fillRect(-8, -2.5, 16, 6.5);
          ctx.fillStyle = "#d14132";
          ctx.fillRect(-8, -3.5, 16, 6);
          ctx.fillStyle = "#e8e3d8";
          ctx.fillRect(-6, -2.5, 12, 4);
        } else {
          ctx.fillStyle = "rgba(0,0,0,0.3)";
          ctx.fillRect(-5, -2.2, 10, 5.5);
          ctx.fillStyle = vh.col;
          ctx.fillRect(-5, -3, 10, 5);
          ctx.fillStyle = "#3a4959";
          ctx.fillRect(-2, -2.2, 4.5, 3.4);
        }
        if (N > 0.15) {
          ctx.fillStyle = `rgba(255, 240, 175, ${(0.55 * N).toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(4, -2);
          ctx.lineTo(14, -5);
          ctx.lineTo(14, 4);
          ctx.lineTo(4, 1);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
    }

    if (!calm.matches && enabled) {
      raf = requestAnimationFrame(draw);
    }
  }

  function wake() {
    if (!raf && enabled) raf = requestAnimationFrame(draw);
  }
  for (const ev of ["open", "viewport-change", "animation", "resize", "tile-drawn"]) {
    v.addHandler(ev, wake);
  }
  window.addEventListener("pa-ready", wake);

  window.paLiving = {
    get on() { return enabled; },
    toggle(next) {
      enabled = typeof next === "boolean" ? next : !enabled;
      try { localStorage.setItem("pa-living", enabled ? "on" : "off"); } catch {}
      if (!enabled) {
        cancelAnimationFrame(raf);
        raf = 0;
        ctx.clearRect(0, 0, cv.width, cv.height);
      } else {
        wake();
      }
      return enabled;
    },
  };

  wake();
})();
