import { fixtureWrite } from "../support/sqlite-fixture-grant.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { sqlTokens } from "../../scripts/d1-schema-tokens.mjs";
import { expectedRecoverySchema, verifyRecovery, validateBackup, recoverySchema } from "../../scripts/verify-d1-recovery.mjs";

import { now,p1,p2,p3,p4,b1,b2,batch,seed } from "./cloudflare-recovery-fixture.js";
const script = fileURLToPath(new URL("../../scripts/verify-d1-recovery.mjs", import.meta.url));

test("recovery SQLite isolato: copia completa, rollback divergente e revoca delle sessioni", async t => {
  const directory = mkdtempSync(join(tmpdir(), "piantee-recovery-"));
  const reference = expectedRecoverySchema();
  let old, restored;
  t.after(() => {
    old?.close(); restored?.close(); reference.close();
    rmSync(directory, { recursive: true, force: true });
  });
  seed(reference);
  const oldPath = join(directory,"old.sqlite");
  await backup(reference, oldPath);
  old = new DatabaseSync(oldPath);
  assert.deepEqual(verifyRecovery(reference, old), ["owner_sessions"]);
  fixtureWrite(old,()=>old.exec("DELETE FROM owner_sessions"));
  assert.deepEqual(verifyRecovery(reference, old), []);
  // Changes committed after the snapshot must not disappear on a successful-looking restore.
  fixtureWrite(reference,()=>reference.exec(`
    DELETE FROM public_listings WHERE specimen_id='${p1}';
    DELETE FROM owner_sessions;
    INSERT INTO specimen_code_reservations VALUES ('JKL567','deleted-specimen','${now}');
    UPDATE taxa SET description='Correzione',version=version+1 WHERE id='t';
  `));
  batch(reference,b2,[[p3,"DEF234"],[p4,"GHJ345"]]);
  assert.deepEqual(verifyRecovery(reference, old), [
    "cultivation_batches", "public_listings", "specimen_code_reservations", "specimens", "taxa"
  ]);
  const receipt = reference.prepare("SELECT * FROM cultivation_batches WHERE id=?").get(b2);
  fixtureWrite(old,()=>old.prepare("INSERT INTO cultivation_batches(id,kind,request_digest,receipt_json,created_at) VALUES (?,?,?,?,?)")
    .run(receipt.id,receipt.kind,receipt.request_digest,receipt.receipt_json,receipt.created_at));
  assert.throws(() => verifyRecovery(reference, old), /ricevuta batch non coerente/);
  const referencePath = join(directory,"reference.sqlite");
  await backup(reference, referencePath);
  const path = join(directory,"verified.sqlite");
  await backup(reference, path);
  restored = new DatabaseSync(path);
  assert.deepEqual(verifyRecovery(reference, restored), []);
  assert.match(execFileSync(process.execPath,[script,referencePath,path],{encoding:"utf8"}),/verificati localmente/);
  const rejected=spawnSync(process.execPath,[script,referencePath,oldPath],{encoding:"utf8"});
  assert.equal(rejected.status,1);
  assert.match(rejected.stderr,/ricevuta batch non coerente/);
  assert.doesNotMatch(rejected.stderr,/Privato|ABC234/);
  assert.throws(() => restored.exec("INSERT INTO specimen_code_reservations VALUES ('JKL567','other','2026-12-02')"));
  assert.equal(restored.prepare("SELECT count(*) AS n FROM public_catalog").get().n,0);
  assert.equal(restored.prepare("SELECT count(*) AS n FROM cultivation_events").get().n,2);
  restored.exec("DROP INDEX idx_owner_sessions_expiry");
  assert.throws(() => verifyRecovery(reference, restored), /schema diverso/);
});

test("recovery: una FK violata non viene accettata neanche con schema identico", () => {
  const reference=expectedRecoverySchema(), candidate=expectedRecoverySchema();
  try {
    candidate.exec("PRAGMA foreign_keys=OFF");
    fixtureWrite(candidate,()=>candidate.exec("INSERT INTO taxon_aliases VALUES ('missing','Alias','alias')"));
    assert.throws(() => verifyRecovery(reference,candidate), /chiavi esterne/);
  } finally { reference.close(); candidate.close(); }
});


test("recovery: schemi temporanei non possono mascherare i dati verificati",()=>{
  const candidate=expectedRecoverySchema(),reference=expectedRecoverySchema();
  try{
    candidate.exec("CREATE TEMP TABLE owner_sessions(session_hash TEXT,expires_at INTEGER)");
    assert.throws(()=>validateBackup(candidate),/schema temporaneo/);
    assert.throws(()=>verifyRecovery(reference,candidate),/schema temporaneo/);
  }finally{candidate.close();reference.close();}
});

