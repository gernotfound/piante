import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {setup,seed} from "./support.js";
import {readPhotoBackupPart,readPhotoBackupPage,PHOTO_BACKUP_PART_BYTES} from "../../cloudflare/worker/photo-backup-parts.js";

import {readPhotoBackupStart} from "../../cloudflare/worker/photo-backup-snapshot.js";

const migration=readFileSync(new URL("../../cloudflare/schema-candidates/0011_specimen_photos.sql",import.meta.url),"utf8");
const id="30000000-0000-4000-8000-000000000001";
const digest="a".repeat(64);

test("native D1: candidate photo migration, bounded BLOB backup and revision invalidation",async t=>{
  const {db,rawDb}=await setup(t);
  await seed(db);
  const statements=migration.split(/\r?\n/).filter(line=>!line.trimStart().startsWith("--")).join("\n")
    .split(/(?=^(?:CREATE (?:TABLE|(?:UNIQUE )?INDEX|TRIGGER|VIEW)|INSERT INTO)\b)/gm)
    .map(x=>x.trim()).filter(Boolean);
  assert.ok(statements.every(x=>x.endsWith(";")));
  const applied=await rawDb.batch(statements.map(x=>rawDb.prepare(x.replace(/\r?\n/g," "))));
  assert.ok(applied.every(x=>x.success));
  const image=new Uint8Array(PHOTO_BACKUP_PART_BYTES+17).fill(42);
  const thumbnail=new Uint8Array(100).fill(17);
  const insert=`INSERT INTO specimen_photos
    (id,specimen_id,kind,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count)
    VALUES (?,'plant-1','cover','2026-12-01T10:00:00Z',3840,2880,?,?,640,480,?,?,?)`;
  const args=[id,digest,image.buffer,digest,thumbnail.buffer,image.byteLength+thumbnail.byteLength];
  await assert.rejects(rawDb.prepare(insert).bind(...args).run(),/Recovery write grant required/);
  assert.equal((await db.prepare(insert).bind(...args).run()).success,true);
  const start=await readPhotoBackupStart(db);
  assert.equal(start.revision,1);assert.equal(start.photoCount,1);
  assert.equal(start.bytesUsed,image.byteLength+thumbnail.byteLength);
  const page=await readPhotoBackupPage(db,{revision:1});
  assert.equal(page.items.length,1);
  assert.equal(page.items[0].image_bytes,image.byteLength);
  assert.equal(page.items[0].thumb_bytes,thumbnail.byteLength);
  assert.equal(page.items[0].byte_count,page.bytesUsed);
  assert.equal(page.nextCursor,null);
  assert.equal(Object.hasOwn(page.items[0],"image"),false);
  assert.deepEqual((await readPhotoBackupPage(db,{revision:1,after:id})).items,[]);
  await assert.rejects(readPhotoBackupPage(db,{revision:0}),/photo_backup_snapshot_changed/);
  const params={id,version:1,revision:1,variant:"image",offset:0};
  const first=await readPhotoBackupPart(db,params);
  assert.equal(first.data,"2A".repeat(PHOTO_BACKUP_PART_BYTES));
  assert.equal(first.size,image.byteLength);
  const last=await readPhotoBackupPart(db,{...params,offset:PHOTO_BACKUP_PART_BYTES});
  assert.equal(last.data,"2A".repeat(17));
  assert.equal((await readPhotoBackupPart(db,{...params,variant:"thumbnail"})).data,"11".repeat(100));
  await assert.rejects(readPhotoBackupPart(db,{...params,offset:1}),/invalid_photo_backup_part/);
  await assert.rejects(readPhotoBackupPart(db,{...params,variant:"note"}),/invalid_photo_backup_part/);
  await assert.rejects(readPhotoBackupPart(db,{...params,offset:PHOTO_BACKUP_PART_BYTES*2}),/photo_backup_snapshot_changed/);
  await db.prepare("UPDATE specimen_photos SET version=2,is_public=1 WHERE id=? AND version=1").bind(id).run();
  await assert.rejects(readPhotoBackupPart(db,params),/photo_backup_snapshot_changed/);
  await assert.rejects(readPhotoBackupPage(db,{revision:1}),/photo_backup_snapshot_changed/);
  assert.equal((await db.prepare("SELECT count(*) n FROM public_specimen_photos").first()).n,1);
  await db.prepare("DELETE FROM public_listings WHERE specimen_id='plant-1'").run();
  assert.equal((await db.prepare("SELECT count(*) n FROM public_specimen_photos").first()).n,0);
  assert.equal((await db.prepare("SELECT version FROM specimen_photos WHERE id=?").bind(id).first()).version,3);
  assert.equal((await db.prepare("SELECT revision FROM specimen_photo_budget").first()).revision,3);
});
