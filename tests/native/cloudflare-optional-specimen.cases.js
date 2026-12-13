import test from "node:test";
import assert from "node:assert/strict";
import {setup,seed,get,ownerSessionCookie} from "./support.js";
import {applyOptionalTaxon} from "./optional-taxon-fixture.js";
import {normalizedSchema} from "../../cloudflare/worker/d1-schema-tokens.js";

test("workerd: candidate 0012 transaction preserves populated schema and supports private unclassified plants",async t=>{
  const {db,rawDb}=await setup(t,{withOptionalTaxon:false});
  await seed(db);
  const now="2026-12-01T10:00:00Z";
  const photo="30000000-0000-4000-8000-000000000001";
  const bytes=new Uint8Array([1,2,3]),digest="a".repeat(64);
  await db.batch([
    db.prepare("INSERT INTO journal_entries(id,specimen_id,origin,kind,event_on,created_at) VALUES ('j','plant-1','manual','note',?,?)").bind("2026-12-01",now),
    db.prepare("INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at) VALUES ('e','plant-1','watering','2026-12-01',1,?)").bind(now),
    db.prepare("INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at,supersedes_id,sequence_at,sequence_id) VALUES ('e2','plant-1','watering','2026-12-01',2,?,'e',?,'e')").bind(now,now),
    db.prepare("INSERT INTO specimen_photos(id,specimen_id,kind,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count) VALUES (?, 'plant-1','cover',?,64,48,?,?,32,24,?,?,6)").bind(photo,now,digest,bytes,digest,bytes)
  ]);
  const schema=async()=>normalizedSchema((await rawDb.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT IN ('_cf_KV','_cf_METADATA') ORDER BY type,name").all()).results);
  const snapshot=async()=>Object.fromEntries(await Promise.all((await schema()).filter(o=>o.type==="table").map(async o=>{
    const columns=(await rawDb.prepare("PRAGMA table_info("+o.name+")").all()).results;
    return [o.name,(await rawDb.prepare("SELECT * FROM "+o.name+" ORDER BY "+columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>c.name).join(",")).all()).results];
  })));
  const before=await snapshot(),oldSchema=await schema();
  await applyOptionalTaxon(rawDb);
  assert.deepEqual(await snapshot(),before);
  const added=new Set(["specimen_classification_publication_guard","public_listing_classification_insert","public_listing_classification_update"]);
  assert.deepEqual((await schema()).filter(o=>o.name!=="specimens"&&!added.has(o.name)),oldSchema.filter(o=>o.name!=="specimens"));
  await db.batch([
    db.prepare("INSERT INTO specimen_code_reservations VALUES ('ZZZ234','draft',?)").bind(now),
    db.prepare("INSERT INTO specimens(id,code,display_label,created_at,updated_at) VALUES ('draft','ZZZ234','Etichetta',?,?)").bind(now,now)
  ]);
  assert.equal((await db.prepare("SELECT taxon_id FROM specimens WHERE id='draft'").first()).taxon_id,null);
  await assert.rejects(db.prepare("INSERT INTO public_listings(specimen_id,published_at,updated_at) VALUES ('draft',?,?)").bind(now,now).run(),/Specimen classification required/);
  assert.deepEqual((await rawDb.prepare("PRAGMA foreign_key_check").all()).results,[]);
});


test("owner API: creates, searches and classifies an unclassified specimen without publishing private labels",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const Cookie=await ownerSessionCookie(db),base="/api/v1/admin/";
  const call=(method,path,body)=>get(worker,base+path,{method,headers:{Cookie,
    ...(body?{Origin:"https://piantee.example.test","Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  for(const body of [{},{display_label:" "},{display_label:"Da classificare",cultivar_id:"c"},{display_label:"Da classificare",seed_lot_id:"l"}])
    assert.equal((await call("POST","specimens",body)).status,400);
  const payload={id:crypto.randomUUID(),display_label:"Etichetta privata"};
  const created=await call("POST","specimens",payload);
  assert.equal(created.status,201);
  assert.deepEqual((await call("POST","specimens",payload)).body,created.body);
  const id=created.body.id,path="specimens/"+id;
  const detail=await call("GET",path);
  assert.equal(detail.status,200);assert.equal(detail.body.taxon_id,null);assert.equal(detail.body.taxon_name,null);
  assert.equal((await call("GET","specimens?q=Etichetta&sort=name")).body.items[0].id,id);
  assert.equal((await call("PUT",path+"/publication",{version:1})).status,409);
  const taxon=await call("POST","taxa",{name:"Avocado"});
  const cultivar=await call("POST","cultivars",{taxon_id:taxon.body.id,name:"Bacon"});
  const lot=await call("POST","seed-lots",{taxon_id:taxon.body.id,label:"Lotto"});
  assert.equal((await call("PATCH",path,{version:1,taxon_id:taxon.body.id,cultivar_id:cultivar.body.id,seed_lot_id:lot.body.id})).status,200);
  assert.equal((await call("GET",path)).body.taxon_name,"Avocado");
  assert.equal((await call("PATCH",path,{version:1,taxon_id:null})).status,409);
  assert.equal((await call("PUT",path+"/publication",{version:2})).status,200);
  const publicItem=(await get(worker,"/api/v1/catalog/"+id)).body;
  assert.equal(publicItem.taxon_name,"Avocado");
  assert.equal(JSON.stringify(publicItem).includes(payload.display_label),false);
  assert.equal((await call("PATCH",path,{version:3,taxon_id:null,cultivar_id:null,seed_lot_id:null})).status,409);
  assert.equal((await call("DELETE",path+"/publication",{version:3})).status,200);
  assert.equal((await call("PATCH",path,{version:4,taxon_id:null,cultivar_id:null,seed_lot_id:null})).status,200);
  assert.equal((await call("GET",path)).body.taxon_id,null);
  const batch=await call("POST","specimens",{id:crypto.randomUUID(),quantity:2,display_label:"Semenzale"});
  assert.equal(batch.status,201);
  assert.equal((await db.prepare("SELECT count(*) n FROM specimens WHERE taxon_id IS NULL").first()).n,3);
  assert.equal((await get(worker,"/api/v1/catalog")).body.items.length,0);
});


test("owner API: optional private ranges, zero, batch retry and ordered limits",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const Cookie=await ownerSessionCookie(db),base="/api/v1/admin/";
  const call=(method,path,body)=>get(worker,base+path,{method,headers:{Cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
  const values={temperature_min_c:-4.5,temperature_max_c:35,soil_ph_min:5.5,soil_ph_max:7,wind_min_kmh:0,wind_max_kmh:45};
  const payload={id:crypto.randomUUID(),display_label:"Prova intervalli",...values};
  for(const invalid of [{temperature_min_c:36},{soil_ph_min:15},{wind_min_kmh:-1},{wind_max_kmh:"45"}])
    assert.equal((await call("POST","specimens",{...payload,...invalid})).status,400);
  const created=await call("POST","specimens",payload);assert.equal(created.status,201);
  assert.deepEqual((await call("POST","specimens",payload)).body,created.body);
  const path="specimens/"+created.body.id;
  const detail=await call("GET",path);assert.equal(detail.status,200);
  for(const [key,value] of Object.entries(values))assert.equal(detail.body[key],value);
  const list=await call("GET","specimens");assert.equal(list.body.items.find(row=>row.id===created.body.id).wind_min_kmh,0);
  assert.equal((await call("PATCH",path,{version:1,temperature_min_c:36})).status,409);
  assert.equal((await call("PATCH",path,{version:1,temperature_min_c:null})).status,200);
  assert.equal((await call("GET",path)).body.temperature_min_c,null);
  const batch={id:crypto.randomUUID(),quantity:2,display_label:"Lotto intervalli",...values};
  const receipt=await call("POST","specimens",batch);assert.equal(receipt.status,201);
  assert.deepEqual((await call("POST","specimens",batch)).body,receipt.body);
});
