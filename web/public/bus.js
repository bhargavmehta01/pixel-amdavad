// Amdavad ONE reports via reclaim.city. The camera and map share the same projection.
(() => {
  const app=window.paApp, {v,toolEls:tools,esc}=app, ui=window.icUi;
  const dock=document.querySelector(".dock");
  const cv=document.createElement("canvas"),ctx=cv.getContext("2d");
  cv.id="bus-layer";
  cv.hidden=true;
  v.canvas.insertBefore(cv,v.overlaysContainer);
  const K=1,LEN=12,WIDE=2.6,TALL=3.2,LIFT=1.35;
  // c=0: BRTS Janmarg electric teal-blue; c=1: AMTS crimson red
  const LIVERY = [['#008180', '#005557', '#21abbb'], ['#c9332c', '#92251f', '#ed5140']];
  const GLASS = '#16181e', SHEEN = '#2b3340', STRIPE = '#f2b41c', UNDER = '#1d1b1f', ROOF = '#d6d2cb', POD = '#aeaaa3', TYRE = '#141414', HUB = '#a3a7ad';
  const LAMP = '#fff3c8', TAIL = ['#8e1c17', '#ff4a35'], INSIDE = '#f0d58f', LED = '#0b0b0d';
  const CREAM = '#f1e8d2', EDGE = 'rgba(38, 36, 40, .7)', SHADE = 'rgba(24, 22, 20, .3)', INK = '#201e1c', AMBER = '#ffb347';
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
    quad(c.ax-wx+1,c.ay-wy+.45,c.bx-wx+1,c.by-wy+.45,c.bx+wx+1,c.by+wy+.45,c.ax+wx+1,c.ay+wy+.45,SHADE);
    side(0, 1, 0, 1, col[wx < 0 ? 0 : 1]); if (edge) ctx.stroke();
    side(0, 1, 0, 0.07, UNDER);
    side(0.015, 1, 0.37, 0.41, STRIPE);
    side(0.02, 1, 0.44, 0.9, GLASS);
    if (fine) {
      side(.02,1,.8,.9,SHEEN);
      side(.025,.975,.42,.45,CREAM);
      side(.04,.4,.11,.15,B.c?'#f48b42':'#96e6d3');
      for(let i=0;i<8;i++){
        const u=.028+i*.118;
        side(u,u+.105,.51,.81,i%2?'#324b5b':'#405d70');
        side(u+.006,u+.027,.54,.79,'#7598a6');
      }
      side(.04,.185,.24,.29,'#fff5cf');
    }
    if (fine && (c.left||!B.c)) {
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
    if (fine) {
      roof(.065,.94,.78,'#ebebdf');
      roof(.17,.79,.63,'#747e80');roof(.185,.78,.59,ROOF);
      roof(.24,.68,.42,POD);
      for(const f of [.27,.48]){
        const x=mix(c.ax,c.bx,f),y=mix(c.ay,c.by,f)-up;
        ctx.fillStyle='#677477';
        ctx.beginPath();ctx.ellipse(x,y,.71,.36,0,0,Math.PI*2);ctx.fill();
        ctx.fillStyle='#d5d6cf';
        ctx.beginPath();ctx.ellipse(x,y,.3,.16,0,0,Math.PI*2);ctx.fill();
      }
      for(let i=0;i<5;i++)roof(.635+i*.025,.645+i*.025,.48,'#9fa5a4');
    }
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

  const t=(en,gu)=>app.lang==='gu'?gu:en;
  // Use the response clock so an out-of-sync phone cannot keep stale buses on screen.
  let clockOffset=0;
  const now=()=>Date.now()/1000+clockOffset;
  const norm=s=>String(s||'').trim().toLowerCase();
  const dist=(x,y)=>Math.hypot(x,2*y)/Math.SQRT2;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let network, rail, mode='', filter='all', selected='', focus='', station='', query='';
  let fixes=[], hits=[], timer, frame, request=0, lastFeed=0, failure=false;
  const names=new Map();
  let stopData,stopRequest,showStops=false,platform=-1,following=false,lastFocus;
  // Cache geometry once. Both playback and orientation use exactly the same road.
  const lengths=new WeakMap();
  function distances(run){
    let m=lengths.get(run);
    if(m)return m;
    m=new Float64Array(run.length);
    for(let i=1;i<run.length;i++){
      const [x,y]=network.points[run[i-1]], [u,v]=network.points[run[i]];
      m[i]=m[i-1]+dist(u-x,v-y);
    }
    lengths.set(run,m);
    return m;
  }
  function point(run,d){
    const m=distances(run);
    let i=1,j=m.length-1;
    while(i<j){
      const k=(i+j)>>1;
      if(m[k]<d)i=k+1;else j=k;
    }
    const [x,y]=network.points[run[i-1]],[u,v]=network.points[run[i]];
    const f=Math.max(0,Math.min(1,(d-m[i-1])/(m[i]-m[i-1]||1)));
    return [x+(u-x)*f,y+(v-y)*f,i];
  }
  function init(data){
    network=data;
    for(const [id,[name]] of Object.entries(network.routes)){
      const key=norm(name);
      names.set(key,names.has(key)?null:id);
    }
  }

  // Distances are in ground metres, not distances on the flattened drawing.
  function snap(b){
    const id=b.route||names.get(norm(b.name));
    const route=network.routes[id];
    if(!route||b.fix<now()-180||b.fix>now()+5||!Number.isFinite(b.fix))return;
    if(b.name && norm(b.name)!==norm(route[0]))return;
    let best, cost=Infinity;
    const bearing=(b.bearing??0)*Math.PI/180;
    for(const run of route[3]){
      let d=0;
      for(let j=1;j<run.length;j++){
        const [x,y]=network.points[run[j-1]], [u,w]=network.points[run[j]];
        const dx=u-x,dy=w-y,len=dist(dx,dy);
        if(!len)continue;
        const f=Math.max(0,Math.min(1,((b.x-x)*dx+4*(b.y-y)*dy)/(2*len*len)));
        const X=x+dx*f,Y=y+dy*f;
        const offset=dist(X-b.x,Y-b.y);
        const alignment=((dx/2-dy)*Math.sin(bearing)+(-dx/2-dy)*Math.cos(bearing))/len;
        const score=offset+(b.bearing==null?0:(1-alignment)*6);
        if(offset<=22&&score<cost){
          cost=score;
          best={...b,x:X,y:Y,ux:dx/len,uy:dy/len,offset,run,alignment,d:d+len*f,route:id,name:route[0],
            c:route[1]==='AJL'?0:1,lo:0,hi:1};
        }
        d+=len;
      }
    }
    return best;
  }
  // Always finish at an observed position. Never run ahead of GPS or
  // connect across a gap. Use a short, explicitly marked speed estimate
  // when the first report has no earlier fix in this edge cache.
  function animate(bus,prev,time){
    if(prev && bus.fix===prev.fix){
      if(prev.end>time && bus.d===prev.d && bus.run===prev.run)
        Object.assign(bus,{from:prev.from,end:prev.end,duration:prev.duration,estimate:prev.estimate});
      return;
    }
    if(prev){
      const dt=bus.fix-prev.fix, distance=bus.d-prev.d;
      if(prev.run!==bus.run||dt<=0||dt>90||distance<2||distance/dt>23)return;
      bus.from={d:sample(prev,time).d};
      bus.duration=Math.min(24,dt);
    }else{
      if(!Number.isFinite(bus.speed)||bus.speed<1||bus.speed>23||time-bus.fix>90||
         !Number.isFinite(bus.bearing)||bus.alignment<.65||bus.offset>18)return;
      const delta=Math.min(80,bus.d,bus.speed*12);
      if(delta<4)return;
      bus.from={d:bus.d-delta};
      bus.duration=delta/bus.speed;
      bus.estimate=true;
    }
    bus.end=time+bus.duration;
  }
  function sample(bus,time){
    if(!bus.from||reduced.matches||time>=bus.end)return bus;
    const d=mix(bus.from.d,bus.d,Math.max(0,1-(bus.end-time)/bus.duration));
    const [x,y]=point(bus.run,d);
    // Average the heading across the wheelbase. Keep the centre precisely
    // on the route, even at the sharpest bend.
    const [a,b]=point(bus.run,d-3.2),[c,e]=point(bus.run,d+3.2);
    const len=dist(c-a,e-b);
    return {...bus,x,y,d,ux:len?(c-a)/len:bus.ux,uy:len?(e-b)/len:bus.uy};
  }
  function ingest(feed){
    const before=new Map(fixes.map(b=>[b.id,b]));
    if(!Number.isFinite(feed.issued)||now()-feed.issued>180||feed.issued>now()+30||!Array.isArray(feed.buses))
      throw Error('Expired bus reports');
    lastFeed=feed.issued;
    fixes=[];
    const time=now();
    const currentVersion=!feed.version||String(feed.version)===String(network.version);
    for(const raw of feed.buses){
      if(!Number.isFinite(raw.x)||!Number.isFinite(raw.y)||!raw.id)continue;
      // A new timetable may reuse route ids. Accept a unique direction name only.
      if(!currentVersion&&!raw.name)continue;
      const b=snap(currentVersion?raw:{...raw,route:''});
      if(!b)continue;
      let prev=before.get(b.id);
      if(prev?.route!==b.route)prev=null;
      if(prev&&prev.fix>b.fix&&time-prev.fix<=180){fixes.push(prev);continue;}
      if(!prev&&raw.prev&&raw.prev.fix<b.fix){
        const {x,y,fix,bearing}=raw.prev;
        if(Number.isFinite(x)&&Number.isFinite(y))prev=snap({x,y,fix,bearing,route:b.route,name:b.name});
      }
      animate(b,prev,time);
      fixes.push(b);
    }
    if(!fixes.some(b=>b.id===focus&&b.route===selected)){focus='';following=false;}
  }
  const active=b=>now()-b.fix<=180 && (!selected||selected===b.route)
      && (filter==='all'||network.routes[b.route][1]===filter);
  const label=b=>b.c?'AMTS':'BRTS';
  const age=b=>Math.max(0,Math.round(now()-b.fix))+' '+t('s ago','સે. પહેલાં');
  const moving=b=>!reduced.matches&&b.from&&b.end>now();
  const stopIds=id=>stopData?.routes[id]||[];
  function follow(){
    if(!following||mode!=='bus'||!focus||ui.flying()||reduced.matches)return;
    const bus=fixes.find(b=>b.id===focus&&active(b));
    if(!bus)return;
    const pos=sample(bus,now());
    const vp=v.viewport,c=vp.getCenter(true),width=v.container.clientWidth,zoom=vp.getZoom(true);
    const mobile=innerWidth<=760;
    const left=mobile?0:195;
    const lift=mobile?Math.max(0,Math.min(dock.offsetHeight+28,innerHeight*.43)/2-20):0;
    const nowMs=performance.now();
    const f=1-Math.exp(-Math.max(1,Math.min(80,nowMs-(lastFocus?.ms||nowMs-16)))/130);
    const dx=pos.x-left/(width*zoom)*32768-c.x*32768,dy=pos.y+lift/(width*zoom)*32768-c.y*32768;
    if(lastFocus && (lastFocus.run!==pos.run||dist(dx,dy)>110)){
      following=false;return;
    }
    lastFocus={run:pos.run,ms:nowMs};
    if(Math.hypot(dx,dy)*zoom*width/32768>.4){
      vp.panTo(new OpenSeadragon.Point(c.x+dx*f/32768,c.y+dy*f/32768),true);
      wake();
    }
  }
  for(const event of ['canvas-drag','canvas-scroll','canvas-pinch','canvas-key']){
    v.addHandler(event,()=>{following=false;});
  }
  // Use the same building faces as the detailed atlas. Cache each small
  // silhouette tile and composite it behind labels, without reading pixels
  // back from the GPU or changing the underlying city's height and layout.
  const masks=new Map();
  async function makeMask(i,j){
    const response=await fetch('/atlas/'+i+'_'+j+'.bin?v=12');
    if(!response.ok)throw Error('No geometry');
    const data=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
    const c=document.createElement('canvas');
    c.width=c.height=512;
    const g=c.getContext('2d');
    g.setTransform(.5,0,0,.5,-i*512,-j*512);
    for(const [,kind,,height,,,p,courts=[]] of data.objects||[]){
      if(kind!=='b')continue;
      g.beginPath();
      for(const ring of [p,...courts]){
        g.moveTo(ring[0],ring[1]-height);
        for(let k=2;k<ring.length;k+=2)g.lineTo(ring[k],ring[k+1]-height);
        g.closePath();
      }
      g.fill('evenodd');
      g.beginPath();
      for(let k=0;k+3<p.length;k+=2){
        const x=p[k],y=p[k+1],u=p[k+2],v=p[k+3];
        if(u>=x)continue;
        g.moveTo(x,y);g.lineTo(u,v);g.lineTo(u,v-height);g.lineTo(x,y-height);g.closePath();
      }
      g.fill();
    }
    return c;
  }
  function occlude(x,y,width,height,z){
    if(!window.DecompressionStream||z<1||document.body.classList.contains('blueprint'))return;
    const x0=Math.max(-32,Math.floor(x/512)),y0=Math.max(-16,Math.floor(y/512));
    const x1=Math.min(95,Math.floor((x+width/z)/512)),y1=Math.min(47,Math.floor((y+height/z)/512));
    if((x1-x0+1)*(y1-y0+1)>20)return;
    ctx.save();
    ctx.globalCompositeOperation='destination-out';
    ctx.globalAlpha=.92;
    for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
      const key=i+'_'+j;
      const mask=masks.get(key);
      if(mask){
        masks.delete(key);masks.set(key,mask);
        ctx.drawImage(mask,(i*512-x)*z,(j*512-y)*z,512*z,512*z);
      }else if(!masks.has(key)&&!ui.flying()){
        if(masks.size>=24)masks.delete(masks.keys().next().value);
        masks.set(key,null);
        makeMask(i,j).then(c=>{
          if(masks.has(key)){masks.set(key,c);wake();}
        }).catch(()=>{});
      }
    }
    ctx.restore();
  }
  function draw(){
    frame=0;
    if(!mode||document.hidden)return;
    follow();
    const b=v.viewport.getBounds(true),W=v.container.clientWidth,H=v.container.clientHeight;
    const scale=Math.min(3,devicePixelRatio||1),z=W/(32768*b.width),ox=b.x*32768,oy=b.y*32768;
    if(cv.width!==Math.round(W*scale)||cv.height!==Math.round(H*scale)){
      cv.width=Math.round(W*scale);cv.height=Math.round(H*scale);
    }
    ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,W,H);
    ctx.lineJoin=ctx.lineCap='round';hits=[];
    const X=x=>(x-ox)*z,Y=y=>(y-oy)*z;
    function line(color,width){ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();}
    function circle(x,y,r,color){
      ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fill();
    }
    const occupied=[];
    function tag(x,y,text,color,force=false){
      ctx.font='bold 12px '+FONT;
      const w=ctx.measureText(text).width+18;
      if(!force&&occupied.some(box=>Math.abs(box.y-y)<24&&Math.abs(box.x-x)<(box.w+w)/2+4))return;
      occupied.push({x,y,w});
      ctx.fillStyle=color;ctx.beginPath();ctx.roundRect(x-w/2,y-21,w,22,9);ctx.fill();
      ctx.fillStyle='white';ctx.textAlign='center';ctx.fillText(text,x,y-6);
    }
    if(mode==='rail'&&rail){
      ctx.beginPath();
      for(const pts of rail.tracks){
        ctx.moveTo(X(pts[0]),Y(pts[1]));
        for(let j=2;j<pts.length;j+=2)ctx.lineTo(X(pts[j]),Y(pts[j+1]));
      }
      line('#fff9dfcf',5);line('#654170',2.6);
      for(const [name,gu,id,x,y] of rail.stations){
        const sx=X(x),sy=Y(y);
        if(sx<0||sy<0||sx>W||sy>H)continue;
        hits.push({id,sx,sy});
        circle(sx,sy,8,'white');circle(sx,sy,5,'#654170');
        if(id===station||z>.06)tag(sx,sy-10,id===station?(app.lang==='gu'&&gu?gu:name):id,'#583561');
      }
      return;
    }
    if(mode!=='bus'||!network)return;
    const tags=[];
    const route=network.routes[selected];
    if(route){
      ctx.beginPath();
      for(const run of route[3])for(let i=0;i<run.length;i++){
        const [x,y]=network.points[run[i]];
        if(i)ctx.lineTo(X(x),Y(y));else ctx.moveTo(X(x),Y(y));
      }
      const color=route[1]==='AJL'?'#006b61':'#a0342c';
      line('#fff9e1ec',6.5);line(color,3.5);
      for(const id of stopIds(selected)){
        const [name,x,y]=stopData.stops[id],sx=X(x),sy=Y(y);
        if(sx<0||sx>W||sy<0||sy>H)continue;
        const picked=id===platform;
        if(z<.03&&!picked)continue;
        circle(sx,sy,picked?8:z>.14?4.6:2.9,color);
        circle(sx,sy,picked?5:z>.14?3:1.6,picked?'#ffbd5a':'white');
        if(picked||z>.52)tags.push([sx,sy+27,name,color,picked]);
        hits.push({stop:id,sx,sy});
      }
    }
    const time=now();
    for(const fix of fixes){
      if(!active(fix))continue;
      const bus=sample(fix,time);
      const sx=X(bus.x),sy=Y(bus.y);
      if(bus!==fix)wake();
      if(sx< -100||sy< -100||sx>W+100||sy>H+100)continue;
      hits.push({id:bus.id,sx,sy});
      if(bus.id===focus){
        circle(sx,sy,17,'#ffbd5a77');circle(sx,sy,11,'#ffeaba');
      }
      if(z<.35&&bus.id!==focus){
        if(bus!==fix){
          // Trace only the distance already played, through each bend.
          const [u,w,start]=point(bus.run,Math.max(bus.from.d,bus.d-Math.min(44,12/z)));
          const m=distances(bus.run);
          ctx.beginPath();ctx.moveTo(X(u),Y(w));
          for(let k=start;m[k]<bus.d;k++){
            const [a,b]=network.points[bus.run[k]];
            ctx.lineTo(X(a),Y(b));
          }
          ctx.lineTo(sx,sy);
          line(LIVERY[bus.c][1],3);
        }
        circle(sx,sy,6,'#fffdf4');circle(sx,sy,4.3,LIVERY[bus.c][0]);
      }else{
        ctx.save();
        const ratio=Math.max(1.12,z);
        ctx.translate(sx,sy);ctx.scale(ratio,ratio);
        const x=bus.ux*LEN/2,y=bus.uy*LEN/2;
        Object.assign(C,{ax:-x,ay:-y,bx:x,by:y});
        across(C);
        ctx.strokeStyle=EDGE;ctx.lineWidth=.7/ratio;
        car(C,TALL*LIFT,ratio>1.3,true,bus);
        ctx.restore();
      }
      if(bus.id===focus||z>.22||selected)tags.push([sx,sy-11-5*z,bus.name,LIVERY[bus.c][1],bus.id===focus]);
    }
    if(route||hits.length)occlude(ox,oy,W,H,z);
    for(const args of tags.sort((a,b)=>Number(b[4])-Number(a[4])))tag(...args);
  }
  function wake(){if(!frame&&mode)frame=requestAnimationFrame(draw);}
  for(const evt of ['animation','update-viewport','resize','viewport-change'])v.addHandler(evt,wake);

  function row(key,id,badge,title,detail,cls=''){
    return '<button type="button" class="transit-row '+cls+'" data-'+key+'="'+esc(id)+'"><b>'+esc(badge)+'</b><span>'+esc(title)+'</span><small>'+esc(detail)+'</small></button>';
  }
  document.head.appendChild(Object.assign(document.createElement('style'),{textContent:`
    .dock[data-mode="bus"] .transit-panel.route-open>:is(.transit-tabs,.transit-find,p){display:none}
    .dock[data-mode="bus"] .transit-panel.route-open{padding-top:0}
    .bus-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    .bus-actions .transit-back{padding:6px 0;font-size:13px}
    .bus-actions .transit-back:first-child{margin-right:auto}
    .bus-actions .transit-back:hover{text-decoration:underline}
    .bus-legend{font-size:12px;line-height:1.4;color:#e4dec9;padding:6px 0 9px}
    .transit-row[data-bus].selected{background:#ffda8714}
    .transit-row[data-bus].selected b{box-shadow:0 0 0 1px #ffd086}
    .transit-row[data-bus] span{display:grid;gap:2px}
    .transit-row[data-bus] span small{display:block;color:#f7d795}
    .transit-row[data-bus] span em{font-style:normal}
    .transit-row[data-platform] b{background:#39524f;font-size:11px;min-width:30px}
    .transit-row[data-platform].selected b{background:#f3bf61;color:#102e28}
    .transit-row[data-bus],.transit-row[data-platform]{padding:10px 3px}
  `}));
  const rideHint=b=>moving(b)?(b.estimate?t('Estimated motion','અંદાજિત ગતિ'):t('GPS replay','GPS ગતિ')):
    b.speed===0?t('Stopped at last report','છેલ્લા અહેવાલે ઊભી હતી'):t('Last position','છેલ્લું સ્થાન');
  function vehicleRow(b){
    const details=[rideHint(b)];
    if(Number.isFinite(b.speed))details.push(Math.round(b.speed*3.6)+' '+t('km/h','કિમી/કલાક'));
    if(b.service&&b.c)details.push(b.service);
    // Janmarg frequently supplies the terminus as next_stop throughout a
    // trip, sometimes a stop from the longer parent service. Only display
    // a matching platform; avoid promising a next stop or an arrival.
    const ids=stopIds(b.route);
    const valid=b.next&&ids.some(i=>norm(stopData.stops[i][0])===norm(b.next));
    const destination=valid&&norm(stopData.stops[ids.at(-1)][0])===norm(b.next);
    const stop=valid?(destination?t('Towards · ','તરફ · '):t('Reported stop · ','જણાવેલ સ્ટોપ · '))+b.next:label(b);
    return '<button type="button" class="transit-row '+(b.c?'AMTS':'AJL')+(b.id===focus?' selected':'')+
      '" data-bus="'+esc(b.id)+'"><b>'+esc(b.fleet||b.name)+'</b><span><em>'+
      esc(stop)+'</em><small>'+esc(details.join(' · '))+
      '</small></span><small class="bus-age">'+age(b)+'</small></button>';
  }
  function shell(){
    const train=mode==='rail';
    const name=train?t('Railways','રેલવે'):t('City buses','શહેરની બસો');
    const intro=train?t('Find a station by name or code. Use NTES for live train status. The map shows tracks and stations only.','નામ કે કોડથી સ્ટેશન શોધો. ટ્રેનની હાલની સ્થિતિ NTES પર જુઓ. નકશામાં માત્ર પાટા અને સ્ટેશન છે.'):
      t('Pick a route to follow a bus. Motion uses recent GPS or reported speed. Gaps mean no reliable road match.','તાજેતરના GPS અહેવાલો રસ્તાઓ સાથે મેળ ખાતા હોય ત્યારે દેખાય છે. વચ્ચેની ગતિ અંદાજિત છે.');
    ui.dock(mode,'<div class="dock-h"><h2>'+name+'<span>'+(train?'Indian Railways · NTES':'Janmarg BRTS · AMTS')+
      '</span></h2><button type="button" class="icon-btn" data-act="close" aria-label="'+t('Close','બંધ કરો')+'">'+ui.icon('x')+
      '</button></div><div class="dock-body transit-panel"><p>'+intro+'</p>'+
      (train?'<a class="transit-link" href="https://enquiry.indianrail.gov.in/mntes/" target="_blank" rel="noopener">'+t('NTES · Live train status ↗','NTES · ટ્રેનની સ્થિતિ ↗')+'</a>':
        '<div class="transit-tabs">'+[['all',t('All','બધી')],['AJL','BRTS'],['AMTS','AMTS']].map(([k,n])=>'<button type="button" data-agency="'+k+'">'+n+'</button>').join('')+'</div>')+
      '<input class="transit-find" type="search" aria-label="'+name+'" placeholder="'+(train?t('Station name or code','સ્ટેશનનું નામ કે કોડ'):t('Route, stop or destination','રૂટ, સ્ટોપ અથવા સ્થળ'))+'">'+
      '<div id="transit-info" role="status"></div><div id="transit-list"></div></div>');
    const input=dock.querySelector('.transit-find');
    input.value=query;
    input.oninput=()=>{query=input.value;selected=station=focus='';render();};
    render();
  }
  function render(){
    wake();
    const info=dock.querySelector('#transit-info'),list=dock.querySelector('#transit-list');
    if(!info||!mode)return;
    const match=norm(query);
    if(mode==='rail'&&rail){
      const rows=rail.stations.filter(r=>norm(r.slice(0,3).join(' ')).includes(match));
      rows.sort((a,b)=>(b[2]===station)-(a[2]===station)||(b[2]==='ADI')-(a[2]==='ADI')||a[0].localeCompare(b[0]));
      info.textContent=rows.length+' '+t('stations','સ્ટેશન');
      list.innerHTML=rows.map(([en,gu,id])=>row('station',id,id,app.lang==='gu'&&gu?gu:en,id===station?'✓':'↗','train')).join('');
    }else if(mode==='bus'&&network){
      dock.querySelector('.transit-panel').classList.toggle('route-open',!!selected);
      const visible=fixes.filter(active);
      const byRoute=new Map();
      for(const b of visible)byRoute.set(b.route,(byRoute.get(b.route)||0)+1);
      dock.querySelectorAll('[data-agency]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.agency===filter)));
      const status=failure?t('GPS unavailable · routes only','GPS ઉપલબ્ધ નથી · માત્ર રૂટ'):
        !lastFeed?t('Checking GPS…','GPS શોધી રહ્યા છીએ…'):visible.length+' '+t('recent GPS matches','તાજેતરના GPS અહેવાલ');
      info.innerHTML='<span>'+status+'</span><a href="https://maps.reclaim.city/amts/" target="_blank" rel="noopener">reclaim.city ↗</a>';
      if(selected){
        const r=network.routes[selected],ids=stopIds(selected);
        const stops=showStops?ids.map((id,i)=>row('platform',String(id),String(i+1),stopData.stops[id][0],
          id===platform?'✓':'↗',id===platform?'selected':'')).join(''):'';
        const hint=visible.length?t('Motion ends at the last GPS fix. Drag to stop following. Routes and stops can be incomplete.','છેલ્લા GPS સ્થાન સુધી જ ગતિ. અનુસરવાનું બંધ કરવા નકશો ખેંચો. રૂટ અને સ્ટોપ અધૂરા હોઈ શકે છે.'):
          t('No recent GPS matches here. Explore the mapped sections and stops.','અહીં તાજી GPS માહિતી નથી. રૂટ અને સ્ટોપ જુઓ.');
        list.innerHTML='<div class="bus-actions"><button type="button" class="transit-back" data-back>‹ '+t('Routes','રૂટ')+'</button>'+
          '<button type="button" class="transit-back" data-fit>'+t('Overview','સમગ્ર રૂટ')+'</button>'+
          (ids.length?'<button type="button" class="transit-back" data-stops aria-expanded="'+showStops+'">'+(showStops?t('Buses','બસો'):ids.length+' '+t('stops','સ્ટોપ'))+'</button>':'')+
          '</div>'+row('route',selected,r[0],r[2],r[1]==='AJL'?'BRTS':'AMTS',r[1])+
          (showStops?stops:visible.sort((a,b)=>Number(b.id===focus)-Number(a.id===focus)||b.fix-a.fix).map(vehicleRow).join('')+
             '<div class="bus-legend">'+hint+'</div>');
      }else{
        const rows=Object.entries(network.routes).filter(([id,r])=>(filter==='all'||filter===r[1])&&
          (norm(r[0]+' '+r[2]).includes(match)||stopIds(id).some(i=>norm(stopData.stops[i][0]).includes(match))));
        rows.sort(([i,a],[j,b])=>(norm(b[0])===match)-(norm(a[0])===match)||(byRoute.get(j)||0)-(byRoute.get(i)||0)||a[0].localeCompare(b[0],'en',{numeric:true}));
        const page=rows.slice(0,60);
        list.innerHTML=page.map(([id,r])=>row('route',id,r[0],r[2],(r[1]==='AJL'?'BRTS':'AMTS')+(byRoute.has(id)?' · '+byRoute.get(id):''),r[1])).join('')+
          (rows.length>60?'<p>'+t('Search to narrow the list.','શોધીને યાદી ટૂંકી કરો.')+'</p>':'');
      }
    }else{
      info.textContent=failure?t('Map data unavailable','નકશાની માહિતી ઉપલબ્ધ નથી'):t('Loading…','લોડ થાય છે…');
      if(failure)list.innerHTML='<button class="transit-back" data-retry>'+t('Try again','ફરી પ્રયાસ કરો')+'</button>';
      return;
    }
    if(!list.children.length)list.textContent=t('No matches','કંઈ મળ્યું નથી');
  }
  function pick(id){
    if(mode==='rail'){
      const stop=rail.stations.find(r=>r[2]===id);
      if(!stop)return;
      station=id;ui.fly(stop[3],stop[4],innerWidth/1250);
    }else{
      const bus=fixes.find(b=>b.id===id&&active(b));
      if(!bus)return;
      selected=bus.route;focus=id;platform=-1;showStops=false;lastFocus=null;
      following=!reduced.matches;
      render();
      const p=sample(bus,now());ui.fly(p.x,p.y,Math.max(3.4,innerWidth/285));return;
    }
    render();
  }
  function routeView(id){
    selected=id;focus='';following=false;platform=-1;
    const pts=network.routes[id][3].flat().map(i=>network.points[i]);
    const x=pts.map(p=>p[0]),y=pts.map(p=>p[1]);
    const l=Math.min(...x),r=Math.max(...x),u=Math.min(...y),d=Math.max(...y);
    render();
    const small=innerWidth<=760, w=innerWidth-(small?52:525),h=innerHeight-(small?dock.offsetHeight+208:245);
    ui.fly((l+r)/2,(u+d)/2,Math.max(.015,Math.min(w/(r-l||1),h/(d-u||1))));
  }
  function selectRoute(id){
    selected=id;showStops=false;
    const choices=fixes.filter(active);
    choices.sort((a,b)=>Number(!!moving(b))-Number(!!moving(a))||b.fix-a.fix);
    if(choices.length)pick(choices[0].id);
    else routeView(id);
    dock.querySelector('.transit-panel').scrollTop=0;
  }
  function pickStop(number){
    const stop=stopData?.stops[number];
    if(!stop)return;
    platform=number;focus='';following=false;
    ui.fly(stop[1],stop[2],Math.max(1.2,innerWidth/680));
    render();
  }
  dock.addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if(!mode||!btn)return;
    const d=btn.dataset;
    if(d.route)return d.route===selected?routeView(selected):selectRoute(d.route);
    if(d.fit!==undefined)return routeView(selected);
    if(d.platform!==undefined)return pickStop(Number(d.platform));
    if(d.stops!==undefined){
      showStops=!showStops;
      if(showStops)routeView(selected);else selectRoute(selected);
      return;
    }
    if(d.station||d.bus)return pick(d.station||d.bus);
    if(d.retry!==undefined)return poll();
    if(d.agency||d.back!==undefined){
      filter=d.agency||filter; selected=focus=query='';following=false;platform=-1;showStops=false;
      dock.querySelector('.transit-find').value=''; render();
    }
  });
  async function get(url){
    const sent=Date.now()/1000;
    const r=await fetch(url,{signal:AbortSignal.timeout(14000)});
    if(!r.ok)throw Error('transit unavailable');
    if(url==='/api/buses'){
      const stamp=Date.parse(r.headers.get('date'))/1000;
      if(Number.isFinite(stamp)){
        const age=Number(r.headers.get('age'))||0;
        clockOffset=stamp+age-(sent+Date.now()/1000)/2;
      }
    }
    return r.json();
  }
  async function poll(){
    clearTimeout(timer);
    if(document.hidden||!mode)return;
    const id=++request;
    try{
      if(mode==='rail'){
        rail??=await get('/rail.json');
      }else{
        // Start the GPS request with the geometry, so neither waits for the other.
        const reports=get('/api/buses').catch(()=>null);
        if(!stopData&&!stopRequest)stopRequest=get('/bus-stops.json').then(data=>{
          stopData=data;
          if(mode==='bus'&&network)render();
        }).catch(()=>{}).finally(()=>{stopRequest=null;});
        if(!network)init(await get('/corridors.json'));
        if(id!==request)return;
        if(!lastFeed)render();
        const data=await reports;
        if(id!==request)return;
        if(!data)throw Error('Bus feed unavailable');
        ingest(data);
      }
      if(id!==request)return;
      failure=false;
    }catch{
      if(id!==request)return;
      failure=true;fixes=[];
    }
    render();
    if(mode==='bus'&&!document.hidden)timer=setTimeout(poll,16000);
  }
  function stop(){
    clearTimeout(timer);request++;mode=focus=selected=station=query='';filter='all';
    masks.clear();hits=[];following=false;platform=-1;showStops=false;lastFocus=null;
    cv.hidden=true;app.transitView(false);
    tools.bus.setAttribute('aria-pressed','false');tools.rail.setAttribute('aria-pressed','false');
  }
  function toggle(next){
    if(mode===next){stop();ui.clear();return;}
    stop();window.icMetro?.leave?.();
    mode=next;cv.hidden=false;failure=false;app.transitView(true);
    tools[next].setAttribute('aria-pressed','true');
    shell();poll();
    const [x,y]=app.ll2px(next==='rail'?72.601:72.573,23.029);
    ui.fly(x,y,Math.max(.022,innerWidth/24500));
  }
  new MutationObserver(()=>{
    if(mode&&(dock.hidden||dock.dataset.mode!==mode))stop();
  }).observe(dock,{attributes:true,attributeFilter:['hidden','data-mode']});
  window.addEventListener('pa-lang-change',()=>{if(mode)shell();});
  document.addEventListener('visibilitychange',()=>{if(mode){wake();poll();}});
  setInterval(()=>{
    if(mode!=='bus'||document.hidden)return;
    const fresh=fixes.filter(b=>now()-b.fix<=180);
    if(fresh.length!==fixes.length){fixes=fresh;render();}
    else if(selected)dock.querySelectorAll('[data-bus]').forEach(el=>{
      const b=fixes.find(b=>b.id===el.dataset.bus);
      if(b){
        el.querySelector('.bus-age').textContent=age(b);
        const details=el.querySelector('span small');
        details.textContent=[rideHint(b),...details.textContent.split(' · ').slice(1)].join(' · ');
      }
    });
  },1000);
  window.icBus={
    toggle:()=>toggle('bus'),rail:()=>toggle('rail'),
    get on(){return mode==='bus';},get reports(){return fixes;},get network(){return network;},
    leave(){if(!mode)return false;stop();ui.clear();return true;},
    click(p){
      if(!mode)return false;
      let best,reach=19;
      for(const h of hits){
        const d=Math.hypot(h.sx-p.x,h.sy-p.y);
        if(d<=reach){best=h;reach=d;}
      }
      if(best){if(best.stop!=null)pickStop(best.stop);else pick(best.id);return true;}
      return false;
    }
  };
})();
