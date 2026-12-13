// Ahmedabad Metro: curved Blue & Red lines from real OSM geometry (metro_amd.json),
// articulated 4-car silver trains on viaducts & underground through Shahpur–Kankaria East tunnel,
// Old High Court interchange journey planner, sights ticker, 1x/2x/4x speed, and chime.
(() => {
  const CRUISE = 25, ACCEL = 1.0, BRAKE = 1.1;
  const DWELL = 6, TURN = 8;
  const SPACING = 3200;
  const CARS = 4, CAR = 22, GAP = 1, WIDE = 2.9, TALL = 3.8;

  function decode(r) {
    const n = r.x.length, x = new Float64Array(n), y = new Float64Array(n), h = new Float32Array(n);
    for (let i = 0, a = 0, b = 0; i < n; i++) { x[i] = a += r.x[i]; y[i] = b += r.y[i]; }
    for (let i = 0, k = 0; i < r.h.length; i += 2) { h.fill(r.h[i], k, k + r.h[i + 1]); k += r.h[i + 1]; }
    return { x, y, h, n, step: r.step, len: r.len, tun: r.tun, hid: r.hid || [], st: r.st, cut: r.tun.concat(r.hid || []).sort((p, q) => p[0] - q[0]) };
  }
  function at(R, d, out) {
    const i = Math.max(0, Math.min(R.n - 2, Math.floor(d / R.step))), f = Math.max(0, Math.min(1, d / R.step - i));
    out[0] = R.x[i] + (R.x[i + 1] - R.x[i]) * f; out[1] = R.y[i] + (R.y[i + 1] - R.y[i]) * f; out[2] = R.h[i] + (R.h[i + 1] - R.h[i]) * f;
    return out;
  }
  const inside = (spans, d) => { for (const s of spans) if (d >= s[0] && d <= s[1]) return true; return false; };
  function open(R, a, b) {
    let x = a, best = null;
    const keep = (p, q) => { if (q > p && (!best || q - p > best[1] - best[0])) best = [p, q]; };
    for (const s of R.cut) if (s[1] > a && s[0] < b) { keep(x, s[0]); x = Math.max(x, s[1]); }
    keep(x, b);
    return best;
  }
  function timetable(routes) {
    const segs = []; let t = 0;
    const add = s => { s.t = t; t += s.T; segs.push(s); };
    routes.forEach((R, r) => R.st.forEach((s, k) => {
      if (k) {
        const d = R.st[k - 1][0], D = s[0] - d, vp = Math.min(CRUISE, Math.sqrt(2 * D / (1 / ACCEL + 1 / BRAKE)));
        const Ta = vp / ACCEL, Tb = vp / BRAKE, Tc = (D - vp * (Ta + Tb) / 2) / vp;
        add({ r, k, d, D, vp, Ta, Tb, Tc, T: Ta + Tc + Tb });
      }
      add({ r, k, d: s[0], D: 0, T: k ? DWELL : TURN });
    }));
    return { segs, T: t };
  }
  function where(tt, t, out) {
    t %= tt.T; if (t < 0) t += tt.T;
    let a = 0, b = tt.segs.length - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (tt.segs[m].t <= t) a = m; else b = m - 1; }
    const s = tt.segs[a], u = t - s.t; let x = 0, v = 0;
    if (s.D) {
      if (u < s.Ta) { const q = u / s.Ta; x = s.vp * s.Ta * (q * q * q - q * q * q * q / 2); v = s.vp * q * q * (3 - 2 * q); }
      else if (u < s.Ta + s.Tc) { x = s.vp * (s.Ta / 2 + u - s.Ta); v = s.vp; }
      else { const q = Math.max(0, (s.T - u) / s.Tb); x = s.D - s.vp * s.Tb * (q * q * q - q * q * q * q / 2); v = s.vp * q * q * (3 - 2 * q); }
    }
    out.seg = s; out.d = s.d + x; out.v = v;
    return out;
  }
  function due(tt, t, r, k, spare) {
    const s = tt.segs.find(q => q.r === r && q.k === k && !q.D);
    if (!s || !tt.segs.some(q => q.r === r && q.k === k + 1)) return -1;
    let o = (t - s.t) % tt.T; if (o < 0) o += tt.T;
    return o < s.T - spare ? 0 : tt.T - o;
  }
  function plan(lines, a, b) {
    const name = (L, k) => L.routes[0].st[k][1].trim(), key = (L, k) => lines.indexOf(L) + ':' + k;
    const dist = new Map([[key(a[0], a[1]), 0]]), prev = new Map(), todo = [a];
    while (todo.length) {
      todo.sort((p, q) => dist.get(key(p[0], p[1])) - dist.get(key(q[0], q[1])));
      const [L, k] = todo.shift(), d = dist.get(key(L, k));
      if (L === b[0] && k === b[1]) break;
      const next = [[L, k - 1, 1], [L, k + 1, 1]];
      for (const M of lines) if (M !== L) M.routes[0].st.forEach((q, j) => { if (q[1].trim() === name(L, k)) next.push([M, j, 3]); });
      for (const [M, j, c] of next) {
        if (j < 0 || j >= M.routes[0].st.length) continue;
        const id = key(M, j);
        if (!dist.has(id) || d + c < dist.get(id)) { dist.set(id, d + c); prev.set(id, [L, k]); if (!todo.some(q => q[0] === M && q[1] === j)) todo.push([M, j]); }
      }
    }
    if (!dist.has(key(b[0], b[1]))) return null;
    const path = [b]; while (key(path[0][0], path[0][1]) !== key(a[0], a[1])) path.unshift(prev.get(key(path[0][0], path[0][1])));
    const legs = [];
    for (let i = 1; i < path.length; i++) {
      const [L, k] = path[i - 1], [M, j] = path[i], g = legs[legs.length - 1];
      if (L !== M) continue;
      if (g && g.line === L && g.b === k) g.b = j; else legs.push({ line: L, a: k, b: j, r: j > k ? 0 : 1 });
    }
    return legs;
  }
  function minutes(legs) {
    let t = 40 * (legs.length - 1);
    for (const g of legs) { const n = g.line.routes[0].st.length, ka = g.r ? n - 1 - g.a : g.a, kb = g.r ? n - 1 - g.b : g.b; for (const q of g.line.tt.segs) if (q.r === g.r && q.k > ka && q.k <= kb) t += q.T; }
    return Math.max(1, Math.round(t / 60));
  }
  function fleet(file) {
    const trains = [];
    const lines = file.lines.filter(L => L.routes.length === 2 && L.routes.every(r => r.st.length > 1)).map(L => {
      const routes = L.routes.map(decode), tt = timetable(routes);
      const run = routes.reduce((s, R) => s + R.st[R.st.length - 1][0] - R.st[0][0], 0), n = Math.max(1, Math.round(run / SPACING));
      const line = { id: L.id, ref: L.ref, en: L.en, gu: L.gu || L.ta || '', c: L.c, km: L.km, more: L.more || [], routes, tt };
      for (let i = 0; i < n; i++) trains.push({ line, phase: tt.T * i / n, seg: null, d: 0, v: 0 });
      return line;
    });
    return { lines, trains, lift: file.lift };
  }

  const FPS = 30, BOX_FROM = 12, BAR_FROM = 10, SEE = 0.25, RIDE_ZOOM = 1.6, EASE = 0.45, CLICK = 22, TAP = 34, DRAG_ENDS = 12, LEAD = 5;
  const SIGHT = 600, SIGHT_S = 9, LOOK_S = 4.5, CHANGE_S = 3.5;
  const IDEAS = { strip: true, journey: true, sights: true, speed: true, say: true };
  const K = 1.0, LINE_W = [3, 4.5], FADE_FROM = 7, NAMES_FROM = 45, ST_ZOOM = 1.4;
  const CASE = 'rgba(32, 30, 28, .85)', DOT = '#fffaf0', GOLD = '#e9c46a', INK = '#201e1c';
  const SILVER = ['#d3d8de', '#a9b0ba', '#e6e9ed'], GLASS = '#2a4f86', EDGE = 'rgba(38, 36, 40, .7)', SHADE = 'rgba(24, 22, 20, .3)';

  const ui = window.icUi, v = window.viewer;
  if (!ui || !ui.fly || !v) return;
  const SRC = document.currentScript.dataset.src || '/metro_amd.json?v=1';
  const isGu = () => document.documentElement.lang === 'gu';
  const EN = {
    card: 'Metro ride', to: s => `to ${s}`, next: 'Next station', now: 'Now at', under: 'Underground (Old City tunnel): marker tracks the train', leave: 'Leave the train',
    panel: 'Ahmedabad Metro', sub: 'અમદાવાદ મેટ્રો',
    lead: n => `${n} lines running along real curved tracks. Dashed sections run underground. Pick any station to board or plan a ride.`,
    near: 'Ride the nearest train', stations: n => `${n} stations`, km: n => `${n} km`, ends: (a, b) => `${a} to ${b}`,
    rideLine: 'Ride a train on this line', close: 'Close', board: 'Board a train here', arrived: 'You have arrived', yourStop: 'your stop',
    getOff: 'get off here', stopsLeft: n => `${n} ${n > 1 ? 'stops' : 'stop'}`, passing: 'Passing nearby', look: 'Look',
    changeHere: 'Change at Old High Court', changing: 'next train arriving', rideOn: 'Ride on', stepOut: 'Step out here',
    chimeOn: 'Chime on', chimeOff: 'Chime off', speed: 'Speed', planFrom: 'Plan a journey from here',
    planPick: s => `From ${s}. Pick the destination station in the list or on the map.`, planGo: n => `Start journey, ~${n} min`,
    planX: 'Cancel', changeAt: s => `Change at ${s}`, legTo: (l, s, n) => `${l} to ${s}, ${n} ${n > 1 ? 'stops' : 'stop'}`,
    lineTo: (l, s) => `${l} to ${s}`, turn: s => `Trains turn at ${s}.`, off: 'beyond map', change: s => `Interchange for ${s}`,
    src: 'Routes and stations: OpenStreetMap & GMRC Ahmedabad Metro.',
  };
  const GU = {
    card: 'મેટ્રો સવારી', to: s => `${s} તરફ`, next: 'આગામી સ્ટેશન', now: 'હાલનું સ્ટેશન', under: 'અંડરગ્રાઉન્ડ ટનલ: ટ્રેનની જગ્યા માર્કરથી જુઓ', leave: 'ટ્રેનમાંથી ઉતરો',
    panel: 'અમદાવાદ મેટ્રો', sub: 'Ahmedabad Metro',
    lead: n => `${n} લાઇન વાસ્તવિક ટ્રેક પર દોડે છે. તૂટક રેખા અંડરગ્રાઉન્ડ ટનલ દર્શાવે છે. સવારી કરવા સ્ટેશન પસંદ કરો.`,
    near: 'નજીકની ટ્રેનમાં બેસો', stations: n => `${n} સ્ટેશન`, km: n => `${n} કિમી`, ends: (a, b) => `${a} થી ${b}`,
    rideLine: 'આ લાઇનની ટ્રેનમાં બેસો', close: 'બંધ કરો', board: 'અહીંથી ટ્રેનમાં બેસો', arrived: 'તમે પહોંચી ગયા', yourStop: 'તમારું સ્ટેશન',
    getOff: 'અહીં ઉતરો', stopsLeft: n => `${n} સ્ટેશન બાકી`, passing: 'નજીકથી પસાર', look: 'જુઓ',
    changeHere: 'અહીં લાઇન બદલો', changing: 'આગલી ટ્રેન આવે છે', rideOn: 'આગળ જાઓ', stepOut: 'અહીં ઉતરો',
    chimeOn: 'ઘંટડી ચાલુ', chimeOff: 'ઘંટડી બંધ', speed: 'ઝડપ', planFrom: 'અહીંથી મુસાફરી પ્લાન કરો',
    planPick: s => `${s} થી. જવાનું સ્ટેશન પસંદ કરો.`, planGo: n => `મુસાફરી શરૂ કરો (~${n} મિનિટ)`,
    planX: 'રદ કરો', changeAt: s => `${s} ખાતે બદલો`, legTo: (l, s, n) => `${l}: ${s} સુધી (${n} સ્ટેશન)`,
    lineTo: (l, s) => `${l} (${s})`, turn: s => `ટ્રેન ${s} થી પાછી ફરે છે.`, off: 'નકશા બહાર', change: s => `${s} માટે ઇન્ટરચેન્જ`,
    src: 'રૂટ અને સ્ટેશન: OpenStreetMap અને ગુજરાત મેટ્રો.',
  };
  const T = () => (isGu() ? GU : EN);
  const names = s => isGu() ? [s[2] || s[1], s[2] ? s[1] : ''] : [s[1] || s[2], s[1] ? s[2] : ''];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  document.head.insertAdjacentHTML('beforeend', `<style>
  #metro-layer { position: absolute; left: 0; top: 0; pointer-events: none; transform-origin: 0 0; }
  #metro-lines { position: absolute; left: 0; top: 0; pointer-events: none; }
  body.metro-lines .pin { opacity: 0; pointer-events: none; }
  #metro-panel > .pillbtn { margin-bottom: 14px; }
  .ml { border-top: 1px solid var(--line); } .ml:last-of-type { border-bottom: 1px solid var(--line); }
  .ml-h { display: flex; align-items: center; gap: 11px; width: 100%; padding: 11px 2px; border: 0; background: transparent; text-align: left; color: var(--cream); cursor: pointer; }
  .ml-h:hover .ml-t b { color: var(--gold); }
  .ml-n { flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; font: 700 13px/1 var(--f-text); }
  .ml-t { flex: 1; min-width: 0; } .ml-t b { display: block; font: 700 15px/1.25 var(--f-text); } .ml-t span { display: block; margin-top: 1px; font: 600 12.5px/1.25 var(--f-sign); color: var(--cream-2); }
  .ml-c { flex: none; text-align: right; font-size: 12px; line-height: 1.35; color: var(--cream-2); font-variant-numeric: tabular-nums; }
  .ml-h svg { flex: none; width: 16px; height: 16px; color: var(--cream-3); transition: transform .2s var(--ease); } .ml-h[aria-expanded="true"] svg { transform: rotate(90deg); }
  .ml-b { padding: 0 2px 14px; } .ml-ends { margin: 0 0 10px; font-size: 13px; color: var(--cream-2); } .ml-note { margin: 9px 0 0; font-size: 12.5px; color: var(--cream-2); }
  .ml-st { list-style: none; margin: 12px 0 0; padding: 0; }
  .ml-st li > button { position: relative; display: flex; align-items: center; gap: 7px; width: 100%; min-height: 30px; padding: 5px 6px 5px 30px; border: 0; background: transparent; border-radius: 8px; text-align: left; color: var(--cream); line-height: 1.3; cursor: pointer; }
  .ml-st p { flex: 1; min-width: 0; margin: 0; }
  .ml-st li > button::before { content: ''; position: absolute; left: 12px; top: 0; bottom: 0; width: 4px; background: var(--c); }
  .ml-st li:first-child > button::before { top: 50%; } .ml-st li:last-child > button::before { bottom: 50%; }
  .ml-st li > button i { position: absolute; left: 8px; top: 50%; width: 12px; height: 12px; margin-top: -6px; border-radius: 50%; background: #fffaf0; border: 2px solid var(--ink); box-sizing: border-box; }
  .ml-st li > button:hover { background: var(--ink-3); }
  .ml-st u { flex: none; width: 10px; height: 10px; border-radius: 50%; outline: 1.5px solid var(--cream); outline-offset: -1px; }
  .ml-st b { font-size: 13.5px; } .ml-st span { margin-left: 7px; font-size: 12px; color: var(--cream-2); }
  .ml-go { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 4px 6px 8px 30px; }
  .ml-go small { flex-basis: 100%; font-size: 11.5px; color: var(--cream-2); }
  .ml-plan { margin: 0 0 14px; padding: 10px 12px; border-radius: 10px; background: var(--ink-2); border: 1px solid var(--line); }
  .ml-plan p { margin: 0 0 8px; font-size: 13px; color: var(--cream); }
  .ml-plan ol { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 5px; font-size: 13px; }
  .ml-plan li { padding-left: 14px; position: relative; } .ml-plan li:not(.x)::before { content: ''; position: absolute; left: 0; top: 6px; width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
  .ml-plan li.x { font-size: 12px; color: var(--gold); }
  .ml-src { margin: 14px 0 0; font-size: 12px; color: var(--cream-3); }
  #metro-card { position: fixed; z-index: 34; top: auto; left: var(--gap, 14px); bottom: var(--gap, 14px); width: 304px; padding: 12px 14px 14px; border-radius: 16px; }
  body.strip-open #metro-card { bottom: calc(var(--gap, 14px) + 160px); } body.dock-open #metro-card { left: calc(var(--gap, 14px) + 382px); }
  .mc-line { display: flex; align-items: center; gap: 10px; } .mc-line i { flex: none; width: 10px; height: 24px; border-radius: 4px; }
  .mc-line h2 { margin: 0; font: 700 16px/1.2 var(--f-text); } .mc-line h2 span { display: block; font: 600 12px/1.2 var(--f-sign); color: var(--cream-2); }
  .mc-to { margin: 6px 0 0; font-size: 13px; color: var(--cream-2); }
  .mc-tools { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
  .mc-seg { display: inline-flex; border-radius: 999px; background: var(--ink-3); border: 1px solid var(--line); overflow: hidden; }
  .mc-seg button { height: 28px; padding: 0 10px; border: 0; background: none; color: var(--cream-2); font: 700 12px/1 var(--f-text); cursor: pointer; }
  .mc-seg button[aria-pressed="true"] { background: var(--gold); color: var(--ink); }
  .mc-bell { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 999px; border: 1px solid var(--line); background: var(--ink-3); color: var(--cream-2); font-size: 12px; cursor: pointer; }
  .mc-bell[aria-pressed="true"] { background: var(--gold); color: var(--ink); border-color: var(--gold); }
  .mc-bell svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; }
  .mc-st { margin: 10px 0 0; font-size: 14px; line-height: 1.35; } .mc-st small { display: block; font-size: 11.5px; color: var(--cream-2); } .mc-st b { font-weight: 700; } .mc-st span { margin-left: 7px; font-size: 12.5px; color: var(--cream-2); }
  .mc-under { margin: 6px 0 0; font-size: 12px; color: var(--gold); }
  .mc-foot { display: flex; gap: 6px; margin-top: 12px; }
  .mc-scroll { position: relative; max-height: 132px; overflow: auto; margin-top: 10px; border-radius: 10px; background: var(--ink-2); border: 1px solid var(--line); }
  .mc-strip { position: relative; list-style: none; margin: 0; padding: 0; }
  .mc-strip button { display: flex; align-items: center; width: 100%; height: 28px; padding: 0 10px 0 28px; border: 0; background: none; color: var(--cream); font-size: 12.5px; text-align: left; cursor: pointer; }
  .mc-strip li.past button { color: var(--cream-3); } .mc-strip li.dest button { color: var(--gold); font-weight: 700; }
  .mc-strip button::before { content: ''; position: absolute; left: 10px; width: 6px; height: 6px; border-radius: 50%; background: var(--cream-2); }
  .mc-strip em { flex: none; margin-left: auto; padding-left: 8px; font-style: normal; font-size: 11.5px; color: var(--cream-2); }
  .mc-strip u { flex: none; width: 9px; height: 9px; margin-left: 7px; border-radius: 50%; outline: 1.5px solid var(--cream); outline-offset: -1px; }
  .mc-strip .car { position: absolute; z-index: 1; left: 4px; width: 14px; height: 20px; margin-top: -10px; border-radius: 5px; background: #e6e9ed; border: 2px solid var(--ink); box-shadow: 0 0 0 2px var(--c); pointer-events: none; }
  .mc-sight { display: flex; align-items: center; gap: 10px; margin: 10px 0 0; padding: 8px 8px 8px 11px; border-radius: 10px; background: color-mix(in srgb, var(--green) 55%, var(--ink-2)); line-height: 1.3; }
  .mc-sight .i { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; } .mc-sight div { flex: 1; min-width: 0; } .mc-sight small { display: block; font-size: 12px; color: var(--cream-2); } .mc-sight b { display: block; font-weight: 600; font-size: 13.5px; }
  .mc-sight .pillbtn { height: 28px; background: rgba(241, 232, 210, .16); }
  .mc-change { margin: 10px 0 0; } .mc-change small { display: block; margin-bottom: 6px; font-size: 12px; color: var(--cream-2); } .mc-change div { display: flex; flex-wrap: wrap; gap: 6px; }
  .mc-change .pillbtn { height: auto; min-height: 30px; padding: 5px 12px; line-height: 1.25; text-align: left; }
  #metro-say { position: fixed; z-index: 36; top: 120px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 11px; max-width: min(520px, calc(100vw - 28px)); padding: 9px 16px 9px 12px; border-radius: 14px; line-height: 1.3; pointer-events: none; }
  #metro-say.in { animation: metro-say .5s var(--ease); } @keyframes metro-say { from { opacity: 0; transform: translate(-50%, -10px); } }
  #metro-say > i { flex: none; width: 6px; align-self: stretch; border-radius: 3px; } #metro-say small { display: block; font-size: 12px; color: var(--cream-2); }
  #metro-say b { font-size: 15.5px; font-weight: 700; } #metro-say span { margin-left: 8px; font: 600 13px/1.3 var(--f-sign); color: var(--gold); }
  @media (max-width: 720px) {
    #metro-card { right: var(--gap, 14px); width: auto; bottom: calc(58px + env(safe-area-inset-bottom) + var(--gap, 14px)); padding: 9px 11px 10px; display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; align-items: center; }
    #metro-card > * { grid-column: 1 / -1; } #metro-card .mc-tools { grid-column: 1; grid-row: 3; margin-top: 8px; } #metro-card .mc-foot { grid-column: 2; grid-row: 3; margin: 8px 0 0; }
    body.strip-open #metro-card { bottom: calc(57px + env(safe-area-inset-bottom) + 140px); } body.dock-open #metro-card { left: var(--gap, 14px); visibility: hidden; }
  }
  </style>`);
  document.body.insertAdjacentHTML('beforeend', `<aside id="metro-card" class="chip" aria-label="Metro ride" hidden>
    <div class="mc-line"><i></i><h2></h2></div><p class="mc-to"></p><div class="mc-tools" hidden></div>
    <p class="mc-st" aria-live="polite"></p><p class="mc-under" hidden></p><div class="mc-x"></div>
    <div class="mc-foot"><button class="pillbtn mc-leave" type="button"></button></div></aside>
    <div id="metro-say" class="chip" aria-hidden="true" hidden></div>`);
  const map = document.getElementById('map'), card = document.getElementById('metro-card'), tool = document.querySelector('[data-tool="metro"]');
  const cv = Object.assign(document.createElement('canvas'), { id: 'metro-layer' }), ctx = cv.getContext('2d');
  v.canvas.insertBefore(cv, v.overlaysContainer || null);
  const lc = Object.assign(document.createElement('canvas'), { id: 'metro-lines' }), lx = lc.getContext('2d'), dockEl = document.querySelector('.dock');
  v.canvas.insertBefore(lc, cv);
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), coarse = matchMedia('(pointer: coarse)'), mobile = () => innerWidth <= 720;
  const AIW = () => v.world.getItemAt(0)?.source?.dimensions?.x || 32768;
  const showing = () => { const ai = v.world.getItemAt(0); return !!ai && ai.getOpacity() > 0; };
  const sim = { t: Math.random() * 3600, speed: 1 };
  let F = null, riding = null, phase = '', moved = 0, shown = '', lift = 0, raf = 0, last = 0, drawn = false, painted = false, hot = false, was = null;
  const hits = [], P = [0, 0, 0], A = [0, 0, 0], B = [0, 0, 0];
  let linesOn = false, sel = null, stop = null, back = false, boarding = false, inked = false;
  const spots = [];
  let trip = null, want = null, from = null, to = null, legs = null;

  const locate = T2 => where(T2.line.tt, sim.t + T2.phase, T2), route = T2 => T2.line.routes[T2.seg.r];
  function view() {
    const b = v.viewport.getBounds(true), cw = v.container.clientWidth, ch = v.container.clientHeight, z = cw / (b.width * AIW());
    return { z, x0: b.x * AIW(), y0: b.y * AIW(), cw, ch };
  }

  const quad = (x1, y1, x2, y2, x3, y3, x4, y4, fill, edge) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); if (edge) ctx.stroke(); };
  const mix = (a, b, f) => a + (b - a) * f;
  function across(c) {
    const ux = c.bx - c.ax, uy = c.by - c.ay, gE = ux / (2 * K) - uy / K, gN = -ux / (2 * K) - uy / K, L = Math.hypot(gE, gN) || 1;
    c.wx = K * (-gN - gE) / L * WIDE / 2; c.wy = -K / 2 * (gE - gN) / L * WIDE / 2;
    if (c.wy < 0) { c.wx = -c.wx; c.wy = -c.wy; }
  }
  function car(c, up, fine, edge) {
    const ux = c.bx - c.ax, uy = c.by - c.ay, wx = c.wx, wy = c.wy;
    const x1 = c.ax + wx, y1 = c.ay + wy, x2 = c.bx + wx, y2 = c.by + wy;
    const side = (f0, f1, h0, h1, fill) => (f0 = Math.max(f0, c.lo)) < (f1 = Math.min(f1, c.hi)) && quad(mix(x1, x2, f0), mix(y1, y2, f0) - up * h0, mix(x1, x2, f1), mix(y1, y2, f1) - up * h0, mix(x1, x2, f1), mix(y1, y2, f1) - up * h1, mix(x1, x2, f0), mix(y1, y2, f0) - up * h1, fill);
    side(0, 1, 0, 1, SILVER[wx < 0 ? 0 : 1]); if (edge) ctx.stroke();
    side(0, 1, 0.16, 0.3, c.T.line.c);
    side(0.05, 0.95, 0.46, 0.82, GLASS);
    if (fine) { side(0.3, 0.36, 0.08, 0.86, SILVER[2]); side(0.64, 0.7, 0.08, 0.86, SILVER[2]); }
    const fe = uy > 0 ? c.hi : c.lo, ex = mix(c.ax, c.bx, fe), ey = mix(c.ay, c.by, fe), lit = (uy > 0 ? ux : -ux) < 0;
    quad(ex + wx, ey + wy, ex - wx, ey - wy, ex - wx, ey - wy - up, ex + wx, ey + wy - up, SILVER[lit ? 0 : 1], edge);
    if (fe === (uy > 0 ? 1 : 0)) quad(ex + wx * 0.7, ey + wy * 0.7 - up * 0.46, ex - wx * 0.7, ey - wy * 0.7 - up * 0.46, ex - wx * 0.7, ey - wy * 0.7 - up * 0.82, ex + wx * 0.7, ey + wy * 0.7 - up * 0.82, GLASS);
    const rax = mix(c.ax, c.bx, c.lo), ray = mix(c.ay, c.by, c.lo), rbx = mix(c.ax, c.bx, c.hi), rby = mix(c.ay, c.by, c.hi);
    quad(rax + wx, ray + wy - up, rbx + wx, rby + wy - up, rbx - wx, rby - wy - up, rax - wx, ray - wy - up, SILVER[2], edge);
    if (fine) for (const f of [0.14, 0.58]) if (f >= c.lo && f + 0.28 <= c.hi) {
      const px = mix(c.ax, c.bx, f), py = mix(c.ay, c.by, f) - up, qx = mix(c.ax, c.bx, f + 0.28), qy = mix(c.ay, c.by, f + 0.28) - up;
      quad(px + wx * 0.55, py + wy * 0.55, qx + wx * 0.55, qy + wy * 0.55, qx - wx * 0.55, qy - wy * 0.55, px - wx * 0.55, py - wy * 0.55, SILVER[1]);
    }
  }
  function draw() {
    if (!F) return;
    const V = view(), carPx = CAR * K * V.z, mode = carPx >= BOX_FROM ? 2 : CARS * carPx >= BAR_FROM ? 1 : 0;
    const dpr = Math.min(devicePixelRatio || 1, 2), q = Math.min(dpr, 1 / V.z), snap = q < dpr, s = V.z * q;
    const ox = snap ? Math.floor(V.x0) : V.x0, oy = snap ? Math.floor(V.y0) : V.y0, cols = Math.ceil(V.cw * q) + 1, rows = Math.ceil(V.ch * q) + 1;
    hits.length = 0;
    const cars = [], m = 400, xa = V.x0 - m, xb = V.x0 + V.cw / V.z + m, ya = V.y0 - m, yb = V.y0 + V.ch / V.z + m;
    for (const T2 of F.trains) {
      locate(T2); const R = route(T2), mine = T2 === riding;
      at(R, T2.d, P);
      if ((!mode && !mine) || P[0] < xa || P[0] > xb || P[1] < ya || P[1] > yb) continue;
      let seen = null;
      for (let i = 0; i < CARS; i++) {
        const d = T2.d + (i - (CARS - 1) / 2) * (CAR + GAP);
        if (d < 0 || d > R.len) continue;
        const a = Math.max(0, d - CAR / 2), b = Math.min(R.len, d + CAR / 2), o = open(R, a, b), ghost = !o;
        if (ghost && !mine) continue;
        at(R, a, A); at(R, b, B);
        const c = { T: T2, ghost, ax: A[0], ay: A[1], bx: B[0], by: B[1], h: (A[2] + B[2]) / 2, lo: o ? (o[0] - a) / (b - a) : 0, hi: o ? (o[1] - a) / (b - a) : 1 };
        cars.push(c);
        if (!ghost) seen = seen ? [seen[0], seen[1], c.bx, c.by] : [c.ax, c.ay, c.bx, c.by];
      }
      const mid = mode === 2 ? F.lift * TALL / 2 : 0;
      if (seen) hits.push({ T: T2, x1: (seen[0] - V.x0) * V.z, y1: (seen[1] - mid - V.y0) * V.z, x2: (seen[2] - V.x0) * V.z, y2: (seen[3] - mid - V.y0) * V.z, r: mode === 2 ? (F.lift * TALL + WIDE * K) * V.z / 2 + 6 : 0 });
    }
    if (!cars.length && !painted) return;
    if (cv.width !== cols || cv.height !== rows) { cv.width = cols; cv.height = rows; cv.style.width = cols / q + 'px'; cv.style.height = rows / q + 'px'; }
    const shift = `translate(${((ox - V.x0) * V.z).toFixed(3)}px, ${((oy - V.y0) * V.z).toFixed(3)}px)`;
    if (cv.style.transform !== shift) cv.style.transform = shift;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cols, rows); ctx.setTransform(s, 0, 0, s, -ox * s, -oy * s);
    painted = cars.length > 0;
    const px = 1 / V.z, line = (c, w, col, cap) => { ctx.beginPath(); ctx.moveTo(c.ax, c.ay); ctx.lineTo(c.bx, c.by); ctx.lineWidth = w; ctx.strokeStyle = col; ctx.lineCap = cap; ctx.stroke(); };
    cars.sort((a, b) => a.ay + a.by - b.ay - b.by);
    for (const c of cars) {
      if (c.ghost) {
        ctx.globalAlpha = 0.22; line(c, Math.max(WIDE * K * 2.2, 9 * px), c.T.line.c, 'round');
        ctx.globalAlpha = 0.6; line(c, Math.max(WIDE * K * 0.9, 4 * px), c.T.line.c, 'round'); ctx.globalAlpha = 1;
      } else if (mode < 2) {
        const bar = { ax: mix(c.ax, c.bx, c.lo), ay: mix(c.ay, c.by, c.lo), bx: mix(c.ax, c.bx, c.hi), by: mix(c.ay, c.by, c.hi) };
        line(bar, 5.5 * px, 'rgba(32, 30, 28, .75)', 'round'); line(bar, 3 * px, linesOn ? DOT : c.T.line.c, 'round');
      }
    }
    if (mode === 2) {
      const up = F.lift * TALL;
      for (const c of cars) if (!c.ghost) {
        across(c); const wx = c.wx * 1.5, wy = c.wy * 1.5;
        const ax = mix(c.ax, c.bx, c.lo), ay = mix(c.ay, c.by, c.lo), bx = mix(c.ax, c.bx, c.hi), by = mix(c.ay, c.by, c.hi);
        quad(ax + wx, ay + wy + c.h, bx + wx, by + wy + c.h, bx - wx, by - wy + c.h, ax - wx, ay - wy + c.h, SHADE);
      }
      ctx.lineWidth = 1 / s; ctx.strokeStyle = EDGE; ctx.lineJoin = 'round';
      for (const c of cars) if (!c.ghost) car(c, up, carPx > 44, carPx > 18);
    }
  }
  v.addHandler('update-viewport', () => { lines(); if (raf) { draw(); drawn = true; } });

  const BELL = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>';
  const PIN = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>';
  const two = (nm, other) => `<b>${esc(nm)}</b>${other ? `<span lang="${isGu() ? 'en' : 'gu'}">${esc(other)}</span>` : ''}`;
  function paintCard() {
    const t = T(), T2 = riding, J = trip, R = route(T2), k = T2.seg.k, L = T2.line, r = T2.seg.r, moving = !!T2.seg.D, under = inside(R.tun, T2.d), order = L.of[r], p = order[k], few = mobile();
    const key = [isGu(), L.id, r, k, moving ? 1 : 0, under, J.phase, J.i, J.dest ? L.stops.indexOf(J.dest) : -1, J.sight ? J.sight.n : 0, sim.speed, chimeOn, few].join();
    if (key !== shown) {
      shown = key;
      const end = names(R.st[R.st.length - 1])[0], x = [], di = J.dest ? order.indexOf(J.dest) : -1, left = di < 0 ? 0 : di - k + (moving ? 1 : 0);
      card.querySelector('i').style.background = L.c;
      card.querySelector('h2').innerHTML = `${esc(lname(L))}<span>${esc(isGu() ? L.en : L.gu)}</span>`;
      card.querySelector('.mc-to').innerHTML = esc(t.to(end)) + (J.dest && J.phase === 'ride' ? ` · ${t.yourStop}: <b>${esc(names(J.dest.s)[0])}</b>${left > 0 ? ` (${esc(t.stopsLeft(left))})` : ''}` : '');
      const tools = card.querySelector('.mc-tools'), st = card.querySelector('.mc-st');
      tools.hidden = !(IDEAS.speed || IDEAS.say); card.dataset.phase = J.phase; card.classList.toggle('has-strip', IDEAS.strip);
      tools.innerHTML = (IDEAS.speed ? `<span class="mc-seg" role="group" aria-label="${t.speed}">${[1, 2, 4].map(n => `<button type="button" data-speed="${n}" aria-pressed="${sim.speed === n}">${n}x</button>`).join('')}</span>` : '')
        + (IDEAS.say ? `<button class="mc-bell" type="button" data-bell aria-pressed="${chimeOn}" aria-label="${chimeOn ? t.chimeOn : t.chimeOff}">${BELL}<span>${chimeOn ? t.chimeOn : t.chimeOff}</span></button>` : '');
      card.querySelector('.mc-under').textContent = t.under;
      st.classList.toggle('arr', J.phase !== 'ride');
      if (J.phase === 'arrived') st.innerHTML = `<small>${t.arrived}</small>${two(...names(J.at.s))}`;
      else if (J.phase === 'change') { const g = J.legs[J.i + 1], o = g.L.of[g.r]; st.innerHTML = `<small>${t.changeHere}: ${t.changing}</small><b>${esc(lname(g.L))}</b><span>${esc(t.to(names(o[o.length - 1].s)[0]))}</span>`; }
      else st.innerHTML = `<small>${moving ? t.next : t.now}</small>${two(...names(R.st[k]))}`;
      card.querySelector('.mc-under').hidden = !under || J.phase !== 'ride';
      J.rows = null;
      if (J.phase === 'ride') {
        if (IDEAS.strip) {
          J.rows = order;
          x.push(`<div class="mc-scroll"><ol class="mc-strip" style="--c:${L.c}"><li class="car" aria-hidden="true"></li>${order.map((q, i) => {
            const past = i < k || (i === k && !moving), can = i > k || (i === k && moving);
            return `<li class="${past ? 'past' : ''}${q === J.dest ? ' dest' : ''}"><button type="button" data-stop="${i}"${can ? '' : ' disabled'}>${two(...names(q.s))}${
              q.xs.map(o => `<u role="img" style="background:${o.L.c}" title="${esc(t.change(lname(o.L)))}" aria-label="${esc(t.change(lname(o.L)))}"></u>`).join('')}<em>${q === J.dest ? t.yourStop : can ? t.getOff : ''}</em></button></li>`;
          }).join('')}</ol></div>`);
        }
        if (IDEAS.sights && J.sight) x.push(`<div class="mc-sight">${PIN}<div><small>${t.passing}</small><b>${esc(isGu() && J.sight.gu ? J.sight.gu : J.sight.name)}</b></div><button class="pillbtn" type="button" data-look>${t.look}</button></div>`);
        if (!moving && !J.legs && p.xs.length) x.push(`<div class="mc-change"><small>${t.changeHere}</small><div>${p.xs.map(q => dirs(q.L, q).map(d =>
          `<button class="pillbtn" type="button" style="background:${q.L.c};color:${light(q.L.c) ? INK : DOT}" data-go="${q.L.id}:${q.L.stops.indexOf(q)}:${d.r}">${esc(t.lineTo(lname(q.L), d.end))}</button>`).join('')).join('')}</div></div>`);
      }
      const box0 = card.querySelector('.mc-scroll'), top0 = box0 ? box0.scrollTop : -1;
      card.querySelector('.mc-x').innerHTML = x.join('');
      const box = card.querySelector('.mc-scroll'), top = Math.max(0, (k - 1) * 28);
      if (box && top0 < 0) box.scrollTop = top;
      else if (box) { box.scrollTop = top0; if (performance.now() > hold) box.scrollTo({ top, behavior: calm.matches ? 'auto' : 'smooth' }); }
      card.querySelector('.mc-foot').innerHTML = (J.phase === 'arrived' ? `<button class="pillbtn primary" type="button" data-on>${t.rideOn}</button>` : '') + `<button class="pillbtn mc-leave" type="button">${J.phase === 'arrived' ? t.stepOut : t.leave}</button>`;
      lift = few ? (innerHeight - card.getBoundingClientRect().top) / 2 : 0;
    }
    const carEl = J.rows && card.querySelector('.mc-strip .car');
    if (carEl) {
      const d0 = R.st[Math.max(0, k - 1)][0], f = moving ? Math.max(0, Math.min(1, (T2.d - d0) / Math.max(1, R.st[k][0] - d0))) : 1;
      carEl.style.top = (k - (k > 0 ? 1 - f : 0) + 0.5) * 28 + 'px';
    }
  }
  const sayEl = document.getElementById('metro-say'); let sayT = 0, chimeOn = false, audio = null;
  try { chimeOn = localStorage.getItem('pa-chime') === '1'; } catch {}
  function chime() {
    if (!chimeOn) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)(); const t0 = audio.currentTime;
      [[784, 0], [659, 0.22], [523, 0.44]].forEach(([f, d]) => {
        const o = audio.createOscillator(), g = audio.createGain(); o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.16, t0 + d + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.55);
        o.connect(g).connect(audio.destination); o.start(t0 + d); o.stop(t0 + d + 0.6);
      });
    } catch {}
  }
  function say(label, nm, other, c) {
    clearTimeout(sayT); sayEl.hidden = !label || !IDEAS.say; if (sayEl.hidden) return;
    sayEl.innerHTML = `<i style="background:${c}"></i><div><small>${esc(label)}</small>${two(nm, other)}</div>`;
    sayEl.classList.remove('in'); void sayEl.offsetWidth; sayEl.classList.add('in'); sayT = setTimeout(() => { sayEl.hidden = true; }, 4200); chime();
  }
  function tripStep(now) {
    const t = T(), J = trip, T2 = riding, L = T2.line;
    if (J.phase === 'change') {
      if (now > J.until) { const g = J.legs[J.i + 1]; want = { legs: J.legs, i: J.i + 1, dest: g.b, r: g.r }; if (!board(g.L, g.a, g.r)) { want = null; J.phase = 'arrived'; J.at = g.a; } }
      return;
    }
    if (J.phase !== 'ride') return;
    const p = L.of[T2.seg.r][T2.seg.k], moving = !!T2.seg.D, key = T2.seg.r + ':' + T2.seg.k + ':' + (moving ? 1 : 0);
    if (J.dest && J.r !== T2.seg.r) J.dest = null;
    if (J.dest === p && !moving) {
      if (J.legs && J.i < J.legs.length - 1) { const g = J.legs[J.i + 1]; J.phase = 'change'; J.until = now + CHANGE_S * 1000; say(t.changeHere, lname(g.L), isGu() ? g.L.en : g.L.gu, g.L.c); }
      else { J.phase = 'arrived'; J.at = p; say(t.arrived, ...names(p.s), L.c); }
      return;
    }
    if (key !== J.said) { J.said = key; if (moving) say(t.next, ...names(p.s), L.c); else if (p.xs.length && !J.legs) say(t.changeHere, ...names(p.s), L.c); }
    if (!IDEAS.sights || !ui.places) return;
    if (J.sight && now > J.sightEnd) J.sight = null;
    if (J.sight) return;
    at(route(T2), T2.d, P);
    for (const q of ui.places()) if (!J.seen.has(q.n) && Math.hypot(q.x - P[0], q.y - P[1]) < SIGHT * K) { J.seen.add(q.n); J.sight = q; J.sightEnd = now + SIGHT_S * 1000; break; }
  }
  function look() { const q = trip && trip.sight; if (!q) return; trip.look = performance.now() + LOOK_S * 1000; ui.fly(q.x, q.y, view().z); }
  function rideOn() { const p = trip.at, d = dirs(p.L, p), way = d.find(q => q.r === trip.r) || d[0]; if (way) board(p.L, p, way.r); }
  const toLegs = c => c && c.map(g => ({ L: g.line, a: g.line.of[0][g.a], b: g.line.of[0][g.b], r: g.r, core: g }));
  function journey() { if (!legs) return; const g = legs[0]; want = { legs, i: 0, dest: g.b, r: g.r }; from = to = legs = null; board(g.L, g.a, g.r); }
  function planBox() {
    const t = T(), el = panelEl(), box = el && el.querySelector('#metro-plan'); if (!box) return;
    box.hidden = !from || !IDEAS.journey; if (box.hidden) return;
    legs = to ? toLegs(plan(F.lines, [from.L, from.k0], [to.L, to.k0])) : null;
    box.innerHTML = !legs ? `<p>${esc(t.planPick(names(from.s)[0]))}</p><button class="pillbtn" type="button" data-unplan>${t.planX}</button>`
      : `<ol>${legs.map((g, i) => `${i ? `<li class="x">${esc(t.changeAt(names(g.a.s)[0]))}</li>` : ''}<li style="--c:${g.L.c}">${esc(t.legTo(lname(g.L), names(g.b.s)[0], Math.abs(g.b.k0 - g.a.k0)))}</li>`).join('')}</ol>
        <button class="pillbtn primary" type="button" data-start>${esc(t.planGo(minutes(legs.map(g => g.core))))}</button><button class="pillbtn" type="button" data-unplan>${t.planX}</button>`;
  }
  function follow(dt) {
    if (trip.look) { if (performance.now() < trip.look) return; trip.look = 0; was = null; }
    const T2 = riding, V = view(), W = AIW(), vp = v.viewport;
    locate(T2); at(route(T2), T2.d, P);
    const c = vp.getCenter(true), tx = P[0] / W, ty = (P[1] + lift / V.z) / W, on = was && was[2] === T2.seg.r && phase === 'lock';
    const mx = on ? tx - was[0] : 0, my = on ? ty - was[1] : 0;
    was = [tx, ty, T2.seg.r];
    if (phase === 'fly') { if (ui.flying()) return; phase = 'lock'; }
    if (calm.matches) {
      if (Math.abs(tx - c.x) * W * V.z > V.cw * 0.3 || Math.abs(ty - c.y) * W * V.z > V.ch * 0.3) vp.panTo(new OpenSeadragon.Point(tx, ty), true);
      return;
    }
    const f = 1 - Math.exp(-dt / EASE);
    vp.panTo(new OpenSeadragon.Point(c.x + mx + (tx - c.x - mx) * f, c.y + my + (ty - c.y - my) * f), true);
  }
  const whole = (R, d) => { for (let i = 0; i < CARS; i++) { const x = d + (i - (CARS - 1) / 2) * (CAR + GAP); if (x < 0 || x > R.len || inside(R.tun, x) || inside(R.hid, x)) return false; } return true; };
  function nearest(L) {
    const V = view(), cx = V.x0 + V.cw / V.z / 2, cy = V.y0 + V.ch / V.z / 2;
    let best = null, least = Infinity;
    for (const T2 of F.trains) {
      if (L && T2.line !== L) continue;
      locate(T2); const R = route(T2);
      if (!whole(R, T2.d)) continue;
      at(R, T2.d, P); const far = Math.hypot(P[0] - cx, P[1] - cy);
      if (far < least) { least = far; best = T2; }
    }
    return best || F.trains.find(T2 => !L || T2.line === L);
  }
  function ride(T2, asis) {
    const given = want; want = null;
    if (!F || !T2 || !showing()) return;
    locate(T2); at(route(T2), T2.d, P);
    const V = view(), far = !asis && V.z < SEE, z = far ? RIDE_ZOOM * (mobile() ? 2 / 3 : 1) : V.z;
    const off = Math.hypot(P[0] - V.x0 - V.cw / V.z / 2, P[1] - V.y0 - V.ch / V.z / 2) * V.z;
    back = linesOn; boarding = true;
    ui.clear();
    if (far || calm.matches || off > 1.5 * Math.max(V.cw, V.ch)) { ui.fly(P[0], P[1], z); phase = 'fly'; } else phase = 'lock';
    boarding = false; riding = T2; shown = ''; moved = 0; was = null; hold = 0; card.hidden = false; document.body.classList.add('riding'); if (tool) tool.setAttribute('aria-pressed', true);
    trip = Object.assign({ legs: null, i: 0, dest: null, r: -1, phase: 'ride', at: null, until: 0, said: '', seen: new Set(), sight: null, sightEnd: 0, look: 0, rows: null }, given);
    paintCard(); run();
  }
  function leave(stay) {
    if (!riding) return false;
    riding = null; card.hidden = true;
    if (boarding) return true;
    trip = null; sim.speed = 1; say(); document.body.classList.remove('riding');
    const again = back && stay === true; back = false;
    if (again) openPanel(); else setLines(false);
    return true;
  }
  let hold = 0;
  for (const ev of ['wheel', 'touchstart', 'touchmove', 'pointerdown']) card.addEventListener(ev, e => { if (e.target.closest('.mc-scroll')) hold = performance.now() + 8000; }, { passive: true });
  card.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !riding) return;
    if (b.classList.contains('mc-leave')) return void leave(true);
    if (b.dataset.speed) sim.speed = +b.dataset.speed;
    else if ('bell' in b.dataset) { chimeOn = !chimeOn; try { localStorage.setItem('pa-chime', chimeOn ? '1' : ''); } catch {} chime(); }
    else if (b.dataset.stop) { const p = riding.line.of[riding.seg.r][+b.dataset.stop]; trip.legs = null; trip.i = 0; trip.r = riding.seg.r; trip.dest = trip.dest === p ? null : p; }
    else if ('look' in b.dataset) look();
    else if (b.dataset.go) { const [id, i, r] = b.dataset.go.split(':'), M = F.lines.find(x => x.id === id); return void board(M, M.stops[+i], +r); }
    else if ('on' in b.dataset) return void rideOn();
    shown = '';
  });
  v.addHandler('canvas-press', () => { moved = 0; });
  v.addHandler('canvas-drag', e => { if (!riding) return; moved += Math.hypot(e.delta.x, e.delta.y); if (moved > DRAG_ENDS) leave(true); else e.preventDefaultAction = true; });
  v.addHandler('canvas-scroll', e => { if (!riding) return; e.preventDefaultAction = true; v.viewport.zoomBy(Math.pow(v.zoomPerScroll, e.scroll)); v.viewport.applyConstraints(); });
  v.addHandler('canvas-pinch', e => { if (!riding) return; moved = 0; e.preventDefaultPanAction = e.preventDefaultZoomAction = true; v.viewport.zoomBy(e.distance / e.lastDistance, null, true); v.viewport.applyConstraints(); });
  v.addHandler('canvas-key', e => { if (riding && /^(Arrow|[wasdWASD0]$)/.test(e.originalEvent.key || '')) leave(true); });

  function hit(x, y, reach) {
    let best = null; const reach0 = reach;
    for (const h of hits) {
      const dx = h.x2 - h.x1, dy = h.y2 - h.y1, f = Math.max(0, Math.min(1, ((x - h.x1) * dx + (y - h.y1) * dy) / (dx * dx + dy * dy || 1)));
      const far = Math.hypot(x - h.x1 - dx * f, y - h.y1 - dy * f) - Math.max(0, h.r - reach0);
      if (far < reach) { reach = far; best = h.T; }
    }
    return best;
  }
  map.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || (!hits.length && !hot)) return;
    hot = !calm.matches && !map.matches('.reporting, .memories') && !!hit(e.clientX, e.clientY, CLICK);
    map.classList.toggle('on-train', hot);
  });

  function chart(L) {
    const R = L.routes[0], tun = i => inside(R.tun, i * R.step), runs = [], box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 1, a = 0; i <= R.n; i++) if (i === R.n || tun(i) !== tun(a)) { runs.push({ x: R.x, y: R.y, a, b: Math.min(i, R.n - 1), tun: tun(a) }); a = i; }
    const mid = R.st.map(s => { at(R, s[0], P); return { L, s, x: P[0], y: P[1] }; });
    for (const r of runs) for (let i = r.a; i <= r.b; i++) { box[0] = Math.min(box[0], r.x[i]); box[1] = Math.min(box[1], r.y[i]); box[2] = Math.max(box[2], r.x[i]); box[3] = Math.max(box[3], r.y[i]); }
    L.runs = runs; L.box = box; L.stops = mid.slice();
    L.stops[0].end = L.stops[L.stops.length - 1].end = true;
  }
  const FONT = getComputedStyle(document.body).fontFamily;
  const pill = (x, y, w, h) => { lx.beginPath(); if (lx.roundRect) lx.roundRect(x, y, w, h, 5); else lx.rect(x, y, w, h); lx.fill(); };
  function lines() {
    if (!linesOn || !F || !showing()) { if (inked) { lx.setTransform(1, 0, 0, 1, 0, 0); lx.clearRect(0, 0, lc.width, lc.height); inked = false; spots.length = 0; } return; }
    const V = view(), dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(V.cw * dpr), h = Math.round(V.ch * dpr);
    if (lc.width !== w || lc.height !== h) { lc.width = w; lc.height = h; lc.style.width = V.cw + 'px'; lc.style.height = V.ch + 'px'; }
    lx.setTransform(1, 0, 0, 1, 0, 0); lx.clearRect(0, 0, w, h); inked = true; spots.length = 0;
    const kmPx = 1000 * K * V.z, wide = LINE_W[kmPx < 30 ? 0 : 1], show = Math.max(0, Math.min(1, (BOX_FROM - CAR * K * V.z) / (BOX_FROM - FADE_FROM)));
    const order = F.lines.filter(L => L !== sel).concat(sel || []), s = V.z * dpr;
    lx.setTransform(s, 0, 0, s, -V.x0 * s, -V.y0 * s); lx.lineJoin = 'round';
    if (show) for (const L of order) for (const r of L.runs) {
      const skip = Math.max(1, Math.floor(1.5 / (L.routes[0].step * K * V.z))), dim = show * (sel && L !== sel ? 0.4 : 1);
      lx.beginPath(); lx.moveTo(r.x[r.a], r.y[r.a]);
      for (let i = r.a + skip; i < r.b; i += skip) lx.lineTo(r.x[i], r.y[i]);
      lx.lineTo(r.x[r.b], r.y[r.b]);
      lx.setLineDash([]); lx.lineCap = 'round'; lx.globalAlpha = dim * (r.tun ? 0.5 : 0.9); lx.lineWidth = (wide + 2.5) / V.z; lx.strokeStyle = CASE; lx.stroke();
      if (r.tun) { lx.setLineDash([wide * 1.7 / V.z, wide * 1.3 / V.z]); lx.lineCap = 'butt'; }
      lx.globalAlpha = dim; lx.lineWidth = wide / V.z; lx.strokeStyle = L.c; lx.stroke();
    }
    lx.setTransform(dpr, 0, 0, dpr, 0, 0); lx.setLineDash([]); lx.globalAlpha = 1;
    const tags = [];
    for (const L of order) for (const p of L.stops) {
      const x = (p.x - V.x0) * V.z, y = (p.y - V.y0) * V.z, big = p.end || p.x_.length > 0, me = p === stop || p === from || p === to, mine = L === sel;
      if (x < -60 || y < -30 || x > V.cw + 60 || y > V.ch + 30 || (!big && !me && !mine && kmPx < 14)) continue;
      const r = wide / 2 + (big || me ? 3 : 1.5);
      lx.globalAlpha = sel && !mine && !me ? 0.6 : 1;
      lx.beginPath(); lx.arc(x, y, r, 0, 2 * Math.PI); lx.fillStyle = me ? GOLD : DOT; lx.fill(); lx.lineWidth = 1.6; lx.strokeStyle = INK; lx.stroke();
      spots.push({ p, x, y });
      const rank = me ? 0 : big && (mine || !sel) ? 1 : mine ? 2 : big ? 3 : 4;
      if (rank < 3 || kmPx >= (rank === 3 ? NAMES_FROM / 2 : NAMES_FROM)) tags.push({ p, x, y, r, rank });
    }
    tags.sort((a, b) => a.rank - b.rank);
    lx.font = `600 12px ${FONT}`; lx.textBaseline = 'middle';
    const taken = spots.map(q => [q.x - 5, q.y - 5, 10, 10]), said = new Set();
    if (!dockEl.hidden) { const d = dockEl.getBoundingClientRect(); taken.push([d.left, d.top, d.width, d.height]); }
    for (const g of tags) {
      const name = names(g.p.s)[0]; if (said.has(name)) continue;
      const tw = Math.ceil(lx.measureText(name).width) + 12, th = 20, gap = g.r + 5;
      for (const [bx, by] of [[g.x + gap, g.y - th / 2], [g.x - gap - tw, g.y - th / 2], [g.x - tw / 2, g.y - gap - th], [g.x - tw / 2, g.y + gap]]) {
        if (taken.some(q => bx < q[0] + q[2] + 2 && bx + tw + 2 > q[0] && by < q[1] + q[3] + 2 && by + th + 2 > q[1])) continue;
        taken.push([bx, by, tw, th]); said.add(name);
        lx.globalAlpha = sel && g.p.L !== sel && g.rank ? 0.75 : 1;
        lx.fillStyle = g.rank ? CASE : GOLD; pill(bx, by, tw, th); lx.fillStyle = g.rank ? '#f1e8d2' : INK; lx.fillText(name, bx + 6, by + th / 2 + 0.5);
        break;
      }
    }
    lx.globalAlpha = 1;
  }
  function setLines(on) {
    linesOn = on; if (!on) sel = stop = from = to = legs = null;
    document.body.classList.toggle('metro-lines', on);
    if (tool) tool.setAttribute('aria-pressed', on || !!riding);
    lines();
  }
  const light = c => { const n = parseInt(c.slice(1), 16); return (n >> 16) * 0.299 + (n >> 8 & 255) * 0.587 + (n & 255) * 0.114 > 150; };
  const lname = L => isGu() ? (L.gu || L.en) : L.en;
  const panelEl = () => dockEl.hidden ? null : document.getElementById('metro-panel');
  function dirs(L, p) {
    const k0 = L.routes[0].st.indexOf(p.s), same = s => !!s && s[1].trim() === p.s[1].trim(), out = [];
    if (k0 >= 0) L.routes.forEach((R, r) => {
      let k = r ? R.st.length - 1 - k0 : k0;
      if (!same(R.st[k])) k = R.st.findIndex(same);
      if (k >= 0 && k < R.st.length - 1) out.push({ r, k, end: names(R.st[R.st.length - 1])[0] });
    });
    return out;
  }
  const go = (L, p) => { const t = T(), d = dirs(L, p); return d.length ? `<div class="ml-go"><small>${t.board}</small>${d.map(q => `<button class="pillbtn" type="button" data-go="${q.r}">${esc(t.to(q.end))}</button>`).join('')}${IDEAS.journey ? `<button class="pillbtn mlp" type="button" data-from>${t.planFrom}</button>` : ''}</div>` : ''; };
  function board(L, p, r) {
    const d = dirs(L, p).find(q => q.r === r); let best = null, least = Infinity;
    if (d) for (const T2 of F.trains) if (T2.line === L) { const w = due(L.tt, sim.t + T2.phase, r, d.k, 2); if (w >= 0 && w < least) { least = w; best = T2; } }
    if (!best) return null;
    if (least > LEAD) sim.t += least - LEAD;
    ride(best); return best;
  }
  function openPanel() {
    if (!F || !showing()) return;
    const t = T();
    const row = L => `<section class="ml" data-line="${L.id}">
      <button class="ml-h" type="button" aria-expanded="${L === sel}" aria-controls="ml-${L.id}"><b class="ml-n" style="background:${L.c};color:${light(L.c) ? INK : DOT}">${esc(L.ref)}</b>
        <span class="ml-t"><b>${esc(lname(L))}</b><span lang="${isGu() ? 'en' : 'gu'}">${esc(isGu() ? L.en : L.gu)}</span></span>
        <span class="ml-c">${t.stations(L.stops.length)}<br>${t.km(Math.round(L.km))}</span>${ui.icon('chev')}</button>
      <div class="ml-b" id="ml-${L.id}"${L === sel ? '' : ' hidden'}>
        <p class="ml-ends">${esc(t.ends(names(L.stops[0].s)[0], names(L.stops[L.stops.length - 1].s)[0]))}</p>
        <button class="pillbtn" type="button" data-ride>${t.rideLine}</button>
        <ol class="ml-st" style="--c:${L.c}">${L.stops.map((p, i) => {
          const [nm, other] = names(p.s);
          return `<li><button type="button" data-st="${i}"${p === stop ? ' aria-current="true"' : ''}><i></i><p><b>${esc(nm)}</b>${other ? `<span lang="${isGu() ? 'en' : 'gu'}">${esc(other)}</span>` : ''}</p>${
            p.x_.map(M => `<u role="img" style="background:${M.c}" title="${esc(t.change(lname(M)))}" aria-label="${esc(t.change(lname(M)))}"></u>`).join('')}</button>${p === stop ? go(L, p) : ''}</li>`;
        }).join('')}</ol></div></section>`;
    ui.dock('metro', `<div class="dock-h"><h2>${t.panel}<span>${t.sub}</span></h2><button class="icon-btn" type="button" data-act="close" aria-label="${t.close}">${ui.icon('x')}</button></div>
      <div class="dock-body" id="metro-panel"><p class="lead">${t.lead(F.lines.length)}</p><button class="pillbtn primary" type="button" data-ride>${t.near}</button><div id="metro-plan" class="ml-plan" hidden></div>${F.lines.map(row).join('')}<p class="ml-src">${t.src}</p></div>`);
    setLines(true); planBox();
  }
  function choose(L, p, fly) {
    sel = L || null; stop = p || null;
    if (from && p && p !== from && p.k0 >= 0) to = p.s[1].trim() === from.s[1].trim() ? null : p;
    const el = panelEl(), how = { block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' };
    if (el) {
      for (const sec of el.querySelectorAll('.ml')) { const on = !!L && sec.dataset.line === L.id; sec.querySelector('.ml-h').setAttribute('aria-expanded', on); sec.querySelector('.ml-b').hidden = !on; }
      for (const b of el.querySelectorAll('[aria-current]')) b.removeAttribute('aria-current');
      for (const g of el.querySelectorAll('.ml-go')) g.remove();
      const b = p && el.querySelector(`[data-line="${L.id}"] [data-st="${L.stops.indexOf(p)}"]`);
      if (b) { b.setAttribute('aria-current', 'true'); b.insertAdjacentHTML('afterend', go(L, p)); b.parentNode.scrollIntoView(how); } else if (L) el.querySelector(`[data-line="${L.id}"] .ml-h`).scrollIntoView(how);
    }
    if (fly && p) ui.fly(p.x, p.y, Math.max(view().z, ST_ZOOM * (mobile() ? 2 / 3 : 1)));
    else if (fly && L) fit(L.box);
    planBox(); lines();
  }
  function fit(b) {
    const V = view(), z = Math.min((V.cw - (mobile() ? 90 : 370 + 180)) / (b[2] - b[0] || 1), (V.ch - (mobile() ? dockEl.offsetHeight + 70 : 0) - 160) / (b[3] - b[1] || 1));
    ui.fly((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, Math.max(z, 0.02));
  }
  dockEl.addEventListener('click', e => {
    const el = panelEl(); if (!el || !el.contains(e.target)) return;
    const sec = e.target.closest('.ml'), L = sec && F.lines.find(M => M.id === sec.dataset.line), st = e.target.closest('[data-st]');
    if (e.target.closest('[data-start]')) return void journey();
    if (e.target.closest('[data-unplan]')) { from = to = legs = null; planBox(); return void lines(); }
    if (e.target.closest('[data-from]')) { from = stop; to = null; planBox(); el.querySelector('#metro-plan').scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' }); return void lines(); }
    const way = e.target.closest('[data-go]');
    if (way) { if (L && stop && L.stops.includes(stop)) board(L, stop, +way.dataset.go); }
    else if (e.target.closest('.ml-h')) choose(L === sel ? null : L, null, true);
    else if (st) choose(L, L.stops[+st.dataset.st], true);
    else if (e.target.closest('[data-ride]')) ride(nearest(L));
  });
  new MutationObserver(() => { if (linesOn && !panelEl() && !(riding && back)) setLines(false); }).observe(dockEl, { childList: true, attributes: true, attributeFilter: ['hidden'] });

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const did = drawn; drawn = false;
    if (!riding && now - last < 1000 / FPS - 3) return;
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    sim.t += dt * sim.speed;
    if (riding) { tripStep(now); if (riding) { if (trip.phase !== 'arrived') follow(dt); paintCard(); } v.forceRedraw(); }
    else if (!did) draw();
  }
  function run() {
    const on = !!F && showing() && !document.hidden;
    if (tool) tool.hidden = !!F && !showing();
    if (!showing()) { leave(); if (linesOn) { if (panelEl()) ui.clear(); setLines(false); } }
    lines();
    if (on && !raf) { last = 0; raf = requestAnimationFrame(tick); }
    else if (!on && raf) { cancelAnimationFrame(raf); raf = 0; if (!showing()) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); painted = false; hits.length = 0; } }
  }
  window.addEventListener('pa-lang-change', () => { shown = ''; if (panelEl()) openPanel(); if (riding) paintCard(); });
  document.addEventListener('visibilitychange', run);
  const watch = it => it.addHandler('opacity-change', run);
  for (let i = 0; i < v.world.getItemCount(); i++) watch(v.world.getItemAt(i));
  v.world.addHandler('add-item', e => { watch(e.item); run(); });

  const ready = fetch(SRC).then(r => r.json()).then(file => {
    F = fleet(file); F.lines.forEach(chart);
    for (const L of F.lines) for (const p of L.stops) p.x_ = F.lines.filter(M => M !== L && M.stops.some(q => q.s[1] === p.s[1]));
    const same = (a, b) => a[1].trim() === b[1].trim();
    for (const L of F.lines) {
      for (const p of L.stops) { p.k0 = L.routes[0].st.indexOf(p.s); p.xs = p.k0 < 0 ? [] : F.lines.filter(M => M !== L).map(M => M.stops.find(q => same(q.s, p.s))).filter(Boolean); }
      L.of = L.routes.map(R => R.st.map(q => L.stops.find(p => p.k0 >= 0 && same(p.s, q))));
    }
    run();
  }).catch(() => { if (tool) tool.hidden = true; });

  window.icMetro = {
    toggle: () => ready.then(() => {
      if (!F || leave()) return;
      if (linesOn) return ui.clear();
      openPanel();
      if (linesOn && !spots.length) fit(F.lines.reduce((b, L) => [Math.min(b[0], L.box[0]), Math.min(b[1], L.box[1]), Math.max(b[2], L.box[2]), Math.max(b[3], L.box[3])], [Infinity, Infinity, -Infinity, -Infinity]));
    }),
    click: p => {
      if (!F) return false;
      const reach = coarse.matches ? TAP : CLICK, T2 = calm.matches ? null : hit(p.x, p.y, reach);
      if (T2) { if (T2 !== riding) ride(T2); return true; }
      if (riding) return true;
      let best = null, least = reach * 0.7;
      if (!riding) for (const q of spots) { const far = Math.hypot(p.x - q.x, p.y - q.y); if (far < least) { least = far; best = q.p; } }
      if (best) choose(best.L, best, false);
      return !!best;
    },
    board: (id, name, r) => { const L = F && F.lines.find(M => M.id === id), p = L && L.stops.find(q => q.s[1] === name); if (p) board(L, p, r); },
    journey: (a, b) => { const st = ([id, name]) => F.lines.find(M => M.id === id).stops.find(q => q.s[1] === name); from = st(a); to = st(b); legs = toLegs(plan(F.lines, [from.L, from.k0], [to.L, to.k0])); journey(); },
    get trip() { return trip; }, ideas: IDEAS,
    leave, ready, sim, get riding() { return riding; }, get trains() { return F ? F.trains : []; },
  };
})();
