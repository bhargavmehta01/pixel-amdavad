// Timestamped aircraft reports and a separate, user-selected simulation.
// Clock, solar lighting, cloud shadows, mist, rain, runway/city night glow run continuously from load;
// 3D aircraft models, beacons & flight cards activate with the Flights tool (T).
(() => {
  const v = window.viewer, ui = window.icUi, SRC = '/api/flights';
  const LIGHTS = '/flights/lights.json?v=1', STREETS = '/flights/streets.json?v=1';
  if (!v) return;

  const K = 1.0;                                     // art pixels to a ground metre (32768x16384 @ 1.0 px/m)
  const LIFT = 1.35;                                 // art pixels per metre of elevation
  const CAM = [-0.612, -0.612, 0.5];                 // SW isometric camera vector
  const SUN = (a => a.map(c => c / Math.hypot(...a)))([-0.55, 0.3, 0.78]);
  const INK = '#2a2622', SHADOW = 'rgba(38, 34, 46, .30)', GLASS = [46, 56, 68];
  const WHITE = [244, 241, 234], WING = [206, 210, 212];
  const LIVERY = {
    IGO: ['IndiGo', '6E', '#1d2b83', { e: '#1d2b83', b: '#1d2b83', s: '#1d2b83' }],
    AIC: ['Air India', 'AI', '#c8102e', { e: '#c8102e', s: '#e3a72f', r: '#5b1f52' }],
    AXB: ['Air India Express', 'IX', '#f26522', { e: '#f26522', s: '#19a6a8', r: '#f26522' }],
    AKJ: ['Akasa Air', 'QP', '#ff6a13', { e: '#ff6a13', s: '#5a2d82' }],
    SEJ: ['SpiceJet', 'SG', '#d71920', { e: '#d71920', b: '#d71920' }],
    UAE: ['Emirates', 'EK', '#c8102e', { s: '#1a7f4b' }],
    QTR: ['Qatar Airways', 'QR', '#5c0632', { w: '#d6d6da', e: '#d6d6da' }],
    SIA: ['Singapore Airlines', 'SQ', '#1d2a5c', { s: '#d7a13a' }],
    FDB: ['flydubai', 'FZ', '#0f4c81', { s: '#f58220', e: '#0f4c81' }],
    ETD: ['Etihad', 'EY', '#a2865a', { w: '#ece4d4', s: '#6b5330' }],
    THA: ['Thai Airways', 'TG', '#5a2a82', { s: '#d9a441' }],
    KAC: ['Kuwait Airways', 'KU', '#0a5ea8', {}],
    THY: ['Turkish Airlines', 'TK', '#c8102e', { b: '#b9bcc2' }],
    BAW: ['British Airways', 'BA', '#273b84', { s: '#c8102e', b: '#273b84' }],
    GFA: ['Gulf Air', 'GF', '#7a2b3a', { s: '#b8975a' }],
    OMA: ['Oman Air', 'WY', '#7f6a3c', {}],
    SVA: ['Saudia', 'SV', '#0f6b4f', { w: '#efe7d6' }],
    BDA: ['Blue Dart', 'BZ', '#13355d', { e: '#13355d', b: '#13355d' }],
    LLR: ['Alliance Air', '9I', '#1a4f8b', { s: '#f26522' }],
    ETH: ['Ethiopian', 'ET', '#1a7f3c', { s: '#d4252a' }],
    ABY: ['Air Arabia', 'G9', '#c8102e', { e: '#c8102e' }],
  };
  const SKY = [[-9, [86, 94, 142]], [-4, [150, 140, 182]], [0, [236, 200, 182]], [4, [255, 240, 226]], [10, [255, 255, 255]]];
  const LAMP = [
    [[255, 236, 190], 5, 0.9], [[255, 244, 214], 3, 0.55], [[70, 255, 130], 4, 0.9], [[255, 70, 60], 4, 0.9],
    [[255, 250, 235], 6, 1], [[255, 255, 255], 6, 1], [[255, 60, 50], 6, 1], [[80, 235, 120], 2.6, 0.5], [[80, 130, 255], 3.2, 0.8],
  ];
  const RED = [255, 60, 50], GREEN = [70, 255, 130], LIGHT = [255, 255, 255], CABIN = [255, 214, 140], STREET = [255, 214, 150];
  const squeeze = h => h < 15 ? h : 15 + 45 * (1 - Math.exp(-(h - 15) / 300));
  const sim = { t: 0, speed: 1, wall: null };
  let ST = null, stAsked = false, ltAsked = false, shown = false;
  let D = null, LT = null, last = 0, NOW = 0;
  let MODE = new URLSearchParams(location.search).get('light') || 'day';
  let WX = null, WXQ = new URLSearchParams(location.search).get('wx') || 'real';
  const AIR = { rain: 0, mist: 0, cloud: 0, storm: 0, dx: 0, dy: 0, at: 0, on: 0 };
  const STILL = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI, wrap = a => ((a % 360) + 540) % 360 - 180;
  // Same ground projection as the illustrated map. Here one metre east is
  // (1,-.5) and one north is (-1,-.5). Heights are independent of map scale.
  const metres=(dx,dy)=>Math.hypot(dx,dy*2)/Math.SQRT2;
  const leg=(a,b)=>metres(b[0]-a[0],b[1]-a[1]);
  const course=(a,b)=>{
    const dx=(b[0]-a[0])/2,dy=b[1]-a[1];
    return (360+deg(Math.atan2(dx-dy,-dx-dy)))%360;
  };
  const mix=(a,b,u)=>a+(b-a)*u;
  function path(points){
    const lengths=[0];
    for(let i=1;i<points.length;i++)lengths.push(lengths.at(-1)+leg(points[i-1],points[i]));
    const length=lengths.at(-1);
    function at(d){
      let i=1;
      while(i<points.length-1&&lengths[i]<d)i++;
      const a=points[i-1],b=points[i],u=(d-lengths[i-1])/(lengths[i]-lengths[i-1]||1);
      return [mix(a[0],b[0],u),mix(a[1],b[1],u)];
    }
    return {at,length,lengths,heading:d=>course(at(d-5),at(d+5))};
  }
  let airport=null, requesting=false, airportError=false;
  async function getAirport(){
    if(airport||requesting)return;
    requesting=true;
    try{
      const res=await fetch('/airport-paths.json',{signal:AbortSignal.timeout(10000)});
      if(!res.ok)throw Error('airport paths');
      const raw=await res.json();
      const paths=raw.paths.map(line=>({line,curve:path(line)}));
      airport={paths,rwy:path(raw.runway),arr:path(raw.taxiIn),stand:path(raw.stand),dep:path(raw.taxiOut)};
      airportError=false;
      if(D)prep(D);
    }catch{airportError=true;}
    requesting=false;
    updatePlay();
  }

  // Only animate a reported taxi if the two fixes match the SAME mapped
  // surface. Gaps, exits onto other ways and inconsistent speeds stay still.
  function surface(a,b,dt){
    if(!airport||leg(a,b)<2)return null;
    let result=null,best=23;
    for(const {line,curve} of airport.paths){
      function nearest(p){
        let at=null,min=12;
        for(let i=1;i<line.length;i++){
          const [x,y]=line[i-1],dx=line[i][0]-x,dy=line[i][1]-y;
          const u=Math.max(0,Math.min(1,((p[0]-x)*dx+4*(p[1]-y)*dy)/(dx*dx+4*dy*dy||1)));
          const offset=metres(p[0]-x-u*dx,p[1]-y-u*dy);
          if(offset<min){min=offset;at=mix(curve.lengths[i-1],curve.lengths[i],u);}
        }
        return at===null?null:{at,min};
      }
      const start=nearest(a);
      if(!start)continue;
      const end=nearest(b);
      if(!end||end.min+start.min>=best)continue;
      const span=Math.abs(end.at-start.at);
      if(span<1||span>95*dt||span>1.6*leg(a,b)+10)continue;
      best=start.min+end.min;
      result=u=>{
        const d=mix(start.at,end.at,u);
        return [...curve.at(d),curve.heading(d)+(end.at<start.at?180:0)];
      };
    }
    return result;
  }
  function prep(file){
    for(const T of file.ac){
      [T.L,T.S,T.kind]=T.sz||[37.6,35.8,"jet"];
      const fx=T.history||[];
      T.legs=fx.map((b,i)=>{
        if(!i)return null;
        const a=fx[i-1],dt=b[0]-a[0];
        if(dt<=0||dt>45||a[7]!==b[7])return null;
        const from=a.slice(1,3),to=b.slice(1,3);
        if(a[7])return surface(from,to,dt);
        if(leg(from,to)/dt>330||Math.abs(b[3]-a[3])/dt>35)return null;
        const hd=a[4]??course(from,to);
        return u=>[mix(a[1],b[1],u),mix(a[2],b[2],u),hd+u*wrap((b[4]??hd)-hd)];
      });
    }
  }
  function where(T,t,o){
    if(T.example)return exampleAt(t,o);
    const age=serverNow()-T.fix,expiry=T.source==='adsb.fi'?70:225;
    if(!Number.isFinite(age)||age< -5||age>=expiry)return false;
    let {x,y,heading:hd,alt,ground,gs,vs,fix}=T;
    // Short playback buffer for our on-demand worker. The first report is
    // shown immediately. No extrapolation beyond the last known position.
    const fx=T.history;
    const target=serverNow()-30;
    if(fx?.length>1 && target<fix && !STILL){
      const i=Math.max(1,fx.findIndex(f=>f[0]>=target)), a=fx[i-1],b=fx[i];
      const segment=T.legs[i];
      const u=Math.max(0,Math.min(1,(target-a[0])/(b[0]-a[0])));
      if(segment){
        [x,y,hd]=segment(u);
        alt=mix(a[3],b[3],u);ground=a[7];fix=mix(a[0],b[0],u);
        gs=a[5]!=null&&b[5]!=null?mix(a[5],b[5],u):a[5];vs=a[6];
      }else [fix,x,y,alt,hd,gs,vs,ground]=a;
    }
    Object.assign(o,{x,y,h:ground?0:Math.max(8,alt),ground,hd:hd??0,roll:0,pitch:0,fix,
      gs:gs??0,vs:vs??0,a:Math.min(1,(expiry-age)/10),live:true});
    return true;
  }

  // The explicitly selected airport demonstration is isolated from receiver
  // data. One continuous turnaround along the centreline of runway 05, D, P,
  // L10, the stand, G, P and B. Motion is timed by distance, including a
  // flare, the landing roll, braking, the reversed pushback and rotation.
  const example={example:true,hex:'demo',type:'A320',L:37.6,S:35.8,kind:'jet',
    label:['Demo','Demo · Airbus A320'],tail:[21,118,111],lv:{s:[247,168,47]},eng:[21,118,111],ph:0};
  let previousSecond=-1,demo=false,clock=0,paused=false,follow=false,pendingZoom=false,previousTick=0;
  function phases(){
    const {rwy,arr,stand,dep}=airport;
    const exit=rwy.lengths[6],entry=rwy.lengths[3];
    const landing=25,roll=2*(exit-225)/(67+8),taxi=landing+roll;
    const gate=taxi+arr.length/8,park=gate+2*stand.length/8;
    const push=park+9,back=push+stand.length/2.5;
    const outbound=back+5,depart=outbound+2*dep.length/15;
    const rotate=depart+2*1450/74,end=rotate+(rwy.length-entry-1450+1750)/74;
    return {exit,entry,landing,roll,taxi,gate,park,push,back,outbound,depart,rotate,end};
  }
  function exampleAt(t,o){
    const {rwy,arr,stand,dep}=airport;
    const k=phases();
    const section=(curve,d,v,h,pitch,phase)=>{
      const [x,y]=curve.at(d);
      let hd=curve.heading(d);
      // Smooth the change in tangent where the taxiway joins the runway.
      if(curve===arr && d<24)hd+=wrap(rwy.heading(k.exit)-hd)*(1-d/24);
      if(curve===dep && dep.length-d<24)hd+=wrap(rwy.heading(k.entry)-hd)*(1-(dep.length-d)/24);
      Object.assign(o,{x,y,h,ground:h===0,hd,roll:0,pitch,
        gs:v/.514444,vs:0,a:Math.min(1,t/2,(k.end-t)/2),live:false,phase});
      return true;
    };
    if(t<k.landing){
      const left=(k.landing-t)*67;
      return section(rwy,225-left,67,left<100?.00026*left*left:.052*(left-50),left<95?4:2,'landing');
    }
    if(t<k.taxi){
      const s=t-k.landing,u=s/k.roll;
      return section(rwy,225+s*(67-29.5*u),67-59*u,0,Math.max(0,4-s),'roll');
    }
    if(t<k.gate)return section(arr,(t-k.taxi)*8,8,0,0,'taxi');
    if(t<k.park){
      const u=(t-k.gate)/(k.park-k.gate);
      return section(stand,stand.length*u*(2-u),8*(1-u),0,0,'taxi');
    }
    if(t<k.push)return section(stand,stand.length,0,0,0,'parked');
    if(t<k.outbound){
      const u=Math.min(1,(t-k.push)/(k.back-k.push));
      return section(stand,stand.length*(1-u*u*(3-2*u)),15*u*(1-u),0,0,'push');
    }
    if(t<k.depart){
      const u=(t-k.outbound)/(k.depart-k.outbound);
      // Ramp up over the first 1/16 of the taxi, slow again at the threshold.
      const f=u<.0625?8*u*u:u>.9375?.9375-8*(1-u)**2:u-.03125;
      return section(dep,dep.length*f/.9375,Math.min(8,128*u,128*(1-u)),0,0,'taxiOut');
    }
    if(t<k.rotate){
      const s=t-k.depart,v=74*s/(k.rotate-k.depart);
      return section(rwy,k.entry+v*s/2,v,0,Math.max(0,(v-68)*1.5),'takeoff');
    }
    const d=(t-k.rotate)*74;
    return section(rwy,k.entry+1450+d,74,d<200?d*d*.00038:.152*(d-100),10,'climb');
  }

  function hex(c) { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  function tube(st, n, cy, cz, col, paint) {
    const rings = st.map(([x, r, dz]) => Array.from({ length: n }, (_, k) => { const a = 2 * Math.PI * (k + 0.5) / n; return [x, cy + r * Math.cos(a), cz + dz + r * 1.04 * Math.sin(a)]; }));
    const out = [];
    for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n, a = 2 * Math.PI * (k + 1) / n;
      out.push({ p: [rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]], c: (paint && paint(i, Math.sin(a), Math.cos(a))) || col });
    }
    out.push({ p: rings[0], c: col }, { p: rings[rings.length - 1], c: col });
    return out;
  }
  function slab(a, b, c, d, t, col) {
    const up = q => [q[0], q[1], q[2] + t / 2], dn = q => [q[0], q[1], q[2] - t / 2];
    return [{ p: [a, b, c, d].map(up), c: col }, { p: [a, b, c, d].map(dn), c: col }, { p: [up(a), up(d), dn(d), dn(a)], c: col },
      { p: [up(b), up(c), dn(c), dn(b)], c: col }, { p: [up(c), up(d), dn(d), dn(c)], c: col }];
  }
  function fin(x0, c0, x1, c1, z0, z1, t, col, y = 0) {
    const s = q => [[q[0], y - t / 2, q[1]], [q[0], y + t / 2, q[1]]], A = s([x0, z0]), B = s([x0 - c0, z0]), C = s([x1 - c1, z1]), E = s([x1, z1]);
    return [{ p: [A[0], B[0], C[0], E[0]], c: col }, { p: [A[1], B[1], C[1], E[1]], c: col }, { p: [A[0], E[0], E[1], A[1]], c: col },
      { p: [B[0], C[0], C[1], B[1]], c: col }, { p: [E[0], C[0], C[1], E[1]], c: col }];
  }
  function box(x0, x1, y0, y1, z0, z1, col) {
    const c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], lo = c.map(([x, y]) => [x, y, z0]), hi = c.map(([x, y]) => [x, y, z1]);
    return [{ p: hi, c: col }, { p: lo, c: col }, ...[0, 1, 2, 3].map(i => ({ p: [lo[i], lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i]], c: col }))];
  }
  function orient(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[1]; } return a < 0 ? p.slice().reverse() : p; }
  function model(T) {
    if (T.model) return T.model;
    const L = T.L, S = T.S, h = L / 2, k = T.kind, prop = k === 'prop', biz = k === 'biz', tee = prop || biz, lv = T.lv;
    const r = L > 60 ? 3.1 : L > 50 ? 2.8 : L > 30 && !biz ? 2.0 : prop ? 1.35 : L > 25 ? 1.3 : 0.95;
    const parts = [];
    const fus = [[h, 0.08, -0.15], [h - 0.5 * r, 0.52, -0.12], [h - 1.4 * r, 0.86, -0.04], [h - 2.7 * r, 1, 0], [-0.2 * L, 1, 0], [-0.36 * L, 0.72, 0.22], [-0.47 * L, 0.3, 0.52], [-h, 0.12, 0.62]]
      .map(([x, f, dz]) => [x, f * r, dz * r]);
    parts.push([0, tube(fus, 10, 0, 0, lv.w || WHITE, (i, up, side) => i === 1 && up > 0.3 && Math.abs(side) < 0.95 ? GLASS : lv.r && i >= 5 ? lv.r : lv.b && i >= 1 && up < -0.5 ? lv.b : null), 0]);
    const wingZ = prop ? 0.95 * r : -0.55 * r, sweep = prop ? 0.02 : biz ? 0.4 : 0.47, cR = prop ? 0.085 * L : 0.17 * L, cT = prop ? 0.06 * L : 0.045 * L;
    const xR = prop ? 0.07 * L : biz ? 0.04 * L : 0.13 * L, half = S / 2, dz = prop ? 0.03 : 0.09, xLE = y => xR - sweep * (y - r);
    const ts = (prop ? 0.21 : biz ? 0.2 : 0.18) * S, tx = -0.37 * L - (tee ? 0.07 * L : 0), tz = tee ? r * 0.9 + 0.15 * L + 0.3 : 0.4 * r, ty = tee ? 0.1 : 0.6 * r;
    const plan = [[[h, 0], [h - 1.4 * r, 0.86 * r], [-0.2 * L, r], [-0.47 * L, 0.3 * r], [-h, 0], [-0.47 * L, -0.3 * r], [-0.2 * L, -r], [h - 1.4 * r, -0.86 * r]]];
    for (const s of [-1, 1]) {
      const wing = [[xR, s * r * 0.8], [xR - cR, s * r * 0.8], [xLE(half) - cT, s * half], [xLE(half), s * half]], tail = [[tx, s * ty], [tx - 0.1 * L, s * ty], [tx - 0.55 * ts - 0.04 * L, s * ts], [tx - 0.5 * ts, s * ts]];
      parts.push([s, slab(...wing.map(([x, y], i) => [x, y, wingZ + (i > 1 ? dz * half : 0)]), prop ? 0.5 : 0.4, WING), 1]);
      parts.push([s, slab(...tail.map(([x, y], i) => [x, y, tz + (i > 1 ? 0.05 * ts : 0)]), 0.25, WING), 3]);
      plan.push(wing, tail);
      if (!prop) { const wh = 0.05 * S + 0.4, xt = xLE(half), zt = wingZ + dz * half; parts.push([s, fin(xt, cT, xt - 0.7 * wh, 0.5 * cT, zt, zt + wh, 0.25, lv.s || T.tail, s * half), 4]); }
      for (const f of k === 'four' ? [0.37, 0.66] : biz ? [] : prop ? [0.3] : [0.34]) {
        const y = f * half, er = prop ? 0.55 : L > 60 ? 1.7 : L > 50 ? 1.5 : 1.05, len = prop ? 0.26 * L : 0.12 * L + 1, xf = xLE(y) + (prop ? 0.17 * L : 0.6 * len);
        const z = wingZ + dz * (y - r) + (prop ? -0.1 : -er - 0.25);
        parts.push([s, tube([[xf, er * 0.92, 0], [xf - 0.15 * len, er, 0], [xf - len, er * 0.68, 0]], 8, s * y, z, T.eng), 5]);
        if (prop) parts.push([s, [{ p: Array.from({ length: 14 }, (_, i) => { const a = 2 * Math.PI * i / 14; return [xf + 0.25, s * y + 1.95 * Math.cos(a), z + 1.95 * Math.sin(a)]; }), c: [214, 218, 224], alpha: 0.35 }], 2]);
      }
      if (biz) {
        const er = 0.55 + 0.012 * L, xf = -0.18 * L;
        parts.push([s, tube([[xf, er * 0.9, 0], [xf - 0.05 * L, er, 0], [xf - 0.17 * L, er * 0.7, 0]], 8, s * (r + er + 0.15), 0.45 * r, T.eng), 5]);
      }
    }
    const fh = (tee ? 0.17 : L > 50 ? 0.15 : 0.16) * L + 0.6, fx0 = -0.28 * L, fx1 = fx0 - 0.62 * fh - (tee ? 0.04 * L : 0), fz = 0.85 * r, cut = lv.s ? 0.62 : 1;
    const fxm = fx0 + (fx1 - fx0) * cut, fcm = (0.17 - 0.085 * cut) * L, fzm = fz + fh * cut;
    parts.push([0, fin(fx0, 0.17 * L, fxm, fcm, fz, fzm, 0.4, T.tail), 2]);
    if (lv.s) parts.push([0, fin(fxm, fcm, fx1, 0.085 * L, fzm, fz + fh, 0.4, lv.s), 2]);
    const lift = prop ? r * 1.1 + 0.4 : biz ? r + 0.7 : r * 1.45 + 0.4;
    const gw = L > 50 ? 1.35 : L > 30 ? 1 : 0.7, gy = prop ? 1.5 * r : 0.1 * S, gxm = -0.04 * L, gxn = h - 0.14 * L, TYRE = [58, 56, 60], LEG = [150, 152, 158];
    const leg = (x, y, w, top) => [...box(x - 0.6 * w, x + 0.6 * w, y - 0.42 * w, y + 0.42 * w, -lift, -lift + 1.15 * w, TYRE), ...box(x - 0.14, x + 0.14, y - 0.14, y + 0.14, -lift + 1.15 * w, top, LEG)];
    const top = prop ? -0.6 * r : wingZ + dz * (gy - r) - 0.2;
    parts.push([0, leg(gxn, 0, 0.7 * gw, -0.75 * r), 6], [-1, leg(gxm, -gy, gw, top), 6], [1, leg(gxm, gy, gw, top), 6]);
    const tz2 = wingZ + dz * half + (prop ? 0 : 0.05 * S + 0.4), tx2 = xLE(half) - cT / 2;
    const lights = { tip: [-1, 1].map(s => [tx2, s * half, tz2]), tail: [-h, 0, 0.62 * r], top: [0.05 * L, 0, 1.08 * r], ldg: [-1, 1].map(s => [xR, s * 0.9 * r, wingZ]), nose: [gxn, 0, -0.9 * r], fin: [(fx0 + fx1) / 2 - 0.06 * L, 0, fz + 0.5 * fh] };
    const win = [-1, 1].map(s => [[h - 2.9 * r, s * r, 0.28 * r], [-0.3 * L, s * r, 0.28 * r]]);
    return (T.model = { parts, plan: plan.map(orient), lift, lights, win, fh });
  }

  // Solar elevation over Ahmedabad (23.073°N, 72.634°E)
  function sunEl(ts) {
    const d = new Date(ts * 1000), n = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
    const B = 2 * Math.PI * (n - 81) / 364, eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
    const H = rad(15 * ((ts % 86400) / 3600 + 72.634 / 15 + eot / 60 - 12)), dec = rad(-23.44 * Math.cos(2 * Math.PI * (n + 10) / 365)), la = rad(23.073);
    return deg(Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H)));
  }
  function light(ts) {
    const el = MODE === 'day' ? 90 : MODE === 'night' ? -90 : sunEl(ts);
    let i = 1; while (i < SKY.length - 1 && el > SKY[i][0]) i++;
    const [e0, c0] = SKY[i - 1], [e1, c1] = SKY[i], f = Math.max(0, Math.min(1, (el - e0) / (e1 - e0)));
    return { n: Math.max(0, Math.min(1, (5 - el) / 11)), tint: c0.map((c, k) => Math.round(c + (c1[k] - c) * f)), on: el < 10 };
  }

  const BYHAND = { clear: ['', 0, 10000], cloud: ['', 4, 10000], overcast: ['', 8, 9000], mist: ['BR', 2, 2500], fog: ['FG', 2, 600], rain: ['RA', 7, 5000], heavy: ['+RA', 8, 2500], storm: ['+TSRA', 8, 3000] };
  function weather(ts) {
    if (!WX || ts-WX.obs.at(-1)[0]>7200) return null;
    let i = WX.i || 0; if (WX.obs[i][0] > ts) i = 0; while (i < WX.obs.length - 1 && WX.obs[i + 1][0] <= ts) i++; WX.i = i;
    const o = WX.obs[i], f = BYHAND[WXQ], code = f ? f[0] : o[7], vis = f ? f[2] : o[6];
    return { t: o[0], temp: o[1], from: o[3], kt: o[4], vis, code, cover: f ? f[1] : o[8], storm: /TS/.test(code) ? 1 : 0,
      rain: /RA|SH/.test(code) ? (code[0] === '+' ? 1 : code[0] === '-' ? 0.4 : 0.7) : /DZ/.test(code) ? 0.25 : 0, mist: /FG/.test(code) ? 1 : Math.max(0, Math.min(1, (5000 - vis) / 4000)) };
  }
  function words(w, night) {
    const c = w.code;
    if (w.storm) return w.rain ? 'Thunderstorm' : 'Thunder';
    if (w.rain) return !/RA|SH/.test(c) ? 'Drizzle' : c[0] === '+' ? 'Heavy rain' : c[0] === '-' ? 'Light rain' : /SH/.test(c) ? 'Showers' : 'Rain';
    for (const [k, t] of [['FG', 'Fog'], ['BR', 'Mist'], ['HZ', 'Haze'], ['FU', 'Smoke'], ['DU', 'Dust'], ['SA', 'Dust']]) if (c.includes(k)) return t;
    return w.cover >= 8 ? 'Overcast' : w.cover >= 6 ? 'Cloudy' : w.cover >= 4 ? 'Partly cloudy' : night ? 'Clear' : 'Sunny';
  }
  const rnd = (a, b) => { let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x7f4a7c15, 0xc2b2ae35); x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; return (x >>> 0) / 4294967296; };
  const CM = 50, CN = 512;
  let CLD = null;
  function clouds(cover) {
    if (!CLD) {
      const val = new Float32Array(CN * CN);
      for (let y = 0; y < CN; y++) for (let x = 0; x < CN; x++) {
        let a = 0, amp = 1;
        for (const p of [12, 24, 48]) {
          const fx = x * p / CN, fy = y * p / CN, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, w = fy - j, su = u * u * (3 - 2 * u), sw = w * w * (3 - 2 * w), at = (i2, j2) => rnd((i2 % p) * 131 + (j2 % p), p);
          a += amp * ((at(i, j) * (1 - su) + at(i + 1, j) * su) * (1 - sw) + (at(i, j + 1) * (1 - su) + at(i + 1, j + 1) * su) * sw); amp *= 0.5;
        }
        val[y * CN + x] = a;
      }
      const c = Object.assign(document.createElement('canvas'), { width: CN, height: CN });
      CLD = { val, sorted: Float32Array.from(val).sort(), c, g: c.getContext('2d'), cover: -9, pat: null };
    }
    if (Math.abs(cover - CLD.cover) > 0.2) {
      const share = cover <= 6 ? cover / 8 * 0.5 : 0.375 + 0.625 * (cover - 6) / 2, cut = CLD.sorted[Math.max(0, Math.min(CN * CN - 1, Math.floor((1 - share) * CN * CN)))];
      const im = CLD.g.createImageData(CN, CN), d = im.data;
      for (let i = 0; i < CN * CN; i++) { d[4 * i] = 216; d[4 * i + 1] = 224; d[4 * i + 2] = 240; d[4 * i + 3] = 255 * Math.max(0, Math.min(1, (CLD.val[i] - cut) / 0.14 + (share >= 1 ? 1 : 0))); }
      CLD.g.putImageData(im, 0, 0); CLD.cover = cover; CLD.pat = null;
    }
    return CLD;
  }
  const flash = t => { const c = Math.floor(t / 11), d = t - c * 11 - 2 - 6 * rnd(c, 9); return d < 0 || d > 0.42 ? 0 : d < 0.1 ? 1 - 4 * d : d < 0.18 ? 0 : 0.7 * (1 - (d - 0.18) / 0.24); };
  function rain(g, cols, rows, u, amt, N, slant) {
    const t = NOW / 1000, n = Math.round(amt * cols * rows / (u * u) / 4200), H = rows + 60 * u, W = Math.abs(slant) * H;
    g.globalCompositeOperation = 'source-over'; g.strokeStyle = 'rgb(216,228,242)'; g.lineWidth = Math.max(1, u); g.lineCap = 'butt'; g.globalAlpha = 0.46 - 0.14 * N; g.beginPath();
    for (let i = 0; i < n; i++) {
      const r = rnd(i, 1), f = rnd(i, 2) * H + t * (620 + 520 * r) * u, y = Math.round(f % H - 40 * u), x = Math.round(rnd(i, 7 + Math.floor(f / H)) * (cols + W) - (slant > 0 ? W : 0) + slant * (y + 40 * u)), len = (8 + 14 * r) * u;
      g.moveTo(x, y); g.lineTo(x + slant * len, y + len);
    }
    g.stroke();
    for (let i = 0; i < n * 0.4; i++) {
      const ph = t / 0.8 + rnd(i, 4), c = Math.floor(ph), f = ph - c, R = (1.5 + 6 * f) * u;
      g.globalAlpha = (0.42 - 0.22 * N) * (1 - f); g.beginPath(); g.ellipse(Math.round(rnd(i, 100 + c) * cols), Math.round(rnd(i, 300 + c) * rows), R, R / 2, 0, 0, 7); g.stroke();
    }
    g.globalAlpha = 1;
  }
  const SUNS = {};
  function suns(ts) {
    const d0 = Math.floor((ts + 19800) / 86400) * 86400 - 19800;
    if (!SUNS[d0]) { let up = 0, down = 0; for (let m = 1; m < 1440; m++) { const a = sunEl(d0 + m * 60 - 60), b = sunEl(d0 + m * 60); if (a < -0.83 && b >= -0.83) up = d0 + m * 60; if (a >= -0.83 && b < -0.83) down = d0 + m * 60; } SUNS[d0] = [up, down]; }
    return SUNS[d0];
  }

  const layer = id => { const c = Object.assign(document.createElement('canvas'), { id }); c.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none'; v.canvas.insertBefore(c, v.overlaysContainer || null); return c; };
  const cv = layer('flights-layer'), ctx = cv.getContext('2d'), nt = layer('flights-night'), nx = nt.getContext('2d'), tp = layer('flights-lamps'), tx = tp.getContext('2d');
  nt.style.mixBlendMode = 'multiply';
  const gl = document.createElement('canvas'), gx = gl.getContext('2d');
  const al = document.createElement('canvas'), ax = al.getContext('2d');
  const AIW = () => 32768;
  function view() {
    const b = v.viewport.getBounds(true), cw = v.container.clientWidth, ch = v.container.clientHeight;
    return { z: cw / (b.width * AIW()), x0: b.x * AIW(), y0: b.y * AIW(), cw, ch };
  }
  const rgb = (c, f) => `rgb(${Math.round(c[0] * f)},${Math.round(c[1] * f)},${Math.round(c[2] * f)})`;
  function frame(T, o, S) {
    const cr = Math.cos(rad(o.roll)), sr = Math.sin(rad(o.roll)), cp = Math.cos(rad(o.pitch)), sp = Math.sin(rad(o.pitch)), ch = Math.cos(rad(o.hd)), sh = Math.sin(rad(o.hd)), up = model(T).lift + squeeze(o.h);
    return ([x, y, z]) => {
      const y1 = y * cr + z * sr, z1 = -y * sr + z * cr, x2 = x * cp - z1 * sp, z2 = x * sp + z1 * cp, e = x2 * sh + y1 * ch, n = x2 * ch - y1 * sh;
      return [(o.x + K * (e - n) - S.ox) * S.s, (o.y - K / 2 * (e + n) - LIFT * (z2 + up) - S.oy) * S.s];
    };
  }
  function windows(g, T, o, S, style) {
    const M = model(T), w = M.win[Math.cos(rad(o.hd)) - Math.sin(rad(o.hd)) < 0 ? 1 : 0].map(frame(T, o, S)), d = Math.max(1, 0.55 * K * S.s);
    g.strokeStyle = style; g.lineWidth = Math.max(S.q, 0.45 * LIFT * S.s); g.lineCap = 'butt'; g.setLineDash(d > 1.5 ? [d, d] : []);
    g.beginPath(); g.moveTo(w[0][0], w[0][1]); g.lineTo(w[1][0], w[1][1]); g.stroke(); g.setLineDash([]);
  }
  function plane(g, T, o, S) {
    const M = model(T), cr = Math.cos(rad(o.roll)), sr = Math.sin(rad(o.roll)), cp = Math.cos(rad(o.pitch)), sp = Math.sin(rad(o.pitch));
    const ch = Math.cos(rad(o.hd)), sh = Math.sin(rad(o.hd)), up = M.lift + squeeze(o.h), pd = [];
    for (const [side, fs, what] of M.parts) {
      if (what === 6 && !o.gear) continue;
      let d = 0; const list = [];
      for (const f of fs) {
        const pts = [], w = []; let fd = 0;
        for (const [x, y, z] of f.p) {
          const y1 = y * cr + z * sr, z1 = -y * sr + z * cr, x2 = x * cp - z1 * sp, z2 = x * sp + z1 * cp, e = x2 * sh + y1 * ch, n = x2 * ch - y1 * sh, u = z2 + up;
          pts.push((o.x + K * (e - n) - S.ox) * S.s, (o.y - K / 2 * (e + n) - LIFT * u - S.oy) * S.s); w.push([e, n, u]); fd += -0.612 * (e + n) + 0.5 * u;
        }
        fd /= f.p.length; d += fd;
        const [a, b, c] = w, U = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], V = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let N = [U[1] * V[2] - U[2] * V[1], U[2] * V[0] - U[0] * V[2], U[0] * V[1] - U[1] * V[0]]; const nl = Math.hypot(...N) || 1;
        if (N[0] * CAM[0] + N[1] * CAM[1] + N[2] * CAM[2] < 0) N = N.map(q => -q);
        const lit = Math.round((0.6 + 0.42 * Math.max(0, (N[0] * SUN[0] + N[1] * SUN[1] + N[2] * SUN[2]) / nl)) * 12) / 12;
        list.push({ pts, fd, fill: rgb(f.c, lit), alpha: f.alpha });
      }
      list.sort((p, q) => p.fd - q.fd);
      pd.push({ d: d / fs.length, side, what, list });
    }
    for (const p of pd) if (p.what === 5) { const w = pd.find(q => q.what === 1 && q.side === p.side); if (w) p.d = Math.min(p.d, w.d - 0.01); }
    pd.sort((p, q) => p.d - q.d);
    const path = pts => { g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); };
    g.lineJoin = 'round'; g.globalAlpha = o.a; g.fillStyle = INK; g.strokeStyle = INK; g.lineWidth = 2 * S.q;
    for (const p of pd) for (const f of p.list) if (!f.alpha) { path(f.pts); g.fill(); g.stroke(); }
    g.lineWidth = 0.6 * S.q;
    for (const p of pd) for (const f of p.list) { path(f.pts); g.globalAlpha = o.a * (f.alpha || 1); g.fillStyle = f.fill; g.fill(); if (!f.alpha) { g.strokeStyle = f.fill; g.stroke(); } }
    if (T.L * K * S.s >= 70 * S.q && T.kind !== 'biz') { g.globalAlpha = o.a * 0.8; windows(g, T, o, S, 'rgb(46,56,68)'); }
    g.globalAlpha = 1;
  }
  function shadow(g, T, o, S) {
    const M = model(T), ch = Math.cos(rad(o.hd)), sh = Math.sin(rad(o.hd));
    g.beginPath();
    for (const p of M.plan) p.forEach(([x, y], i) => {
      const e = x * sh + y * ch, n = x * ch - y * sh, X = (o.x + K * (e - n) - S.ox) * S.s, Y = (o.y - K / 2 * (e + n) - S.oy) * S.s;
      i ? g.lineTo(X, Y) : g.moveTo(X, Y);
    });
    g.globalAlpha = o.a * (1 - Math.min(0.75, o.h / 700)) * (1 - 0.8 * S.n); g.fillStyle = SHADOW; g.fill('nonzero'); g.globalAlpha = 1;
  }
  function dot(g, T, o, S) {
    const x = (o.x - S.ox) * S.s, y = (o.y - squeeze(o.h) * LIFT - S.oy) * S.s, a = rad(o.hd), dx = Math.sin(a) - Math.cos(a), dy = -(Math.sin(a) + Math.cos(a)) / 2;
    g.globalAlpha = o.a; g.fillStyle = '#fbf8f1'; g.strokeStyle = INK; g.lineWidth = 1.5 * S.q;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + dx * 7 * S.q, y + dy * 7 * S.q); g.stroke();
    g.beginPath(); g.arc(x, y, 3 * S.q, 0, 7); g.fill(); g.stroke(); g.globalAlpha = 1;
  }
  const SPR={};
  function glow(g, X, Y, c, R, a) {
    let sp = SPR[c]; if (!sp) {
      sp = SPR[c] = document.createElement('canvas'); sp.width = sp.height = 64;
      const q = sp.getContext('2d'), gr = q.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.14, `rgba(${c},1)`); gr.addColorStop(0.36, `rgba(${c},.34)`); gr.addColorStop(1, `rgba(${c},0)`);
      q.fillStyle = gr; q.fillRect(0, 0, 64, 64);
    }
    g.globalAlpha = Math.max(0, Math.min(1, a)); g.drawImage(sp, X - R, Y - R, 2 * R, 2 * R);
  }
  function lamps(g, T, o, S, N, small) {
    if (!o.live) return;
    const ph = NOW / 1000 + T.ph, moving = o.h >= 8 || o.gs > 0.5, fast = o.h >= 8 || o.gs > 40, p = ph % 1.3;
    const bcn = moving && ph % 1.1 < 0.16, stb = fast && (p < 0.07 || (p > 0.16 && p < 0.23));
    if (small) {
      const X = (o.x - S.ox) * S.s, Y = (o.y - squeeze(o.h) * LIFT - S.oy) * S.s;
      if (N > 0.05) glow(g, X, Y, CABIN, 5 * S.q, 0.8 * N * o.a);
      if (stb) glow(g, X, Y, LIGHT, (4 + 5 * N) * S.q, o.a); else if (bcn && N > 0.05) glow(g, X, Y, RED, 6 * S.q, N * o.a);
      return;
    }
    const M = model(T), F = frame(T, o, S), u = S.q * Math.max(1, Math.min(2.4, T.L * K * S.s / S.q / 90)), at = (q, c, R, a) => { const [X, Y] = F(q); glow(g, X, Y, c, R * u * S.halo, a * o.a); };
    if (N > 0.05) {
      at(M.lights.tip[0], RED, 3.5, N); at(M.lights.tip[1], GREEN, 3.5, N); at(M.lights.tail, LIGHT, 3, 0.8 * N);
      if (T.kind !== 'biz') { g.globalAlpha = N * o.a; windows(g, T, o, S, `rgb(${CABIN})`); }
    }
    if (bcn) at(M.lights.top, RED, 4 + 3 * N, 1);
    if (stb) for (const q of M.lights.tip) at(q, LIGHT, 4 + 5 * N, 1);
    const face = Math.max(0.25, Math.min(1, 0.45 - 0.9 * (Math.sin(rad(o.hd)) + Math.cos(rad(o.hd)))));
    if (o.h >= 8 ? o.h < 3000 : o.gs > 40) for (const q of M.lights.ldg) at(q, LIGHT, 5 + 6 * N, face);
    else if (o.h < 8 && o.gs > 1) at(M.lights.nose, LIGHT, 3.5 + 4 * N, face);
  }
  const O = [];
  function draw() {
    if (!v.world.getItemCount()) return;
    const V = view(), dpr = Math.min(devicePixelRatio || 1, 2), q = dpr, snap = false, s = V.z * q;
    const ox = snap ? Math.floor(V.x0) : V.x0, oy = snap ? Math.floor(V.y0) : V.y0, cols = Math.ceil(V.cw * q) + 1, rows = Math.ceil(V.ch * q) + 1;
    if (cv.width !== cols || cv.height !== rows) for (const c of [cv, gl, al, nt, tp]) { c.width = cols; c.height = rows; c.style.width = cols / q + 'px'; c.style.height = rows / q + 'px'; }
    const shift = `translate(${((ox - V.x0) * V.z).toFixed(3)}px, ${((oy - V.y0) * V.z).toFixed(3)}px)`;
    for (const c of [cv, nt, tp]) { c.style.imageRendering = 'auto'; if (c.style.transform !== shift) c.style.transform = shift; }
    ctx.clearRect(0, 0, cols, rows); gx.clearRect(0, 0, cols, rows); tx.clearRect(0, 0, cols, rows);
    const ts = on && D ? D.t0 + sim.t : serverNow();
    const sky = light(ts), N = sky.n, wx = weather(ts), dw = AIR.on ? Math.max(0, Math.min(0.1, NOW / 1000 - AIR.at)) : 0; AIR.at = NOW / 1000;
    if (wx && MODE === "auto") {
      for (const k of ['rain', 'mist', 'cloud', 'storm']) { const to = k === 'cloud' ? wx.cover : wx[k]; AIR[k] = AIR.on ? AIR[k] + (to - AIR[k]) * Math.min(1, dw * 1.2) : to; }
      if (wx.from != null) AIR.from = wx.from; AIR.on = 1;
      const sp = STILL ? 0 : Math.max(3, wx.kt * 0.514 * 2) * Math.min(sim.speed, 3) * dw, a = rad(AIR.from == null ? 40 : AIR.from); AIR.dx -= Math.sin(a) * sp; AIR.dy -= Math.cos(a) * sp;
    }
    if (MODE !== "auto") Object.assign(AIR,{rain:0,mist:0,cloud:0,storm:0,on:0});
    const bolt = AIR.storm > 0.5 && !STILL ? flash(NOW / 1000) : 0;
    const S = { ox, oy, s, q: snap ? 1 : q, n: N, halo: 1 + 0.8 * AIR.mist + 0.3 * AIR.rain }, m = 1800, xa = V.x0 - m, xb = V.x0 + V.cw / V.z + m, ya = V.y0 - m, yb = V.y0 + V.ch / V.z + 3000;
    let k = 0;
    if (on && (demo||D)) for (const T of demo?[example]:D.ac) {
      const o = O[k] || (O[k] = {}); if (!where(T, demo?clock:sim.t, o) || o.x < xa || o.x > xb || o.y < ya || o.y > yb) continue;
      if (snap) { o.x = Math.round(o.x); o.y = Math.round(o.y); }
      o.T = T; o.gear = o.h < 8 || (o.vs < -0.5 ? o.h < 600 : o.h < 45); k++;
    }
    const seen = O.slice(0, k).sort((a, b) => a.y - b.y), big = o => o.T.L * K * V.z >= 14;
    const hit = HIT = { sx: (ox - V.x0) * V.z, sy: (oy - V.y0) * V.z, planes: [], labels: [] };
    for (const o of seen) {
      const M = model(o.T), up = squeeze(o.h) + (big(o) ? M.lift + M.fh / 2 : 0);
      hit.planes.push({ T: o.T, X: (o.x - ox) * s / q + hit.sx, Y: (o.y - up * LIFT - oy) * s / q + hit.sy, R: Math.max(coarse.matches ? 22 : 14, o.T.L * K * V.z * 0.6) });
    }
    for (const o of seen) if (big(o)) shadow(gx, o.T, o, S);
    for (const o of seen) if (o.h < 8) (big(o) ? plane : dot)(gx, o.T, o, S);
    ctx.drawImage(gl, 0, 0);
    ctx.globalAlpha = 1;
    for (const o of seen) if (o.h >= 8) (big(o) ? plane : dot)(ctx, o.T, o, S);

    const shade = AIR.cloud > 0.4 && N < 0.97, dim = sky.on || shade || AIR.rain > 0.01;
    nt.style.display = dim ? '' : 'none';
    if (dim) {
      const wet = AIR.rain * (1 + 0.35 * AIR.storm), under = sky.tint.map((c, i) => { const d = c * (1 - wet * [0.2, 0.17, 0.11][i]); return d + ([226, 231, 255][i] - d) * 0.6 * bolt; });
      nx.globalCompositeOperation = 'source-over'; nx.fillStyle = rgb(under, 1); nx.fillRect(0, 0, cols, rows);
      if (shade) {
        const C = clouds(AIR.cloud), m = CM * K * s; if (!C.pat) C.pat = nx.createPattern(C.c, 'repeat');
        C.pat.setTransform(new DOMMatrix([m, -m / 2, -m, -m / 2, (K * (AIR.dx - AIR.dy) - ox) * s, (-K / 2 * (AIR.dx + AIR.dy) - oy) * s]));
        nx.globalCompositeOperation = 'multiply'; nx.globalAlpha = (1 - N) * (1 - 0.45 * AIR.mist); nx.imageSmoothingEnabled = true; nx.fillStyle = C.pat; nx.fillRect(0, 0, cols, rows); nx.globalAlpha = 1;
      }
      if (!stAsked && N > 0.01) { stAsked = true; fetch(STREETS).then(r => r.json()).then(streets).catch(() => { stAsked = false; }); }
      if (!ltAsked && N > 0.01) { ltAsked = true; fetch(LIGHTS).then(r => r.json()).then(j => { LT = j; }).catch(() => { ltAsked = false; }); }
      if (ST && N > 0.01) { roads(cols, rows, ox, oy, s, N, sky.tint); nx.globalCompositeOperation = 'lighter'; nx.drawImage(rl, 0, 0); }
      nx.globalCompositeOperation = 'lighter';
      const lit = [];
      for (const o of seen) {
        if (!o.live || !big(o)) continue;
        const T = o.T;
        if (o.h < 8) { lit.push([1, 0, (o.x - ox) * s, (o.y - oy) * s, 0.45 * T.L * K * 1.414 * s]); if (o.gs > 1) lit.push([3, 1, o, o.gs > 40 ? 180 : 80]); }
        else if (o.h < 90) { const a = rad(o.hd), d = 60 + 5 * o.h; lit.push([2, 0, (o.x + K * (Math.sin(a) - Math.cos(a)) * d - ox) * s, (o.y - K / 2 * (Math.sin(a) + Math.cos(a)) * d - oy) * s, (26 + 0.2 * o.h) * K * 1.414 * s]); }
      }
      ax.fillStyle = ax.strokeStyle = `rgb(${sky.tint.map((c, i) => Math.round((255 - c) * N * [0.22, 0.205, 0.17][i]))})`; ax.lineJoin = 'round';
      const round = (X, Y, R) => { if (X + R > 0 && X - R < cols && Y + R > 0 && Y - R < rows) { ax.beginPath(); ax.ellipse(X, Y, R, R / 2, 0, 0, 7); ax.fill(); } };
      for (let i = 0; i < 4 && N > 0.01; i++) {
        ax.clearRect(0, 0, cols, rows);
        if (LT) for (const [x, y, r, lv] of LT.pools) if (i < lv) round((x - ox) * s, (y - oy) * s, r * (1 - 0.72 * i / lv) * K * 1.414 * s);
        for (const [lv, beam, a, b, c] of lit) {
          if (i >= lv) continue;
          if (!beam) { round(a, b, c * (1 - 0.72 * i / lv)); continue; }
          const T = a.T, h = rad(a.hd), ue = Math.sin(h), un = Math.cos(h), G = (e, n) => [(a.x + K * (e - n) - ox) * s, (a.y - K / 2 * (e + n) - oy) * s], l = T.L / 2 + b * (1 - 0.72 * i / lv);
          ax.beginPath(); ax.moveTo(...G(ue * T.L / 2, un * T.L / 2));
          for (const w of [-7, -3.5, 0, 3.5, 7]) { const c2 = Math.cos(rad(w)), d2 = Math.sin(rad(w)); ax.lineTo(...G((ue * c2 + un * d2) * l, (un * c2 - ue * d2) * l)); }
          ax.fill();
        }
        if (LT) for (const [lv, reach, p] of LT.areas) {
          if (i >= lv) continue;
          ax.beginPath(); for (let j = 0; j < p.length; j += 2) ax.lineTo((p[j] - ox) * s, (p[j + 1] - oy) * s); ax.closePath(); ax.fill(); ax.lineWidth = 2 * reach * (1 - i / lv) * K * s; ax.stroke();
        }
        nx.drawImage(al, 0, 0);
      }
    }
    if (AIR.mist > 0.02 || bolt) {
      tx.globalAlpha = Math.min(0.6, 0.34 * AIR.mist * (1 - 0.85 * N) + 0.1 * bolt * (1 - N)); tx.fillStyle = rgb(sky.tint.map((c, i) => c * [236, 233, 228][i] / 255), 1); tx.fillRect(0, 0, cols, rows); tx.globalAlpha = 1;
    }
    tx.globalCompositeOperation = 'lighter';
    if (LT && N > 0.02) {
      const gap = 30 * K * s / S.q, skip = Math.max(1, Math.ceil(4 / gap));
      LT.pts.forEach(([x, y, kd], i) => {
        if (i % skip) return; const X = (x - ox) * s, Y = (y - oy) * s; if (X < -20 || X > cols + 20 || Y < -20 || Y > rows + 20) return;
        const [c, r, a] = LAMP[kd]; glow(tx, X, Y, c, Math.max(2.2 * S.q, Math.min(r * K * s, 11 * S.q)) * S.halo, a * N);
      });
    }
    if (ST && N > 0.02 && 35 * K * s >= 9 * S.q) {
      const xa2 = ox - 200, ya2 = oy - 200, xb2 = ox + cols / s + 200, yb2 = oy + rows / s + 200, r = Math.max(2 * S.q, Math.min(5 * K * s, 9 * S.q)) * S.halo;
      for (const L of ST) {
        if (L.b[2] < xa2 || L.b[0] > xb2 || L.b[3] < ya2 || L.b[1] > yb2) continue;
        for (let j = 0; j < L.lamps.length; j += 2) { const X = (L.lamps[j] - ox) * s, Y = (L.lamps[j + 1] - oy) * s; if (X > -20 && X < cols + 20 && Y > -20 && Y < rows + 20) glow(tx, X, Y, STREET, r, 0.75 * N); }
      }
    }
    if (N > 0.05) for (const o of seen) {
      if (!big(o) || !o.live || (o.h < 8 && o.gs <= 1)) continue;
      const a = o.a; o.a = 1; ax.clearRect(0, 0, cols, rows); plane(ax, o.T, o, S); o.a = a;
      tx.globalCompositeOperation = 'source-over'; tx.globalAlpha = 0.5 * N * a; tx.drawImage(al, 0, 0);
    }
    tx.globalCompositeOperation = 'lighter';
    for (const o of seen) lamps(tx, o.T, o, S, N, !big(o));
    tx.globalCompositeOperation = 'source-over'; tx.globalAlpha = 1;
    if (AIR.rain > 0.02 && !STILL) { const a = rad(AIR.from == null ? 40 : AIR.from), kt = wx ? wx.kt : 0; rain(tx, cols, rows, S.q, AIR.rain, N, Math.max(-0.6, Math.min(0.6, 0.12 + (Math.cos(a) - Math.sin(a)) * kt / 22))); }
    const P0 = selHex && hit.planes.find(P => P.T.hex === selHex);
    if (P0) { tx.strokeStyle = '#e9c46a'; tx.lineWidth = 2 * S.q; tx.beginPath(); tx.arc((P0.X - hit.sx) * q, (P0.Y - hit.sy) * q, P0.R * q, 0, 7); tx.stroke(); }

    const rank = o => (o.T.hex === selHex ? 3 : o.live && (o.h >= 8 || o.gs > 1) ? 2 : 1), boxes = [];
    for (const o of seen.filter(o => o.T.label[0]).sort((a, b) => rank(b) - rank(a))) {
      const T = o.T, len = T.L * K * V.z, u = S.q, sm = len < 120, M = model(T), up = squeeze(o.h) + (big(o) ? M.lift + M.fh + 0.9 * 4 : 0);
      const x = (o.x - ox) * s, y = (o.y - up * LIFT - oy) * s - (sm ? 13 : 15) * u - (big(o)?T.L*.2*s:0), hh = sm ? 9 : 10;
      const txt = (len >= 200 ? T.label[1] : T.label[0]) + (o.h >= 8 && !sm ? '  ' + feet(o.h) : '');
      tx.font = `600 ${(sm ? 11 : 12) * u}px system-ui, sans-serif`; tx.textAlign = 'left'; tx.textBaseline = 'middle';
      const W = tx.measureText(txt).width + (sm ? 20 : 27) * u, x0 = x - W / 2, b = [x0 - 2 * u, y - (hh + 2) * u, x0 + W + 2 * u, y + (hh + 2) * u];
      if (rank(o) < 3 && boxes.some(c => b[0] < c[2] && b[2] > c[0] && b[1] < c[3] && b[3] > c[1])) continue;
      boxes.push(b); hit.labels.push({ T, b: b.map((val, n) => val / q + (n % 2 ? hit.sy : hit.sx)) });
      tx.globalAlpha = o.a * 0.86; tx.fillStyle = 'rgb(32,30,28)'; tx.beginPath(); if (tx.roundRect) tx.roundRect(x0, y - hh * u, W, 2 * hh * u, hh * u); else tx.rect(x0, y - hh * u, W, 2 * hh * u); tx.fill();
      tx.globalAlpha = o.a; tx.fillStyle = rgb(T.tail, 1); tx.beginPath(); tx.arc(x0 + (sm ? 8 : 11) * u, y, (sm ? 3 : 4) * u, 0, 7); tx.fill(); tx.strokeStyle = 'rgba(241,232,210,.7)'; tx.lineWidth = u; tx.stroke();
      tx.fillStyle = '#f1e8d2'; tx.fillText(txt, x0 + (sm ? 14 : 19) * u, y + 0.5 * u); tx.globalAlpha = 1;
    }
    if(on&&D&&D.ac.length&&D.ac.some(t=>serverNow()-t.fix>=(t.source==="adsb.fi"?70:225))){D.ac=D.ac.filter(t=>where(t,sim.t,{}));refreshBoard();}
    if (selHex && NOW - painted > 1000) { painted = NOW; paintNow(); }
    chip(ts, wx);
    if (!shown) { shown = true; for (const c of [nt, tp, air]) c.style.opacity = 1; }
    pace = demo&&!paused ? 33 : (!STILL && (AIR.rain > 0.02 || AIR.storm > 0.5)) ? 0 : (on || shade) && !STILL ? 100 : 1000;
  }
  let pace = 0, drawnAt = -1e9, seenAt = '', nap = 0;
  function tick(now) {
    raf = 0; clearTimeout(nap);
    last = now; NOW = sim.wall == null ? now : sim.wall;
    if(demo){
      if(!paused && previousTick && !ui.flying()){
        clock=Math.min(phases().end,clock+4*Math.min(.1,(now-previousTick)/1000));
        if(clock===phases().end){
          paused=true;controls();
        }
        if(follow){followPlane(pendingZoom);pendingZoom=false;}
        if(Math.floor(clock)!==previousSecond){previousSecond=Math.floor(clock);controls();}
      }
      previousTick=now;
    }
    if (D) sim.t = serverNow() - (D.delay ?? 0) - D.t0;
    const b = v.viewport.getBounds(true), at = `${b.x} ${b.y} ${b.width} ${v.container.clientWidth} ${v.container.clientHeight}`, moved = at !== seenAt;
    if (moved || NOW - drawnAt >= pace) { seenAt = at; drawnAt = NOW; draw(); }
    if(raf)return;
    if (moved || !pace) raf = requestAnimationFrame(tick); else nap = setTimeout(wake, Math.max(16, drawnAt + pace - NOW));
  }
  const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
  for (const e of ['viewport-change', 'animation', 'resize']) v.addHandler(e, wake);

  // Sky & weather chip under brand
  const ICON = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
    low: '<path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 7.5V10M5.3 11.3 7 13M18.7 11.3 17 13"/>',
    cloud: '<path d="M7 18h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.2 11.1 3.5 3.5 0 0 0 7 18z"/>',
    rain: '<path d="M7 14.5h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.2 7.6 3.5 3.5 0 0 0 7 14.5z"/><path d="M8 18v3M12 18v3M16 18v3"/>',
    storm: '<path d="M7 14.5h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.2 7.6 3.5 3.5 0 0 0 7 14.5z"/><path d="m12.5 15.5-2 3h3l-2 3"/>',
    mist: '<path d="M4 8h16M7 12h13M4 16h12"/>',
    wind: '<path d="M12 20V4.5M6.5 10 12 4.5 17.5 10"/>',
  };
  const svg = (k, css, px = 15) => `<svg viewBox="0 0 24 24" width="${px}" height="${px}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none;${css || ''}">${ICON[k]}</svg>`;
  const PILL = 'display:flex;align-items:center;gap:6px;min-height:26px;box-sizing:border-box;border-radius:13px;font:500 12px/1.5 var(--f-text, system-ui, sans-serif);color:var(--cream-2);font-variant-numeric:tabular-nums;';
  const air = document.createElement('div'), more = document.createElement('div');
  air.className = 'chip weather'; more.className = 'chip forecast';
  air.style.cssText = PILL + 'padding:0 11px 0 8px;white-space:nowrap;cursor:pointer';
  more.style.cssText = PILL + 'padding:4px 11px;max-width:min(440px, calc(100vw - 22px));display:none';
  air.setAttribute('role', 'button'); air.tabIndex = 0; air.setAttribute('aria-expanded', 'false');
  const unfold = () => { const open = more.style.display === 'none'; more.style.display = open ? 'flex' : 'none'; air.setAttribute('aria-expanded', String(open)); };
  air.addEventListener('click', unfold); air.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); unfold(); } });
  (host => { if (!host) { host = document.body; air.style.cssText += ';position:fixed;left:14px;top:14px;z-index:30'; more.style.cssText += ';position:fixed;left:14px;top:48px;z-index:30'; } host.append(air, more); })(document.querySelector('.brand'));
  const credit = document.querySelector('.credit'), brand = document.querySelector('.brand'), narrow = matchMedia('(max-width: 720px)');
  const settle = () => { if (credit && brand) credit.style.top = narrow.matches ? Math.round(brand.getBoundingClientRect().bottom + 8) + 'px' : ''; };
  if (brand && window.ResizeObserver) new ResizeObserver(settle).observe(brand); narrow.addEventListener('change', settle); addEventListener('resize', () => { air.key = null; });

  const isGu = () => document.documentElement.lang === 'gu';
  const ist = t => new Date((t + 19800) * 1000);
  const GW = {
    Thunderstorm: 'વાવાઝોડા સાથે વરસાદ', Thunder: 'વીજળી', Drizzle: 'ઝરમર', 'Heavy rain': 'ભારે વરસાદ', 'Light rain': 'હળવો વરસાદ',
    Showers: 'ઝાપટાં', Rain: 'વરસાદ', Fog: 'ગાઢ ધુમ્મસ', Mist: 'ધુમ્મસ', Haze: 'ઝાંખું વાતાવરણ', Smoke: 'ધુમાડો', Dust: 'ધૂળિયું',
    Overcast: 'વાદળછાયું', Cloudy: 'વાદળો', 'Partly cloudy': 'આંશિક વાદળો', Clear: 'સ્વચ્છ આકાશ', Sunny: 'તડકો',
  };
  const sayObj = () => isGu()
    ? { city: 'અમદાવાદ', calm: 'શાંત પવન', light: 'હળવો પવન', kmh: 'કિમી/કલાક', up: 'સૂર્યોદય', down: 'સૂર્યાસ્ત', vis: 'દૃશ્યતા', far: '૧૦ કિમી કે વધુ', km: 'કિમી', hand: 'પસંદ કરેલ હવામાન', rep: 'એરપોર્ટ VAAH અહેવાલ ', dirs: ['ઉત્તર', 'ઈશાન', 'પૂર્વ', 'અગ્નિ', 'દક્ષિણ', 'નૈઋત્ય', 'પશ્ચિમ', 'વાયવ્ય'], title: 'અમદાવાદ સમય અને SVPI એરપોર્ટનું હવામાન. તીર પવનની દિશા દર્શાવે છે.' }
    : { city: 'Amdavad', calm: 'Calm', light: 'Light wind', kmh: 'km/h', up: 'Sunrise', down: 'Sunset', vis: 'Visibility', far: '10 km or more', km: 'km', hand: 'Weather set by hand', rep: 'SVPI VAAH METAR ', dirs: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], title: 'Ahmedabad time and SVPI Airport METAR. The arrow shows wind across the map.' };
  const fmt = t => {
    if (!isGu()) return new Date(t * 1000).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
    const d = ist(t), h = d.getUTCHours();
    return `${h < 4 ? 'રાત્રિ' : h < 6 ? 'વહેલી સવાર' : h < 12 ? 'સવાર' : h < 16 ? 'બપોર' : h < 19 ? 'સાંજ' : 'રાત્રિ'} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  };
  function chip(ts, w) {
    const gu = isGu(), SAY = sayObj();
    air.title = SAY.title;
    const key = (gu ? 'G' : 'E') + Math.floor(ts / 60) + (w ? '|' + w.t + w.code + w.cover : '') + WXQ + MODE;
    if (key === air.key) return;
    air.key = key;
    const el = sunEl(ts), night = MODE === 'night' || (MODE === 'auto' && el < -4), [up, down] = suns(ts);
    const dot = '<i style="font-style:normal;color:var(--cream-3)">·</i>', B = t => `<b style="color:var(--cream);font-weight:700">${t}</b>`;
    const sign = w && w.storm ? 'storm' : w && w.rain ? 'rain' : w && w.mist >= 0.5 ? 'mist' : Math.abs(el + 0.83) < 5 && MODE === 'auto' ? 'low' : night ? 'moon' : w && w.cover >= 6 ? 'cloud' : 'sun';
    let h = svg(sign, 'color:var(--gold)') + B(fmt(ts)) + `<span data-d>${SAY.city}</span>`;
    let say = gu ? `અમદાવાદમાં ${fmt(ts)}` : `${fmt(ts)} in Amdavad`;
    if (w) {
      const km = Math.round(w.kt * 1.852), a = w.from == null ? null : rad(w.from), from = a == null ? '' : SAY.dirs[Math.round(w.from / 45) % 8], wd = words(w, night), said = gu ? (GW[wd] || wd) : wd;
      const turn = a == null ? 0 : deg(Math.atan2(Math.cos(a) - Math.sin(a), -(Math.sin(a) + Math.cos(a)) / 2));
      h += dot + `<span>${B(Math.round(w.temp) + '°')} ${said}</span>` + dot + (km < 2 ? `<span>${SAY.calm}</span>` : (a == null ? '' : svg('wind', `transform:rotate(${turn.toFixed(0)}deg)`, 13)) + `<span><span data-d>${a == null ? SAY.light : from} </span>${km} ${SAY.kmh}</span>`);
      say += `, ${Math.round(w.temp)}°, ${said}`;
    }
    air.innerHTML = h; air.setAttribute('aria-label', say);
    for (const e of air.querySelectorAll('[data-d]')) if (air.getBoundingClientRect().right > innerWidth - 11) e.style.display = 'none';
    const d = ist(ts), day = gu ? `${['રવિ', 'સોમ', 'મંગળ', 'બુધ', 'ગુરુ', 'શુક્ર', 'શનિ'][d.getUTCDay()]}, ${d.getUTCDate()} ${['જાન્યુ', 'ફેબ્રુ', 'માર્ચ', 'એપ્રિલ', 'મે', 'જૂન', 'જુલાઈ', 'ઑગસ્ટ', 'સપ્ટે', 'ઑક્ટો', 'નવે', 'ડિસે'][d.getUTCMonth()]}`
      : new Date(ts * 1000).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
    more.textContent = [day, ts < up ? SAY.up + ' ' + fmt(up) : ts < down ? SAY.down + ' ' + fmt(down) : SAY.up + ' ' + fmt(suns(ts + 86400)[0]), w && SAY.vis + ' ' + (w.vis >= 10000 ? SAY.far : +(w.vis / 1000).toFixed(1) + ' ' + SAY.km),
      w && (WXQ !== 'real' ? SAY.hand : SAY.rep + fmt(w.t))].filter(Boolean).join('  ·  ');
  }

  let HIT = null, selHex = null, painted = 0, lastFound = 0;
  const coarse = matchMedia('(pointer: coarse)'), P3 = {};
  const TYPES = {
    A319: 'Airbus A319', A320: 'Airbus A320', A20N: 'Airbus A320neo', A321: 'Airbus A321', A21N: 'Airbus A321neo', A332: 'Airbus A330-200',
    A333: 'Airbus A330-300', A359: 'Airbus A350-900', B737: 'Boeing 737-700', B738: 'Boeing 737-800', B38M: 'Boeing 737 MAX 8',
    B772: 'Boeing 777-200', B77W: 'Boeing 777-300ER', B788: 'Boeing 787-8', B789: 'Boeing 787-9', AT76: 'ATR 72-600', DH8D: 'Dash 8 Q400', CL60: 'Challenger 600', GLF5: 'Gulfstream V',
  };
  const cardSay = () => isGu()
    ? { card: 'ફ્લાઇટ', close: 'બંધ કરો', climb: 'ઊંચે ચઢે છે', descend: 'નીચે ઊતરે છે', level: 'સ્થિર ઊંચાઈએ', takeoff: 'ટેકઓફ થઈ રહ્યું છે', landing: 'લેન્ડિંગ થઈ રહ્યું છે', taxi: 'ટેક્સીંગ', landed: 'લેન્ડ થયું', departing: 'રવાના થશે', waiting: 'પ્રતીક્ષામાં', stopped: 'અટકેલું', parked: 'ગેટ પર પાર્ક', ft: 'ફૂટ', kmh: 'કિમી/કલાક', ago: m => `${m} મિનિટ પહેલાની સ્થિતિ (VAAH)` }
    : { card: 'Flight', close: 'Close', climb: 'Climbing', descend: 'Descending', level: 'Cruising', takeoff: 'Taking off', landing: 'Landing', taxi: 'Taxiing', landed: 'Landed', departing: 'Departing', waiting: 'waiting', stopped: 'Stopped', parked: 'Parked at gate', ft: 'ft', kmh: 'km/h', ago: () => 'VAAH Live OpenSky & SVPI Ops' };
  const feet = h => (Math.round(h * 3.281 / 100) * 100).toLocaleString('en-US') + ' ' + cardSay().ft;
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: `
    #flight-card { position: fixed; z-index: 34; top: auto; left: var(--gap, 14px); bottom: var(--gap, 14px); width: 296px; padding: 12px 14px 14px; border-radius: 16px; }
    body.strip-open #flight-card { bottom: calc(var(--gap, 14px) + 160px); } body.dock-open #flight-card { left: calc(var(--gap, 14px) + 382px); }
    .fc-h { display: flex; align-items: center; gap: 10px; } .fc-h h2 { flex: 1; margin: 0; font: 700 15px/1.25 var(--f-text); } .fc-h .icon-btn { flex: none; }
    .fc-n { flex: none; height: 28px; padding: 0 9px 0 8px; display: flex; align-items: center; gap: 7px; border-radius: 8px; background: var(--ink); color: var(--gold);
      font: 700 14px/1 var(--f-text); font-variant-numeric: tabular-nums; outline: 1px solid var(--line); white-space: nowrap; }
    .fc-n i { width: 9px; height: 9px; border-radius: 50%; outline: 1px solid rgba(241,232,210,.7); }
    .fc-route { margin: 9px 0 0; font-size: 14px; line-height: 1.35; color: var(--cream); } .fc-route i { font-style: normal; font-size: 12px; color: var(--cream-2); }
    .fc-now { margin: 4px 0 0; font-size: 13.5px; color: var(--cream); font-variant-numeric: tabular-nums; }
    .fc-ac { margin: 3px 0 0; font-size: 12.5px; color: var(--cream-2); }
    .fc-note { margin: 10px 0 0; font-size: 12px; color: var(--cream-3); }
    @media (max-width: 720px) { #flight-card { right: var(--gap, 14px); width: auto; bottom: calc(58px + env(safe-area-inset-bottom) + var(--gap, 14px)); }
      body.strip-open #flight-card { bottom: calc(57px + env(safe-area-inset-bottom) + 140px); } body.dock-open #flight-card { left: var(--gap, 14px); visibility: hidden; } }` }));
  document.body.insertAdjacentHTML('beforeend', `<aside id="flight-card" class="chip" aria-label="Flight" aria-live="polite" hidden></aside>`);
  const card = document.getElementById('flight-card');
  card.addEventListener('click', e => { if (e.target.closest('[data-x]')) closeCard(); });
  function current() {
    if (!D || !selHex) return null;
    let got = null;
    for (const T of D.ac) if (T.hex === selHex && where(T, sim.t, P3) && (!got || P3.live)) { got = { T, o: { ...P3 } }; if (P3.live) break; }
    return got;
  }
  function choose(T) {
    if (window.icBus) window.icBus.leave();
    const SAYC = cardSay();
    selHex = T.hex; lastFound = NOW;
    const A = LIVERY[(T.cs || '').slice(0, 3)], R = T.route, c = current(), high = c && c.o.h > 6000;
    const route = R && (R[0] || R[2]) ? `<p class="fc-route"><span lang="en">${esc(R[1])}</span> <i>${esc(R[0])}</i> → <span lang="en">${esc(R[3])}</span> <i>${esc(R[2])}</i></p>` : '';
    const plane = [TYPES[T.type] || T.type, T.r].filter(Boolean).map(esc).join(' · ');
    card.innerHTML = `<div class="fc-h"><b class="fc-n"><i style="background:${rgb(T.tail, 1)}"></i>${esc(T.label[0] || T.cs)}</b><h2>${esc(A ? A[0] : SAYC.card)}</h2>
      <button class="icon-btn" type="button" data-x aria-label="${SAYC.close}">${ui && ui.icon ? ui.icon('x') : '×'}</button></div>${route}
      <p class="fc-now"></p>${plane ? `<p class="fc-ac" lang="en">${plane}</p>` : ''}
      <p class="fc-note">${fmt(T.fix)} IST · ${esc(T.source||D.source)}</p>`;
    card.hidden = false; painted = 0; paintNow();
  }
  function paintNow() {
    const c = current(), SAYC = cardSay();
    if (!c) { if (NOW - lastFound > 8000) closeCard(); return; }
    lastFound = NOW;
    const T=c.T;
    const say=[status(c.o)];
    if(!c.o.ground)say.push(feet(c.o.h));
    if(T.gs!=null)say.push(Math.round(c.o.gs*1.852)+' '+SAYC.kmh);
    card.querySelector('.fc-note').textContent=fmt(c.o.fix)+' IST · '+(T.source||D.source);
    const p = card.querySelector('.fc-now'); if (p) p.textContent = say.join(' · ');
  }
  function closeCard() { selHex = null; card.hidden = true; }
  function way(T) { const R = T.route; return T.way || (R && R[0] === 'AMD' ? 'dep' : R && R[2] === 'AMD' ? 'arr' : ''); }

  const rl = document.createElement('canvas'), rx = rl.getContext('2d'), bl = document.createElement('canvas'), bx = bl.getContext('2d');
  let rlKey = '';
  function streets(j) {
    ST = j.lines.map(([lv, reach, p]) => {
      const b = [Infinity, Infinity, -Infinity, -Infinity], lamps = [], step = 35 * K * 1.12;
      for (let i = 0; i < p.length; i += 2) { b[0] = Math.min(b[0], p[i]); b[1] = Math.min(b[1], p[i + 1]); b[2] = Math.max(b[2], p[i]); b[3] = Math.max(b[3], p[i + 1]); }
      if (lv > 1) for (let i = 2, need = step / 2; i < p.length; i += 2) {
        const dx = p[i] - p[i - 2], dy = p[i + 1] - p[i - 1], d = Math.hypot(dx, dy);
        for (; need <= d; need += step) lamps.push(p[i - 2] + dx * need / d, p[i - 1] + dy * need / d);
        need -= d;
      }
      const m = reach * K * 1.5; b[0] -= m; b[1] -= m; b[2] += m; b[3] += m;
      return { lv, reach, p, b, lamps };
    });
    rlKey = '';
  }
  function roads(cols, rows, ox, oy, s, N, tint) {
    const key = [cols, rows, ox, oy, s.toFixed(5), Math.round(N * 40)].join();
    if (key === rlKey) return; rlKey = key;
    for (const c of [rl, bl]) if (c.width !== cols || c.height !== rows) { c.width = cols; c.height = rows; }
    rx.clearRect(0, 0, cols, rows); rx.globalCompositeOperation = 'lighter';
    const xa = ox, ya = oy, xb = ox + cols / s, yb = oy + rows / s;
    bx.strokeStyle = `rgb(${tint.map((c, i) => Math.round((255 - c) * N * [0.24, 0.2, 0.12][i]))})`; bx.lineJoin = bx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      bx.clearRect(0, 0, cols, rows);
      for (const L of ST) {
        if (i >= L.lv || L.b[2] < xa || L.b[0] > xb || L.b[3] < ya || L.b[1] > yb) continue;
        const p = L.p; bx.beginPath(); bx.moveTo((p[0] - ox) * s, (p[1] - oy) * s);
        for (let k = 2; k < p.length; k += 2) bx.lineTo((p[k] - ox) * s, (p[k + 1] - oy) * s);
        bx.lineWidth = Math.max(1, 2 * L.reach * (1 - 0.6 * i / L.lv) * K * s); bx.stroke();
      }
      rx.drawImage(bl, 0, 0);
    }
  }

  let on = false, raf = 0, timer = 0, off = 0, asks = 0;
  const SKY_S = 600;
  const serverNow = () => Date.now() / 1000 + off;
  function dress(file) {
    for (const T of file.ac) {
      const cs = T.cs = /^[A-Z0-9]{2,8}$/.test(T.cs || '') ? T.cs : '';
      const A = LIVERY[cs.slice(0, 3)], num = cs.slice(3).replace(/^0+/, ''), p = A ? A[3] : {};
      T.tail = hex(A ? A[2] : '#7a808a'); T.lv = Object.fromEntries(Object.entries(p).map(([k2, c]) => [k2, hex(c)])); T.eng = T.lv.e || T.lv.w || WHITE;
      const short = A && /^\d+[A-Z]?$/.test(num) ? A[1] + ' ' + num : cs || T.r || '';
      T.label = [short, (A ? A[0] + ' ' : '') + short + (T.type ? ' · ' + T.type : '')];
      T.ph = parseInt((T.hex || '0').slice(-3), 16) % 130 / 100;
    }
  }
  const dock=document.querySelector('.dock');
  const loc=(en,gu)=>isGu()?gu:en;
  const airportURL="https://svpia-ahmedabad.adaniairports.com/en/flight-status";
  function status(T) {
    if(T.ground)return T.gs>1?loc("Moving on ground","જમીન પર ગતિમાં"):loc("On ground","જમીન પર");
    if(T.vs>1.5)return loc("Climbing","ઊંચે જઈ રહ્યું છે");
    if(T.vs< -1.5)return loc("Descending","નીચે આવી રહ્યું છે");
    return loc("Airborne","હવામાં");
  }
  function refreshBoard(){
    const board=document.getElementById('air-board');
    if(!board||!on||demo)return;
    const list=D?.ac.filter(T=>where(T,sim.t,{}))||[];
    const label=!D||D.refreshing?loc("Checking receivers…","અહેવાલો શોધી રહ્યા છીએ…"):
      D.unavailable?loc("Receivers unavailable","અહેવાલો ઉપલબ્ધ નથી"):
      !list.length?loc("No aircraft positions received","વિમાનનાં સ્થાન મળ્યાં નથી"):
      loc("Reported positions","નોંધાયેલાં સ્થાનો")+" · "+list.length;
    const stamp=D&&!D.refreshing&&!D.unavailable?'<time>'+fmt(D.built)+'</time>':'';
    const next=D&&!D.unavailable&&!D.refreshing&&D.every&&!list.length
      ?'<p>'+loc("Next check around ","આગામી તપાસ આશરે ")+fmt(D.built+D.every+1)+' IST</p>':'';
    const credit=dock.querySelector('[data-fi-credit]');
    if(credit)credit.hidden=!(D?.source==='adsb.fi'||list.some(t=>t.source==='adsb.fi'));
    board.innerHTML='<p class="transit-note"><span>'+label+'</span>'+stamp+'</p>'+next+list.map(T=>
      '<button class="transit-row" data-plane="'+esc(T.hex)+'"><b>'+esc(T.label[0])+'</b><span>'+status(T)+'</span><small>'+fmt(T.fix)+'</small></button>').join('');
  }
  function updatePlay(){
    const btn=dock.querySelector('[data-air-play]');
    if(!btn)return;
    btn.disabled=!airport&&!airportError;
    btn.textContent=airportError?loc("Retry airport map","ફરી પ્રયાસ કરો"):
      !airport?loc("Loading runway…","રનવે લોડ થાય છે…"):
      loc("▶  Play airport simulation","▶  એરપોર્ટ સિમ્યુલેશન જુઓ");
  }
  function phaseName(id){
    const names={
      landing:["Final approach","ઉતરાણની તૈયારી"],roll:["Landing roll","ઉતરાણ"],
      taxi:["Taxi to stand","સ્ટેન્ડ તરફ"],parked:["At the stand","સ્ટેન્ડ પર"],
      push:["Pushback","પાછળ ખસે છે"],taxiOut:["Taxi to runway","રનવે તરફ"],
      takeoff:["Takeoff roll","ટેકઓફ"],climb:["Climb","ચઢાણ"]
    };
    return loc(...names[id]);
  }
  function controls(){
    if(!demo)return;
    const box=dock.querySelector('#demo-phase');
    if(!box)return;
    const o={};exampleAt(clock,o);
    const stage=phaseName(o.phase);
    if(box.textContent!==stage)box.textContent=stage;
    const button=dock.querySelector('[data-air-pause]');
    button.textContent=clock>=phases().end?loc('↻ Replay','↻ ફરી જુઓ'):paused?loc("▶ Play","▶ જુઓ"):loc("Ⅱ Pause","Ⅱ રોકો");
    dock.querySelector('[data-air-follow]').setAttribute('aria-pressed',String(follow));
    dock.querySelectorAll('[data-stage]').forEach(el=>{
      const active=({roll:'landing',taxiOut:'push',climb:'takeoff',parked:'taxi'})[o.phase]||o.phase;
      el.setAttribute('aria-pressed',String(el.dataset.stage===active));
    });
  }
  function airportPanel(){
    const close='<button type="button" class="icon-btn" data-act="close" aria-label="'+loc("Close","બંધ કરો")+'">'+ui.icon("x")+'</button></div>';
    const title='<div class="dock-h"><h2>'+loc("Ahmedabad airport","અમદાવાદ એરપોર્ટ")+'<span>AMD · ';
    if(demo){
      example.label=[loc('Simulation','સિમ્યુલેશન'),loc('Simulation · A320','સિમ્યુલેશન · A320')];
      ui.dock('airport',title+loc("Simulation · Runway 05","સિમ્યુલેશન · રનવે ૦૫")+'</span></h2>'+close+
        '<div class="dock-body transit-panel"><div class="transit-tabs">'+
        ['landing','taxi','push','takeoff'].map((id,i)=>'<button data-stage="'+id+'">'+loc(['Land','Taxi','Push','Fly'][i],['ઉતરો','ટેક્સી','પુશ','ઊડો'][i])+'</button>').join('')+
        '</div><p class="transit-note"><b id="demo-phase"></b><span>A320 · 4×</span></p>'+
        '<div class="transit-tabs"><button data-air-pause></button><button data-air-follow>'+loc('Follow','સાથે ચાલો')+'</button></div>'+
        '<p style="margin-top:10px">'+loc("An illustrated flight on the mapped runway and taxiways. No live traffic is shown.","નકશાના રનવે અને ટેક્સીવે પર ઉદાહરણરૂપ ઉડાન. જીવંત ટ્રાફિક દેખાતો નથી.")+'</p>'+
        '<button class="transit-back" data-air-return>'+loc("‹ Back to aircraft reports","‹ વિમાનોના અહેવાલ પર પાછા જાઓ")+'</button></div>');
      controls();return;
    }
    ui.dock('airport',title+loc("Aircraft reports","વિમાનોના અહેવાલ")+'</span></h2>'+close+
      '<div class="dock-body transit-panel"><div class="flight-links">'+
      '<a class="transit-link" target="_blank" rel="noopener" href="'+airportURL+'?flightType=A">'+loc("Arrivals ↗","આગમન ↗")+'</a>'+
      '<a class="transit-link" target="_blank" rel="noopener" href="'+airportURL+'?flightType=D">'+loc("Departures ↗","પ્રસ્થાન ↗")+'</a></div>'+
      '<div id="air-board" aria-live="polite"></div>'+
      '<button class="transit-link" style="width:100%;border:none;cursor:pointer;background:#a1e5ca;font-family:inherit" data-air-play></button>'+
      '<p>'+loc("Receivers can miss aircraft, especially on the ground. Movement uses observations with a 30-second delay. Isolated reports stay still. Check the airport boards for flight status.","જમીન પરનાં બધાં વિમાનોની માહિતી મળતી નથી. અહેવાલો વચ્ચેની ગતિ ૩૦ સેકન્ડ મોડી દેખાય છે. એક જ અહેવાલ હોય તો વિમાન સ્થિર રહે છે. ફ્લાઇટની સ્થિતિ માટે એરપોર્ટની યાદી જુઓ.")+'</p>'+
      '<small>IST · <span data-fi-credit hidden><a target="_blank" rel="noopener" href="https://adsb.fi/">adsb.fi</a> · </span><a target="_blank" rel="noopener" href="https://www.adsb.lol/">adsb.lol</a> (ODbL)</small></div>');
    updatePlay();refreshBoard();
  }
  function airportView(){
    const [x,y]=paApp.ll2px(72.6344,23.0772);
    ui.fly(x,y,Math.min(innerWidth/2450,innerHeight/(innerWidth<760?6800:4250)));
  }
  function followPlane(zoom=false){
    const o={};
    exampleAt(clock,o);
    const pt=paApp.toVp(o.x,o.y-squeeze(o.h)*LIFT);
    const w=v.container.clientWidth,h=v.container.clientHeight;
    const r=dock.getBoundingClientRect(),small=w<=760;
    const cx=small?w/2:(w+r.right)/2,cy=small?(r.top+100)/2:h/2;
    if(zoom){
      v.viewport.zoomTo(Math.max(1.5,Math.min(2.35,w/360))*32768/w,null,true);
    }
    const scale=w*v.viewport.getZoom(true);
    pt.x-=(cx-w/2)/scale;pt.y-=(cy-h/2)/scale;
    v.viewport.panTo(pt,true);
  }
  function startStage(id){
    const k=phases();
    clock=({landing:k.landing-6,taxi:k.taxi+2,push:k.push,takeoff:k.depart+18})[id];
    previousTick=0;paused=false;follow=true;
    pendingZoom=ui.flying();controls();followPlane(true);pace=0;wake();
  }
  function stopFollowing(){
    if(demo&&follow){follow=false;controls();}
  }
  for(const e of ['canvas-drag','canvas-scroll','canvas-pinch'])v.addHandler(e,stopFollowing);
  dock.addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if(!btn||!on)return;
    if(btn.hasAttribute('data-air-play')){
      if(!airport){getAirport();return;}
      clearTimeout(timer);closeCard();demo=true;airportPanel();startStage('landing');return;
    }
    if(btn.hasAttribute('data-air-return')){
      demo=follow=false;airportPanel();airportView();load();pace=0;wake();return;
    }
    if(demo){
      if(btn.dataset.stage)startStage(btn.dataset.stage);
      if(btn.hasAttribute('data-air-pause')){if(clock>=phases().end)return startStage('landing');paused=!paused;previousTick=0;controls();pace=0;wake();}
      if(btn.hasAttribute('data-air-follow')){follow=!follow;if(follow)followPlane(true);controls();}
      return;
    }
    if(!btn.dataset.plane||!D)return;
    const T=D.ac.find(t=>t.hex===btn.dataset.plane),o={};
    if(T&&where(T,sim.t,o)){
      ui.fly(o.x,o.y-squeeze(o.h)*LIFT,innerWidth/650);
      choose(T);
    }
  });
  async function load() {
    clearTimeout(timer);
    if(document.hidden||demo)return;
    const sent=Date.now()/1000, planes=on, n=++asks;
    try{
      const r=await fetch(planes?SRC:SRC+'?sky=1',{cache:'no-store',signal:AbortSignal.timeout(14000)});
      if(!r.ok)throw Error('feed');
      const {served,answer:a}=await r.json();
      if(n!==asks)return;
      if(!a||!Number.isFinite(served))throw Error('feed');
      off=served-(sent+Date.now()/1000)/2;
      WX=a.wx?.length?{obs:a.wx}:null;
      if(planes){
        if(!['adsb.lol','adsb.fi'].includes(a.source)||!Array.isArray(a.ac))throw Error('unknown source');
        dress(a); prep(a); D=a;
        if(selHex && !D.ac.some(t=>t.hex===selHex))closeCard();
      }
    }catch{
      if(n!==asks)return;
      if(planes){D={unavailable:true,ac:[],t0:serverNow()};closeCard();}
    }
    if(n!==asks)return;
    refreshBoard();pace=0;wake();
    const wait=planes?(D.refreshing?4:D.unavailable?30:Math.max(8,D.built+(D.every||12)+1-serverNow())):SKY_S;
    if(!document.hidden)timer=setTimeout(load,wait*1000);
  }
  function show(yes){
    demo=follow=false;on=yes;cv.hidden=!yes;pace=0;wake();
    document.querySelector('[data-tool=flights]').setAttribute('aria-pressed',String(on));
    closeCard();D=null;HIT=null;
    if(on){
      window.icMetro?.leave?.();
      airportPanel();getAirport();airportView();
    }else if(dock.dataset.mode==='airport')ui.clear();
    load();
  }
  new MutationObserver(()=>{
    if(on&&(dock.hidden||dock.dataset.mode!=='airport'))show(false);
  }).observe(dock,{attributes:true,attributeFilter:['hidden','data-mode']});
  window.addEventListener('pa-lang-change',()=>{air.key=null;if(on)airportPanel();wake();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else load();});
  cv.hidden = true; for (const c of [nt, tp, air]) { c.style.opacity = 0; c.style.transition = 'opacity .8s'; }
  load(); wake();

  window.icFlights = {
    toggle() { show(!on); return on; },
    setLightMode(m) { MODE = m; air.key = null; pace = 0; wake(); },
    get on() { return on; },
    click(p) {
      if (!on || !HIT) return false;
      let T = (HIT.labels.find(L => p.x >= L.b[0] && p.x <= L.b[2] && p.y >= L.b[1] && p.y <= L.b[3]) || {}).T, bd = Infinity;
      if (!T) for (const P of HIT.planes) { const d = Math.hypot(p.x - P.X, p.y - P.Y); if (d < P.R && d < bd) { T = P.T; bd = d; } }
      if(demo){if(T?.example){follow=true;followPlane(true);controls();return true;}return false;}
      if(T&&!where(T,sim.t,{}))T=null;
      if (!T) { if (selHex) closeCard(); return false; }
      choose(T); return true;
    },
    leave() { if (!selHex) return false; closeCard(); return true; },
    get hit() { return HIT; },
    get simulation(){return demo?{clock,paused,follow,phases:phases()}:null;},
    sim, get data() { return D; }, where, light, weather, air: AIR,
  };
})();
