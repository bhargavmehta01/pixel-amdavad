"""Compile road-aligned routes and railway geometry in the illustrated map projection.
Input: extract_osm.py and https://maps.reclaim.city/gtfs/ahmedabad.zip.
A shape is a hint, never a line segment to draw. Every output edge comes from
the same OSM way as the painted road. Gaps stay disconnected.
"""
from collections import defaultdict
from pathlib import Path
import csv, io, json, zipfile, heapq, math
import numpy as np
from scipy.spatial import cKDTree
from proj import load_meta, ll_to_px, UTM, en_to_px

ROOT = Path(__file__).resolve().parent.parent
CACHE=ROOT/'.cache'
OUT=ROOT/'web/public'
META=load_meta(ROOT/'out/meta.json')
def read(name):
    return json.loads((CACHE/'osm'/f'{name}.json').read_text())
def save(name,data):
    (OUT/name).write_text(json.dumps(data, ensure_ascii=False, separators=(',',':')))
def inside(x,y):
    return -16384<x<49152 and -8192<y<24576
def project(e,n,h=0):
    # atlas stores 1/8 px at twice the logical scale
    return tuple(round(v*16)/16 for v in en_to_px(META,e,n,h))
def geo(p):
    return project(*UTM.transform(*p))

def rail():
    stations=[]
    for p in read('places'):
        if p['kind'] not in ('station','halt') or p['station'] in ('subway','light_rail','monorail') or not p['ref']:continue
        xy=geo((p['lon'],p['lat']))
        if inside(*xy):
            stations.append([p['name'],p['gu'],p['ref'],*xy])
    tracks=[]
    for way in read('rails'):
        if way['rw']!='rail' or way['tunnel']:continue
        coords=[project(*UTM.transform(*p),.8 if way['bridge'] else 0) for p in way['pts']]
        if any(inside(*p) for p in coords):tracks.append([x for p in coords for x in p])
    print('Rail',len(tracks),len(stations),[(p[0],p[2]) for p in stations])
    save('rail.json',dict(stations=stations,tracks=tracks))

