// A tile is a window onto the same drawing at every scale. All measurements
// and procedural seeds use world coordinates so adjacent tiles agree.
const cells = new Map();
async function cell(x,y) {
  const key = x+"_"+y;
  if (!cells.has(key)) {
    if (cells.size >= 24) cells.delete(cells.keys().next().value);
    cells.set(key, fetch('/atlas/'+key+'.bin').then(r => {
      if (!r.ok) throw Error(r.status);
      return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
    }).catch(e=>{cells.delete(key);throw e;}));
  }
  return cells.get(key);
}

const sand = '#f1ddb9', ink = '#58474a', white = '#fff6db';
const houses = [
// sun face, shadow face, terrace
 ['#f8dfb7','#bb927c','#ffeac4'], ['#f6bb86','#c48168','#ffe1ae'],
 ['#f3ede0','#a1acac','#faf3d8'], ['#fad295','#c89064','#ffe8bd'],
 ['#bbe0ce','#75a6a1','#e4edcf'], ['#ffd7c0','#d29782','#ffe8c9'],
 ['#ffebc3','#cfaa8c','#fff4d2'], ['#c5dddf','#87acb8','#e9ebd5'],
 ['#f3dfce','#b6a299','#fff2dc'], ['#e8a27b','#b56b50','#fac997']
];
const accent = ['#eb6045','#1b918d','#ffb32c','#e76280','#496f9d','#ee8d3d'];
const greens = [['#287967','#62a456','#a2cd58','#d3e879'],['#387d61','#76ab55','#b8cc61','#e0e97e'],
 ['#297669','#419775','#79bd69','#bbdf7a'],['#8a4931','#da5335','#ff8539','#ffbb49']];
const land = {
 farmland:'#e1dca9',orchard:'#c4d48e',park:'#abd783',garden:'#acd589',pitch:'#8ccc78',grass:'#b5d98b',wood:'#85b87b',forest:'#81b775',
 playground:'#c4d983',meadow:'#b6d895',recreation_ground:'#c5da8f',cemetery:'#a8c68b',scrub:'#b7cc8a',
 aerodrome:'#c7d49b',apron:'#bbbcb0',taxiway:'#879099',runway:'#677380',parking:'#cfc5ae',
 sand:'#f9dfa1',railway:'#d2bc9e',industrial:'#e2cebb',school:'#ecdcba',university:'#e1d8ad',
 hospital:'#e2dfcf',residential:'#f2d8b2',commercial:'#f3d6b1',religious:'#f3d2a5',construction:'#e4c297'
};

