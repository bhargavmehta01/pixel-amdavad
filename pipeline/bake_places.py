"""Render original, individually framed place illustrations at three display sizes.
Run with the same Python environment as bake_atlas.py. No overview crops.
"""
import asyncio
import base64
import json
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer
from threading import Thread
from playwright.async_api import async_playwright

from bake_atlas import Assets, ROOT, DEST

# Camera width in logical map units, followed by horizontal and vertical offsets.
# Wider frames keep the entire lake, bridges and stadium visible.
FRAMES = {
    "harkunvar-haveli": (74, 0, -8), "shah-alam-roza": (109, 1, -12),
    "calico-museum": (121, -4, -12), "magen-abraham-synagogue": (86, 0, -6),
    "lalbhai-dalpatbhai-museum": (145, 11, -19), "jagannath-mandir-jamalpur": (260, 6, -1),
    "cept-university": (83, -2, -2), "gujarat-vidyapith": (238, 20, 7),
    "prarthana-samaj-mj-library": (187, -5, -7),
    "hutheesing-jain-temple": (170, 0, -18), "dutch-armenian-tombs": (120, 0, -4),
    "kalupur-railway-station": (520, 70, 0), "sarkhej-roza": (300, -38, -2),
    "moti-shahi-mahal": (245, -8, -4), "mill-owners-association": (137, 0, -9),
    "atal-bridge": (446, 0, -13), "narendra-modi-stadium": (450, 0, -4),
    "kankaria-lake": (1080, 0, 4), "vastrapur-lake": (590, 0, 0),
    "jama-masjid": (251, 0, -5), "teen-darwaja": (91, 0, -11),
    "bhadra-fort": (234, -6, 0), "sidi-saiyyed-mosque": (92, 0, -6),
    "sidi-bashir-minars": (76, 0, -12), "manek-chowk": (155, 42, 8),
    "nid-paldi": (236, 0, -19), "svpi-airport": (930, 0, 0),
    "ellis-bridge": (654, 0, -7), "subhash-bridge": (748, 0, -6),
    "sabarmati-riverfront-park": (415, 0, 0), "parimal-garden": (390, 0, 0),
    "induben-khakhrawala": (158, 0, -24), "law-garden": (416, 0, 0),
    "tagore-memorial-hall": (168, 0, -18), "badshah-no-hajiro": (134, 0, -15), "dada-harir-vav": (112, 5, -4),
    "sabarmati-ashram": (78, 0, -2), "iim-ahmedabad": (400, 0, 36),
    "swaminarayan-kalupur": (253, -20, -24), "isro-sac": (144, 0, -15), "sanskar-kendra": (175, -9, -12),
}
DRAW = """async ({x,y,width,place,ref,portrait})=>{
  const level=Math.min(21, Math.max(16, 15+Math.ceil(Math.log2(2200/width))));
  const scale=2**(level-15);
  const w=Math.round(width*scale), h=Math.round(w*5/8);
  const left=Math.round(x*scale-w/2), top=Math.round(y*scale-h/2);
  const master=new OffscreenCanvas(w,h), ctx=master.getContext("2d");
  for(let cy=Math.floor(top/512);cy*512<top+h;cy++){
    for(let cx=Math.floor(left/512);cx*512<left+w;cx++){
      const tile=await renderTile(level,cx,cy,true,false,portrait);
      ctx.drawImage(tile,cx*512-left,cy*512-top);
      tile.width=tile.height=1;
    }
  }
  illustrateGuide(ctx, w, h, scale, left, top, place, ref);
  const result={};
  for(const [target,W,H,quality] of [['large',1600,1000,.935],['places',800,500,.94],['thumb',288,216,.94]]){
    const dst=new OffscreenCanvas(W,H), g=dst.getContext("2d");
    g.imageSmoothingQuality="high";
    const crop=Math.min(w,h*W/H);
    g.drawImage(master,(w-crop)/2,0,crop,h,0,0,W,H);
    const b=await dst.convertToBlob({type:"image/webp",quality});
    result[target]=await new Promise(done=>{
      const r=new FileReader(); r.onload=()=>done(r.result.split(',')[1]); r.readAsDataURL(b);
    });
  }
  return result;
}"""


async def bake_places():
    for sub in ['large','places','thumb']:
        (DEST/sub).mkdir(exist_ok=True,parents=True)
    places=json.loads((ROOT/'viewer_data.json').read_text())['places']
    sources=json.loads(Path(__file__).with_name("place_sources.json").read_text())
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Assets,directory=str(ROOT)))
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        async with async_playwright() as pw:
            browser=await pw.chromium.launch(channel='chrome',args=['--disable-gpu'])

            async def draw():
                page=await browser.new_page()
                await page.goto(f'http://127.0.0.1:{server.server_port}/paint.js')
                await page.add_script_tag(url='/paint.js')
                await page.add_script_tag(path=Path(__file__).with_name("guide_art.js"))
                while places:
                    p=places.pop()
                    width,dx,dy=FRAMES.get(p['slug'],({'food':155,'areas':315}.get(p['cat'],205),0,-16))
                    ref=sources[p['slug']]
                    # Show the full facade when a nearer roof conceals it.
                    portrait=ref['footprint'] if p['slug'] in {
                        'harkunvar-haveli','magen-abraham-synagogue','dada-harir-vav',
                        'hutheesing-jain-temple','mill-owners-association'
                    } else 0
                    sizes=await page.evaluate(DRAW,dict(width=width,x=p['x']+dx,y=p['y']+dy,
                                                       place=p,ref=ref,portrait=portrait))
                    for sub,encoded in sizes.items():
                        (DEST/sub/f"{p['slug']}.webp").write_bytes(base64.b64decode(encoded))
            await asyncio.gather(*(draw() for _ in range(3)))
            await browser.close()
    finally:
        server.shutdown()


if __name__=='__main__':
    asyncio.run(bake_places())