def buses():
    feed=zipfile.ZipFile(CACHE/'ahmedabad.zip')
    def rows(name):
        return csv.DictReader(io.TextIOWrapper(feed.open(name+'.txt'), encoding='utf-8-sig'))
    routes={r['route_id']:[r['route_short_name'],r['agency_id'],r['route_long_name']]
            for r in rows('routes') if r['agency_id'] in ('AMTS','AJL')}
    shapes=defaultdict(list)
    for r in rows('shapes'):
        if r['shape_id'] in routes:
            shapes[r['shape_id']].append((int(r['shape_pt_sequence']),float(r['shape_pt_lon']),float(r['shape_pt_lat'])))
    links=defaultdict(list)
    nodes={}
    xy=[]
    edges=[]
    priority=[]
    for r in read('roads'):
        if r['hw'] in {'footway','pedestrian','track','cycleway','path'}:continue
        e,n=UTM.transform(*zip(*r['pts']))
        prev=None
        for point,E,N in zip(r['pts'],e,n):
            if not inside(*en_to_px(META,E,N)):
                prev=None
                continue
            key=(*point,r['bridge'])
            if key not in nodes:
                nodes[key]=len(xy)
                xy.append((E,N,r['bridge']))
            now=nodes[key]
            if prev is not None and prev!=now:
                d=math.dist(xy[prev][:2],xy[now][:2])
                links[prev].append((now,d))
                links[now].append((prev,d))
                edges.append((prev,now))
                brts=r['hw']=='busway' or 'brts' in r['name'].lower()
                priority.append(-17 if brts else 43 if r['hw'] in ('living_street','service','residential','unclassified') else 9 if r['hw']=='tertiary' else 0)
            prev=now
    # Sample segments to index nearby streets, then find exact projections.
    coords=np.array(xy)[:,:2]
    ends=np.array(edges)
    a=coords[ends[:,0]]
    delta=coords[ends[:,1]]-a
    length=np.linalg.norm(delta,axis=1)
    count=np.ceil(length/9).astype(int)
    ids=np.repeat(np.arange(len(a)),count)
    t=(np.arange(len(ids))-(np.cumsum(count)-count)[ids]+.5)/count[ids]
    tree=cKDTree(a[ids]+delta[ids]*t[:,None])
    pref=np.array(priority)
    print(len(edges),'routable segments',len(routes),'routes')
    def connect(i,j,limit):
        if i==j:return [i]
        queue=[(0,i,0)]
        costs={i:0}
        prev={}
        while queue:
            score,k,cost=heapq.heappop(queue)
            if score>limit:break
            if cost>costs[k]:continue
            if k==j:
                path=[j]
                while k!=i:
                    k=prev[k]
                    path.append(k)
                return path[::-1]
            for nxt,dist in links[k]:
                new=cost+dist
                if new < costs.get(nxt,limit):
                    costs[nxt]=new
                    prev[nxt]=k
                    heapq.heappush(queue,(new+math.dist(xy[nxt][:2],xy[j][:2]),nxt,new))
        return []
    used={}
    output={}
    for rid,shape in shapes.items():
        _,lons,lats=zip(*sorted(shape))
        shape=np.array(UTM.transform(lons,lats)).T
        v=np.diff(shape,axis=0)
        dist=np.linalg.norm(v,axis=1)
        steps=np.ceil(dist/18).astype(int)
        ii=np.repeat(np.arange(len(v)),steps)
        if not len(ii):continue
        frac=(np.arange(len(ii))-(np.cumsum(steps)-steps)[ii]+.5)/steps[ii]
        points=shape[ii]+v[ii]*frac[:,None]
        # Tracker shapes can run parallel to the actual corridor by ~40 m.
        # Evaluate plausible roadways on both sides, including median bus lanes.
        tangent=v[ii]/dist[ii,None]
        normal=tangent[:,::-1]*[1,-1]
        samples=points[:,None,:]+normal[:,None,:]*np.array([0,40,-40])[None,:,None]
        _,idx=tree.query(samples,k=10)
        cand=ids[idx.reshape(len(points),-1)]
        residual=points[:,None,:]-a[cand]
        u=delta[cand]/length[cand,None]
        along=np.clip((u*residual).sum(axis=2),0,length[cand])
        offsets=np.linalg.norm(residual-u*along[:,:,None],axis=2)
        dot=(u*(v[ii]/dist[ii,None])[:,None,:]).sum(axis=2)
        lanes=pref[cand]
        if routes[rid][1]!='AJL':lanes=np.where(lanes<0,17,lanes)
        # Offset applies only to candidate search. Never displace GPS reports.
        score=np.minimum(offsets,abs(offsets-40)+5)+48*(1-np.abs(dot))+lanes
        score[offsets>60]=1e6
        pick=score.argmin(axis=1)
        chunks=[]
        chunk=[]
        last=None
        def finish():
            if len(chunk)>1:
                chunks.append([used.setdefault(q,len(used)) for q in chunk])
            chunk.clear()
        for k,c in enumerate(pick):
            if offsets[k,c]>60 or abs(dot[k,c])<.64 or score[k,c]>55:
                continue
            edge=edges[cand[k,c]]
            start,end=edge if dot[k,c]>0 else edge[::-1]
            if (start,end)==last:continue
            last=(start,end)
            if chunk:
                d=math.dist(xy[chunk[-1]][:2],xy[start][:2])
                bridge=connect(chunk[-1],start,min(205,1.32*d+18)) if d<170 else []
                if not bridge:finish()
                else:chunk.extend(bridge[1:])
            if not chunk:chunk.append(start)
            chunk.append(end)
        finish()
        if chunks:output[rid]=[*routes[rid],chunks]
    pts=[project(xy[k][0],xy[k][1],1.8 if xy[k][2] else 0) for k in used]
    print(len(output),'mapped directions,',len(pts),'shared vertices')
    save('corridors.json',dict(points=pts,routes=output,version=next(rows('feed_info'))['feed_version']))

if __name__=='__main__':
    rail()
    buses()