async function renderTile(level,col,row,exporting=false,plan=false) {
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
  const transit=plan==="transit";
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
    for(const [,kind,,,,,p] of objects)if(kind==='b')poly('#294858',p,'#87a9af',.85);
  }else{
  for(const [k,p,...holes] of data.land||[]){
    if(k.startsWith('lin:')) {
      const strip=k==='lin:runway';
      line(strip?'#566371':'#929899',strip?76:23,...p);
      g.setLineDash(strip?[35,30]:[]);line(strip?white:'#ead18a',strip?2:.9,...p);g.setLineDash([]);
    } else if(land[k]){
      shape(p,holes);g.fillStyle=land[k];g.fill('evenodd');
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
    for(const outline of [true,false]){
      for(const [w,bridge,walk,p] of roads){
        if(pass!==bridge)continue;
        if(outline && bridge)line('#51494c55',w+12,...p.map((v,i)=>v+(i%2?8:4)));
        if(outline)line(bridge?'#f9e7bf':'#fff0cc',w+(bridge?7:4),...p);
        else line(walk?'#d9b590':w>=18?'#82858a':w>=13?'#aba397':'#c4ad95',w,...p);
      }
    }
    for(const [w,bridge,,p] of roads)if(pass===bridge&&w>=18){
      g.setLineDash([12,11]);line('#fff2c7',1.25,...p);g.setLineDash([]);
    }
  }
  for(const p of data.rail||[]){
    line('#907969',7,...p);line('#ddd1b4',4,...p);g.setLineDash([1.6,5]);line('#836d62',6,...p);g.setLineDash([]);
  }

  }
  if(!transit)streets();

  function house([,kind,seed,H,area,flags,p]){
    const old=flags&8, tall=flags&4, heritage=flags&1;
    const [sun,shade,top]=heritage?['#f1bb71','#bc804a','#ffdd97']:
      flags&2?['#d77e4c','#994d3c','#e99d6d']:houses[seed%houses.length];
    const trim=accent[seed%6], roof=p.map((a,i)=>i%2?a-H:a);
    let cx=0,cy=0;
    for(let i=0;i<p.length-2;i+=2){
      cx+=roof[i];cy+=roof[i+1];
      const x=p[i],y=p[i+1],dx=p[i+2]-x,dy=p[i+3]-y;
      if(dx>=-.03) continue;
      const w=Math.hypot(dx,dy),lit=dy<0;
      g.save();g.transform(-dx/w,-dy/w,0,1,x,y);
      rect(lit?sun:shade,-w-.15,-H,w+.3,H);
      rect('#653c382b',-w,-H,w,1.65);
      rect('#49374145',-w,-1.45,w,1.45);
      if(w>4 && H>5){
        const floors=Math.max(1,Math.round(H/8.6)), fh=H/floors;
        const cols=Math.max(1,Math.floor(w/(tall?5.6:7.1))), step=w/cols;
        for(let f=0;f<floors;f++){
          const base=-f*fh, t=base-.78*fh;
          if(f){rect('#613e363d',-w,base,w,.7);rect('#fff0ce99',-w,base-.48,w,.48);}
          const shop=!f && (flags&16 || (old && seed%3===0)) && w>10;
          if(tall){
            rect(lit?'#538698':'#3a667e',-w+.85,t,w-1.7,fh*.62);
            rect(lit?'#96d6d3':'#71a1b2',-w+.85,t+fh*.33,w-1.7,fh*.24);
          }
          for(let j=0;j<cols;j++){
            const a=(seed+j*7+f*13)%17, door=!f&&j===Math.floor(cols/2);
            const u=-w+step*(j+.5),ww=step*(shop?.82:door?.56:.48);
            if(tall){rect('#e6e2cf',u,t,.48,fh*.62);continue;}
            const h=fh*(door||shop?.78:.48);
            const left=u-ww/2;
            rect(door?'#65413a':lit?'#37566a':'#334456',left,t,ww,h);
            if(s>=1){
              rect(door?'#9c6448':a<3?'#ffcf77':lit?'#7da9aa':'#587282',left+.38,t+1.1,ww-.65,h-1.3);
              if(!door)rect('#f7eacd',u,t,.35,h);
              if(a===4)rect(trim,left,t,ww,h*.6);
              rect('#51393877',left-.5,t-.25,ww+1,.9);
            }
            if(!door)rect('#fff1d6',left-.45,t+h,ww+.9,.65);
            if(f && seed%4===1 && w>10){
              rect('#53413977',u-step*.43,base,step*.86,1.1);
              rect(lit?white:'#d2cbc0',u-step*.43,base-1.75,step*.86,1.75);
              rect(trim,u-step*.43,base-2.05,step*.86,.5);
              if(s>=1 && a<8)oval('#5e9247',u,base-2.5,1.2,.9);
            }
          }
          if(shop){
            rect(trim,-w+.3,t-.2,w-.6,2.4);
            for(let a=-w+1;a<-1.8;a+=3.1)rect(white,a,t-.2,1.1,2.4);
          }
        }
      }
      line('#61453e88',.56,-w,-H,-w,0,0,0);
      g.restore();
    }
    cx/=p.length/2-1;cy/=p.length/2-1;
    if(old&&!heritage&&area<185&&H<25&&seed%3&&p.length<=14){
      const apex=cy-Math.min(10,Math.sqrt(area)*.72);
      for(let i=0;i<roof.length-2;i+=2){
        const [x,y,a,b]=roof.slice(i,i+4);
        poly(a<x?b<y?'#f2884a':'#d46237':'#b84b34',[x,y,a,b,cx,apex],'#99472f',.65);
        if(s>=1)for(let t=.1;t<.99;t+=.11)line('#ffe39955',.38,x+(a-x)*t,y+(b-y)*t,cx,apex);
      }
      return;
    }
    poly(top,roof,'#77574ca8',.8);
    if(area<26)return;
    const inner=roof.map((a,i)=>a+((i%2?cy:cx)-a)*Math.min(.25,1.35/Math.sqrt(area)));
    g.save();g.clip();
    poly(wash(cx-6,cy-9,12,17,'#bc886048','#ffecbe44'),inner,'#a67f653f',.8);
    g.restore();
    if(heritage||area<44||!g.isPointInPath((cx-X)*s+bleed,(cy-Y)*s+bleed))return;
    if(area>140 && seed%4){
      const x=cx-4,y=cy;
      poly('#51353e41',[x-5,y,x+5,y-3,x+12,y-2,x+5,y+4]);
      poly(shade,[x-6,y-6,x,y-3,x,y+3,x-6,y]);
      poly(sun,[x+6,y-6,x,y-3,x,y+3,x+6,y]);
      poly(white,[x-6,y-6,x,y-9,x+6,y-6,x,y-3],'#ad8569',.42);
    }
    if(seed%3){
      let x=cx+(area>140?4:0),y=cy+.6;
      oval('#483b4144',x+2,y,4.1,1.6);
      oval('#37404b',x,y,1.85,.86);
      rect('#37404b',x-1.85,y-3.6,3.7,3.6);
      rect('#637380',x-1.25,y-3.4,.85,3.4);
      oval('#7a8892',x,y-3.6,1.85,.83);
      oval('#37404b',x,y-3.9,.85,.42);
    }
    if(area>350&&seed%2){
      g.save();g.translate(cx+2,cy+5);g.transform(1,-.4,.6,.6,0,0);
      for(let i=0;i<4;i++){rect('#507285',i*3,0,2.7,4.5);rect('#95baba',i*3,2,2.7,.45);}
      g.restore();
    }
  }

  function tree([y,,seed,x,r,species]){
    const [deep,mid,lit,tip]=greens[species===1?3:seed%3];
    line('#865739',r*.24,x,y,x,y-r*1.35);
    y-=r*1.4;
    if(species===2){
      for(let i=-3;i<=3;i++){
        const dx=r*Math.sin(i*1.7),dy=r*Math.cos(i*1.7)*.74;
        poly(i%2?lit:deep,[x,y,x+dx*.5,y+dy*.5-4,x+dx,y+dy,x+dx*.5,y+dy*.5-1]);
      }
      return;
    }
    oval(deep,x,y+r*.21,r,r*.91);
    for(let i=0;i<7;i++){
      const a=i*2.4+seed,b=r*(.41+.21*Math.sin(i+seed)),u=x+Math.cos(a)*b,v=y+Math.sin(a)*b;
      oval(v>y?deep:mid,u,v,r*.52);
      oval(v>y?mid:lit,u-r*.08,v-r*.13,r*.43);
      if(s>=1)oval(v>y?lit:tip,u-r*.2,v-r*.33,r*.14);
    }
    oval(lit,x-r*.18,y-r*.22,r*.42);
    oval(tip,x-r*.31,y-r*.46,r*.21);
  }

  const visible=objects.filter(([y,k,,x,,,p])=>{
    if(k!=='b')return x>X-50&&x<X+span+50&&y>Y-45&&y<Y+span+55;
    let left=true,right=true,up=true,down=true;
    for(let i=0;i<p.length;i+=2){
      if(p[i]>X-x-12)left=false;
      if(p[i]<X+span+12)right=false;
      if(p[i+1]>Y-12)up=false;
      if(p[i+1]<Y+span+x+12)down=false;
    }
    return !(left||right||up||down);
  });
  if(transit){
    // Keep street surfaces legible under a route. Lower the city to
    // one storey, then paint the actual road/rail geometry on top.
    for(const item of visible){
      if(item[1]==='b'){
        const floor=item.slice();
        floor[3]=Math.min(9,floor[3]);
        house(floor);
      }else if(item[1]==='t')tree(item);
    }
    streets();
  }else{
  for(const [y,k,,x,r,,p] of visible){
    if(k==='b'){
      const dx=x*.63,dy=-x*.095;
      g.beginPath();path(p.map((v,i)=>v+(i%2?dy:dx)));
      for(let i=0;i<p.length-2;i+=2){
        const [a,b,c,d]=p.slice(i,i+4);
        if((c-a)*dy-(d-b)*dx>0)path([a,b,c,d,c+dx,d+dy,a+dx,b+dy]);
      }
      g.fillStyle='#65526240';g.fill();
    } else if(k==='t')oval('#3956534b',x+r*.63,y,r*1.1,r*.57);
  }
  for(const item of visible){
    const [y,k,seed,x,angle,type]=item;
    if(k==='b'){house(item);continue;}
    if(k==='t'){tree(item);continue;}
    if(k==='l'){
      line('#606468',.84,x,y,x,y-15,x+angle*3.5,y-16);
      line(white,1.1,x+angle*3.5,y-16,x+angle*6,y-16);
    } else if(k==='v'){
      g.save();g.translate(x,y);g.rotate(angle);
      const w=type==='bus'?10:type==='lorry'?8:type==='bike'?2.5:4;
      const h=type==='bike'?1.3:type==='auto'?2:2.65;
      const c=type==='auto'?'#ffc128':type==='bus'?'#e95938':seed%2?white:accent[seed%6];
      rect('#493f435c',-w+1,-h+2,2*w,h*2);rect(type==='auto'?'#228055':'#404b52',-w,-h,2*w,2*h);
      rect(c,-w,-h-1,2*w,h*1.62);rect('#405362',w*.44,-h-.85,w*.32,h*1.54);
      if(s>=1){rect('#202d39',-w*.74,h-.3,1.45,1);rect('#202d39',w*.53,h-.3,1.45,1);}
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
      oval('#855439',u,v+2,r,r*.48);oval(c,u,v-r*.2,r,r*.8);
      line('#a16a38',1.1,u,v-r,u,v-1.4*r);oval('#efa728',u,v-r*1.35,1.6);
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
      const w=bx-ax, slope=(by-ay)/w;
      g.transform(1,slope,0,1,0,0);
      line('#284e6555',53,14,18,w+14,18);
      for(let i=1;i<5;i++)rect('#a6947e',w*i/5-6,4,12,31);
      for(const x of [0,w]){
        oval('#967b68',x,0,31,42);
        oval('#f5d6a3',x,-5,30,40);
        for(let j=0;j<6;j++)oval('#609751',x+Math.sin(j)*24,Math.cos(j)*33-7,6);
      }
      line('#90776a',40,0,2,w,2);line(white,39,0,-2,w,-2);line('#daa479',32,0,-2,w,-2);
      const arch=t=>-15-52*Math.sin(Math.PI*t)**2-17*Math.sin(3*Math.PI*t)**2;
      for(let i=0;i<32;i++){
        const u=w*i/32,v=w*(i+1)/32,a=arch(i/32),b=arch((i+1)/32);
        poly(['#ea5339','#fbac32','#2aabae','#437db9','#f4773c'][Math.floor(i/2)%5],
          [u,a,v,b,v,b+24],white,1.7);
        poly(['#f04c36','#ffc73d','#14968f','#3985b5'][Math.floor(i/3)%4],
          [u,a,v,b,u,a+23],white,1.4);
        line(white,3.3,u,a,v,b);line(white,2,u,a,u,a+24,v,b+24);
        line(white,2.3,u,15,v,b+24);
        if(i%2===0)line(white,1.8,u,a+24,u,15);
      }
      line(white,3,0,14,w,14);
    } else if(slug==='narendra-modi-stadium'){
      oval('#966f5499',26,15,358,182);
      for(const [i,c] of ['#a59883','#e9873b','#327ba2','#88bc48','#66ae54'].entries())
        oval(c,0,0,350-i*44,175-i*22);
      for(let i=0;i<64;i++){
        const a=i*Math.PI/32,u=Math.sin(a),v=Math.cos(a)*.5;
        line('#f6e5cc',2,u*215,v*215,u*314,v*314);
        poly(i%2?white:'#dddaca',[u*350,v*350-23,Math.sin(a+.1)*350,Math.cos(a+.1)*175-23,u*283,v*283-27]);
      }
      rect('#ecd496',-30,-5,60,10);
    } else if(slug==='kankaria-lake'){
      g.translate(-x,-y);line('#957558',5,...extra);g.setLineDash([2,4]);line('#e4c8a3',6,...extra);g.setLineDash([]);
      g.translate(x,y);oval('#f8dfa6',0,0,90,46);oval('#77b458',0,0,83,41);
      oval('#f4e0ab',0,0,44,21);arches(-18,3,5,8,11);dome(0,-16,18);
    } else if(slug==='jama-masjid'){
      // Courtyard aligned to the two axes of the isometric ground plane.
      g.scale(1.42,.71);
      poly('#dfb979',[-119,0,-12,-108,120,0,12,108],ink);
      poly('#ffe6b6',[-96,0,-12,-85,96,0,12,85]);
      poly('#62a49f',[-17,0,0,-16,20,0,2,16],white,3);
      g.transform(1,1,0,1,-119,0);
      rect('#dda258',0,-44,119,44);arches(4,0,9,13,23);
      for(let j=0;j<5;j++)dome(12+j*23,-42,j===2?19:12);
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
    } else if(slug==='sidi-bashir-minars'){
      for(let a of [-15,15]){
        rect('#d18c49',a-5,-62,10,62);
        for(let i=1;i<5;i++)oval('#ffe29c',a,-i*13,8,3);
        dome(a,-63,6);
      }
    } else {
      const fort=slug==='bhadra-fort', gate=slug==='teen-darwaja',w=fort?108:gate?64:48;
      g.transform(1,.38,0,1,0,0);
      poly('#f4c981',[-w/2,-39, -w/2+24,-59,w/2+24,-59,w/2,-39], '#b47237');
      poly('#a36439',[w/2,-39,w/2+24,-59,w/2+24,-18,w/2,3]);
      rect('#cb8b51',-w/2,-39,w,42);
      for(let i=1;i<w/5;i++)rect('#f6c477',-w/2+i*5-2,-45,3,6);
      rect('#fdd08c',-w/2,-41,w,5);
      arches(-w/2+4,2,gate?3:5,(w-2)/(gate?3:5),gate?21:15);
      if(fort){
        for(let a of [-w/2,w/2]){
          rect(wash(a-14,0,28,0,'#ffcc82','#a96539'),a-14,-47,28,49);
          oval('#ffe19e',a,-47,15,7);oval('#a55c38',a,-47,11,4);
          for(let i=-2;i<=2;i++)rect('#efba72',a+i*6-2,-54,4,7);
        }
      }else if(!gate){for(let i=-1;i<=1;i++)dome(i*16,-43,i?8:12);}
    }
    g.restore();
  }
  icons.forEach(landmark);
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
