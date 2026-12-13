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
  const LIVERY = [['#0f766e', '#0a4f4a', '#14b8a6'], ['#d12b2b', '#97201f', '#c52a2a']];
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

  const t=(en,gu)=>app.lang==='gu'?gu:en;
  // Use the response clock so an out-of-sync phone cannot keep stale buses on screen.
  let clockOffset=0;
  const now=()=>Date.now()/1000+clockOffset;
  const norm=s=>s.trim().toLowerCase();
  const dist=(x,y)=>Math.hypot(x,2*y)/Math.SQRT2;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let network, rail, mode='', filter='all', selected='', focus='', station='', query='';
  let fixes=[], hits=[], timer, frame, request=0, lastFeed=0, failure=false;
  const names=new Map();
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
          best={...b,x:X,y:Y,ux:dx/len,uy:dy/len,offset,run,d:d+len*f,route:id,name:route[0],
            c:route[1]==='AJL'?0:1,lo:0,hi:1};
        }
        d+=len;
      }
    }
    return best;
  }
  // Replay only a short, connected section between two observed positions.
  // Never predict forward or bridge a missing road with a straight line.
  function sample(bus,time){
    if(!bus.from||reduced.matches||time>=bus.end)return bus;
    const target=bus.from.d+(bus.d-bus.from.d)*Math.max(0,1-(bus.end-time)/bus.duration);
    let d=0;
    for(let i=1;i<bus.run.length;i++){
      const [x,y]=network.points[bus.run[i-1]], [u,w]=network.points[bus.run[i]];
      const dx=u-x,dy=w-y,len=dist(dx,dy);
      if(len&&target<=d+len)return {...bus,x:x+dx*(target-d)/len,y:y+dy*(target-d)/len,ux:dx/len,uy:dy/len};
      d+=len;
    }
    return bus;
  }
  function ingest(feed){
    const before=new Map(fixes.map(b=>[b.id,b]));
    lastFeed=feed.issued;
    fixes=[];
    if(!Number.isFinite(lastFeed)||now()-lastFeed>180||lastFeed>now()+30)return;
    const currentVersion=!feed.version||String(feed.version)===String(network.version);
    for(const raw of feed.buses){
      if(!Number.isFinite(raw.x)||!Number.isFinite(raw.y)||!raw.id)continue;
      // A new timetable may reuse route ids. Accept a unique direction name only.
      if(!currentVersion&&!raw.name)continue;
      const b=snap(currentVersion?raw:{...raw,route:''});
      if(!b)continue;
      const prev=before.get(b.id);
      if(prev&&b.run===prev.run){
        const dt=b.fix-prev.fix, distance=b.d-prev.d;
        if(dt>0&&dt<=90&&distance>=2&&distance/dt<=23){
          b.from={d:prev.d}; b.duration=Math.min(18,dt); b.end=now()+b.duration;
        }else if(dt===0&&prev.end>now()&&distance===0)Object.assign(b,{from:prev.from,end:prev.end,duration:prev.duration});
      }
      fixes.push(b);
    }
    if(!fixes.some(b=>b.id===focus))focus='';
  }
  const active=b=>now()-b.fix<=180 && (!selected||selected===b.route)
      && (filter==='all'||network.routes[b.route][1]===filter);
  const label=b=>b.c?'AMTS':'BRTS';
  const age=b=>Math.max(0,Math.round(now()-b.fix))+' '+t('s ago','સે. પહેલાં');
  function draw(){
    frame=0;
    if(!mode||document.hidden)return;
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
    function tag(x,y,text,color){
      ctx.font='bold 12px '+FONT;
      const w=ctx.measureText(text).width+18;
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
    const route=network.routes[selected];
    if(route){
      ctx.beginPath();
      for(const run of route[3])for(let i=0;i<run.length;i++){
        const [x,y]=network.points[run[i]];
        if(i)ctx.lineTo(X(x),Y(y));else ctx.moveTo(X(x),Y(y));
      }
      line('#fff9e1e8',7);line(route[1]==='AJL'?'#00736b':'#ae3530',3.7);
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
      if(z<.92){
        circle(sx,sy,6,'#fffdf4');circle(sx,sy,4.3,LIVERY[bus.c][0]);
      }else{
        ctx.save();
        ctx.translate(sx,sy);ctx.scale(z,z);
        const x=bus.ux*LEN/2,y=bus.uy*LEN/2;
        Object.assign(C,{ax:-x,ay:-y,bx:x,by:y});
        across(C);
        ctx.strokeStyle=EDGE;ctx.lineWidth=.7/z;
        car(C,TALL*LIFT,z>1.3,true,bus);
        ctx.restore();
      }
      if(bus.id===focus||z>.55)tag(sx,sy-11-5*z,bus.name,LIVERY[bus.c][1]);
    }
  }
  function wake(){if(!frame&&mode)frame=requestAnimationFrame(draw);}
  for(const evt of ['animation','update-viewport','resize','viewport-change'])v.addHandler(evt,wake);

  function row(key,id,badge,title,detail,cls=''){
    return '<button type="button" class="transit-row '+cls+'" data-'+key+'="'+esc(id)+'"><b>'+esc(badge)+'</b><span>'+esc(title)+'</span><small>'+esc(detail)+'</small></button>';
  }
  function shell(){
    const train=mode==='rail';
    const name=train?t('Railways','રેલવે'):t('City buses','શહેરની બસો');
    const intro=train?t('Find a station by name or code. Use NTES for live train status. The map shows tracks and stations only.','નામ કે કોડથી સ્ટેશન શોધો. ટ્રેનની હાલની સ્થિતિ NTES પર જુઓ. નકશામાં માત્ર પાટા અને સ્ટેશન છે.'):
      t('Recent GPS reports matched to mapped roads. Movement between reports is estimated. Missing sections have no reliable match.','તાજેતરના GPS અહેવાલો રસ્તાઓ સાથે મેળ ખાતા હોય ત્યારે દેખાય છે. વચ્ચેની ગતિ અંદાજિત છે.');
    ui.dock(mode,'<div class="dock-h"><h2>'+name+'<span>'+(train?'Indian Railways · NTES':'Janmarg BRTS · AMTS')+
      '</span></h2><button type="button" class="icon-btn" data-act="close" aria-label="'+t('Close','બંધ કરો')+'">'+ui.icon('x')+
      '</button></div><div class="dock-body transit-panel"><p>'+intro+'</p>'+
      (train?'<a class="transit-link" href="https://enquiry.indianrail.gov.in/mntes/" target="_blank" rel="noopener">'+t('NTES · Live train status ↗','NTES · ટ્રેનની સ્થિતિ ↗')+'</a>':
        '<div class="transit-tabs">'+[['all',t('All','બધી')],['AJL','BRTS'],['AMTS','AMTS']].map(([k,n])=>'<button type="button" data-agency="'+k+'">'+n+'</button>').join('')+'</div>')+
      '<input class="transit-find" type="search" aria-label="'+name+'" placeholder="'+(train?t('Station name or code','સ્ટેશનનું નામ કે કોડ'):t('Route number or destination','રૂટ નંબર અથવા સ્થળ'))+'">'+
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
      const visible=fixes.filter(active);
      const byRoute=new Map();
      for(const b of visible)byRoute.set(b.route,(byRoute.get(b.route)||0)+1);
      dock.querySelectorAll('[data-agency]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.agency===filter)));
      const status=failure?t('GPS unavailable · routes only','GPS ઉપલબ્ધ નથી · માત્ર રૂટ'):
        !lastFeed?t('Checking GPS…','GPS શોધી રહ્યા છીએ…'):visible.length+' '+t('recent GPS matches','તાજેતરના GPS અહેવાલ');
      info.innerHTML='<span>'+status+'</span><a href="https://maps.reclaim.city/amts/" target="_blank" rel="noopener">reclaim.city ↗</a>';
      if(selected){
        const r=network.routes[selected];
        list.innerHTML='<button class="transit-back" data-back>‹ '+t('All routes','બધા રૂટ')+'</button>'+
          row('route',selected,r[0],r[2],'↗',r[1])+visible.map(b=>row('bus',b.id,b.name,b.next?t('Next · ','આગળ · ')+b.next:label(b),age(b),r[1]+(b.id===focus?' selected':''))).join('');
      }else{
        const rows=Object.entries(network.routes).filter(([,r])=>(filter==='all'||filter===r[1])&&norm(r[0]+' '+r[2]).includes(match));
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
      selected=bus.route;focus=id;
      const p=sample(bus,now());ui.fly(p.x,p.y,Math.max(2.7,innerWidth/340));
    }
    render();
  }
  function routeView(id){
    selected=id;focus='';
    const pts=network.routes[id][3].flat().map(i=>network.points[i]);
    const x=pts.map(p=>p[0]),y=pts.map(p=>p[1]);
    const l=Math.min(...x),r=Math.max(...x),u=Math.min(...y),d=Math.max(...y);
    const small=innerWidth<=760, w=innerWidth-(small?52:525),h=innerHeight-(small?dock.offsetHeight+208:245);
    render();
    ui.fly((l+r)/2,(u+d)/2,Math.max(.015,Math.min(w/(r-l||1),h/(d-u||1))));
  }
  dock.addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if(!mode||!btn)return;
    const d=btn.dataset;
    if(d.route)return routeView(d.route);
    if(d.station||d.bus)return pick(d.station||d.bus);
    if(d.retry!==undefined)return poll();
    if(d.agency||d.back!==undefined){
      filter=d.agency||filter; selected=focus=query='';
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
        if(!network)init(await get('/corridors.json'));
        if(id!==request)return;
        render();
        const data=await get('/api/buses');
        if(id!==request)return;
        ingest(data);
      }
      if(id!==request)return;
      failure=false;
    }catch{
      if(id!==request)return;
      failure=true;fixes=[];
    }
    render();
    if(mode==='bus'&&!document.hidden)timer=setTimeout(poll,24000);
  }
  function stop(){
    clearTimeout(timer);request++;mode=focus=selected=station=query='';filter='all';
    hits=[];cv.hidden=true;app.transitView(false);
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
      if(b)el.querySelector('small').textContent=age(b);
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
        if(d<reach){best=h.id;reach=d;}
      }
      if(best){pick(best);return true;}
      return false;
    }
  };
})();
