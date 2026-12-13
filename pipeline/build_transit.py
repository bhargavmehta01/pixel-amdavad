"""Compile road-aligned routes and railway geometry in the illustrated map projection.
Input: extract_osm.py and https://maps.reclaim.city/gtfs/ahmedabad.zip.
A shape is a hint, never a line segment to draw. Every output edge comes from
the same OSM way as the painted road. Gaps stay disconnected.
"""
from collections import defaultdict
from pathlib import Path
import csv, io, json, zipfile, heapq, math
import numpy as np
import shapely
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
    # Stop coordinates distinguish the offset, centre and reversed shapes
    # in this GTFS. Estimate a signed correction *for each direction* from
    # its own stops. Vehicle GPS and the rendered roads stay untouched.
    stops={r['stop_id']:(r['stop_name'],float(r['stop_lon']),float(r['stop_lat'])) for r in rows('stops')}
    trip_routes={r['trip_id']:r['route_id'] for r in rows('trips') if r['route_id'] in routes}
    timings=defaultdict(list)
    for r in rows('stop_times'):
        if r['trip_id'] in trip_routes:
            timings[r['trip_id']].append((int(r['stop_sequence']),r['stop_id']))
    itinerary={}
    for tid,order in timings.items():
        rid=trip_routes[tid]
        if len(order)>len(itinerary.get(rid,())):
            itinerary[rid]=[name for _,name in sorted(order) if name in stops]
    # Short services can reuse the shape id of a much longer trip. For
    # these, restrict the road search to their own ordered platforms.
    for rid,refs in itinerary.items():
        if rid not in shapes and len(refs)>1:
            shapes[rid]=[(k,*stops[ref][1:]) for k,ref in enumerate(refs)]
    links=defaultdict(list)
    nodes={}
    xy=[]
    edges=[]
    priority=[]
    oneway=[]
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
                if not r['oneway']:links[now].append((prev,d))
                edges.append((prev,now))
                oneway.append(r['oneway'])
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
    directed=np.array(oneway)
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
    stop_ids={}
    def samples(shape):
        v=np.diff(shape,axis=0)
        dist=np.linalg.norm(v,axis=1)
        steps=np.ceil(dist/18).astype(int)
        ii=np.repeat(np.arange(len(v)),steps)
        frac=(np.arange(len(ii))-(np.cumsum(steps)-steps)[ii]+.5)/steps[ii]
        return shape[ii]+v[ii]*frac[:,None], v[ii]/dist[ii,None]

    for rid,shape in shapes.items():
        _,lons,lats=zip(*sorted(shape))
        shape=np.array(UTM.transform(lons,lats)).T
        points,tangent=samples(shape)
        if not len(points) or len(itinerary.get(rid,()))<2:continue
        normal=tangent[:,::-1]*[1,-1]
        _,lng,lat=zip(*(stops[q] for q in itinerary[rid]))
        platforms=np.array(UTM.transform(lng,lat)).T
        # The feed can conflate identically named stops in distant districts.
        # Omit isolated platforms (>3 km from either neighbour), including
        # a lone terminal following several such gaps. Preserve express legs.
        jumps=np.linalg.norm(np.diff(platforms,axis=0),axis=1)>3000
        if len(jumps)>1:
            isolated=np.r_[False,jumps[:-1]&jumps[1:],False]
            core=np.flatnonzero(~isolated[1:-1])+1
            if len(core):
                isolated[0]=isolated[1] and math.dist(platforms[0],platforms[core[0]])>3000
                isolated[-1]=isolated[-2] and math.dist(platforms[-1],platforms[core[-1]])>3000
            if (~isolated).sum()<2:continue
            platforms=platforms[~isolated]
            itinerary[rid]=[q for q,skip in zip(itinerary[rid],isolated) if not skip]
        gap,closest=cKDTree(points).query(platforms)
        signed=((platforms-points[closest])*normal[closest]).sum(axis=1)
        offset=np.clip(np.median(signed),-55,55) if len(signed)>=3 else 0
        probe=points+normal*offset
        # Even a unique shape_id can carry the entire parent service. Keep
        # only consecutive platform pairs in order. Where the shape reverses
        # or goes on an implausible detour, use the stops as search hints.
        # No stop-to-stop lines are emitted, only matched road segments.
        legs=[]
        chain=np.r_[0,np.cumsum(np.linalg.norm(np.diff(points,axis=0),axis=1))]
        for k,(first,last) in enumerate(zip(closest,closest[1:])):
            pair=platforms[k:k+2]
            direct=np.linalg.norm(pair[1]-pair[0])
            if (first<last and max(gap[k:k+2])<90 and
                    chain[last]-chain[first]<=direct*1.55+120):
                legs.append((probe[first:last+1],tangent[first:last+1]))
            elif direct<2400:
                legs.append(samples(pair))
        if not legs:continue
        probe,tangent=(np.vstack(arrays) for arrays in zip(*legs))
        if not len(probe):continue
        _,idx=tree.query(probe,k=20)
        cand=ids[idx]
        residual=probe[:,None,:]-a[cand]
        u=delta[cand]/length[cand,None]
        along=np.clip((u*residual).sum(axis=2),0,length[cand])
        offsets=np.linalg.norm(residual-u*along[:,:,None],axis=2)
        dot=(u*tangent[:,None,:]).sum(axis=2)
        lanes=pref[cand]
        if routes[rid][1]!='AJL':lanes=np.where(lanes<0,17,lanes)
        score=offsets+48*(1-np.abs(dot))+lanes
        score[(offsets>42) | ((dot<0)&directed[cand])]=1e6
        pick=score.argmin(axis=1)
        # Bound even long, unsplit OSM edges to the published sequence of
        # stops. Don't retain a spur across town for a short working.
        visible=[p for p in platforms if inside(*en_to_px(META,*p))]
        if len(visible)<2:continue
        corridor=shapely.LineString(visible)
        cache={}
        def near(node):
            if node not in cache:
                cache[node]=shapely.Point(coords[node]).distance(corridor)<=400
            return cache[node]
        chunks=[]
        chunk=[]
        last=None
        def finish():
            # Collapse tiny detours when successive sample matches double back
            # over an edge. Preserve larger terminal loops.
            path=[]
            for node in chunk:
                if node in path[-10:]:
                    k=len(path)-1-path[::-1].index(node)
                    if k==len(path)-2 or sum(math.dist(xy[left][:2],xy[right][:2]) for left,right in zip(path[k:],path[k+1:]))<150:
                        del path[k+1:]
                        continue
                path.append(node)
            start=0
            for index,node in enumerate(path):
                if near(node):continue
                if index-start>1:
                    chunks.append([used.setdefault(q,len(used)) for q in path[start:index]])
                start=index+1
            if len(path)-start>1:
                chunks.append([used.setdefault(q,len(used)) for q in path[start:]])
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
    sequence={}
    for rid in output:
        seq=[]
        for ref in itinerary.get(rid,[]):
            name,lng,lat=stops[ref]
            coords=geo((lng,lat))
            if inside(*coords):seq.append(stop_ids.setdefault(ref,len(stop_ids)))
        if seq:sequence[rid]=seq
    save('bus-stops.json',dict(version=next(rows('feed_info'))['feed_version'],routes=sequence,
        stops=[[stops[i][0],*geo(stops[i][1:])] for i in stop_ids]))
    pts=[project(xy[k][0],xy[k][1],1.8 if xy[k][2] else 0) for k in used]
    print(len(output),'mapped directions,',len(pts),'shared vertices')
    save('corridors.json',dict(points=pts,routes=output,version=next(rows('feed_info'))['feed_version']))

if __name__=='__main__':
    rail()
    buses()
