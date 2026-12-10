import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { expectedRecoverySchema, verifyRecovery } from "../../scripts/verify-d1-recovery.mjs";

const now = "2026-12-01T10:00:00Z";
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
    INSERT INTO specimen_code_reservations VALUES ('ABC123','p','${now}');
    INSERT INTO specimens(id,taxon_id,cultivar_id,seed_lot_id,code,internal_notes,created_at,updated_at)
      VALUES ('p','t','c','l','ABC123','Privato','${now}','${now}');
    INSERT INTO journal_entries(id,specimen_id,origin,kind,note,event_on,created_at)
      VALUES ('j','p','manual','Osservazione','Nota','2026-12-01','${now}');
    INSERT INTO public_listings(specimen_id,summary,published_at,updated_at)
      VALUES ('p','Pubblica','${now}','${now}');
    INSERT INTO specimen_measurements(id,specimen_id,measured_on,height_cm,created_at)
      VALUES ('m','p','2026-12-01',0,'${now}');
    INSERT INTO cultivation_locations(id,name,created_at,updated_at) VALUES ('loc','Casa','${now}','${now}');
    INSERT INTO cultivation_containers(id,name,capacity_l,created_at,updated_at)
      VALUES ('pot','Vaso',60,'${now}','${now}');
    INSERT INTO container_placements(id,container_id,location_id,placed_on,created_at)
      VALUES ('cp','pot','loc','2026-12-01','${now}');
    INSERT INTO specimen_placements(id,specimen_id,mode,container_id,placed_on,created_at)
      VALUES ('sp','p','container','pot','2026-12-01','${now}');
    INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at)
      VALUES ('e','p','watering','2026-12-01',0,'${now}');
    INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at,supersedes_id,sequence_at,sequence_id)
      VALUES ('e2','p','watering','2026-12-01',1,'${now}','e','${now}','e');
    INSERT INTO cultivation_batches(id,kind,request_digest,receipt_json,created_at)
      VALUES ('b','events','${"a".repeat(64)}','{"id":"b","quantity":2,"items":[]}','${now}');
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
    DELETE FROM public_listings WHERE specimen_id='p';
    DELETE FROM owner_sessions;
    INSERT INTO specimen_code_reservations VALUES ('DEF234','p2','${now}');
    INSERT INTO cultivation_batches(id,kind,request_digest,receipt_json,created_at)
      VALUES ('b2','events','${"c".repeat(64)}','{"id":"b2","quantity":2,"items":[]}','${now}');
    UPDATE taxa SET description='Correzione',version=version+1 WHERE id='t';
  `);
  assert.deepEqual(verifyRecovery(reference, old), [
    "cultivation_batches", "public_listings", "specimen_code_reservations", "specimens", "taxa"
  ]);
  const path = join(directory,"verified.sqlite");
  await backup(reference, path);
  restored = new DatabaseSync(path);
  assert.deepEqual(verifyRecovery(reference, restored), []);
  assert.throws(() => restored.exec("INSERT INTO specimen_code_reservations VALUES ('DEF234','other','2026-12-02')"));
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
