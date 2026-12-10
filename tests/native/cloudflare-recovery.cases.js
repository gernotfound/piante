import test from "node:test";
import assert from "node:assert/strict";
import { setup, get, ownerSessionCookie } from "./support.js";
import { expectedRecoverySchema, validateBackup } from "../../scripts/verify-d1-recovery.mjs";

test("workerd + D1: ripristinare il registro può riattivare un cookie revocato; azzerarlo prima della riapertura", async t => {
  const {worker,db}=await setup(t,{owner:true});
  const old=await ownerSessionCookie(db);
  const check=Cookie=>get(worker,"/api/v1/admin/session",{headers:{Cookie}});
  const snapshot=(await db.prepare("SELECT session_hash,expires_at FROM owner_sessions").all()).results;
  assert.equal(snapshot.length,1);
  assert.equal((await check(old)).status,200);
  const logout=await get(worker,"/api/auth/logout",{method:"POST",headers:{Cookie:old,Origin:"https://piantee.example.test"}});
  assert.equal(logout.status,200);
  assert.equal((await check(old)).status,403);
  // Only in this isolated rehearsal: simulate the restored session table.
  await db.prepare("INSERT INTO owner_sessions(session_hash,expires_at) VALUES (?,?)")
    .bind(snapshot[0].session_hash,snapshot[0].expires_at).run();
  assert.equal((await check(old)).status,200,"Il restore senza barriera è pericoloso");
  await db.prepare("DELETE FROM owner_sessions").run();
  assert.equal((await check(old)).status,403);
  const fresh=await ownerSessionCookie(db);
  assert.equal((await check(fresh)).status,200);
  assert.equal((await check(old)).status,403);
});

