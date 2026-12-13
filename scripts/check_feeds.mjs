// Run with Node 22.13+ from the repository. This test does not use network or a live database.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../worker/src/index.js';

const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8'));
const env={DISABLE_ADSB_FI:'1',DB:{prepare(sql){
  const stmt=db.prepare(sql);
  let fields=[];
  return {
    bind(...args){fields=args;return this;},
    async first(){return stmt.get(...fields);},
    async run(){return {meta:stmt.run(...fields)};}
  };
}}};
const epoch=86400*20900;
let t=epoch;
Date.now=()=>t*1000;
const get=async path=>(await worker.fetch(new Request('https://example.test/api/'+path),env,{waitUntil(){}})).json();
let release;
const first=new Promise(resolve=>{release=resolve;});
let calls=0;
globalThis.fetch=async url=>{
  if(url.startsWith('https://aviationweather.gov/'))return Response.json([]);
  assert.ok(url.startsWith('https://api.adsb.lol/'));
  if(++calls===1)await first;
  if(calls===2)return Response.json({ac:[],now:t});
  if(calls===3)return Response.json({ac:[],now:t-100});
  const base={hex:'112233',lat:23.077,lon:72.635,alt_baro:'ground',gs:11,seen_pos:2};
  return Response.json({now:t*1000,ac:[
    base,{...base,hex:'112234',alt_baro:2200,baro_rate:-600},
    {...base,hex:'112235',seen_pos:65},
    {...base,hex:'112236',lon:72.58},
    {...base,hex:'112237',category:'C1'},
    {...base,hex:'112238',lat:null},
  ]});
};
const req=get('flights');
await new Promise(resolve=>setImmediate(resolve));
const waiter=(await get('flights')).answer;
assert.equal(waiter.refreshing,true);
assert.equal(waiter.unavailable,false);
release();
const report=(await req).answer;
assert.deepEqual(report.ac.map(p=>p.ground),[true,false]);
assert.equal(report.ac[0].fix,t-2);
assert.ok(report.ac[1].vs<0);
assert.equal(report.every,12);
t+=11;
assert.deepEqual((await get('flights')).answer.ac,report.ac);
assert.equal(calls,1);
t+=1;
const none=(await get('flights')).answer;
assert.equal(none.unavailable,false);
assert.deepEqual(none.ac,[]);
assert.equal(none.every,185);
assert.equal(calls,2);
t+=185;
assert.equal((await get('flights')).answer.unavailable,true);
t+=30;
assert.equal((await get('flights')).answer.unavailable,true);
await get('flights?sky=1');
assert.equal(calls,3);
// A second receiver network uses a separate lease and a short track buffer.
delete env.DISABLE_ADSB_FI;
const fallback=globalThis.fetch;
let fiCalls=0;
globalThis.fetch=async url=>{
  if(!url.startsWith('https://opendata.adsb.fi/api/v3/'))return fallback(url);
  fiCalls++;
  return Response.json({now:t*1000,ac:[{hex:'ccddee',lat:23.077,lon:72.635+fiCalls*.0001,alt_baro:'ground',seen_pos:1}]});
};
let a=(await get('flights')).answer;
assert.equal(a.source,'adsb.fi');
assert.equal(a.ac[0].history.length,1);
t+=8;
await get('flights');
assert.equal(fiCalls,1);
t+=4;
a=(await get('flights')).answer;
assert.equal(fiCalls,2);
assert.equal(a.ac[0].history.length,2);
t+=60;
assert.equal((await get('flights')).answer.ac[0].history.length,1);
// Exercise the production provider for an entire busy UTC day. Keep enough
// observations for replay while sharing a hard budget between all viewers.
env.DISABLE_ADSB_FI='1';
globalThis.fetch=fallback;
t=epoch+86400;
const start=calls;
const log=console.log;
console.log=(...args)=>{if(!String(args[0]).includes('"event":"aircraft_snapshot"'))log(...args);};
let burst=(await get('flights')).answer;
assert.equal(burst.every,12);
t+=12;
const pair=await Promise.all(Array.from({length:20},()=>get('flights')));
assert.equal(calls,start+2);
assert.equal(pair[0].answer.ac[0].history.length,2);
while(t<epoch+2*86400-12){
  t+=12;
  burst=(await get('flights')).answer;
  assert.ok(!burst.unavailable);
  assert.ok(calls-start<=20+Math.floor((t%86400)/185));
}
assert.ok(calls-start>400 && calls-start<=487);
t=epoch+2*86400+185;
assert.equal((await get('flights')).answer.every,12);
console.log=log;
console.log('Passed shared adsb.lol replay, UTC budget, concurrent viewers and daily reset');
// A locally operated readsb feed is optional. Credentials stay in the Worker.
env.AMD_RECEIVER_URL='https://receiver.example/aircraft.json';
env.AMD_RECEIVER_TOKEN='receiver-test-token';
let localCalls=0;
globalThis.fetch=async (url,opts)=>{
  if(String(url)!==env.AMD_RECEIVER_URL) {
    assert.ok(!opts.headers.Authorization);
    return fallback(url);
  }
  localCalls++;
  assert.equal(opts.headers.Authorization,'Bearer receiver-test-token');
  assert.equal(opts.redirect,'manual');
  return Response.json({now:t,aircraft:[
    {hex:'112233',lat:23.077,lon:72.635+localCalls*.0001,alt_baro:'ground',seen_pos:1},
    {hex:'cd1234',lat:23.08,lon:72.61,alt_baro:1800,seen_pos:500},
    {hex:'cb1234',lat:13.07,lon:80.21,alt_baro:1200,seen_pos:1}
  ]});
};
let local=(await get('flights')).answer;
assert.equal(local.every,5);
assert.equal(local.ac.filter(a=>a.hex==='112233').length,1);
assert.equal(local.ac.find(a=>a.hex==='112233').source,'readsb');
assert.equal(local.ac.find(a=>a.hex==='112233').history.length,1);
assert.equal(local.ac.length,2);
assert.ok(!JSON.stringify(local).includes('receiver'));
t+=4;
await get('flights');
assert.equal(localCalls,1);
t++;
local=(await get('flights')).answer;
assert.equal(localCalls,2);
assert.equal(local.ac.find(a=>a.hex==='112233').history.length,2);
globalThis.fetch=async (url,opts)=>String(url)===env.AMD_RECEIVER_URL?new Response('',{status:503}):fallback(url,opts);
t+=5;
const degraded=(await get('flights')).answer;
assert.equal(degraded.ac[0].source,'adsb.lol');
assert.ok(degraded.every<=12);
console.log('Passed local receiver filtering, credentials, deduplication, paired fixes and fallback');
// Licensed city and regional fixes use one shared 10 s lease for every viewer.
delete env.AMD_RECEIVER_URL;
env.FLYITALYADSB_API_KEY='test-only';
let hits=0;
globalThis.fetch=async(url,opts)=>{
  if(!url.startsWith('https://api.flyitalyadsb.com/')){
    assert.ok(!opts.headers['X-Api-Key']);return fallback(url,opts);
  }
  hits++;
  assert.equal(opts.headers['X-Api-Key'],'test-only');
  assert.equal(opts.redirect,'manual');
  const a={hex:'abc123',lat:23.077,lon:72.635,alt_baro:3600,seen_pos:1,track:70,gs:120,flight:'IGO321  '};
  return Response.json({now:t,ac:[a,{...a,hex:'abc124',lon:73.17},
    {...a,hex:'abc125',dbFlags:1},{...a,hex:'abc126',dbFlags:4},{...a,hex:'abc127',dbFlags:8},
    {...a,hex:'abc128',lon:76},{...a,hex:'abc129',seen_pos:123}]});
};
const firstArea=(await get('flights')).answer;
assert.equal(firstArea.source,'FlyItalyADSB');
assert.equal(firstArea.ac.filter(a=>a.source==='FlyItalyADSB').length,1);
assert.equal(firstArea.ac.find(a=>a.hex==='abc123').cs,'IGO321');
assert.deepEqual(firstArea.regional.map(a=>a.hex),['abc124']);
assert.ok(!JSON.stringify(firstArea).includes('test-only'));
t+=9;
await get('flights');
assert.equal(hits,1);
t++;
const latest=(await get('flights')).answer;
assert.equal(hits,2);
assert.equal(latest.regional[0].history.length,2);
console.log('Passed regional radius, permissions, shared lease and city separation');
db.close();
console.log('Passed aircraft cache concurrency, expiry, ground bounds, stale feed and empty coverage');
