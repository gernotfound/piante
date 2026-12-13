import test from "node:test";
import assert from "node:assert/strict";
import { fixture, ORIGIN } from "./cloudflare-owner-support.js";

test("retry POST con UUID dell'owner restituisce la stessa ricevuta senza duplicati",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxonId=crypto.randomUUID(),taxonBody={id:taxonId,name:"Passiflora",kind:"species"};
  const first=await f.call("POST",base+"taxa",taxonBody);
  assert.equal(first.status,201);
  assert.deepEqual((await f.call("POST",base+"taxa",taxonBody)).body,first.body);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM taxa").get().n,1);
  assert.equal((await f.call("POST",base+"taxa",{...taxonBody,name:"Mango"})).status,409);
  assert.equal((await f.call("POST",base+"taxa",{...taxonBody,id:"not-a-uuid"})).status,400);
  const cultivar={id:crypto.randomUUID(),taxon_id:taxonId,name:"Edulis"};
  const createdCultivar=await f.call("POST",base+"cultivars",cultivar);
  assert.equal(createdCultivar.status,201);
  assert.deepEqual((await f.call("POST",base+"cultivars",cultivar)).body,createdCultivar.body);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM cultivars").get().n,1);
  const lot={id:crypto.randomUUID(),taxon_id:taxonId,label:"Lotto seminato"};
  const createdLot=await f.call("POST",base+"seed-lots",lot);
  assert.equal(createdLot.status,201);
  assert.deepEqual((await f.call("POST",base+"seed-lots",lot)).body,createdLot.body);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM seed_lots").get().n,1);
  const plant={id:crypto.randomUUID(),taxon_id:taxonId,cultivar_id:cultivar.id,
    seed_lot_id:lot.id,display_label:"Da seme"};
  const firstPlant=await f.call("POST",base+"specimens",plant);
  assert.equal(firstPlant.status,201);
  assert.deepEqual((await f.call("POST",base+"specimens",plant)).body,firstPlant.body);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM specimens").get().n,1);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n,1);
  const journal={id:crypto.randomUUID(),kind:"Irrigazione",event_on:"2026-11-18",note:"Privata"};
  const journalPath=base+"specimens/"+plant.id+"/journal";
  const createdEntry=await f.call("POST",journalPath,journal);
  assert.equal(createdEntry.status,201);
  assert.deepEqual((await f.call("POST",journalPath,journal)).body,createdEntry.body);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM journal_entries").get().n,1);
  assert.equal((await f.call("POST",journalPath,{...journal,note:"Diversa"})).status,409);
  assert.equal((await f.call("POST",base+"specimens",{...plant,display_label:"Diversa"})).status,409);
  assert.equal((await f.call("PATCH",base+"specimens/"+plant.id,
    {version:1,display_label:"Aggiornata"})).status,200);
  assert.equal((await f.call("POST",base+"specimens",plant)).status,409,
    "Una creazione precedente poi modificata non deve apparire come nuova");
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n,1);
});