test("workerd + D1: ripristino isolato di ricevuta e righe, retry concorrenti senza duplicazioni", async t => {
  const original=await setup(t,{owner:true});
  const restored=await setup(t,{owner:true});
  const oldCookie=await ownerSessionCookie(original.db), newCookie=await ownerSessionCookie(restored.db);
  const write=(worker,Cookie,path,body)=>get(worker,"/api/v1/admin/"+path,{method:"POST",
    headers:{Cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"},body:JSON.stringify(body)});
  const taxon=await write(original.worker,oldCookie,"taxa",{name:"Specie sintetica"});
  assert.equal(taxon.status,201);
  const request={id:crypto.randomUUID(),quantity:2,taxon_id:taxon.body.id};
  const committed=await write(original.worker,oldCookie,"specimens",request);
  assert.equal(committed.status,201);
  // Local fixture only, restore the committed set together; never copy only the receipt.
  const statements=[];
  for(const table of ["taxa","cultivation_batches","specimen_code_reservations","specimens"]){
    const rows=(await original.db.prepare("SELECT * FROM "+table).all()).results;
    for(const row of rows){
      const columns=Object.keys(row);
      statements.push(restored.db.prepare("INSERT INTO "+table+"("+columns.join(",")+") VALUES ("+
        columns.map(()=>"?").join(",")+")").bind(...Object.values(row)));
    }
  }
  assert.ok((await restored.db.batch(statements)).every(result=>result.success===true));
  const results=await Promise.all([write(restored.worker,newCookie,"specimens",request),
    write(restored.worker,newCookie,"specimens",request)]);
  assert.deepEqual(results.map(x=>x.status),[201,201]);
  assert.deepEqual(results.map(x=>x.body),[committed.body,committed.body]);
  for(const [table,count] of [["specimens",2],["specimen_code_reservations",2],["cultivation_batches",1]]){
    assert.equal((await restored.db.prepare("SELECT count(*) AS n FROM "+table).first()).n,count);
  }
  assert.equal((await write(restored.worker,newCookie,"specimens",{...request,quantity:3})).status,409);
});

test("workerd + D1: blocco recovery indipendente dallo snapshot, prima di Kinde e D1", async t => {
  const {worker,db}=await setup(t,{owner:true,recoveryLock:"locked"});
  const cookie=await ownerSessionCookie(db);
  const routes=[
    ["GET","/api"],["GET","/api/v1/catalog"],["GET","/api/v1/catalog/categories"],
    ["GET","/api/v1/catalog/plant-1"],["GET","/api/v1/admin/session"],
    ["GET","/api/v1/admin/specimens"],["POST","/api/v1/admin/taxa"],
    ["GET","/api/auth/login"],["GET","/api/auth/callback?code=synthetic&state=synthetic"],
    ["POST","/api/auth/logout"]
  ];
  for (const [method,path] of routes) {
    const out=await get(worker,path,{method,headers:{Cookie:cookie,Origin:"https://piantee.example.test",
      "Content-Type":"application/json"},...(method==="POST"?{body:JSON.stringify({name:"Non creare"})}:{})});
    assert.equal(out.status,503,path);
    assert.deepEqual(out.body,{error:{code:"maintenance"}});
    assert.equal(out.headers.get("Cache-Control"),"no-store, max-age=0");
    assert.equal(out.headers.get("Retry-After"),"60");
    assert.equal(out.headers.getSetCookie().length,0);
  }
  assert.equal((await db.prepare("SELECT count(*) AS n FROM taxa").first()).n,0);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM owner_sessions").first()).n,1);
  // An old snapshot without the session table must not change the independent lock.
  await db.prepare("DROP TABLE owner_sessions").run();
  assert.equal((await get(worker,"/api/v1/admin/session",{headers:{Cookie:cookie}})).body.error.code,"maintenance");
});

test("workerd + D1: un callback o una scrittura sospesi non possono inviare una query tardiva",async t=>{
  const {db}=await setup(t);
  const {requestEnvironment,MAX_D1_REQUEST_AGE_MS}=await import("../../cloudflare/worker/request-database.js");
  let clock=1;
  const guarded=requestEnvironment({DB:db},()=>clock).DB;
  const sql="INSERT INTO taxa(id,kind,name,name_key,created_at,updated_at) VALUES (?,'species','Sintetica','sintetica','2026-12-10','2026-12-10')";
  const pending=guarded.prepare(sql).bind("late");
  await guarded.prepare("SELECT count(*) AS n FROM taxa").first();
  clock+=MAX_D1_REQUEST_AGE_MS;
  await assert.rejects(pending.run(),/d1_request_expired/);
  await assert.rejects(guarded.batch([pending]),/d1_request_expired/);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM taxa").first()).n,0);
  const fresh=requestEnvironment({DB:db},()=>clock).DB;
  assert.equal((await fresh.prepare(sql).bind("fresh").run()).meta.changes,1);
});


test("workerd + D1: verifica offline del digest di eventi batch realmente prodotti dal Worker",async t=>{
  const {worker,db}=await setup(t,{owner:true});
  const Cookie=await ownerSessionCookie(db);
  const write=(path,body)=>get(worker,"/api/v1/admin/"+path,{method:"POST",
    headers:{Cookie,Origin:"https://piantee.example.test","Content-Type":"application/json"},body:JSON.stringify(body)});
  const taxon=await write("taxa",{name:"Specie prova digest"});
  assert.equal(taxon.status,201);
  const plants=await write("specimens",{id:crypto.randomUUID(),quantity:2,taxon_id:taxon.body.id});
  assert.equal(plants.status,201);
  const batch=await write("cultivation-events/batch",{id:crypto.randomUUID(),kind:"watering",
    event_on:"2026-12-10",water_l:1.75,note:"Prova sintetica",specimen_ids:plants.body.items.map(x=>x.id).reverse()});
  assert.equal(batch.status,201);
  const local=expectedRecoverySchema();
  try{
    for(const table of ["taxa","cultivation_batches","specimen_code_reservations","specimens","cultivation_events"]){
      for(const row of (await db.prepare("SELECT * FROM "+table).all()).results){
        const columns=Object.keys(row);
        local.prepare("INSERT INTO "+table+"("+columns.join(",")+") VALUES ("+
          columns.map(()=>"?").join(",")+")").run(...Object.values(row));
      }
    }
    validateBackup(local);
    const trigger=local.prepare("SELECT sql FROM sqlite_schema WHERE name='cultivation_events_no_update'").get().sql;
    local.exec("DROP TRIGGER cultivation_events_no_update");
    local.prepare("UPDATE cultivation_events SET water_l=2.5 WHERE id=?").run(batch.body.items[0].id);
    local.exec(trigger);
    assert.throws(()=>validateBackup(local),/ricevuta batch non coerente/);
  }finally{local.close();}
});
