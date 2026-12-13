import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,createWriteStream,statSync} from "node:fs";
import {Readable} from "node:stream";
import {pipeline} from "node:stream/promises";
import {mkdtemp,writeFile,readFile,readdir,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {DatabaseSync} from "node:sqlite";
import {expectedRecoverySchema,applyRecoverySchema,verifyRecovery} from "../../scripts/verify-d1-recovery.mjs";
import {fixtureWrite} from "../support/sqlite-fixture-grant.js";
import {seed,p1,p2,now} from "./cloudflare-recovery-fixture.js";
import {readPhotoBackupStart} from "../../cloudflare/worker/photo-backup-snapshot.js";
import {readPhotoBackupPage,readPhotoBackupPart} from "../../cloudflare/worker/photo-backup-parts.js";
import {createPhotoBackup,inspectPhotoBackup,photoDigest,PHOTO_BACKUP_PART_BYTES} from "../../cloudflare/site/photo-backup-format.js";
import {restorePhotoBackup} from "../../scripts/restore-piantee-photo-backup.mjs";

const migration=readFileSync(new URL("../../cloudflare/migrations/0011_specimen_photos.sql",import.meta.url),"utf8");
const id="30000000-0000-4000-8000-000000000001";
const archiveId="30000000-0000-4000-8000-000000000002";
const image=new Uint8Array(PHOTO_BACKUP_PART_BYTES+17).map((_,i)=>i%256);
const thumb=new Uint8Array(80).fill(17);
const archive=new Uint8Array(120).fill(55);
const hashes=await Promise.all([image,thumb,archive].map(photoDigest));

function adapter(db) {
  const statement=(sql,args=[])=>({
    bind:(...values)=>statement(sql,values),
    async first(){return db.prepare(sql).get(...args)??null;},
    async all(){return {success:true,results:db.prepare(sql).all(...args)};}
  });
  return {prepare:sql=>statement(sql),async readBatch(queries){
    db.exec("BEGIN");
    try{const rows=await Promise.all(queries.map(q=>q.all()));db.exec("COMMIT");return rows;}
    catch(error){if(db.isTransaction)db.exec("ROLLBACK");throw error;}
  }};
}
function setup(t,{empty=false}={}){
  const db=expectedRecoverySchema({through:10});
  t.after(()=>db.close());
  seed(db);db.exec(migration);
  if(!empty)fixtureWrite(db,()=>{
    const insert=db.prepare(`INSERT INTO specimen_photos
      (id,specimen_id,kind,taken_on,note,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count)
      VALUES (?,?,?,'2026-12-01','nota privata',?,?,?,?,?,?,?,?,?,?)`);
    insert.run(id,p1,"cover",now,3840,2880,hashes[0],image,640,480,hashes[1],thumb,image.length+thumb.length);
    insert.run(archiveId,p2,"archive",now,1600,1200,hashes[2],archive,null,null,null,null,archive.length);
    db.prepare("UPDATE specimen_photos SET version=2,is_public=1 WHERE id=?").run(id);
  });
  const a=adapter(db);
  const readPage=query=>readPhotoBackupPage(a,query);
  const readPart=query=>readPhotoBackupPart(a,query);
  return {db,a,readPage,readPart};
}

test("complete candidate photo backup: botanical snapshot, cover, archive, bytes and exclusive offline restore",async t=>{
  const {db,a,readPage,readPart}=setup(t);
  const dir=await mkdtemp(join(tmpdir(),"piantee-photo-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const start=await readPhotoBackupStart(a);
  assert.equal(start.revision,3);assert.equal(start.photoCount,2);assert.equal(start.bytesUsed,image.length+thumb.length+archive.length);
  const blob=await createPhotoBackup(start,{readPage,readPart});
  const file=join(dir,"backup.piantee"),bytes=Buffer.from(await blob.arrayBuffer());
  await writeFile(file,bytes,{mode:0o600});
  const restored=await restorePhotoBackup(file);
  assert.equal(restored.evidence.integrity,"ok");
  const dest=new DatabaseSync(restored.path,{readOnly:true});
  try{
    for(const table of ["specimen_photos","specimen_photo_budget","specimens","public_listings","cultivation_events","cultivation_batches"]){
      const sql="SELECT * FROM "+table+" ORDER BY 1";
      assert.deepEqual(dest.prepare(sql).all(),db.prepare(sql).all());
    }
    assert.equal(dest.prepare("SELECT count(*) n FROM owner_sessions").get().n,0);
    assert.equal(dest.prepare("SELECT count(*) n FROM public_specimen_photos").get().n,1);
  }finally{dest.close();}
  await assert.rejects(restorePhotoBackup(file),/EEXIST/);
  assert.deepEqual(await readFile(file),bytes);
  const bad=join(dir,"corrupt.piantee");
  const altered=Buffer.from(bytes);altered[altered.length-1]^=1;
  await writeFile(bad,altered,{mode:0o600});
  await assert.rejects(restorePhotoBackup(bad),/invalid_photo_backup_manifest/);
  assert.deepEqual((await readdir(dir)).sort(),["backup.piantee","backup.piantee.restored.sqlite","corrupt.piantee"].sort());
  await assert.rejects(inspectPhotoBackup(blob.slice(0,blob.size-1)),/invalid_photo_backup_manifest/);
  await assert.rejects(inspectPhotoBackup(new Blob([blob,new Uint8Array(1)])),/invalid_photo_backup_manifest/);
});

test("photo backup fails closed for concurrent changes, omitted photos, cancellation, and schema drift",async t=>{
  const {db,a,readPage,readPart}=setup(t);
  const start=await readPhotoBackupStart(a);
  await assert.rejects(createPhotoBackup(start,{readPage:async q=>({...await readPage(q),items:[]}),readPart}),/invalid_photo_backup_manifest/);
  await assert.rejects(createPhotoBackup(start,{readPage,readPart,isCurrent:()=>false}),/photo_backup_cancelled/);
  let mutated=false;
  await assert.rejects(createPhotoBackup(start,{readPage,readPart:async q=>{
    const result=await readPart(q);
    if(!mutated){
      mutated=true;
      fixtureWrite(db,()=>db.prepare("UPDATE specimen_photos SET version=3,is_public=0 WHERE id=?").run(id));
    }
    return result;
  }}),/photo_backup_snapshot_changed/);
  db.exec("CREATE TABLE unexpected(id TEXT)");
  await assert.rejects(readPhotoBackupStart(a),/backup_schema_mismatch/);
});

test("empty photo archive remains a verified complete backup",async t=>{
  const {a,readPage,readPart}=setup(t,{empty:true});
  const start=await readPhotoBackupStart(a);
  assert.equal(start.revision,0);assert.equal(start.photoCount,0);
  const blob=await createPhotoBackup(start,{readPage,readPart});
  const backup=await inspectPhotoBackup(blob);
  assert.deepEqual(backup.manifest.photos,[]);
  for await(const _ of backup.readPhotos())assert.fail("Unexpected photo");
});

test("full 250 MB synthetic archive: physical SQLite size, paged backup, restore and cap",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"piantee-photo-cap-"));
  const db=new DatabaseSync(join(dir,"source.sqlite"));
  t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
  applyRecoverySchema(db);seed(db);
  const bytes=new Uint8Array(200000).map((_,i)=>i%251);
  const hash=await photoDigest(bytes);
  const photoId=i=>"30000000-0000-4000-8000-"+i.toString(16).padStart(12,"0");
  const insert=db.prepare(`INSERT INTO specimen_photos
    (id,specimen_id,kind,taken_on,note,created_at,width,height,sha256,image,byte_count)
    VALUES (?,?,'archive','2026-12-01',NULL,?,1600,1200,?,?,?)`);
  fixtureWrite(db,()=>{
    for(let i=1;i<=1250;i++)insert.run(photoId(i),p1,now,hash,bytes,bytes.length);
  });
  const a=adapter(db),start=await readPhotoBackupStart(a);
  assert.equal(start.photoCount,1250);
  assert.equal(start.bytesUsed,250000000);
  assert.equal(start.revision,1250);
  assert.throws(()=>fixtureWrite(db,()=>insert.run(photoId(1251),p1,now,hash,bytes,bytes.length)),/Photo budget exceeded/);
  const size=statSync(join(dir,"source.sqlite")).size;
  assert.ok(size<500000000,"Physical SQLite size exceeds D1 Free limit");
  let pages=0,parts=0;
  const before=performance.now();
  const blob=await createPhotoBackup(start,{
    readPage:q=>{pages++;return readPhotoBackupPage(a,q);},
    readPart:q=>{parts++;return readPhotoBackupPart(a,q);}
  });
  assert.equal(pages,14);assert.equal(parts,5000);
  const path=join(dir,"full.piantee");
  await pipeline(Readable.fromWeb(blob.stream()),createWriteStream(path,{flags:"wx",mode:0o600}));
  const restored=await restorePhotoBackup(path);
  const dest=new DatabaseSync(restored.path,{readOnly:true});
  try{assert.deepEqual(verifyRecovery(db,dest),[]);}
  finally{dest.close();}
  t.diagnostic(JSON.stringify({photoBytes:start.bytesUsed,sqliteBytes:size,backupBytes:blob.size,pages,parts,roundTripMs:Math.round(performance.now()-before)}));
});


