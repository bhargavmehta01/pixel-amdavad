"""Offline regression checks for the public guide. Run from any directory."""
from pathlib import Path
import gzip
import json
from shapely.geometry import LineString, Point, Polygon

ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / 'web/public'
guide = json.loads((PUB / 'viewer_data.json').read_text())['places']
refs = json.loads((ROOT / 'pipeline/place_sources.json').read_text())
assert len(refs) == 77 and set(refs) == {p['slug'] for p in guide}
for p in guide:
    slug = p['slug']
    ref = refs[slug]
    assert ref['kind'] in {'building','site','street','venue','area','park','bridge','lake'}, slug
    assert ref['link'].startswith('https://'), slug
    assert ref['kind'] == p['kind'] and ref['link'] == p['source'], slug
    assert [p['lat'],p['lng']] == ref['point'], slug
    assert 22.98 < p['lat'] < 23.12 and 72.49 < p['lng'] < 72.66, slug
    xy = Point(2*p['x'],2*p['y'])
    tile = PUB / 'atlas' / f'{int(xy.x//1024)}_{int(xy.y//1024)}.bin'
    data = json.loads(gzip.decompress(tile.read_bytes()))
    if ref.get('footprint'):
        matches = [o[6] for o in data['objects'] if o[1]=='b' and o[2]==ref['footprint']]
        assert len(matches)==1, slug
        assert not any(t[0] == slug for t in data.get('icons', [])) or slug in {
            'narendra-modi-stadium', 'kankaria-lake'
        }, slug
        if ref.get('heightMetres'):
            obj = next(o for o in data['objects'] if o[1]=='b' and o[2]==ref['footprint'])
            assert abs(obj[3]/2.7-ref['heightMetres'])<0.01, slug
        a = matches[0]
        assert Polygon(zip(a[::2],a[1::2])).distance(xy)<0.3, slug
    if ref.get('line'):
        pts = ref['line']
        assert LineString(pts).distance(xy)<0.45, slug
    if ref['kind']=='lake':
        assert any(Polygon(zip(a[::2],a[1::2])).covers(xy) for closed,a,*_ in data['water'] if closed), slug
    if ref.get('outline'):
        assert Polygon(ref['outline']).covers(xy), slug
    assert p['img'] == '/overview/places/'+slug+'.webp'
    assert all((PUB / 'overview' / size / (slug+'.webp')).is_file() for size in ['thumb','places','large']),slug
print('Checked 77 location records, types, mapped sources and image sets, including',
      sum(bool(r.get('footprint')) for r in refs.values()),'building targets')
