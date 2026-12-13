// A tile is a window onto the same drawing at every scale. All measurements
// and procedural seeds use world coordinates so adjacent tiles agree.
const cells = new Map();
async function cell(x,y) {
  const key = x+"_"+y;
  if (!cells.has(key)) {
    if (cells.size >= 24) cells.delete(cells.keys().next().value);
    cells.set(key, fetch('/atlas/'+key+'.bin?v=12').then(r => {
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
  streets();

  // Draw architectural details in the coordinate system of the mapped roof.
  // Each landmark is painted in depth order with the surrounding buildings.
  function mandir(cx,cy) {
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

  function house([,kind,seed,H,area,flags,p,holes=[]]){
    if(seed===2787014643)return stepwell(p);
    const jain=seed===4143270621, palace=seed===3365465342, station=seed===1807800676;
    const fort=seed===4022505316, mosque=seed===901603698, crypt=seed===458701046;
    const modern=seed===3784392426 || seed===2861909966;
    const old=flags&8, tall=flags&4, heritage=flags&1 || jain || palace || crypt || seed===2964731293;
    const hall=seed===3063038838, factory=flags&32, sac=seed===2814565240;
    // Mapped floor counts take priority over a guessed floor-to-floor height.
    const storeys=flags>>>8;
    const glass=sac || (tall && !hall && (flags&16));
    const [sun,shade,top]=station?['#f0be88','#b07050','#c0d8df']:
      modern?['#b45d3b','#753f34','#f1d7aa']:
      jain?['#fff6de','#d0b18e','#fff8e6']:
      palace?['#ffedca','#bf9981','#eed4ad']:
      hall?['#efe2c6','#ad9981','#f1e6ce']:
      factory?['#dacbb6','#a09483','#d7dee0']:
      sac?['#f1d9ae','#b97850','#f4ebcd']:
      heritage?['#f1bb71','#bc804a','#ffdd97']:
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
      if((heritage && seed!==1099545035 && w>4) || station || modern){
        const n=Math.max(1,Math.round(w/(station?14:modern?12:7.6))),k=w/n;
        const levels=station?2:modern?3:Math.max(1,Math.round(H/17)),dh=H/levels;
        for(let f=0;f<levels;f++){
          const y=-f*dh;
          for(let j=0;j<n;j++){
            const u=-w+(j+.5)*k,r=k*(station?.37:modern?.42:.315);
            const tint=station||modern?'#2d4c5c':lit?'#764d39':'#513b37';
            rect(tint,u-r,y-dh*.59,r*2,dh*.53);
            if(!modern&&!station){
              oval(tint,u,y-dh*.59,r,Math.min(dh*.26,r*1.12));
              rect('#ffe2b3',u-k*.5,y-dh*.7,k*.085,dh*.64);
              if(mosque||crypt){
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
            rect(lit?'#538698':'#3a667e',-w+.85,t,w-1.7,fh*.62);
            rect(lit?'#96d6d3':'#71a1b2',-w+.85,t+fh*.33,w-1.7,fh*.24);
          }
          for(let j=0;j<cols;j++){
            const a=(seed+j*7+f*13)%17, door=!f&&j===Math.floor(cols/2);
            const u=-w+step*(j+.5),ww=step*(shop?.82:door?.56:.48);
            if(glass){rect('#e6e2cf',u,t,.48,fh*.62);continue;}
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
            if(f && (tall || seed%4===1) && w>10){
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
    if(!holes.length&&old&&!heritage&&area<185&&H<25&&seed%3&&p.length<=14){
      const apex=cy-Math.min(10,Math.sqrt(area)*.72);
      for(let i=0;i<roof.length-2;i+=2){
        const [x,y,a,b]=roof.slice(i,i+4);
        poly(a<x?b<y?'#f2884a':'#d46237':'#b84b34',[x,y,a,b,cx,apex],'#99472f',.65);
        if(s>=1)for(let t=.1;t<.99;t+=.11)line('#ffe39955',.38,x+(a-x)*t,y+(b-y)*t,cx,apex);
      }
      return;
    }
    const wells=holes.map(r=>r.map((a,i)=>i%2?a-H:a));
    shape(roof,wells);
    g.fillStyle=top;g.fill('evenodd');g.strokeStyle='#77574ca8';g.lineWidth=.8;g.stroke();
    const inside=g.isPointInPath((cx-X)*s+bleed,(cy-Y)*s+bleed,'evenodd');
    if(area<26)return;
    const inner=roof.map((a,i)=>a+((i%2?cy:cx)-a)*Math.min(.25,1.35/Math.sqrt(area)));
    g.save();g.clip("evenodd");
    poly(wash(cx-6,cy-9,12,17,'#bc886048','#ffecbe44'),inner,'#a67f653f',.8);
    g.restore();
    for(const ring of wells){
      g.save();poly('#e5c597',ring);g.clip();
      // A vertical wall projects downward from every inner roof edge.
      for(let i=0;i<ring.length-2;i+=2){
        const a=ring[i],b=ring[i+1],c=ring[i+2],d=ring[i+3];
        poly((c-a)*(d-b)>0?shade:'#ba9171',[a,b,c,d,c,d+H,a,b+H],'#8f694c',.6);
        line('#f6d49b',1.4,a,b+2,c,d+2);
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
    if(sac)return spaceCentre(cx,cy);
    if(jain)return jainShrine(cx,cy);
    if(crypt)return royalTomb(cx,cy);
    if(mosque){
      for(const i of [-1,0,1])pavilion(cx+15*i,cy+i*2,i?5:7);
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
    if(area>140 && seed%4 && fitsRoof(cx-4,cy,6,3)){
      const x=cx-4,y=cy;
      poly('#51353e41',[x-5,y,x+5,y-3,x+12,y-2,x+5,y+4]);
      poly(shade,[x-6,y-6,x,y-3,x,y+3,x-6,y]);
      poly(sun,[x+6,y-6,x,y-3,x,y+3,x+6,y]);
      poly(white,[x-6,y-6,x,y-9,x+6,y-6,x,y-3],'#ad8569',.42);
    }
    if(seed%3 && fitsRoof(cx+(area>140?4:0),cy+.6,2,1)){
      let x=cx+(area>140?4:0),y=cy+.6;
      oval('#483b4144',x+2,y,4.1,1.6);
      oval('#37404b',x,y,1.85,.86);
      rect('#37404b',x-1.85,y-3.6,3.7,3.6);
      rect('#637380',x-1.25,y-3.4,.85,3.4);
      oval('#7a8892',x,y-3.6,1.85,.83);
      oval('#37404b',x,y-3.9,.85,.42);
    }
    if(area>350&&seed%2&&fitsRoof(cx+9,cy+4,7,4)){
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
      if(p[i+1]<Y+span+x+25)down=false;
    }
    return !(left||right||up||down);
  });
  for(const [y,k,seed,x,r,,p] of visible){
    if(k==='b'){
      if(seed===2787014643)continue;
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
      g.transform(1,fort?.477:.38,0,1,0,0);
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
  // These two landmarks are now integrated with their surveyed roofs.
  for(const icon of icons)if(icon[0]!=='bhadra-fort'&&icon[0]!=='sidi-saiyyed-mosque')landmark(icon);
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
