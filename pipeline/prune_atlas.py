"""Remove distant features whose bounding rectangles cover a tile, but geometry does not."""
from functools import lru_cache
from pathlib import Path
import gzip,json
from shapely import LineString, Polygon, box, prepare

@lru_cache(maxsize=512)
def prepared(closed,points):
    coords=list(zip(points[::2],points[1::2]))
    geom=Polygon(coords) if closed else LineString(coords)
    prepare(geom)
    return geom

def prune_atlas():
    dst=Path(__file__).resolve().parent.parent/'web/public/atlas'
    for path in dst.glob('*.bin'):
        i,j=map(int,path.stem.split('_'))
        reach=box(i*1024-90,j*1024-90,i*1024+1114,j*1024+1114)
        cell=json.loads(gzip.decompress(path.read_bytes()))
        changed=False
        for key in ('water','rail','land'):
            if key not in cell:continue
            keep=[]
            for feature in cell[key]:
                closed,pts=(False,feature) if key=='rail' else feature[:2]
                if key=='land':closed=not closed.startswith('lin:')
                if len(pts)<64 or prepared(closed,tuple(pts)).intersects(reach):
                    keep.append(feature)
            if len(keep)!=len(cell[key]):
                changed=True
                cell[key]=keep
        if changed:
            data=json.dumps(cell,separators=(',',':')).encode()
            temp=path.with_suffix('.tmp')
            temp.write_bytes(gzip.compress(data,compresslevel=5,mtime=0))
            temp.replace(path)

if __name__=='__main__':
    prune_atlas()
