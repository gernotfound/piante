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

const now = "2026-12-01T10:00:00Z";
const p1="10000000-0000-4000-8000-000000000001", p2="10000000-0000-4000-8000-000000000002";
const p3="10000000-0000-4000-8000-000000000003", p4="10000000-0000-4000-8000-000000000004";
const b1="20000000-0000-4000-8000-000000000001", b2="20000000-0000-4000-8000-000000000002";
const script = fileURLToPath(new URL("../../scripts/verify-d1-recovery.mjs", import.meta.url));

function batch(db,id,items) {
  // Same normalized property order and initial version as the Worker batch receipt.
  const canonical={quantity:2,taxon_id:"t",cultivar_id:"c",seed_lot_id:"l",display_label:null,
    life_stage:null,propagation_method:null,source_details:null,private_location:null,
    internal_notes:"Privato",image_url:null,sown_on:null};
  const digest=createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
  db.prepare("INSERT INTO cultivation_batches(id,kind,request_digest,receipt_json,created_at) VALUES (?,'specimens',?,?,?)")
    .run(id,digest,JSON.stringify({id,quantity:2,items:items.map(([id,code])=>({id,code,version:1}))}),now);
  for (const [id,code] of items) {
    db.prepare("INSERT INTO specimen_code_reservations VALUES (?,?,?)").run(code,id,now);
    db.prepare("INSERT INTO specimens(id,taxon_id,cultivar_id,seed_lot_id,code,internal_notes,created_at,updated_at) VALUES (?,'t','c','l',?,'Privato',?,?)")
      .run(id,code,now,now);
  }
}
function seed(db) {
  db.exec(`
    INSERT INTO taxa(id,kind,name,name_key,created_at,updated_at,catalog_class,pot_suitability)
      VALUES ('t','species','Avocado','avocado','${now}','${now}','fruit_tropical','conditional');
    INSERT INTO taxon_aliases VALUES ('t','Avocato','avocato');
    INSERT INTO taxon_harvest_months VALUES ('t',12);
    INSERT INTO cultivars(id,taxon_id,name,name_key,created_at,updated_at,pot_notes)
      VALUES ('c','t','Bacon','bacon','${now}','${now}','Nota sintetica');
    INSERT INTO cultivar_harvest_months VALUES ('c',11);
    INSERT INTO seed_lots(id,taxon_id,label,created_at,updated_at)
      VALUES ('l','t','Lotto','${now}','${now}');
  `);
  batch(db,b1,[[p1,"ABC234"],[p2,"BCD234"]]);
  db.exec(`
    INSERT INTO journal_entries(id,specimen_id,origin,kind,note,event_on,created_at)
      VALUES ('j','${p1}','manual','Osservazione','Nota','2026-12-01','${now}');
    INSERT INTO public_listings(specimen_id,summary,published_at,updated_at)
      VALUES ('${p1}','Pubblica','${now}','${now}');
    INSERT INTO specimen_measurements(id,specimen_id,measured_on,height_cm,created_at)
      VALUES ('m','${p1}','2026-12-01',0,'${now}');
    INSERT INTO cultivation_locations(id,name,created_at,updated_at) VALUES ('loc','Casa','${now}','${now}');
    INSERT INTO cultivation_containers(id,name,capacity_l,created_at,updated_at)
      VALUES ('pot','Vaso',60,'${now}','${now}');
    INSERT INTO container_placements(id,container_id,location_id,placed_on,created_at)
      VALUES ('cp','pot','loc','2026-12-01','${now}');
    INSERT INTO specimen_placements(id,specimen_id,mode,container_id,placed_on,created_at)
      VALUES ('sp','${p1}','container','pot','2026-12-01','${now}');
    INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at)
      VALUES ('e','${p1}','watering','2026-12-01',0,'${now}');
    INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at,supersedes_id,sequence_at,sequence_id)
      VALUES ('e2','${p1}','watering','2026-12-01',1,'${now}','e','${now}','e');
    INSERT INTO owner_sessions VALUES ('${"b".repeat(64)}',2000000000);
  `);
}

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
  old.exec("DELETE FROM owner_sessions");
  assert.deepEqual(verifyRecovery(reference, old), []);
  // Changes committed after the snapshot must not disappear on a successful-looking restore.
  reference.exec(`
    DELETE FROM public_listings WHERE specimen_id='${p1}';
    DELETE FROM owner_sessions;
    INSERT INTO specimen_code_reservations VALUES ('JKL567','deleted-specimen','${now}');
    UPDATE taxa SET description='Correzione',version=version+1 WHERE id='t';
  `);
  batch(reference,b2,[[p3,"DEF234"],[p4,"GHJ345"]]);
  assert.deepEqual(verifyRecovery(reference, old), [
    "cultivation_batches", "public_listings", "specimen_code_reservations", "specimens", "taxa"
  ]);
  const receipt = reference.prepare("SELECT * FROM cultivation_batches WHERE id=?").get(b2);
  old.prepare("INSERT INTO cultivation_batches(id,kind,request_digest,receipt_json,created_at) VALUES (?,?,?,?,?)")
    .run(receipt.id,receipt.kind,receipt.request_digest,receipt.receipt_json,receipt.created_at);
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
    candidate.exec("PRAGMA foreign_keys=OFF; INSERT INTO taxon_aliases VALUES ('missing','Alias','alias')");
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
    candidate.exec("INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at,supersedes_id,sequence_at,sequence_id,voided) VALUES ('bad','"+p1+"','watering','2026-12-01',2,'"+now+"','e2','"+now+"','e',1)");
    candidate.exec(trigger);
    assert.equal(candidate.prepare("PRAGMA foreign_key_check").all().length,0);
    assert.throws(()=>verifyRecovery(reference,candidate),/storico non coerente in cultivation_events/);
  }finally{candidate.close();reference.close();}
});

test("recovery: ciclo di ubicazioni con chiavi esterne valide non è accettato",()=>{
  const db=expectedRecoverySchema();
  try{
    db.exec("PRAGMA foreign_keys=OFF");
    db.exec("INSERT INTO cultivation_locations(id,parent_id,name,created_at,updated_at) VALUES ('a','b','A','2026-12-01','2026-12-01'),('b','a','B','2026-12-01','2026-12-01')");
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
    db.prepare("INSERT INTO cultivation_batches VALUES (?,?,?,?,?)").run(b2,row.kind,row.request_digest,JSON.stringify(receipt),row.created_at);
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
    db.prepare("INSERT INTO specimen_code_reservations VALUES (?,?,?)").run("JKL567",b1,now);
    const insert=db.prepare("INSERT INTO specimens(id,taxon_id,code,created_at,updated_at) VALUES (?,'t','JKL567',?,?)");
    assert.throws(()=>insert.run(b1,now,now),/Cultivation batch conflict/);
    // Realistic dump ordering: rows can be loaded before the triggers exist.
    db.exec("DROP TRIGGER specimen_id_not_batch");
    insert.run(b1,now,now);
    db.exec(trigger);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    assert.throws(()=>validateBackup(db),/identificativo condiviso tra esemplare e batch/);
  }finally{db.close();}
});
