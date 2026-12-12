import { fixtureWrite } from "../support/sqlite-fixture-grant.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp,writeFile,readFile,readdir,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expectedRecoverySchema,recoverySchema,verifyRecovery } from "../../scripts/verify-d1-recovery.mjs";
import { BACKUP_TABLES,BACKUP_SCHEMA_SHA256,MAX_BACKUP_TABLE_ROWS,MAX_BACKUP_TABLE_BYTES,
  backupTableQuery } from "../../cloudflare/worker/backup-contract.js";
import { readAdminBackup,BackupTooLarge } from "../../cloudflare/worker/admin-backup.js";
import { parseLogicalBackup,restoreLogicalBackup } from "../../scripts/restore-piantee-backup.mjs";
import { seed,p1,now } from "./cloudflare-recovery-fixture.js";

const sha=value=>createHash("sha256").update(value).digest("hex");
// Match the D1 contract: ordered results, one transaction, complete batch
// failure on SQL errors. Native workerd tests independently exercise the binding.
function adapter(db,modify=x=>x){
  return {
    prepare:sql=>sql,
    async readBatch(statements){
      db.exec("BEGIN");
      try{
        const results=statements.map(sql=>({success:true,results:db.prepare(sql).all()}));
        db.exec("COMMIT");
        return modify(results);
      }catch(error){if(db.isTransaction)db.exec("ROLLBACK");throw error;}
    }
  };
}
function edited(file,mutate){
  const copy=JSON.parse(file),snapshot=JSON.parse(copy.payload);
  mutate(snapshot);
  copy.payload=JSON.stringify(snapshot);copy.sha256=sha(copy.payload);
  return Buffer.from(JSON.stringify(copy));
}

test("backup: contratto completo di tutte le colonne, tipi e PK dalle migration",()=>{
  const db=expectedRecoverySchema({through:10});
  try{
    assert.equal(sha(JSON.stringify(recoverySchema(db))),BACKUP_SCHEMA_SHA256);
    const names=recoverySchema(db).filter(o=>o.type==="table"&&!["owner_sessions","recovery_write_grant"].includes(o.name)).map(o=>o.name);
    assert.deepEqual(BACKUP_TABLES.map(t=>t.name),names);
    for(const table of BACKUP_TABLES){
      const columns=db.prepare("PRAGMA table_info("+table.name+")").all();
      assert.deepEqual(table.columns.map(c=>[c.name,c.type]),
        columns.map(c=>[c.name,({TEXT:"T",INTEGER:"I",REAL:"R"})[c.type]]));
      assert.deepEqual(table.primaryKey,columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>c.name));
    }
  }finally{db.close();}
});

test("backup: tutte le tabelle, storico, versioni, codici e ricevute ricostruiti; sessioni escluse",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"piantee-logical-"));
  const reference=expectedRecoverySchema({through:10});
  t.after(async()=>{reference.close();await rm(dir,{recursive:true,force:true});});
  seed(reference);
  // A precision-sensitive REAL and strings with characters that must stay data.
  fixtureWrite(reference,()=>reference.prepare("UPDATE cultivars SET cold_min_c=?,pot_notes=? WHERE id='c'").run(-1.2345678901234567,"🪴 \"\\\n SQL: DROP TABLE taxa;"));
  fixtureWrite(reference,()=>reference.prepare("INSERT INTO specimen_code_reservations VALUES ('JKL567','deleted-specimen',?)").run(now));
  const out=await readAdminBackup(adapter(reference));
  assert.match(out.filename,/^piantee-backup-.*\.json$/);
  assert.doesNotMatch(out.body,/owner_sessions|session_hash|bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/);
  const snapshot=parseLogicalBackup(Buffer.from(out.body));
  assert.ok(snapshot.tables.every(table=>table.count>0));
  const path=join(dir,out.filename);
  await writeFile(path,out.body,{mode:0o600});
  const result=await restoreLogicalBackup(path);
  const db=new DatabaseSync(result.path,{readOnly:true});
  try{
    assert.deepEqual(verifyRecovery(reference,db,{through:10}),[]);
    assert.equal(db.prepare("SELECT version FROM specimens WHERE id=?").get(p1).version,
      reference.prepare("SELECT version FROM specimens WHERE id=?").get(p1).version);
    assert.equal(result.evidence.counts.sessions,0);
    assert.equal(result.evidence.schemaSha256,BACKUP_SCHEMA_SHA256);
    assert.equal(result.evidence.backupSha256,sha(out.body));
  }finally{db.close();}
  await assert.rejects(restoreLogicalBackup(path),/EEXIST/);
  assert.equal(await readFile(path,"utf8"),out.body);
});

