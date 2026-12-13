"""Read-only checks for generated files. Optional smoke test against a running preview."""
import argparse
import gzip
import json
import math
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
                plan=PUBLIC / f'plan/{level}/{col}_{row}.webp'
                assert plan.read_bytes()[8:12]==b'WEBP',plan
                for file in [path,plan]:
                    with Image.open(file) as im: im.load()
    footprints=set()
    sources=[0,0,0,0]
    tagged_floors=0
    common_height=0
    # Assert exact equality with rendered roads, not proximity to an
    # unrelated street. Check all directions, including bridge elevations.
    data=json.loads((PUBLIC/'corridors.json').read_text())
    points=data['points']
    def edge(a,b):
        return tuple(sorted((tuple(a),tuple(b))))
    required={edge(points[a],points[b]) for route in data['routes'].values()
              for run in route[3] for a,b in zip(run,run[1:])}
    rail=json.loads((PUBLIC/'rail.json').read_text())
    assert any(station[2]=='ADI' for station in rail['stations'])
    def segments(poly):
        for k in range(0,len(poly)-2,2):
            yield edge(poly[k:k+2],poly[k+2:k+4])
    # Street names and search targets must use the same road geometry,
    # including the vertical shift applied to flyovers in the drawing.
    names=json.loads((PUBLIC/'streets.json').read_text())
    streets=json.loads((PUBLIC/'search_data.json').read_text())['streets']
    assert len(names['names'])==len(streets)>600
    gu={s[0]:s[1] for s in streets}
    assert gu['Gandhi Road'] and gu['Gandhi Road']!=gu['Kasturba Gandhi Road']
    assert gu['Ashram Road']=='આશ્રમ રોડ'
    on_road=set()
    named=set()
    reserved=False
    for idx,rank,raw,*platforms in names['runs']:
        entry=streets[idx]
        assert entry[7]==idx and entry[:2]==names['names'][idx]
        if entry[0]=='Satellite Road':
            reserved |= bool(platforms)
        x,y=entry[3:5]
        for a,b in segments([n/16 for n in raw]):
            named.add((a,b))
            dx,dy=b[0]-a[0],b[1]-a[1]
            t=((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)
            if math.dist([x,y],[a[0]+dx*min(1,max(0,t)),a[1]+dy*min(1,max(0,t))])<.001:
                on_road.add(idx)
    assert len(on_road)==len(streets)
    if (PUBLIC/'bus-stops.json').exists():
        assert reserved, 'BRT stops need label clearance along Satellite Road'
    street_count=len(named)
    tracks={s for line in rail['tracks'] for s in segments(line)}
    count=len(required)
    assert len(data['routes'])>=600 and count>30000
    populated=set()
    for i in range(-32,96):
        for j in range(-16,48):
            cell=json.loads(gzip.decompress((PUBLIC/f'atlas/{i}_{j}.bin').read_bytes()))
            for track in cell.get('rail',[]):
                tracks.difference_update(segments([n/2 for n in track]))
            for _,_,walk,road in cell.get('roads',[]):
                for s in segments([n/2 for n in road]):
                    named.discard(s)
                    if not walk:required.discard(s)
            for o in cell.get('objects',[]):
                assert not (o[1]=='v' and o[5]=='bus')
                if o[1]=='b':populated.add((i,j))
                if o[1]=='b':
                    assert len(o[6])>=8 and len(o[6])%2==0 and o[3]>0
                    k=o[0],o[2]
                    if k not in footprints:
                        source=(o[5]>>6)&3
                        floors=o[5]>>8
                        sources[source]+=1
                        if floors:
                            assert 1<=floors<=45 and source in (2,3), k
                            tagged_floors+=1
                        if source==2:
                            assert floors and abs(o[3]/2.7 - (3.3*floors+1.2))<=1.66,k
                        if source==1 and round(o[3]/2.7,1)==7.8:
                            common_height+=1
                    footprints.add(k)
    assert not named,(len(named),list(named)[:2])
    print(f'Checked {street_count} distinct named road edges and {len(on_road)} street search points')
    assert not tracks,len(tracks)
    assert not required,(len(required),list(required)[:2])
    assert len(footprints)>800000
    assert sources[1]>620000 and tagged_floors>25000, (sources,tagged_floors)
    # A coarse citywide calibration previously mapped over 390k buildings to 7.8 m.
    assert common_height<sources[1]//4, common_height
    print("Height sources (fallback, satellite, floors, height)",sources,"mapped storeys",tagged_floors)
    for x,y in [(-5,21),(17,-4),(68,17),(44,36)]:
        assert any((i,j) in populated for i in range(x-5,x+6) for j in range(y-5,y+6)),(x,y)
    print(f'Checked {count} distinct bus route edges on actual roads')
    print(f'Checked 8192 geometry cells, all overview levels, {len(places)} places and {len(footprints)} visible building footprints')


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
            page.wait_for_function('viewer.world.getItemAt(0).getFullyLoaded()',timeout=90000)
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
            page.fill('#q','CG Road')
            page.wait_for_selector('#results .row:has-text("Chimanlal Girdharlal Road")')
            press('#results .row')
            page.wait_for_selector('.roads svg path')
            page.wait_for_selector('.road:has-text("Chimanlal Girdharlal Road")')
            press('[data-tool=lang]')
            page.wait_for_selector('.road:has-text("સી.જી. રોડ")')
            press('[data-tool=lang]')
            page.keyboard.press('n')
            assert page.locator('.road').count()==0
            page.keyboard.press('n')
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
