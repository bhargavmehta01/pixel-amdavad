// Keep discovery, navigation, and map settings accessible without covering the city.
(() => {
  const app=window.paApp, {v,toolEls:tools}=app;
  const $=s=>document.querySelector(s);
  const pick=(en,gu)=>app.lang==="gu"?gu:en;
  const menu=$(".tools"), rail=$(".rail"), bar=$(".explore"), actions=$(".actions"), panel=$("#daily");
  const translations=[];
  function button(parent, en,gu,svg,fn,label=false){
    const b=document.createElement("button");
    b.type="button"; b.className="tool";
    b.innerHTML=svg+(label?"<span></span>":"");
    b.addEventListener("click",fn);
    const translate=()=>{
      b.title=pick(en,gu); b.setAttribute("aria-label",b.title);
      if(label)b.querySelector("span").textContent=b.title;
    };
    if(parent!==panel)translations.push(translate);translate();
    parent.append(b);return b;
  }
  const symbol=path=>'<svg viewBox="0 0 24 24"><path d="'+path+'"/></svg>';
  actions.append(tools.lang,tools.share);
  const more=button(actions,"More","વધુ",symbol("M4 6h16M4 12h16M4 18h16"),()=>reveal(menu.hidden),true);
  more.setAttribute("aria-controls","toolbox");
  function reveal(show){
    menu.hidden=!show;more.setAttribute("aria-expanded",String(show));
  }
  reveal(false);
  menu.addEventListener("click",e=>{if(e.target.closest("button"))reveal(false);});
  document.addEventListener("pointerdown",e=>{if(!e.target.closest(".tools,.actions"))reveal(false);});
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!panel.hidden){end();e.stopPropagation();return;}
    if(e.key==="Escape"&&!menu.hidden){reveal(false);more.focus();e.stopPropagation();}
  },true);
  bar.append(tools.places,tools.trails,tools.dice);
  const daily=button(bar,"Daily Kite","આજનો પતંગ",'<img src="/favicon.svg" alt="">',toggleDaily,true);
  daily.id="play";
  button(rail,"Zoom in","મોટું કરો",symbol("M4 12h16M12 4v16"),()=>zoom(1.7));
  button(rail,"Zoom out","નાનું કરો",symbol("M4 12h16"),()=>zoom(1/1.7));
  function zoom(factor){v.viewport.zoomBy(factor);v.viewport.applyConstraints();}
  button(rail,"City view","શહેર જુઓ",symbol("M12 2v4m0 12v4M2 12h4m12 0h4M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M10 12h4"),()=>{
    app.closeDock();app.closePlaces();
    const [x,y]=app.ll2px(72.574,23.027);
    app.flyTo(x,y,Math.max(2.8,innerWidth<720?5:2.8));
  });
  rail.append(tools.mood,tools.labels,tools.layer);
  button(rail,"Hide controls","નકશો જુઓ",symbol("M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0"),()=>{
    document.body.classList.add("focus");
    app.toast(pick("Tap the map to bring controls back","મેનૂ પાછું લાવવા નકશા પર ટૅપ કરો"));
  });
  for(const el of [tools.share,tools.labels,tools.mood,tools.layer]){
    const update=()=>el.setAttribute("aria-label",el.title);
    translations.push(update);update();
  }
  const observer=new ResizeObserver(()=>app.declutter());
  for(const el of [bar,rail,actions,$(".dock"),$(".strip"),panel,$(".brand")])observer.observe(el);

  // Each day has one destination and one kite position, shared across devices.
  const clues=[
    ["atal-bridge","My steel wings stretch across the Sabarmati. I borrowed my colours from Uttarayan.","સાબરમતી પર મારી પાંખો ફેલાયેલી છે. મારા રંગો ઉત્તરાયણ પાસેથી લીધા છે."],
    ["kankaria-lake","A little train circles me. An island garden sits in my middle.","નાની ટ્રેન મારી ફરતે ફરે છે. મારી વચ્ચે ટાપુ પર બગીચો છે."],
    ["teen-darwaja","Three arches, one gateway. Look east of Bhadra Fort.","એક દરવાજો, ત્રણ કમાનો. ભદ્રના કિલ્લાની પૂર્વે શોધો."],
    ["narendra-modi-stadium","Six runs can bring this enormous bowl in Motera to its feet.","મોટેરામાં એક છગ્ગો હજારો લોકોને ઊભા કરી દે છે."],
    ["manek-chowk","By day, silver and gold. By night, the sizzle of a dosa on a tawa.","દિવસે સોના ચાંદીની ચમક, રાત્રે તવા પર ઢોસાનો સળવળાટ."],
    ["sabarmati-ashram","On the riverbank, a spinning wheel remembers the start of the Salt March.","નદીકાંઠે એક ચરખો દાંડીકૂચની શરૂઆત યાદ કરે છે."],
    ["sidi-saiyyed-mosque","Find a tree that grows in stone. Look for a carved window near Lal Darwaja.","પથ્થરમાં ઊગેલું વૃક્ષ શોધો. લાલ દરવાજા પાસેની જાળીમાં જુઓ."],
    ["iim-ahmedabad","Round openings cut through red brick on a campus in Vastrapur.","વસ્ત્રાપુરના કેમ્પસમાં લાલ ઈંટોની દીવાલોમાં ગોળ બારીઓ છે."],
    ["bhadra-fort","The old citadel takes you back to the founding of the city in 1411.","શહેરની સ્થાપના વખતે ૧૪૧૧માં બંધાયેલો કિલ્લો શોધો."],
    ["law-garden","Look for embroidered skirts and tiny mirrors at the evening market beside the park.","બગીચા પાસેના સાંજના બજારમાં ભરતકામવાળા ચણિયા અને આભલા શોધો."]
  ];
  const localDay=()=>Math.floor((Date.now()+19800000)/86400000);
  let day,place,target,won,hint,catcher;
  function toggleDaily(){
    if(!panel.hidden){end();return;}
    if(!app.data)return;
    app.closeDock();app.closePlaces();
    day=localDay();
    const slug=clues[day%clues.length][0];
    place=app.data.places.find(p=>p.slug===slug);
    target=app.toVp(place.x+(day%2?1:-1)*(58+day%42),place.y+45+day%26);
    hint=0;won=false;
    try{won=localStorage.getItem("pa-kite")===String(day);}catch{}
    if(!won){
      catcher=document.createElement("button");
      catcher.className="patang";
      catcher.innerHTML='<img src="/favicon.svg" alt="">';
      catcher.setAttribute("aria-label",pick("Catch the kite","પતંગ પકડો"));
      catcher.onclick=win;
      catcher.addEventListener("keydown",e=>e.stopPropagation());
      v.addOverlay({element:catcher,location:target,placement:OpenSeadragon.Placement.CENTER});
      new OpenSeadragon.MouseTracker({element:catcher,clickHandler:win});
      checkScale();
    }
    daily.setAttribute("aria-pressed","true");
    panel.hidden=false;render();
  }
  document.addEventListener("click",e=>{
    if(!panel.hidden && e.target.closest(".pin,.results,.explore button:not(#play),.tools button"))end();
  },true);
  function checkScale(){
    if(catcher)catcher.classList.toggle("near",v.viewport.getZoom(true)*innerWidth/app.LOGICAL_W>=.65);
  }
  v.addHandler("update-viewport",checkScale);
  function end(){
    panel.hidden=true;daily.setAttribute("aria-pressed","false");
    if(catcher)v.removeOverlay(catcher);
    catcher=null;
  }
  function win(){
    if(won||!catcher||!catcher.classList.contains("near"))return;
    if(day!==localDay()){end();toggleDaily();return;}
    won=true;v.removeOverlay(catcher);catcher=null;
    try{localStorage.setItem("pa-kite",String(day));}catch{}
    render();
    if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
      for(let i=0;i<14;i++){
        const c=document.createElement("i");
        c.className="confetti";c.style.background=["#ffb537","#f56646","#19aba1"][i%3];panel.append(c);
        const a=2*Math.PI*i/14;
        c.animate([{transform:"translate(0,0)"},{transform:"translate("+Math.cos(a)*150+"px,"+Math.sin(a)*140+"px) rotate(270deg)",opacity:0}],{duration:850,easing:"ease-out"}).onfinish=()=>c.remove();
      }
    }
  }
  function render(){
    const name=app.lang==="gu"?place.gu:place.name;
    const [,en,gu]=clues[day%clues.length];
    panel.innerHTML='<strong></strong><p></p><small></small>';
    $("#daily strong").textContent=won?pick("Kai po che!","કાઈ પો છે!"):pick("Find today’s patang","આજનો પતંગ શોધો");
    $("#daily p").textContent=won?name:pick(en,gu);
    $("#daily small").textContent=won?pick("A new clue arrives at midnight in Amdavad.","અમદાવાદમાં મધરાતે નવો સંકેત મળશે."):pick("Zoom in and tap the colourful kite.","નકશો મોટો કરીને રંગીન પતંગ પર ટૅપ કરો.");
    button(panel,"Close","બંધ કરો",app.ICONS.x,end);
    if(won)button(panel,"Visit this place","સ્થળ જુઓ","",()=>{end();app.openPlace(place);},true);
    else button(panel,hint?"Take me closer":"Give me a hint",hint?"નજીક લઈ જાઓ":"સંકેત આપો","",()=>{
      app.closeDock();app.closePlaces();
      if(hint)app.flyTo(target.x*app.LOGICAL_W,target.y*app.LOGICAL_W,1.6*app.LOGICAL_W/innerWidth);
      else app.flyTo(place.x,place.y,app.LOGICAL_W/Math.min(1500,innerWidth*1.3));
      hint++;render();
    },true);
  }
  addEventListener("pa-lang-change",()=>{
    translations.forEach(fn=>fn());if(!panel.hidden)render();
  });
})();
