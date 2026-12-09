import test from "node:test";
import assert from "node:assert/strict";
import { setup,get,ownerSessionCookie } from "./support.js";

test("workerd + D1: eventi strutturati, retry, filtri, privacy e immutabilità",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(),base="/api/v1/admin/";
  const read=path=>get(worker,base+path,{headers:{Cookie:cookie}});
  const write=(path,data,headers={})=>get(worker,base+path,{method:"POST",headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json",...headers
  },body:JSON.stringify(data)});
  const taxon=await write("taxa",{name:"Guava"});
  const plant=await write("specimens",{taxon_id:taxon.body.id});
  const path="specimens/"+plant.body.id+"/cultivation-events";
  const harvest={id:crypto.randomUUID(),kind:"harvest",event_on:"2026-10-10",fruit_count:3,weight_g:350.5,note:"PRIVATE EVENT"};
  assert.equal((await get(worker,base+path)).status,403);
  assert.equal((await write(path,harvest,{Origin:"https://other.example.test"})).status,403);
  assert.equal((await write(path,{...harvest,id:undefined})).status,400);
  assert.equal((await write(path,{...harvest,kind:"watering"})).status,400);
  assert.equal((await write(path,{...harvest,kind:["harvest"]})).status,400);
  assert.equal((await write(path,{...harvest,fruit_count:1.2})).status,400);
  assert.equal((await write(path,{...harvest,weight_g:"350"})).status,400);
  assert.equal((await write(path,{...harvest,event_on:"2026-02-30"})).status,400);
  const saved=await write(path,harvest);assert.equal(saved.status,201);
  assert.equal(saved.body.fruit_count,3);assert.equal(saved.body.water_l,null);
  assert.deepEqual((await write(path,harvest)).body,saved.body);
  assert.equal((await write(path,{...harvest,weight_g:351})).status,409);
  const event=(kind,extra)=>({id:crypto.randomUUID(),kind,event_on:"2026-10-11",...extra});
  assert.equal((await write(path,event("fertilization",{dose:3}))).status,400);
  assert.equal((await write(path,event("fertilization",{dose:0,dose_unit:"g"}))).status,400);
  assert.equal((await write(path,event("fertilization",{dose:3,dose_unit:"g",product:"Fertilizzante"}))).status,201);
  assert.equal((await write(path,event("health",{}))).status,400);
  assert.equal((await write(path,event("health",{health_status:"stressed",symptoms:"Foglie afflosciate"}))).status,201);
  assert.equal((await write(path,event("watering",{water_l:0}))).status,201);
  assert.equal((await write(path,event("germination",{}))).status,201);
  assert.equal((await write(path,event("death",{death_cause:"Non determinata"}))).status,201);
  const all=await read(path+"?limit=2");assert.equal(all.status,200);assert.equal(all.body.items.length,2);
  assert.ok(all.body.nextCursor);
  const next=await read(path+"?limit=2&cursor="+all.body.nextCursor);
  assert.equal(next.body.items.length,2);
  assert.ok(next.body.items.every(x=>!all.body.items.some(y=>y.id===x.id)));
  const filtered=await read(path+"?kind=harvest");
  assert.equal(filtered.body.items.length,1);assert.equal(filtered.body.items[0].weight_g,350.5);
  assert.equal((await read(path+"?kind=unknown")).status,400);
  assert.equal((await read("specimens/absent/cultivation-events")).status,404);
  assert.equal((await get(worker,base+path,{method:"PATCH",headers:{Cookie:cookie,Origin:"https://piantee.example.test"}})).status,405);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM cultivation_events").first()).n,6);
  const published=await get(worker,base+"specimens/"+plant.body.id+"/publication",{method:"PUT",headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"
  },body:JSON.stringify({version:1,summary:"Pubblica",photo_url:null})});
  assert.equal(published.status,200);
  const catalog=await get(worker,"/api/v1/catalog");
  assert.equal(catalog.body.items.length,1);
  assert.ok(!JSON.stringify(catalog.body).includes("PRIVATE EVENT"));
  assert.ok(!Object.hasOwn(catalog.body.items[0],"weight_g"));
});
