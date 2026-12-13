import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {setup,seed} from "./support.js";
import {normalizedSchema} from "../../cloudflare/worker/d1-schema-tokens.js";

const migration=readFileSync(new URL("../fixtures/0012_optional_specimen_taxon.sql",import.meta.url),"utf8");
test("workerd: candidate 0012 transaction preserves populated schema and supports private unclassified plants",async t=>{
  const {db,rawDb}=await setup(t);
  await seed(db);
  const now="2026-12-01T10:00:00Z";
  const photo="30000000-0000-4000-8000-000000000001";
  const bytes=new Uint8Array([1,2,3]),digest="a".repeat(64);
  await db.batch([
    db.prepare("INSERT INTO journal_entries(id,specimen_id,origin,kind,event_on,created_at) VALUES ('j','plant-1','manual','note',?,?)").bind("2026-12-01",now),
    db.prepare("INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at) VALUES ('e','plant-1','watering','2026-12-01',1,?)").bind(now),
    db.prepare("INSERT INTO cultivation_events(id,specimen_id,kind,event_on,water_l,created_at,supersedes_id,sequence_at,sequence_id) VALUES ('e2','plant-1','watering','2026-12-01',2,?,'e',?,'e')").bind(now,now),
    db.prepare("INSERT INTO specimen_photos(id,specimen_id,kind,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count) VALUES (?, 'plant-1','cover',?,64,48,?,?,32,24,?,?,6)").bind(photo,now,digest,bytes,digest,bytes)
  ]);
  const schema=async()=>normalizedSchema((await rawDb.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT IN ('_cf_KV','_cf_METADATA') ORDER BY type,name").all()).results);
  const snapshot=async()=>Object.fromEntries(await Promise.all((await schema()).filter(o=>o.type==="table").map(async o=>{
    const columns=(await rawDb.prepare("PRAGMA table_info("+o.name+")").all()).results;
    return [o.name,(await rawDb.prepare("SELECT * FROM "+o.name+" ORDER BY "+columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>c.name).join(",")).all()).results];
  })));
  const before=await snapshot(),oldSchema=await schema();
  const statements=migration.split(/\\r?\\n/).filter(l=>!l.startsWith("--")).join("\n").trim().split(/\\n\\s*\\n/).map(x=>x.trim());
  assert.ok(statements.every(x=>x.endsWith(";")));
  const result=await rawDb.batch(statements.map(x=>rawDb.prepare(x.replace(/\\r?\\n/g," "))));
  assert.ok(result.every(x=>x.success));
  assert.deepEqual(await snapshot(),before);
  const added=new Set(["specimen_classification_publication_guard","public_listing_classification_insert","public_listing_classification_update"]);
  assert.deepEqual((await schema()).filter(o=>o.name!=="specimens"&&!added.has(o.name)),oldSchema.filter(o=>o.name!=="specimens"));
  await db.batch([
    db.prepare("INSERT INTO specimen_code_reservations VALUES ('ZZZ234','draft',?)").bind(now),
    db.prepare("INSERT INTO specimens(id,code,display_label,created_at,updated_at) VALUES ('draft','ZZZ234','Etichetta',?,?)").bind(now,now)
  ]);
  assert.equal((await db.prepare("SELECT taxon_id FROM specimens WHERE id='draft'").first()).taxon_id,null);
  await assert.rejects(db.prepare("INSERT INTO public_listings(specimen_id,published_at,updated_at) VALUES ('draft',?,?)").bind(now,now).run(),/Specimen classification required/);
  assert.deepEqual((await rawDb.prepare("PRAGMA foreign_key_check").all()).results,[]);
});
