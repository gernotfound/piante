import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setup,seed,get,ownerSessionCookie } from "./support.js";
import { readAdminBackup,BackupTooLarge } from "../../cloudflare/worker/admin-backup.js";
import { BACKUP_TABLES,BACKUP_SCHEMA_SHA256,BACKUP_SCHEMA_QUERY,BACKUP_SCHEMA_OBJECTS } from "../../cloudflare/worker/backup-contract.js";
import { parseLogicalBackup,populateLogicalDatabase } from "../../scripts/restore-piantee-backup.mjs";

const origin="https://piantee.example.test",path="/api/v1/admin/backup";
function call(worker,Cookie,options={}){
  return worker.dispatchFetch(origin+path,{method:"POST",headers:{Cookie,Origin:origin},...options});
}

test("workerd D1: backup owner, snapshot atomico, import offline e rifiuto sessioni revocate",async t=>{
  const {worker,db}=await setup(t,{owner:true,withPhotos:false});
  await seed(db);
  const Cookie=await ownerSessionCookie(db);
  assert.equal((await call(worker,"")).status,403);
  assert.equal((await call(worker,Cookie,{method:"GET"})).status,405);
  assert.equal((await call(worker,Cookie,{headers:{Cookie,Origin:"https://other.example.test"}})).status,403);
  assert.equal((await call(worker,Cookie,{headers:{Cookie,Origin:origin,"Sec-Fetch-Site":"cross-site"}})).status,403);
  assert.equal((await worker.dispatchFetch(origin+path+"?x=1",{method:"POST",headers:{Cookie,Origin:origin}})).status,400);
  // Exercise the same export against the native binding to surface errors in synthetic fixtures only.
  const schema=await db.prepare(BACKUP_SCHEMA_QUERY).all();
  assert.equal(schema.results.length,BACKUP_SCHEMA_OBJECTS,"Unexpected objects: "+schema.results.map(r=>r.name).join(","));
  await readAdminBackup(db);
  const before=await db.prepare("SELECT name FROM taxa WHERE id='taxon-1'").first();
  const stamp="2026-12-11T00:00:00.000Z";
  const [response]=await Promise.all([call(worker,Cookie),db.batch([
    db.prepare("UPDATE taxa SET name='Nuova specie',updated_at=? WHERE id='taxon-1'").bind(stamp),
    db.prepare("UPDATE specimens SET display_label='Nuova pianta',updated_at=? WHERE id='plant-1'").bind(stamp)
  ])]);
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-disposition"),/^attachment; filename="piantee-backup-.*\.json"$/);
  assert.equal(response.headers.get("cache-control"),"no-store, max-age=0");
  assert.equal(response.headers.get("cross-origin-resource-policy"),"same-origin");
  assert.equal(response.headers.get("set-cookie"),null);
  const raw=await response.text();
  const envelope=JSON.parse(raw);
  assert.equal(createHash("sha256").update(envelope.payload).digest("hex"),envelope.sha256);
  const snapshot=parseLogicalBackup(Buffer.from(raw));
  assert.equal(snapshot.schemaSha256,BACKUP_SCHEMA_SHA256);
  assert.deepEqual(snapshot.tables.map(t=>t.name),BACKUP_TABLES.map(t=>t.name));
  assert.ok(!raw.includes("owner_sessions"));
  const db2=new DatabaseSync(":memory:");
  try{
    populateLogicalDatabase(db2,snapshot);
    const a=db2.prepare("SELECT name FROM taxa WHERE id='taxon-1'").get().name;
    const b=db2.prepare("SELECT display_label,internal_notes FROM specimens WHERE id='plant-1'").get();
    assert.ok((a===before.name&&b.display_label===null)||(a==="Nuova specie"&&b.display_label==="Nuova pianta"));
    assert.equal(b.internal_notes,"NOTE_PRIVATE_CONFIDENTIAL");
    assert.equal(db2.prepare("SELECT count(*) AS n FROM public_listings").get().n,2);
    assert.equal(db2.prepare("SELECT count(*) AS n FROM owner_sessions").get().n,0);
  }finally{db2.close();}
  const logout=await get(worker,"/api/auth/logout",{method:"POST",headers:{Cookie,Origin:origin}});
  assert.equal(logout.status,200);
  assert.equal((await call(worker,Cookie)).status,403);
});

test("workerd D1: backup bloccato in manutenzione, limite byte e schema divergente fail closed",async t=>{
  const locked=await setup(t,{owner:true,recoveryLock:"locked"});
  const lockedCookie=await ownerSessionCookie(locked.db);
  const denied=await call(locked.worker,lockedCookie);
  assert.equal(denied.status,503);
  assert.deepEqual(await denied.json(),{error:{code:"maintenance"}});
  const {worker,db}=await setup(t,{owner:true,withPhotos:false});
  await seed(db);
  const Cookie=await ownerSessionCookie(db);
  await db.prepare("UPDATE taxa SET description=? WHERE id='taxon-1'").bind("x".repeat(512000)).run();
  await assert.rejects(readAdminBackup(db),BackupTooLarge);
  const tooLarge=await call(worker,Cookie);
  assert.equal(tooLarge.status,413);
  assert.deepEqual(await tooLarge.json(),{error:{code:"backup_too_large"}});
  assert.equal(tooLarge.headers.get("content-disposition"),null);
  await db.prepare("UPDATE taxa SET description=NULL WHERE id='taxon-1'").run();
  await db.prepare("CREATE TABLE unexpected(id TEXT)").run();
  const diverged=await call(worker,Cookie);
  assert.equal(diverged.status,503);
  assert.deepEqual(await diverged.json(),{error:{code:"service_unavailable"}});
});
