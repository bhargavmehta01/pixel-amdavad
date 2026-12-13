// Exercise only local responses. No requests or records go to a public endpoint.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../worker/src/index.js';

const network=JSON.parse(readFileSync(new URL('../web/public/corridors.json',import.meta.url)));
const platforms=JSON.parse(readFileSync(new URL('../web/public/bus-stops.json',import.meta.url)));
assert.equal(platforms.version,network.version);
const metres=([x,y])=>[x/Math.SQRT2,y*Math.SQRT2];
function nearItinerary([x,y],stops){
  for(let k=1;k<stops.length;k++){
    const [a,b]=stops[k-1],[u,v]=stops[k],dx=u-a,dy=v-b;
    const f=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1)));
    if(Math.hypot(x-a-dx*f,y-b-dy*f)<400.25)return true;
  }
  return false;
}
for(const [id,route] of Object.entries(network.routes)){
  const stops=platforms.routes[id].map(i=>metres(platforms.stops[i].slice(1)));
  assert.ok(stops.length>=2);
  for(const run of route[3]){
    assert.ok(run.length>1);
    for(const i of run)
      assert.ok(nearItinerary(metres(network.points[i]),stops),'Beyond stop sequence on '+route[0]);
    for(let k=2;k<run.length;k++)
      assert.notEqual(run[k-2],run[k],'Immediate reversal on route '+id);
  }
  for(const stop of platforms.routes[id]||[])assert.ok(platforms.stops[stop]?.[0],id);
}

let t=1700000000,feed=t;
Date.now=()=>t*1000;
const edge=new Map(),pending=[];
globalThis.caches={default:{
  async match(request){
    const item=edge.get(request.url);
    if(item&&item.until>t)return item.response.clone();
  },
  async put(request,response){
    const maxAge=Number(response.headers.get('cache-control').match(/max-age=(\d+)/)[1]);
    edge.set(request.url,{until:t+maxAge,response});
  },
}};
let calls=0,line='1D',route='2945',speed=7,lon=72.577;
globalThis.fetch=async url=>{
  if(url.endsWith('vehicles_info.json'))return Response.json({t:feed,v:{test:{route:line,service:'Janmarg BRTS',next_stop:'Example'}}});
  assert.ok(url.endsWith('vehicle_positions.json'));
  calls++;
  function vehicle(id,timestamp){
    return {vehicle:{vehicle:{id,label:'AA01'},timestamp,trip:{routeId:route},
      position:{latitude:23.04,longitude:lon,bearing:80,speed}}};
  }
  return Response.json({header:{timestamp:feed,feedVersion:network.version},
    entity:[vehicle('test',feed),vehicle('expired',t-200),vehicle('future',t+45)]});
};
async function report(){
  const response=await worker.fetch(new Request('https://example.test/api/buses'),{},
    {waitUntil(job){pending.push(job);}});
  await Promise.all(pending.splice(0));
  const body=await response.json();
  assert.equal(response.status,200);
  assert.equal(body.buses.length,1);
  return body.buses[0];
}
const first=await report();
assert.equal(first.speed,7);
assert.equal(first.fleet,'AA01');
assert.equal(first.next,'Example');
assert.equal(first.prev,undefined);
t+=8;
assert.deepEqual(await report(),first);
assert.equal(calls,1);
t+=8;feed=t;lon+=.0006;
const second=await report();
assert.equal(second.prev.fix,first.fix);
assert.equal(second.prev.x,first.x);
t+=16;
assert.deepEqual(await report(),second);
t+=16;feed=t;line='1U';route='2952';
assert.equal((await report()).prev,undefined);
t+=115;feed=t;speed=300;
const late=await report();
assert.equal(late.speed,null);
assert.equal(late.prev,undefined);
console.log('Checked all route turnarounds, stop references, stale GPS, cached pairs, changed service and speed bounds.');
