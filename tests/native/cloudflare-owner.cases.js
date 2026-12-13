import test from "node:test";
import assert from "node:assert/strict";
import { setup, get, ownerSessionCookie } from "./support.js";

test("workerd + D1: API scrittura owner, CAS, trigger pubblicazione, rollback su FK",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db);
  const post=async(method,path,data,withSession=true)=>{
    const response=await worker.dispatchFetch("https://piantee.example.test"+path,{
      method,headers:{"Content-Type":"application/json",Origin:"https://piantee.example.test",
        ...(withSession?{Cookie:cookie}:{})},body:JSON.stringify(data)
    });
    return {status:response.status,body:await response.json()};
  };
  const prefix="/api/v1/admin/";
  assert.equal((await post("POST",prefix+"taxa",{name:"Mango"},false)).status,403);
  const taxon=await post("POST",prefix+"taxa",{name:"Mango",category:"Fruttifere"});
  assert.equal(taxon.status,201);
  const bad=await post("POST",prefix+"specimens",{display_label:"Pianta sintetica",taxon_id:"not-found"});
  assert.equal(bad.status,409);
  const reservationCount=await db.prepare("SELECT count(*) AS n FROM specimen_code_reservations").first();
  assert.equal(reservationCount.n,0,"Failed transactional insert cannot reserve a code");
  const plant=await post("POST",prefix+"specimens",{taxon_id:taxon.body.id,
    display_label:"Mango vaso",internal_notes:"NON PUBBLICA"});
  assert.equal(plant.status,201);
  const published=await post("PUT",prefix+"specimens/"+plant.body.id+"/publication",
    {version:1,summary:"Pianta fruttifera",photo_url:null});
  assert.equal(published.status,200);
  assert.equal(published.body.version,2);
  const page=await get(worker,"/api/v1/catalog");
  assert.equal(page.body.items.length,1);
  assert.equal(JSON.stringify(page.body).includes("NON PUBBLICA"),false);
  assert.equal((await post("PATCH",prefix+"specimens/"+plant.body.id,
    {version:1,display_label:"Tentativo obsoleto"})).status,409);
  const current=await db.prepare("SELECT version FROM specimens WHERE id=?").bind(plant.body.id).first();
  assert.equal(current.version,2);
  const lot=await post("POST",prefix+"seed-lots",{
    taxon_id:taxon.body.id,label:"Lotto Mango",private_notes:"LOTTO NON PUBBLICO"});
  assert.equal(lot.status,201);
  const record=await post("PATCH",prefix+"specimens/"+plant.body.id,{
    version:2,seed_lot_id:lot.body.id});
  assert.equal(record.status,200);
  const journal=await post("POST",prefix+"specimens/"+plant.body.id+"/journal",{
    kind:"Irrigazione",event_on:"2026-11-18",note:"NOTA PRIVATA GIORNALE"});
  assert.equal(journal.status,201);
  const journalRes=await get(worker,prefix+"specimens/"+plant.body.id+"/journal",{
    headers:{Cookie:cookie}});
  assert.equal(journalRes.status,200);
  assert.equal(journalRes.body.items.length,1);
  assert.equal(journalRes.body.items[0].note,"NOTA PRIVATA GIORNALE");
  const publicCatalog=await get(worker,"/api/v1/catalog");
  assert.equal(JSON.stringify(publicCatalog.body).includes("LOTTO NON PUBBLICO"),false);
  assert.equal(JSON.stringify(publicCatalog.body).includes("NOTA PRIVATA GIORNALE"),false);
});

test("workerd + D1: retry di creazioni con UUID non duplica codici o diario",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db),base="/api/v1/admin/";
  const write=async(path,data)=>{
    const response=await get(worker,path,{method:"POST",headers:{
      Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"
    },body:JSON.stringify(data)});
    return response;
  };
  const taxonBody={id:crypto.randomUUID(),name:"Avocado"};
  const taxon=await write(base+"taxa",taxonBody);
  assert.equal(taxon.status,201);
  assert.deepEqual((await write(base+"taxa",taxonBody)).body,taxon.body);
  const specimenBody={id:crypto.randomUUID(),taxon_id:taxon.body.id,
    display_label:"Dal seme"};
  const simultaneous=await Promise.all([
    write(base+"specimens",specimenBody),
    write(base+"specimens",specimenBody)
  ]);
  assert.deepEqual(simultaneous.map(result=>result.status),[201,201]);
  assert.deepEqual(simultaneous[0].body,simultaneous[1].body);
  const reservation=await db.prepare("SELECT count(*) AS n FROM specimen_code_reservations").first();
  assert.equal(reservation.n,1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM specimens").first()).n,1);
  const path=base+"specimens/"+specimenBody.id+"/journal";
  const entry={id:crypto.randomUUID(),kind:"Rinvaso",event_on:"2026-12-05",note:"Privata"};
  const first=await write(path,entry);
  assert.equal(first.status,201);
  assert.deepEqual((await write(path,entry)).body,first.body);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM journal_entries").first()).n,1);
  assert.equal((await write(path,{...entry,note:"Tentativo modificato"})).status,409);
});