test("recovery: vincoli storici dei trigger verificati anche dopo import senza trigger",()=>{
  const reference=expectedRecoverySchema(),candidate=expectedRecoverySchema();
  try{
    seed(reference);seed(candidate);
    // Reinstall the identical trigger after injecting a row that a real
    // normal write would have rejected. Schema and foreign keys still match.
    const trigger=candidate.prepare("SELECT sql FROM sqlite_schema WHERE name='cultivation_events_no_replace'").get().sql;
    candidate.exec("DROP TRIGGER cultivation_events_no_replace");
    fixtureWrite(candidate,()=>candidate.exec("INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at,supersedes_id,sequence_at,sequence_id,voided) VALUES ('bad','"+p1+"','watering','2026-12-01',2,'"+now+"','e2','"+now+"','e',1)"));
    candidate.exec(trigger);
    assert.equal(candidate.prepare("PRAGMA foreign_key_check").all().length,0);
    assert.throws(()=>verifyRecovery(reference,candidate),/storico non coerente in cultivation_events/);
  }finally{candidate.close();reference.close();}
});

test("recovery: ciclo di ubicazioni con chiavi esterne valide non è accettato",()=>{
  const db=expectedRecoverySchema();
  try{
    db.exec("PRAGMA foreign_keys=OFF");
    fixtureWrite(db,()=>db.exec("INSERT INTO cultivation_locations(id,parent_id,name,created_at,updated_at) VALUES ('a','b','A','2026-12-01','2026-12-01'),('b','a','B','2026-12-01','2026-12-01')"));
    db.exec("PRAGMA foreign_keys=ON");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    assert.throws(()=>validateBackup(db),/storico non coerente in cultivation_locations/);
  }finally{db.close();}
});

test("recovery: due ricevute non possono rivendicare gli stessi esemplari",()=>{
  const db=expectedRecoverySchema();
  try{
    seed(db);
    const row=db.prepare("SELECT * FROM cultivation_batches WHERE id=?").get(b1);
    const receipt=JSON.parse(row.receipt_json);receipt.id=b2;
    fixtureWrite(db,()=>db.prepare("INSERT INTO cultivation_batches VALUES (?,?,?,?,?)").run(b2,row.kind,row.request_digest,JSON.stringify(receipt),row.created_at));
    assert.throws(()=>validateBackup(db),/ricevuta batch non coerente/);
  }finally{db.close();}
});


test("recovery: layout SQL del D1 non cambia il contratto, ma letterali e operatori sì",()=>{
  const reference=expectedRecoverySchema(), candidate=expectedRecoverySchema();
  try{
    const original=candidate.prepare("SELECT sql FROM sqlite_schema WHERE name='cultivation_events_no_replace'").get().sql;
    candidate.exec("DROP TRIGGER cultivation_events_no_replace");
    candidate.exec(original.replace(/\r?\n/g," "));
    assert.deepEqual(verifyRecovery(reference,candidate),[]);
    candidate.exec("DROP TRIGGER cultivation_events_no_replace");
    candidate.exec(original.replace("'Historical registration conflict'","'Historical  registration conflict'"));
    assert.throws(()=>validateBackup(candidate),/schema diverso/);
    assert.notDeepEqual(sqlTokens("a >= 1"),sqlTokens("a > = 1"));
    assert.notDeepEqual(sqlTokens("SELECT 'x y'"),sqlTokens("SELECT 'xy'"));
    assert.notDeepEqual(sqlTokens("SELECT X'1234'"),sqlTokens("SELECT X '1234'"));
    assert.notDeepEqual(sqlTokens("SELECT 1.25"),sqlTokens("SELECT 1 . 25"));
    assert.deepEqual(sqlTokens("SELECT /* note */ 'a--b'"),sqlTokens("SELECT 'a--b' -- comment"));
  }finally{reference.close();candidate.close();}
});

test("recovery: impronta schema atteso confrontabile con il read-back provider",t=>{
  const db=expectedRecoverySchema();
  try{
    const schema=recoverySchema(db);
    assert.ok(schema.length>0);
    t.diagnostic("Recovery schema SHA-256: "+createHash("sha256").update(JSON.stringify(schema)).digest("hex"));
  }finally{db.close();}
});


test("recovery: un ID di creazione singola non può coincidere con il batch di esemplari",()=>{
  const db=expectedRecoverySchema();
  try{
    seed(db);
    validateBackup(db);
    const trigger=db.prepare("SELECT sql FROM sqlite_schema WHERE name='specimen_id_not_batch'").get().sql;
    fixtureWrite(db,()=>db.prepare("INSERT INTO specimen_code_reservations VALUES (?,?,?)").run("JKL567",b1,now));
    const insert=db.prepare("INSERT INTO specimens(id,taxon_id,code,created_at,updated_at) VALUES (?,'t','JKL567',?,?)");
    assert.throws(()=>fixtureWrite(db,()=>insert.run(b1,now,now)),/Cultivation batch conflict/);
    // Realistic dump ordering: rows can be loaded before the triggers exist.
    db.exec("DROP TRIGGER specimen_id_not_batch");
    fixtureWrite(db,()=>insert.run(b1,now,now));
    db.exec(trigger);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    assert.throws(()=>validateBackup(db),/identificativo condiviso tra esemplare e batch/);
  }finally{db.close();}
});
