// Print-only details. A lane marker or a little illustration attached to a
// leader is intentionally distinct from an actual building in the atlas.
function illustrateGuide(g, w, h, scale, left, top, place, ref) {
  const slug=place.slug;
  const feature={
    'rani-sipri-mosque':'sipri','muhafiz-khan-mosque':'muhafiz','amrit-varshini-vav':'well',
    'fernandez-bridge':'books','bhatiyar-gali':'grill','chandravilas':'jalebi',
    'lucky-tea-stall':'chai','das-khaman':'khaman','raipur-bhajiya':'gota',
    'oshwal-breakfast':'jalebi','agashiye':'thali','gordhan-thal':'thali',
    'kandoi-bhogilal':'mithai','law-garden-khau-gali':'mirror','hl-college-road':'roll',
    'induben-khakhrawala':'khakhra','new-irani-restaurant':'chai','ambica-dalvada':'vada'
  }[slug];
  if(!feature && ref.kind!=='street')return;
  const unit=w/800;
  const x=(place.x*scale-left)/unit,y=(place.y*scale-top)/unit;
  const teal='#104542',gold='#ffc564',milk='#fffae9',dark='#803d24',leaf='#389955';
  g.save();g.scale(unit,unit);g.lineJoin=g.lineCap='round';
  function line(c,t,...pts){
    g.beginPath();g.moveTo(pts[0],pts[1]);
    for(let j=2;j<pts.length;j+=2)g.lineTo(pts[j],pts[j+1]);
    g.strokeStyle=c;g.lineWidth=t;g.stroke();
  }
  function oval(c,x,y,r,k=r){
    g.beginPath();g.ellipse(x,y,r,k,0,0,Math.PI*2);g.fillStyle=c;g.fill();
  }
  function box(c,x,y,w,h){g.fillStyle=c;g.fillRect(x,y,w,h);}
  if(ref.kind==='street' && ref.line){
    const path=ref.line.flatMap(([u,v])=>[(u*.5*scale-left)/unit,(v*.5*scale-top)/unit]);
    line('#fff9e9d9',15,...path);line('#117d70',9,...path);
  }
  if(feature){
    const u=571,v=159;
    line(milk,9,x,y,x,y-26,u,v);
    line(teal,4,x,y,x,y-26,u,v);
  }
  oval('#194a4433',x,y,32);oval(milk,x,y,15);oval(teal,x,y,10);oval(gold,x,y,4);
  if(!feature){g.restore();return;}
  g.translate(571,159);
  oval('#54332341',4,9,106);oval(milk,0,0,106);oval(teal,0,0,99);
  for(let i=0;i<40;i++)oval('#efbb65',91*Math.cos(i*Math.PI/20),91*Math.sin(i*Math.PI/20),1.15);
  oval('#0a3432',2,44,63,10);
  if(feature==='sipri'||feature==='muhafiz'){
    const open=feature==='sipri';
    for(const j of [-1,0,1]){
      oval('#edaf64',j*32,-19,17,17);line(gold,2,j*32,-38,j*32,-44);
      box('#744130',j*32-16,-14,32,54);
    }
    box('#fae4ac',-50,-20,100,7);box('#d3864c',-51,-13,102,4);
    for(let i=-2;i<=2;i+=open?1:2){
      const a=i*(open?20:16);
      if(open){
        box('#fac275',a-4,-8,8,50);box(milk,a-3,-8,2,50);box('#e69c5e',a-7,-8,14,6);
      }else{
        box('#eeb977',a-16,-9,32,51);
        g.beginPath();g.moveTo(a-12,41);g.lineTo(a-12,18);
        g.quadraticCurveTo(a-12,9,a,2);g.quadraticCurveTo(a+12,9,a+12,18);
        g.lineTo(a+12,41);g.fillStyle='#774635';g.fill();g.strokeStyle='#fff0c4';g.lineWidth=2;g.stroke();
      }
    }
    for(const j of [-1,1]){
      const x=52*j;
      for(let i=0;i<5;i++){
        const y=42-i*20,k=(open?8:12)-i;
        box('#d58a4c',x-k,y-20,k*2,20);box('#ffe5a4',x-k+1,y-20,k*.68,20);box('#f6be78',x-k-2,y-2,k*2+4,4);
      }
      oval(gold,x,-58,6,6);line(milk,2,x,-60,x,-68);
    }
    box('#ffdd92',-64,41,128,5);box('#c48240',-68,46,136,4);
  }else if(feature==='well'){
    line('#d99151',48,-46,35,32,35,32,-45);
    line('#693f37',33,-46,35,32,35,32,-45);
    for(let j=0;j<8;j++){
      line('#ffd48c',4,-56+j*9,20,-56+j*9,50);
      line('#edbf7d',4,17,-39+j*7,47,-39+j*7);
    }
    oval('#f1b765',32,-41,27);oval('#91573c',32,-41,21);oval('#55bebb',32,-41,15);
  }else if(feature==='books'){
    for(let i=0;i<5;i++){
      const x=-51+8*Math.sin(i*2),y=38-i*21;
      box(['#e67844',gold,'#37a49e','#c04e31',gold][i],x,y-12,100,20);
      box(milk,x+12,y-9,88,13);line('#e5cba6',2,x+14,y-2,x+95,y-2);
    }
  }else if(feature==='mirror'){
    for(let j=0;j<4;j++){
      const r=23+j*10;
      line([gold,'#e75247','#2cb5ad','#ff944c'][j],14,-r,j*18-26,0,j*18-17,r,j*18-26);
      for(let i=-2;i<=2;i++)oval(milk,i*r*.41,j*18-17-Math.abs(i)*4,3);
    }
    line(gold,3,-20,-31,-24,-60);line(gold,3,20,-31,24,-60);
  }else{
    oval('#a08d73',0,20,68,35);oval(milk,0,15,68,35);oval('#e5cda8',0,15,58,28);
    if(feature==='chai'){
      oval(milk,31,2,20,18);oval(teal,31,2,12,10);
      oval('#ffdfa3',-10,9,36,23);box(milk,-46,-14,72,28);
      oval('#fff6db',-10,-14,36,14);oval('#b15021',-10,-14,30,10);oval('#db752c',-10,-12,27,7);
      for(const x of [-23,-5,11])line('#fff4cb',3,x,-34,x-3,-45,x+2,-56);
    }else if(feature==='thali'){
      for(let j=0;j<7;j++){
        const u=Math.cos(j*2*Math.PI/7)*45,v=15+Math.sin(j*2*Math.PI/7)*22;
        oval(dark,u,v,15,10);oval(milk,u,v-4,15,10);
        oval(['#dd6036','#ffd042',leaf,'#c67c30','#ffac15','#d63d20','#69a644'][j],u,v-4,12,7);
      }
      oval('#a4582b',0,15,22,13);oval(gold,0,11,23,13);oval(milk,2,8,18,10);
    }else if(feature==='khakhra'){
      for(let i=0;i<6;i++){
        oval(dark,0,18-5*i,47,22);oval('#f2aa39',0,15-5*i,47,21);
      }
      for(let i=1;i<=40;i++)oval('#a84c19',41*Math.sin(i)*Math.sqrt(i/42),-11+17*Math.cos(i)*Math.sqrt(i/42),1.65);
    }else if(feature==='grill'||feature==='roll'){
      for(const j of [-1,0,1]){
        const y=j*12;
        line(milk,3,-39,29+y,40,y-23);
        if(feature==='roll')line(j?gold:milk,16,-29,23+y,29,y-16);
        else for(let i=-2;i<=2;i++)oval(i===0?leaf:'#d45627',i*13,3+y-i*8,9,8);
      }
    }else if(feature==='jalebi'){
      for(let j=-2;j<=2;j++)line('#fcb445',9,-42,12+j*7,-21,-4+j*7,23,-12+j*7);
      for(const [x,y] of [[-14,16],[24,-2],[22,25]]){
        const pts=[];
        for(let i=0;i<108;i++)pts.push(x+.19*i*Math.sin(i*.17),y+.13*i*Math.cos(i*.17));
        line('#ae3615',8,...pts);line('#f1721b',6,...pts);line('#ffb633',2,...pts);
      }
    }else{
      for(const [x,y] of [[-24,-21],[5,-24],[33,-9],[-37,0],[-9,9],[21,13]]){
        if(feature==='khaman'||feature==='mithai'){
          box('#c77723',x-13,y,28,24);box(feature==='khaman'?'#ffdc35':'#eaa84e',x-13,y-2,28,13);
          for(const k of [-1,0,1])oval(k?leaf:milk,x+6*k,y+4+Math.sin(x*k)*3,3,1.5);
        }else{
          oval(dark,x,y+13,16,15);oval(feature==='gota'?'#ca6424':'#e79429',x,y+10,16,14);
          for(let i=0;i<7;i++)oval(i%2?gold:leaf,x+9*Math.cos(i),y+9+8*Math.sin(i),2,1.8);
        }
      }
      line(leaf,5,-42,27,-22,29,-8,23);
    }
  }
  g.restore();
}
