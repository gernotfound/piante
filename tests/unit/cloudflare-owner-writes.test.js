import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../../cloudflare/worker/index.js";

const v1=readFileSync(new URL("../../cloudflare/migrations/0001_initial.sql",import.meta.url),"utf8");
const v2=readFileSync(new URL("../../cloudflare/migrations/0002_publication_version.sql",import.meta.url),"utf8");
const ORIGIN="https://piantee.example.test";
const OWNER="kp_owner_test_12345678";
function database(){
  const sql=new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON;");
  sql.exec(v1+"\n"+v2);
  const executors=new WeakMap();
  const d1={
    prepare(text){
      const stm=sql.prepare(text);
      return {
        bind(...args){
          const execute=()=>{
            if(stm.columns().length)return {success:true,results:stm.all(...args),meta:{changes:0}};
            const info=stm.run(...args);
            return {success:true,results:[],meta:{changes:info.changes}};
          };
          const bound={
            async first(){return stm.get(...args)??null;},
            async all(){return {success:true,results:stm.all(...args)};},
            async run(){return execute();}
          };
          executors.set(bound,execute);
          return bound;
        }
      };
    },
    async batch(statements){
      sql.exec("BEGIN");
      try{
        // D1 executes all prepared statements without an intervening JS await.
        const result=statements.map(stm=>executors.get(stm)());
        sql.exec("COMMIT");
        return result;
      }catch(e){sql.exec("ROLLBACK");throw e;}
    }
  };
  return {sql,d1,close(){sql.close();}};
}
async function fixture(t){
  const db=database();
  t.after(()=>db.close());
  const env={DB:db.d1,KINDE_ISSUER:"https://piantee-unique.kinde.com",
    KINDE_SITE_ORIGIN:ORIGIN,KINDE_CLIENT_ID:"piantee-unique-app",
    KINDE_CLIENT_SECRET:"synthetic-only-secret",KINDE_OWNER_SUB:OWNER,
    KINDE_SESSION_KEY:Buffer.alloc(32,7).toString("base64url")};
  const now=Math.floor(Date.now()/1000);
  const payload=Buffer.from(JSON.stringify({purpose:"session",sub:OWNER,iat:now-2,exp:now+600})).toString("base64url");
  const key=await crypto.subtle.importKey("raw",Buffer.alloc(32,7),
    {name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const mac=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(payload));
  const cookie="__Host-piantee_session="+payload+"."+Buffer.from(mac).toString("base64url");
  async function call(method,path,data,extra={},validSession=true){
    const headers={Origin:ORIGIN,"Content-Type":"application/json",
      ...(validSession?{Cookie:cookie}:{}),...extra};
    const res=await worker.fetch(new Request(ORIGIN+path,{method,headers,
      ...(data===undefined?{}:{body:JSON.stringify(data)})}),env);
    return {status:res.status,body:await res.json()};
  }
  return {...db,call,cookie,env};
}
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
  assert.equal((await f.call("POST",p+"specimens",{taxon_id:other.body.id,
    cultivar_id:variety.body.id})).status,409);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM specimen_code_reservations").get().n,0,
    "Failed batch must roll back reservation");
  assert.equal((await f.call("POST",p+"specimens",{taxon_id:species.body.id,
    cultivar_id:variety.body.id,sown_on:"2026-02-31"})).status,400);
  assert.equal((await f.call("POST",p+"specimens",{taxon_id:species.body.id},
    {Origin:"https://malicious.invalid"})).status,403);
  assert.equal((await f.call("POST",p+"specimens",{taxon_id:species.body.id},
    {"Sec-Fetch-Site":"cross-site"})).status,403);
  const plant=await f.call("POST",p+"specimens",{taxon_id:species.body.id,cultivar_id:variety.body.id});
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
test("lotti: creazione e modifica CAS, specie corretta, dati privati e associazione",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Passiflora"});
  const another=await f.call("POST",base+"taxa",{name:"Avocado"});
  const invalid=await f.call("POST",base+"seed-lots",{
    taxon_id:another.body.id,label:"Lotto",sown_on:"2026-02-30"});
  assert.equal(invalid.status,400);
  const lot=await f.call("POST",base+"seed-lots",{taxon_id:taxon.body.id,
    label:"Semi da frutto",source_details:"Acquistati",source_cultivar_label:"Frutto Edulis",
    private_notes:"PRIVATO",sown_on:"2026-11-17"});
  assert.equal(lot.status,201);
  const list=await f.call("GET",base+"seed-lots?taxon_id="+taxon.body.id);
  assert.equal(list.status,200);
  assert.equal(list.body.items.length,1);
  assert.equal(list.body.items[0].private_notes,"PRIVATO");
  assert.equal((await f.call("GET",base+"seed-lots?taxon_id="+another.body.id)).body.items.length,0);
  const detail=await f.call("GET",base+"seed-lots/"+lot.body.id);
  assert.equal(detail.body.source_cultivar_label,"Frutto Edulis");
  assert.equal((await f.call("GET",base+"seed-lots/"+lot.body.id+"?bad=1")).status,400);
  const updated=await f.call("PATCH",base+"seed-lots/"+lot.body.id,{
    version:1,label:"Semina lotto B",private_notes:"RISERVATO"});
  assert.equal(updated.status,200);
  assert.equal(updated.body.version,2);
  const stale=await f.call("PATCH",base+"seed-lots/"+lot.body.id,{version:1,label:"vecchia"});
  assert.equal(stale.status,409);
  assert.equal(f.sql.prepare("SELECT label FROM seed_lots WHERE id=?").get(lot.body.id).label,"Semina lotto B");
  const invalidLink=await f.call("POST",base+"specimens",{
    taxon_id:another.body.id,seed_lot_id:lot.body.id});
  assert.equal(invalidLink.status,409);
  const valid=await f.call("POST",base+"specimens",{
    taxon_id:taxon.body.id,seed_lot_id:lot.body.id});
  assert.equal(valid.status,201);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items.length,0);
  assert.equal((await f.call("POST",base+"seed-lots",{taxon_id:taxon.body.id,label:"X"},{},false)).status,403);
});
test("diario: inserimento manuale append-only, lettura privata, vincolo esemplare",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Tamarillo"});
  const plant=await f.call("POST",base+"specimens",{taxon_id:taxon.body.id});
  const url=base+"specimens/"+plant.body.id+"/journal";
  assert.equal((await f.call("POST",url,{kind:"Annaffiatura",event_on:"2026-12-31"} ,{},false)).status,403);
  assert.equal((await f.call("POST",url,{kind:"Annaffiatura",event_on:"2026-02-31"})).status,400);
  assert.equal((await f.call("POST",url,{kind:"",event_on:"2026-11-18"})).status,400);
  assert.equal((await f.call("POST",url,{kind:"Note",event_on:"2026-11-18",origin:"automatic"})).status,400);
  const first=await f.call("POST",url,{
    kind:"Concimazione",note:"Fertilizzante a dose ridotta",event_on:"2026-11-17"});
  assert.equal(first.status,201);
  const second=await f.call("POST",url,{kind:"Irrigazione",event_on:"2026-11-18"});
  assert.equal(second.status,201);
  const page=await f.call("GET",url+"?limit=1");
  assert.equal(page.status,200);
  assert.equal(page.body.items[0].kind,"Irrigazione");
  assert.ok(page.body.nextCursor);
  const next=await f.call("GET",url+"?limit=1&cursor="+encodeURIComponent(page.body.nextCursor));
  assert.equal(next.status,200);
  assert.equal(next.body.items[0].kind,"Concimazione");
  assert.equal(next.body.items[0].origin,"manual");
  assert.equal((await f.call("GET",url+"?cursor=bad")).status,400);
  assert.equal((await f.call("DELETE",url,{version:1})).status,405);
  assert.equal((await f.call("POST",base+"specimens/not-found/journal",{
    kind:"Nota",event_on:"2026-11-18"})).status,409);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM journal_entries").get().n,2);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items.length,0);
  assert.throws(()=>f.sql.prepare("DELETE FROM journal_entries").run(),/append-only/);
});