test("workerd + D1: pubblicazione e ritiro concorrenti hanno una sola ricevuta valida per versione",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db);
  const base="/api/v1/admin/";
  const write=(method,path,data)=>get(worker,path,{method,headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"
  },body:JSON.stringify(data)});
  const taxon=await write("POST",base+"taxa",{name:"Avocado"});
  assert.equal(taxon.status,201);
  const plant=await write("POST",base+"specimens",{display_label:"Pianta sintetica",taxon_id:taxon.body.id});
  assert.equal(plant.status,201);
  const id=plant.body.id,path=base+"specimens/"+id+"/publication";
  const publish=await Promise.all(["Prima","Seconda"].map(summary=>write("PUT",path,{version:1,summary})));
  assert.deepEqual(publish.map(x=>x.status).sort(),[200,409]);
  assert.deepEqual(publish.find(x=>x.status===200).body,{id,published:true,version:2});
  const listed=await get(worker,"/api/v1/catalog/"+id);
  assert.equal(listed.status,200);
  assert.ok(["Prima","Seconda"].includes(listed.body.summary));
  const withdraw=await Promise.all([write("DELETE",path,{version:2}),write("DELETE",path,{version:2})]);
  assert.deepEqual(withdraw.map(x=>x.status).sort(),[200,409]);
  assert.deepEqual(withdraw.find(x=>x.status===200).body,{id,published:false,version:3});
  assert.equal((await get(worker,"/api/v1/catalog/"+id)).status,404);
  assert.equal((await write("DELETE",path,{version:3})).status,409);
  assert.equal((await write("PUT",base+"specimens/missing/publication",{version:1})).status,404);
  assert.equal((await db.prepare("SELECT version FROM specimens WHERE id=?").bind(id).first()).version,3);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM public_listings").first()).n,0);
});




test("workerd + D1: il ritiro aggiorna il timestamp senza rompere CAS o paginazione",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db);
  const base="/api/v1/admin/";
  const write=(method,path,data)=>get(worker,path,{method,headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"
  },body:JSON.stringify(data)});
  const taxon=await write("POST",base+"taxa",{name:"Avocado"});
  assert.equal(taxon.status,201);
  const plant=await write("POST",base+"specimens",{display_label:"Pianta sintetica",taxon_id:taxon.body.id});
  assert.equal(plant.status,201);
  const id=plant.body.id;
  const old="2020-01-01T00:00:00.000Z",edited="2024-06-01T00:00:00.000Z";
  await db.prepare("INSERT INTO public_listings(specimen_id,summary,published_at,updated_at) VALUES (?,?,?,?)")
    .bind(id,"Pubblicata",old,old).run();
  await db.prepare("UPDATE specimens SET updated_at=?,version=version+1 WHERE id=?").bind(edited,id).run();
  const path=base+"specimens/"+id+"/publication";
  const before=await db.prepare("SELECT version,updated_at FROM specimens WHERE id=?").bind(id).first();
  assert.equal(before.version,3);
  assert.equal(before.updated_at,edited);
  const withdrawal=await write("DELETE",path,{version:3});
  assert.equal(withdrawal.status,200);
  assert.deepEqual(withdrawal.body,{id,published:false,version:4});
  const after=await db.prepare("SELECT version,updated_at FROM specimens WHERE id=?").bind(id).first();
  assert.equal(after.version,4);
  assert.ok(after.updated_at>edited);
  assert.equal((await get(worker,"/api/v1/catalog/"+id)).status,404);
  assert.equal((await write("DELETE",path,{version:4})).status,409);
  assert.deepEqual(await db.prepare("SELECT version,updated_at FROM specimens WHERE id=?").bind(id).first(),after);
});