test("owner Kinde crea specie ed esemplare, con codice immutabile e catalogo segregato",async t=>{
  const f=await fixture(t);
  const noSession=await f.call("POST","/api/v1/admin/taxa",{name:"Avocado"}, {}, false);
  assert.equal(noSession.status,403);
  const newTaxon=await f.call("POST","/api/v1/admin/taxa",{name:"Avocado",category:"Fruttifere"});
  assert.equal(newTaxon.status,201);
  const taxonId=newTaxon.body.id;
  assert.equal(f.sql.prepare("SELECT kind FROM taxa WHERE id=?").get(taxonId).kind,"unverified");
  const plant=await f.call("POST","/api/v1/admin/specimens",{
    taxon_id:taxonId,display_label:"Avocado da seme",internal_notes:"RISERVATISSIMO"});
  assert.equal(plant.status,201);
  assert.match(plant.body.code,/^[A-Z0-9]{6}$/);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n,1);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items.length,0);
  const published=await f.call("PUT","/api/v1/admin/specimens/"+plant.body.id+"/publication",
    {version:1,summary:"Avocado coltivato",photo_url:null});
  assert.equal(published.status,200);
  assert.equal(published.body.version,2);
  const listed=await f.call("GET","/api/v1/catalog");
  assert.equal(listed.body.items.length,1);
  assert.equal(JSON.stringify(listed.body).includes("RISERVATISSIMO"),false);
  const edit=await f.call("PATCH","/api/v1/admin/taxa/"+taxonId,
    {version:1,name:"Avocado aggiornata"});
  assert.equal(edit.status,200);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items[0].taxon_name,"Avocado aggiornata");
  const stale=await f.call("PATCH","/api/v1/admin/specimens/"+plant.body.id,
    {version:1,internal_notes:"non sovrascrivere"});
  assert.equal(stale.status,409);
  assert.equal(f.sql.prepare("SELECT internal_notes FROM specimens WHERE id=?").get(plant.body.id).internal_notes,
    "RISERVATISSIMO");
  const removed=await f.call("DELETE","/api/v1/admin/specimens/"+plant.body.id+"/publication",{version:2});
  assert.equal(removed.status,200);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items.length,0);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n,1);
});
test("valida input, origini, conflitti, associazioni cultivar e atomicità della prenotazione",async t=>{
  const f=await fixture(t);
  const p="/api/v1/admin/";
  const species=await f.call("POST",p+"taxa",{name:"Passiflora"});
  const other=await f.call("POST",p+"taxa",{name:"Altra pianta"});
  assert.equal(species.status,201);
  assert.equal(other.status,201);
  assert.equal((await f.call("POST",p+"taxa",{name:"Passiflora"})).status,409);
  assert.equal((await f.call("POST",p+"taxa",{name:" ",kind:"species"})).status,400);
  assert.equal((await f.call("POST",p+"taxa",{name:"Valid",unexpected:true})).status,400);
  const variety=await f.call("POST",p+"cultivars",{taxon_id:species.body.id,name:"Edulis"});
  assert.equal(variety.status,201);
  const found=await f.call("GET",p+"cultivars?taxon_id="+species.body.id);
  assert.equal(found.body.items.length,1);
  assert.equal((await f.call("POST",p+"specimens",{display_label:"Pianta sintetica",taxon_id:other.body.id,
    cultivar_id:variety.body.id})).status,409);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n,0,
    "Failed batch must roll back reservation");
  assert.equal((await f.call("POST",p+"specimens",{display_label:"Pianta sintetica",taxon_id:species.body.id,
    cultivar_id:variety.body.id,sown_on:"2026-02-31"})).status,400);
  assert.equal((await f.call("POST",p+"specimens",{display_label:"Pianta sintetica",taxon_id:species.body.id},
    {Origin:"https://malicious.invalid"})).status,403);
  assert.equal((await f.call("POST",p+"specimens",{display_label:"Pianta sintetica",taxon_id:species.body.id},
    {"Sec-Fetch-Site":"cross-site"})).status,403);
  const plant=await f.call("POST",p+"specimens",{display_label:"Pianta sintetica",taxon_id:species.body.id,cultivar_id:variety.body.id});
  assert.equal(plant.status,201);
  assert.equal((await f.call("PATCH",p+"specimens/"+plant.body.id,
    {version:1,private_location:"Balcone"})).status,200);
  assert.equal((await f.call("PATCH",p+"specimens/"+plant.body.id,
    {version:1,private_location:"Terreno"})).status,409);
  assert.equal((await f.call("PUT",p+"specimens/"+plant.body.id+"/publication",
    {version:1,summary:"vecchio"})).status,409);
  assert.equal((await f.call("PUT",p+"specimens/"+plant.body.id+"/publication",
    {version:2,photo_url:"http://unsafe.invalid"})).status,400);
  assert.equal((await f.call("PATCH",p+"taxa/"+species.body.id,
    {version:1,cold_min_c:-100})).status,400);
  assert.equal((await f.call("POST",p+"taxa",{name:"CSRF"},
    {Origin:ORIGIN,Cookie:"__Host-piantee_session=forged"})).status,403);
});


test("il gestionale rende leggibili e aggiornabili i dati botanici verificati",async t=>{
  const f=await fixture(t);
  const base="/api/v1/admin/";
  const species=await f.call("POST",base+"taxa",{name:"Mango",kind:"species",cold_min_c:0});
  assert.equal(species.status,201);
  const taxonId=species.body.id;
  assert.equal(f.sql.prepare("SELECT kind,cold_min_c FROM taxa WHERE id=?").get(taxonId).kind,"species");
  const hybrid=await f.call("PATCH",base+"taxa/"+taxonId,{version:1,kind:"hybrid",growth_habit:"Arboreo"});
  assert.equal(hybrid.status,200);
  assert.equal((await f.call("GET",base+"taxa/"+taxonId)).body.kind,"hybrid");
  const created=await f.call("POST",base+"cultivars",{taxon_id:taxonId,name:"Kent",
    cold_min_c:0,cold_notes:"Documentata",cold_source_url:"https://example.test/ricerca",pollination:"Da verificare"});
  assert.equal(created.status,201);
  const id=created.body.id;
  const listing=await f.call("GET",base+"cultivars?taxon_id="+taxonId);
  assert.equal(listing.status,200);
  assert.equal(listing.body.items.length,1);
  const entry=listing.body.items[0];
  assert.equal(entry.pollination,"Da verificare");
  assert.equal(entry.cold_min_c,0);
  assert.equal(entry.cold_notes,"Documentata");
  assert.equal(entry.cold_source_url,"https://example.test/ricerca");
  const saved=await f.call("PATCH",base+"cultivars/"+id,{version:1,
    pollination:"Non nota",cold_min_c:-1,cold_notes:"Nuovo riferimento",cold_source_url:null});
  assert.equal(saved.status,200);
  assert.equal(saved.body.version,2);
  assert.equal((await f.call("GET",base+"cultivars?taxon_id="+taxonId)).body.items[0].cold_min_c,-1);
  assert.equal((await f.call("GET",base+"cultivars?taxon_id="+taxonId,undefined,{},false)).status,403);
});

