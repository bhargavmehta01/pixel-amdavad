/**
 * Pixel Amdavad — Interactive Fun & Community Features
 * 1. Surprise Me (D): random landmark/secret flight with local tidbit
 * 2. 10 Amdavad Secrets Hunt (H): interactive scavenger hunt across icons & hidden gems
 * 3. Postcard Snapshot (C): framed 'Greetings from Pixel Amdavad' PNG export
 * 4. Ambient Amdavad Soundscape (S): muted-by-default Web Audio breeze/chime/weather reactivity
 */
(() => {
  const app = window.paApp;
  const v = window.viewer;
  if (!app || !v) return;

  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem(k) || JSON.stringify(d)); } catch { return d; } },
    set: (k, val) => { try { localStorage.setItem(k, JSON.stringify(val)); } catch {} },
  };

  // ==================== 1. 10 AMDAVAD SECRETS SCAVENGER HUNT ====================
  const SECRETS = [
    {
      id: "lucky-tea",
      lng: 72.5784, lat: 23.0253,
      en: "Lucky Tea Stall Among Centuries-Old Graves",
      gu: "લકી ટી સ્ટોલ — કબરો વચ્ચે ચા અને મસ્કા બન",
      clueEn: "Near Lal Darwaja where morning chai meets stone tombs & MF Husain art.",
      clueGu: "લાલ દરવાજા પાસે જ્યાં સવારની ચા ઐતિહાસિક કબરો વચ્ચે પીવાય છે.",
      storyEn: "Founded in the 1950s around centuries-old graves preserved inside the café floor, Lucky Restaurant is Ahmedabad's most unforgettable maska-bun & cutting chai ritual.",
      storyGu: "૧૯૫૦ના દાયકામાં સ્થપાયેલું લકી રેસ્ટોરન્ટ તેની અંદર સચવાયેલી કબરો વચ્ચે ગરમાગરમ મસ્કા બન અને ચા માટે વિશ્વભરમાં જાણીતું છે.",
    },
    {
      id: "manek-chowk",
      lng: 72.588952, lat: 23.02318,
      en: "Manek Chowk After Midnight",
      gu: "માણેક ચોક — અડધી રાતનો ખાણીપીણીનો દરબાર",
      clueEn: "Silver & gold bazaar by day; sizzling Gwalior dosa & pav bhaji after 10 PM.",
      clueGu: "દિવસે સોના-ચાંદીનું બજાર અને રાત્રે ૧૦ પછી ખાણીપીણીનો મેળો.",
      storyEn: "Named after 15th-century saint Baba Maneknath, this square transforms seamlessly from cows & bullion stalls at noon to a crackling open-air kitchen past 2 AM.",
      storyGu: "૧૫મી સદીના સંત બાબા માણેકનાથના નામ પરથી ઓળખાતો આ ચોક રાત્રે અમદાવાદનું હૃદય બની જાય છે.",
    },
    {
      id: "teen-darwaja",
      lng: 72.584555, lat: 23.024349,
      en: "The Eternal Diya of Teen Darwaja",
      gu: "ત્રણ દરવાજા — ૬૦૦ વર્ષથી અખંડ દીવો",
      clueEn: "Three sandstone arches where an oil lamp never goes out.",
      clueGu: "ત્રણ ભવ્ય કમાનો જ્યાં સદીઓથી દીવો પ્રજ્વલિત રહે છે.",
      storyEn: "Built in 1415 by Sultan Ahmad Shah I, a small alcove inside Teen Darwaja houses a diya lit continuously to honor Goddess Lakshmi's promise of prosperity to the city.",
      storyGu: "૧૪૧૫માં સુલતાન અહમદ શાહે બંધાવેલા ત્રણ દરવાજાના ગોખલામાં દેવી લક્ષ્મીની સ્મૃતિમાં અખંડ દીવો સદીઓથી પ્રજ્વલિત છે.",
    },
    {
      id: "sidi-saiyyed",
      lng: 72.58101, lat: 23.02702,
      en: "Tree of Life Stone Jali (1573)",
      gu: "સીદી સૈયદની જાળી — અમદાવાદનું પ્રતીક",
      clueEn: "Intricate carved yellow-sandstone palm lattice facing Lal Darwaja.",
      clueGu: "લાલ દરવાજા પાસે પીળા પથ્થરમાં કોતરેલી જગપ્રસિદ્ધ જાળી.",
      storyEn: "Hand-carved from single sandstone slabs in 1573, its intertwined palm & tree filigree became the iconic emblem of both IIM Ahmedabad and our header mark.",
      storyGu: "૧૫૭૩માં એક જ પથ્થરમાંથી કોતરેલી આ જાળી આજે IIM અમદાવાદ અને શહેરની ઓળખનું પ્રતીક છે.",
    },
    {
      id: "kankaria-train",
      lng: 72.6012, lat: 23.0085,
      en: "Atal Express Loop Around Kankaria",
      gu: "કાંકરિયા તળાવની અટલ એક્સપ્રેસ ટોય ટ્રેન",
      clueEn: "A circular 1451 lake where a cheerful mini train loops the promenade.",
      clueGu: "૧૪૫૧ના ગોળાકાર તળાવની ફરતે દોડતી નાની ટોય ટ્રેન.",
      storyEn: "Look at Kankaria's promenade to spot the red-and-blue Atal Express gliding past Nagina Wadi island pavilion!",
      storyGu: "નગીના વાડી પાસે ગોળાકાર તળાવ કિનારે ફરતી અટલ એક્સપ્રેસ ટોય ટ્રેન અમદાવાદીઓની પ્રિય યાદ છે.",
    },
    {
      id: "raipur-kites",
      lng: 72.5892, lat: 23.0241,
      en: "Patang Terraces of Khadia & Raipur",
      gu: "ખાડિયા-રાયપુરની અગાસીઓ અને ઉત્તરાયણ",
      clueEn: "Narrow pol lanes whose terraces fill with 'Kai Po Che!' every January 14.",
      clueGu: "સાંકડી પોળો જ્યાં ૧૪ જાન્યુઆરીએ 'કાઈ પો છે!' નો ગુંજારવ થાય છે.",
      storyEn: "During Uttarayan night, glowing tukkal lanterns drift above tightly packed Walled City terraces stocked with undhiyu, jalebi, and chikki.",
      storyGu: "ઉત્તરાયણની રાત્રે ખાડિયા-રાયપુરની અગાસીઓ પર તુક્કલ, ઊંધિયું અને જલેબીની મોજ જામે છે.",
    },
    {
      id: "iima-arches",
      lng: 72.5364, lat: 23.0329,
      en: "Louis Kahn's Red Brick Arches at IIMA",
      gu: "IIM અમદાવાદની લાલ ઈંટોની કમાનો",
      clueEn: "Monumental exposed red brick & circular cutouts in Vastrapur.",
      clueGu: "વસ્ત્રાપુરમાં આવેલી વિશ્વપ્રસિદ્ધ લાલ ઈંટોની ભવ્ય રચના.",
      storyEn: "Architect Louis Kahn's 1961–74 masterwork channels Ahmedabad breezes through dramatic geometric brick cylinders and sun-washed courtyards.",
      storyGu: "લુઈ કાનની ડિઝાઇન કરેલી આ લાલ ઈંટોની કમાનો અને ગોળાકાર ઝરૂખા શહેરની આધુનિક સ્થાપત્ય કલાનો નમૂનો છે.",
    },
    {
      id: "hriday-kunj",
      lng: 72.5806, lat: 23.0607,
      en: "Gandhi's Charkha at Hriday Kunj",
      gu: "સાબરમતી આશ્રમ — હૃદયકુંજ",
      clueEn: "Quiet riverside cottage on Ashram Road where the Dandi March began.",
      clueGu: "આશ્રમ રોડ પર સાબરમતી કિનારે જ્યાંથી દાંડી કૂચની શરૂઆત થઈ.",
      storyEn: "Mahatma Gandhi lived in this understated clay-tiled pavilion from 1918 to 1930 beside old neem trees overlooking the Sabarmati.",
      storyGu: "૧૯૧૮ થી ૧૯૩૦ સુધી ગાંધીજીનું નિવાસસ્થાન રહેલું હૃદયકુંજ આજે પણ શાંતિનો અનુભવ કરાવે છે.",
    },
    {
      id: "law-garden",
      lng: 72.5612, lat: 23.0257,
      en: "Mirror-Work & Khau Gali at Law Garden",
      gu: "લૉ ગાર્ડન — ચણિયાચોળી અને ખાઉ ગલી",
      clueEn: "Twinkling Navratri embroidery stalls beside Happy Street's food carts.",
      clueGu: "નવરાત્રીના ભરતકામ અને હેપ્પી સ્ટ્રીટની ખાણીપીણીનું બજાર.",
      storyEn: "Evenings turn Law Garden's perimeter into a kaleidoscope of handmade Kutch embroidery, bandhani dupattas, and sizzling street snacks.",
      storyGu: "સાંજ પડતા જ અહીં કચ્છી ભરતકામ, બાંધણી અને સ્વાદિષ્ટ નાસ્તાની રોનક જોવા મળે છે.",
    },
    {
      id: "atal-cruise",
      lng: 72.57556, lat: 23.0164,
      en: "Atal Bridge & Akshar River Cruise",
      gu: "અટલ બ્રિજ અને અક્ષર રિવર ક્રૂઝ",
      clueEn: "The kite-colored pedestrian span over the blue Sabarmati water.",
      clueGu: "સાબરમતી નદી પર પતંગ જેવા રંગબેરંગી આકારનો ચાલવાનો પુલ.",
      storyEn: "Inaugurated in 2022, its swooping white steel trusses echo Gujarat's Uttarayan kites while boats cruise below.",
      storyGu: "ઉત્તરાયણના પતંગથી પ્રેરિત સફેદ ટ્રસ ડિઝાઇન ધરાવતો અટલ બ્રિજ અને નીચે તરતી રિવર ક્રૂઝ આધુનિક અમદાવાદનું ગૌરવ છે.",
    },
  ];

  let foundIds = store.get("pa-secrets-v1", []);
  if (!Array.isArray(foundIds)) foundIds = [];
  let secretsOn = false;
  const secretPins = [];

  // Badge on Secrets button
  function updateSecretBadge() {
    const btn = app.toolEls.secrets;
    if (!btn) return;
    let badge = btn.querySelector(".tool-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "tool-badge";
      btn.appendChild(badge);
    }
    badge.textContent = `${foundIds.length}/${SECRETS.length}`;
    badge.classList.toggle("done", foundIds.length >= SECRETS.length);
  }

  function clearSecretPins() {
    while (secretPins.length) v.removeOverlay(secretPins.pop());
  }

  function discoverSecret(sec, fromClick = true) {
    const gu = app.lang === "gu";
    const wasNew = !foundIds.includes(sec.id);
    if (wasNew) {
      foundIds = [...foundIds, sec.id];
      store.set("pa-secrets-v1", foundIds);
      updateSecretBadge();
      playChime();
    }
    const [sx, sy] = app.ll2px(sec.lng, sec.lat);
    app.flyTo(sx, sy, app.LOGICAL_W / 720);
    if (wasNew && foundIds.length === SECRETS.length) {
      app.toast(gu ? "અભિનંદન! તમે બધા ૧૦ અમદાવાદ રહસ્યો શોધી લીધા — પક્કા અમદાવાદી!" : "10/10 Secrets Discovered — Pakka Amdavadi!", 4200);
    } else if (wasNew) {
      app.toast(`${gu ? "નવું રહસ્ય મળ્યું" : "Secret Discovered"} (${foundIds.length}/10): ${gu ? sec.gu : sec.en}`, 3200);
    }
    if (secretsOn || fromClick) renderSecretsDock(sec.id);
  }

  function renderSecretPins() {
    clearSecretPins();
    if (!secretsOn || !app.data) return;
    for (const sec of SECRETS) {
      const [sx, sy] = app.ll2px(sec.lng, sec.lat);
      const isFound = foundIds.includes(sec.id);
      const el = document.createElement("div");
      el.className = `secret-pin${isFound ? " found" : ""}`;
      el.title = app.lang === "gu" ? sec.gu : sec.en;
      el.innerHTML = isFound ? "★" : "✦";
      v.addOverlay({ element: el, location: app.toVp(sx, sy), placement: OpenSeadragon.Placement.CENTER });
      new OpenSeadragon.MouseTracker({ element: el, clickHandler: () => discoverSecret(sec, true) });
      secretPins.push(el);
    }
  }

  function renderSecretsDock(highlightId = null) {
    const gu = app.lang === "gu";
    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "૧૦ અમદાવાદ રહસ્યો" : "10 Amdavad Secrets"}<span>${foundIds.length}/${SECRETS.length} ${gu ? "શોધાયા" : "discovered"}</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        <p class="lead">${gu ? "નકશા પર ચમકતા તારાઓ શોધી અમદાવાદની છુપાયેલી વાર્તાઓ ઉજાગર કરો." : "Tap any glowing star or fly to a clue around Amdavad to unlock all 10 stories."}</p>
        ${SECRETS.map((sec, idx) => {
          const ok = foundIds.includes(sec.id);
          const open = highlightId === sec.id;
          return `
            <div class="secret-card${ok ? " found" : ""}${open ? " active" : ""}" data-sid="${sec.id}">
              <div class="secret-top">
                <b>${idx + 1}. ${app.esc(gu ? sec.gu : sec.en)}</b>
                <span class="badge">${ok ? "★ Found" : "?"}</span>
              </div>
              <p class="secret-clue">${app.esc(ok ? (gu ? sec.storyGu : sec.storyEn) : (gu ? sec.clueGu : sec.clueEn))}</p>
            </div>
          `;
        }).join("")}
      </div>
    `, "secrets");
    document.querySelectorAll(".secret-card").forEach((card) => {
      card.addEventListener("click", () => {
        const sec = SECRETS.find((s) => s.id === card.dataset.sid);
        if (sec) discoverSecret(sec, true);
      });
    });
  }

  function toggleSecrets() {
    secretsOn = !secretsOn;
    app.toolEls.secrets?.setAttribute("aria-pressed", String(secretsOn));
    if (!secretsOn) {
      clearSecretPins();
      app.closeDock();
      return;
    }
    renderSecretPins();
    renderSecretsDock();
  }

  addEventListener("pa-close",()=>{
    secretsOn=false;
    app.toolEls.secrets.setAttribute("aria-pressed","false");
    clearSecretPins();
  });
  app.toolEls.secrets?.addEventListener("click", toggleSecrets);
  window.addEventListener("pa-ready", () => {
    updateSecretBadge();
    if (secretsOn) renderSecretPins();
  });
  window.addEventListener("pa-lang-change", () => {
    updateSecretBadge();
    if (secretsOn) {
      renderSecretPins();
      renderSecretsDock();
    }
  });

  // ==================== 2. SURPRISE ME RANDOM TELEPORT (D) ====================
  let lastSurprise = "";
  function surpriseMe() {
    const places = app.data?.places || [];
    const pool = [...places.map((p) => ({ kind: "place", p })), ...SECRETS.map((s) => ({ kind: "secret", s }))];
    if (!pool.length) return;
    let pick = pool[Math.floor(Math.random() * pool.length)];
    for (let i = 0; i < 4; i++) {
      const id = pick.kind === "place" ? pick.p.slug : pick.s.id;
      if (id !== lastSurprise) break;
      pick = pool[Math.floor(Math.random() * pool.length)];
    }
    if (pick.kind === "place") {
      lastSurprise = pick.p.slug;
      app.openPlace(pick.p);
      app.toast(`${app.lang === "gu" ? "આશ્ચર્ય સ્થળ" : "Surprise"}: ${app.lang === "gu" && pick.p.gu ? pick.p.gu : pick.p.name}`);
    } else {
      lastSurprise = pick.s.id;
      const [sx, sy] = app.ll2px(pick.s.lng, pick.s.lat);
      app.flyTo(sx, sy, app.LOGICAL_W / 720);
      app.toast(`${app.lang === "gu" ? "રહસ્યમય સ્થળ" : "Hidden Gem"}: ${app.lang === "gu" ? pick.s.gu : pick.s.en}`);
    }
  }
  app.toolEls.dice?.addEventListener("click", surpriseMe);

  // ==================== 3. POSTCARD SNAPSHOT EXPORTER (C) ====================
  function nearestPlaceLabel(px, py) {
    const places = app.data?.places || [];
    let best = null, bestD = Infinity;
    for (const p of places) {
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best ? (app.lang === "gu" && best.gu ? best.gu : best.name) : "Greater Amdavad";
  }

  function exportPostcard() {
    const baseCanvas = v.drawer?.canvas;
    if (!baseCanvas) {
      app.toast("Map is still loading…");
      return;
    }
    const W = 1400, H = 900, PAD = 42, TOP = 42, BOT = 112;
    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const g = out.getContext("2d");

    // Vintage warm cream postcard card stock
    g.fillStyle = "#f4ebd7";
    g.fillRect(0, 0, W, H);
    g.strokeStyle = "#c9973b";
    g.lineWidth = 4;
    g.strokeRect(16, 16, W - 32, H - 32);
    g.strokeStyle = "rgba(42,32,22,0.18)";
    g.lineWidth = 1;
    g.strokeRect(24, 24, W - 48, H - 48);

    // Map frame
    const mw = W - PAD * 2, mh = H - TOP - BOT;
    g.save();
    g.beginPath();
    g.rect(PAD, TOP, mw, mh);
    g.clip();

    // Aspect-fill base OpenSeadragon canvas
    const bw = baseCanvas.width, bh = baseCanvas.height;
    const scale = Math.max(mw / bw, mh / bh);
    const dw = bw * scale, dh = bh * scale;
    const dx = PAD + (mw - dw) / 2, dy = TOP + (mh - dh) / 2;
    try {
      g.drawImage(baseCanvas, dx, dy, dw, dh);
      for (const id of ["living-layer", "metro-layer", "bus-layer", "flights-layer"]) {
        const ov = document.getElementById(id);
        if (ov && !ov.hidden && ov.width && ov.height) {
          g.drawImage(ov, dx, dy, dw, dh);
        }
      }
    } catch (err) {
      app.toast("Unable to capture postcard (canvas busy).");
      return;
    }
    g.restore();

    g.strokeStyle = "#3c2e22";
    g.lineWidth = 2;
    g.strokeRect(PAD, TOP, mw, mh);

    // Footer typography + stamp
    const centerVp = v.viewport.getCenter(true);
    const lx = centerVp.x * (app.LOGICAL_W || 32768);
    const ly = centerVp.y * (app.LOGICAL_W || 32768);
    const [lng, lat] = app.px2ll(lx, ly);
    const placeTxt = nearestPlaceLabel(lx, ly);
    const istNow = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

    g.fillStyle = "#2b2118";
    g.font = "700 28px Fraunces, Georgia, serif";
    g.fillText("GREETINGS FROM PIXEL AMDAVAD · પિક્સેલ અમદાવાદ", PAD, H - 56);

    g.fillStyle = "#5c4a38";
    g.font = "500 17px 'DM Sans', system-ui, sans-serif";
    g.fillText(`${placeTxt}  ·  ${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E  ·  ${istNow} IST`, PAD, H - 28);

    // Postage Stamp on right
    const sx = W - PAD - 122, sy = H - 96;
    g.fillStyle = "#e8d5b3";
    g.strokeStyle = "#b57d2b";
    g.lineWidth = 2;
    g.fillRect(sx, sy, 120, 68);
    g.strokeRect(sx, sy, 120, 68);
    g.fillStyle = "#8a3220";
    g.font = "700 13px 'DM Sans', sans-serif";
    g.fillText("VAAH · AMD", sx + 14, sy + 26);
    g.fillStyle = "#3c2e22";
    g.font = "600 12px 'DM Sans', sans-serif";
    g.fillText("65K ISOMETRIC", sx + 14, sy + 48);

    out.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `pixel-amdavad-${placeTxt.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      app.toast(app.lang === "gu" ? "પોસ્ટકાર્ડ ડાઉનલોડ થયું!" : "Postcard snapshot saved!");
    }, "image/png");
  }
  app.toolEls.postcard?.addEventListener("click", exportPostcard);

  // ==================== 4. AMBIENT AMDAVAD SOUNDSCAPE (S) ====================
  let audioCtx = null, masterGain = null, rainGain = null, breezeFilter = null, chimeTimer = 0, soundOn = false;

  function playChime() {
    if (!soundOn || !audioCtx || !masterGain) return;
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0]; // peaceful pentatonic
    const freq = notes[Math.floor(Math.random() * notes.length)];
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.055, audioCtx.currentTime + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 2.4);
    osc.connect(g).connect(masterGain);
    osc.start();
    osc.stop(audioCtx.currentTime + 2.5);
  }

  function startAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { app.toast("Web Audio unsupported in this browser."); return; }
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.25;
      masterGain.connect(audioCtx.destination);

      // Gentle pink-filtered wind/river breeze buffer
      const buf = audioCtx.createBuffer(1, audioCtx.sampleRate * 3, audioCtx.sampleRate);
      const ch = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < ch.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        ch[i] = (b0 + b1 + b2) * 0.14;
      }

      const breezeSrc = audioCtx.createBufferSource();
      breezeSrc.buffer = buf;
      breezeSrc.loop = true;
      breezeFilter = audioCtx.createBiquadFilter();
      breezeFilter.type = "lowpass";
      breezeFilter.frequency.value = 340;
      const breezeGain = audioCtx.createGain();
      breezeGain.gain.value = 0.42;
      breezeSrc.connect(breezeFilter).connect(breezeGain).connect(masterGain);
      breezeSrc.start();

      // Weather-reactive rain layer
      const rainSrc = audioCtx.createBufferSource();
      rainSrc.buffer = buf;
      rainSrc.loop = true;
      const rainFilter = audioCtx.createBiquadFilter();
      rainFilter.type = "bandpass";
      rainFilter.frequency.value = 1800;
      rainGain = audioCtx.createGain();
      rainGain.gain.value = 0.0;
      rainSrc.connect(rainFilter).connect(rainGain).connect(masterGain);
      rainSrc.start();

      chimeTimer = setInterval(() => {
        if (!soundOn) return;
        const air = window.icFlights?.air;
        if (rainGain && audioCtx) {
          const targetRain = air ? Math.min(0.6, (air.rain || 0) * 0.65) : 0;
          rainGain.gain.setTargetAtTime(targetRain, audioCtx.currentTime, 0.8);
        }
        if (Math.random() < 0.45) playChime();
      }, 6500);
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    masterGain.gain.setTargetAtTime(0.28, audioCtx.currentTime, 0.35);
    playChime();
  }

  function toggleSound() {
    soundOn = !soundOn;
    app.toolEls.sound?.setAttribute("aria-pressed", String(soundOn));
    if (soundOn) {
      startAudio();
      app.toast(app.lang === "gu" ? "અમદાવાદનો હળવો અવાજ ચાલુ (મ્યુટ કરવા ફરી S દબાવો)" : "Ambient Amdavad soundscape on · Press S to mute");
    } else {
      if (masterGain && audioCtx) masterGain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.25);
      app.toast(app.lang === "gu" ? "અવાજ બંધ" : "Sound muted");
    }
  }
  app.toolEls.sound?.addEventListener("click", toggleSound);

  window.paFun = {
    surpriseMe,
    toggleSecrets,
    exportPostcard,
    toggleSound,
    get foundSecrets() { return [...foundIds]; },
  };
})();
