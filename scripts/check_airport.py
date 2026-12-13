"""Headless airport regression with a local preview and controlled ADS-B fixes."""

import threading
import time

from playwright.sync_api import sync_playwright

from check_release import Preview, TileServer


def reports(route, live):
    now = time.time()
    plane = dict(
        hex="123abc",
        cs="TEST01",
        gs=90,
        fix=now - 5,
        x=19000,
        y=3000,
        ground=False,
        alt=150,
        vs=-3,
        heading=45,
        source="adsb.lol",
        history=[
            [now - 42, 19000, 3500, 250, 45, 90, -3, False],
            [now - 5, 19000, 3000, 150, 45, 90, -3, False],
        ],
    )
    route.fulfill(
        json=dict(
            served=now,
            answer=dict(
                built=now,
                source="adsb.lol",
                ac=[plane] if live else [],
                wx=[],
                delay=0,
                t0=now,
            ),
        )
    )


def check(browser, width, url):
    live = width > 500
    page = browser.new_page(
        viewport=dict(width=width, height=840),
        device_scale_factor=2,
        reduced_motion="no-preference" if live else "reduce",
        has_touch=not live,
    )
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/api/flights", lambda r: reports(r, live))
    page.set_default_timeout(10000)
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_function("window.icFlights && window.paApp.data")
    page.keyboard.press("t")
    page.wait_for_selector("[data-air-play]:enabled")
    page.wait_for_function("!!icFlights.data")
    assert page.locator("[data-plane]").count() == int(live)
    if live:
        assert page.evaluate("""()=>{
            const p=icFlights.data.ac[0],o={};
            return icFlights.where(p,0,o) && o.y>3000 && o.y<3500 &&
                !icFlights.where({...p,fix:p.fix-230},0,{});
        }""")
    page.locator("[data-air-play]").click()
    page.wait_for_function(
        "!!icFlights.simulation && icFlights.hit?.planes[0]?.T.example"
    )
    for phase in ("landing", "taxi", "push", "takeoff"):
        page.locator(f'[data-stage="{phase}"]').click()
        page.wait_for_timeout(250)
        page.locator("[data-air-pause]").click()
        assert page.evaluate(
            "icFlights.simulation.paused && icFlights.hit.planes.length === 1"
        )
        assert (
            page.locator(f'[data-stage="{phase}"]').get_attribute("aria-pressed")
            == "true"
        )
    # Continuous trajectory, including taxi/stand turnarounds and runway joins.
    dx, hd, dh, end = page.evaluate("""()=>{
        const T=icFlights.hit.planes[0].T,last={},end=icFlights.simulation.phases.end;
        let dx=0,hd=0,dh=0;
        icFlights.where(T,0,last);
        for(let t=.1;t<end;t+=.1){
            const o={};icFlights.where(T,t,o);
            dx=Math.max(dx,Math.hypot(o.x-last.x,2*(o.y-last.y))/Math.SQRT2);
            hd=Math.max(hd,Math.abs(((o.hd-last.hd+540)%360)-180));
            dh=Math.max(dh,Math.abs(o.h-last.h));
            Object.assign(last,o);
        }
        return [dx,hd,dh,end];
    }""")
    assert dx < 8 and hd < 10 and dh < 2 and 450 < end < 720, (dx, hd, dh, end)
    page.locator("[data-air-return]").click()
    page.wait_for_selector("#air-board")
    assert page.evaluate("icFlights.simulation") is None
    assert not errors, errors
    page.close()
    print(
        f"Passed {width}px airport reports, presentation controls and trajectory continuity"
    )


if __name__ == "__main__":
    with TileServer(("127.0.0.1", 0), Preview) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        chrome = pw.chromium.launch(channel="chrome", headless=True)
        for size in (390, 1360):
            check(chrome, size, f"http://127.0.0.1:{server.server_port}/")
        chrome.close()