test("la ricevuta di pubblicazione appartiene alla transazione anche se un edit successivo precede la risposta",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Mango"});
  const plant=await f.call("POST",base+"specimens",{taxon_id:taxon.body.id});
  assert.equal(plant.status,201);
  const id=plant.body.id,path=base+"specimens/"+id+"/publication";
  let interleave=true,interleavings=0;
  const advance=()=>{
    if(!interleave)return;
    interleave=false;
    interleavings++;
    f.sql.prepare("UPDATE specimens SET version=version+1,display_label=? WHERE id=?").run("Edit successivo",id);
  };
  // Inject a committed concurrent edit at the boundary of the D1 call. The
  // former run()+first() path reads the later version, while batch() already
  // contains the transaction's snapshot.
  const db=f.d1;
  f.env.DB={
    prepare(sql){
      const statement=db.prepare(sql);
      return {bind(...args){
        const bound=statement.bind(...args);
        if(!/^(INSERT INTO|DELETE FROM) public_listings/.test(sql))return bound;
        const run=bound.run.bind(bound);
        bound.run=async()=>{const result=await run();advance();return result;};
        return bound;
      }};
    },
    async batch(statements){const result=await db.batch(statements);advance();return result;}
  };
  const pub=await f.call("PUT",path,{version:1,summary:"Pubblicata"});
  assert.deepEqual(pub,{status:200,body:{id,published:true,version:2}});
  assert.equal(interleavings,1);
  assert.equal(f.sql.prepare("SELECT version FROM specimens WHERE id=?").get(id).version,3);
  assert.equal((await f.call("PUT",path,{version:2,summary:"Obsoleta"})).status,409);
  interleave=true;
  const withdrawn=await f.call("DELETE",path,{version:3});
  assert.deepEqual(withdrawn,{status:200,body:{id,published:false,version:4}});
  assert.equal(interleavings,2);
  assert.equal(f.sql.prepare("SELECT version FROM specimens WHERE id=?").get(id).version,5);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items.length,0);
  assert.equal((await f.call("DELETE",path,{version:5})).status,409);
  assert.equal((await f.call("PUT",base+"specimens/missing/publication",{version:1})).status,404);
  assert.equal((await f.call("DELETE",base+"specimens/missing/publication",{version:1})).status,404);
});