test("workerd + D1: misurazioni datate, retry identico e privacy",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db),base="/api/v1/admin/";
  const write=(path,data,headers={})=>get(worker,path,{method:"POST",headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json",...headers
  },body:JSON.stringify(data)});
  const taxon=await write(base+"taxa",{name:"Avocado"});
  const plant=await write(base+"specimens",{display_label:"Pianta sintetica",taxon_id:taxon.body.id});
  const path=base+"specimens/"+plant.body.id+"/measurements";
  const body={id:crypto.randomUUID(),measured_on:"2026-01-15",height_cm:0,stem_diameter_mm:null,crown_width_cm:17.5};
  assert.equal((await get(worker,path)).status,403);
  assert.equal((await write(path,body,{Origin:"https://example.net"})).status,403);
  assert.equal((await write(path,{...body,height_cm:-1})).status,400);
  assert.equal((await write(path,{...body,height_cm:null,crown_width_cm:null})).status,400);
  assert.equal((await write(path,{...body,id:undefined})).status,400);
  const saved=await write(path,body);
  assert.equal(saved.status,201);
  assert.deepEqual(saved.body,{...body,specimen_id:plant.body.id,version:1});
  assert.deepEqual((await write(path,body)).body,saved.body);
  assert.equal((await write(path,{...body,height_cm:1})).status,409);
  const newer={...body,id:crypto.randomUUID(),measured_on:"2026-12-01",height_cm:40};
  assert.equal((await write(path,newer)).status,201);
  const read=p=>get(worker,p,{headers:{Cookie:cookie}});
  const first=await read(path+"?limit=1");
  assert.equal(first.status,200);assert.equal(first.body.items[0].id,newer.id);
  const next=await read(path+"?limit=1&cursor="+first.body.nextCursor);
  assert.equal(next.body.items[0].id,body.id);assert.equal(next.body.nextCursor,null);
  assert.equal((await read(base+"specimens/missing/measurements")).status,404);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM specimen_measurements").first()).n,2);
  const correction={version:1,measured_on:"2026-01-16",height_cm:12.5,stem_diameter_mm:null,crown_width_cm:null};
  const patch=(url,data)=>get(worker,url,{method:"PATCH",headers:{Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"},body:JSON.stringify(data)});
  assert.equal((await patch(base+"specimens/missing/measurements/"+body.id,correction)).status,404);
  assert.equal((await patch(path+"/"+body.id,{...correction,height_cm:-2})).status,400);
  const attempts=await Promise.all([patch(path+"/"+body.id,correction),patch(path+"/"+body.id,{...correction,height_cm:15})]);
  assert.deepEqual(attempts.map(x=>x.status).sort(),[200,409]);
  const corrected=attempts.find(x=>x.status===200).body;
  assert.equal(corrected.version,2);
  assert.equal(corrected.id,body.id);
  const identical={version:1,measured_on:corrected.measured_on,height_cm:corrected.height_cm,
    stem_diameter_mm:corrected.stem_diameter_mm,crown_width_cm:corrected.crown_width_cm};
  const replay=await patch(path+"/"+body.id,identical);
  assert.equal(replay.status,200);assert.deepEqual(replay.body,corrected);
  assert.equal((await patch(path+"/"+body.id,{...identical,height_cm:99})).status,409);
  assert.equal((await write(path,body)).status,409);
  const current=await read(path);
  assert.equal(current.body.items.find(x=>x.id===body.id).height_cm,corrected.height_cm);
  const published=await get(worker,base+"specimens/"+plant.body.id+"/publication",{method:"PUT",headers:{
    Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"
  },body:JSON.stringify({version:1,summary:"Pubblica",photo_url:null})});
  assert.equal(published.status,200);
  const catalog=await get(worker,"/api/v1/catalog");
  assert.equal(catalog.status,200);
  assert.equal(catalog.body.items.length,1);
  assert.ok(!Object.hasOwn(catalog.body.items[0],"height_cm"));
});

test("workerd + D1: aggiornamenti concorrenti dei mesi rispettano il CAS e non ereditano",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db),base="/api/v1/admin/";
  const call=(method,path,data)=>get(worker,path,{method,headers:{Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"},
    ...(data===undefined?{}:{body:JSON.stringify(data)})});
  const taxon=await call("POST",base+"taxa",{name:"Taxon di prova"});
  assert.equal(taxon.status,201);
  const path=base+"taxa/"+taxon.body.id;
  const attempts=await Promise.all([[3,4],[12,1]].map(harvest_months=>call("PATCH",path,{version:1,harvest_months})));
  assert.deepEqual(attempts.map(x=>x.status).sort(),[200,409]);
  const winning=attempts.find(x=>x.status===200).body;
  const detail=await call("GET",path);
  assert.equal(detail.body.version,2);
  assert.deepEqual(detail.body.harvest_months,winning.harvest_months);
  const cultivar=await call("POST",base+"cultivars",{taxon_id:taxon.body.id,name:"Cultivar"});
  assert.equal(cultivar.status,201);
  assert.deepEqual((await call("GET",base+"cultivars?taxon_id="+taxon.body.id)).body.items[0].harvest_months,[]);
  assert.equal((await call("PATCH",path,{version:2,harvest_months:[]})).status,200);
  assert.deepEqual((await call("GET",path)).body.harvest_months,[]);
});

