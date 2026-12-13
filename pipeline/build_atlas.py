"""Pack projected geometry for independent, zoomable Canvas tiles. Run after extract_osm."""
import gzip
import json
import math
from collections import defaultdict
import numpy as np
from shapely.geometry import LineString, Polygon
from shapely import union_all, make_valid, get_parts
import render_amdavad_65k as scene
from proj import en_to_px, ll_to_px
from amdavad_catalog import PLACES

PUBLIC = scene.ROOT / "web/public"
SIZE = 1024


def coords(ring):
    return (np.round(ring * 8) / 8).ravel().tolist()


def build():
    dst = PUBLIC / "atlas"
    dst.mkdir(exist_ok=True)
    meta = scene.G_META
    cells = defaultdict(lambda: defaultdict(list))

    def place(bounds, layer, obj, pad=12):
        x, y, r, b = bounds
        for j in range(max(-16, int((y-pad)//SIZE)), min(48, int((b+pad)//SIZE)+1)):
            for i in range(max(-32, int((x-pad)//SIZE)), min(96, int((r+pad)//SIZE)+1)):
                cells[i,j][layer].append(obj)

    def bounds(p):
        return (*p.min(axis=0), *p.max(axis=0))

    for name, _, p, holes in scene.G_LANDUSE:
        place(bounds(p), 'land', [name, coords(p), *map(coords, holes)], 40)
    # Adjacent OSM water polygons share administrative cut edges. Merge them
    # before stroking banks to avoid drawing a path across the Sabarmati.
    lakes = []
    for closed, p, holes, name in scene.G_WATER:
        if closed:
            lakes.append(make_valid(Polygon(p, holes)))
        elif name != "Sabarmati River":
            place(bounds(p), 'water', [False, coords(p)])
    for poly in get_parts(union_all(lakes)):
        if poly.geom_type=="Polygon":
            place(poly.bounds,'water',[True,coords(np.asarray(poly.exterior.coords)),
                   *(coords(np.asarray(h.coords)) for h in poly.interiors)],35)
    raw = json.loads((scene.OSM_DIR / 'roads.json').read_text())
    routes = []
    for i, (kind, _, p, bridge, one_way, box) in enumerate(scene.G_ROADS):
        width = 18 if kind=='busway' else scene.ROAD_W.get(kind, scene.PATH_W.get(kind,5))*2
        path = kind in scene.PATH_W
        place(box,'roads',[width, int(bridge), int(path),coords(p)])
        if kind in ('primary','secondary','trunk') and LineString(p).length > 620:
            routes.append(coords(p/2))
        if raw[i]['name']=='Kankaria Lake Front Walkway' and len(p)>20:
            train = p
        if raw[i]['name']=='Atal Pedestrian Bridge':
            bridge_path = p
    for kind, p, tunnel in scene.G_RAILS:
        if not tunnel:
            place(bounds(p), 'rail', coords(p))
    for depth, _, _, base, _, _, height, area, _, _, flags, seed, box in scene.G_BUILDINGS:
        place(box,'objects',[round(-depth-meta['origin'][1],2),'b',seed,round(height*2.7,2),
                             round(area),flags,coords(base)], 16)
    for depth,x,y,r,k,s in scene.G_TREES:
        place((x,y,x,y),'objects',[round(y,2),'t',s,round(x,2),r,k],55)
    for d,e,n,h,u,v,k,s in scene.G_VEHICLES:
        if k == 'bus': continue  # reserve buses for GPS reports
        x,y=en_to_px(meta,e,n,h)
        place((x,y,x,y),'objects',[round(y,2),'v',s,round(x,2),round(math.atan2(-(u+v)*.5,u-v),3),k],28)
    for d,e,n,u,v in scene.G_LAMPS:
        x,y=en_to_px(meta,e,n)
        place((x,y,x,y),'objects',[round(y,2),'l',0,round(x,2),1 if u>v else -1],32)
    for _,x,y,_,s in scene.G_UMBRELLAS:
        place((x,y,x,y),'objects',[round(y,2),'u',s,round(x,2)],22)

    # Align custom drawings with the same places used for search, trails and pins.
    for p in PLACES:
        slug = p['slug']
        if slug not in {'narendra-modi-stadium','bhadra-fort','atal-bridge','teen-darwaja',
                        'jama-masjid','sidi-saiyyed-mosque','kankaria-lake','sidi-bashir-minars','manek-chowk'}:
            continue
        x,y = ll_to_px(meta,p['lng'],p['lat'])
        extra = coords(bridge_path) if slug=='atal-bridge' else coords(train) if slug=='kankaria-lake' else []
        place((x,y,x,y),'icons',[slug,x,y,extra],1450 if extra else 520)

    river = next(w for w in json.loads((scene.OSM_DIR / "water.json").read_text())
                 if w['name']=='Sabarmati River' and len(w['pts'])>100)
    channel = [ll_to_px(meta,*pt) for pt in river['pts'] if 23.0 < pt[1] < 23.063]
    (PUBLIC/'movement.json').write_text(json.dumps(dict(traffic=routes,train=coords(train/2),
        river=coords(np.asarray(channel)/2)),separators=(',',':')))
    for j in range(-16,48):
        for i in range(-32,96):
            cell = cells[i,j]
            if 'objects' in cell:
                cell['objects'].sort(key=lambda item:item[0])
            if 'roads' in cell:
                cell['roads'].sort(key=lambda r:(r[1],r[0]))
            data = json.dumps(cell,separators=(',',':')).replace('.0,',',').encode()
            (dst/f'{i}_{j}.bin').write_bytes(gzip.compress(data, compresslevel=5, mtime=0))
    print(f'{len(cells)} cells, {len(routes)} roads, {len(channel)} river points')


if __name__ == '__main__':
    scene.prepare_scene()
    build()
    from prune_atlas import prune_atlas
    prune_atlas()
