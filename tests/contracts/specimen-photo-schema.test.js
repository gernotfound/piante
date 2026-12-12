import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {expectedRecoverySchema} from "../../scripts/verify-d1-recovery.mjs";
import {fixtureWrite} from "../support/sqlite-fixture-grant.js";
import {seed,p1,p2,now} from "./cloudflare-recovery-fixture.js";
import {PHOTO_PROFILES} from "../../cloudflare/site/photo-preparation.js";

const migration=readFileSync(new URL("../../cloudflare/migrations/0011_specimen_photos.sql",import.meta.url),"utf8");
const id1="30000000-0000-4000-8000-000000000001";
const id2="30000000-0000-4000-8000-000000000002";
const id3="30000000-0000-4000-8000-000000000003";
const digest="a".repeat(64);
// These synthetic BLOBs test database size and transition constraints, not image decoding.
function cover(db,id=id1,specimen=p1,{bytes=1000,thumb=80,width=3840,visible=0}={}) {
  return db.prepare(`INSERT INTO specimen_photos
    (id,specimen_id,kind,is_public,taken_on,note,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count)
    VALUES (?,?,'cover',?,'2026-12-01','nota privata',?,?,2880,?,?,640,480,?,?,?)`)
    .run(id,specimen,visible,now,width,digest,new Uint8Array(bytes),digest,new Uint8Array(thumb),bytes+thumb);
}
function archive(db,id=id1,expected=1,bytes=100){
  return db.prepare(`UPDATE specimen_photos SET kind='archive',is_public=0,version=version+1,width=1600,height=1200,
    image=?,sha256=?,thumbnail=NULL,thumb_width=NULL,thumb_height=NULL,thumb_sha256=NULL,byte_count=?
    WHERE id=? AND version=?`).run(new Uint8Array(bytes),digest,bytes,id,expected);
}
function setup(t){
  const db=expectedRecoverySchema({through:10});
  t.after(()=>db.close());
  seed(db);
  const before=db.prepare("SELECT * FROM public_catalog ORDER BY id").all();
  db.exec(migration);
  assert.deepEqual(db.prepare("SELECT * FROM public_catalog ORDER BY id").all(),before);
  return db;
}
function budget(db){const {bytes_used,revision}=db.prepare("SELECT bytes_used,revision FROM specimen_photo_budget").get();return {bytes_used,revision};}

