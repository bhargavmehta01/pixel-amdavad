"""Browser regression checks using controlled reports and intentional feed outages."""
import json
import time
import sys
from email.utils import formatdate
from pathlib import Path
from playwright.sync_api import sync_playwright

base=sys.argv[1].rstrip('/')+'/'
network=json.loads((Path(__file__).resolve().parents[1]/'web/public/corridors.json').read_text())
route=network['routes']['2945']
run=max(route[3],key=len)
x,y=network['points'][run[len(run)//2]]

def exercise(browser,w):
    p=browser.new_page(viewport={'width':w,'height':840},device_scale_factor=2,has_touch=w<500,reduced_motion='reduce')
    p.set_default_timeout(20000)
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    def check_map_response(response):
        if response.status>=400 and response.url.startswith((base+'atlas/',base+'overview/',base+'plan/')):
            errors.append(f'{response.status} {response.url}')
    p.on('response',check_map_response)
    def buses(r):
        t=time.time()
        good=dict(id='test',name=route[0],route='2945',fix=t-5,x=x,y=y,next='Example')
        r.fulfill(headers={'date':formatdate(t,usegmt=True)},json={'issued':t,'buses':[good,dict(good,id='stale',fix=t-360),
            dict(good,id='wrong',name='Wrong'),dict(good,id='too far',x=48500,y=23000),
            dict(good,id='future',fix=t+800)]})
    def sky(r):
        t=time.time()
        good=dict(hex='123acd',cs='TEST01',gs=0,ground=True,heading=50,alt=0,fix=t-10,x=19051,y=3608,type='A320')
        fields=[good,dict(good,hex='541abc',cs='TEST02',ground=False,x=18890,y=3800,alt=1030,gs=179,vs=-4),
                dict(good,hex='555555',cs='OLD',fix=t-300)]
        r.fulfill(json={'served':t,'answer':dict(ac=fields,source='adsb.lol',built=t,t0=t,delay=0,wx=[])})
    p.route('**/api/memories',lambda r:r.fulfill(json={'memories':[
        dict(id='seed-manek-chowk',x=19241.1,y=9042.7,text='Example',author='Test',year='2024')]}))
    p.route('**/api/buses',buses)
    p.route('**/api/flights',sky)
    p.goto(base+'?lat=23.01857&lng=72.52015&zoom=1.12',wait_until='domcontentloaded')
    p.wait_for_function('window.paApp?.data && viewer.world.getItemCount()===3')
    p.evaluate('''()=>{
        window.failedTiles=[];
        viewer.addHandler('tile-load-failed',e=>failedTiles.push(String(e.message)))
    }''')
    for area,x0,y0 in [('Bopal',72.464,23.03),('Vastral',72.66,22.995),
                       ('GIFT City',72.68555,23.15335),('Science City',72.4937,23.0799)]:
        start=time.monotonic()
        print(f'Loading {area} at {w}px',flush=True)
        p.evaluate('([x,y])=>paApp.flyTo(...paApp.ll2px(x,y),42,true)',[x0,y0])
        p.wait_for_timeout(300)
        # A headless worker without GPU acceleration can take longer to
        # finish every high-resolution tile than to show the overview.
        p.wait_for_function('failedTiles.length || viewer.world.getItemAt(0).getFullyLoaded()',timeout=90000)
        failed=p.evaluate('failedTiles')
        assert not failed and not errors,(area,failed,errors)
        print(f'All {area} tiles ready after {time.monotonic()-start:.2f}s',flush=True)
        assert abs(p.evaluate('paApp.px2ll(...Object.values(paApp.fromVp(viewer.viewport.getCenter(true))))[0]')-x0)<.0001
    def click(q):
        a=p.locator(q).first
        a.tap() if w<500 else a.click()
    p.evaluate("""()=>{
        const m=paApp.data.places.find(a=>a.slug==='manek-chowk')
        paApp.flyTo(m.x,m.y,80,true)
        paApp.toolEls.memories.click()
    }""")
    p.wait_for_selector('.mem-pin',state='attached')
    assert p.evaluate("""()=>{
        const m=paApp.data.places.find(a=>a.slug==='manek-chowk')
        const pin=viewer.getOverlayById(document.querySelector('.mem-pin'))
        const xy=paApp.fromVp(pin.location)
        return Math.hypot(xy.x-m.x,xy.y-m.y)<.1
    }""")
    p.evaluate('window.realNow=Date.now; Date.now=()=>realNow()+900000')
    p.keyboard.press('b')
    p.wait_for_function('icBus.reports.length>0')
    assert not p.evaluate('paMemories.picking')
    assert p.evaluate('icBus.reports.map(r=>[r.id,r.offset])')==[['test',0]]
    click('[data-agency="AJL"]')
    click('[data-route="2945"]')
    click('[data-bus="test"]')
    p.wait_for_function('viewer.world.getItemAt(2).getFullyLoaded()',timeout=90000)
    assert p.evaluate('document.querySelector("#bus-layer").width')==2*w
    assert p.evaluate('viewer.world.getItemAt(2).getOpacity()')==1
    p.evaluate('Date.now=realNow')
    p.keyboard.press('r')
    click('[data-station="ADI"]')
    assert p.locator('[data-station]').count()>=30
    assert not p.evaluate('icBus.on')
    p.keyboard.press('t')
    p.wait_for_selector('[data-plane="123acd"]')
    assert p.locator('[data-plane]').count()==2
    assert p.locator('.flight-links a').evaluate_all('(links)=>links.map(a=>new URL(a.href).searchParams.get("flightType"))')==['A','D']
    click('[data-plane="123acd"]')
    p.wait_for_function('icFlights.hit.planes.length>0')
    assert p.evaluate("""()=>{const o={},a=icFlights.data.ac[0];return icFlights.where(a,120,o)&&o.x===a.x&&o.y===a.y&&o.h===0}""")
    click('[data-plane="541abc"]')
    assert p.locator('#flight-card').is_visible()
    assert p.locator('.fc-now').inner_text().startswith('Descending')
    if w<500:
        p.set_viewport_size({'width':320,'height':568})
        p.wait_for_selector('.dock[data-mode=airport]',state='hidden')
        assert p.locator('#flight-card').is_visible()
        click('#flight-card [data-x]')
        p.wait_for_selector('.dock[data-mode=airport]')
    click('.dock [data-act=close]')
    p.wait_for_function('!icFlights.on')
    p.route('**/api/flights',lambda r:r.abort())
    p.route('**/api/buses',lambda r:r.abort())
    p.keyboard.press('t')
    p.wait_for_function('icFlights.data?.unavailable')
    assert p.locator('[data-plane]').count()==0
    p.keyboard.press('b')
    p.wait_for_function('document.querySelector("#transit-info")?.textContent.includes("unavailable")')
    assert not p.evaluate('icBus.reports.length')
    assert p.locator('[data-route]').count()>0
    if w<500:
        for height in (568, 640, 667):
            p.set_viewport_size({'width':320,'height':height})
            p.wait_for_function("""()=>{
                const rail=document.querySelector('.rail').getBoundingClientRect()
                const sheet=document.querySelector('.dock').getBoundingClientRect()
                return rail.bottom<=sheet.top
            }""",timeout=3000)
    assert not errors,errors
    print(f'Passed {w}px: outskirts, road snapping, bad GPS, rail, ground/air reports and network outages')
    p.close()

with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome',headless=True)
    for width in (390,1360):exercise(b,width)
    b.close()