test("mesi di raccolta owner: CAS atomico, cultivar indipendente, ignoti e validazione",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Taxon di prova"});
  const taxonPath=base+"taxa/"+taxon.body.id;
  const cultivar=await f.call("POST",base+"cultivars",{taxon_id:taxon.body.id,name:"Cultivar di prova"});
  const cultivarPath=base+"cultivars/"+cultivar.body.id;
  assert.deepEqual((await f.call("GET",taxonPath)).body.harvest_months,[]);
  for(const months of [[0],[13],[1.5],["1"],[2,2],null,{},Array(13).fill(1)]){
    assert.equal((await f.call("PATCH",taxonPath,{version:1,harvest_months:months})).status,400);
  }
  assert.equal((await f.call("PATCH",taxonPath,{version:1,harvest_months:[1]}, {},false)).status,403);
  const saved=await f.call("PATCH",taxonPath,{version:1,name:"Taxon modificato",harvest_months:[12,1,7]});
  assert.equal(saved.status,200);
  assert.deepEqual(saved.body,{id:taxon.body.id,version:2,harvest_months:[1,7,12]});
  assert.deepEqual((await f.call("GET",taxonPath)).body.harvest_months,[1,7,12]);
  assert.equal((await f.call("GET",taxonPath)).body.name,"Taxon modificato");
  assert.equal((await f.call("PATCH",taxonPath,{version:1,harvest_months:[]})).status,409);
  assert.equal((await f.call("PATCH",base+"taxa/missing",{version:1,harvest_months:[1]})).status,404);
  assert.deepEqual((await f.call("GET",taxonPath)).body.harvest_months,[1,7,12]);
  const listPath=base+"cultivars?taxon_id="+taxon.body.id;
  assert.deepEqual((await f.call("GET",listPath)).body.items[0].harvest_months,[]);
  assert.equal((await f.call("PATCH",cultivarPath,{version:1,harvest_months:[4,3]})).status,200);
  assert.deepEqual((await f.call("GET",listPath)).body.items[0].harvest_months,[3,4]);
  assert.deepEqual((await f.call("GET",taxonPath)).body.harvest_months,[1,7,12]);
  assert.equal((await f.call("PATCH",taxonPath,{version:2,harvest_months:[],name:" "})).status,400);
  assert.equal((await f.call("PATCH",taxonPath,{version:2,name:"Taxon rinominato"})).status,200);
  assert.deepEqual((await f.call("GET",taxonPath)).body.harvest_months,[1,7,12]);
  assert.equal((await f.call("PATCH",taxonPath,{version:3,harvest_months:[]})).status,200);
  assert.deepEqual((await f.call("GET",taxonPath)).body.harvest_months,[]);
  const plant=await f.call("POST",base+"specimens",{display_label:"Pianta sintetica",taxon_id:taxon.body.id,cultivar_id:cultivar.body.id});
  assert.equal((await f.call("PATCH",base+"specimens/"+plant.body.id,{version:1,harvest_months:[1]})).status,400);
  assert.equal((await f.call("PUT",base+"specimens/"+plant.body.id+"/publication",{version:1})).status,200);
  assert.deepEqual((await f.call("GET","/api/v1/catalog")).body.items[0].harvest_months,[3,4]);
});
test("mesi di raccolta: conflitto su campo profilo non cancella mesi già registrati",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const first=await f.call("POST",base+"taxa",{name:"Prima"});
  await f.call("POST",base+"taxa",{name:"Seconda"});
  const path=base+"taxa/"+first.body.id;
  assert.equal((await f.call("PATCH",path,{version:1,harvest_months:[2]})).status,200);
  assert.equal((await f.call("PATCH",path,{version:2,name:"Seconda",harvest_months:[5]})).status,409);
  const detail=await f.call("GET",path);
  assert.equal(detail.body.name,"Prima");
  assert.equal(detail.body.version,2);
  assert.deepEqual(detail.body.harvest_months,[2]);
});

