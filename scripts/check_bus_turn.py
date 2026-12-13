"""Track actual canvas transforms as two mock GPS reports straddle a bend."""
import json
import math
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

network=json.loads((Path(__file__).resolve().parents[1]/'web/public/corridors.json').read_text())
distance=math.dist
def turn():
    # Find a real bend in the current geometry. Never rely on a fixed
    # route containing the same vertex after a timetable or OSM refresh.
    for rid,route in network['routes'].items():
        if route[1]!='AJL':continue
        for run in sorted(route[3],key=len,reverse=True):
            for i in range(1,len(run)-1):
                a,b,c=[network['points'][idx] for idx in run[i-1:i+2]]
                u,v=distance(a,b),distance(b,c)
                if min(u,v)>9 and u+v<58 and .45*(u+v)<distance(a,c)<.82*(u+v):
                    return rid,route,a,b,c
    raise AssertionError("No suitable turn")
rid,route,a,b,c=turn()
def along(a,b,t):
    return [x+(y-x)*t for x,y in zip(a,b)]
def off(p,a,b):
    dx,dy=b[0]-a[0],b[1]-a[1]
    t=((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy)
    return distance(p,along(a,b,min(1,max(0,t))))
start,end=along(a,b,.1),along(b,c,.9)
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    page=browser.new_page(viewport=dict(width=1000,height=770),device_scale_factor=2,reduced_motion='reduce')
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    # Fixed GPS samples. Browser tile load time must not stretch a four
    # second bus trip or change the fix on a poll of the same position.
    trip_start=time.time()-5
    gps=[start]
    def buses(route_request):
        t=time.time()
        x,y=gps[0]
        route_request.fulfill(json=dict(issued=t,buses=[dict(route=rid,id='turn',name=route[0],
             fix=trip_start+(0 if gps[0]==start else 4),next='Stop',x=x,y=y)]))
    page.route('**/api/buses',buses)
    page.goto(sys.argv[1],wait_until='domcontentloaded')
    page.wait_for_selector('.pin',state='attached')
    page.keyboard.press('b')
    page.wait_for_function('icBus.reports.length===1')
    page.locator(f'[data-route="{rid}"]').click()
    page.locator('[data-bus="turn"]').click()
    page.wait_for_function('viewer.world.getItemAt(0).getFullyLoaded()',timeout=90000)
    page.emulate_media(reduced_motion='no-preference')
    page.evaluate("""()=>{
        const ctx=document.querySelector('#bus-layer').getContext('2d');
        const original=ctx.translate.bind(ctx);
        window.samples=[];
        ctx.translate=(x,y)=>{
            const bounds=viewer.viewport.getBounds(true);
            const zoom=viewer.container.clientWidth/(32768*bounds.width);
            samples.push([bounds.x*32768+x/zoom,bounds.y*32768+y/zoom]);
            return original(x,y);
        };
    }""")
    gps[0]=end
    page.evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    page.wait_for_function('!!icBus.reports[0]?.from',timeout=8000)
    assert page.evaluate('icBus.reports[0].duration')==4
    page.wait_for_function('([x,y])=>samples.some(([u,v])=>Math.hypot(x-u,y-v)<0.01)',arg=end,timeout=15000)
    samples=page.evaluate('samples')
    max_distance=max(min(off(p,start,b),off(p,b,end)) for p in samples)
    assert len(samples)>8 and max_distance<.001,(len(samples),max_distance)
    assert min(distance(p,b) for p in samples)<1.5
    assert not errors,errors
    print(f'Checked {len(samples)} frames through a turn at 2x density. Maximum distance from the road centreline was {max_distance:.5f} map units.')
    browser.close()
