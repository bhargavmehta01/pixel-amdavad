"""Apply reviewed geometry for the guide to a freshly built or existing atlas."""
import gzip
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ATLAS = ROOT / "web/public/atlas"
SOURCE = json.loads((ROOT / "pipeline/place_sources.json").read_text())
# These are part of the building layer. Never stamp a second icon on the roof.
INTEGRATED = {'bhadra-fort', 'sidi-saiyyed-mosque', 'jama-masjid', 'sidi-bashir-minars'}


def update():
    haveli = SOURCE['harkunvar-haveli']
    ring = haveli['outline']
    minars = SOURCE['sidi-bashir-minars']
    x, y = ring[0]
    for path in ATLAS.glob('*.bin'):
        i, j = map(int, path.stem.split('_'))
        if not (35 <= i <= 43 and 14 <= j <= 20):
            continue
        tile = json.loads(gzip.decompress(path.read_bytes()))
        changed = False
        if any(t[0] in INTEGRATED for t in tile.get('icons', [])):
            tile['icons'] = [t for t in tile['icons'] if t[0] not in INTEGRATED]
            if not tile['icons']:
                del tile['icons']
            changed = True
        objects = tile.get('objects', [])
        for obj in objects:
            if obj[1] == 'b' and obj[2] == minars['footprint']:
                height = round(2.7 * minars['heightMetres'], 2)
                if obj[3] != height or obj[5] >> 6 & 3 != 3:
                    obj[3] = height
                    obj[5] |= 3 << 6
                    changed = True
        # OSM way 49396521 fills a missing footprint. Approximate elevation
        # from the three gallery levels, with the same depth sort as the city.
        if (i, j) == (x // 1024, y // 1024):
            outline = [max(b for a,b in ring), 'b', haveli['footprint'], 30,
                       127, 3*256+128+9, [v for pt in ring for v in pt]]
            found = next((o for o in objects if o[1] == 'b' and o[2] == haveli['footprint']), None)
            if found != outline:
                if found:
                    objects.remove(found)
                objects.append(outline)
                objects.sort(key=lambda o: o[0])
                tile['objects'] = objects
                changed = True
        if changed:
            raw = json.dumps(tile, separators=(',', ':')).encode()
            path.write_bytes(gzip.compress(raw, compresslevel=5, mtime=0))


if __name__ == '__main__':
    update()