test("profili botanici: enum, alias dichiarati e CAS atomico insieme ai mesi",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Specie",catalog_class:"fruit_tropical",pot_suitability:"conditional"});
  assert.equal(taxon.status,201);
  const path=base+"taxa/"+taxon.body.id;
  for(const payload of [{aliases:["Mélia","melia"]},{aliases:[1]},{aliases:["a\nb"]},{pot_suitability:"yes"},{catalog_class:"unknown"}]){
    assert.equal((await f.call("PATCH",path,{version:1,...payload})).status,400);
  }
  const response=await f.call("PATCH",path,{version:1,aliases:["Mélia","Nome alternativo"],harvest_months:[7],pot_notes:"Dipende dal portainnesto"});
  assert.equal(response.status,200);
  assert.deepEqual(response.body.aliases,["Mélia","Nome alternativo"]);
  const detail=await f.call("GET",path);
  assert.deepEqual(detail.body.aliases,response.body.aliases);
  assert.equal(detail.body.catalog_class,"fruit_tropical");
  assert.equal(detail.body.pot_suitability,"conditional");
  assert.equal(detail.body.pot_notes,"Dipende dal portainnesto");
  assert.equal((await f.call("PATCH",path,{version:1,aliases:[],harvest_months:[]})).status,409);
  assert.deepEqual((await f.call("GET",path)).body.aliases,response.body.aliases);
  const cultivar=await f.call("POST",base+"cultivars",{taxon_id:taxon.body.id,name:"Varietà"});
  const plant=await f.call("POST",base+"specimens",{display_label:"Pianta sintetica",taxon_id:taxon.body.id,cultivar_id:cultivar.body.id});
  assert.equal((await f.call("PUT",base+"specimens/"+plant.body.id+"/publication",{version:1})).status,200);
  const publicItem=(await f.call("GET","/api/v1/catalog?q=melia")).body.items[0];
  assert.equal(publicItem.id,plant.body.id);
  assert.equal(publicItem.pot_suitability,null);
  assert.equal(publicItem.pot_notes,null);
  assert.deepEqual(publicItem.harvest_months,[]);
  assert.equal((await f.call("PATCH",base+"cultivars/"+cultivar.body.id,{version:1,pot_suitability:"suitable",harvest_months:[8]})).status,200);
  const match=await f.call("GET","/api/v1/catalog?q=melia&harvest_month=8&pot_suitability=suitable&catalog_class=fruit");
  assert.equal(match.body.items[0].id,plant.body.id);
  assert.equal((await f.call("GET","/api/v1/catalog?harvest_month=7")).body.items.length,0);
  assert.equal((await f.call("PATCH",path,{version:2,aliases:[]})).status,200);
  assert.deepEqual((await f.call("GET",path)).body.harvest_months,[7]);
  assert.equal((await f.call("GET","/api/v1/catalog?q=melia")).body.items.length,0);
});

test("profili botanici validi oltre 16 KiB, limite streaming e categoria monoriga",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Profilo lungo"});
  assert.equal(taxon.status,201);
  const path=base+"taxa/"+taxon.body.id;
  const aliases=Array.from({length:20},(_,i)=>String(i).padStart(2,"0")+"植物".repeat(59));
  const fields={version:1,description:"植".repeat(3000),cold_notes:"寒".repeat(2000),pot_notes:"鉢".repeat(2000),aliases,harvest_months:Array.from({length:12},(_,i)=>i+1),category:"Fruttifere",pot_suitability:"conditional"};
  assert.ok(new TextEncoder().encode(JSON.stringify(fields)).length>16384);
  const result=await f.call("PATCH",path,fields);
  assert.equal(result.status,200);
  assert.deepEqual(result.body.aliases,aliases);
  const read=await f.call("GET",path);
  for(const key of ["description","cold_notes","pot_notes","category","pot_suitability"])assert.equal(read.body[key],fields[key]);
  assert.deepEqual(read.body.harvest_months,fields.harvest_months);
  for(const category of ["Frutta\nOrto","Frutta\tOrto"]){
    assert.equal((await f.call("PATCH",path,{version:2,category})).status,400);
    assert.equal((await f.call("POST",base+"taxa",{name:"Categoria non valida",category})).status,400);
  }
  assert.equal((await f.call("PATCH",path,{version:2,description:" ".repeat(96*1024)})).status,400);
  assert.equal((await f.call("GET",path)).body.version,2);
});

test("Unicode malformato non viene persistito come carattere sostitutivo",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Mango 🥭"});
  assert.equal(taxon.status,201);
  const path=base+"taxa/"+taxon.body.id;
  for(const payload of [{aliases:["\ud800"]},{pot_notes:"Test\udfff"},{name:"Test\ud800"},{category:"\udc00"}]){
    assert.equal((await f.call("PATCH",path,{version:1,...payload})).status,400);
  }
  const saved=await f.call("PATCH",path,{version:1,aliases:["Mango 🥭"],pot_notes:"🌱"});
  assert.equal(saved.status,200);
  assert.deepEqual(saved.body.aliases,["Mango 🥭"]);
  assert.equal((await f.call("GET",path)).body.pot_notes,"🌱");
});
