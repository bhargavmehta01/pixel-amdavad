"""Read-only checks for generated files. Optional smoke test against a running preview."""
import argparse
import gzip
import json
from pathlib import Path

PUBLIC = Path(__file__).resolve().parents[1] / 'web/public'


def check_data():
    places = json.loads((PUBLIC/'viewer_data.json').read_text())['places']
    from PIL import Image
    for p in places:
        for size, dims in [('places',(800,500)),('thumb',(288,216)),('large',(1600,1000))]:
            path = PUBLIC / 'overview' / size / (p['slug'] + '.webp')
            if size == 'places':
                assert path == PUBLIC / p['img'].lstrip('/')
            with Image.open(path) as art:
                assert art.size == dims and art.format == 'WEBP', path
                art.load()
    for level in range(16):
        for row in range(max(1,2**(level-10))):
            for col in range(max(1,2**(level-9))):
                path=PUBLIC / f'overview/{level}/{col}_{row}.webp'
                assert path.read_bytes()[8:12]==b'WEBP', path
    footprints=set()
    for i in range(64):
        for j in range(32):
            cell=json.loads(gzip.decompress((PUBLIC/f'atlas/{i}_{j}.bin').read_bytes()))
            for o in cell.get('objects',[]):
                if o[1]=='b':
                    assert len(o[6])>=8 and len(o[6])%2==0 and o[3]>0
                    footprints.add((o[0],o[2]))
    print(f'Checked 2048 geometry cells, all overview levels, {len(places)} places and {len(footprints)} visible building footprints')


def check_browser(base):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        for width in [390,1360]:
            errors=[]
            page=browser.new_page(viewport={'width':width,'height':840},
                                  has_touch=width<500,device_scale_factor=2,reduced_motion='reduce')
            page.set_default_timeout(15000)
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('response',lambda r:errors.append(r.url) if r.status>=400 and r.url.startswith(base) else None)
            page.goto(base.rstrip('/')+'/?lat=23.01070&lng=72.57018&zoom=2.80',wait_until='domcontentloaded')
            page.wait_for_function('window.paApp?.data && document.querySelectorAll(".pin").length>0')
            assert abs(page.evaluate('viewer.viewport.getZoom(true)')-2.8)<.01
            page.evaluate('viewer.viewport.zoomTo(65,null,true)')
            page.wait_for_event("worker",timeout=5000) if not page.workers else None
            page.wait_for_function('viewer.world.getItemAt(0).getFullyLoaded()')
            assert page.workers[0].evaluate('cells.size')>0
            def press(selector):
                el=page.locator(selector).first
                el.tap() if width<500 else el.click()
            press('#play')
            press('#daily button:last-child')
            press('#daily button:last-child')
            press('.patang.near')
            assert page.locator('#daily strong').inner_text()=='Kai po che!'
            press('#daily button')
            page.fill('#q','Manek Chwok')
            press('#results .row')
            page.wait_for_selector('.dock[data-mode=place]')
            assert page.url.endswith('#manek-chowk')
            page.wait_for_function('document.querySelector(".place-hero").naturalWidth>0')
            press('.art-open')
            page.wait_for_function('document.querySelector("#gallery[open] img")?.naturalWidth===1600')
            first = page.inner_text('#gallery-name')
            press('[data-gallery=next]')
            assert page.inner_text('#gallery-name') != first
            page.keyboard.press('ArrowLeft')
            assert page.inner_text('#gallery-name') == first
            press('[data-gallery=visit]')
            press('#save-place')
            assert page.locator('.near').count() == 3
            press('.near')
            assert not page.url.endswith('#manek-chowk')
            press('#save-place')
            press('.dock [data-act=close]')
            press('[data-tool=places]')
            press('[data-cat=saved]')
            assert page.locator('.pc').count()==2
            page.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:s=>window.copied=s}})")
            press('.share-picks')
            link=page.evaluate('window.copied')
            assert '?picks=manek-chowk%2C' in link
            recipient=browser.new_page(viewport={'width':width,'height':840})
            recipient.goto(link,wait_until='domcontentloaded')
            recipient.wait_for_selector('[data-cat=shared].on')
            assert recipient.locator('.pc').count()==2
            assert not recipient.evaluate("localStorage.getItem('pa-saved')")
            recipient.close()
            press('.pc')
            press('#save-place')
            press('.dock [data-act=close]')
            assert page.locator('.pc').count()==1
            press('[data-tool=places]')
            press('[data-tool=trails]')
            press('.trail-card')
            press('#trail-next')
            press('.dock [data-act=close]')
            assert page.locator('[data-tool=trails]').get_attribute('aria-pressed')=='false'
            press('[data-tool=lang]')
            assert page.locator('html').get_attribute('lang')=='gu'
            press('[data-tool=lang]')
            press('[data-tool=mood]')
            assert page.evaluate('icFlights.light(Date.now()/1000).n')==1
            press('[data-tool=layer]')
            page.wait_for_function('viewer.world.getItemAt(1).getOpacity()===1')
            page.close()
            assert not errors,errors
            print(f'Passed {width}px at 2x density, including zoom, kite, search, gallery, nearby, saved lists, sharing, trails, Gujarati, night and blueprint')
        browser.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--url')
    args=parser.parse_args()
    check_data()
    if args.url:
        check_browser(args.url)
