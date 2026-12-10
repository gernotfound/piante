import test from "node:test";
import assert from "node:assert/strict";
import { setup,get,ownerSessionCookie } from "./support.js";

test("workerd + D1: creazione e interventi multipli atomici, ricevute immutabili e retry concorrenti",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db),base="/api/v1/admin/";
  const read=path=>get(worker,base+path,{headers:{Cookie:cookie}});
  const write=(path,data,headers={})=>get(worker,base+path,{method:"POST",headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json",...headers
  },body:JSON.stringify(data)});
  const count=async table=>(await db.prepare("SELECT count(*) AS n FROM "+table).first()).n;
  const taxon=await write("taxa",{name:"Avocado"}),other=await write("taxa",{name:"Guava"});
  const lot=await write("seed-lots",{taxon_id:taxon.body.id,label:"Lotto di prova"});
  assert.equal(lot.status,201);
  const input={id:crypto.randomUUID(),quantity:3,taxon_id:taxon.body.id,seed_lot_id:lot.body.id,display_label:"Semenzale"};
  assert.equal((await write("specimens",input,{Origin:"https://foreign.test"})).status,403);
  assert.equal((await write("specimens",{...input,quantity:21})).status,400);
  assert.equal((await write("specimens",{...input,quantity:1})).status,400);
  assert.equal((await write("specimens",{...input,id:undefined})).status,400);
  assert.equal((await write("specimens",{...input,display_label:"X".repeat(180)})).status,400);
  assert.equal((await write("specimens",{...input,taxon_id:other.body.id})).status,409);
  assert.equal(await count("specimens"),0);assert.equal(await count("specimen_code_reservations"),0);
  assert.equal(await count("cultivation_batches"),0);
  const concurrent=await Promise.all([write("specimens",input),write("specimens",input)]);
  assert.deepEqual(concurrent.map(r=>r.status),[201,201]);
  const receipt=concurrent[0].body;
  assert.deepEqual(receipt,concurrent[1].body);
  assert.equal(receipt.id,input.id);assert.equal(receipt.quantity,3);
  assert.equal(new Set(receipt.items.map(x=>x.code)).size,3);
  assert.equal(await count("specimens"),3);assert.equal(await count("specimen_code_reservations"),3);
  assert.equal(await count("cultivation_batches"),1);
  const plants=(await read("specimens")).body.items;
  assert.deepEqual(new Set(plants.map(x=>x.display_label)),new Set(["Semenzale 1/3","Semenzale 2/3","Semenzale 3/3"]));
  assert.ok(plants.every(x=>x.seed_lot_id===lot.body.id));
  assert.equal((await write("specimens",{...input,quantity:4})).status,409);
  const {quantity,...single}=input;
  assert.equal((await write("specimens",single)).status,409);
  const realSingle=await write("specimens",{...single,id:crypto.randomUUID()});
  assert.equal(realSingle.status,201);
  assert.equal((await write("specimens",{...input,id:realSingle.body.id})).status,409);
  assert.equal(await count("specimens"),4);
  const targets=receipt.items.map(x=>x.id);
  const event={id:crypto.randomUUID(),specimen_ids:targets,kind:"watering",event_on:"2026-12-01",water_l:1.5};
  const route="cultivation-events/batch";
  assert.equal((await get(worker,base+route)).status,403);
  assert.equal((await write(route,{...event,specimen_ids:[targets[0],targets[0]]})).status,400);
  assert.equal((await write(route,{...event,kind:"death",water_l:undefined})).status,400);
  assert.equal((await write(route,{...event,specimen_ids:[targets[0],"missing"]})).status,409);
  assert.equal(await count("cultivation_events"),0);
  assert.equal(await count("cultivation_batches"),1);
  const events=await Promise.all([write(route,event),write(route,{...event,specimen_ids:[...targets].reverse()})]);
  assert.deepEqual(events.map(x=>x.status),[201,201]);
  assert.deepEqual(events[0].body,events[1].body);
  assert.equal(await count("cultivation_events"),3);
  assert.equal(await count("cultivation_batches"),2);
  assert.equal((await write(route,{...event,water_l:2})).status,409);
  for(const id of targets){
    const row=(await read("specimens/"+id+"/cultivation-events")).body.items[0];
    assert.equal(row.water_l,1.5);assert.equal(row.kind,"watering");
  }
  assert.equal((await read("specimens/"+realSingle.body.id+"/cultivation-events")).body.items.length,0);
  const hash=await db.prepare("SELECT request_digest,receipt_json FROM cultivation_batches WHERE id=?").bind(event.id).first();
  assert.match(hash.request_digest,/^[0-9a-f]{64}$/);
  assert.ok(!hash.receipt_json.includes("water_l"));
  assert.equal((await get(worker,"/api/v1/catalog")).body.items.length,0);
});