test("il ritiro conserva la cronologia degli aggiornamenti e il 409 non tocca il record",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Mango"});
  const plant=await f.call("POST",base+"specimens",{taxon_id:taxon.body.id});
  const id=plant.body.id,old="2020-01-01T00:00:00.000Z";
  const edited="2024-06-01T00:00:00.000Z";
  f.sql.prepare("INSERT INTO public_listings(specimen_id,summary,published_at,updated_at) VALUES (?,?,?,?)")
    .run(id,"Pubblicata",old,old);
  f.sql.prepare("UPDATE specimens SET updated_at=?,version=version+1 WHERE id=?").run(edited,id);
  const before=f.sql.prepare("SELECT version,updated_at FROM specimens WHERE id=?").get(id);
  assert.equal(before.version,3);
  assert.equal(before.updated_at,edited);
  const withdrawn=await f.call("DELETE",base+"specimens/"+id+"/publication",{version:3});
  assert.equal(withdrawn.status,200);
  assert.deepEqual(withdrawn.body,{id,published:false,version:4});
  const after=f.sql.prepare("SELECT version,updated_at FROM specimens WHERE id=?").get(id);
  assert.equal(after.version,4);
  assert.ok(after.updated_at>edited,"La data di modifica non deve tornare alla vecchia pubblicazione");
  assert.notEqual(after.updated_at,old);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items.length,0);
  assert.equal((await f.call("DELETE",base+"specimens/"+id+"/publication",{version:4})).status,409);
  assert.deepEqual(f.sql.prepare("SELECT version,updated_at FROM specimens WHERE id=?").get(id),after);
});