test("backup: hash, formato, tabelle e tipi errati rifiutati; FK rotte non pubblicano il file",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"piantee-logical-invalid-"));
  const reference=expectedRecoverySchema({through:10});
  t.after(async()=>{reference.close();await rm(dir,{recursive:true,force:true});});
  seed(reference);
  const out=await readAdminBackup(adapter(reference));
  const raw=JSON.parse(out.body);raw.payload+=" ";
  assert.throws(()=>parseLogicalBackup(Buffer.from(JSON.stringify(raw))),/Backup logico non valido/);
  for(const mutate of [
    s=>s.tables.pop(),s=>s.tables[0].name="owner_sessions",s=>s.tables[0].count++,
    s=>s.schemaSha256="0".repeat(64),s=>s.sessionsIncluded=true,
    s=>s.tables.find(t=>t.name==="specimens").rows[0].pop(),
    s=>s.tables.find(t=>t.name==="specimens").rows[0][15]="1.5"
  ])assert.throws(()=>parseLogicalBackup(edited(out.body,mutate)),/Backup logico non valido/);
  const path=join(dir,"broken.json");
  await writeFile(path,edited(out.body,s=>s.tables.find(t=>t.name==="specimens").rows[0][1]="missing"),{mode:0o600});
  await assert.rejects(restoreLogicalBackup(path));
  assert.deepEqual(await readdir(dir),["broken.json"]);
});

test("backup: errore D1, deriva dello schema e limiti non producono copie parziali",async()=>{
  const db=expectedRecoverySchema({through:10});
  try{
    await assert.rejects(readAdminBackup(adapter(db,r=>r.slice(1))),/backup_query_failed/);
    await assert.rejects(readAdminBackup(adapter(db,r=>{r[1].success=false;return r;})),/backup_query_failed/);
    await assert.rejects(readAdminBackup(adapter(db,r=>{r[2].results[0].n=MAX_BACKUP_TABLE_ROWS+1;r[2].results[0].valid=MAX_BACKUP_TABLE_ROWS+1;return r;})),BackupTooLarge);
    await assert.rejects(readAdminBackup(adapter(db,r=>{r[2].results[0].bytes=MAX_BACKUP_TABLE_BYTES+1;return r;})),BackupTooLarge);
    // The provider-owned metadata names are the only explicit exclusions.
    db.exec("CREATE TABLE _cf_METADATA(id TEXT); CREATE TABLE _cf_KV(id TEXT)");
    await readAdminBackup(adapter(db));
    db.exec("CREATE TABLE unexpected(id TEXT)");
    await assert.rejects(readAdminBackup(adapter(db)),/backup_schema_mismatch/);
    db.exec("DROP TABLE unexpected");
    seed(db);
    fixtureWrite(db,()=>db.prepare("UPDATE taxa SET description=? WHERE id='t'").run("x".repeat(MAX_BACKUP_TABLE_BYTES)));
    const query=db.prepare(backupTableQuery(BACKUP_TABLES.find(t=>t.name==="taxa"))).get();
    assert.equal(query.payload,null);
    await assert.rejects(readAdminBackup(adapter(db)),BackupTooLarge);
  }finally{db.close();}
});


test("backup: confronto REAL indipendente dalla versione SQLite, INTEGER esatti e TEXT con NUL",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"piantee-logical-roundtrip-"));
  const reference=expectedRecoverySchema({through:10});
  t.after(async()=>{reference.close();await rm(dir,{recursive:true,force:true});});
  seed(reference);
  const largeVersion=9007199254740993n;
  const note="prima\0dopo";
  fixtureWrite(reference,()=>reference.prepare("UPDATE cultivars SET cold_min_c=?,pot_notes=?,version=? WHERE id='c'")
    .run(3.4,note,largeVersion));
  const out=await readAdminBackup(adapter(reference));
  const table=BACKUP_TABLES.find(t=>t.name==="cultivars");
  const cold=table.columns.findIndex(c=>c.name==="cold_min_c");
  // Both spellings represent exactly the same IEEE-754 value; at least one
  // differs from the formatter on any particular SQLite release.
  for(const [index,spelling] of ["3.4","3.3999999999999999"].entries()){
    const raw=edited(out.body,s=>s.tables.find(t=>t.name==="cultivars").rows[0][cold]=spelling);
    const path=join(dir,"backup-"+index+".json");
    await writeFile(path,raw,{mode:0o600});
    const result=await restoreLogicalBackup(path);
    const db=new DatabaseSync(result.path,{readOnly:true});
    try{
      const read=db.prepare("SELECT cold_min_c,hex(CAST(pot_notes AS BLOB)) AS note_hex,version FROM cultivars WHERE id='c'");
      read.setReadBigInts(true);
      const actual=read.get();
      assert.equal(actual.cold_min_c,3.4);
      assert.equal(actual.note_hex,Buffer.from(note).toString("hex").toUpperCase());
      assert.equal(actual.version,largeVersion);
      assert.deepEqual(verifyRecovery(reference,db,{through:10}),[]);
    }finally{db.close();}
  }
});
