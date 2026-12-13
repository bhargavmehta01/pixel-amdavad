// Named OSM ways in the same projected coordinates as paint.js. Interpolate
// only along a connected line, never across an unnamed section or intersection.
(() => {
  'use strict';
  const minScale = [.055, .1, .19, .32, .72, 1.1];
  const visible = new Map(), widths = new Map();
  const measure = document.createElement('canvas').getContext('2d');
  const redraw = () => window.paApp?.declutter();
  const normal = text => String(text || '').normalize('NFC').toLowerCase()
    .replace(/\brd\b/g, 'road').replace(/\bhwy\b/g, 'highway')
    .replace(/[૦-૯]/g, digit => String(digit.charCodeAt(0)-0xAE6))
    .replace(/[^\p{L}\p{M}\d]/gu, '');
  let names, paths, pending, nextTry = 0;
  let selected, release, trace;

  function path([id, tier, points, platforms]) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    const arc = new Float64Array(points.length/2);
    for (let i=0; i<points.length; i+=2) {
      const x=points[i]/=16, y=points[i+1]/=16;
      if (i) arc[i/2]=arc[i/2-1]+Math.hypot(x-points[i-2],y-points[i-1]);
      left=Math.min(left,x); right=Math.max(right,x);
      top=Math.min(top,y); bottom=Math.max(bottom,y);
    }
    return {id, tier, points, arc, length:arc[arc.length-1], left, top, right, bottom, platforms};
  }
  function load() {
    if (paths || pending || Date.now()<nextTry) return;
    pending=fetch('/streets.json').then(r=>{
      if (!r.ok) throw Error('Street geometry unavailable');
      return r.json();
    }).then(data=>{
      names=data.names;
      paths=data.runs.map(path).sort((a,b)=>a.tier-b.tier || b.length-a.length);
      redraw();
    }).catch(()=>{
      pending=null;
      nextTry=Date.now()+30000;
    });
  }

  // Search aliases include common forms such as CG Road and S.G. Highway,
  // Gujarati names and signed national/state route numbers. Keep the mapped
  // name in the result even when an alternate spelling matched.
  function search(streets, query, lang) {
    const q=normal(query);
    if (!q) return [];
    const matches=[];
    for (const [en,gu,tier,x,y,kind,aliases=[],id] of streets) {
      const words=[en,gu,...aliases].map(normal);
      let rank=Infinity;
      for (let i=0;i<words.length;i++) {
        const word=words[i];
        if (!word.includes(q)) continue;
        rank=Math.min(rank,(word===q?0:word.startsWith(q)?2:4)+(i<2?0:1));
      }
      if (!Number.isFinite(rank)) continue;
      const label=lang==='gu'&&gu ? gu : en;
      const sub=lang==='gu' ? 'રસ્તો' : 'Street';
      matches.push({kind:'street',label,sub,x,y,id,en,rank,tier});
    }
    return matches.sort((a,b)=>a.rank-b.rank || a.tier-b.tier || a.label.length-b.label.length).slice(0,14);
  }
  function select(hit) {
    clearTimeout(release);
    trace?.remove();
    trace=null;
    selected=hit;
    if (hit) {
      load();
      release=setTimeout(()=>select(null),15000);
    }
    redraw();
  }

  // The short search highlight follows actual road geometry. It is deliberately
  // non-interactive so dragging over names still moves the map.
  function highlight(layer, id, left, top, width, height, z) {
    if (id==null) {
      trace?.remove();
      trace=null;
      return;
    }
    if (!trace) {
      const svg='http://www.w3.org/2000/svg';
      trace=document.createElementNS(svg,'svg');
      trace.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
      trace.setAttribute('aria-hidden','true');
      const d=paths.filter(p=>p.id===id).map(p=>'M'+p.points.join(' ')).join('');
      for (const [stroke,w] of [['#fff7dc',6],['#b54d21',3]]) {
        const line=document.createElementNS(svg,'path');
        for (const [key,val] of Object.entries({d,stroke,fill:'none','stroke-linecap':'round',
            'stroke-width':w,'stroke-linejoin':'round','vector-effect':'non-scaling-stroke'})) {
          line.setAttribute(key,val);
        }
        trace.appendChild(line);
      }
      layer.prepend(trace);
    }
    trace.setAttribute('viewBox',[left,top,width/z,height/z].join(' '));
  }

  // Evaluate an arc-length coordinate exactly on the line.
  function at({points,arc}, d) {
    let a=0,b=arc.length-1;
    while (b-a>1) {
      const mid=(a+b)>>1;
      if (arc[mid]<d) a=mid;
      else b=mid;
    }
    const f=Math.min(1,Math.max(0,(d-arc[a])/(arc[b]-arc[a])));
    return [points[2*a]+f*(points[2*b]-points[2*a]),
            points[2*a+1]+f*(points[2*b+1]-points[2*a+1])];
  }
  function widthOf(text) {
    if (!widths.has(text)) {
      measure.font='600 11.5px "DM Sans","Noto Sans Gujarati",sans-serif';
      widths.set(text,measure.measureText(text).width+text.length*.4+9);
    }
    return widths.get(text);
  }

  // Reuse screen labels as the camera moves. Sample along each way at a
  // stable spacing per zoom level so words never slide while the user pans.
  function draw(layer, kept, active, lang, viewer) {
    const b=viewer.viewport.getBounds(true);
    const W=viewer.container.clientWidth,H=viewer.container.clientHeight;
    const left=b.x*32768,top=b.y*32768,z=W/(b.width*32768);
    const right=left+W/z,bottom=top+H/z;
    const shown=new Set();
    if (active && z>=minScale[0]) load();
    const focus=selected && names?.[selected.id]?.[0]===selected.en ? selected.id : null;
    highlight(layer, active ? focus : null,left,top,W,H,z);
    if (active && paths && W && H && z>=minScale[0]) {
      const limit=Math.max(4,Math.min(45,Math.round(W*H/38000)));
      const placed=[];
      // Selected street first, even when it is a short, residential lane.
      if (focus!=null) for (const p of paths) if (p.id===focus) place(p);
      for (const p of paths) {
        if (z<minScale[p.tier] || shown.size>=limit) break;
        if (p.id!==focus) place(p);
      }

      function place(p) {
        if (p.right<left || p.bottom<top || p.left>right || p.top>bottom) return;
        const [en,gu]=names[p.id],text=lang==='gu'&&gu?gu:en;
        const w=widthOf(text), h=18, chosen=p.id===focus;
        if (!chosen && p.length*z<w+7) return;
        const half=Math.min(w/(2*z),p.length/2);
        // Powers of two retain existing anchors when the next zoom tier opens.
        const step=96/Math.pow(2,Math.ceil(Math.log2(z)));
        const mid=p.length/2;
        const count=Math.floor((mid-half)/step);
        for (let i=0; i<=2*count; i++) {
          const d=mid+(i%2 ? (i+1)/2 : -i/2)*step;
          // Leave the BRT platform and its raised roof unobstructed.
          if (p.platforms?.some(at=>Math.abs(at-d)<half+30)) continue;
          const centre=at(p,d);
          const x=(centre[0]-left)*z, y=(centre[1]-top)*z;
          if (x<12 || y<12 || x>W-12 || y>H-12) continue;
          if (placed.some(other=>Math.hypot(other.x-x,other.y-y)<
                (other.id===p.id?Math.max(420,W*.48):85))) continue;
          const a=at(p,d-half), c=at(p,d+half);
          const dx=(c[0]-a[0])*z, dy=(c[1]-a[1])*z;
          const len=Math.hypot(dx,dy);
          // Don't put a long label across a sharp corner or an entire circle.
          if (len<2*half*z*.965 || !len) continue;
          const cos=Math.abs(dx)/len, sin=Math.abs(dy)/len;
          const bw=(w*cos+h*sin)/2+9, bh=(w*sin+h*cos)/2+8;
          const box=[x-bw,y-bh,x+bw,y+bh];
          if (box[0]<0||box[1]<0||box[2]>W||box[3]>H) continue;
          if (kept.some(k=>box[0]<k[2]&&box[2]>k[0]&&box[1]<k[3]&&box[3]>k[1])) continue;
          let angle=Math.atan2(dy,dx)*180/Math.PI;
          if (angle>90) angle-=180;
          if (angle< -90) angle+=180;
          kept.push(box);
          const key=p.id+'-'+placed.filter(q=>q.id===p.id).length;
          placed.push({id:p.id,x,y});
          let label=visible.get(key);
          if (!label) {
            label=document.createElement('span');
            label.className='road';
            label.style.pointerEvents='none';
            layer.appendChild(label);
            visible.set(key,label);
          }
          if (label.textContent!==text) label.textContent=text;
          label.lang=text===gu?'gu':'en';
          label.style.transform='translate('+x.toFixed(2)+'px,'+y.toFixed(2)+'px) translate(-50%,-50%) rotate('+angle.toFixed(2)+'deg)';
          label.style.background=chosen?'#fff3d3':'';
          label.style.color=chosen?'#7f3213':'';
          label.style.borderRadius=chosen?'5px':'';
          label.style.padding=chosen?'1px 4px':'';
          shown.add(key);
          if (shown.size>=limit) return;
        }
      }
    }
    for (const [key,el] of visible) if (!shown.has(key)) {
      el.remove();
      visible.delete(key);
    }
  }
  document.fonts?.addEventListener('loadingdone',()=>{widths.clear();redraw();});
  window.paStreets={draw,search,select};
})();
