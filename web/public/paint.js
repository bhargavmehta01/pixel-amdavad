// A tile is a window onto the same drawing at every scale. All measurements
// and procedural seeds use world coordinates so adjacent tiles agree.
const cells = new Map();
async function cell(x,y) {
  const key = x+"_"+y;
  if (!cells.has(key)) {
    if (cells.size >= 24) cells.delete(cells.keys().next().value);
    cells.set(key, fetch('/atlas/'+key+'.bin?v=14').then(r => {
      if (!r.ok) throw Error(r.status);
      return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
    }).catch(e=>{cells.delete(key);throw e;}));
  }
  return cells.get(key);
}

const sand = '#e4dfd5', ink = '#464147', white = '#f7f8fa';
const houses = [
// sun face, shadow face, terrace (clean modern cream/white/soft pastels; warmer tones kept in heritage/old)
 ['#f4f1ea','#bcc0c4','#f7f6f2'], ['#f2e5d5','#c2afa0','#f6efe4'],
 ['#eff3f5','#a9b6bf','#f5f7f8'], ['#f5ead8','#c4b29c','#f7f1e6'],
 ['#d4e8e1','#88afa8','#ebf2ec'], ['#f6e1d7','#caa598','#f8ece6'],
 ['#f7f1e1','#c8bca8','#faf6ec'], ['#dce8ee','#96b1c0','#edf2f5'],
 ['#f3ece6','#bcb2ac','#f7f3f0'], ['#ebd6c6','#ba9987','#f5e9df']
];
const oldHouses = [
 ['#f8dfb7','#bb927c','#ffeac4'], ['#f6bb86','#c48168','#ffe1ae'],
 ['#bbe0ce','#75a6a1','#e4edcf'], ['#ffd7c0','#d29782','#ffe8c9'],
 ['#c5dddf','#87acb8','#e9ebd5'], ['#e8a27b','#b56b50','#fac997']
];
const accent = ['#e0533c','#178c87','#f2aa28','#dc5878','#3b6e9c','#e58235'];
const greens = [['#246d58','#4f9c4b','#89c452','#c2e276'],['#2e7353','#5da64f','#9cc959','#cee67a'],
 ['#216c5c','#348f6e','#65b762','#a8dc74'],['#88422b','#d94e32','#f77d34','#ffb447']];
const land = {
 farmland:'#d8daa5',orchard:'#b8cf85',park:'#9bd278',garden:'#9fd47e',pitch:'#7dc46d',grass:'#a8d584',wood:'#7ab270',forest:'#74ad68',
 playground:'#b7d47f',meadow:'#a9d28b',recreation_ground:'#b7d484',cemetery:'#9ac07e',scrub:'#aec682',
 aerodrome:'#c2cf98',apron:'#c6c8c3',taxiway:'#8a939c',runway:'#5e6975',parking:'#cbc8c0',stadium:'#7dc46d',
 sand:'#f2dba8',railway:'#c9c0b2',industrial:'#ded9d0',school:'#dfe0cf',university:'#cfe0b2',
 hospital:'#e2e4de',residential:'#e7e1d6',commercial:'#e4e0d8',religious:'#ede0ca',construction:'#dfd2be'
};

