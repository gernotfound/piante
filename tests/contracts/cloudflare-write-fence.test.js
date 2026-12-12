import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { expectedRecoverySchema, validateBackup, recoverySchema } from "../../scripts/verify-d1-recovery.mjs";
import { fixtureWrite } from "../support/sqlite-fixture-grant.js";
import { seed } from "./cloudflare-recovery-fixture.js";

const migrations=new URL("../../cloudflare/migrations/",import.meta.url);
const migration=readFileSync(new URL("0010_recovery_write_fence.sql",migrations),"utf8");

test("migration 0010: tutte le tabelle protette, grant non persistibile e dati preesistenti invariati",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    for(const name of readdirSync(migrations).filter(n=>/^\d{4}_.+\.sql$/.test(n)&&Number(n.slice(0,4))<10).sort())
      db.exec(readFileSync(new URL(name,migrations),"utf8"));
    db.exec("INSERT INTO taxa(id,kind,name,name_key,created_at,updated_at) VALUES ('old','species','Old','old','2026-12-01','2026-12-01')");
    const before=recoverySchema(db);
    const rows=db.prepare("SELECT * FROM taxa").all();
    db.exec(migration);
    const after=recoverySchema(db);
    assert.deepEqual(after.filter(o=>!o.name.startsWith("recovery_")),before);
    assert.deepEqual(db.prepare("SELECT * FROM taxa").all(),rows);
    const tableNames=before.filter(o=>o.type==="table").map(o=>o.name);
    assert.equal(tableNames.length,18);
    for(const table of tableNames)for(const op of ["insert","update","delete"]){
      const trigger=after.find(o=>o.name==="recovery_guard_"+table+"_"+op);
      assert.equal(trigger?.tbl_name,table);
    }
    const grant=db.prepare("INSERT INTO recovery_write_grant(id,expires_at) VALUES (1,?)");
    const now=Math.floor(Date.now()/1000);
    assert.throws(()=>grant.run(now-1),/Recovery write grant expired/);
    assert.throws(()=>grant.run(now+60),/FOREIGN KEY/);
    assert.throws(()=>db.prepare("UPDATE taxa SET name='legacy'").run(),/Recovery write grant required/);
    fixtureWrite(db,()=>db.prepare("UPDATE taxa SET name='allowed'").run());
    assert.equal(db.prepare("SELECT name FROM taxa").get().name,"allowed");
    assert.equal(db.prepare("SELECT count(*) AS n FROM recovery_write_grant").get().n,0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
    validateBackup(db,{through:10});
  }finally{db.close();}
});

test("fence: rollback conserva ricevute, storico e registro sessioni quando fallisce una mutazione",()=>{
  const db=expectedRecoverySchema();
  try{
    seed(db);
    const before=db.prepare("SELECT * FROM owner_sessions").all();
    assert.throws(()=>fixtureWrite(db,()=>{
      db.exec("DELETE FROM owner_sessions");
      db.exec("UPDATE cultivation_events SET water_l=999");
    }),/append-only|immutable/i);
    assert.deepEqual(db.prepare("SELECT * FROM owner_sessions").all(),before);
    assert.equal(db.prepare("SELECT count(*) AS n FROM recovery_write_grant").get().n,0);
    validateBackup(db);
  }finally{db.close();}
});