test("workerd + D1: profili pubblici, filtro combinato, alias e cultivar indipendente",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db),base="/api/v1/admin/";
  const call=(method,path,data)=>get(worker,path,{method,headers:{Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"},
    ...(data===undefined?{}:{body:JSON.stringify(data)})});
  const taxon=await call("POST",base+"taxa",{name:"Specie",catalog_class:"fruit_tropical",pot_suitability:"conditional"});
  assert.equal(taxon.status,201);
  const path=base+"taxa/"+taxon.body.id;
  assert.equal((await call("PATCH",path,{version:1,aliases:["Mélia"],harvest_months:[1,11]})).status,200);
  const variety=await call("POST",base+"cultivars",{taxon_id:taxon.body.id,name:"Cultivar"});
  assert.equal(variety.status,201);
  const create=async cultivar_id=>{
    const plant=await call("POST",base+"specimens",{display_label:"Pianta sintetica",taxon_id:taxon.body.id,...(cultivar_id?{cultivar_id}:{})});
    assert.equal(plant.status,201);
    assert.equal((await call("PUT",base+"specimens/"+plant.body.id+"/publication",{version:1})).status,200);
    return plant.body.id;
  };
  const speciesId=await create(), cultivarId=await create(variety.body.id);
  assert.deepEqual((await call("GET","/api/v1/catalog?q=melia&harvest_month=1&pot_suitability=conditional&catalog_class=fruit")).body.items.map(x=>x.id),[speciesId]);
  assert.deepEqual((await call("GET","/api/v1/catalog?harvest_month=11")).body.items.map(x=>x.id),[speciesId]);
  assert.equal((await call("GET","/api/v1/catalog?harvest_month=2")).body.items.length,0);
  const cultivarDetail=await call("GET","/api/v1/catalog/"+cultivarId);
  assert.deepEqual(cultivarDetail.body.harvest_months,[]);
  assert.equal(cultivarDetail.body.pot_suitability,null);
  assert.equal((await call("PATCH",base+"cultivars/"+variety.body.id,{version:1,harvest_months:[2],pot_suitability:"suitable"})).status,200);
  assert.deepEqual((await call("GET","/api/v1/catalog?q=melia%20cultivar&harvest_month=2&pot_suitability=suitable&catalog_class=fruit_tropical")).body.items.map(x=>x.id),[cultivarId]);
  assert.equal((await call("GET","/api/v1/catalog?harvest_month=01")).status,400);
  assert.equal((await call("GET","/api/v1/catalog?pot_suitability=unknown")).status,400);
  assert.equal((await call("GET","/api/v1/catalog?catalog_class=unknown")).status,400);
});

test("workerd + D1: profilo completo multibyte e tutti gli alias/mesi in un batch",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const cookie=await ownerSessionCookie(db),base="/api/v1/admin/";
  const call=(method,path,data)=>get(worker,path,{method,headers:{Cookie:cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"},
    ...(data===undefined?{}:{body:JSON.stringify(data)})});
  const taxon=await call("POST",base+"taxa",{name:"Profilo completo"});
  assert.equal(taxon.status,201);
  const path=base+"taxa/"+taxon.body.id;
  const aliases=Array.from({length:20},(_,i)=>String(i).padStart(2,"0")+"植物".repeat(59));
  const fields={version:1,description:"植".repeat(3000),cold_notes:"寒".repeat(2000),pot_notes:"鉢".repeat(2000),aliases,harvest_months:Array.from({length:12},(_,i)=>i+1)};
  const saved=await call("PATCH",path,fields);
  assert.equal(saved.status,200);
  assert.deepEqual(saved.body.aliases,aliases);
  assert.deepEqual(saved.body.harvest_months,fields.harvest_months);
  const detail=await call("GET",path);
  assert.equal(detail.body.description,fields.description);
  assert.equal(detail.body.pot_notes,fields.pot_notes);
  assert.equal(detail.body.version,2);
  assert.equal((await call("PATCH",path,{version:1,aliases:[],harvest_months:[]})).status,409);
  assert.deepEqual((await call("GET",path)).body.aliases,aliases);
});