for(const schemaVersion of [12,13])test("schema "+schemaVersion+" photo backup preserves an unclassified specimen and private bytes",async t=>{
  const db=expectedRecoverySchema({through:schemaVersion});
  t.after(()=>db.close());
  seed(db);
  const plant="10000000-0000-4000-8000-000000000099";
  fixtureWrite(db,()=>{
    db.prepare("INSERT INTO specimen_code_reservations VALUES ('ZZZ234',?,?)").run(plant,now);
    db.prepare("INSERT INTO specimens(id,code,display_label,created_at,updated_at) VALUES (?,'ZZZ234','Da classificare',?,?)").run(plant,now,now);
    if(schemaVersion===13)db.prepare("UPDATE specimens SET temperature_min_c=-4.5,temperature_max_c=35,soil_ph_min=5.5,soil_ph_max=7,wind_min_kmh=0,wind_max_kmh=45,version=version+1 WHERE id=?").run(plant);
    db.prepare(`INSERT INTO specimen_photos(id,specimen_id,kind,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count)
      VALUES (?,?,'cover',?,64,48,?,?,32,24,?,?,?)`).run(id,plant,now,hashes[0],image,hashes[1],thumb,image.length+thumb.length);
  });
  const a=adapter(db),start=await readPhotoBackupStart(a);
  assert.equal(JSON.parse(start.botanical.payload).schemaVersion,schemaVersion);
  assert.equal(JSON.parse(start.botanical.payload).schemaSha256,start.photoSchemaSha256);
  const blob=await createPhotoBackup(start,{readPage:q=>readPhotoBackupPage(a,q),readPart:q=>readPhotoBackupPart(a,q)});
  const dir=await mkdtemp(join(tmpdir(),"piantee-unclassified-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,"unclassified.piantee");
  await writeFile(path,Buffer.from(await blob.arrayBuffer()),{mode:0o600});
  const restored=await restorePhotoBackup(path);
  const dest=new DatabaseSync(restored.path,{readOnly:true});
  try{
    assert.deepEqual(verifyRecovery(db,dest,{through:schemaVersion}),[]);
    if(schemaVersion===13)assert.deepEqual({...dest.prepare("SELECT temperature_min_c,temperature_max_c,soil_ph_min,soil_ph_max,wind_min_kmh,wind_max_kmh FROM specimens WHERE id=?").get(plant)},{temperature_min_c:-4.5,temperature_max_c:35,soil_ph_min:5.5,soil_ph_max:7,wind_min_kmh:0,wind_max_kmh:45});
    assert.equal(dest.prepare("SELECT taxon_id FROM specimens WHERE id=?").get(plant).taxon_id,null);
    assert.equal(dest.prepare("SELECT count(*) n FROM public_specimen_photos WHERE specimen_id=?").get(plant).n,0);
  }finally{dest.close();}
});
