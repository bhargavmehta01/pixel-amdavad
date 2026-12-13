// Ahmedabad BRTS Janmarg (AJL) + AMTS buses driven by official GTFS schedules (croyla/amd-gtfs):
// far-view dots -> 3D isometric buses with liveries, doors, headlights, braking tail lights, next-stop ETAs & Follow mode.
(() => {
  const K = 1.0;                     // art pixels per metre on the ground (32768x16384 @ 1.0 px/m)
  const IST = 19800;                 // seconds Ahmedabad is ahead of UTC
  const metres = (dx, dy) => Math.hypot((dx / K - dy / (K / 2)) / 2, (-dx / K - dy / (K / 2)) / 2);
  function sums(v, q) {
    const out = new Float64Array(v.length);
    for (let i = 0, a = 0; i < v.length; i++) out[i] = (a += v[i]) * q;
    return out;
  }
  function shapeOf(x, y, len) {
    const n = x.length, m = new Float64Array(n);
    for (let i = 1; i < n; i++) m[i] = m[i - 1] + metres(x[i] - x[i - 1], y[i] - y[i - 1]);
    if (len && m[n - 1] > 0) { const f = len / m[n - 1]; for (let i = 1; i < n; i++) m[i] *= f; }
    return { x, y, m, n, len: m[n - 1] };
  }
  function at(S, d, B) {
    let i = B.seg; if (!(i >= 0 && i < S.n - 1 && S.m[i] <= d)) i = 0;
    while (i < S.n - 2 && S.m[i + 1] < d) i++;
    B.seg = i;
    const L = S.m[i + 1] - S.m[i] || 1, f = Math.max(0, Math.min(1, (d - S.m[i]) / L)), dx = S.x[i + 1] - S.x[i], dy = S.y[i + 1] - S.y[i];
    B.x = S.x[i] + dx * f; B.y = S.y[i] + dy * f; B.ux = dx / L; B.uy = dy / L;
  }
  function find(v, t) {
    let lo = 0, hi = v.length - 2;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (v[mid] <= t) lo = mid; else hi = mid - 1; }
    return lo;
  }
  function runAt(L, s) {
    if (!(s >= 0 && s <= L.dur)) return -1;
    const k = find(L.T, s), span = L.T[k + 1] - L.T[k];
    return L.D[k] + (L.D[k + 1] - L.D[k]) * (span > 0 ? (s - L.T[k]) / span : 1);
  }
  function timeAt(L, d) {
    if (!(d >= L.D[0] && d <= L.D[L.D.length - 1])) return -1;
    const k = find(L.D, d), span = L.D[k + 1] - L.D[k];
    return L.T[k] + (L.T[k + 1] - L.T[k]) * (span > 0 ? (d - L.D[k]) / span : 0);
  }
  function lines(tt, shapes) {
    const L = tt.lines.map(([n, d, t, s]) => { const D = sums(d, tt.dq || 1), T = sums(t, 1); return { n, route: shapes[n][1], D, T, dur: T[T.length - 1], starts: sums(s, 1) }; });
    const all = [];
    L.forEach((l, i) => { for (const s of l.starts) all.push([s, i]); });
    all.sort((a, b) => a[0] - b[0]);
    return { L, start: Float64Array.from(all, a => a[0]), line: Int32Array.from(all, a => a[1]), max: L.reduce((m, l) => Math.max(m, l.dur), 0) };
  }
  function running(R, t, out) {
    out.length = 0;
    for (const T of [t, t + 86400]) {
      let k = Math.max(0, find(R.start, T - R.max - 1));
      for (; k < R.start.length && R.start[k] <= T; k++) { const s = T - R.start[k]; if (s >= 0 && s <= R.L[R.line[k]].dur) out.push(k, s); }
    }
    return out;
  }
  const clock = now => ((now / 1000 + IST) % 86400 + 86400) % 86400;
  const HALT_R = 150, HALT_H = 25;
  function halt(S, d, B) {
    B.stand = 0; B.brake = false;
    const sd = S.sd || (S.sd = Float64Array.from(S.st || [], q => q[0])), n = sd.length; if (!n) return d;
    let j = find(sd, d); if (j + 1 < n && sd[j + 1] - d < d - sd[j]) j++;
    const s = sd[j], R = Math.min(HALT_R, j > 0 ? (s - sd[j - 1]) / 2 : HALT_R, j + 1 < n ? (sd[j + 1] - s) / 2 : HALT_R), h = Math.min(HALT_H, R / 6), x = d - s;
    if (!(R > 0) || x <= -R || x >= R) return d;
    if (x >= -h && x <= h) { B.stand = (x + h) / (2 * h) || 1e-6; return s; }
    const m = (R - h) / R, u = (Math.abs(x) - h) / (R - h), e = (u * u * u - u * u) * m + 3 * u * u - 2 * u * u * u;
    B.brake = x < 0;
    return s + Math.sign(x) * R * e;
  }
  function cover(S, s) {
    S.hid = s.hid && s.hid.length ? s.hid : null;
    if (s.up && s.up.length >= 4) { const n = s.up.length >> 1; S.ud = new Float64Array(n); S.uz = new Float64Array(n); for (let i = 0; i < n; i++) { S.ud[i] = s.up[2 * i]; S.uz[i] = s.up[2 * i + 1] / 10; } }
    return S;
  }
  function zAt(S, d) {
    const D = S.ud; if (!D || !(d > D[0] && d < D[D.length - 1])) return 0;
    const k = find(D, d), f = (d - D[k]) / (D[k + 1] - D[k] || 1);
    return S.uz[k] + (S.uz[k + 1] - S.uz[k]) * f;
  }
  function open(S, a, b) {
    if (!S.hid) return [a, b];
    let x = a, best = null;
    const keep = (p, q) => { if (q > p && (!best || q - p > best[1] - best[0])) best = [p, q]; };
    for (const h of S.hid) { if (h[0] >= b) break; if (h[1] > a) { keep(x, h[0]); x = Math.max(x, h[1]); } }
    keep(x, b);
    return best;
  }

  const LEN = 12, WIDE = 2.6, TALL = 3.2, LIFT = 1.35;
  const CAR = 22, CARS = 4, BOX_FROM = 12, BAR_FROM = 10;
  const FPS = 30, DOT_FPS = 15, CLICK = 22, TAP = 34, DRAG_ENDS = 12, FOLLOW_EASE = 0.45, SEE = 0.25, FOLLOW_ZOOM = 1.0, RIDE_ZOOM = 1.8;
  const APPEAR_S = 30;
  // c=0: BRTS Janmarg electric teal-blue; c=1: AMTS crimson red
  const LIVERY = [['#0f766e', '#0a4f4a', '#14b8a6'], ['#d12b2b', '#97201f', '#c52a2a']];
  const GLASS = '#16181e', SHEEN = '#2b3340', STRIPE = '#f2b41c', UNDER = '#1d1b1f', ROOF = '#d6d2cb', POD = '#aeaaa3', TYRE = '#141414', HUB = '#a3a7ad';
  const LAMP = '#fff3c8', TAIL = ['#8e1c17', '#ff4a35'], INSIDE = '#f0d58f', LED = '#0b0b0d';
  const CREAM = '#f1e8d2', EDGE = 'rgba(38, 36, 40, .7)', SHADE = 'rgba(24, 22, 20, .3)', INK = '#201e1c', AMBER = '#ffb347';
  const LIST_MAX = 80;

  const ui = window.icUi, v = window.viewer;
  if (!ui || !ui.fly || !v) return;
  const SRC = document.currentScript.dataset.src || '/bus_amd.json?v=1';
  const BASE = SRC.replace(/\.json(\?.*)?$/, ''), VQ = (SRC.match(/\?.*$/) || [''])[0];
  const isGu = () => document.documentElement.lang === 'gu';
  const EN = {
    panel: 'BRTS & AMTS Buses', sub: 'બસ સેવા',
    lead: n => `${n.toLocaleString('en-IN')} buses on the road now across BRTS Janmarg & AMTS timetables. Pick a route to track it.`,
    find: 'Route number or stop (e.g. 1D, 101, Kalupur)',
    now: n => `${n} now`, none: 'No matching route.', back: 'All routes', to: s => `to ${s}`, from: (a, b) => `${a} → ${b}`,
    onRoad: n => n === 1 ? '1 bus on this route now' : `${n} buses on this route now`,
    noneNow: 'None on this route right now.', nextBus: (h, s) => `None active now. Next departs ${h}, heading to ${s}.`,
    stops: n => `${n} stops`, card: 'Ahmedabad Bus', heading: s => `Heading to ${s}`, next: 'Next stops', times: 'GTFS timetable',
    ran: (a, b) => `This trip: ${a} to ${b}`, follow: 'Follow', unfollow: 'Stop following', close: 'Close',
    src: 'Routes and schedules: Official AJL (BRTS Janmarg) & AMTS GTFS (amd-gtfs). Moving by scheduled timetable.',
    credit: 'Bus routes: <a href="https://github.com/croyla/amd-gtfs" target="_blank" rel="noopener">amd-gtfs</a> (BRTS / AMTS)', loading: 'Loading Ahmedabad bus network…',
    near: d => `No bus in this view right now. Nearest is ${d} away.`, show: 'Show it', m: 'm', km: 'km',
  };
  const GU = {
    panel: 'BRTS અને AMTS બસ', sub: 'BRTS & AMTS Buses',
    lead: n => `BRTS જનમાર્ગ અને AMTS સમયપત્રક મુજબ અત્યારે રસ્તા પર ${n.toLocaleString('en-IN')} બસો દોડે છે.`,
    find: 'રૂટ નંબર અથવા સ્ટોપ લખો (દા.ત. 1D, Kalupur)',
    now: n => `${n} ચાલુ`, none: 'કોઈ રૂટ મળ્યો નહીં.', back: 'બધા રૂટ', to: s => `${s} તરફ`, from: (a, b) => `${a} → ${b}`,
    onRoad: n => `આ રૂટ પર અત્યારે ${n} બસ ચાલુ છે`,
    noneNow: 'અત્યારે આ રૂટ પર બસ નથી.', nextBus: (h, s) => `અત્યારે બસ નથી. આગામી બસ ${h} વાગ્યે ${s} તરફ જશે.`,
    stops: n => `${n} સ્ટોપ`, card: 'અમદાવાદ બસ', heading: s => `${s} તરફ`, next: 'આગામી સ્ટોપ', times: 'GTFS સમયપત્રક',
    ran: (a, b) => `આ ટ્રીપ: ${a} થી ${b}`, follow: 'અનુસરો', unfollow: 'અનુસરવાનું બંધ કરો', close: 'બંધ કરો',
    src: 'રૂટ અને સમય: AJL (BRTS જનમાર્ગ) અને AMTS સત્તાવાર GTFS સમયપત્રક.',
    credit: 'બસ રૂટ: <a href="https://github.com/croyla/amd-gtfs" target="_blank" rel="noopener">amd-gtfs</a> (BRTS / AMTS)', loading: 'બસ નેટવર્ક લોડ થઈ રહ્યું છે…',
    near: d => `અહીં અત્યારે કોઈ બસ નથી. નજીકની બસ ${d} દૂર છે.`, show: 'જુઓ', m: 'મી', km: 'કિમી',
  };
  const T = () => (isGu() ? GU : EN);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const hhmm = s => { s = ((s % 86400) + 86400) % 86400; return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}`; };

  document.head.insertAdjacentHTML('beforeend', `<style>
  #bus-layer { position: absolute; left: 0; top: 0; pointer-events: none; transform-origin: 0 0; }
  #bus-labels { position: absolute; left: 0; top: 0; pointer-events: none; }
  #map.on-bus .openseadragon-canvas { cursor: pointer !important; }
  #bus-card { position: fixed; z-index: 34; top: auto; left: var(--gap, 14px); bottom: var(--gap, 14px); width: 288px; padding: 12px 14px 14px; border-radius: 16px; }
  body.strip-open #bus-card { bottom: calc(var(--gap, 14px) + 160px); } body.dock-open #bus-card { left: calc(var(--gap, 14px) + 382px); } body.riding #bus-card { display: none; }
  .bc-h { display: flex; align-items: center; gap: 10px; } .bc-n, .bl-n { flex: none; min-width: 38px; height: 28px; padding: 0 8px; display: grid; place-items: center; border-radius: 8px; background: ${INK}; color: ${AMBER}; font: 700 13.5px/1 var(--f-text); font-variant-numeric: tabular-nums; outline: 1px solid var(--line); }
  .bl-n.ajl { background: #0f766e; color: #f1f5f9; }
  .bc-h h2 { flex: 1; margin: 0; font: 700 15px/1.25 var(--f-text); } .bc-h .icon-btn { flex: none; }
  .bc-to { margin: 6px 0 0; font-size: 13.5px; color: var(--cream); } .bc-ran { margin: 3px 0 0; font-size: 12.5px; color: var(--cream-2); }
  .bc-ns { margin: 10px 0 5px; font: 600 12px/1.3 var(--f-text); color: var(--cream-2); } .bc-ns small { font-weight: 400; }
  .bc-stops { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; } .bc-stops li { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; line-height: 1.3; }
  .bc-stops li span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .bc-stops li b { flex: none; color: ${AMBER}; font-variant-numeric: tabular-nums; }
  .bc-foot { display: flex; gap: 6px; margin-top: 12px; }
  #bus-panel .bl-find { display: flex; align-items: center; gap: 8px; height: 40px; margin: 0 0 12px; padding: 0 12px; border-radius: 10px; background: var(--ink-2); border: 1px solid var(--line); }
  #bus-panel .bl-find .i { width: 16px; height: 16px; color: var(--cream-3); }
  #bus-panel .bl-find input { flex: 1; min-width: 0; height: 100%; background: none; border: 0; outline: 0; color: var(--cream); font-size: 14px; } #bus-panel .bl-find input::placeholder { color: var(--cream-3); }
  .bl-list { list-style: none; margin: 0; padding: 0; } .bl-list li { border-top: 1px solid var(--line); } .bl-list li:last-child { border-bottom: 1px solid var(--line); }
  .bl-r { display: flex; align-items: center; gap: 11px; width: 100%; padding: 10px 2px; border: 0; background: transparent; text-align: left; color: var(--cream); cursor: pointer; }
  .bl-r:hover .bl-e { color: var(--gold); } .bl-e { flex: 1; min-width: 0; font-size: 13.5px; line-height: 1.3; } .bl-c { flex: none; font-size: 12px; color: var(--cream-2); font-variant-numeric: tabular-nums; }
  #bus-panel .bl-near { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; padding: 10px 12px; border-radius: 10px; background: var(--ink-2); border: 1px solid var(--line); font-size: 13px; line-height: 1.35; color: var(--cream); }
  #bus-panel .bl-near[hidden] { display: none; } #bus-panel .bl-near .pillbtn { flex: none; }
  .bl-none { margin: 10px 0; font-size: 13px; color: var(--cream-2); } .bl-src { margin: 14px 0 0; font-size: 12px; color: var(--cream-3); }
  .bl-one { padding: 2px 0 6px; } .bl-one > .pillbtn .i { width: 14px; height: 14px; } .bl-one .bl-head { display: flex; align-items: center; gap: 11px; margin: 12px 0 6px; } .bl-one .bl-head b.bl-e { font-weight: 700; font-size: 15px; }
  .bl-now { margin: 0 0 10px; font-size: 13px; color: var(--cream-2); }
  .bl-dirs { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; } .bl-dirs .pillbtn { height: auto; min-height: 30px; padding: 5px 12px; line-height: 1.25; text-align: left; } .bl-dirs .pillbtn[aria-pressed="true"] { background: ${AMBER}; color: ${INK}; }
  .bl-st { list-style: none; margin: 0; padding: 0; } .bl-st li > button { position: relative; display: block; width: 100%; padding: 5px 6px 5px 30px; border: 0; background: transparent; border-radius: 8px; text-align: left; color: var(--cream); font-size: 13px; line-height: 1.3; cursor: pointer; }
  .bl-st li > button::before { content: ''; position: absolute; left: 12px; top: 0; bottom: 0; width: 4px; background: ${AMBER}; } .bl-st li:first-child > button::before { top: 50%; } .bl-st li:last-child > button::before { bottom: 50%; }
  .bl-st li > button i { position: absolute; left: 8px; top: 50%; width: 12px; height: 12px; margin-top: -6px; border-radius: 50%; background: #fffaf0; border: 2px solid var(--ink); box-sizing: border-box; }
  .bl-st li > button:hover { background: var(--ink-3); }
  .credit .bus-credit::before { content: ' · '; }
  @media (max-width: 720px) {
    #bus-card { right: var(--gap, 14px); width: auto; bottom: calc(58px + env(safe-area-inset-bottom) + var(--gap, 14px)); }
    body.strip-open #bus-card { bottom: calc(57px + env(safe-area-inset-bottom) + 140px); } body.dock-open #bus-card { left: var(--gap, 14px); visibility: hidden; }
  }
  </style>`);
  document.body.insertAdjacentHTML('beforeend', `<aside id="bus-card" class="chip" aria-label="Bus" aria-live="polite" hidden></aside>`);
  const map = document.getElementById('map'), card = document.getElementById('bus-card'), tool = document.querySelector('[data-tool="bus"]'), dockEl = document.querySelector('.dock');
  const credit = document.querySelector('.credit'), cred = document.createElement('span'); cred.className = 'bus-credit'; cred.innerHTML = T().credit; cred.hidden = true; if (credit) credit.appendChild(cred);
  const cv = Object.assign(document.createElement('canvas'), { id: 'bus-layer' }), ctx = cv.getContext('2d');
  v.canvas.insertBefore(cv, document.getElementById('metro-lines') || v.overlaysContainer || null);
  const lb = Object.assign(document.createElement('canvas'), { id: 'bus-labels' }), lbx = lb.getContext('2d');
  v.canvas.insertBefore(lb, cv.nextSibling);
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), coarse = matchMedia('(pointer: coarse)'), mobile = () => innerWidth <= 720;
  const AIW = () => v.world.getItemAt(0)?.source?.dimensions?.x || 32768;
  const showing = () => { const ai = v.world.getItemAt(0); return !!ai && ai.getOpacity() > 0; };
  function view() {
    const b = v.viewport.getBounds(true), cw = v.container.clientWidth, ch = v.container.clientHeight, z = cw / (b.width * AIW());
    return { z, x0: b.x * AIW(), y0: b.y * AIW(), cw, ch };
  }

  let idx = null, R = null, far = null, on = false;
  const shapes = new Map(), files = new Map(), wayMemo = new Map();
  let loading = 0;
  const json = u => fetch(u).then(r => r.ok ? r.json() : Promise.reject(r.status));
  const ready = Promise.all([json(SRC), json(SRC.replace('bus_amd', 'bus_tt_amd'))]).then(([i, tt]) => { idx = i; R = lines(tt, i.shapes); });
  const farReady = json(SRC.replace('bus_amd', 'bus_far_amd')).then(f => ready.then(() => {
    far = f.shapes.map(([dx, dy], n) => shapeOf(sums(dx, f.q), sums(dy, f.q), idx.shapes[n][3]));
  }));
  function need(n) {
    const S = shapes.get(n); if (S || !idx || !idx.shapes[n]) return S || null;
    const f = idx.shapes[n][0];
    if (!files.has(f) && loading < 4) {
      loading++;
      files.set(f, json(`${BASE}/${f}.json${VQ}`).then(d => {
        for (const k in d.shapes) { const s = d.shapes[k], S2 = cover(shapeOf(sums(s.x, 1), sums(s.y, 1), 0), s); S2.st = s.st; shapes.set(+k, S2); }
        if (sel) paintCard(); if (pick != null) paintPanel(true);
      }).catch(() => { files.delete(f); }).finally(() => { loading--; }));
    }
    return null;
  }
  const geo = (n, fine) => (fine && need(n)) || (far && far[n]) || null;

  const buses = new Map(), list = [];
  let listed = 0, nowCount = 0;
  function refresh(now) {
    const tod = clock(now); running(R, tod, list); listed = now; const live = new Set();
    for (let i = 0; i < list.length; i += 2) {
      const k = list[i]; live.add(k);
      let B = buses.get(k);
      if (!B) {
        const L = R.L[R.line[k]], rnum = idx.routes[L.route], isBrts = idx.agency?.[rnum] === 'AJL';
        B = {
          k, L, n: L.n, route: L.route, start: R.start[k], off: 0, seg: -1, fseg: -1, S: null, d: 0, x: 0, y: 0, ux: 1, uy: 0, a: 0, sy: 0,
          tr: null, hx: 0, hy: 0, hr: 0, pt: 0, c: isBrts ? 0 : 1, stand: 0, brake: false, z: 0, lo: 0, hi: 1, gone: false,
        };
        buses.set(k, B);
      }
      B.off = Math.round((R.start[k] + list[i + 1] - tod) / 86400) * 86400;
    }
    for (const [k, B] of buses) if (!live.has(k)) { buses.delete(k); if (B === sel) closeCard(); if (B === follow) follow = null; }
    nowCount = buses.size;
  }
  function place(B, tod, fine) {
    const s = tod + B.off - B.start, d = runAt(B.L, s);
    if (d < 0) return false;
    const S = geo(B.n, fine); if (!S) return false;
    if (B.S !== S) { B.S = S; B.seg = -1; }
    const dd = S.st ? halt(S, d, B) : (B.stand = 0, B.brake = false, d);
    at(S, dd, B); B.d = d;
    B.z = S.ud ? zAt(S, dd) : 0; if (B.z) B.y -= B.z * LIFT;
    const o = S.hid ? open(S, dd - LEN / 2, dd + LEN / 2) : null;
    B.lo = o ? (o[0] - dd) / LEN + 0.5 : 0; B.hi = o ? (o[1] - dd) / LEN + 0.5 : 1; B.gone = !!S.hid && !o;
    B.a = Math.max(0, Math.min(1, s / APPEAR_S, (B.L.dur - s) / APPEAR_S));
    return true;
  }

  const quad = (x1, y1, x2, y2, x3, y3, x4, y4, fill, edge) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); if (edge) ctx.stroke(); };
  const mix = (a, b, f) => a + (b - a) * f;
  const C = { ax: 0, ay: 0, bx: 0, by: 0, wx: 0, wy: 0 };
  function across(c) {
    const ux = c.bx - c.ax, uy = c.by - c.ay, gE = ux / (2 * K) - uy / K, gN = -ux / (2 * K) - uy / K, L = Math.hypot(gE, gN) || 1;
    c.wx = K * (-gN - gE) / L * WIDE / 2; c.wy = -K / 2 * (gE - gN) / L * WIDE / 2;
    c.left = c.wy >= 0;
    if (c.wy < 0) { c.wx = -c.wx; c.wy = -c.wy; }
  }
  const FONT = getComputedStyle(document.body).fontFamily;
  const AXLES = [0.28, 0.78];
  const DOORS = [[0.47, 0.56], [0.85, 0.95]];
  function car(c, up, fine, edge, B) {
    const ux = c.bx - c.ax, uy = c.by - c.ay, wx = c.wx, wy = c.wy, col = LIVERY[B.c], lo = B.lo, hi = B.hi;
    const x1 = c.ax + wx, y1 = c.ay + wy, x2 = c.bx + wx, y2 = c.by + wy;
    const side = (f0, f1, h0, h1, fill) => (f0 = Math.max(f0, lo)) < (f1 = Math.min(f1, hi)) && quad(mix(x1, x2, f0), mix(y1, y2, f0) - up * h0, mix(x1, x2, f1), mix(y1, y2, f1) - up * h0, mix(x1, x2, f1), mix(y1, y2, f1) - up * h1, mix(x1, x2, f0), mix(y1, y2, f0) - up * h1, fill);
    side(0, 1, 0, 1, col[wx < 0 ? 0 : 1]); if (edge) ctx.stroke();
    side(0, 1, 0, 0.07, UNDER);
    side(0.015, 1, 0.37, 0.41, STRIPE);
    side(0.02, 1, 0.44, 0.9, GLASS);
    if (fine) side(0.02, 1, 0.8, 0.9, SHEEN);
    if (fine && c.left) {
      const o = B.stand > 0 ? Math.min(1, B.stand / 0.12, (1 - B.stand) / 0.12) : 0;
      for (const [f0, f1] of DOORS) {
        const m = (f0 + f1) / 2, g = (f1 - f0) / 2;
        side(f0, f1, 0.05, 0.9, GLASS);
        if (o > 0) side(m - g * 0.9 * o, m + g * 0.9 * o, 0.07, 0.86, INSIDE);
        else { side(m - g * 0.08, m + g * 0.08, 0.1, 0.84, STRIPE); side(f0, f1, 0.8, 0.9, SHEEN); }
      }
    }
    if (edge) {
      const ax = (x2 - x1) / LEN, ay = (y2 - y1) / LEN, hu = up / TALL;
      for (const f of AXLES) if (f - 0.05 >= lo && f + 0.05 <= hi) {
        ctx.save(); ctx.transform(ax, ay, 0, hu, mix(x1, x2, f), mix(y1, y2, f) - hu * 0.5);
        ctx.beginPath(); ctx.arc(0, 0, 0.66, Math.PI, 2 * Math.PI); ctx.fillStyle = UNDER; ctx.fill();
        ctx.beginPath(); ctx.arc(0, 0, 0.5, 0, 2 * Math.PI); ctx.fillStyle = TYRE; ctx.fill();
        if (fine) { ctx.beginPath(); ctx.arc(0, 0, 0.24, 0, 2 * Math.PI); ctx.fillStyle = HUB; ctx.fill(); }
        ctx.restore();
      }
    }
    if (fine) { side(0.6, 0.82, 0.66, 0.86, LED); side(0.62, 0.8, 0.745, 0.775, AMBER); }
    const front = uy > 0, fe = front ? hi : lo, cut = front ? hi < 1 : lo > 0, ex = mix(c.ax, c.bx, fe), ey = mix(c.ay, c.by, fe), lit = (front ? ux : -ux) < 0;
    const end = (g0, g1, h0, h1, fill) => quad(ex + wx * g0, ey + wy * g0 - up * h0, ex + wx * g1, ey + wy * g1 - up * h0, ex + wx * g1, ey + wy * g1 - up * h1, ex + wx * g0, ey + wy * g0 - up * h1, fill);
    end(-1, 1, 0, 1, col[lit ? 0 : 1]); if (edge) ctx.stroke();
    end(-1, 1, 0, 0.07, UNDER);
    if (cut) ;
    else if (front) {
      end(-0.92, 0.92, 0.36, 0.95, GLASS);
      if (fine) { end(-0.8, 0.8, 0.84, 0.93, LED); end(-0.5, 0.5, 0.875, 0.895, AMBER); }
      end(0.56, 0.9, 0.13, 0.21, LAMP); end(-0.9, -0.56, 0.13, 0.21, LAMP);
    } else {
      end(-0.8, 0.8, 0.58, 0.88, GLASS);
      const tl = TAIL[B.brake ? 1 : 0];
      end(0.6, 0.9, 0.14, 0.3, tl); end(-0.9, -0.6, 0.14, 0.3, tl);
    }
    const roof = (f0, f1, g, fill) => { if ((f0 = Math.max(f0, lo)) >= (f1 = Math.min(f1, hi))) return; const a0 = mix(c.ax, c.bx, f0), b0 = mix(c.ay, c.by, f0) - up, a1 = mix(c.ax, c.bx, f1), b1 = mix(c.ay, c.by, f1) - up; quad(a0 + wx * g, b0 + wy * g, a1 + wx * g, b1 + wy * g, a1 - wx * g, b1 - wy * g, a0 - wx * g, b0 - wy * g, fill); };
    roof(0, 1, 1, col[2]); if (edge) ctx.stroke();
    if (fine) { roof(0.16, 0.8, 0.66, ROOF); roof(0.22, 0.74, 0.42, POD); }
    if (fine && front && !cut) {
      const fx = ux / LEN * 0.7, fy = uy / LEN * 0.7;
      ctx.lineWidth = 0.22 * K; ctx.strokeStyle = GLASS; ctx.lineCap = 'round';
      for (const g of [-1, 1]) {
        const sx = c.bx + wx * g * 0.9, sy = c.by + wy * g * 0.9 - up * 0.94;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + fx + wx * g * 0.15, sy + fy + wy * g * 0.15); ctx.lineTo(sx + fx + wx * g * 0.15, sy + fy + wy * g * 0.15 + up * 0.22); ctx.stroke();
      }
      ctx.lineWidth = 1 / ctx.getTransform().a; ctx.strokeStyle = EDGE;
    }
  }
  function trailOn(B, fresh) {
    if (!fresh || !B.tr) { B.tr = [B.x, B.y]; return; }
    const n = B.tr.length, dx = B.x - B.tr[n - 2], dy = B.y - B.tr[n - 1];
    if (dx * dx + dy * dy > 16) { B.tr.push(B.x, B.y); if (B.tr.length > 80) B.tr.splice(0, 2); }
  }
  const TRAIL = [0.85, 0.5, 0.2];
  function trails(V, mode, px) {
    const P = [[], [], []], L = (mode === 2 ? 34 : 14) * px;
    for (const B of vis) {
      const tr = B.tr; if (!tr || tr.length < 4 || B.a < 1 || B.gone) continue;
      let x = B.x, y = B.y, s = 0;
      for (let i = tr.length - 2; i >= 0 && s < L; i -= 2) {
        const d = Math.hypot(tr[i] - x, tr[i + 1] - y); if (d < 0.01) continue;
        const f = Math.min(1, (L - s) / d), bx = x + (tr[i] - x) * f, by = y + (tr[i + 1] - y) * f;
        P[Math.min(2, Math.floor(s / L * 3))].push(x, y, bx, by); s += d * f; x = bx; y = by;
      }
    }
    ctx.lineCap = 'round'; ctx.lineWidth = mode === 2 ? Math.max(2, WIDE * K * V.z * 0.55) * px : 2.5 * px;
    for (let k = 0; k < 3; k++) { const p = P[k]; if (!p.length) continue; ctx.beginPath(); for (let i = 0; i < p.length; i += 4) { ctx.moveTo(p[i], p[i + 1]); ctx.lineTo(p[i + 2], p[i + 3]); } ctx.strokeStyle = `rgba(255, 112, 82, ${TRAIL[k]})`; ctx.stroke(); }
  }
  function stopsAt(S) {
    if (S.sx || !S.st) return;
    const sx = S.sx = new Float64Array(S.st.length), sy = S.sy = new Float64Array(S.st.length), P = { seg: -1 };
    S.st.forEach((q, i) => { at(S, q[0], P); sx[i] = P.x; sy[i] = P.y - zAt(S, q[0]) * LIFT; });
  }
  function lifted(S) {
    if (S.lx) return S;
    if (!S.ud) { S.lx = S.x; S.ly = S.y; S.lm = S.m; }
    else {
      const ds = Array.from(S.m).concat(Array.from(S.ud)).sort((a, b) => a - b), P = { seg: -1 };
      S.lm = Float64Array.from(ds); S.lx = new Float64Array(ds.length); S.ly = new Float64Array(ds.length);
      ds.forEach((d, i) => { at(S, d, P); S.lx[i] = P.x; S.ly[i] = P.y - zAt(S, d) * LIFT; });
    }
    S.runs = []; let x = 0;
    for (const h of S.hid || []) { if (h[0] > x) S.runs.push([x, h[0], false]); if (h[1] > x) S.runs.push([Math.max(x, h[0]), h[1], true]); x = Math.max(x, h[1]); }
    if (x < S.len) S.runs.push([x, S.len, false]);
    return S;
  }
  function trace(S, a, b) {
    const m = S.lm, X = S.lx, Y = S.ly, to = (d, first) => { const k = find(m, d), f = Math.max(0, Math.min(1, (d - m[k]) / (m[k + 1] - m[k] || 1))), x = X[k] + (X[k + 1] - X[k]) * f, y = Y[k] + (Y[k + 1] - Y[k]) * f; if (first) ctx.moveTo(x, y); else ctx.lineTo(x, y); };
    to(a, true);
    for (let i = find(m, a) + 1; i < m.length && m[i] < b; i++) ctx.lineTo(X[i], Y[i]);
    to(b, false);
  }
  function routeLine(S, px, main) {
    lifted(S); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const [w, c] of [[7, 'rgba(32, 30, 28, .55)'], [3.5, AMBER]]) for (const hidden of [true, false]) {
      ctx.globalAlpha = (main ? 1 : 0.5) * (hidden ? 0.3 : 1); ctx.beginPath();
      for (const r of S.runs) if (r[2] === hidden) trace(S, r[0], r[1]);
      ctx.lineWidth = w * px; ctx.strokeStyle = c; ctx.stroke();
    }
    ctx.globalAlpha = main ? 1 : 0.5;
    stopsAt(S);
    if (main && S.sx) for (const [h, c] of [[2.75, INK], [1.6, CREAM]]) { ctx.beginPath(); for (let i = 0; i < S.sx.length; i++) ctx.rect(S.sx[i] - h * px, S.sy[i] - h * px, 2 * h * px, 2 * h * px); ctx.fillStyle = c; ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  let labelled = false;
  function clearLabels() { if (!labelled) return; lbx.setTransform(1, 0, 0, 1, 0, 0); lbx.clearRect(0, 0, lb.width, lb.height); labelled = false; }
  const pill = (x, y, w, h) => { lbx.beginPath(); if (lbx.roundRect) lbx.roundRect(x, y, w, h, 4); else lbx.rect(x, y, w, h); lbx.fill(); };
  function labels(V, mode, city, isHot) {
    const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.ceil(V.cw * dpr), H = Math.ceil(V.ch * dpr);
    if (lb.width !== W || lb.height !== H) { lb.width = W; lb.height = H; lb.style.width = V.cw + 'px'; lb.style.height = V.ch + 'px'; }
    lbx.setTransform(1, 0, 0, 1, 0, 0); lbx.clearRect(0, 0, W, H); labelled = false;
    if (!mode) return;
    lbx.setTransform(dpr, 0, 0, dpr, 0, 0); lbx.font = `700 11px ${FONT}`; lbx.textAlign = 'center'; lbx.textBaseline = 'middle';
    const lift = mode === 2 ? LIFT * TALL * V.z + 4 : 6, taken = [];
    const order = vis.filter(B => B.a >= 0.5 && (!city || isHot(B))).sort((a, b) => (b === sel) - (a === sel) || isHot(b) - isHot(a) || b.sy - a.sy);
    for (const B of order) {
      const txt = idx.routes[B.route], w = Math.ceil(lbx.measureText(txt).width) + 9, h = 16;
      const x = (B.x - V.x0) * V.z, y = (B.y - V.y0) * V.z - lift - h / 2;
      if (x < -w || x > V.cw + w || y < -h || y > V.ch + h) continue;
      const r = [x - w / 2 - 1, y - h / 2 - 1, x + w / 2 + 1, y + h / 2 + 1], mine = isHot(B);
      if (!mine && mode < 2 && taken.some(o => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) continue;
      taken.push(r); labelled = true; lbx.globalAlpha = B.a;
      lbx.fillStyle = mine ? AMBER : B.c === 0 ? 'rgba(15, 118, 110, .9)' : 'rgba(32, 30, 28, .86)'; pill(x - w / 2, y - h / 2, w, h);
      lbx.fillStyle = mine ? INK : CREAM; lbx.fillText(txt, x, y + 0.5);
      if (taken.length >= 200) break;
    }
    lbx.globalAlpha = 1;
  }
  const hits = [], vis = [], P0 = { seg: -1, x: 0, y: 0, ux: 0, uy: 0 };
  let shownMode = 0, painted = false, raf = 0, last = 0, drawn = false, hot = false, sel = null, pick = null, dir = 0, follow = null, moved = 0, was = null, phase = '';
  function draw() {
    if (!R) return;
    const V = view(), carPx = CAR * K * V.z, mode = !on ? 0 : carPx >= BOX_FROM ? 2 : 1, now = Date.now(), tod = clock(now);
    const city = mode === 1 && CARS * carPx < BAR_FROM, fine = !city;
    if (now - listed > 1000) refresh(now);
    const route = pick != null ? pick : sel ? sel.route : -1, isHot = B => B === sel || (route >= 0 && B.route === route);
    const dpr = Math.min(devicePixelRatio || 1, 2), q = Math.min(dpr, 1 / V.z), snap = q < dpr, s = V.z * q;
    const ox = snap ? Math.floor(V.x0) : V.x0, oy = snap ? Math.floor(V.y0) : V.y0, cols = Math.ceil(V.cw * q) + 1, rows = Math.ceil(V.ch * q) + 1;
    hits.length = 0; vis.length = 0; shownMode = mode;
    const m = 250, xa = V.x0 - m, xb = V.x0 + V.cw / V.z + m, ya = V.y0 - m, yb = V.y0 + V.ch / V.z + m;
    const cx = V.x0 + V.cw / V.z / 2, cy = V.y0 + V.ch / V.z / 2;
    let seen = false, nb = null, nm = Infinity, nx = 0, ny = 0;
    const nearer = (B, x, y) => { const d = metres(x - cx, y - cy); if (d < nm) { nm = d; nb = B; nx = x; ny = y; } };
    if (mode && far) for (const B of buses.values()) {
      if (fine && B !== follow) {
        const d0 = runAt(B.L, tod + B.off - B.start); if (d0 < 0) continue;
        P0.seg = B.fseg; at(far[B.n], d0, P0); B.fseg = P0.seg;
        if (P0.x < xa - 1200 || P0.x > xb + 1200 || P0.y < ya - 1200 || P0.y > yb + 1200) { nearer(B, P0.x, P0.y); continue; }
      }
      const fresh = now - B.pt < 2000; B.pt = now;
      if (!place(B, tod, fine)) continue;
      if (!calm.matches && !city) trailOn(B, fresh); else B.tr = null;
      if (B.a > 0) nearer(B, B.x, B.y);
      if (B.x < xa || B.x > xb || B.y < ya || B.y > yb || B.a <= 0) continue;
      if (B.gone && !isHot(B)) continue;
      if (B.x >= V.x0 && B.x <= xb - m && B.y >= V.y0 && B.y <= yb - m) seen = true;
      B.sy = B.y; vis.push(B);
    }
    hint(mode && !city && !seen && pick == null ? nb : null, nm, nx, ny);
    cred.hidden = !on;
    const lit = [];
    if (mode && route >= 0) for (let n = 0; n < idx.shapes.length; n++) if (idx.shapes[n][1] === route) { const S = geo(n, true); if (S) lit.push([S, n]); }
    if (!vis.length && !painted && !lit.length) { clearLabels(); return; }
    if (cv.width !== cols || cv.height !== rows) { cv.width = cols; cv.height = rows; cv.style.width = cols / q + 'px'; cv.style.height = rows / q + 'px'; }
    const shift = `translate(${((ox - V.x0) * V.z).toFixed(3)}px, ${((oy - V.y0) * V.z).toFixed(3)}px)`;
    if (cv.style.transform !== shift) cv.style.transform = shift;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cols, rows); ctx.setTransform(s, 0, 0, s, -ox * s, -oy * s);
    painted = vis.length > 0 || lit.length > 0;
    vis.sort((a, b) => a.sy - b.sy);
    const px = 1 / V.z, main = sel ? sel.n : pick != null ? (ways(pick)[dir] || ways(pick)[0] || { n: -1 }).n : -1;
    for (const [S, n] of lit) if (n !== main) routeLine(S, px, false);
    for (const [S, n] of lit) if (n === main) routeLine(S, px, true);
    if (!calm.matches && !city) trails(V, mode, px);
    if (mode < 2) {
      const r = (city ? 2.2 : 3.2) * px, er = (city ? 3.5 : 5) * px, dot = (B, h) => ctx.rect(B.x - h, B.y - h, 2 * h, 2 * h);
      ctx.beginPath(); for (const B of vis) if (B.a === 1) dot(B, er); ctx.fillStyle = 'rgba(32, 30, 28, .8)'; ctx.fill();
      for (let c = 0; c < LIVERY.length; c++) { ctx.beginPath(); for (const B of vis) if (B.a === 1 && B.c === c) dot(B, r); ctx.fillStyle = LIVERY[c][0]; ctx.fill(); }
      for (const B of vis) {
        if (B.a < 1) { ctx.globalAlpha = B.a; ctx.beginPath(); dot(B, er); ctx.fillStyle = 'rgba(32, 30, 28, .8)'; ctx.fill(); ctx.beginPath(); dot(B, r); ctx.fillStyle = LIVERY[B.c][0]; ctx.fill(); }
        hits.push(B); B.hx = (B.x - V.x0) * V.z; B.hy = (B.y - V.y0) * V.z; B.hr = 0;
      }
      ctx.globalAlpha = 1;
      if (route >= 0) { ctx.beginPath(); for (const B of vis) if (isHot(B)) dot(B, r * 1.4); ctx.fillStyle = AMBER; ctx.fill(); }
    } else {
      const up = LIFT * TALL, busPx = LEN * K * V.z;
      for (const B of vis) {
        if (B.gone) continue;
        const hx = B.ux * LEN / 2, hy = B.uy * LEN / 2;
        C.ax = B.x - hx; C.ay = B.y - hy; C.bx = B.x + hx; C.by = B.y + hy; across(C);
        const wx = C.wx * 1.4, wy = C.wy * 1.4, ax = mix(C.ax, C.bx, B.lo) + up * 0.12, ay = mix(C.ay, C.by, B.lo), bx = mix(C.ax, C.bx, B.hi) + up * 0.12, by = mix(C.ay, C.by, B.hi); ctx.globalAlpha = B.a;
        quad(ax + wx, ay + wy, bx + wx, by + wy, bx - wx, by - wy, ax - wx, ay - wy, SHADE);
      }
      ctx.lineWidth = 1 / s; ctx.strokeStyle = EDGE; ctx.lineJoin = 'round';
      for (const B of vis) {
        const hx = B.ux * LEN / 2, hy = B.uy * LEN / 2;
        C.ax = B.x - hx; C.ay = B.y - hy; C.bx = B.x + hx; C.by = B.y + hy; across(C);
        ctx.globalAlpha = B.a;
        if (!B.gone) car(C, up, busPx > 30, busPx > 16, B);
        else {
          ctx.lineCap = 'round'; ctx.strokeStyle = LIVERY[B.c][0];
          for (const [al, w] of [[0.22, 2.2], [0.6, 0.9]]) { ctx.globalAlpha = al * B.a; ctx.lineWidth = Math.max(WIDE * K * w, 4 * w * px); ctx.beginPath(); ctx.moveTo(C.ax, C.ay - up / 2); ctx.lineTo(C.bx, C.by - up / 2); ctx.stroke(); }
          ctx.lineWidth = 1 / s; ctx.strokeStyle = EDGE;
        }
        if (isHot(B)) { ctx.globalAlpha = 1; ctx.lineWidth = (B === sel ? 2.5 : 1.5) * px; ctx.strokeStyle = AMBER; ctx.beginPath(); ctx.ellipse(B.x, B.y - up / 2, (LEN * K) * 0.75, (LEN * K) * 0.45, 0, 0, 2 * Math.PI); ctx.stroke(); ctx.lineWidth = 1 / s; ctx.strokeStyle = EDGE; }
        hits.push(B); B.hx = (B.x - V.x0) * V.z; B.hy = (B.y - up / 2 - V.y0) * V.z; B.hr = (LEN * K / 2) * V.z;
      }
      ctx.globalAlpha = 1;
    }
    labels(V, mode, city, isHot);
  }
  v.addHandler('update-viewport', () => { if (raf) { draw(); drawn = true; } });

  function hit(x, y, reach) {
    let best = null;
    for (const B of hits) { const gap = Math.hypot(x - B.hx, y - B.hy) - B.hr; if (gap < reach) { reach = gap; best = B; } }
    return best;
  }
  map.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || (!hits.length && !hot)) return;
    hot = !map.matches('.reporting, .memories') && !!hit(e.clientX, e.clientY, CLICK);
    map.classList.toggle('on-bus', hot);
  });
  function upcoming(B) {
    const S = shapes.get(B.n); if (!S || !S.st) return [];
    const out = [];
    for (const [d, stop] of S.st) {
      if (d <= B.d + 5) continue;
      const s = timeAt(B.L, d); if (s < 0) continue;
      out.push([idx.stops[stop], B.start + s]); if (out.length >= 4) break;
    }
    return out;
  }
  function paintCard() {
    const B = sel, t = T(); if (!B || !idx) return;
    const to = idx.shapes[B.n][2] >= 0 ? idx.stops[idx.shapes[B.n][2]] : '', next = upcoming(B), num = idx.routes[B.route];
    const ag = idx.agency?.[num] === 'AJL' ? 'BRTS · ' : 'AMTS · ';
    card.innerHTML = `<div class="bc-h"><b class="bc-n${B.c === 0 ? ' ajl' : ''}">${esc(num)}</b><h2>${ag}${t.card}</h2><button class="icon-btn" type="button" data-x aria-label="${t.close}">${ui.icon('x')}</button></div>
      ${to ? `<p class="bc-to"><span lang="en">${esc(t.heading(to))}</span></p>` : ''}<p class="bc-ran">${esc(t.ran(hhmm(B.start), hhmm(B.start + B.L.dur)))}</p>
      ${next.length ? `<p class="bc-ns">${t.next} · <small>${t.times}</small></p><ol class="bc-stops">${next.map(([nm, at2]) => `<li><span lang="en">${esc(nm)}</span><b>${hhmm(at2)}</b></li>`).join('')}</ol>` : ''}
      <div class="bc-foot"><button class="pillbtn${follow === B ? '' : ' primary'}" type="button" data-f>${follow === B ? t.unfollow : t.follow}</button></div>`;
    card.hidden = false;
  }
  function closeCard() { sel = null; follow = null; card.hidden = true; }
  card.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !sel) return;
    if ('x' in b.dataset) { closeCard(); return void draw(); }
    if ('f' in b.dataset) { if (follow === sel) follow = null; else startFollow(sel); paintCard(); }
  });
  setInterval(() => { if (sel && !card.hidden) paintCard(); }, 20000);
  function startFollow(B, close) {
    if (window.icMetro && window.icMetro.riding) window.icMetro.leave();
    follow = B; was = null; moved = 0;
    const V = view(), least = close || (V.z < SEE ? FOLLOW_ZOOM : 0), z = Math.max(V.z, least * (mobile() ? 2 / 3 : 1));
    const off = Math.hypot(B.x - V.x0 - V.cw / V.z / 2, B.y - V.y0 - V.ch / V.z / 2) * V.z;
    if (z > V.z * 1.01 || calm.matches || off > 1.5 * Math.max(V.cw, V.ch)) { ui.fly(B.x, B.y, z); phase = 'fly'; } else phase = 'lock';
    run();
  }
  function busOf(route, to) {
    const V = view(), cx = V.x0 + V.cw / V.z / 2, cy = V.y0 + V.ch / V.z / 2, tod = clock(Date.now()), P = { seg: -1, x: 0, y: 0 };
    let best = null, least = Infinity;
    for (const B of buses.values()) {
      if (B.route !== route || (to != null && idx.shapes[B.n][2] !== to) || !far[B.n]) continue;
      const s = tod + B.off - B.start, d = runAt(B.L, s); if (d < 0) continue;
      P.seg = -1; at(far[B.n], d, P);
      const gap = Math.hypot(P.x - cx, P.y - cy) + (B.L.dur - s < 120 ? 1e9 : 0);
      if (gap < least) { least = gap; best = B; }
    }
    return best;
  }
  function ride(B) {
    if (mobile()) ui.clear();
    sel = B; need(B.n); place(B, clock(Date.now()), true); startFollow(B, RIDE_ZOOM); paintCard(); draw();
  }
  function track(dt) {
    const B = follow, V = view(), W = AIW(), vp = v.viewport, c = vp.getCenter(true), bx = B.x / W, by = B.y / W, onIt = !!was && phase === 'lock';
    const mx = onIt ? bx - was[0] : 0, my = onIt ? by - was[1] : 0; was = [bx, by];
    const dw = !mobile() && !dockEl.hidden ? 370 : 0, sh = mobile() && !dockEl.hidden ? dockEl.offsetHeight : 0;
    const tx = bx - dw / 2 / (V.z * W), ty = by + sh / 2 / (V.z * W);
    if (phase === 'fly') { if (ui.flying()) return; phase = 'lock'; }
    if (calm.matches) { if (Math.abs(tx - c.x) * W * V.z > V.cw * 0.3 || Math.abs(ty - c.y) * W * V.z > V.ch * 0.3) vp.panTo(new OpenSeadragon.Point(tx, ty), true); return; }
    const f = 1 - Math.exp(-dt / FOLLOW_EASE);
    vp.panTo(new OpenSeadragon.Point(c.x + mx + (tx - c.x - mx) * f, c.y + my + (ty - c.y - my) * f), true);
  }
  v.addHandler('canvas-press', () => { moved = 0; });
  v.addHandler('canvas-drag', e => { if (!follow) return; moved += Math.hypot(e.delta.x, e.delta.y); if (moved > DRAG_ENDS) { follow = null; paintCard(); } else e.preventDefaultAction = true; });
  v.addHandler('canvas-scroll', e => { if (!follow) return; e.preventDefaultAction = true; v.viewport.zoomBy(Math.pow(v.zoomPerScroll, e.scroll)); v.viewport.applyConstraints(); });
  v.addHandler('canvas-pinch', e => { if (!follow) return; moved = 0; e.preventDefaultPanAction = e.preventDefaultZoomAction = true; v.viewport.zoomBy(e.distance / e.lastDistance, null, true); v.viewport.applyConstraints(); });
  v.addHandler('canvas-key', e => { if (follow && /^(Arrow|[wasdWASD0]$)/.test(e.originalEvent.key || '')) { follow = null; paintCard(); } });

  const panelEl = () => dockEl.hidden ? null : document.getElementById('bus-panel');
  let query = '', near = null, nearTxt = null;
  function hint(B, d, x, y) {
    near = B && { B, x, y };
    const p = panelEl() && document.querySelector('#bus-panel .bl-near'); if (!p) return;
    const t = T(), txt = B ? t.near(d < 950 ? `${Math.max(100, Math.round(d / 100) * 100)} ${t.m}` : `${(d / 1000).toFixed(1)} ${t.km}`) : '';
    if (txt === nearTxt) return;
    nearTxt = txt; p.hidden = !B; p.querySelector('span').textContent = txt;
  }
  function showNear() {
    if (!near) return;
    const { B, x, y } = near;
    if (mobile()) ui.clear();
    sel = B; place(B, clock(Date.now()), true); need(B.n); paintCard();
    ui.fly(x, y, view().z);
  }
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  function counts() { const c = new Map(); for (const B of buses.values()) c.set(B.route, (c.get(B.route) || 0) + 1); return c; }
  function ways(route) {
    if (wayMemo.has(route)) return wayMemo.get(route);
    const by = new Map();
    for (const l of R.L) if (l.route === route) {
      const to = idx.shapes[l.n][2]; let w = by.get(to); if (!w) by.set(to, w = { to, c: 0, per: new Map() });
      w.c += l.starts.length; w.per.set(l.n, (w.per.get(l.n) || 0) + l.starts.length);
    }
    const out = [...by.values()].map(w => ({ to: w.to, c: w.c, n: [...w.per].sort((a, b) => b[1] - a[1])[0][0] })).sort((a, b) => b.c - a.c).slice(0, 2);
    wayMemo.set(route, out); return out;
  }
  function rows() {
    const q = norm(query), c = counts(), out = [];
    idx.routes.forEach((num, i) => {
      const [a, b] = idx.ends[i] || ['', ''], byNum = !!q && norm(num).startsWith(q), byEnd = !!q && (norm(a).includes(q) || norm(b).includes(q));
      if (!q || byNum || byEnd) out.push({ i, num, a, b, now: c.get(i) || 0, rank: byNum ? 0 : 1, ajl: idx.agency?.[num] === 'AJL' ? 0 : 1 });
    });
    out.sort((x, y) => x.rank - y.rank || y.now - x.now || x.ajl - y.ajl || x.num.length - y.num.length || x.num.localeCompare(y.num));
    return out.slice(0, LIST_MAX);
  }
  function listHtml() {
    const r = rows(), t = T();
    return r.length ? `<ol class="bl-list">${r.map(x => `<li><button class="bl-r" type="button" data-route="${x.i}"><b class="bl-n${x.ajl === 0 ? ' ajl' : ''}">${esc(x.num)}</b><span class="bl-e" lang="en">${esc(t.from(x.a, x.b))}</span><span class="bl-c">${x.now ? t.now(x.now) : ''}</span></button></li>`).join('')}</ol>` : `<p class="bl-none">${t.none}</p>`;
  }
  function nextHtml(route) {
    const tod = clock(Date.now()), t = T(); let wait = Infinity, to = -1;
    for (const l of R.L) if (l.route === route) for (const s of l.starts) { const w = ((s - tod) % 86400 + 86400) % 86400; if (w < wait) { wait = w; to = idx.shapes[l.n][2]; } }
    return wait < Infinity && to >= 0 ? esc(t.nextBus(hhmm(tod + wait), idx.stops[to])) : t.noneNow;
  }
  function oneHtml(route) {
    const t = T(), [a, b] = idx.ends[route] || ['', ''], c = counts().get(route) || 0, w = ways(route), cur = w[dir] || w[0], rnum = idx.routes[route];
    const S = cur && need(cur.n);
    return `<div class="bl-one"><button class="pillbtn" type="button" data-back>${ui.icon('left')} ${t.back}</button>
      <div class="bl-head"><b class="bl-n${idx.agency?.[rnum] === 'AJL' ? ' ajl' : ''}">${esc(rnum)}</b><b class="bl-e" lang="en">${esc(t.from(a, b))}</b></div>
      <p class="bl-now">${c ? t.onRoad(c) : nextHtml(route)}</p>
      <div class="bl-dirs">${w.map((x, i) => `<button class="pillbtn" type="button" data-dir="${i}" aria-pressed="${x === cur}"><span lang="en">${esc(t.to(idx.stops[x.to] || '…'))}</span></button>`).join('')}</div>
      ${S && S.st ? `<p class="bl-now">${t.stops(S.st.length)}</p><ol class="bl-st">${S.st.map(([, stop], i) => `<li><button type="button" data-st="${i}" lang="en"><i></i>${esc(idx.stops[stop])}</button></li>`).join('')}</ol>` : ''}</div>`;
  }
  function paintPanel(keepFind) {
    const el = panelEl(), t = T(); if (!el || !idx) return;
    const body = el.querySelector('#bus-body'); if (!body) return;
    el.querySelector('.lead').textContent = t.lead(nowCount);
    body.innerHTML = pick != null ? oneHtml(pick) : listHtml();
    if (!keepFind) el.querySelector('.bl-find').hidden = pick != null;
  }
  function openPanel() {
    nearTxt = null; const t = T();
    ui.dock('bus', `<div class="dock-h"><h2>${t.panel}<span>${t.sub}</span></h2><button class="icon-btn" type="button" data-act="close" aria-label="${t.close}">${ui.icon('x')}</button></div>
      <div class="dock-body" id="bus-panel"><p class="lead">${R ? t.lead(nowCount) : t.loading}</p><p class="bl-near" hidden><span></span><button class="pillbtn primary" type="button" data-near>${t.show}</button></p><label class="bl-find">${ui.icon('search')}<input type="search" autocomplete="off" placeholder="${t.find}" aria-label="${t.find}" value="${esc(query)}"></label><div id="bus-body"></div><p class="bl-src">${t.src}</p></div>`);
    paintPanel();
  }
  function choose(route, fly) {
    pick = route; dir = 0; if (sel && sel.route !== route) closeCard();
    const B = fly && route != null && far ? busOf(route, (ways(route)[0] || {}).to) || busOf(route) : null;
    if (B) dir = Math.max(0, ways(route).findIndex(w => w.to === idx.shapes[B.n][2]));
    paintPanel(); draw();
    if (B) return void ride(B);
    if (fly && route != null && far) {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let n = 0; n < idx.shapes.length; n++) if (idx.shapes[n][1] === route) { const S = far[n]; for (let i = 0; i < S.n; i++) { b[0] = Math.min(b[0], S.x[i]); b[1] = Math.min(b[1], S.y[i]); b[2] = Math.max(b[2], S.x[i]); b[3] = Math.max(b[3], S.y[i]); } }
      if (b[0] < Infinity) { const V = view(), z = Math.min((V.cw - (mobile() ? 60 : 370 + 120)) / (b[2] - b[0] || 1), (V.ch - (mobile() ? dockEl.offsetHeight + 70 : 0) - 120) / (b[3] - b[1] || 1)); ui.fly((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, Math.max(Math.min(z, 0.24), 0.015)); }
    }
  }
  dockEl.addEventListener('input', e => { if (!panelEl() || !e.target.matches('.bl-find input')) return; query = e.target.value; paintPanel(true); });
  dockEl.addEventListener('click', e => {
    const el = panelEl(); if (!el || !el.contains(e.target) || !R) return;
    const r = e.target.closest('[data-route]'), d = e.target.closest('[data-dir]'), st = e.target.closest('[data-st]');
    if (e.target.closest('[data-back]')) return void choose(null, false);
    if (e.target.closest('[data-near]')) return void showNear();
    if (r) return void farReady.then(() => choose(+r.dataset.route, true));
    if (d) { dir = +d.dataset.dir; const w = ways(pick)[dir], B = w && busOf(pick, w.to); paintPanel(); return void (B ? ride(B) : draw()); }
    if (st && follow) { follow = null; paintCard(); }
    if (st && pick != null) { const w = ways(pick)[dir] || ways(pick)[0], S = w && shapes.get(w.n); if (S) { stopsAt(S); const i = +st.dataset.st; ui.fly(S.sx[i], S.sy[i], Math.max(view().z, 1.5 * (mobile() ? 2 / 3 : 1))); } }
  });
  new MutationObserver(() => { if (pick != null && !panelEl()) { pick = null; draw(); } }).observe(dockEl, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  setInterval(() => { const el = panelEl(); if (!el || !R) return; if (pick == null && !el.contains(document.activeElement)) paintPanel(true); else el.querySelector('.lead').textContent = T().lead(nowCount); }, 15000);

  const stats = { frames: 0, ms: 0, worst: 0, drawn: 0 };
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const did = drawn; drawn = false;
    if (!follow && now - last < 1000 / (shownMode < 2 ? DOT_FPS : FPS) - 3) return;
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    const t0 = performance.now();
    if (follow) { if (place(follow, clock(Date.now()), true)) track(dt); v.forceRedraw(); }
    else if (!did) draw();
    const ms = performance.now() - t0; stats.frames++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms); stats.drawn = vis.length;
  }
  function clear() { cancelAnimationFrame(raf); raf = 0; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); clearLabels(); painted = false; hits.length = 0; vis.length = 0; cred.hidden = true; }
  function run() {
    const go = !!R && on && showing() && !document.hidden;
    if (tool) tool.hidden = !!R && !showing();
    if (!go) { if (raf) clear(); if (!on) closeCard(); return; }
    if (!raf) { last = 0; raf = requestAnimationFrame(tick); }
  }
  window.addEventListener('pa-lang-change', () => { cred.innerHTML = T().credit; if (panelEl()) openPanel(); if (sel) paintCard(); });
  document.addEventListener('visibilitychange', run);
  const watch = it => it.addHandler('opacity-change', run);
  for (let i = 0; i < v.world.getItemCount(); i++) watch(v.world.getItemAt(i));
  v.world.addHandler('add-item', e => { watch(e.item); run(); });

  window.icBus = {
    toggle: () => {
      if (on && !panelEl()) { openPanel(); return ready; }
      on = !on; if (tool) tool.setAttribute('aria-pressed', on);
      if (on) { openPanel(); ready.then(() => { refresh(Date.now()); paintPanel(); run(); draw(); }).catch(() => { if (tool) tool.hidden = true; }); farReady.then(() => draw()).catch(() => {}); }
      else { pick = null; closeCard(); clear(); if (panelEl()) ui.clear(); }
      return ready;
    },
    click: p => {
      if (!R || !on) return false;
      const B = hit(p.x, p.y, coarse.matches ? TAP : CLICK);
      if (!B) { if (follow) return true; if (sel) { closeCard(); draw(); } return false; }
      sel = B; need(B.n); paintCard(); draw(); return true;
    },
    leave: () => { if (!sel) return false; closeCard(); draw(); return true; },
    choose: route => farReady.then(() => choose(route, true)),
    ready, farReady, stats, get buses() { return buses; }, get running() { return nowCount; },
  };
})();
