/**
 * Pixel Amdavad — Map Issue / Landmark Suggestion Reports (/api/reports)
 * Includes "Take it back" support matching Pixel Chennai's report.take-back.
 */
(() => {
  const app = window.paApp;
  if (!app) return;

  const store = {
    get: () => { try { return JSON.parse(localStorage.getItem("pa-rep-tokens") || "[]"); } catch { return []; } },
    set: (v) => { try { localStorage.setItem("pa-rep-tokens", JSON.stringify(v.slice(0, 20))); } catch {} },
  };

  let active = false;

  function renderMineSection() {
    const mine = store.get();
    if (!mine.length) return "";
    const gu = app.lang === "gu";
    return `
      <div style="margin-top:14px;padding-top:10px;border-top:1px solid var(--border)">
        <div style="font-size:12px;color:var(--gold);font-weight:600;margin-bottom:6px">${gu ? "તમારા મોકલેલા સૂચનો" : "Your Submitted Reports"}</div>
        ${mine.map((r) => `
          <div class="rep-item" data-rid="${app.esc(r.id)}">
            <div style="flex:1;min-width:0">
              <div style="font-size:11px;color:var(--cream-3)">${app.esc(r.category)}</div>
              <div style="font-size:12.5px;color:var(--cream);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${app.esc(r.note)}</div>
            </div>
            <button type="button" class="pillbtn rep-del" data-rid="${app.esc(r.id)}" data-tok="${app.esc(r.token)}">${gu ? "પાછું લો" : "Take back"}</button>
          </div>
        `).join("")}
      </div>
    `;
  }

  function wireMineDeletes() {
    const gu = app.lang === "gu";
    document.querySelectorAll(".rep-del").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rid = btn.dataset.rid, tok = btn.dataset.tok;
        fetch(`/api/reports/${encodeURIComponent(rid)}`, {
          method: "DELETE",
          headers: { "x-report-token": tok },
        }).then((r) => {
          if (r.ok || r.status === 404) {
            store.set(store.get().filter((x) => x.id !== rid));
            btn.closest(".rep-item")?.remove();
            app.toast(gu ? "સૂચન પાછું લેવાયું." : "Report taken back.");
          }
        }).catch(() => {});
      });
    });
  }

  app.toolEls.report.addEventListener("click", () => {
    active = !active;
    app.toolEls.report.setAttribute("aria-pressed", String(active));
    if (!active) {
      app.closeDock();
      return;
    }
    const gu = app.lang === "gu";
    app.toast(gu ? "સૂચન મોકલવા નકશા પર સ્થળ ક્લિક કરો" : "Click any spot on the map to suggest a fix or missing landmark", 3800);
    const mine = store.get();
    if (mine.length) {
      app.showDock(`
        <div class="dock-h">
          <h2>${gu ? "નકશામાં સુધારો સૂચવો" : "Report Map Spot"}<span>${gu ? "નકશા પર ક્લિક કરો" : "Click anywhere on the map"}</span></h2>
          <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
        </div>
        <div class="dock-body">
          <p class="lead">${gu ? "કોઈ ભૂલ, ખૂટતી જગ્યા કે નામ સુધારવા નકશા પર ક્લિક કરો." : "Click any building, road, or landmark on the map to flag an issue."}</p>
          ${renderMineSection()}
        </div>
      `);
      wireMineDeletes();
    }
  });

  app.v.addHandler("canvas-click", (e) => {
    if (!active || !e.quick) return;
    if (e.originalEvent?.target?.closest(".pin, .mem-pin, .secret-pin")) return;
    if (!app.v.world.getItemCount()) return;
    const pt = app.elemToLogical(e.position);
    const [lng, lat] = app.px2ll(pt.x, pt.y);
    const gu = app.lang === "gu";

    app.showDock(`
      <div class="dock-h">
        <h2>${gu ? "નકશામાં સુધારો સૂચવો" : "Report Map Spot"}<span>${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E</span></h2>
        <button class="icon-btn" type="button" data-act="close" aria-label="Close">${app.ICONS.x}</button>
      </div>
      <div class="dock-body">
        <form id="rep-form">
          <select class="field" id="rep-cat">
            <option value="missing">${gu ? "ખૂટતું સ્થળ / પોળ / ખાણીપીણી" : "Missing landmark / pol / food spot"}</option>
            <option value="visual">${gu ? "બિલ્ડિંગ કે રસ્તામાં સુધારો" : "Building / road geometry fix"}</option>
            <option value="label">${gu ? "નામ અથવા ગુજરાતી જોડણી" : "Name / Gujarati spelling fix"}</option>
          </select>
          <textarea class="field" id="rep-note" rows="4" maxlength="400" placeholder="${gu ? "વિગત લખો..." : "Tell us what should be fixed or added here..."}" required></textarea>
          <button type="submit" class="pillbtn primary">${gu ? "મોકલો" : "Submit Report"}</button>
        </form>
        ${renderMineSection()}
      </div>
    `);
    wireMineDeletes();

    document.getElementById("rep-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const category = document.getElementById("rep-cat").value;
      const note = document.getElementById("rep-note").value.trim();
      fetch("/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ x: pt.x, y: pt.y, lat, lng, category, note }),
      })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((res) => {
          if (res.id && res.token) {
            store.set([{ id: res.id, token: res.token, category, note }, ...store.get()]);
          }
          app.toast(gu ? "આભાર! તમારું સૂચન નોંધાઈ ગયું છે." : "Thanks! Report saved.");
          active = false;
          app.toolEls.report.setAttribute("aria-pressed", "false");
          app.closeDock();
        })
        .catch(() => app.toast("Could not submit report."));
    });
  });

  window.paReport = {
    get active() { return active; },
  };
})();
