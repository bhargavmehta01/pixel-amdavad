"""Check actual place coordinates, card selections and map gestures in Chrome."""

import gzip
import json
import math
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

public = Path(__file__).resolve().parents[1] / "web/public"
places = json.loads((public / "viewer_data.json").read_text())["places"]
by_slug = {p["slug"]: p for p in places}
assert len(by_slug) == len(places) == 77
for trail in json.loads((public / "trails_data.json").read_text())["trails"]:
    for stop in trail["stops"]:
        p = by_slug[stop["slug"]]
        assert all(p[k] == stop[k] for k in ("lat", "lng", "x", "y", "name", "gu")), (
            stop
        )

# These drawings must be bound to a real footprint at the card's coordinates.
for slug, seed in {
    "sidi-bashir-minars": 878541260,
    "harkunvar-haveli": 1408148130,
    "sabarmati-ashram": 3183589299,
    "cept-university": 3903762000,
    "jama-masjid": 3859228289,
    "swaminarayan-kalupur": 1099545035,
    "isro-sac": 2814565240,
    "badshah-no-hajiro": 3729848453,
    "sarkhej-roza": 458701046,
    "kalupur-railway-station": 1807800676,
    "hutheesing-jain-temple": 4143270621,
    "tagore-memorial-hall": 3063038838,
}.items():
    p = by_slug[slug]
    x, y = p["x"] * 2, p["y"] * 2
    filename = public / "atlas" / f"{math.floor(x / 1024)}_{math.floor(y / 1024)}.bin"
    data = json.loads(gzip.decompress(filename.read_bytes()))
    matches = [obj for obj in data["objects"] if obj[1] == "b" and obj[2] == seed]
    assert len(matches) == 1, slug
    ring = matches[0][6]
    assert min(ring[::2]) < x < max(ring[::2]) and min(ring[1::2]) < y < max(
        ring[1::2]
    ), slug
    if slug == "swaminarayan-kalupur":
        assert len(matches[0][7]) == 3


def compare_scales(browser, base):
    """Compare pixels in the shipped overview with the independent detail renderer."""
    page = browser.new_page()
    page.goto(base.rstrip("/") + "/paint.js", wait_until="domcontentloaded")
    page.add_script_tag(url="/paint.js")
    seen = []
    for slug in by_slug:
        p = by_slug[slug]
        # Render at four times the overview scale, then compare the same ground window.
        score = page.evaluate(
            """async ([x,y])=>{
          const col=Math.floor(x/256),row=Math.floor(y/256);
          const asset='/overview/15/'+(16+Math.floor(col/4))+'_'+(8+Math.floor(row/4))+'.webp?v=14';
          const img=await createImageBitmap(await (await fetch(asset)).blob());
          const tile=await renderTile(16,col,row,true);
          const ctx=new OffscreenCanvas(128,128).getContext('2d',{willReadFrequently:true});
          ctx.imageSmoothingQuality='high';
          ctx.drawImage(img,128*(col%4),128*(row%4),128,128,0,0,128,128);
          const a=ctx.getImageData(0,0,128,128).data;
          ctx.drawImage(tile,0,0,128,128);
          const b=ctx.getImageData(0,0,128,128).data;
          let sum=0,large=0;
          for(let j=0;j<a.length;j+=4){
            let diff=0;
            for(let k=0;k<3;k++)diff+=Math.abs(a[j+k]-b[j+k]);
            sum+=diff/3;
            if(diff/3>45)large++;
          }
          return [sum/16384,large/16384];
        }""",
            [p["x"], p["y"]],
        )
        seen.append((slug, *[round(v, 4) for v in score]))
    print(f"Compared {len(seen)} overview windows vs 4× detail, worst mean error",
          max(seen,key=lambda row:row[1]), "worst fraction over 45",max(seen,key=lambda row:row[2]))
    for slug, mean, large in seen:
        assert mean < 12 and large < 0.05, (slug, mean, large)
    page.close()


