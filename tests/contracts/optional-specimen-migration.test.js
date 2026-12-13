import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { expectedRecoverySchema, recoverySchema } from "../../scripts/verify-d1-recovery.mjs";
import { fixtureWrite } from "../support/sqlite-fixture-grant.js";
import { seed,p1,p2,now } from "./cloudflare-recovery-fixture.js";

const migration=readFileSync(new URL("../../cloudflare/migrations/0012_optional_specimen_taxon.sql",import.meta.url),"utf8");
const id="30000000-0000-4000-8000-000000000001";
const bytes=Buffer.from("synthetic photo");
const digest=createHash("sha256").update(bytes).digest("hex");
function snapshot(db){
  return Object.fromEntries(recoverySchema(db).filter(o=>o.type==="table").map(o=>{
    const keys=db.prepare("PRAGMA table_info("+o.name+")").all().filter(c=>c.pk).sort((a,b)=>a.pk-b.pk);
    return [o.name,db.prepare("SELECT * FROM "+o.name+" ORDER BY "+keys.map(c=>c.name).join(",")).all()];
  }));
}
function apply(db,sql=migration){
  db.exec("BEGIN");
  try{db.exec(sql);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.exec("COMMIT");}
  catch(error){if(db.isTransaction)db.exec("ROLLBACK");throw error;}
}
function setup(t){
  const db=expectedRecoverySchema({through:11});
  t.after(()=>db.close());
  seed(db);
  fixtureWrite(db,()=>{
    db.prepare(`INSERT INTO specimen_photos(id,specimen_id,kind,taken_on,note,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count)
      VALUES (?,?,'cover','2026-12-01','privata',?,64,48,?,?,32,24,?,?,?)`).run(id,p1,now,digest,bytes,digest,bytes,bytes.length*2);
    db.prepare("UPDATE specimen_photos SET is_public=1,version=2 WHERE id=?").run(id);
    db.prepare("INSERT INTO specimen_placements(id,specimen_id,mode,placed_on,created_at,supersedes_id,sequence_at,sequence_id) VALUES ('sp2',?,'ground','2026-12-01',?,'sp',?,'sp')").run(p1,now,now);
  });
  return db;
}
test("candidate 0012: preserves every existing record, photo, publication, version and constraint",t=>{
  const db=setup(t),before=snapshot(db),schema=recoverySchema(db);
  const publicBefore=db.prepare("SELECT * FROM public_catalog").all();
  const photoBefore=db.prepare("SELECT * FROM public_specimen_photos").all();
  apply(db);
  assert.deepEqual(snapshot(db),before);
  assert.deepEqual(db.prepare("SELECT * FROM public_catalog").all(),publicBefore);
  assert.deepEqual(db.prepare("SELECT * FROM public_specimen_photos").all(),photoBefore);
  const after=recoverySchema(db);
  const newNames=new Set(["specimen_classification_publication_guard","public_listing_classification_insert","public_listing_classification_update"]);
  assert.deepEqual(after.filter(o=>o.name!=="specimens"&&!newNames.has(o.name)),schema.filter(o=>o.name!=="specimens"));
  assert.equal(after.length,schema.length+3);
  assert.equal(db.prepare("PRAGMA table_info(specimens)").all().find(c=>c.name==="taxon_id").notnull,0);
  assert.throws(()=>db.prepare("UPDATE specimens SET display_label='x' WHERE id=?").run(p1),/Recovery write grant required/);
  assert.throws(()=>fixtureWrite(db,()=>db.prepare("DELETE FROM cultivation_events WHERE id='e'").run()),/append-only|Historical|immutable/i);
  assert.throws(()=>fixtureWrite(db,()=>db.prepare("DELETE FROM specimen_photos WHERE id=?").run(id)),/Photo history is permanent/);
  assert.throws(()=>fixtureWrite(db,()=>db.prepare("UPDATE specimens SET taxon_id=NULL,cultivar_id=NULL,seed_lot_id=NULL,display_label='x' WHERE id=?").run(p1)),/Specimen classification required/);
});
test("candidate 0012: private unclassified plant requires label and cannot be published until classified",t=>{
  const db=setup(t);apply(db);
  const plant="draft",code="ZZZ234";
  const add=()=>db.prepare("INSERT INTO specimen_code_reservations VALUES (?,?,?)").run(code,plant,now);
  const create=(label,cultivar=null,lot=null)=>db.prepare("INSERT INTO specimens(id,code,display_label,cultivar_id,seed_lot_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").run(plant,code,label,cultivar,lot,now,now);
  for(const args of [[null],[" "],["Etichetta","c"],["Etichetta",null,"l"]])
    assert.throws(()=>fixtureWrite(db,()=>{add();create(...args);}),/CHECK constraint failed/);
  fixtureWrite(db,()=>{add();create("Etichetta");});
  const publish=()=>db.prepare("INSERT INTO public_listings(specimen_id,published_at,updated_at) VALUES (?,?,?)").run(plant,now,now);
  assert.throws(()=>fixtureWrite(db,publish),/Specimen classification required/);
  assert.equal(db.prepare("SELECT count(*) n FROM public_catalog WHERE id=?").get(plant).n,0);
  fixtureWrite(db,()=>db.prepare("UPDATE specimens SET taxon_id='t',cultivar_id='c',seed_lot_id='l' WHERE id=?").run(plant));
  fixtureWrite(db,publish);
  assert.equal(db.prepare("SELECT taxon_name FROM public_catalog WHERE id=?").get(plant).taxon_name,"Avocado");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});
test("candidate 0012: failure during rebuild rolls back schema and all rows",t=>{
  const db=setup(t),before=snapshot(db),schema=recoverySchema(db);
  assert.throws(()=>apply(db,migration.replace("DROP TABLE migration_0012_assertion;","INSERT INTO migration_0012_assertion VALUES (0);")),/CHECK constraint failed/);
  assert.deepEqual(snapshot(db),before);
  assert.deepEqual(recoverySchema(db),schema);
});
