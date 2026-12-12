/**
 * Pixel Amdavad — Map Issue / Landmark Suggestion Reports (/api/reports)
 */
(() => {
  const app = window.paApp;
  if (!app) return;

  let active = false;

  app.toolEls.report.addEventListener("click", () => {
    active = !active;
    app.toolEls.report.setAttribute("aria-pressed", String(active));
    if (!active) {
      app.closeDock();
      return;
    }
    const gu = app.lang === "gu";
    app.toast(gu ? "સૂચન મોકલવા નકશા પર સ્થળ ક્લિક કરો" : "Click any spot on the map to suggest a fix or missing landmark", 3800);
  });

  app.v.addHandler("canvas-click", (e) => {
    if (!active || !e.quick) return;
    if (e.originalEvent?.target?.closest(".pin, .mem-pin")) return;
    const it = app.v.world.getItemAt(0);
    if (!it) return;
    const pt = it.viewerElementToImageCoordinates(e.position);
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
          <button type="submit" class="btn primary">${gu ? "મોકલો" : "Submit Report"}</button>
        </form>
      </div>
    `);

    document.getElementById("rep-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const category = document.getElementById("rep-cat").value;
      const note = document.getElementById("rep-note").value.trim();
      fetch("/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ x: pt.x, y: pt.y, lat, lng, category, note }),
      })
        .then((r) => {
          if (r.ok) {
            app.toast(gu ? "આભાર! તમારું સૂચન નોંધાઈ ગયું છે." : "Thanks! Report saved.");
            active = false;
            app.toolEls.report.setAttribute("aria-pressed", "false");
            app.closeDock();
          } else {
            app.toast("Could not submit report.");
          }
        })
        .catch(() => app.toast("Could not submit report."));
    });
  });

  window.paReport = {
    get active() { return active; },
  };
})();