def check(browser, base, width):
    mobile = width < 500
    page = browser.new_page(
        viewport=dict(width=width, height=840),
        device_scale_factor=2,
        has_touch=mobile,
        reduced_motion="reduce",
    )
    page.set_default_timeout(16000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.goto(base, wait_until="domcontentloaded")
    page.wait_for_selector(".pin[data-place=atal-bridge]:not(.hide) .b")
    assert page.evaluate("""()=>paApp.data.places.every(p=>{
        const [x,y]=paApp.ll2px(p.lng,p.lat);
        return Math.hypot(x-p.x,y-p.y)<.2 && p.pin.dataset.place===p.slug;
    })""")
    # An unmodified world item must serve both transit and normal views.
    assert page.evaluate("""()=>{
      const a=viewer.world.getItemAt(0),q=paApp.data.places.find(p=>p.slug==='vastrapur-lake');
      for (const z of [3.2,8.2,16,36,18,3.2]){
        paApp.transitView(z<15);
        paApp.flyTo(q.x,q.y,z,true);
        const [x,y]=Object.values(paApp.fromVp(viewer.viewport.getCenter(true)));
        if (Math.hypot(x-q.x,y-q.y)>.2 || a!==viewer.world.getItemAt(0) ||
            a.getOpacity()!==1 || viewer.world.getItemCount()!==2) return false;
      }
      paApp.transitView(false);
      return true;
    }""")

    def aim(slug):
        page.evaluate(
            """slug=>{
          const p=paApp.data.places.find(q=>q.slug===slug);
          paApp.flyTo(p.x,p.y,paApp.LOGICAL_W/530,true);
          paApp.declutter();
        }""",
            slug,
        )
        locator = page.locator(f'.pin[data-place="{slug}"]:not(.hide) .b')
        locator.wait_for(state="visible")
        return locator

    for slug in ["atal-bridge", "swaminarayan-kalupur", "isro-sac"]:
        badge = aim(slug)
        box = badge.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        assert y > 112, (slug, box)
        zoom = page.evaluate("viewer.viewport.getZoom(true)")
        # A pan that starts on the badge and finishes over the moving badge
        # must pan the camera without triggering a card.
        center = page.evaluate("viewer.viewport.getCenter(true).x")
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 58, y + 42, steps=10)
        page.mouse.up()
        page.wait_for_timeout(150)
        assert page.evaluate("viewer.viewport.getCenter(true).x") != center, slug
        assert not page.evaluate("paApp.current?.slug"), slug
        assert abs(page.evaluate("viewer.viewport.getZoom(true)") - zoom) < 0.01
        badge = aim(slug)
        # The open area between a badge and its anchor must not be a button.
        box = badge.bounding_box()
        if mobile:
            page.touchscreen.tap(x, box["y"] + box["height"] + 22)
        else:
            page.mouse.click(x, box["y"] + box["height"] + 22)
        assert not page.evaluate("paApp.current?.slug"), slug
        assert abs(page.evaluate("viewer.viewport.getZoom(true)") - zoom) < 0.01
        badge.tap() if mobile else badge.click()
        page.wait_for_function("slug=>paApp.current?.slug===slug", arg=slug)
        page.wait_for_function('document.querySelector(".place-hero")?.naturalWidth>0')
        assert slug in page.locator(".place-hero").get_attribute("src")
        assert page.locator(".pin.on .b").bounding_box()["y"] > 108, slug
        page.locator(".dock [data-act=close]").click()
    if mobile:
        page.set_viewport_size({"width":width,"height":700})
        page.wait_for_function("viewer.container.clientHeight===700")
        page.evaluate("()=>paApp.openPlace(paApp.data.places.find(p=>p.slug==='sidi-bashir-minars'),true)")
        page.wait_for_function("""()=>{
          const p=paApp.current, badge=p.pin.querySelector('.b').getBoundingClientRect();
          const at=viewer.viewport.pixelFromPoint(paApp.toVp(p.x,p.y),true);
          const scale=viewer.viewport.getZoom(true)*innerWidth/paApp.LOGICAL_W;
          return badge.top>108 && badge.bottom<at.y-31*scale
              && at.y+6*scale<document.querySelector('.dock').offsetTop;
        }""",timeout=3000)
    # All cards must show their own image, marker type and external reference.
    count = page.evaluate("""async ()=>{
      for (const p of paApp.data.places) {
        paApp.openPlace(p,true);
        const img=document.querySelector('.place-hero');
        await img.decode();
        const frame=img.getBoundingClientRect();
        if(Math.abs(frame.width-frame.height*1.6)>2 && getComputedStyle(img).objectFit==='cover')
          throw new Error('Cropped illustration for '+p.slug);
        const links=document.querySelectorAll('.place-links a');
        if (!img.currentSrc.includes('/'+p.slug+'.webp') || !p.pin.classList.contains('on')
            || document.querySelector('.meta-badges [data-kind]')?.dataset.kind !== p.kind
            || links[1]?.getAttribute('href') !== p.source
            || links[0]?.href.indexOf('mlat='+p.lat+'&mlon='+p.lng) < 0)
          throw new Error('Card mismatch for '+p.slug);
      }
      return paApp.data.places.length;
    }""")
    assert count == 77
    assert not errors, errors
    page.close()
    print(
        f"Passed {width}px drag, tap, blank space, transit zoom, pins and all trail links"
    )


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        compare_scales(browser, sys.argv[1])
        for width in (1360, 390):
            check(browser, sys.argv[1], width)
        browser.close()
