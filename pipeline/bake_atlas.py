"""Bake the overview using the exact same renderer as the close-up worker.
Requires Python playwright, Chrome and Pillow. Run after build_atlas.py.
"""
import asyncio
import base64
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.async_api import async_playwright
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent / 'web/public'
DEST = ROOT / 'overview'


class Assets(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


async def bake():
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Assets,directory=str(ROOT)))
    Thread(target=server.serve_forever,daemon=True).start()
    tiles = [(i,j) for i in range(64) for j in range(32)]
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel='chrome',args=['--disable-gpu'])
        async def draw():
            page = await browser.new_page()
            await page.goto(f'http://127.0.0.1:{server.server_port}/paint.js')
            await page.add_script_tag(url='/paint.js')
            while tiles:
                x,y=tiles.pop()
                encoded = await page.evaluate('''async ([x,y,plan])=>{
                  const c=new OffscreenCanvas(512,512), ctx=c.getContext("2d");
                  ctx.imageSmoothingQuality="high";
                  for(let i=0;i<2;i++)for(let j=0;j<2;j++){
                    const part=await renderTile(15,2*x+i-32,2*y+j-16,true,plan);
                    ctx.drawImage(part,i*256,j*256,256,256);
                    part.width=part.height=1;
                  }
                  const b=await c.convertToBlob({type:"image/webp",quality:.92});
                  return await new Promise(done=>{
                    const reader=new FileReader();
                    reader.onload=()=>done(reader.result.split(',')[1]);
                    reader.readAsDataURL(b);
                  });
                }''',[x,y,DEST.name=='plan'])
                (DEST/f'15/{x}_{y}.webp').write_bytes(base64.b64decode(encoded))
                if len(tiles)%256==0:
                    print(len(tiles),'remaining')
        await asyncio.gather(*(draw() for i in range(5)))
        await browser.close()
    server.shutdown()


def mosaic(level, x, y, width, height):
    im=Image.new('RGB',(width,height),'#f1ddb9')
    for j in range(max(0,y//512),min(max(1,2**(level-10)),(y+height+511)//512)):
        for i in range(max(0,x//512),min(max(1,2**(level-9)),(x+width+511)//512)):
            with Image.open(DEST/f'{level}/{i}_{j}.webp') as tile:
                im.paste(tile,(512*i-x,512*j-y))
    return im


def pyramid():
    for level in range(14,-1,-1):
        dst=DEST/str(level)
        dst.mkdir(exist_ok=True)
        w,h=min(512,2**level),min(512,max(1,2**(level-1)))
        for j in range(max(1,2**(level-10))):
            for i in range(max(1,2**(level-9))):
                # Include neighbours in the filter support at every join.
                patch=mosaic(level+1,i*1024-6,j*1024-6,w*2+12,h*2+12)
                small=patch.resize((w+6,h+6), Image.Resampling.LANCZOS).crop((3,3,w+3,h+3))
                small.save(dst/f'{i}_{j}.webp',quality=93)
if __name__=='__main__':
    if '--plan' in sys.argv: DEST=ROOT/'plan'
    (DEST/'15').mkdir(parents=True,exist_ok=True)
    asyncio.run(bake())
    pyramid()
    if DEST.name=='plan': sys.exit(0)
    from bake_places import bake_places
    asyncio.run(bake_places())
