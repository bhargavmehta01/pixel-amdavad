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
        source="FlyItalyADSB",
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
                source="FlyItalyADSB",
                ac=[plane] if live else [],
                regional=[dict(plane, cs="TEST02", hex="abcdef", x=79000, y=-26000, history=[])] if live else [],
                wx=[],
                delay=0, every=12 if live else 185,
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
    if not live:
        # Hold the deferred script until the viewer has written its initial camera URL.
        page.route("**/flights.js", lambda r: r.fulfill(body="", content_type="application/javascript"), times=1)
    page.goto(url if live else url+"?flights=1", wait_until="domcontentloaded")
    if not live:
        page.wait_for_function("window.paApp?.data && viewer.isOpen()")
        page.evaluate('viewer.raiseEvent("animation-finish")')
        page.add_script_tag(url="/flights.js?late=1")
        assert not errors, errors
        assert page.evaluate("icFlights.on"), "Late flights.js lost the airport link"
    page.wait_for_function("window.icFlights && window.paApp.data")
    if live:
        page.keyboard.press("t")
    page.wait_for_selector("#air-board")
    page.wait_for_function("!!icFlights.data")
    assert page.locator("[data-plane]").count() == int(live)
    if live:
        assert page.locator("[data-air-dot]").count()==2
        assert page.locator(".air-away").count()==1
        assert page.locator("[data-fia-credit]").is_visible()
        assert page.evaluate("""()=>{
            const p=icFlights.data.ac[0],o={};
            return icFlights.where(p,0,o) && o.y>3000 && o.y<3500 &&
                !icFlights.where({...p,fix:p.fix-230},0,{});
        }""")
        page.locator("[data-plane]").click()
        page.wait_for_function("!icUi.flying() && icFlights.hit?.planes?.length")
        page.wait_for_timeout(700)
        assert page.locator('[data-plane]').get_attribute('aria-pressed')=='true'
        assert page.evaluate("Math.abs(icFlights.hit.planes[0].X - 865)<65")
        page.evaluate('viewer.raiseEvent("canvas-press")')
        assert page.locator('[data-plane]').get_attribute('aria-pressed')=='false'
    assert not page.locator("[data-air-play], [data-stage]").count()
    assert "simulation" not in page.locator(".dock").inner_text().lower()
    assert page.locator('a[href="https://www.flightaware.com/live/airport/VAAH"]').count()==1
    if not live:
        assert not page.evaluate("icFlights.hit?.planes?.length")
        assert "Next check" in page.locator("#air-board").inner_text()
    # No third-party requests before the user opens the regional map.
    assert not page.locator("iframe").count()
    page.route("https://avioadsb.org/embed/**", lambda r: r.fulfill(body="<p>Regional map</p>",content_type="text/html"))
    page.locator("[data-radar]").click()
    frame=page.locator('iframe[title*="AvioADSB"]')
    assert frame.is_visible() and "lat=23.077" in frame.get_attribute("src")
    assert page.evaluate("icFlights.on")
    page.locator("[data-radar]").click()
    assert not frame.count()
    page.wait_for_function("!icUi.flying()")
    page.evaluate('viewer.raiseEvent("animation-finish")')
    assert "?flights=1" in page.url, page.url
    if not live:
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#air-board")
        assert page.evaluate("icFlights.on")
    page.locator(".dock [data-act=close]").click()
    page.wait_for_function("!icFlights.on")
    assert "flights=1" not in page.url
    assert not errors, errors
    page.close()
    print(f"Passed {width}px live reports, empty coverage, expiry and regional map controls")


if __name__ == "__main__":
    with TileServer(("127.0.0.1", 0), Preview) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        chrome = pw.chromium.launch(channel="chrome", headless=True)
        for size in (390, 1360):
            check(chrome, size, f"http://127.0.0.1:{server.server_port}/")
        chrome.close()