async function renderTile(level,col,row,exporting=false,plan=false,portrait=0) {
  const s=2**(level-16), span=512/s, X=col*span, Y=row*span;
  const data=await cell(Math.floor(X/1024),Math.floor(Y/1024));
  const {objects=[], roads=[], icons=[]}=data;
  const bleed=4, size=512+2*bleed;
  const paper=new OffscreenCanvas(size,size), g=paper.getContext('2d',{alpha:false});
  g.fillStyle=sand; g.fillRect(0,0,size,size);
  g.setTransform(s,0,0,s,bleed-X*s,bleed-Y*s);
  g.lineJoin=g.lineCap='round';
  function path(p) {
    g.moveTo(p[0],p[1]);
    for(let i=2;i<p.length;i+=2) g.lineTo(p[i],p[i+1]);
  }
  function line(c,w,...p) {
    g.beginPath();path(p);g.strokeStyle=c;g.lineWidth=w;g.stroke();
  }
  function poly(c,p,edge,w=.6) {
    g.beginPath();path(p);g.closePath();g.fillStyle=c;g.fill();
    if(edge){g.strokeStyle=edge;g.lineWidth=w;g.stroke();}
  }
  function rect(c,x,y,w,h){g.fillStyle=c;g.fillRect(x,y,w,h);}
  function oval(c,x,y,r,h=r){
    g.beginPath();g.ellipse(x,y,r,h,0,0,2*Math.PI);g.fillStyle=c;g.fill();
  }
  function wash(x,y,r,h,light,dark){
    const grad=g.createLinearGradient(x,y,x+r,y+h);
    grad.addColorStop(0,light);grad.addColorStop(1,dark);return grad;
  }
  function shape(p,holes){
    g.beginPath();path(p);g.closePath();
    for(const h of holes){path(h);g.closePath();}
  }
  if(plan===true){
    g.fillStyle='#122a35';
    g.fillRect(X-10,Y-10,span+20,span+20);
    for(const [k,p,...holes] of data.land||[]){
      if(k.startsWith('lin:'))line('#7898a0',k==='lin:runway'?76:23,...p);
      else if(['park','garden','forest','wood','pitch'].includes(k)){
        shape(p,holes);g.fillStyle='#21534a';g.fill('evenodd');
      }
    }
    for(const [closed,p,...holes] of data.water||[]){
      if(!closed){line('#246181',7,...p);continue;}
      shape(p,holes);g.fillStyle='#1c5876';g.fill('evenodd');
    }
    for(const [w,b,walk,p] of roads)line(walk?'#284455':b?'#efb765':w>=18?'#829ca6':'#3a5762',w,...p);
    for(const p of data.rail||[])line('#dca963',4,...p);
    for(const [,kind,,,,,p,holes=[]] of objects)if(kind==='b'){
      shape(p,holes);g.fillStyle='#294858';g.fill('evenodd');
      g.strokeStyle='#87a9af';g.lineWidth=.85;g.stroke();
    }
  }else{
  for(const [k,p,...holes] of data.land||[]){
    if(k.startsWith('lin:')) {
      const strip=k==='lin:runway';
      line(strip?'#566371':'#929899',strip?76:23,...p);
      g.setLineDash(strip?[35,30]:[]);line(strip?white:'#ead18a',strip?2:.9,...p);g.setLineDash([]);
    } else if(land[k]){
      shape(p,holes);g.fillStyle=land[k];g.fill('evenodd');
      if(s>=0.65 && ['park','garden','university','meadow','recreation_ground','grass','playground'].includes(k)){
        g.save();g.clip('evenodd');
        const gstep=26;
        for(let gy=Math.floor((Y-26)/gstep);gy<=(Y+span+26)/gstep;gy++){
          for(let gx=Math.floor((X-26)/gstep);gx<=(X+span+26)/gstep;gx++){
            const h=(Math.imul(gx,374761393)^Math.imul(gy,668265263))>>>0;
            if(h%3===0)oval('#3d7a3e14',gx*gstep+(h&15),gy*gstep+((h>>4)&15),10+(h&7),5+(h&3));
            else if(h%5===0)oval('#e8f7b822',gx*gstep+(h&15),gy*gstep+((h>>4)&15),8+(h&5),4);
          }
        }
        g.restore();
      }
    }
  }
  // Subtle world-coordinate architectural paving grid on urban ground (no blank flat beige)
  if(s>=0.5){
    const pstep=24;
    g.strokeStyle='#8e877b18';g.lineWidth=.55;
    g.beginPath();
    for(let gx=Math.floor(X/pstep)*pstep;gx<=X+span+pstep;gx+=pstep){
      g.moveTo(gx,Y-4);g.lineTo(gx,Y+span+4);
    }
    for(let gy=Math.floor(Y/pstep)*pstep;gy<=Y+span+pstep;gy+=pstep){
      g.moveTo(X-4,gy);g.lineTo(X+span+4,gy);
    }
    g.stroke();
    // Subtle sunlit micro-variation on paving slabs
    const sstep=48;
    for(let gy=Math.floor((Y-48)/sstep);gy<=(Y+span+48)/sstep;gy++){
      for(let gx=Math.floor((X-48)/sstep);gx<=(X+span+48)/sstep;gx++){
        const h=(Math.imul(gx,374761393)^Math.imul(gy,668265263))>>>0;
        if((h&7)===0)rect('#ffffff18',gx*sstep,gy*sstep,sstep*.5,sstep*.5);
        else if((h&7)===1)rect('#7e776c0d',gx*sstep+sstep*.5,gy*sstep+sstep*.5,sstep*.5,sstep*.5);
      }
    }
  }
  for(const [closed,p,...holes] of data.water||[]){
    if(!closed){line('#60baba',8,...p);continue;}
    shape(p,holes);
    if(p.length>55){g.strokeStyle='#fff1c6';g.lineWidth=28;g.stroke();}
    g.fillStyle='#54bfc3';g.fill('evenodd');
    g.save();g.clip('evenodd');
    for(const [w,c] of [[40,'#65c9be'],[19,'#88d7bf'],[6,'#b5e7c9']]){
      g.lineWidth=w;g.strokeStyle=c;g.stroke();
    }
    for(let j=Math.floor((Y-10)/14);j<=(Y+span+10)/14;j++){
      for(let i=Math.floor((X-96)/60);i<=(X+span+12)/60;i++){
        const r=(Math.imul(i,374761393)^Math.imul(j,668265263))>>>0;
        const x=i*60+r%51,y=j*14+(r>>8)%6;
        line(r%3?'#b3f2dc88':'#298fac66',1.35,x,y,x+5+r%28,y-.6);
        if(r%5===0)line('#f2ffdb',1.3,x+9,y+3,x+17,y+3);
      }
    }
    g.restore();
  }
  function streets(){
  for(const pass of [0,1]){
    for(const kind of [0,1,2]){
      for(const [w,bridge,walk,p] of roads){
        if(pass!==bridge)continue;
        if(kind===0){
          if(bridge)line('#43393c5c',w+13,...p.map((v,i)=>v+(i%2?8:4)));
          line('#6b574888',w+(bridge?8.6:5.6),...p);
        } else if(kind===1){
          line(bridge?'#f9e7bf':'#f7e6c2',w+(bridge?7:4),...p);
        } else {
          line(walk?'#c9c2b6':w>=18?'#565d66':w>=13?'#6d737c':'#9a958d',w,...p);
        }
      }
    }
    for(const [w,bridge,walk,p] of roads)if(pass===bridge&&!walk){
      if(w>=18){
        line('#dfd3b644',w-2.4,...p);
        line('#565d66',w-4.2,...p);
        g.setLineDash([11,10]);line('#fff3ca',1.35,...p);g.setLineDash([]);
      } else if(w>=13 && s>=0.75){
        g.setLineDash([7,9]);line('#f5e6c488',.85,...p);g.setLineDash([]);
      }
      // Deterministic sidewalk pedestrians along lively streets at close zoom
      if(s>=0.9 && w>=12){
        for(let i=0;i<p.length-2;i+=2){
          const ax=p[i],ay=p[i+1],bx=p[i+2],by=p[i+3];
          const seg=Math.hypot(bx-ax,by-ay);
          if(seg<28)continue;
          const nx=-(by-ay)/seg, ny=(bx-ax)/seg;
          const steps=Math.floor(seg/34);
          for(let k=1;k<=steps;k++){
            const h=(Math.imul(ax*7+k*31|0,374761393)^Math.imul(ay*11+k*17|0,668265263))>>>0;
            if(h%3!==0)continue;
            const t=(k-.5+((h&15)/32-.25))/steps;
            const side=(h&16)?1:-1;
            const off=(w*.5+1.3)*side;
            const px=ax+(bx-ax)*t+nx*off, py=ay+(by-ay)*t+ny*off;
            const shirt=accent[h%6];
            oval('#3a2c2955',px+.7,py+.3,1.25,.65);
            rect('#2b2628',px-.55,py-1.7,1.1,1.7);
            g.beginPath();g.ellipse(px,py-2.4,.95,1.15,0,0,Math.PI*2);
            g.fillStyle=shirt;g.fill();g.strokeStyle='#2b211e';g.lineWidth=.38;g.stroke();
            g.beginPath();g.arc(px,py-3.95,.68,0,Math.PI*2);
            g.fillStyle='#eac096';g.fill();g.strokeStyle='#2b211e';g.lineWidth=.35;g.stroke();
          }
        }
      }
    }
  }
  for(const p of data.rail||[]){
    line('#59483e',8.2,...p);line('#907969',6.8,...p);line('#ddd1b4',3.8,...p);g.setLineDash([1.6,4.5]);line('#6e594f',5.8,...p);g.setLineDash([]);
  }

  }
  streets();

  // Draw architectural details in the coordinate system of the mapped roof.
  // Each landmark is painted in depth order with the surrounding buildings.
  function mandir(cx,cy,jamalpur=false) {
    const saffron='#c9562f', cream='#fff6db', teal='#278b89';
    function spire(x,y,h,r) {
      g.save();g.translate(x,y);
      oval('#75463355',6,1,r*1.25,r*.47);
      const stone=wash(-r,0,2*r,-r,'#b96d42','#fff7df');
      for(let i=0;i<9;i++){
        const t=i/9,v=-h*t,w=r*(1-.77*t**1.7);
        const height=h/9;
        rect(stone,-w,v-height,2*w,height);
        for(let j=-3;j<=3;j++){
          const u=w*j*.255;
          rect(j<0?'#eab888':'#fff7d8',u-1.05,v-height,2.1,height);
          oval(j<0?'#d28b58':'#f5c282',u,v-height,.9,1.2);
        }
        oval('#ba623b',0,v,w+.9,2.2);
        oval(cream,0,v-.8,w+.85,1.3);
      }
      oval('#be6331',0,-h,r*.48,2.4);
      for(let i=-3;i<=3;i++)oval('#ffdb75',i*r*.12,-h-1.4,r*.074,2.4);
      line('#854332',1.4,0,-h,0,-h-23);
      oval('#dd8219',0,-h-5,3.1,4);oval('#ffdb4b',1,-h-6,1.7,2.8);
      poly('#e84426',[0,-h-22,9,-h-24,21,-h-22,31,-h-23,20,-h-18,11,-h-19,0,-h-13]);
      line('#ffd563',1,1,-h-21,10,-h-23,21,-h-21);
      g.restore();
    }
    g.save();g.translate(cx,cy);
    if(jamalpur){
      for(const j of [-1,0,1])spire(j*24,j*12,j?38:58,j?10:14);
      g.restore();return;
    }
    // Painted timber gallery on the southeast wing, facing the courtyard.
    g.save();g.transform(1,-.48,0,1,2,28);
    rect('#873f31',0,-23,96,26);
    rect('#263e46',0,-19,96,18);
    for(let i=0;i<12;i++){
      const a=8*i;
      rect(i%2?teal:saffron,a,-19,2.4,19);
      rect('#ffcf66',a+.9,-18,.65,17);
      for(const t of [-3,-16])rect(cream,a-.6,t,3.6,1.2);
      poly('#e49439',[a,-20,a+8,-20,a+8,-14,a+5,-17,a+2,-14,a,-13]);
    }
    for(const [y,c] of [[1,saffron],[-1,cream],[-20,teal],[-22,'#f6c959'],[-24,saffron],[-26,cream]])rect(c,-2,y,100,2);
    g.restore();
    poly('#fce1a5',[0,2,99,-45,64,-61,-32,-15],cream,1.7);
    for(const i of [2,1,0])spire(2+i*29,-14-i*13,i===1?52:38,i===1?15:13);
    for(let i=0;i<5;i++){
      const a=2+i*22,t=-2-i*10.6;
      oval('#a8492e',a,t,7,3.2);oval(wash(a-7,t,13,-2,'#d48042',cream),a,t-3,6.4,6.2);
      line('#de7d25',1.5,a,t-8,a,t-14);
    }
    g.restore();
  }

  function spaceCentre(cx,cy) {
    // Symbolic dish and tricolour identify the centre, like the kite canopy
    // at Atal. They are illustration details, not surveyed equipment.
    g.save();g.translate(cx,cy);
    g.save();g.translate(-4,-4);
    oval('#49333455',7,3,18,4);
    oval('#4b6772',0,0,9,3.8);
    rect('#76909a',-6,-9,12,9);
    rect('#e4e9df',-2,-9,7,9);
    for(const x of [-7,7])line('#445c69',2.2,x,-2,0,-17);
    g.translate(0,-20);g.rotate(-.46);
    g.beginPath();g.arc(0,0,16,0,Math.PI);g.fillStyle=wash(-15,0,28,7,'#71919d','#fff8dc');g.fill();
    oval('#355a68',0,0,16,6);oval('#bad1d5',0,-.8,15.2,5.5);
    for(const x of [-13,0,13])line('#3c5a6b',.92,x,0,0,-12);
    oval('#d56437',0,-12,1.9);
    g.restore();
    line('#344856',1.1,34,-13,34,-41);
    for(const [i,c] of ['#ee8237',white,'#28834d'].entries()) {
      const y=-41+i*3;
      poly(c,[34,y,41,y-1,48,y,48,y+3.1,41,y+2,34,y+3.1]);
    }
    oval('#26548b',41,-37.5,1);
    g.restore();
  }

  function royalTomb(cx,cy) {
    g.save();g.translate(cx,cy);
    for(const [x,y,r] of [[0,-18,6],[-34,0,6],[34,0,6],[0,0,20],[0,19,6]]){
      oval('#a56940',x,y,r*1.12,r*.48);
      oval(wash(x-r,y,2*r,-5,'#c79255','#ffebbf'),x,y-r*.36,r,r*.86);
      line('#956031',1.2,x,y-r*1.2,x,y-r*1.65);
      oval('#e3aa56',x,y-r*1.45,r*.12);
    }
    g.restore();
  }


  // Use the mapped exterior for each landmark. Roof ornaments are in atlas
  // coordinates, so they scale with the roof and never move with the camera.
  function pavilion(u,v,r,stone='#ffedc1'){
    g.save();g.translate(u,v);
    oval('#5b413956',r*.33,2,r*1.28,r*.53);
    oval('#8e563d',0,0,r,r*.5);
    for(let j=-2;j<=2;j++){
      const x=r*.43*j,y=.4*r*(1-Math.abs(j)*.4);
      rect('#996240',x-r*.1,y-r*.7,r*.2,r*.7);
      rect(stone,x-r*.06,y-r*.7,r*.12,r*.65);
    }
    oval('#9e6641',0,-r*.57,r*1.12,r*.53);
    oval(stone,0,-r*.68,r*1.1,r*.51);
    oval(wash(-r,0,r*1.8,-r,'#c38151',stone),0,-r*.83,r*.86,r*.74);
    line('#975d34',1.1,0,-1.51*r,0,-2*r);
    oval('#fbbd46',0,-1.72*r,r*.13);
    g.restore();
  }
  function jainShrine(cx,cy){
    const stone='#fff8e4';
    for(const offset of [-1,0,1]){
      const x=cx-19+offset*13,y=cy+4*offset,r=offset?8:11;
      for(let j=0;j<10;j++){
        const w=r*(1-j*j*.009);
        oval('#b98862',x,y-j*3,w,w*.5);
        oval(stone,x,y-j*3-1.5,w,w*.45);
      }
      line('#925533',1,x,y-26,x,y-38);
      oval('#ffc253',x,y-31,1.8);
    }
    for(const u of [35,10]){
      for(let i=-1;i<=1;i++)pavilion(cx+u+10*i,cy-u*.28+7*i,i?7:11,stone);
    }
  }
  function stepwell(p){
    const x=p[0],y=p[1],dx=p[2]-x,dy=p[3]-y;
    const w=Math.hypot(dx,dy);
    g.save();shape(p,[]);g.clip();
    g.transform(dx/w,dy/w,0,-1,x,y);
    rect('#8a573c',-2,-3,w+4,19);
    rect('#42323a',2,1.6,w-4,7.2);
    for(let j=0;j<13;j++)rect('#dfa970',w*j/16,2,.9,6);
    for(let j=0;j<4;j++){
      rect('#c48d63',w*(j+.5)/4,0,3.8,11);
      rect('#ffdfa2',w*(j+.5)/4,0,1.2,11);
    }
    g.restore();shape(p,[]);g.strokeStyle='#c48d63';g.lineWidth=1.8;g.stroke();
  }

  // Open pointed arches. The clipping path leaves the street visible through
  // each opening even when a tile boundary crosses the middle of a gate.
  function arch(x,y,r,h){
    g.moveTo(x-r,y);
    g.lineTo(x-r,y-h+r*1.3);
    g.quadraticCurveTo(x-r,y-h+r*.52,x,y-h);
    g.quadraticCurveTo(x+r,y-h+r*.52,x+r,y-h+r*1.3);
    g.lineTo(x+r,y);
  }
  function gateway(w,h,depth,openings){
    const a=w/2, d=depth;
    poly('#995939',[a,0,a+d,-d,a+d,-h-d,a,-h],'#734533',.4);
    poly('#ffe2a5',[-a,-h,a,-h,a+d,-h-d,-a+d,-h-d],'#875237',.45);
    g.beginPath();g.rect(-a,-h,w,h);
    for(const [x,r,m] of openings)arch(x,0,r,m);
    g.fillStyle=wash(0,-h,0,h,'#dfac71','#bc784a');g.fill('evenodd');
    for(const [x,r,m] of openings){
      g.save();g.beginPath();arch(x,0,r,m);g.clip();
      g.beginPath();g.rect(x-r,-m,2*r,m);
      arch(x+d*.52,-d*.52,r,m);g.fillStyle='#744537';g.fill('evenodd');
      g.restore();
      for(const [offset,c,k] of [[1.2,'#925333',.75],[.85,'#f8cc8c',.55],[0,'#895437',.48]]){
        g.beginPath();arch(x,0,r+offset,m+offset);
        g.strokeStyle=c;g.lineWidth=k;g.stroke();
      }
    }
    rect('#824128',-a,-h,w,1.8);
    rect('#ffda94',-a-1,-h-.3,w+2,1.1);
    for(let x=-a+1;x<a;x+=2.4){
      rect('#a8613b',x-.75,-h-1.6,1.55,1.4);
      oval('#e4ad6e',x,-h-1.55,.88,.95);
      rect('#f5c888',x-.8,-h-1.6,.7,1.4);
    }
  }
  // Sidi Bashir. Three bracketed galleries on each tapering shaft, the
  // surviving arch between them. The footprint, not the POI node, sets origin.
  function shakingMinarets(p){
    const x=(p[0]+p[4])/2,y=(p[1]+p[5])/2;
    const slope=(p[1]-p[3])/(p[0]-p[2]);
    poly('#a06b48',p);
    poly('#e4bc87',p.map((q,i)=>i%2?q-1:q),'#996444',.45);
    g.save();g.translate(x,y-1);
    function shaft(u){
      g.save();g.translate(u,u*slope);
      // A cornice is an elliptical stone course, with the shadow underneath.
      function course(y,r,h,tint='#edb979'){
        oval('#784734',0,y+h,r,r*.46);
        rect(wash(-r,0,r*2,0,'#9c5d3c',tint),-r,y,r*2,h);
        oval(tint,0,y,r,r*.46);
      }
      course(-1,6.25,1);
      for(const [base,top,r,R] of [[0,-21,5.6,4.55],[-21,-35,4.4,3.75],[-35,-47,3.65,3.05],[-47,-56,3,2.55]]){
        const n=base?14:8;
        for(let i=0;i<n;i++){
          const a=i*Math.PI/n,b=(i+1)*Math.PI/n;
          const co=Math.cos(a),si=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
          const c=['#ffe1a0','#efb571','#d78a50','#b16941','#935239'][Math.floor(i/n*5)];
          poly(c,[r*co,base+r*si*.46,r*cb,base+r*sb*.46,R*cb,top+R*sb*.46,R*co,top+R*si*.46],'#81412f99',.16);
          if(!base&&i>0&&i<n-1){
            const h=top+7+si*1.6;
            const t=(co+cb)*2.55;
            line('#754333',.56,t,h,t*1.04,h+7);
            line('#ffda94',.3,t+.34,h,t*1.04+.34,h+7);
          }
        }
        // Horizontal friezes follow the near half of the shaft only.
        for(const t of (base?[.38,.48]:[.12,.18,.57,.65])){
          const r0=r+t*(R-r)+.14, v=base+t*(top-base);
          g.beginPath();g.ellipse(0,v,r0,r0*.46,0,0,Math.PI);
          g.strokeStyle='#87422c';g.lineWidth=.87;g.stroke();
          g.strokeStyle='#ffce87';g.lineWidth=.46;g.stroke();
          if(!base){
            for(let j=0;j<12;j++){
              const a=(j+.5)*Math.PI/12;
              oval('#ffce87',r0*Math.cos(a),v-.52+r0*.46*Math.sin(a),.3,.32);
            }
          }
        }
        if(top===-56){course(top+.45,R+.36,.76);oval('#8b5136',0,top+.42,R-.32,R*.36);continue;}
        const outer=R+2;
        course(top+4,R+.45,.7);
        for(let i=0;i<=12;i++){
          const a=i*Math.PI/12,c=Math.cos(a),s=Math.sin(a);
          line('#864934',.86,c*R,top+4+s*R*.46,c*outer,top+1+s*outer*.46);
          line('#ffcb86',.39,c*R+.2,top+3.8+s*R*.46,c*outer+.2,top+1+s*outer*.46);
        }
        course(top+.6,outer,.75);course(top,outer+.25,.47);
        for(let j=0;j<=20;j++){
          const a=Math.PI*j/20;
          const x=Math.cos(a)*outer,y=top+Math.sin(a)*outer*.46;
          line('#8a4d34',.76,x,y,x,y-2);
          line('#ffd58c',.43,x+.18,y,x+.18,y-2);
        }
        // Only stroke the near rail. The next shaft obscures the far edge.
        g.beginPath();g.ellipse(0,top-2,outer,.46*outer,0,0,Math.PI);
        g.strokeStyle='#7a4833';g.lineWidth=.85;g.stroke();
        g.strokeStyle='#ffcf88';g.lineWidth=.48;g.stroke();
      }
      g.restore();
    }
    g.save();g.transform(1,slope,0,1,-2,1);
    gateway(24,17.2,5,[[0,6.2,13]]);
    g.restore();
    shaft(-12);shaft(12);
    g.restore();
  }
  function fridayMosque(p){
    // The short side on the west is the prayer hall. Fit its three bays
    // and the stone courtyard to the corners of the mapped enclosure.
    const [bx,by,ax,ay]=p, dx=(bx-ax)/5,dy=(by-ay)/5;
    const ex=(p[18]-ax)/10,ey=(p[19]-ay)/10;
    const pt=(a,b,h=0)=>[ax+dx*a+ex*b,ay+dy*a+ey*b-h];
    function slab(c,u,v,w,d,h=0,edge){
      poly(c,[...pt(u,v,h),...pt(u+w,v,h),...pt(u+w,v+d,h),...pt(u,v+d,h)],edge);
    }
    poly('#c39057',p);
    slab('#ffe9be',0,0,5,10);
    for(let i=.25;i<5;i+=.25)line('#ba885042',.48,...pt(i,3),...pt(i,10));
    for(let i=3;i<10;i+=.25)line('#ba885042',.48,...pt(0,i),...pt(5,i));
    function arcade(u,v,w,d,n,h){
      const [x,y]=pt(u,v),[a,b]=pt(u+w,v+d);
      const k=(a-x)/n;
      g.save();g.transform(1,(b-y)/(a-x),0,1,x,y);
      rect('#b17949',0,-h,a-x,h);
      for(let i=0;i<n;i++){
        const t=(i+.5)*k;
        g.beginPath();arch(t,0,k*.35,h*.84);g.fillStyle='#674438';g.fill();
        g.strokeStyle='#f8d493';g.lineWidth=1.1;g.stroke();
      }
      rect('#f6cc8c',0,-h-1,a-x,2.2);g.restore();
    }
    arcade(.32,3,0,7,17,13);slab('#e9bd7c',0,3,.32,7,13);
    arcade(.32,9.64,4.68,0,12,13);slab('#ebc18a',.32,9.64,4.68,.36,13);
    slab('#cc9a59',1.8,5.85,1.4,1.5,0,'#aa7649');
    slab('#fff6da',1.88,5.93,1.24,1.34);slab('#6bbcb5',1.99,6.04,1.02,1.12);
    arcade(0,0,5,0,15,25);arcade(5,0,0,3,9,25);
    slab('#edbe77',0,0,5,3,25,'#b3743e');
    for(let j=2;j>=0;j--)for(let i=0;i<5;i++){
      const r=i===2?15:i%2?10:11.7;
      const [x,y]=pt(i+.5,j+.5,26+(i===2?5:0));
      oval('#905434',x,y+2,r,r*.54);
      g.beginPath();g.ellipse(x,y-r*.23,r,r*.85,0,0,2*Math.PI);
      g.fillStyle=wash(x-r,y-r,r*2,r,'#ffedb9','#c37d43');g.fill();
      g.strokeStyle='#4a2c1fcc';g.lineWidth=.75;g.stroke();
      line('#5c331d',1.1,x,y-r,x,y-r*1.46);oval('#eba234',x,y-1.3*r,1.6);
    }
    arcade(5,3,0,7,17,13);slab('#ffd797',4.68,3,.32,7,13,'#a5794e');
  }
  function hridayKunj(p){
    g.save();g.translate((p[0]+p[4])/2,(p[1]+p[5])/2);
    poly('#d3a888',[-22,8,22,8,22,15,-22,15]);
    rect('#f6edcf',-22,-4,44,14);rect('#ab7c58',-22,9,44,1.4);
    for(let i=-2;i<=2;i++){
      const x=i*8;
      rect('#784737',x-1.95,1,3.9,8);rect('#382c28',x-1.55,1.45,3.1,7.55);
      rect('#e4bf93',x-3.8,1,.8,11);rect('#734536',x-3.8,1,.38,11);
      line('#9d6446',.56,x-3.5,4,x-.7,1);
      line('#9d6446',.56,x-3.5,4,x-6.3,1);
    }
    rect('#fcf2d7',-22,11.6,44,1.4);
    rect('#c89873',-5,12.2,10,2.2);rect('#fff1d1',-5,12,10,1);
    rect('#6d3931',-23,1.1,46,1.7);
    poly('#a9412c',[-23,1,-23,-17,-12,-22,12,-22,23,-17,23,1]);
    poly('#c05431',[-23,1,-12,-14,12,-14,23,1]);
    poly('#dd7240',[-23,-17,-12,-22,12,-22,23,-17,12,-14,-12,-14]);
    for(let i=-19;i<=19;i++)line(i%2?'#f3975a':'#ed7942',.47,i*1.16,.7,i*.63,-14);
    for(const side of [-1,1]){
      for(let j=1;j<14;j++)line('#ec884e',.4,side*22.8,1-j*1.26,side*12,-14-j*.55);
      line('#f69a61',1,side*22.6,1,side*12,-14,side*12,-22);
    }
    line('#f9a261',1.15,-12,-14,12,-14);line('#f9a261',.9,-23,1,23,1);
    g.restore();
  }
  function gufa(p){
    // White china mosaic, the sinuous black line and protruding roof lights.
    g.save();poly('#aba97d',p);g.clip();g.translate(29313.3,20398.5);
    for(const [a,b,r] of [[-4,-18,13],[8,-12,12],[-11,-6,13],[9,1,14],[-5,7,13],[-20,12,8]]){
      oval('#877965',a,b+1,r,r*.69);
      oval(wash(a-r,b-r,r,r*1.75,'#fffffa','#bcbdaf'),a,b-1,r,r*.82);
      for(let j=-8;j<=8;j++)for(let i=-10;i<10;i++){
        if(i*i+j*j*1.6<88)rect('#fef8e587',a+i*r/10+(j%2)*.4,b+j*r/10-1,r*.08,r*.06);
      }
    }
    g.beginPath();g.moveTo(-21,-17);g.bezierCurveTo(3,-9,14,-22,9,-9);
    g.bezierCurveTo(5,0,-18,-8,-10,2);g.bezierCurveTo(-4,8,14,0,19,10);
    g.strokeStyle='#28312f';g.lineWidth=2.25;g.stroke();
    for(const [x,y] of [[-2,-18],[14,-6],[-14,-2],[0,10]]){
      oval('#99897577',x+2,y,4,1.8);
      poly('#fffde8',[x-3,y,x-2.1,y-6,x+2.3,y-6,x+3,y]);
      oval('#d6d8cf',x,y-6,2.7,1.7);oval('#526c74',x,y-6,2,1.2);
    }
    g.restore();
  }
  function synagogue(p){
    g.save();g.translate(p[0],p[1]);
    const h=24;
    const a=p[2]-p[0],b=p[3]-p[1],u=p[6]-p[0],v=p[7]-p[1];
    const peak=[a/2,b/2-h-7];
    poly('#bd8364',[...peak,a/2+u,b/2-h-7+v,u,v-h,0,-h],'#914d3c');
    line('#ffdda3',1.3,...peak,a/2+u,b/2-h-7+v);
    g.transform(1,b/a,0,1,0,0);
    poly('#f4e0bb',[a,-h,a/2,-h-7,0,-h],'#90614c');
    line('#fff6dc',1.2,a-.7,-h,a/2,-h-7.5,.7,-h);
    rect('#fff2ce',a,-h,-a,1.4);
    g.translate(a/2,-h-2.65);
    for(const f of [-1,1])line('#325b78',.45,0,f*2,-1.77,-f,1.77,-f,0,f*2);
    g.restore();
  }
  function carvedScreen(x,y,r){
    g.save();g.translate(x,y);g.scale(r,r);
    g.beginPath();g.arc(0,0,.96,Math.PI,2*Math.PI);g.clip();
    function branch(x,y,a,d,n){
      const u=x+Math.sin(a)*d,v=y-Math.cos(a)*d;
      line('#ffdda1',n*.019+.015,x,y,u,v);
      if(n>0)for(const side of [-1,1])branch(u,v,a+.62*side,d*.68,n-1);
    }
    branch(0,0,0,.32,5);
    for(const i of [-1,1])branch(i*.1,0,i*1.29,.32,4);
    g.restore();
  }
  function timberGallery(w,h,floors){
    const k=w/Math.ceil(w/6.2),l=h/floors;
    for(let j=0;j<floors;j++){
      const t=-(j+1)*l;
      rect('#64352a',-w,t,w,l);
      for(let a=-w;a<-.1;a+=k){
        rect(j?'#245958':'#573029',a+.55,t+1,k-.85,l-1);
        rect('#b95730',a,t,.95,l);
        line('#ffd791',.27,a+.65,t+1,a+.65,t+l-1);
        for(let z=1;z<5;z++)line('#f2aa607c',.22,a+k*z/5,t+2,a+k*z/5,t+l-1);
        poly('#d08741',[a,t,a+k,t,a+k,t+3,a+k*.55,t+1.1,a+.75,t+3.2]);
        if(j){
          rect('#cf8142',a,t+l-3,k,2.8);
          for(let z=1;z<5;z++)oval('#7f3828',a+k*z/5,t+l-1.7,.35,.88);
          rect('#ffcb86',a,t+l-3,k,.47);
        }
      }
      rect('#472d2a',-w,t,w,.95);rect('#f7bd77',-w,t,w,.42);
    }
  }

  function house([,kind,seed,H,area,flags,p,holes=[]]){
    if(seed===2787014643)return stepwell(p);
    if(seed===112960878||seed===2010256752)return;
    if(seed===878541260)return shakingMinarets(p);
    if(seed===3859228289)return fridayMosque(p);
    if(seed===3183589299)return hridayKunj(p);
    if(seed===3903762000)return gufa(p);
    const wood=seed===1408148130 || seed===3206762625, schul=seed===1644238063;
    const library=seed===4291899544, roza=seed===2153180380, temple=seed===2326625660;
    const terminal=seed===4126749608 || seed===2953601221;
    const museum=seed===3485778413, campus=seed===1160293512 || seed===1457756899;
    if(schul)H=24;
    if(seed===3206762625)H=29;
    if(seed===901603698)H=20;
    const jain=seed===4143270621, palace=seed===3365465342, station=seed===1807800676;
    const fort=seed===4022505316, mosque=seed===901603698, crypt=seed===458701046;
    const modern=museum || campus || terminal || seed===3784392426 || seed===2861909966;
    const old=flags&8, tall=flags&4, heritage=schul || temple || roza || library || flags&1 || jain || palace || crypt || seed===3729848453 || seed===2964731293;
    const hall=seed===3063038838, factory=flags&32, sac=seed===2814565240;
    const stand=seed===3510905235||seed===1279346753||seed===4112188872||seed===3433152024||seed===3310983715||seed===285240159||seed===4057858220;
    if(stand)H=Math.min(H,38);
    // Mapped floor counts take priority over a guessed floor-to-floor height.
    const storeys=flags>>>8;
    const glass=sac || (tall && !hall && !stand && (flags&16));
    const [sun,shade,top]=station?['#f0be88','#b07050','#c0d8df']:
      stand?['#eceff2','#a5b0ba','#dfe4e9']:
      schul?['#fff0cb','#c39f86','#eed5a1']:
      terminal?['#6a9aa5','#316477','#e6edf1']:
      museum?['#deb787','#a3816f','#e7c297']:
      wood?['#85412d','#613529','#cb5d39']:
      temple?['#fff3df','#caa18a','#f8e8cc']:
      modern?['#b45d3b','#753f34','#f1d7aa']:
      jain?['#fff6de','#d0b18e','#fff8e6']:
      palace?['#ffedca','#bf9981','#eed4ad']:
      hall?['#efe2c6','#ad9981','#f1e6ce']:
      factory?['#dacbb6','#a09483','#d7dee0']:
      sac?['#f1d9ae','#b97850','#f4ebcd']:
      heritage?['#f1bb71','#bc804a','#ffdd97']:
      glass?['#eef2f5','#b3c3ce','#f2f5f7']:flags&2?['#cf7144','#944735','#e39468']:old?oldHouses[seed%oldHouses.length]:houses[seed%houses.length];
    const trim=accent[seed%6], roof=p.map((a,i)=>i%2?a-H:a);
    let cx=0,cy=0;
    for(let i=0;i<p.length-2;i+=2){
      cx+=roof[i];cy+=roof[i+1];
      const x=p[i],y=p[i+1],dx=p[i+2]-x,dy=p[i+3]-y;
      if(dx>=-.03) continue;
      const w=Math.hypot(dx,dy),lit=dy<0;
      g.save();g.transform(-dx/w,-dy/w,0,1,x,y);
      rect(lit?sun:shade,-w-.15,-H,w+.3,H);
      // Warm cornice under roof overhang + ground ambient occlusion + subtle masonry courses
      rect('#3f292544',-w,-H,w,1.85);
      rect('#fff5dc66',-w,-H+1.85,w,.55);
      rect('#2d272e40',-w,-2.1,w,2.1);
      if(s>=0.5 && H>7 && !glass){
        for(let cy_m=-4.2;cy_m>-H+2;cy_m-=3.6)rect('#5a3e331a',-w,cy_m,w,.42);
      }
      if(wood){
        timberGallery(w,H,3);
      }else if((heritage && seed!==1099545035 && w>4) || station || modern){
        const n=Math.max(1,Math.round(w/(station?14:modern?12:mosque?12:7.6))),k=w/n;
        const levels=mosque?1:station?2:modern?3:Math.max(1,Math.round(H/17)),dh=H/levels;
        for(let f=0;f<levels;f++){
          const y=-f*dh;
          for(let j=0;j<n;j++){
            const u=-w+(j+.5)*k,r=k*(station?.37:modern?.42:.315);
            const tint=station||modern?'#2d4c5c':lit?'#764d39':'#513b37';
            rect(tint,u-r,y-dh*.59,r*2,dh*.53);
            if(seed===3784392426){
              // Mill Owners' deep, angled concrete brise-soleil.
              rect('#674a3b',u-k*.48,y-dh*.86,k*.98,dh*.86);
              rect('#b06542',u-k*.4,y-dh*.78,k*.66,dh*.71);
              poly(lit?'#ffedc8':'#bcb19d',[u-k*.46,y-dh*.91,u-k*.15,y-dh*.77,u-k*.15,y-.6,u-k*.46,y-2]);
              rect('#f1e2c9',u-k*.46,y-dh*.9,1.2,dh*.9);
            }else if(!modern&&!station){
              oval(tint,u,y-dh*.59,r,Math.min(dh*.26,r*1.12));
              rect('#ffe2b3',u-k*.5,y-dh*.7,k*.085,dh*.64);
              if(mosque){
                carvedScreen(u,y-dh*.59,r);
                for(let i=-3;i<=3;i++)line('#e9bc79',.31,u+i*r/4,y-dh*.59,u+i*r/4,y-dh*.07);
              }else if(crypt){
                for(let i=-3;i<=3;i++)line('#efc389',.48,u+i*r/4,y-dh*.62,u-i*r/4,y-dh*.07);
              }
            }else{
              rect(lit?'#699395':'#557580',u-r,y-dh*.59,r*1.4,dh*.43);
              rect('#f6e2b8',u-k*.5,y-dh*.78,k*.13,dh*.78);
            }
          }
          rect(modern?'#d4baa5':'#ffdda8',-w,y-dh*.86,w,1.5);
        }
      }else if(seed===1099545035 && w>5){
        const n=Math.max(1,Math.round(w/8)),k=w/n;
        for(let f=0;f<2;f++){
          const a=-H*(f+1)/2,h=H/2;
          rect(lit?'#b66442':'#853d35',-w,a,w,h);
          rect('#f6d595',-w,a+1,w,1.6);
          rect('#167d78',-w,a+2.6,w,1.6);
          for(let i=0;i<n;i++){
            const x=-w+i*k;
            rect(lit?'#4a3737':'#362e37',x+1,a+5,k-1.5,h-5);
            oval('#4a3737',x+k*.5,a+5,k*.34,1.6);
            rect('#f9e8c4',x+.35,a+3,1.5,h-4);
            rect('#df7a39',x+.85,a+5,.7,h-7);
            rect('#f1ac4c',x+.1,a+4,2,.95);
            if(f)rect('#256d6e',x+1,a+h-4,k-1,2.5);
          }
          rect('#fddba8',-w,a+h-1,w,1);
        }
      }else if(hall && w>10){
        const n=Math.max(2,Math.round(w/15)),l=w/n;
        rect('#475560',-w,-11,w,11);
        for(let j=0;j<n;j++){
          const a=-w+j*l;
          poly(lit?'#cbb599':'#827468',[a,0,a+l*.47,-H+1,a+l,-H,a+l-2,0,a+l*.56,-H*.36],shade,.6);
          poly(lit?'#fff1d7':'#b6a28c',[a,0,a+2,0,a+l*.58,-H,a+l*.32,-H]);
        }
      }else if(stand){
        // Stadium concourse & cantilevered roof cladding (no apartment windows)
        rect(lit?'#dde2e6':'#9ca7b0',-w,-H,w,H);
        rect('#2f78a6',-w,-H+1.5,w,3.5);
        rect('#e5883b',-w,-H+5.0,w,2.0);
        for(let j=4;j<w-2;j+=9)rect('#6d788266',-j,-H+7,1.4,H-7);
      }else if(factory){
        for(let j=3;j<w-2;j+=6){
          rect('#657e87',-j-2,-H*.77,3.8,H*.24);
          rect('#57566244',-j+2,-H,.65,H);
        }
      }else if(w>4 && H>5){
        const floors=storeys||Math.max(1,Math.round((H/2.7-1.2)/3.3)), fh=H/floors;
        const cols=Math.max(1,Math.floor(w/(tall?5.6:7.1))), step=w/cols;
        for(let f=0;f<floors;f++){
          const base=-f*fh, t=base-.78*fh;
          if(f){rect('#613e363d',-w,base,w,.7);rect('#fff0ce99',-w,base-.48,w,.48);}
          const shop=!f && (flags&16) && w>10;
          if(glass){
            rect(lit?'#4f89a6':'#35627d',-w+.7,t,w-1.4,fh*.68);
            rect(lit?'#8cc7dc':'#639ab4',-w+.7,t+fh*.30,w-1.4,fh*.26);
            rect('#e8f4fa44',-w+.7,t+fh*.08,w-1.4,fh*.12);
          }
          for(let j=0;j<cols;j++){
            const a=(seed+j*7+f*13)%17, door=!f&&j===Math.floor(cols/2);
            const u=-w+step*(j+.5),ww=step*(shop?.82:door?.56:.48);
            if(glass){rect('#e9f0f4cc',u,t,.48,fh*.68);continue;}
            const h=fh*(door||shop?.78:.48);
            const left=u-ww/2;
            rect(door?'#593730':lit?'#2e4a5c':'#293847',left,t,ww,h);
            if(s>=0.5){
              rect(door?'#9c6448':a<3?'#ffd27d':lit?'#7ba8ab':'#536e7e',left+.35,t+.95,Math.max(.4,ww-.65),Math.max(.4,h-1.2));
              if(!door){
                rect('#f7eacd',u-.16,t,.32,h);
                // Crisp Ahmedabad chhajja window sunshade + cast shadow
                rect('#3b282355',left-.55,t+.25,ww+1.1,.85);
                rect(lit?'#fff3d6':'#dfd1b8',left-.6,t-.45,ww+1.2,.72);
                rect('#4a342e99',left-.6,t-.55,ww+1.2,.25);
              }
              if(a===4)rect(trim,left,t,ww,h*.55);
            }
            if(!door)rect('#fff1d6',left-.45,t+h,ww+.9,.65);
            if(s>=1 && !door && f && a===2 && ww>1.6){
              // Split-AC outdoor unit beside upper windows
              const ax_u=left+ww+.35;
              if(ax_u+1.6<0){
                rect('#3a2e2c55',ax_u+.2,t+.65,1.5,1.15);
                rect('#eeeae0',ax_u,t+.45,1.5,1.1);
                oval('#414b52',ax_u+.55,t+1.0,.38,.38);
              }
            }
            if(f && (tall || seed%4===1) && w>10){
              rect('#47342d88',u-step*.43,base,step*.86,1.15);
              rect(lit?white:'#d2cbc0',u-step*.43,base-1.8,step*.86,1.8);
              rect(trim,u-step*.43,base-2.1,step*.86,.52);
              rect('#3a292488',u-step*.43,base-2.15,step*.86,.24);
              if(s>=0.75 && a<8)oval('#4f8c42',u,base-2.55,1.25,.92);
            }
          }
          if(shop){
            rect('#3b272255',-w+.3,t+.4,w-.6,2.3);
            rect(trim,-w+.3,t-.25,w-.6,2.45);
            for(let a=-w+1;a<-1.8;a+=2.9)rect(white,a,t-.25,1.15,2.45);
            rect('#3a282399',-w+.3,t+2.1,w-.6,.32);
          }
        }
      }
      // Crisp cel-inked architectural wall edges
      line('#3a2924bb',.78,-w,-H,-w,0,0,0);
      line('#3a292477',.55,0,-H,0,0);
      g.restore();
    }
    cx/=p.length/2-1;cy/=p.length/2-1;
    if(!holes.length&&old&&!heritage&&area<185&&H<25&&seed%3&&p.length<=14){
      const apex=cy-Math.min(10,Math.sqrt(area)*.72);
      for(let i=0;i<roof.length-2;i+=2){
        const [x,y,a,b]=roof.slice(i,i+4);
        poly(a<x?b<y?'#f08546':'#d15e34':'#b24630',[x,y,a,b,cx,apex],'#4d261c',.78);
        if(s>=0.5)for(let t=.12;t<.98;t+=.12)line('#ffe39966',.42,x+(a-x)*t,y+(b-y)*t,cx,apex);
      }
      oval('#fff0c4',cx,apex,.85,.5);
      return;
    }
    const wells=holes.map(r=>r.map((a,i)=>i%2?a-H:a));
    shape(roof,wells);
    g.fillStyle=top;g.fill('evenodd');g.strokeStyle='#3d2b25cc';g.lineWidth=.95;g.stroke();
    const inside=g.isPointInPath((cx-X)*s+bleed,(cy-Y)*s+bleed,'evenodd');
    if(area<22)return;
    const insetF=Math.min(.26,1.55/Math.sqrt(area));
    const inner=roof.map((a,i)=>a+((i%2?cy:cx)-a)*insetF);
    g.save();g.clip("evenodd");
    // Raised terrace parapet shadow + sunlit rim
    poly(wash(cx-8,cy-11,16,22,'#a9765055','#fff0c655'),inner,'#6d4e3d77',.85);
    if(s>=0.75 && area>55){
      for(let ty=-Math.sqrt(area);ty<Math.sqrt(area);ty+=4.5){
        line('#7d5e4918',.4,cx-80,cy+ty,cx+80,cy+ty);
      }
    }
    g.restore();
    for(const ring of wells){
      g.save();
      if(area<3000)poly('#ddd8ce',ring);
      else{g.beginPath();path(ring);g.closePath();}
      g.clip();
      // A vertical wall projects downward from every inner roof edge.
      for(let i=0;i<ring.length-2;i+=2){
        const a=ring[i],b=ring[i+1],c=ring[i+2],d=ring[i+3];
        poly((c-a)*(d-b)>0?shade:'#9ea4ab',[a,b,c,d,c,d+H,a,b+H],'#686f76',.6);
        line('#f0eee8',1.3,a,b+2,c,d+2);
      }
      g.restore();
    }
    if(seed===1099545035){
      shape(roof,wells);
      g.strokeStyle='#a34e33';g.lineWidth=3;g.stroke();
      g.strokeStyle='#ffefbb';g.lineWidth=1.6;g.stroke();
      // A pitched tile covering follows the outer gallery.
      g.save();g.clip('evenodd');
      g.strokeStyle='#c96236';g.lineWidth=24;g.stroke();
      g.strokeStyle='#f9944e';g.lineWidth=18;g.stroke();
      g.strokeStyle='#ffcb81';g.lineWidth=14;g.setLineDash([.65,2]);g.stroke();
      g.restore();
      return mandir(cx,cy);
    }
    if(schul)return synagogue(p);
    if(wood){
      g.save();shape(roof,wells);g.clip('evenodd');
      for(let i=-86;i<86;i+=1.7)line('#f69349',.65,cx+i-15,cy+30,cx+i+15,cy-30);
      g.restore();return;
    }
    if(terminal){
      g.save();shape(roof,wells);g.clip('evenodd');
      for(let i=-390;i<390;i+=18){
        rect(wash(cx+i,cy,18,0,'#f6f6ee','#8ca8b8'),cx+i,cy-550,18,1100);
        line('#7795a6',.85,cx+i,cy-550,cx+i,cy+550);
      }
      g.restore();return;
    }
    if(library){
      for(const i of [-1,0,1])pavilion(36506+i*36,19705+i*13,i?6:11);
      return;
    }
    if(roza){
      const x=46810,y=21114-H;
      for(const j of [-1,1])pavilion(x+29*j,y,5,'#fff6db');
      oval('#9f6949',x,y,17,9);
      oval(wash(x-12,y,26,-9,'#b69474','#fff3df'),x,y-6,16,15);
      line('#907245',1.3,x,y-21,x,y-29);oval('#e9ac33',x,y-24,1.8);
      return;
    }
    if(temple){
      g.save();g.translate(41248,20029-H);g.scale(.68,.68);mandir(0,0,true);g.restore();
      return;
    }
    if(sac)return spaceCentre(cx,cy);
    if(jain)return jainShrine(cx,cy);
    if(crypt)return royalTomb(cx,cy);
    if(mosque){
      for(const j of [-1,0,1])for(const i of [-1,0,1]){
        const x=cx+i*12+j*8,y=cy+i*5-j*4;
        oval('#925e42',x,y,6.4,3.2);
        oval(wash(x-5,y,11,-2,'#c68a58','#ffe4af'),x,y-2,6,5);
      }
      return;
    }
    if(palace){
      for(const i of [0,1,2,3,5,6])pavilion(roof[2*i]+(cx-roof[2*i])*.12,roof[2*i+1]+(cy-roof[2*i+1])*.12,8);
      return;
    }
    if(fort){
      // Follow the southwest parapet between the two mapped corners.
      const x=(p[16]+p[18])/2,y=(p[17]+p[19])/2;
      landmark(['bhadra-fort',x,y]);return;
    }
    if(seed===3784392426){
      poly('#92755c',[cx-18,cy,cx,cy-9,cx+18,cy,cx,cy+9]);
      poly('#acc582',[cx-15,cy,cx,cy-7,cx+15,cy,cx,cy+7]);
      return;
    }
    if(modern)return;
    if(station){
      g.save();shape(roof,wells);g.clip('evenodd');
      g.translate(roof[0],roof[1]);g.transform(1,.58,0,1,0,0);
      for(let i=-40;i<700;i+=13){
        rect('#648292',i,-105,1.3,145);rect('#f3fcf6',i+1.3,-105,1.6,145);
        rect('#558391',i+3,-44,9,8);
      }
      g.restore();return;
    }
    if(seed===3729848453)return royalTomb(cx,cy);
    if(factory||hall){
      g.save();shape(roof,wells);g.clip('evenodd');
      const x=roof[0],y=roof[1],dx=roof[2]-x,dy=roof[3]-y,w=Math.hypot(dx,dy);
      if(w>0){
        g.transform(dx/w,dy/w,-dy/w,dx/w,x,y);
        const span=Math.max(...roof.filter((_,i)=>i%2===0).map((v,i)=>Math.hypot(v-x,roof[2*i+1]-y)));
        for(let i=0;i<span;i+=hall?14:7){
          line('#82705a55',1.2,-span,i,span,i);
          line('#fff9df',.95,-span,i+1,span,i+1);
        }
      }
      g.restore();return;
    }
    if(heritage||factory||holes.length||area<44||!inside)return;
    // Other ornaments draw new paths. Check all corners against the
    // actual footprint, including the notches of narrow L-shaped roofs.
    function fitsRoof(x,y,rx,ry){
      shape(roof,[]);
      for(const dx of [-rx,rx])for(const dy of [-ry,ry])
        if(!g.isPointInPath((x+dx-X)*s+bleed,(y+dy-Y)*s+bleed))return false;
      return true;
    }
    if(area>105 && seed%4 && fitsRoof(cx-4,cy,6,3)){
      const x=cx-4,y=cy;
      poly('#3d282e4d',[x-5,y,x+5,y-3,x+12,y-2,x+5,y+4]);
      poly(shade,[x-6,y-6,x,y-3,x,y+3,x-6,y],'#3d2b25aa',.55);
      poly(sun,[x+6,y-6,x,y-3,x,y+3,x+6,y],'#3d2b25aa',.55);
      poly(white,[x-6,y-6,x,y-9,x+6,y-6,x,y-3],'#4f382ecc',.65);
    }
    if(seed%3 && fitsRoof(cx+(area>105?4:0),cy+.6,2,1)){
      let x=cx+(area>105?4:0),y=cy+.6;
      oval('#3b2f3552',x+2,y,4.2,1.65);
      oval('#232a32',x,y,1.95,.9);
      rect('#2c353f',x-1.9,y-3.7,3.8,3.7);
      rect('#5d6e7c',x-1.25,y-3.5,.9,3.5);
      line('#1a2026',.35,x-1.9,y-1.4,x+1.9,y-1.4);
      line('#1a2026',.35,x-1.9,y-2.6,x+1.9,y-2.6);
      oval('#788792',x,y-3.7,1.9,.86);
      oval('#262e36',x,y-4.0,.88,.44);
    }
    if(area>120&&seed%2&&fitsRoof(cx+9,cy+4,7,4)){
      g.save();g.translate(cx+2,cy+5);g.transform(1,-.4,.6,.6,0,0);
      for(let i=0;i<4;i++){
        rect('#22394a',i*3.2-.15,-.15,3.0,5.2);
        rect('#35678a',i*3.2,0,2.7,4.9);
        rect('#9cd9ef',i*3.2,1.6,2.7,.55);
      }
      g.restore();
    }
    if(area>180&&!old&&seed%3===0&&fitsRoof(cx-12,cy+6,4,3)){
      oval('#3b733e',cx-12,cy+6,3.2,1.8);
      oval('#71bd59',cx-12.5,cy+5.2,2.4,1.3);
      oval('#b8e578',cx-13,cy+4.7,1.2,.7);
    }
  }

  function tree([y,,seed,x,r,species]){
    const [deep,mid,lit,tip]=greens[species===1?3:seed%3];
    const outline=species===1?'#4d2419cc':'#1b3829cc';
    line('#4a2e1d',r*.30,x,y,x,y-r*1.35);
    line('#8c5b3c',r*.20,x-.15,y,x-.15,y-r*1.35);
    y-=r*1.4;
    if(species===2){
      for(let i=-3;i<=3;i++){
        const dx=r*Math.sin(i*1.7),dy=r*Math.cos(i*1.7)*.74;
        poly(i%2?lit:deep,[x,y,x+dx*.5,y+dy*.5-4,x+dx,y+dy,x+dx*.5,y+dy*.5-1],outline,.45);
      }
      return;
    }
    // Cel-inked outer botanical silhouette first, then clean shaded inner puffs
    g.beginPath();g.ellipse(x,y+r*.21,r,r*.91,0,0,2*Math.PI);
    g.fillStyle=deep;g.fill();g.strokeStyle=outline;g.lineWidth=.85;g.stroke();
    const puffs=[];
    for(let i=0;i<7;i++){
      const a=i*2.4+seed,b=r*(.41+.21*Math.sin(i+seed)),u=x+Math.cos(a)*b,v=y+Math.sin(a)*b;
      puffs.push([u,v]);
      g.beginPath();g.arc(u,v,r*.53,0,2*Math.PI);
      g.fillStyle=v>y?deep:mid;g.fill();g.strokeStyle=outline;g.lineWidth=.72;g.stroke();
    }
    for(const [u,v] of puffs){
      oval(v>y?deep:mid,u,v,r*.50);
      oval(v>y?mid:lit,u-r*.08,v-r*.13,r*.42);
      if(s>=0.5)oval(v>y?lit:tip,u-r*.2,v-r*.33,r*.16);
    }
    oval(lit,x-r*.18,y-r*.22,r*.42);
    oval(tip,x-r*.31,y-r*.46,r*.22);
  }

  const visible=objects.filter(([y,k,seed,x,,,p])=>{
    if(k!=='b')return x>X-50&&x<X+span+50&&y>Y-45&&y<Y+span+55;
    // Include spires and flags above the roof in the render bounds.
    if(seed===2326625660||seed===1099545035)x+=90;
    let left=true,right=true,up=true,down=true;
    for(let i=0;i<p.length;i+=2){
      if(p[i]>X-x-12)left=false;
      if(p[i]<X+span+12)right=false;
      if(p[i+1]>Y-12)up=false;
      if(p[i+1]<Y+span+x+25)down=false;
    }
    return !(left||right||up||down);
  });
  for(const [y,k,seed,x,r,,p] of visible){
    if(k==='b'){
      if(seed===2787014643||seed===112960878||seed===2010256752)continue;
      const dx=x*.63,dy=-x*.095;
      g.beginPath();path(p.map((v,i)=>v+(i%2?dy:dx)));
      for(let i=0;i<p.length-2;i+=2){
        const [a,b,c,d]=p.slice(i,i+4);
        if((c-a)*dy-(d-b)*dx>0)path([a,b,c,d,c+dx,d+dy,a+dx,b+dy]);
      }
      g.fillStyle='#4a455748';g.fill();
    } else if(k==='t')oval('#2d484355',x+r*.68,y,r*1.15,r*.6);
  }
  // Card portraits use a cutaway. Draw obstructing foreground buildings
  // as low outlines in the illustration only. Preserve normal depth on map.
  const focus=portrait && objects.find(o=>o[1]==='b' && o[2]===portrait);
  const obscures = focus && ((item)=>{
    if(item[0]<=focus[0] || item[1]!=='b')return false;
    const p=focus[6], q=item[6], k=focus[3];
    const xs=p.filter((_,i)=>!(i%2)), ys=p.filter((_,i)=>i%2);
    const a=q.filter((_,i)=>!(i%2)), b=q.filter((_,i)=>i%2);
    return Math.max(...a)>Math.min(...xs) && Math.min(...a)<Math.max(...xs)
      && Math.min(...b)-item[3]<Math.max(...ys) && Math.max(...b)>Math.min(...ys)-k;
  });
  if(focus)for(const o of visible)if(obscures(o))poly('#e9cdab',o[6],'#cfac8d',.6);
  for(const item of visible){
    const [y,k,seed,x,angle,type]=item;
    if(k==='b'){if(!focus||!obscures(item))house(item);continue;}
    if(k==='t'){tree(item);continue;}
    if(k==='l'){
      line('#606468',.84,x,y,x,y-15,x+angle*3.5,y-16);
      line(white,1.1,x+angle*3.5,y-16,x+angle*6,y-16);
    } else if(k==='v'){
      g.save();g.translate(x,y);g.rotate(angle);
      const w=type==='bus'?10:type==='lorry'?8:type==='bike'?2.5:4;
      const h=type==='bike'?1.3:type==='auto'?2:2.65;
      const c=type==='auto'?'#f7c126':type==='bus'?'#d93f2b':seed%2?'#f4f6f8':accent[seed%6];
      rect('#29262d66',-w+1,-h+2.1,2*w,h*2);
      rect(type==='auto'?'#166d46':'#2f3942',-w,-h,2*w,2*h);
      g.fillStyle=c;g.fillRect(-w,-h-1.1,2*w,h*1.65);
      g.strokeStyle='#231e22cc';g.lineWidth=.55;g.strokeRect(-w,-h-1.1,2*w,h*1.65);
      if(type==='bus'){
        rect('#f5f7f8',-w+.5,-h-.3,2*w-1,.85);
        for(let bw=-w+2;bw<w-3.2;bw+=2.9)rect('#2c4454',bw,-h+.7,2.1,1.35);
      } else {
        rect('#ffffff44',-w*.55,-h-.85,w*.75,h*.55);
      }
      rect('#2e4d63',w*.42,-h-.85,w*.36,h*1.52);
      rect('#9bd4eb88',w*.5,-h-.7,w*.12,h*1.2);
      if(s>=0.75){rect('#1c2530',-w*.74,h-.3,1.5,1.05);rect('#1c2530',w*.53,h-.3,1.5,1.05);}
      g.restore();
    } else {
      oval('#73504c66',x+2,y,7,3);
      for(let i=0;i<8;i++){
        const a=i*Math.PI/4,b=a+Math.PI/4;
        poly(i%2?white:accent[seed%6],[x,y-9,x+7*Math.sin(a),y-6+3*Math.cos(a),x+7*Math.sin(b),y-6+3*Math.cos(b)]);
      }
    }
  }

  function landmark([slug,x,y,extra]){
    g.save();g.translate(x,y);
    function dome(u,v,r){
      const c=wash(u-r,v-r,2*r,r,'#fff5c9','#ca8c48');
      oval('#855439',u,v+2,r,r*.48);
      g.beginPath();g.ellipse(u,v-r*.2,r,r*.8,0,0,2*Math.PI);
      g.fillStyle=c;g.fill();g.strokeStyle='#4a2c1fcc';g.lineWidth=.75;g.stroke();
      line('#5c331d',1.1,u,v-r,u,v-1.4*r);oval('#efa728',u,v-r*1.35,1.6);
    }
    function arches(u,v,n,w,h){
      for(let i=0;i<n;i++){
        const a=u+i*w;
        rect('#76462e',a,v-h,w*.67,h);
        oval('#76462e',a+w*.335,v-h,w*.335,w*.39);
        rect('#493940',a+w*.2,v-h,w*.47,h);
        line(white,1,a-1,v-h,a-1,v);
      }
    }
    if(slug==='atal-bridge'){
      const [ax,ay,bx,by]=extra;
      g.translate(ax-x,ay-y);
      // Finish the canopy before the small building at the east landing.
      // The underlying footpath continues to the mapped endpoint.
      const w=bx-ax-12, slope=(by-ay)/(bx-ax);
      g.transform(1,slope,0,1,0,0);
      // The deck runs along OSM way 1054164725. A 10 m approach flares
      // to 14 m in the middle. Flat ends meet the river walks.
      g.lineCap='butt';
      const width=t=>10+4*Math.sin(Math.PI*t)**2;
      const arch=t=>-15-45*Math.sin(Math.PI*t)**2-14*Math.sin(3*Math.PI*t)**2;
      const n=36;
      const edge=(side,dy=0)=>Array.from({length:n+1},(_,i)=>[w*i/n,side*width(i/n)+dy]);
      const deck=dy=>edge(-1,dy).concat(edge(1,dy).reverse()).flat();
      poly('#284e6547',deck(18));
      for(let i=1;i<5;i++){
        rect('#937c6b',w*i/5-6,4,12,28);rect('#d5b694',w*i/5,4,6,28);
      }
      poly('#826452',deck(2));
      poly('#e9b580',deck(-2),white,2);
      for(let i=0;i<n;i++){
        const u=w*i/n,v=w*(i+1)/n,a=arch(i/n),b=arch((i+1)/n);
        const start=width(i/n)-2,end=width((i+1)/n)-2;
        const c=a+Math.min(19,start-a-3),d=b+Math.min(19,end-b-3);
        poly(['#ea5339','#fbac32','#2aabae','#437db9','#f4773c'][Math.floor(i/2)%5],
          [u,a,v,b,v,d],white,1.25);
        poly(['#f04c36','#ffc73d','#14968f','#3985b5'][Math.floor(i/3)%4],
          [u,a,v,b,u,c],white,1.2);
        line(white,2.7,u,a,v,b);line(white,1.5,u,a,u,c,v,d);
        line(white,1.9,u,start,v,d);
        if(i%2===0)line(white,1.6,u,c,u,start);
      }
      for(const dy of [-6,0])line(white,2.1,...edge(1,dy-2).flat());
    } else if(slug==='narendra-modi-stadium'){
      g.scale(1.17,1.17);
      oval('#966f5499',26,15,358,182);
      for(const [i,c] of ['#a59883','#e9873b','#327ba2','#88bc48','#66ae54'].entries())
        oval(c,0,0,350-i*44,175-i*22);
      // Mowed cricket outfield stripes + 30-yard circle + pitch creases
      g.save();g.beginPath();g.ellipse(0,0,174,87,0,0,2*Math.PI);g.clip();
      for(let sx=-180;sx<180;sx+=22)rect('#74ba5b55',sx,-95,11,190);
      g.restore();
      g.beginPath();g.ellipse(0,0,98,49,0,0,2*Math.PI);
      g.setLineDash([4,4]);g.strokeStyle='#ffffffaa';g.lineWidth=1.1;g.stroke();g.setLineDash([]);
      for(let i=0;i<64;i++){
        const a=i*Math.PI/32,u=Math.sin(a),v=Math.cos(a)*.5;
        line('#f6e5cc',2,u*215,v*215,u*314,v*314);
        poly(i%2?white:'#dddaca',[u*350,v*350-23,Math.sin(a+.1)*350,Math.cos(a+.1)*175-23,u*283,v*283-27],'#5c534a66',.5);
      }
      poly('#ecd496',[-30,-5,30,-5,30,5,-30,5],'#a18352',.6);
      line(white,.8,-22,-4.5,-22,4.5);line(white,.8,22,-4.5,22,4.5);
    } else if(slug==='kankaria-lake'){
      g.translate(-x,-y);line('#957558',5,...extra);g.setLineDash([2,4]);line('#e4c8a3',6,...extra);g.setLineDash([]);
      g.translate(x,y);oval('#f8dfa6',0,0,90,46);oval('#77b458',0,0,83,41);
      oval('#f4e0ab',0,0,44,21);arches(-18,3,5,8,11);dome(0,-16,18);
    } else if(slug==='manek-chowk'){
      // Food stalls, parasols and customers south of the bazaar.
      for(let i=0;i<11;i++){
        const xx=22+i*15,yy=52-i*6;
        g.save();g.translate(xx,yy);
        oval('#76513f40',3,0,10,4);
        rect('#914635',-6,-6,12,6);
        rect(white,-7,-7,14,2);
        rect('#3e4944',-6,-13,12,6);
        for(let t=-2;t<=2;t++)rect((t+i)%2?accent[i%6]:white,t*3-1.5,-16,3,5);
        g.restore();
        for(let j=0;j<3;j++){
          const u=xx+Math.sin(i*4+j*3)*7,v=yy+9+j*4;
          oval('#76513f66',u+2,v,3,1.4);
          rect(ink,u-1,v-4,2,4);
          oval(accent[(i+j)%6],u,v-4,1.8,2.4);
          oval('#71442e',u,v-6.8,1.4);
        }
      }
    } else if(slug==='teen-darwaja'){
      g.transform(1,.44,0,1,-5,3);
      gateway(54,36,10,[[-17,5.55,20],[0,8.1,26],[17,5.55,20]]);
      for(const x of [-17,0,17]){
        rect('#85472f',x-4.5,-33,9,4.25);
        for(let t=-4;t<=4;t+=1.35)rect('#ffc37c',x+t,-33,.57,4.25);
        rect('#feca7a',x-5,-29,10,1.28);
      }
    } else if(slug==='bhadra-fort'){
      const w=108;
      g.transform(1,.477,0,1,0,0);
      poly('#f4c981',[-w/2,-39, -w/2+24,-59,w/2+24,-59,w/2,-39], '#b47237');
      poly('#a36439',[w/2,-39,w/2+24,-59,w/2+24,-18,w/2,3]);
      rect('#cb8b51',-w/2,-39,w,42);
      for(let i=1;i<w/5;i++)rect('#f6c477',-w/2+i*5-2,-45,3,6);
      rect('#fdd08c',-w/2,-41,w,5);
      arches(-w/2+4,2,5,(w-2)/5,15);
      for(let a of [-w/2,w/2]){
          rect(wash(a-14,0,28,0,'#ffcc82','#a96539'),a-14,-47,28,49);
          oval('#ffe19e',a,-47,15,7);oval('#a55c38',a,-47,11,4);
          for(let i=-2;i<=2;i++)rect('#efba72',a+i*6-2,-54,4,7);
        }

    }
    g.restore();
  }
  for(const icon of icons)landmark(icon);
  // OSM node 5112859247 supplies a cemetery point, without individual
  // outlines. Its domed pavilion is an area symbol centred on that node.
  if(X+span>45886 && X<46014 && Y+span>18938 && Y<19070){
    g.save();g.translate(45949.97,19006.34);
    poly('#c9bc8d',[-54,4,0,-23,55,5,0,32],'#9a855e',1.3);
    poly('#acc281',[-49,4,0,-20,50,5,0,29],'#f4d599',2);
    for(const i of [-1,0,1]){
      const u=i*25,v=-i*6+4;
      poly('#d2a578',[u-14,v,u,v-7,u+14,v,u,v+7],'#fff0d4',1.3);
      pavilion(u,v-1,i?8:13,'#ffe2b6');
    }
    g.restore();
  }
  // Bespoke open-air Sardar Patel Stadium (Navrangpura, OSM seed 2010256752).
  // Exact 65K footprint: outer rx=315, ry=157; inner hole rx=231, ry=115; pitch rx=209, ry=105.
  if(X+span>30620 && X<31540 && Y+span>17900 && Y<18620){
    g.save();g.translate(31086,18247);
    const rx=315, ry=157, hWall=22;
    // Ground cast shadow
    oval('#464a5248',18,10,rx+12,ry+7);
    // Exterior concrete concourse base skirt (zero apartment windows)
    oval('#c8ccd1',0,0,rx,ry);
    g.beginPath();g.ellipse(0,0,rx,ry,0,0,Math.PI);
    g.lineTo(-rx,-hWall);
    g.ellipse(0,-hWall,rx,ry,0,Math.PI,0,true);
    g.closePath();
    g.fillStyle=wash(-rx,0,rx*2,0,'#dfe3e6','#9aa3ab');g.fill();
    g.strokeStyle='#5c646c';g.lineWidth=1.2;g.stroke();
    // Radial structural concrete ribs around exterior concourse wall
    for(let i=0;i<48;i++){
      const a=i*Math.PI/24;
      if(Math.sin(a)<0)continue;
      const ux=Math.cos(a)*rx, uy=Math.sin(a)*ry;
      line(i%4===0?'#6e7780':'#adb5bd',i%4===0?1.8:1.0,ux,uy,ux,uy-hWall);
    }
    // Upper ring terrace / seating bowl tiers (open-air concrete, blue & saffron)
    const tiers=[[315,157,'#eef0f2'],[296,148,'#d3d8de'],[278,139,'#2f78a6'],[258,129,'#e5883b'],[238,119,'#2b6c94'],[222,111,'#cfd5da']];
    for(const [tx,ty,tc] of tiers)oval(tc,0,-hWall*0.45,tx,ty);
    // Lush mowed-stripe green cricket outfield
    oval('#5ba64c',0,-2,209,105);
    g.save();g.beginPath();g.ellipse(0,-2,209,105,0,0,2*Math.PI);g.clip();
    for(let sx=-220;sx<220;sx+=24)rect('#78c25f55',sx,-115,12,230);
    g.restore();
    // White boundary rope & dashed 30-yard circle
    g.beginPath();g.ellipse(0,-2,200,100,0,0,2*Math.PI);g.strokeStyle='#f7f9fa';g.lineWidth=1.5;g.stroke();
    g.beginPath();g.ellipse(0,-2,115,57.5,0,0,2*Math.PI);
    g.setLineDash([5,5]);g.strokeStyle='#ffffffcc';g.lineWidth=1.2;g.stroke();g.setLineDash([]);
    // Central clay cricket pitch & white creases
    poly('#e3cb94',[-28,-7,28,-7,28,3,-28,3],'#b09260',.7);
    line(white,1.0,-21,-6.5,-21,2.5);line(white,1.0,21,-6.5,21,2.5);
    // Radial white canopy steel ribs & cantilevered curved roof rim (full 360°)
    for(let i=0;i<56;i++){
      const a=i*Math.PI/28, c=Math.cos(a), sn=Math.sin(a);
      const a2=(i+1)*Math.PI/28, c2=Math.cos(a2), sn2=Math.sin(a2);
      poly(i%2?'#f8f9fb':'#e6eaee',[c*316,sn*158-hWall,c2*316,sn2*158-hWall,c2*274,sn2*137-hWall+2,c*274,sn*137-hWall+2],'#98a1aa88',.6);
      line('#7a848d66',1.0,c*226,sn*113-hWall*0.5,c*314,sn*157-hWall);
    }
    // Smooth crisp outer roof rim stroke
    g.beginPath();g.ellipse(0,-hWall,rx+1,ry+1,0,0,2*Math.PI);g.strokeStyle='#5c656e';g.lineWidth=1.4;g.stroke();
    // 4 tall corner stadium floodlight pylons
    for(const [lx,ly] of [[-255,-118],[255,-118],[-255,112],[255,112]]){
      line('#4b535c',3.2,lx,ly,lx,ly-64);
      line('#ced4da',1.4,lx-0.7,ly,lx-0.7,ly-64);
      rect('#2f3740',lx-10,ly-72,20,10);
      rect('#fffce0',lx-8.5,ly-70.5,17,7);
      line('#6c757d',0.7,lx-8.5,ly-67,lx+8.5,ly-67);
    }
    g.restore();
  }
  // Projected OSM endpoints in atlas units. Draw the heritage span down
  // the middle of the newer carriageways, and the works on Subhash Bridge.
  function crossing(ax,ay,bx,by,works) {
    if(X+span<ax-36 || X>bx+36 || Y+span<Math.min(ay,by)-155 || Y>Math.max(ay,by)+70)return;
    g.save();
    const w=bx-ax, n=works?10:12, length=w/n;
    g.transform(1,(by-ay)/w,0,1,ax,ay);
    if(works)line('#214c6055',42,7,30,w+7,30);
    for(let i=1;i<n;i++){
      const u=i*length;
      rect('#967463',u-8,0,16,35);
      rect('#d0ac88',u-5,0,11,35);
      oval('#ffe2ae',u,0,12,7);
    }
    for(let i=0;i<n;i++){
      if(works && (i===4 || i===5))continue;
      const u=i*length;
      rect(works?'#8c766a':'#5e4843',u,-5,length,works?23:14);
      rect(works?'#dec5a0':'#c48569',u,-13,length,works?22:16);
      if(works){
        for(let k=0;k<7;k++)rect(k%2?ink:'#ffba3a',u+length*k/7,6,length/7,6);
      }else{
        for(const h of [-12,4]){
          for(let j=0;j<=8;j++){
            const t=j/8,x=u+t*length,top=h-23*Math.sin(t*Math.PI);
            line('#683e36',2.2,x,h,x,top);
            if(j)line('#a64a32',4,x-length/8,h-23*Math.sin((t-.125)*Math.PI),x,top);
          }
          line('#ffe0a5',1.8,u,h,u+length,h);
        }
      }
    }
    if(works){
      for(const side of [-1,1]){
        g.save();g.translate(w/2+side*length*1.4,0);g.scale(-side,1);
        line(ink,2,-27,-83,0,-112,106,-83);
        line('#e28226',9,0,0,0,-110);
        line('#ffbf2c',7,-32,-83,112,-83);
        line(ink,1.5,89,-83,89,-39);
        rect('#e58327',83,-40,12,7);
        rect('#315563',-8,-80,22,13);
        g.restore();
      }
    }
    g.restore();
  }
  crossing(37174.2,19582,38138.7,19176.3,false);
  crossing(30853.5,13838.5,31985.9,14052.6,true);
  }
  const out=new OffscreenCanvas(512,512);
  out.getContext('2d',{alpha:false}).drawImage(paper,-bleed,-bleed);
  if(exporting)return out;
  return out.transferToImageBitmap();
}

if(typeof WorkerGlobalScope!=='undefined')self.onmessage=async({data:{id,tile}})=>{
  try{
    const image=await renderTile(...tile);
    self.postMessage({id,image},[image]);
  }catch(e){self.postMessage({id,error:String(e)});}
};