test("candidate photo schema: explicit owner publication, archive, and public withdrawal",t=>{
  const db=setup(t);
  fixtureWrite(db,()=>cover(db));
  assert.deepEqual(budget(db),{bytes_used:1080,revision:1});
  assert.equal(db.prepare("SELECT count(*) n FROM public_specimen_photos").get().n,0);
  assert.throws(()=>fixtureWrite(db,()=>cover(db,id2)),/Photo already recorded/);
  fixtureWrite(db,()=>db.prepare("UPDATE specimen_photos SET is_public=1,version=2 WHERE id=?").run(id1));
  assert.equal(db.prepare("SELECT count(*) n FROM public_specimen_photos").get().n,1);
  assert.equal(db.prepare("SELECT photo_url FROM public_catalog WHERE id=?").get(p1).photo_url,"/api/v1/catalog/photos/"+id1+"/2/thumbnail");
  assert.deepEqual(db.prepare("PRAGMA table_info(public_specimen_photos)").all().map(x=>x.name),["id","specimen_id","version","image","thumbnail"]);
  fixtureWrite(db,()=>db.prepare("DELETE FROM public_listings WHERE specimen_id=?").run(p1));
  assert.equal(db.prepare("SELECT count(*) n FROM public_specimen_photos").get().n,0);
  assert.throws(()=>fixtureWrite(db,()=>db.prepare("UPDATE specimen_photos SET is_public=1,version=4 WHERE id=?").run(id1)),/Specimen is not published/);
  fixtureWrite(db,()=>db.prepare("INSERT INTO public_listings(specimen_id,published_at,updated_at) VALUES (?,?,?)").run(p1,now,now));
  assert.equal(db.prepare("SELECT count(*) n FROM public_specimen_photos").get().n,0);
  assert.equal(fixtureWrite(db,()=>archive(db,id1,2)).changes,0);
  assert.equal(fixtureWrite(db,()=>archive(db,id1,3)).changes,1);
  assert.equal(db.prepare("SELECT count(*) n FROM public_specimen_photos").get().n,0);
  assert.deepEqual(budget(db),{bytes_used:100,revision:4});
  const stored=db.prepare("SELECT kind,version,note,taken_on,length(image) n,thumbnail FROM specimen_photos WHERE id=?").get(id1);
  assert.equal(stored.kind,"archive");assert.equal(stored.version,4);assert.equal(stored.note,"nota privata");assert.equal(stored.taken_on,"2026-12-01");assert.equal(stored.n,100);assert.equal(stored.thumbnail,null);
  fixtureWrite(db,()=>cover(db,id2));
  assert.deepEqual(budget(db),{bytes_used:1180,revision:5});
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("candidate photo schema: fences, immutable history, no direct private exposure, rollback",t=>{
  const db=setup(t);
  assert.throws(()=>cover(db),/Recovery write grant required/);
  assert.throws(()=>fixtureWrite(db,()=>cover(db,id1,p2,{visible:1})),/New photo must be private/);
  assert.throws(()=>fixtureWrite(db,()=>cover(db,id1,"missing")),/FOREIGN KEY/);
  assert.throws(()=>fixtureWrite(db,()=>cover(db,id1,p1,{bytes:PHOTO_PROFILES.cover.maxBytes+1})),/CHECK/);
  assert.throws(()=>fixtureWrite(db,()=>cover(db,id1,p1,{thumb:PHOTO_PROFILES.thumbnail.maxBytes+1})),/CHECK/);
  assert.throws(()=>fixtureWrite(db,()=>cover(db,id1,p1,{width:PHOTO_PROFILES.cover.maxEdge+1})),/CHECK/);
  assert.deepEqual(budget(db),{bytes_used:0,revision:0});
  fixtureWrite(db,()=>cover(db));
  assert.throws(()=>db.prepare("UPDATE specimen_photos SET version=2,is_public=1 WHERE id=?").run(id1),/Recovery write grant required/);
  assert.throws(()=>fixtureWrite(db,()=>db.prepare("UPDATE specimen_photos SET version=2,is_public=1,image=zeroblob(1000),sha256=? WHERE id=?").run("b".repeat(64),id1)),/Invalid cover change/);
  assert.throws(()=>fixtureWrite(db,()=>db.prepare("DELETE FROM specimen_photos WHERE id=?").run(id1)),/Photo history is permanent/);
  assert.throws(()=>fixtureWrite(db,()=>archive(db,id1,1,PHOTO_PROFILES.archive.maxBytes+1)),/Archive cannot increase photo size|CHECK/);
  assert.throws(()=>fixtureWrite(db,()=>{archive(db);throw Error("simulated failure");}),/simulated failure/);
  assert.equal(db.prepare("SELECT kind FROM specimen_photos").get().kind,"cover");
  assert.deepEqual(budget(db),{bytes_used:1080,revision:1});
  fixtureWrite(db,()=>archive(db));
  assert.throws(()=>fixtureWrite(db,()=>db.prepare("UPDATE specimen_photos SET is_public=1,version=3 WHERE id=?").run(id1)),/Invalid photo transition|CHECK/);
  assert.throws(()=>fixtureWrite(db,()=>cover(db,id1,p2)),/Photo already recorded/);
  assert.equal(db.prepare("SELECT count(*) n FROM public_specimen_photos").get().n,0);
});

test("candidate photo schema: storage cap cannot consume the operational margin",t=>{
  const db=setup(t);
  // Simulate an already occupied budget without allocating hundreds of MB in CI.
  fixtureWrite(db,()=>db.prepare("UPDATE specimen_photo_budget SET bytes_used=249999900,revision=1").run());
  assert.throws(()=>fixtureWrite(db,()=>cover(db,id3)),/Photo budget exceeded/);
  assert.equal(db.prepare("SELECT count(*) n FROM specimen_photos").get().n,0);
  assert.deepEqual(budget(db),{bytes_used:249999900,revision:1});
});
